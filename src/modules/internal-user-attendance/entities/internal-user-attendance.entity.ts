import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

export type IuAttendanceStatus =
  | 'Present'
  | 'Absent'
  | 'Half Day'
  | 'Leave'
  | 'Unpaid Leave';
export type IuCheckSource = 'MANUAL' | 'AUTO' | 'AUTO_CONTINUATION' | 'SYSTEM';
export type IuCheckoutReason =
  | 'MANUAL'
  | 'REMINDER_TIMEOUT'
  | 'INACTIVITY_BEFORE_MIDNIGHT'
  | 'MIDNIGHT_CLOSE'
  | 'NEXT_DAY_CONTINUATION'
  | 'LOGOUT'
  | null;

@Entity('internal_user_attendance')
@Unique('UQ_iu_attendance_user_date', ['userId', 'attendanceDate'])
export class InternalUserAttendance {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  @Index()
  userId: string;

  @Column({ name: 'user_name', type: 'varchar', length: 255, nullable: true })
  userName: string | null;

  @Column({ name: 'user_email', type: 'varchar', length: 255, nullable: true })
  userEmail: string | null;

  @Column({ name: 'custom_role_name', type: 'varchar', length: 200, nullable: true })
  customRoleName: string | null;

  /** IST calendar date YYYY-MM-DD */
  @Column({ name: 'attendance_date', type: 'date' })
  @Index()
  attendanceDate: string;

  @Column({ name: 'check_in_at', type: 'datetime' })
  checkInAt: Date;

  @Column({ name: 'check_out_at', type: 'datetime', nullable: true })
  checkOutAt: Date | null;

  @Column({ name: 'status', type: 'varchar', length: 20, default: 'Present' })
  status: IuAttendanceStatus;

  /** Set when day is marked from an approved leave request. */
  @Column({ name: 'leave_request_id', type: 'char', length: 36, nullable: true })
  leaveRequestId: string | null;

  @Column({ name: 'check_in_source', type: 'varchar', length: 32, default: 'MANUAL' })
  checkInSource: IuCheckSource;

  @Column({ name: 'check_out_source', type: 'varchar', length: 32, nullable: true })
  checkOutSource: IuCheckSource | null;

  @Column({ name: 'check_out_reason', type: 'varchar', length: 64, nullable: true })
  checkOutReason: IuCheckoutReason;

  /** Set by 21:00 IST job when checked-in without checkout */
  @Column({ name: 'reminder_9pm_due', type: 'boolean', default: false })
  reminder9pmDue: boolean;

  @Column({ name: 'reminder_9pm_sent_at', type: 'datetime', nullable: true })
  reminder9pmSentAt: Date | null;

  /** User confirmed "still working" — do not auto-checkout for reminder timeout */
  @Column({ name: 'reminder_9pm_ack_at', type: 'datetime', nullable: true })
  reminder9pmAckAt: Date | null;

  @Column({ name: 'still_working_confirmed', type: 'boolean', default: false })
  stillWorkingConfirmed: boolean;

  /** Snapshot of user last activity at checkout / for audit */
  @Column({ name: 'last_activity_at', type: 'datetime', nullable: true })
  lastActivityAt: Date | null;

  @Column({ name: 'is_overnight_session', type: 'boolean', default: false })
  isOvernightSession: boolean;

  @Column({ name: 'continued_from_date', type: 'date', nullable: true })
  continuedFromDate: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
