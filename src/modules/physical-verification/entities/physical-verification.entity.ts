import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  OneToMany,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { Client } from '../../client/entities/client.entity';
import { PhysicalVerificationVisit } from './physical-verification-visit.entity';
import type {
  DocumentTypeVerification,
  FieldAgentSubmission,
  PhysicalPartyDetails,
  PhysicalReportPayload,
  PhysicalVerificationStatus,
} from '../interfaces/physical-verification.interface';
import type { PhysicalVerificationPriority } from '../interfaces/physical-verification-visit.interface';
import type { PhysicalFormStatement } from '../interfaces/physical-form-template.interface';

export const PHYSICAL_VERIFICATION_MODES = [
  'DOCUMENT',
  'FIELD',
  'FIELD_AND_DOCUMENT',
] as const;
export type PhysicalVerificationMode = (typeof PHYSICAL_VERIFICATION_MODES)[number];

export const modeNeedsAddress = (mode: PhysicalVerificationMode | null | undefined) =>
  mode !== 'DOCUMENT';
export const modeNeedsDocuments = (mode: PhysicalVerificationMode | null | undefined) =>
  mode !== 'FIELD';

export const PHYSICAL_FINAL_STATUSES = ['POSITIVE', 'NEGATIVE', 'REFER'] as const;
export type PhysicalFinalStatus = (typeof PHYSICAL_FINAL_STATUSES)[number];

@Entity('physical_verifications')
@Index('idx_pv_client_status', ['clientId', 'status'])
export class PhysicalVerification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Client, { nullable: false })
  client: Client;

  @Column({ name: 'client_id', type: 'varchar', length: 36 })
  @Index()
  clientId: string;

  /**
   * DOCUMENT: no addresses / field visits, back-office document check only.
   * FIELD: address visits only, no documents step.
   * FIELD_AND_DOCUMENT: both (default; matches pre-existing cases).
   */
  @Column({
    name: 'verification_mode',
    type: 'varchar',
    length: 30,
    default: 'FIELD_AND_DOCUMENT',
  })
  verificationMode: PhysicalVerificationMode;

  @Column({ name: 'physical_verification_type', type: 'varchar', length: 50, nullable: true })
  physicalVerificationType: string | null;

  @Column({ name: 'fi_type', type: 'varchar', length: 50, nullable: true })
  fiType: string | null;

  @Column({ name: 'verification_sub_category', type: 'varchar', length: 100, nullable: true })
  verificationSubCategory: string | null;

  /** Multi type/sub pairs for billing; quantity = document count billed (default 1). */
  @Column({ name: 'verification_selections', type: 'json', nullable: true })
  verificationSelections:
    | { verificationTypeId: string; verificationSubCategoryId: string; quantity?: number }[]
    | null;

  @Column({ name: 'applicant', type: 'json' })
  applicant: PhysicalPartyDetails;

  @Column({ name: 'has_co_applicant', type: 'boolean', default: false })
  hasCoApplicant: boolean;

  @Column({ name: 'co_applicant', type: 'json', nullable: true })
  coApplicant: PhysicalPartyDetails | null;

  /** Joined text summary for reports / legacy. */
  @Column({ name: 'complete_remark', type: 'text', nullable: true })
  completeRemark: string | null;

  @Column({ name: 'complete_remarks', type: 'json', nullable: true })
  completeRemarks: { title?: string; remark?: string; addressKey?: string | null }[] | null;

  @Column({ name: 'document_type_verifications', type: 'json', nullable: true })
  documentTypeVerifications: DocumentTypeVerification[] | null;

  @Column({ name: 'report_payload', type: 'json', nullable: true })
  reportPayload: PhysicalReportPayload | null;

  @Column({ type: 'varchar', length: 50, default: 'DRAFT' })
  status: PhysicalVerificationStatus;

  @Column({ type: 'varchar', length: 20, default: 'MEDIUM' })
  priority: PhysicalVerificationPriority;

  @OneToMany(() => PhysicalVerificationVisit, (visit) => visit.parent)
  visits: PhysicalVerificationVisit[];

  @Column({ name: 'report_generated_at', type: 'timestamp', nullable: true })
  reportGeneratedAt: Date | null;

  /** Denormalized for search/listing */
  @Column({ name: 'agreement_number', type: 'varchar', length: 100, nullable: true })
  @Index()
  agreementNumber: string | null;

  @Column({ name: 'customer_name', type: 'varchar', length: 191, nullable: true })
  @Index()
  customerName: string | null;

  @Column({ name: 'product', type: 'varchar', length: 100, nullable: true })
  product: string | null;

  @Column({ name: 'mobile', type: 'varchar', length: 20, nullable: true })
  mobile: string | null;

  @Column({ name: 'city', type: 'varchar', length: 100, nullable: true })
  city: string | null;

  @Column({ name: 'assigned_field_agent_user_id', type: 'varchar', length: 36, nullable: true })
  @Index()
  assignedFieldAgentUserId: string | null;

  @Column({ name: 'assigned_field_agent_name', type: 'varchar', length: 191, nullable: true })
  assignedFieldAgentName: string | null;

  @Column({ name: 'assigned_at', type: 'timestamp', nullable: true })
  assignedAt: Date | null;

  @Column({ name: 'field_agent_submission', type: 'json', nullable: true })
  fieldAgentSubmission: FieldAgentSubmission | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason: string | null;

  @Column({ name: 'admin_review_note', type: 'text', nullable: true })
  adminReviewNote: string | null;

  /** User who created the case; drafts stay private to the creator's side until submitted. */
  @Column({ name: 'created_by_user_id', type: 'varchar', length: 36, nullable: true })
  @Index('idx_pv_created_by')
  createdByUserId: string | null;

  @Column({ name: 'submitted_at', type: 'datetime', nullable: true })
  submittedAt: Date | null;

  @Column({ name: 'final_status', type: 'varchar', length: 20, nullable: true })
  finalStatus: PhysicalFinalStatus | null;

  @Column({ name: 'final_status_remark', type: 'text', nullable: true })
  finalStatusRemark: string | null;

  @Column({ name: 'final_status_by_user_id', type: 'varchar', length: 36, nullable: true })
  finalStatusByUserId: string | null;

  @Column({ name: 'final_status_by_name', type: 'varchar', length: 255, nullable: true })
  finalStatusByName: string | null;

  @Column({ name: 'final_status_at', type: 'datetime', nullable: true })
  finalStatusAt: Date | null;

  /** Overall verification statement for the report; required before the report is generated. */
  @Column({ name: 'report_statement', type: 'json', nullable: true })
  reportStatement: PhysicalFormStatement | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
