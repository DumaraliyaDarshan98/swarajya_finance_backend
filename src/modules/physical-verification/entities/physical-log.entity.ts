import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { PhysicalVerification } from './physical-verification.entity';

export type PhysicalLogAction =
  | 'CREATED'
  | 'UPDATED'
  | 'SUBMITTED'
  | 'AGENT_ASSIGNED'
  | 'AGENT_REASSIGNED'
  | 'AGENT_DECLINED'
  | 'VISIT_RESCHEDULED'
  | 'AUTO_ASSIGNED'
  | 'AUTO_ASSIGN_SKIPPED'
  | 'TRIP_STARTED'
  | 'TRIP_ENDED'
  | 'AGENT_DRAFT_SAVED'
  | 'AGENT_SUBMITTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'COMPLETED'
  | 'REOPENED'
  | 'FAILED'
  | 'AUTO_CALL_INITIATED'
  | 'AUTO_CALL_COMPLETED'
  | 'AUTO_CALL_FAILED'
  | 'RECORDING_RECEIVED'
  | 'CALL_RECALLED'
  | 'CALL_FAILED'
  | 'CALL_QUEUED'
  | 'CALL_SKIPPED'
  | 'CALL_RETRY_SCHEDULED'
  | 'CALL_OPTED_OUT'
  | 'CALL_QUESTIONNAIRE_COMPLETED'
  | 'RECORDING_DOWNLOADED'
  | 'RECORDING_ACCESSED'
  | 'DOCUMENT_APPROVED'
  | 'DOCUMENT_REJECTED'
  | 'DOCUMENT_FORM_SAVED'
  | 'STATEMENT_GENERATED'
  | 'STATEMENT_UPDATED'
  | 'STATUS_CHANGED'
  | 'FINAL_STATUS_SET';

@Entity('physical_logs')
export class PhysicalLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => PhysicalVerification, { onDelete: 'CASCADE' })
  physicalVerification: PhysicalVerification;

  @Column({ name: 'physical_verification_id', type: 'uuid' })
  @Index()
  physicalVerificationId: string;

  @Column({ name: 'physical_verification_visit_id', type: 'uuid', nullable: true })
  @Index()
  physicalVerificationVisitId: string | null;

  @Column({ type: 'varchar', length: 50 })
  action: PhysicalLogAction;

  @Column({ type: 'text' })
  message: string;

  @Column({ name: 'performed_by_user_id', type: 'uuid', nullable: true })
  performedByUserId: string | null;

  @Column({ name: 'performed_by_name', type: 'varchar', length: 255, nullable: true })
  performedByName: string | null;

  @Column({ type: 'json', nullable: true })
  metadata: Record<string, unknown> | null;

  @CreateDateColumn()
  createdAt: Date;
}
