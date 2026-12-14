import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
  Unique,
} from 'typeorm';

export type TrainingNoticeType =
  | 'EXPIRY_REMINDER'
  | 'BUFFER_REMINDER';

@Entity('training_notification_logs')
@Unique(['userId', 'certificateId', 'noticeType', 'noticeDate'])
export class TrainingNotificationLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Index()
  @Column({ name: 'certificate_id', type: 'uuid' })
  certificateId: string;

  @Column({ name: 'notice_type', type: 'varchar', length: 40 })
  noticeType: TrainingNoticeType;

  /** Calendar date YYYY-MM-DD (UTC) used for once-per-day dedupe. */
  @Column({ name: 'notice_date', type: 'varchar', length: 10 })
  noticeDate: string;

  @Column({ name: 'days_remaining', type: 'int', nullable: true })
  daysRemaining: number | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
