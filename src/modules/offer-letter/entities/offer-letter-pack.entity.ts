import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Role } from '../../role/entities/role.entity';
import { OfferLetterStep } from './offer-letter-step.entity';

/**
 * Role-wise Offer Letter pack for Internal Users.
 * customRoleId UNIQUE — one active pack definition per custom role.
 */
@Entity('offer_letter_packs')
@Unique(['customRoleId'])
export class OfferLetterPack {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Platform custom role (e.g. Manager, HR). Required — no hardcoded role names. */
  @Column({ name: 'custom_role_id', type: 'uuid' })
  customRoleId: string;

  @ManyToOne(() => Role, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'custom_role_id' })
  customRole: Role;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'varchar', length: 32, default: '1.0' })
  version: string;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @OneToMany(() => OfferLetterStep, (s) => s.pack, {
    cascade: true,
    eager: true,
  })
  steps: OfferLetterStep[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
