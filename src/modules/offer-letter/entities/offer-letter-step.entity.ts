import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { OfferLetterPack } from './offer-letter-pack.entity';

@Entity('offer_letter_steps')
export class OfferLetterStep {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'pack_id', type: 'uuid' })
  packId: string;

  @ManyToOne(() => OfferLetterPack, (p) => p.steps, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'pack_id' })
  pack: OfferLetterPack;

  /** Stable key used by UI (e.g. terms, offer-letter, salary-structure). */
  @Column({ name: 'step_key', type: 'varchar', length: 64 })
  stepKey: string;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'varchar', length: 64, default: 'bi-file-earmark-text' })
  icon: string;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  /**
   * Template body. Supports {{placeholders}} such as {{fullName}}, {{customRoleName}},
   * {{annualCtc}}, {{netSalary}}, etc. Use blank lines (\n\n) for paragraphs.
   */
  @Column({ name: 'content_template', type: 'longtext' })
  contentTemplate: string;

  @Column({ name: 'is_required', type: 'boolean', default: true })
  isRequired: boolean;

  /** Optional structured hints for UI (e.g. showSalaryTable). */
  @Column({ name: 'meta_json', type: 'json', nullable: true })
  metaJson: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
