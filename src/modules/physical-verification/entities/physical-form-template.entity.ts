import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { PhysicalFormSection } from '../interfaces/physical-form-template.interface';

@Entity('physical_form_templates')
@Index(['physicalVerificationType', 'verificationSubCategory'], { unique: true })
export class PhysicalFormTemplate {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 191 })
  name: string;

  @Column({ name: 'physical_verification_type', type: 'varchar', length: 50 })
  physicalVerificationType: string;

  @Column({ name: 'verification_sub_category', type: 'varchar', length: 100 })
  verificationSubCategory: string;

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
