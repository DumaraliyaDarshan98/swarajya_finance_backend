import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type LeaveLedgerEntryType =
  | 'ENTITLEMENT'
  | 'PAID_LEAVE_USED'
  | 'PAID_LEAVE_RESTORED'
  | 'UNPAID_LOP'
  | 'WAIVED'
  | 'ADJUSTMENT';

export type LeaveLedgerSource =
  | 'SYSTEM'
  | 'SALARY_GENERATE'
  | 'MANUAL'
  | 'ADMIN_WAIVE'
  | 'LEAVE_REVIEW';

@Entity('employee_leave_ledger')
export class EmployeeLeaveLedger {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'char', length: 36 })
  userId: string;

  @Column({ name: 'leave_year', type: 'int' })
  leaveYear: number;

  @Column({ name: 'leave_month', type: 'int', nullable: true })
  leaveMonth: number | null;

  @Column({ name: 'entry_type', type: 'varchar', length: 32 })
  entryType: LeaveLedgerEntryType;

  @Column({ type: 'decimal', precision: 8, scale: 2, default: 0 })
  days: string;

  @Column({ type: 'varchar', length: 32, default: 'SYSTEM' })
  source: LeaveLedgerSource;

  @Column({ name: 'salary_payable_id', type: 'char', length: 36, nullable: true })
  salaryPayableId: string | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ name: 'created_by_user_id', type: 'char', length: 36, nullable: true })
  createdByUserId: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
