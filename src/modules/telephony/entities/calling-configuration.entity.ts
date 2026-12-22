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
import { CallQuestionnaire } from './call-questionnaire.entity';
import type { PhysicalVerificationStatus } from '../../physical-verification/interfaces/physical-verification.interface';
import type { PhysicalVerificationMode } from '../../physical-verification/entities/physical-verification.entity';
import type { TelephonyCallType, TelephonyProviderName } from '../interfaces/telephony.interface';
import type { CallLanguage, RepeatPolicy } from '../calling/calling.types';

@Entity('calling_configurations')
@Index('idx_cc_match', ['triggerStatus', 'isActive'])
export class CallingConfiguration {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 150 })
  name: string;

  /** NULL = all verification types (only valid with isGlobalFallback). */
  @Column({ name: 'verification_type_id', type: 'varchar', length: 36, nullable: true })
  verificationTypeId: string | null;

  /** NULL = all sub-categories of the type. */
  @Column({ name: 'verification_subtype_id', type: 'varchar', length: 36, nullable: true })
  verificationSubtypeId: string | null;

  @Column({ name: 'is_global_fallback', type: 'boolean', default: false })
  isGlobalFallback: boolean;

  @Column({ name: 'trigger_status', type: 'varchar', length: 50 })
  triggerStatus: PhysicalVerificationStatus;

  /** Optional: only fire when the case came from one of these statuses. */
  @Column({ name: 'from_statuses', type: 'json', nullable: true })
  fromStatuses: PhysicalVerificationStatus[] | null;

  /** Optional: restrict to verification modes (NULL = all). */
  @Column({ name: 'verification_modes', type: 'json', nullable: true })
  verificationModes: PhysicalVerificationMode[] | null;

  @Column({ name: 'call_type', type: 'varchar', length: 50 })
  callType: TelephonyCallType;

  /** Any version of the questionnaire family; the latest PUBLISHED version is used at call time. */
  @Column({ name: 'questionnaire_id', type: 'varchar', length: 36, nullable: true })
  questionnaireId: string | null;

  @ManyToOne(() => CallQuestionnaire, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'questionnaire_id', foreignKeyConstraintName: 'fk_cc_questionnaire' })
  questionnaire?: CallQuestionnaire | null;

  @Column({ name: 'default_language', type: 'varchar', length: 5, default: 'en' })
  defaultLanguage: CallLanguage;

  @Column({ name: 'allowed_languages', type: 'json', nullable: true })
  allowedLanguages: CallLanguage[] | null;

  /** NULL = TELEPHONY_PROVIDER from the environment. */
  @Column({ type: 'varchar', length: 20, nullable: true })
  provider: TelephonyProviderName | null;

  @Column({ name: 'caller_id', type: 'varchar', length: 30, nullable: true })
  callerId: string | null;

  /** Higher wins within the same matching tier. */
  @Column({ type: 'int', default: 100 })
  priority: number;

  @Column({ name: 'repeat_policy', type: 'varchar', length: 20, default: 'ONCE_PER_CASE' })
  repeatPolicy: RepeatPolicy;

  @Column({ name: 'max_attempts', type: 'int', default: 3 })
  maxAttempts: number;

  @Column({ name: 'retry_interval_minutes', type: 'int', default: 30 })
  retryIntervalMinutes: number;

  /** HH:mm in CALL_TIMEZONE; NULL = environment default. */
  @Column({ name: 'calling_hours_start', type: 'varchar', length: 5, nullable: true })
  callingHoursStart: string | null;

  @Column({ name: 'calling_hours_end', type: 'varchar', length: 5, nullable: true })
  callingHoursEnd: string | null;

  @Column({ name: 'effective_from', type: 'datetime', nullable: true })
  effectiveFrom: Date | null;

  @Column({ name: 'effective_to', type: 'datetime', nullable: true })
  effectiveTo: Date | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @Column({ name: 'created_by', type: 'varchar', length: 36, nullable: true })
  createdBy: string | null;

  @Column({ name: 'updated_by', type: 'varchar', length: 36, nullable: true })
  updatedBy: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
