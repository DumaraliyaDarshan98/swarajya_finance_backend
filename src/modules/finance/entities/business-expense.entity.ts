import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type ExpenseCategory =
  | 'INTERNAL_SALARY'
  | 'FIELD_AGENT_SALARY'
  | 'FIELD_AGENT_WALLET'
  | 'FIELD_AGENT_WITHDRAWAL'
  | 'OPS'
  | 'MANUAL'
  | 'OTHER';

@Entity('business_expenses')
export class BusinessExpense {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 40 })
  @Index()
  category: ExpenseCategory;

  @Column({ type: 'varchar', length: 255 })
  title: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'decimal', precision: 14, scale: 2 })
  amount: string;

  @Column({ type: 'varchar', length: 10, default: 'INR' })
  currency: string;

  @Column({ name: 'expense_date', type: 'date' })
  @Index()
  expenseDate: string;

  @Column({ name: 'expense_year', type: 'int' })
  expenseYear: number;

  @Column({ name: 'expense_month', type: 'int' })
  expenseMonth: number;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ name: 'user_name', type: 'varchar', length: 255, nullable: true })
  userName: string | null;

  @Column({ name: 'source_type', type: 'varchar', length: 64, nullable: true })
  sourceType: string | null;

  @Column({ name: 'source_id', type: 'varchar', length: 64, nullable: true })
  sourceId: string | null;

  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true })
  createdByUserId: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
