import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/** Singleton row holding Super Admin field-agent payout rates. */
@Entity('field_agent_payout_settings')
export class FieldAgentPayoutSettings {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Flat fee credited per approved visit/case. */
  @Column({ name: 'case_price', type: 'decimal', precision: 12, scale: 2, default: 50 })
  casePrice: number;

  /** Petrol reimbursement rate per kilometre. */
  @Column({ name: 'petrol_rate_per_km', type: 'decimal', precision: 12, scale: 2, default: 12 })
  petrolRatePerKm: number;

  @Column({ name: 'updated_by', type: 'uuid', nullable: true })
  updatedBy: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
