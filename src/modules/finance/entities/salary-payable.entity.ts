import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { SalaryPayment } from './salary-payment.entity';

export type SalaryPayeeType = 'INTERNAL_USER' | 'FIELD_AGENT';

export type SalaryPaymentStatus =
  | 'PENDING'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'ON_HOLD';

@Entity('employee_salary_payables')
@Unique('UQ_salary_payable_period', [
  'payeeType',
  'payeeUserId',
  'payYear',
  'payMonth',
])
@Index('IDX_salary_payable_period', ['payYear', 'payMonth'])
@Index('IDX_salary_payable_status', ['status'])
export class SalaryPayable {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'payee_type', type: 'varchar', length: 32 })
  payeeType: SalaryPayeeType;

  @Column({ name: 'payee_user_id', type: 'uuid' })
  payeeUserId: string;

  @Column({ name: 'payee_profile_id', type: 'uuid', nullable: true })
  payeeProfileId: string | null;

  @Column({ name: 'payee_name', type: 'varchar', length: 255 })
  payeeName: string;

  @Column({ name: 'payee_code', type: 'varchar', length: 64, nullable: true })
  payeeCode: string | null;

  @Column({ name: 'pay_year', type: 'int' })
  payYear: number;

  @Column({ name: 'pay_month', type: 'int' })
  payMonth: number;

  @Column({ type: 'varchar', length: 10, default: 'INR' })
  currency: string;

  @Column({
    name: 'total_salary',
    type: 'decimal',
    precision: 14,
    scale: 2,
    default: 0,
  })
  totalSalary: string;

  @Column({
    name: 'amount_paid',
    type: 'decimal',
    precision: 14,
    scale: 2,
    default: 0,
  })
  amountPaid: string;

  @Column({
    name: 'balance_due',
    type: 'decimal',
    precision: 14,
    scale: 2,
    default: 0,
  })
  balanceDue: string;

  @Column({ type: 'varchar', length: 20, default: 'PENDING' })
  status: SalaryPaymentStatus;

  @Column({ name: 'salary_structure_snapshot', type: 'json', nullable: true })
  salaryStructureSnapshot: Record<string, unknown> | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ name: 'generated_by_user_id', type: 'uuid', nullable: true })
  generatedByUserId: string | null;

  @OneToMany(() => SalaryPayment, (p) => p.payable)
  payments: SalaryPayment[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
