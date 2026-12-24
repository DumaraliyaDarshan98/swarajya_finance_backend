import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { PhysicalVerification } from './physical-verification.entity';
import type {
  PhysicalVerificationStatus,
  PhysicalVisitAddressSnapshot,
} from '../interfaces/physical-verification.interface';
import type {
  PhysicalVisitAddressType,
  VisitFieldAgentSubmission,
} from '../interfaces/physical-verification-visit.interface';
import type { PhysicalFormStatement } from '../interfaces/physical-form-template.interface';

export type VisitRescheduleEntry = {
  /** YYYY-MM-DD the visit was moved from (null = never scheduled before). */
  from: string | null;
  to: string;
  reason: string;
  byUserId: string | null;
  byName: string | null;
  at: string;
};

export type VisitAutoAssignMeta = {
  declinedAgentUserIds?: string[];
  attempts?: number;
  lastSkipReason?: string | null;
};

@Entity('physical_verification_visits')
export class PhysicalVerificationVisit {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => PhysicalVerification, (parent) => parent.visits, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'physical_verification_id' })
  parent: PhysicalVerification;

  @Column({ name: 'physical_verification_id', type: 'uuid' })
  @Index()
  physicalVerificationId: string;

  @Column({ name: 'address_type', type: 'varchar', length: 20 })
  addressType: PhysicalVisitAddressType;

  @Column({ name: 'address_snapshot', type: 'json' })
  addressSnapshot: PhysicalVisitAddressSnapshot;

  @Column({ type: 'varchar', length: 50, default: 'IN_PROGRESS' })
  status: PhysicalVerificationStatus;

  @Column({ name: 'assigned_field_agent_user_id', type: 'uuid', nullable: true })
  @Index()
  assignedFieldAgentUserId: string | null;

  @Column({ name: 'assigned_field_agent_name', type: 'varchar', length: 255, nullable: true })
  assignedFieldAgentName: string | null;

  @Column({ name: 'assigned_at', type: 'timestamp', nullable: true })
  assignedAt: Date | null;

  @Column({ name: 'field_agent_submission', type: 'json', nullable: true })
  fieldAgentSubmission: VisitFieldAgentSubmission | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason: string | null;

  @Column({ name: 'admin_review_note', type: 'text', nullable: true })
  adminReviewNote: string | null;

  @Column({ name: 'form_template_id', type: 'uuid', nullable: true })
  formTemplateId: string | null;

  @Column({ name: 'custom_form_answers', type: 'json', nullable: true })
  customFormAnswers: Record<string, string | string[] | number | boolean | null> | null;

  @Column({
    name: 'form_match_percent',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
  })
  formMatchPercent: number | null;

  @Column({ name: 'form_auto_approved', type: 'boolean', default: false })
  formAutoApproved: boolean;

  @Column({ name: 'form_statement', type: 'json', nullable: true })
  formStatement: PhysicalFormStatement | null;

  /** Decline history + retry count for visit-level auto-assign pipeline. */
  @Column({ name: 'auto_assign_meta', type: 'json', nullable: true })
  autoAssignMeta: VisitAutoAssignMeta | null;

  /** Date the field agent moved the visit to (YYYY-MM-DD). */
  @Column({ name: 'rescheduled_to', type: 'date', nullable: true })
  rescheduledTo: string | null;

  /** Every reschedule, oldest first. */
  @Column({ name: 'reschedule_history', type: 'json', nullable: true })
  rescheduleHistory: VisitRescheduleEntry[] | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
