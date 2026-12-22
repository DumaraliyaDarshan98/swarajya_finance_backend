import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import type { QuestionInputType } from '../calling/calling.types';
import { CallQuestionnaire } from './call-questionnaire.entity';
import { CallQuestionTranslation } from './call-question-translation.entity';
import { CallQuestionOption } from './call-question-option.entity';

@Entity('call_questions')
@Unique('uq_cqq_key', ['questionnaireId', 'questionKey'])
export class CallQuestion {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'questionnaire_id', type: 'varchar', length: 36 })
  questionnaireId: string;

  @ManyToOne(() => CallQuestionnaire, (q) => q.questions, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'questionnaire_id', foreignKeyConstraintName: 'fk_cqq_questionnaire' })
  questionnaire?: CallQuestionnaire;

  /** Stable across versions; options reference the next question by key. */
  @Column({ name: 'question_key', type: 'varchar', length: 50 })
  questionKey: string;

  @Column({ type: 'varchar', length: 255 })
  title: string;

  @Column({ name: 'question_order', type: 'int', default: 0 })
  questionOrder: number;

  @Column({ name: 'input_type', type: 'varchar', length: 20, default: 'DTMF_SINGLE' })
  inputType: QuestionInputType;

  @Column({ name: 'num_digits', type: 'int', default: 1 })
  numDigits: number;

  @Column({ name: 'is_required', type: 'boolean', default: true })
  isRequired: boolean;

  @Column({ name: 'timeout_seconds', type: 'int', default: 8 })
  timeoutSeconds: number;

  @Column({ name: 'max_attempts', type: 'int', default: 2 })
  maxAttempts: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @OneToMany(() => CallQuestionTranslation, (t) => t.question)
  translations?: CallQuestionTranslation[];

  @OneToMany(() => CallQuestionOption, (o) => o.question)
  options?: CallQuestionOption[];
}
