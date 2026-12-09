import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { PhysicalVerificationType } from './physical-verification-type.entity';

@Entity('physical_verification_sub_categories')
@Unique(['verificationTypeId', 'name'])
export class PhysicalVerificationSubCategory {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'verification_type_id', type: 'uuid' })
  verificationTypeId: string;

  @ManyToOne(() => PhysicalVerificationType, (t) => t.subCategories, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'verification_type_id' })
  verificationType?: PhysicalVerificationType;

  @Column({ type: 'varchar', length: 150 })
  name: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  description: string | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}