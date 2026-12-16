import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type PhysicalMisStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED';

export type PhysicalMisBillingLine = {
  verificationTypeId: string;
  verificationSubCategoryId: string;
  verificationTypeName?: string;
  verificationSubCategoryName?: string;
  unitRate: number;
  amount: number;
};

@Entity('physical_verification_mis')
export class PhysicalVerificationMis {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'client_id', type: 'varchar', length: 36 })
  @Index()
  clientId: string;

  @Column({ name: 'physical_verification_id', type: 'varchar', length: 36 })
  @Index({ unique: true })
  physicalVerificationId: string;

  @Column({ type: 'varchar', length: 20, default: 'PENDING' })
  status: PhysicalMisStatus;

  @Column({ name: 'billing_preview', type: 'json', nullable: true })
  billingPreview: PhysicalMisBillingLine[] | null;

  @Column({ name: 'reject_reason', type: 'text', nullable: true })
  rejectReason: string | null;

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
