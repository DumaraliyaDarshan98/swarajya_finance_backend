import { Logger } from '@nestjs/common';
import { MysqlQueryRunner } from 'typeorm/driver/mysql/MysqlQueryRunner';

/**
 * Remote MySQL links drop sockets silently (NAT / Wi-Fi / ISP). The next query on such a
 * pooled connection fails with ECONNRESET, and mysql2 can hand the same dead connection back
 * to the pool. This patch destroys the broken connection and retries once on a fresh one when
 * that is safe: nothing reached the server (connect failed / connection already closed), or the
 * statement is a read. Writes cut mid-flight and anything inside a transaction are never
 * retried — they may have applied.
 */
const TRANSIENT_CODES = new Set([
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_SEQUENCE_TIMEOUT',
]);
const READ_ONLY = /^\s*\(?\s*(select|show|describe|desc|explain)\b/i;
const RETRY_DELAY_MS = 300;

type RunnerInternals = {
  databaseConnection?: { destroy?: () => void } | null;
  databaseConnectionPromise?: Promise<unknown> | null;
  isTransactionActive: boolean;
  isReleased: boolean;
};

/** mysql2 rejects without sending when the pooled connection is already closed. */
const CLOSED_STATE = /closed state/i;

function errorCode(err: unknown): string | undefined {
  const e = err as { code?: string; driverError?: { code?: string } } | null;
  return e?.driverError?.code ?? e?.code;
}

function errorMessage(err: unknown): string {
  const e = err as { message?: string; driverError?: { message?: string } } | null;
  return `${e?.driverError?.message ?? ''} ${e?.message ?? ''}`;
}

let installed = false;

export function installMysqlConnectionRetry(): void {
  if (installed) return;
  installed = true;
  const logger = new Logger('MysqlConnectionRetry');
  const proto = MysqlQueryRunner.prototype as unknown as {
    query: (this: RunnerInternals, query: string, parameters?: unknown[], structured?: boolean) => Promise<unknown>;
  };
  const original = proto.query;

  proto.query = async function (this: RunnerInternals, query, parameters, structured) {
    try {
      return await original.call(this, query, parameters, structured);
    } catch (err) {
      const code = errorCode(err);
      const closedState = CLOSED_STATE.test(errorMessage(err));
      const transient = closedState || (!!code && TRANSIENT_CODES.has(code));
      if (!transient || this.isTransactionActive || this.isReleased) throw err;

      const failedBeforeSending = closedState || !this.databaseConnection;
      try {
        this.databaseConnection?.destroy?.();
      } catch {
        // already closed
      }
      this.databaseConnection = undefined;
      this.databaseConnectionPromise = undefined;

      if (!failedBeforeSending && !READ_ONLY.test(String(query))) throw err;

      logger.warn(`Database connection lost (${code ?? 'closed connection'}); retrying once on a new connection`);
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      return original.call(this, query, parameters, structured);
    }
  };
}
