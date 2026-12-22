import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import type { TelephonyCallType } from '../interfaces/telephony.interface';
import type {
  CallLanguage,
  QuestionnaireMessages,
  QuestionnairePublicationStatus,
} from '../calling/calling.types';
import { CallQuestion } from './call-question.entity';

/** One version of a questionnaire. Versions of the same questionnaire share family_id. */
@Entity('call_questionnaires')
@Unique('uq_cq_family_version', ['familyId', 'version'])
export class CallQuestionnaire {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'family_id', type: 'varchar', length: 36 })
  @Index('idx_cq_family')
  familyId: string;

  @Column({ type: 'varchar', length: 150 })
  name: string;

  @Column({ name: 'verification_type_id', type: 'varchar', length: 36, nullable: true })
  verificationTypeId: string | null;

  @Column({ name: 'verification_subtype_id', type: 'varchar', length: 36, nullable: true })
  verificationSubtypeId: string | null;

  @Column({ name: 'call_type', type: 'varchar', length: 50 })
  callType: TelephonyCallType;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'int', default: 1 })
  version: number;

  @Column({ name: 'publication_status', type: 'varchar', length: 20, default: 'DRAFT' })
  publicationStatus: QuestionnairePublicationStatus;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @Column({ name: 'default_language', type: 'varchar', length: 5, default: 'en' })
  defaultLanguage: CallLanguage;

  @Column({ type: 'json', nullable: true })
  languages: CallLanguage[] | null;

  @Column({ type: 'json', nullable: true })
  messages: QuestionnaireMessages | null;

  @Column({ name: 'created_by', type: 'varchar', length: 36, nullable: true })
  createdBy: string | null;

  @Column({ name: 'published_by', type: 'varchar', length: 36, nullable: true })
  publishedBy: string | null;

  @Column({ name: 'published_at', type: 'datetime', nullable: true })
  publishedAt: Date | null;

  @OneToMany(() => CallQuestion, (q) => q.questionnaire)
  questions?: CallQuestion[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
