import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from 'typeorm';
import type { CallLanguage } from '../calling/calling.types';
import { CallQuestion } from './call-question.entity';

@Entity('call_question_translations')
@Unique('uq_cqt_lang', ['questionId', 'languageCode'])
export class CallQuestionTranslation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'question_id', type: 'varchar', length: 36 })
  questionId: string;

  @ManyToOne(() => CallQuestion, (q) => q.translations, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'question_id', foreignKeyConstraintName: 'fk_cqt_question' })
  question?: CallQuestion;

  @Column({ name: 'language_code', type: 'varchar', length: 5 })
  languageCode: CallLanguage;

  @Column({ name: 'spoken_text', type: 'text' })
  spokenText: string;

  /** File name inside CALL_PROMPTS_ROOT; played instead of TTS when set. */
  @Column({ name: 'audio_file_path', type: 'varchar', length: 255, nullable: true })
  audioFilePath: string | null;
}
