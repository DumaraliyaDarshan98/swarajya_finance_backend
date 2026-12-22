import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { CaseStatusEventsService } from './case-status-events.service';
import { CallOrchestratorService } from './call-orchestrator.service';
import { CallRecordingStorageService } from './call-recording-storage.service';

const REQUIRED_TABLES = ['case_status_events', 'call_sessions', 'call_recordings', 'calling_configurations'];
const PURGE_EVERY_MS = 60 * 60 * 1000;

/**
 * DB-polled background worker. All work is claimed with conditional updates,
 * so several app instances (or restarts) never double-dial or double-download.
 */
@Injectable()
export class CallingWorkerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CallingWorkerService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastPurge = 0;
  private lastTickAt: Date | null = null;
  private lastError: string | null = null;
  private schemaReady = false;

  constructor(
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    private readonly events: CaseStatusEventsService,
    private readonly orchestrator: CallOrchestratorService,
    private readonly recordings: CallRecordingStorageService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.get<boolean>('calling.workerEnabled') === false) {
      this.logger.warn('Customer calling worker disabled (CALL_WORKER_ENABLED=false)');
      return;
    }
    this.schemaReady = await this.checkSchema();
    if (!this.schemaReady) return;
    const interval = Math.max(2000, this.config.get<number>('calling.workerIntervalMs') ?? 15000);
    this.timer = setInterval(() => void this.tick(), interval);
    this.timer.unref?.();
    this.logger.log(`Customer calling worker started (every ${interval} ms)`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async checkSchema(): Promise<boolean> {
    try {
      const rows: Array<{ t: string }> = await this.dataSource.query(
        `SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${REQUIRED_TABLES.map(() => '?').join(',')})`,
        REQUIRED_TABLES,
      );
      const missing = REQUIRED_TABLES.filter((t) => !rows.some((r) => r.t === t));
      if (missing.length) {
        this.logger.error(
          `Customer calling tables missing (${missing.join(', ')}). Run "npm run migrate:customer-calling". Worker not started.`,
        );
        return false;
      }
      return true;
    } catch (error) {
      this.logger.error(`Could not verify customer calling schema: ${String(error)}`);
      return false;
    }
  }

  /** One pass of all background jobs; skipped if the previous pass is still running. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.events.processPending();
      await this.orchestrator.dispatchDue();
      await this.orchestrator.reconcileStuck();
      await this.recordings.downloadPending();
      if (Date.now() - this.lastPurge > PURGE_EVERY_MS) {
        this.lastPurge = Date.now();
        await this.recordings.purgeExpired();
      }
      this.lastError = null;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      this.logger.error(`Calling worker pass failed: ${this.lastError}`);
    } finally {
      this.lastTickAt = new Date();
      this.running = false;
    }
  }

  status() {
    return {
      enabled: this.config.get<boolean>('calling.workerEnabled') !== false,
      running: !!this.timer,
      schemaReady: this.schemaReady,
      lastTickAt: this.lastTickAt,
      lastError: this.lastError,
    };
  }
}
