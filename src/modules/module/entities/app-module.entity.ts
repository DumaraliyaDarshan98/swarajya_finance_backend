import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  OneToMany,
  CreateDateColumn,
} from 'typeorm';
import { RolePermission } from '../../role/entities/role-permission.entity';

@Entity('app_modules')
export class AppModule {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  name: string;

  @Column({ unique: true })
  code: string;

  /**
   * Optional parent module code for Role Management tree / sidebar grouping.
   * Points at another AppModule.code (often an isGroup row).
   */
  @Column({ name: 'parent_code', type: 'varchar', length: 100, nullable: true })
  parentCode: string | null;

  /**
   * When true, row is a UI grouping node only — not stored in role_permissions
   * and not used by API guards. Children hold real permissions.
   */
  @Column({ name: 'is_group', type: 'boolean', default: false })
  isGroup: boolean;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ name: 'sort_order', default: 0 })
  sortOrder: number;

  @OneToMany(() => RolePermission, (rp) => rp.module)
  rolePermissions: RolePermission[];

  @CreateDateColumn()
  createdAt: Date;
}
