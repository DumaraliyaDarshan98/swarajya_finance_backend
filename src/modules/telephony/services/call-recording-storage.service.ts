import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'crypto';
import { createReadStream, createWriteStream, existsSync, promises as fs, type ReadStream } from 'fs';
import * as path from 'path';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { In, IsNull, LessThan, LessThanOrEqual, Repository } from 'typeorm';
import { CallRecording } from '../entities/call-recording.entity';
import { CallSession } from '../entities/call-session.entity';
import { PhysicalVerification } from '../../physical-verification/entities/physical-verification.entity';
import { TelephonyProviderRegistry } from '../providers/telephony-provider.registry';
import { TelephonyProviderError } from '../interfaces/telephony-provider.interface';
import { CallLogService } from './call-log.service';
import { detectAudioFormat } from './call-prompt.service';

const MAX_DOWNLOAD_ATTEMPTS = 6;
const DOWNLOAD_LOCK_MS = 10 * 60 * 1000;

class TooLargeError extends Error {}

export function recordingRelativePath(
  at: Date,
  caseRef: string,
  attemptId: string,
  ext: string,
  timeZone = 'Asia/Kolkata',
): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(at);
  const year = parts.find((p) => p.type === 'year')?.value ?? String(at.getUTCFullYear());
  const month = parts.find((p) => p.type === 'month')?.value ?? String(at.getUTCMonth() + 1).padStart(2, '0');
  const safeCase = caseRef.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'UNKNOWN';
  const safeAttempt = attemptId.replace(/[^A-Za-z0-9-]/g, '');
  return path.posix.join(year, month, `CASE-${safeCase}`, `CALL-${safeAttempt}.${ext}`);
}

/**
 * Downloads provider recordings into private VPS storage. Provider URLs are
 * never exposed to the browser; playback streams from local disk.
 */
@Injectable()
export class CallRecordingStorageService {
  private readonly logger = new Logger(CallRecordingStorageService.name);

  constructor(
    @InjectRepository(CallRecording)
    private readonly repo: Repository<CallRecording>,
    @InjectRepository(CallSession)
    private readonly sessionRepo: Repository<CallSession>,
    @InjectRepository(PhysicalVerification)
    private readonly caseRepo: Repository<PhysicalVerification>,
    private readonly registry: TelephonyProviderRegistry,
    private readonly logs: CallLogService,
    private readonly config: ConfigService,
  ) {}

  get root(): string {
    return path.resolve(this.config.get<string>('calling.recordingsRoot') ?? './storage/call-recordings');
  }

  private get maxBytes(): number {
    return (this.config.get<number>('calling.recordingMaxSizeMb') ?? 50) * 1024 * 1024;
  }

  async diskStatus(): Promise<{ root: string; freeMb: number | null; totalMb: number | null; minFreeMb: number; ok: boolean }> {
    const minFreeMb = this.config.get<number>('calling.recordingMinFreeMb') ?? 500;
    try {
      await fs.mkdir(this.root, { recursive: true, mode: 0o750 });
      const stat = await fs.statfs(this.root);
      const freeMb = Math.floor((Number(stat.bavail) * Number(stat.bsize)) / 1024 / 1024);
      const totalMb = Math.floor((Number(stat.blocks) * Number(stat.bsize)) / 1024 / 1024);
      return { root: this.root, freeMb, totalMb, minFreeMb, ok: freeMb >= minFreeMb };
    } catch {
      return { root: this.root, freeMb: null, totalMb: null, minFreeMb, ok: true };
    }
  }

  /** Claims due recordings and downloads them one by one. */
  async downloadPending(limit = 5): Promise<number> {
    const now = new Date();
    const due = await this.repo.find({
      where: [
        { downloadStatus: 'PENDING', nextRetryAt: LessThanOrEqual(now) },
        { downloadStatus: 'PENDING', nextRetryAt: IsNull() },
        // A worker that died mid-download leaves DOWNLOADING with an expired lock.
        { downloadStatus: 'DOWNLOADING', nextRetryAt: LessThan(now) },
      ],
      order: { createdAt: 'ASC' },
      take: limit,
    });
    let done = 0;
    for (const row of due) {
      const claim = await this.repo
        .createQueryBuilder()
        .update(CallRecording)
        .set({ downloadStatus: 'DOWNLOADING', nextRetryAt: new Date(Date.now() + DOWNLOAD_LOCK_MS) })
        .where('id = :id AND download_status = :st', { id: row.id, st: row.downloadStatus })
        .execute();
      if (!claim.affected) continue;
      if (await this.download(row)) done += 1;
    }
    return done;
  }

