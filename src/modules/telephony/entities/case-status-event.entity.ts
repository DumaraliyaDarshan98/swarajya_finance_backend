import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { PhysicalVerificationStatus } from '../../physical-verification/interfaces/physical-verification.interface';
import type { StatusEventProcessing } from '../calling/calling.types';

/**
 * Transactional outbox of PV case status transitions. Written in the same
 * transaction as the status change; consumed by the calling worker.
 */
@Entity('case_status_events')
@Index('idx_cse_pending', ['processingStatus', 'occurredAt'])
export class CaseStatusEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'physical_verification_id', type: 'varchar', length: 36 })
  @Index('idx_cse_case')
  physicalVerificationId: string;

  @Column({ name: 'case_number', type: 'varchar', length: 100, nullable: true })
  caseNumber: string | null;

  @Column({ name: 'previous_status', type: 'varchar', length: 50, nullable: true })
  previousStatus: PhysicalVerificationStatus | null;

  @Column({ name: 'new_status', type: 'varchar', length: 50 })
  newStatus: PhysicalVerificationStatus;

  /** SUBMIT, STATUS_UPDATE, ... */
  @Column({ type: 'varchar', length: 30 })
  source: string;

  @Column({ name: 'dedupe_key', type: 'varchar', length: 191, unique: true })
  dedupeKey: string;

  @Column({ name: 'verification_type_id', type: 'varchar', length: 36, nullable: true })
  verificationTypeId: string | null;

  @Column({ name: 'verification_subtype_id', type: 'varchar', length: 36, nullable: true })
  verificationSubtypeId: string | null;

  /** Applicant name, mobile, verification mode at trigger time. */
  @Column({ type: 'json', nullable: true })
  payload: Record<string, unknown> | null;

  @Column({ name: 'triggered_by', type: 'varchar', length: 36, nullable: true })
  triggeredBy: string | null;

  @Column({ name: 'occurred_at', type: 'datetime' })
  occurredAt: Date;

  @Column({ name: 'processing_status', type: 'varchar', length: 20, default: 'PENDING' })
  processingStatus: StatusEventProcessing;

  @Column({ name: 'processing_attempts', type: 'int', default: 0 })
  processingAttempts: number;

  @Column({ name: 'locked_until', type: 'datetime', nullable: true })
  lockedUntil: Date | null;

  @Column({ type: 'json', nullable: true })
  result: Record<string, unknown> | null;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage: string | null;

  @Column({ name: 'processed_at', type: 'datetime', nullable: true })
  processedAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
