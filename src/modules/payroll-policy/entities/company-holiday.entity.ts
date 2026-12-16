import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

@Entity('company_holidays')
@Unique(['holidayDate'])
export class CompanyHoliday {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'holiday_year', type: 'int' })
  holidayYear: number;

  @Column({ name: 'holiday_date', type: 'date' })
  holidayDate: string;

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