  async download(row: CallRecording): Promise<boolean> {
    const attempts = row.downloadAttempts + 1;
    const disk = await this.diskStatus();
    if (!disk.ok) {
      this.logger.error(`Recording storage low on space: ${disk.freeMb} MB free (< ${disk.minFreeMb} MB) at ${disk.root}`);
      await this.fail(row, attempts, `Low disk space (${disk.freeMb} MB free)`, true);
      return false;
    }

    const tmpDir = path.join(this.root, '.tmp');
    await fs.mkdir(tmpDir, { recursive: true, mode: 0o750 });
    const tmpPath = path.join(tmpDir, `${randomUUID()}.part`);
    try {
      const provider = this.registry.get(row.provider);
      const { stream, contentType, contentLength } = await provider.getRecording(row.providerRecordingUrl);
      if (contentLength != null && contentLength > this.maxBytes) {
        stream.destroy();
        throw new TooLargeError(`Recording is ${contentLength} bytes (limit ${this.maxBytes})`);
      }
      if (contentType && !/^(audio\/|application\/octet-stream)/i.test(contentType)) {
        stream.destroy();
        throw new TelephonyProviderError(`Unexpected recording content type ${contentType}`, false, 'BAD_CONTENT');
      }

      const hash = createHash('sha256');
      let size = 0;
      let head = Buffer.alloc(0);
      const limit = this.maxBytes;
      const meter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          size += chunk.length;
          if (size > limit) return cb(new TooLargeError(`Recording exceeds ${limit} bytes`));
          if (head.length < 16) head = Buffer.concat([head, chunk]).subarray(0, 16);
          hash.update(chunk);
          cb(null, chunk);
        },
      });
      await pipeline(stream, meter, createWriteStream(tmpPath, { mode: 0o640 }));

      const format = detectAudioFormat(head);
      if (!format || size === 0) {
        throw new TelephonyProviderError('Downloaded file is not a valid MP3/WAV recording', false, 'BAD_CONTENT');
      }

      const record = await this.caseRepo.findOne({ where: { id: row.physicalVerificationId } });
      const relative = recordingRelativePath(
        new Date(),
        record?.agreementNumber || row.physicalVerificationId,
        row.callAttemptId,
        format,
        this.config.get<string>('calling.timezone') ?? 'Asia/Kolkata',
      );
      const finalPath = path.join(this.root, relative);
      await fs.mkdir(path.dirname(finalPath), { recursive: true, mode: 0o750 });
      await fs.rename(tmpPath, finalPath);
      await fs.chmod(finalPath, 0o640).catch(() => undefined);

      await this.repo.update(row.id, {
        downloadStatus: 'DOWNLOADED',
        localFilePath: relative,
        fileFormat: format,
        fileSize: String(size),
        checksum: hash.digest('hex'),
        downloadAttempts: attempts,
        downloadedAt: new Date(),
        nextRetryAt: null,
        lastError: null,
      });
      await this.logs.add(row.physicalVerificationId, 'RECORDING_DOWNLOADED', 'Call recording saved to secure storage', null, {
        callRecordId: row.callAttemptId,
        sessionId: row.callSessionId,
        sizeBytes: size,
        format,
      });
      return true;
    } catch (error) {
      await fs.unlink(tmpPath).catch(() => undefined);
      const message = error instanceof Error ? error.message : String(error);
      const status = (error as { response?: { status?: number } })?.response?.status;
      const permanent =
        error instanceof TooLargeError ||
        (error instanceof TelephonyProviderError && !error.temporary) ||
        status === 401 ||
        status === 403;
      await this.fail(row, attempts, status ? `HTTP ${status}: ${message}` : message, !permanent);
      return false;
    }
  }

  private async fail(row: CallRecording, attempts: number, message: string, temporary: boolean): Promise<void> {
    const giveUp = !temporary || attempts >= MAX_DOWNLOAD_ATTEMPTS;
    const backoffMs = Math.min(2 ** attempts, 360) * 60 * 1000;
    await this.repo.update(row.id, {
      downloadStatus: giveUp ? 'FAILED' : 'PENDING',
      downloadAttempts: attempts,
      lastError: message.slice(0, 2000),
      nextRetryAt: giveUp ? null : new Date(Date.now() + backoffMs),
    });
    if (giveUp) {
      this.logger.error(`Recording ${row.id} download failed permanently: ${message}`);
    } else {
      this.logger.warn(`Recording ${row.id} download attempt ${attempts} failed: ${message}`);
    }
  }

  /** Re-queues a failed download (Super Admin action). */
  async requeue(recordingId: string): Promise<void> {
    await this.repo.update(
      { id: recordingId, downloadStatus: In(['FAILED']) },
      { downloadStatus: 'PENDING', nextRetryAt: new Date(), downloadAttempts: 0, lastError: null },
    );
  }

  latestDownloadedForAttempt(attemptId: string): Promise<CallRecording | null> {
    return this.repo.findOne({
      where: { callAttemptId: attemptId, downloadStatus: 'DOWNLOADED' },
      order: { createdAt: 'DESC' },
    });
  }

  forAttempt(attemptId: string): Promise<CallRecording | null> {
    return this.repo.findOne({ where: { callAttemptId: attemptId }, order: { createdAt: 'DESC' } });
  }

  openLocal(row: CallRecording): { stream: ReadStream; size: number; contentType: string; fileName: string } {
    if (!row.localFilePath) throw new NotFoundException('Recording file is not available');
    const full = path.resolve(this.root, row.localFilePath);
    if (!full.startsWith(this.root + path.sep) || !existsSync(full)) {
      throw new NotFoundException('Recording file is not available');
    }
    return {
      stream: createReadStream(full),
      size: Number(row.fileSize ?? 0),
      contentType: row.fileFormat === 'wav' ? 'audio/wav' : 'audio/mpeg',
      fileName: path.basename(full),
    };
  }

  /** Retention purge; off unless CALL_RECORDING_PURGE_ENABLED=true. Legal holds are never purged. */
  async purgeExpired(limit = 50): Promise<number> {
    if (!this.config.get<boolean>('calling.recordingPurgeEnabled')) return 0;
    const days = this.config.get<number>('calling.recordingRetentionDays') ?? 365;
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const rows = await this.repo.find({
      where: { downloadStatus: 'DOWNLOADED', legalHold: false, downloadedAt: LessThan(cutoff) },
      take: limit,
    });
    let purged = 0;
    for (const row of rows) {
      if (row.callSessionId) {
        const session = await this.sessionRepo.findOne({ where: { id: row.callSessionId }, select: ['id', 'legalHold'] });
        if (session?.legalHold) continue;
      }
      if (row.localFilePath) {
        const full = path.resolve(this.root, row.localFilePath);
        if (full.startsWith(this.root + path.sep)) await fs.unlink(full).catch(() => undefined);
      }
      await this.repo.update(row.id, { downloadStatus: 'PURGED', purgedAt: new Date() });
      purged += 1;
    }
    if (purged) this.logger.log(`Purged ${purged} call recording(s) older than ${days} days`);
    return purged;
  }

  async stats() {
    const rows = await this.repo
      .createQueryBuilder('r')
      .select('r.download_status', 'status')
      .addSelect('COUNT(*)', 'n')
      .addSelect('COALESCE(SUM(r.file_size), 0)', 'bytes')
      .groupBy('r.download_status')
      .getRawMany<{ status: string; n: string; bytes: string }>();
    return rows.map((r) => ({ status: r.status, count: Number(r.n), bytes: Number(r.bytes) }));
  }
}
