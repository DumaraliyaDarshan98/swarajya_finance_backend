import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import type { CallResponseStatus } from '../calling/calling.types';
import { CallSession } from './call-session.entity';

/** One keypad answer (or a failed try) to one questionnaire question. */
@Entity('call_responses')
@Unique('uq_cr_try', ['callAttemptId', 'questionKey', 'tryNumber'])
export class CallResponse {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'call_session_id', type: 'varchar', length: 36 })
  @Index('idx_cr_session')
  callSessionId: string;

  @ManyToOne(() => CallSession, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'call_session_id', foreignKeyConstraintName: 'fk_cr_session' })
  callSession?: CallSession;

  @Column({ name: 'call_attempt_id', type: 'varchar', length: 36 })
  callAttemptId: string;

  @Column({ name: 'question_id', type: 'varchar', length: 36, nullable: true })
  questionId: string | null;

  @Column({ name: 'question_key', type: 'varchar', length: 50 })
  questionKey: string;

  @Column({ name: 'question_title', type: 'varchar', length: 255, nullable: true })
  questionTitle: string | null;

  @Column({ name: 'try_number', type: 'int', default: 1 })
  tryNumber: number;

  @Column({ name: 'received_digit', type: 'varchar', length: 20, nullable: true })
  receivedDigit: string | null;

  @Column({ name: 'answer_value', type: 'varchar', length: 100, nullable: true })
  answerValue: string | null;

  @Column({ name: 'answer_label', type: 'varchar', length: 150, nullable: true })
  answerLabel: string | null;

  @Column({ name: 'response_status', type: 'varchar', length: 20 })
  responseStatus: CallResponseStatus;

  @Column({ name: 'answered_at', type: 'datetime' })
  answeredAt: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
