import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  Index,
  Unique,
} from 'typeorm';
import { User } from './user.entity';
import { Client } from '../../client/entities/client.entity';

/**
 * Clients assigned to an internal user. Physical verification cases of these
 * clients are visible to the user and to everyone above them in the reporting hierarchy.
 */
@Entity('user_assigned_clients')
@Unique('uq_user_assigned_client_pair', ['userId', 'clientId'])
@Index('idx_uac_user_id', ['userId'])
@Index('idx_uac_client_id', ['clientId'])
export class UserAssignedClient {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'client_id', type: 'uuid' })
  clientId: string;

  @ManyToOne(() => Client, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'client_id' })
  client: Client;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
