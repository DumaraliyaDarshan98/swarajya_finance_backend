import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * PENDING             – waiting for the client to approve or reject
 * ACCEPTED            – approved by the client (billable)
 * REJECTED            – rejected by the client; platform must resend or confirm the rejection
 * REJECTION_CONFIRMED – platform agreed with the client's rejection (final, not billable)
 */
export type PhysicalMisStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'REJECTION_CONFIRMED';

export type PhysicalMisActivityAction =
  | 'CREATED'
  | 'APPROVED'
  | 'REJECTED'
  | 'EDITED'
  | 'RESENT'
  | 'REJECTION_CONFIRMED'
  | 'COMMENT';

export type PhysicalMisActivity = {
  id: string;
  action: PhysicalMisActivityAction;
  side: 'CLIENT' | 'PLATFORM' | 'SYSTEM';
  byUserId: string | null;
  byName: string | null;
  message: string | null;
  /** Amount changes for EDITED entries. */
  changes?: { line: string; field: 'unitRate' | 'quantity' | 'amount'; from: number; to: number }[];
  statusBefore?: PhysicalMisStatus;
  statusAfter?: PhysicalMisStatus;
  at: string;
};

export type PhysicalMisBillingLine = {
  verificationTypeId: string;
  verificationSubCategoryId: string;
  verificationTypeName?: string;
  verificationSubCategoryName?: string;
  unitRate: number;
  /** Document count; missing on older rows = 1. amount = unitRate × quantity unless edited. */
  quantity?: number;
  amount: number;
};

/** Case details for MIS entered directly, without a physical verification case. */
export type PhysicalMisManualCase = {
  customerName: string;
  requestNumber: string | null;
  product: string | null;
  closedAt: string | null;
};

@Entity('physical_verification_mis')
export class PhysicalVerificationMis {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'client_id', type: 'varchar', length: 36 })
  @Index()
  clientId: string;

  /** Null for manually entered MIS (see `manualCase`). */
  @Column({ name: 'physical_verification_id', type: 'varchar', length: 36, nullable: true })
  @Index({ unique: true })
  physicalVerificationId: string | null;

  @Column({ name: 'manual_case', type: 'json', nullable: true })
  manualCase: PhysicalMisManualCase | null;

  @Column({ type: 'varchar', length: 20, default: 'PENDING' })
  status: PhysicalMisStatus;

  @Column({ name: 'billing_preview', type: 'json', nullable: true })
  billingPreview: PhysicalMisBillingLine[] | null;

  @Column({ name: 'reject_reason', type: 'text', nullable: true })
  rejectReason: string | null;

  /** Comments and workflow history (client and platform side), oldest first. */
  @Column({ type: 'json', nullable: true })
  activity: PhysicalMisActivity[] | null;

  @Column({ name: 'decided_by_user_id', type: 'varchar', length: 36, nullable: true })
  decidedByUserId: string | null;

  @Column({ name: 'decided_at', type: 'timestamp', nullable: true })
  decidedAt: Date | null;

  /** Set when included in a monthly client invoice (prevents double billing). */
  @Column({ name: 'invoice_id', type: 'uuid', nullable: true })
  @Index()
  invoiceId: string | null;

  @Column({ name: 'billed_at', type: 'datetime', nullable: true })
  billedAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
