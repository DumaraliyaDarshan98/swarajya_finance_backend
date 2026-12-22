import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { TelephonyProviderName } from '../interfaces/telephony.interface';

export type WebhookProcessingStatus = 'RECEIVED' | 'PROCESSED' | 'REJECTED' | 'IGNORED' | 'FAILED';

@Entity('call_webhook_events')
export class CallWebhookEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 20 })
  provider: TelephonyProviderName;

  @Column({ name: 'event_type', type: 'varchar', length: 30 })
  eventType: string;

  /** Identical callbacks share this key; the stored response is replayed. */
  @Column({ name: 'dedupe_key', type: 'varchar', length: 191, unique: true })
  dedupeKey: string;

  @Column({ name: 'provider_event_id', type: 'varchar', length: 100, nullable: true })
  providerEventId: string | null;

  @Column({ name: 'provider_call_id', type: 'varchar', length: 100, nullable: true })
  @Index('idx_cwe_call')
  providerCallId: string | null;

  @Column({ name: 'call_attempt_id', type: 'varchar', length: 36, nullable: true })
  callAttemptId: string | null;

  @Column({ type: 'json', nullable: true })
  payload: Record<string, unknown> | null;

  @Column({ name: 'signature_valid', type: 'boolean', default: false })
  signatureValid: boolean;

  @Column({ name: 'processing_status', type: 'varchar', length: 20, default: 'RECEIVED' })
  processingStatus: WebhookProcessingStatus;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage: string | null;

  @Column({ name: 'response_body', type: 'mediumtext', nullable: true })
  responseBody: string | null;

  @Column({ name: 'processed_at', type: 'datetime', nullable: true })
  processedAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
