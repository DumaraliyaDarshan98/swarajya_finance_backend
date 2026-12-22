import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import type { TelephonyProviderName } from '../interfaces/telephony.interface';
import type { RecordingDownloadStatus } from '../calling/calling.types';
import { PhysicalVerificationCall } from './physical-verification-call.entity';

@Entity('call_recordings')
@Unique('uq_crec_provider_id', ['provider', 'providerRecordingId'])
@Index('idx_crec_download', ['downloadStatus', 'nextRetryAt'])
export class CallRecording {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'call_session_id', type: 'varchar', length: 36, nullable: true })
  callSessionId: string | null;

  @Column({ name: 'call_attempt_id', type: 'varchar', length: 36 })
  @Index('idx_crec_attempt')
  callAttemptId: string;

  @ManyToOne(() => PhysicalVerificationCall, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'call_attempt_id', foreignKeyConstraintName: 'fk_crec_attempt' })
  callAttempt?: PhysicalVerificationCall;

  @Column({ name: 'physical_verification_id', type: 'varchar', length: 36 })
  physicalVerificationId: string;

  @Column({ type: 'varchar', length: 20 })
  provider: TelephonyProviderName;

  @Column({ name: 'provider_recording_id', type: 'varchar', length: 100 })
  providerRecordingId: string;

  /** Internal only — never returned to the browser. */
  @Column({ name: 'provider_recording_url', type: 'text' })
  providerRecordingUrl: string;

  @Column({ name: 'duration_seconds', type: 'int', nullable: true })
  durationSeconds: number | null;

  /** Relative to CALL_RECORDINGS_ROOT. */
  @Column({ name: 'local_file_path', type: 'varchar', length: 500, nullable: true })
  localFilePath: string | null;

  @Column({ name: 'file_format', type: 'varchar', length: 10, nullable: true })
  fileFormat: string | null;

  @Column({ name: 'file_size', type: 'bigint', nullable: true })
  fileSize: string | null;

  /** sha256 hex. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  checksum: string | null;

  @Column({ name: 'download_status', type: 'varchar', length: 20, default: 'PENDING' })
  downloadStatus: RecordingDownloadStatus;

  @Column({ name: 'download_attempts', type: 'int', default: 0 })
  downloadAttempts: number;

  @Column({ name: 'next_retry_at', type: 'datetime', nullable: true })
  nextRetryAt: Date | null;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @Column({ name: 'legal_hold', type: 'boolean', default: false })
  legalHold: boolean;

  @Column({ name: 'downloaded_at', type: 'datetime', nullable: true })
  downloadedAt: Date | null;

  @Column({ name: 'purged_at', type: 'datetime', nullable: true })
  purgedAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
