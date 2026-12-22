import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import type { ConsentStatus } from '../calling/calling.types';

/** Per-number calling consent / suppression (opt-out, DNC). */
@Entity('calling_consents')
@Unique('uq_ccons_mobile_scope', ['mobileNumber', 'scope'])
export class CallingConsent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** E.164, e.g. +919876543210. */
  @Column({ name: 'mobile_number', type: 'varchar', length: 20 })
  mobileNumber: string;

  @Column({ name: 'consent_status', type: 'varchar', length: 20 })
  consentStatus: ConsentStatus;

  /** ALL or SERVICE_CALLS. */
  @Column({ type: 'varchar', length: 20, default: 'ALL' })
  scope: string;

  /** CUSTOMER_IVR, CUSTOMER_REQUEST, ADMIN, IMPORT. */
  @Column({ type: 'varchar', length: 30 })
  source: string;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ name: 'recorded_by', type: 'varchar', length: 36, nullable: true })
  recordedBy: string | null;

  @Column({ name: 'physical_verification_id', type: 'varchar', length: 36, nullable: true })
  physicalVerificationId: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
