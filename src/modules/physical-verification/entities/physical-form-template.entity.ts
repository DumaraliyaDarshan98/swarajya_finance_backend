import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type {
  PhysicalFormScope,
  PhysicalFormSection,
} from '../interfaces/physical-form-template.interface';

@Entity('physical_form_templates')
@Index(
  'uq_physical_form_scope',
  ['physicalVerificationType', 'verificationSubCategory', 'formScope', 'documentType'],
  { unique: true },
)
export class PhysicalFormTemplate {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 191 })
  name: string;

  @Column({ name: 'physical_verification_type', type: 'varchar', length: 50 })
  physicalVerificationType: string;

  @Column({ name: 'verification_sub_category', type: 'varchar', length: 100 })
  verificationSubCategory: string;

  @Column({ name: 'form_scope', type: 'varchar', length: 20, default: 'FIELD_VISIT' })
  formScope: PhysicalFormScope;

  /** DOCUMENT scope only: document type this form applies to; '' = any document of the case. */
  @Column({ name: 'document_type', type: 'varchar', length: 100, default: '' })
  documentType: string;

  /** Optional statement wording with {{placeholders}}; blank = auto-composed statement. */
  @Column({ name: 'statement_template', type: 'text', nullable: true })
  statementTemplate: string | null;

  @Column({ type: 'json' })
  sections: PhysicalFormSection[];

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @Column({ name: 'auto_approve_threshold', type: 'decimal', precision: 5, scale: 2, default: 85 })
  autoApproveThreshold: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
