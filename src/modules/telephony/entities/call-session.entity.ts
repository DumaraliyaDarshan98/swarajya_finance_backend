import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { PhysicalVerification } from '../../physical-verification/entities/physical-verification.entity';
import type { PhysicalVerificationStatus } from '../../physical-verification/interfaces/physical-verification.interface';
import { CallingConfiguration } from './calling-configuration.entity';
import type { TelephonyCallType, TelephonyProviderName } from '../interfaces/telephony.interface';
import type {
  CallLanguage,
  CallSessionOrigin,
  CallSessionStatus,
  QuestionnaireRunStatus,
  QuestionnaireSnapshot,
} from '../calling/calling.types';

/** One logical customer call (with retries). Questionnaire + language are frozen at creation. */
@Entity('call_sessions')
@Index('idx_cs_due', ['sessionStatus', 'nextAttemptAt'])
export class CallSession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'physical_verification_id', type: 'varchar', length: 36 })
  @Index('idx_cs_case')
  physicalVerificationId: string;

  @ManyToOne(() => PhysicalVerification, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'physical_verification_id',
    foreignKeyConstraintName: 'fk_cs_physical_verification',
  })
  physicalVerification?: PhysicalVerification;

  @Column({ name: 'case_number', type: 'varchar', length: 100, nullable: true })
  caseNumber: string | null;

  @Column({ type: 'varchar', length: 20 })
  provider: TelephonyProviderName;

  @Column({ name: 'calling_configuration_id', type: 'varchar', length: 36, nullable: true })
  @Index('idx_cs_config')
  callingConfigurationId: string | null;

  @ManyToOne(() => CallingConfiguration, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'calling_configuration_id',
    foreignKeyConstraintName: 'fk_cs_configuration',
  })
  callingConfiguration?: CallingConfiguration | null;

  @Column({ name: 'questionnaire_id', type: 'varchar', length: 36, nullable: true })
  questionnaireId: string | null;

  @Column({ name: 'questionnaire_version', type: 'int', nullable: true })
  questionnaireVersion: number | null;

  @Column({ name: 'questionnaire_snapshot', type: 'json', nullable: true })
  questionnaireSnapshot: QuestionnaireSnapshot | null;

  @Column({ name: 'call_type', type: 'varchar', length: 50 })
  callType: TelephonyCallType;

  @Column({ name: 'trigger_status', type: 'varchar', length: 50, nullable: true })
  triggerStatus: PhysicalVerificationStatus | null;

  @Column({ name: 'previous_status', type: 'varchar', length: 50, nullable: true })
  previousStatus: PhysicalVerificationStatus | null;

  @Column({ name: 'verification_type_id', type: 'varchar', length: 36, nullable: true })
  verificationTypeId: string | null;

  @Column({ name: 'verification_subtype_id', type: 'varchar', length: 36, nullable: true })
  verificationSubtypeId: string | null;

  @Column({ name: 'customer_mobile', type: 'varchar', length: 20 })
  customerMobile: string;

  @Column({ type: 'varchar', length: 5, default: 'en' })
  language: CallLanguage;

  @Column({ name: 'language_note', type: 'varchar', length: 255, nullable: true })
  languageNote: string | null;

  @Column({ name: 'session_status', type: 'varchar', length: 20, default: 'QUEUED' })
  sessionStatus: CallSessionStatus;

  @Column({ name: 'questionnaire_status', type: 'varchar', length: 20, default: 'NOT_APPLICABLE' })
  questionnaireStatus: QuestionnaireRunStatus;

  @Column({ name: 'trigger_event_id', type: 'varchar', length: 36, nullable: true })
  triggerEventId: string | null;

  /** sha256(case | event key | configuration) — one session per automatic trigger. */
  @Column({ name: 'idempotency_key', type: 'varchar', length: 64, unique: true })
  idempotencyKey: string;

  @Column({ type: 'varchar', length: 10, default: 'AUTO' })
  origin: CallSessionOrigin;

  @Column({ name: 'initiated_by', type: 'varchar', length: 36, nullable: true })
  initiatedBy: string | null;

  @Column({ type: 'text', nullable: true })
  remarks: string | null;

  @Column({ name: 'attempt_count', type: 'int', default: 0 })
  attemptCount: number;

  @Column({ name: 'max_attempts', type: 'int', default: 3 })
  maxAttempts: number;

  @Column({ name: 'retry_interval_minutes', type: 'int', default: 30 })
  retryIntervalMinutes: number;

  @Column({ name: 'next_attempt_at', type: 'datetime', nullable: true })
  nextAttemptAt: Date | null;

  @Column({ name: 'locked_until', type: 'datetime', nullable: true })
  lockedUntil: Date | null;

  @Column({ name: 'calling_hours_start', type: 'varchar', length: 5, nullable: true })
  callingHoursStart: string | null;

  @Column({ name: 'calling_hours_end', type: 'varchar', length: 5, nullable: true })
  callingHoursEnd: string | null;

  @Column({ name: 'caller_id', type: 'varchar', length: 30, nullable: true })
  callerId: string | null;

  @Column({ name: 'last_outcome', type: 'varchar', length: 30, nullable: true })
  lastOutcome: string | null;

  @Column({ name: 'failure_reason', type: 'text', nullable: true })
  failureReason: string | null;

  @Column({ name: 'legal_hold', type: 'boolean', default: false })
  legalHold: boolean;

  @Column({ name: 'started_at', type: 'datetime', nullable: true })
  startedAt: Date | null;

  @Column({ name: 'completed_at', type: 'datetime', nullable: true })
  completedAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
