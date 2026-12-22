import type { Readable } from 'stream';
import type {
  TelephonyCallStatus,
  TelephonyCallType,
  TelephonyProviderName,
} from './telephony.interface';
import type { QuestionnaireStep } from '../calling/questionnaire-engine';
import type { CallLanguage } from '../calling/calling.types';

export interface InitiateCallRequest {
  /** physical_verification_calls.id — the attempt row for this dial. */
  attemptId: string;
  sessionId: string | null;
  physicalVerificationId: string;
  visitId?: string | null;
  customerMobile: string;
  callType: TelephonyCallType;
  callerId?: string | null;
  createdBy?: string | null;
}

export interface InitiateCallResult {
  /** Exotel CallSid, Plivo request_uuid. */
  providerCallId: string | null;
  /** Plivo CallUUID when already known (usually only after the answer/hangup callback). */
  providerCallUuid?: string | null;
  status: TelephonyCallStatus;
  rawStatus?: string | null;
  providerRequest: Record<string, unknown>;
  providerResponse: Record<string, unknown>;
  startTime?: Date | null;
}

export interface ProviderConfigStatus {
  configured: boolean;
  missing: string[];
  mockMode: boolean;
}

export interface WebhookSignatureInput {
  method: 'GET' | 'POST';
  /** Full public URL Plivo called, including the query string. */
  url: string;
  headers: Record<string, string | string[] | undefined>;
  params: Record<string, unknown>;
}

export interface NormalizedRecording {
  providerRecordingId: string;
  url: string;
  durationSeconds: number | null;
  format: string | null;
}

export interface CallXmlInput {
  attemptId: string;
  step: QuestionnaireStep;
}

export class TelephonyProviderError extends Error {
  constructor(
    message: string,
    /** false = never retry automatically (bad credentials, invalid number, rejected caller ID). */
    readonly temporary: boolean,
    readonly code?: string | null,
  ) {
    super(message);
  }
}

/**
 * Common contract for outbound telephony providers.
 * Exotel plays dashboard-configured flows; Plivo drives questionnaires through XML.
 */
export interface TelephonyProviderInterface {
  readonly providerName: TelephonyProviderName;
  /** True when the provider runs our questionnaire XML (DTMF) itself. */
  readonly supportsQuestionnaire: boolean;

  getConfigStatus(): ProviderConfigStatus;
  initiateCall(request: InitiateCallRequest): Promise<InitiateCallResult>;
  getCallDetails(providerCallId: string): Promise<Record<string, unknown>>;
  hangupCall(providerCallId: string): Promise<void>;
  generateCallXml(input: CallXmlInput): string;
  verifyWebhookSignature(input: WebhookSignatureInput): boolean;
  processRecording(payload: Record<string, unknown>): NormalizedRecording | null;
  getRecording(url: string): Promise<{ stream: Readable; contentType: string | null; contentLength: number | null }>;
  normalizeWebhookStatus(raw?: string | null): TelephonyCallStatus;
  testConnection(): Promise<{ ok: boolean; message: string }>;
  /** Whether the provider can speak `language` with text-to-speech (audio prompts work regardless). */
  supportsTts(language: CallLanguage): boolean;
}

/** Legacy name kept for existing imports. */
export type ITelephonyProvider = TelephonyProviderInterface;
