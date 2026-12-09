import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type ClientBillingTaxSelection = {
  taxId: string;
  /** Rate percent applied for this client (defaults from tax master). */
  ratePercent: number;
};

export type ClientVerificationPriceRow = {
  verificationTypeId: string;
  verificationSubCategoryId: string;
  amount: number;
};

@Entity('client_billing_configs')
export class ClientBillingConfig {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ name: 'client_id', type: 'uuid' })
  clientId: string;

  @Column({
    name: 'monthly_server_cost',
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
  })
  monthlyServerCost: number;

  @Column({
    name: 'monthly_sms_cost',
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
  })
  monthlySmsCost: number;

  @Column({
    name: 'petrol_cost_per_km',
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
  })
  petrolCostPerKm: number;

  @Column({ type: 'varchar', length: 8, default: 'INR' })
  currency: string;

  /** Selected taxes applied on monthly charges. */
  @Column({ name: 'taxes', type: 'json', nullable: true })
  taxes: ClientBillingTaxSelection[] | null;

  /** Verification type + sub type unit prices. */
  @Column({ name: 'verification_prices', type: 'json', nullable: true })
  verificationPrices: ClientVerificationPriceRow[] | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  notes: string | null;

  @Column({ name: 'updated_by', type: 'varchar', length: 36, nullable: true })
  updatedBy: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
