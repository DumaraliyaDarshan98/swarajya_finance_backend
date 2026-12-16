import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { SalaryPayable } from './salary-payable.entity';

export type SalaryPaymentMethod =
  | 'CASH'
  | 'CHEQUE'
  | 'RTGS'
  | 'NEFT'
  | 'UPI'
  | 'BANK_TRANSFER';

@Entity('employee_salary_payments')
@Index('IDX_salary_payments_payable', ['payableId'])
export class SalaryPayment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'payable_id', type: 'uuid' })
  payableId: string;

  @ManyToOne(() => SalaryPayable, (p) => p.payments, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'payable_id' })
  payable: SalaryPayable;

  @Column({ name: 'payee_name', type: 'varchar', length: 255 })
  payeeName: string;

  @Column({ name: 'pay_year', type: 'int' })
  payYear: number;

  @Column({ name: 'pay_month', type: 'int' })
  payMonth: number;

  @Column({
    name: 'total_salary_amount',
    type: 'decimal',
    precision: 14,
    scale: 2,
  })
  totalSalaryAmount: string;

  @Column({ type: 'decimal', precision: 14, scale: 2 })
  amount: string;

  @Column({ name: 'payment_date', type: 'date' })
  paymentDate: string;

  @Column({ name: 'payment_method', type: 'varchar', length: 32 })
  paymentMethod: SalaryPaymentMethod;

  @Column({
    name: 'transaction_reference',
    type: 'varchar',
    length: 120,
    nullable: true,
  })
  transactionReference: string | null;

  @Column({ name: 'cheque_number', type: 'varchar', length: 64, nullable: true })
  chequeNumber: string | null;

  @Column({ name: 'cheque_bank', type: 'varchar', length: 120, nullable: true })
  chequeBank: string | null;

  @Column({ name: 'cheque_date', type: 'date', nullable: true })
  chequeDate: string | null;

  @Column({ type: 'text', nullable: true })
  remarks: string | null;

  @Column({ name: 'recorded_by_user_id', type: 'uuid', nullable: true })
  recordedByUserId: string | null;

  @Column({
    name: 'expense_id',
    type: 'uuid',
    nullable: true,
    comment: 'Linked business_expenses row for Expense Monitoring sync',
  })
  expenseId: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
