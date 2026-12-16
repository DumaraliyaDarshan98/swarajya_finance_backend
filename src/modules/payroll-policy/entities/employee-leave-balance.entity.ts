import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

@Entity('employee_leave_balances')
@Unique(['userId', 'leaveYear'])
export class EmployeeLeaveBalance {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'char', length: 36 })
  userId: string;

  @Column({ name: 'leave_year', type: 'int' })
  leaveYear: number;

  @Column({
    name: 'entitled_days',
    type: 'decimal',
    precision: 8,
    scale: 2,
    default: 0,
  })
  entitledDays: string;

  @Column({
    name: 'used_days',
    type: 'decimal',
    precision: 8,
    scale: 2,
    default: 0,
  })
  usedDays: string;

  @Column({
    name: 'balance_days',
    type: 'decimal',
    precision: 8,
    scale: 2,
    default: 0,
  })
  balanceDays: string;

  @Column({ name: 'joining_date', type: 'date', nullable: true })
  joiningDate: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
