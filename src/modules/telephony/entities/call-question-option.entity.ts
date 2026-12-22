import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { CallQuestion } from './call-question.entity';

@Entity('call_question_options')
@Unique('uq_cqo_digit', ['questionId', 'digit'])
export class CallQuestionOption {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'question_id', type: 'varchar', length: 36 })
  questionId: string;

  @ManyToOne(() => CallQuestion, (q) => q.options, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'question_id', foreignKeyConstraintName: 'fk_cqo_question' })
  question?: CallQuestion;

  @Column({ type: 'varchar', length: 10 })
  digit: string;

  @Column({ name: 'option_label', type: 'varchar', length: 150 })
  optionLabel: string;

  @Column({ name: 'answer_value', type: 'varchar', length: 100 })
  answerValue: string;

  /** Question key (not id) so the branch survives version cloning. NULL = next by order. */
  @Column({ name: 'next_question_key', type: 'varchar', length: 50, nullable: true })
  nextQuestionKey: string | null;

  @Column({ name: 'is_terminal', type: 'boolean', default: false })
  isTerminal: boolean;

  /** Customer asked not to be called again: records an opt-out. */
  @Column({ name: 'marks_opt_out', type: 'boolean', default: false })
  marksOptOut: boolean;
}
