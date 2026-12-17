import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  Index,
  Unique,
} from 'typeorm';
import { User } from './user.entity';

/**
 * Many-to-many reporting edges: `user` reports to `reportingPerson`.
 * Supports multi-level hierarchy and multiple reporting persons per user.
 */
@Entity('user_reporting_relationships')
@Unique('uq_user_reporting_pair', ['userId', 'reportingPersonId'])
@Index('idx_urr_user_id', ['userId'])
@Index('idx_urr_reporting_person_id', ['reportingPersonId'])
export class UserReportingRelationship {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'reporting_person_id', type: 'uuid' })
  reportingPersonId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'reporting_person_id' })
  reportingPerson: User;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
