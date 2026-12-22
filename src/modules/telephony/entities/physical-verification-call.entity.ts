import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type {
  TelephonyCallStatus,
  TelephonyCallType,
  TelephonyProviderName,
} from '../interfaces/telephony.interface';

/**
 * One outbound dial (a "call attempt"). Rows created before provider support
 * have session_id NULL and provider 'exotel'.
 */
@Entity('physical_verification_calls')
export class PhysicalVerificationCall {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'physical_verification_id', type: 'uuid' })
  @Index()
  physicalVerificationId: string;

  @Column({ name: 'visit_id', type: 'uuid', nullable: true })
  @Index()
  visitId: string | null;

  @Column({ name: 'customer_mobile', type: 'varchar', length: 20 })
  customerMobile: string;

  @Column({ name: 'call_sid', type: 'varchar', length: 100, nullable: true })
  @Index()
  callSid: string | null;

  @Column({ name: 'call_type', type: 'varchar', length: 50 })
  callType: TelephonyCallType;

  @Column({ type: 'varchar', length: 50, default: 'INITIATED' })
  status: TelephonyCallStatus;

  @Column({ name: 'recording_url', type: 'text', nullable: true })
  recordingUrl: string | null;

  @Column({ name: 'recording_duration', type: 'int', nullable: true })
  recordingDuration: number | null;

  @Column({ name: 'start_time', type: 'timestamp', nullable: true })
  startTime: Date | null;

  @Column({ name: 'end_time', type: 'timestamp', nullable: true })
  endTime: Date | null;

  @Column({ name: 'provider_response', type: 'json', nullable: true })
  providerResponse: Record<string, unknown> | null;

  @Column({ name: 'provider_request', type: 'json', nullable: true })
  providerRequest: Record<string, unknown> | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @Column({ type: 'varchar', length: 20, default: 'exotel' })
  provider: TelephonyProviderName;

  @Column({ name: 'session_id', type: 'varchar', length: 36, nullable: true })
  @Index('idx_pvc_session_id')
  sessionId: string | null;

  @Column({ name: 'attempt_number', type: 'int', nullable: true })
  attemptNumber: number | null;

  /** Exotel CallSid / Plivo request_uuid. */
  @Column({ name: 'provider_call_id', type: 'varchar', length: 100, nullable: true })
  @Index('idx_pvc_provider_call_id')
  providerCallId: string | null;

  /** Plivo CallUUID (known from the first callback). */
  @Column({ name: 'provider_call_uuid', type: 'varchar', length: 100, nullable: true })
  @Index('idx_pvc_provider_call_uuid')
  providerCallUuid: string | null;

  @Column({ name: 'raw_provider_status', type: 'varchar', length: 50, nullable: true })
  rawProviderStatus: string | null;

  @Column({ name: 'provider_error_code', type: 'varchar', length: 50, nullable: true })
  providerErrorCode: string | null;

  @Column({ name: 'provider_error_message', type: 'text', nullable: true })
  providerErrorMessage: string | null;

  @Column({ name: 'hangup_cause', type: 'varchar', length: 100, nullable: true })
  hangupCause: string | null;

  @Column({ name: 'answered_at', type: 'timestamp', nullable: true })
  answeredAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
