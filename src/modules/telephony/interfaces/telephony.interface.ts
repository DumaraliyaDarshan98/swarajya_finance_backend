export const TELEPHONY_PROVIDERS = ['exotel', 'plivo'] as const;
export type TelephonyProviderName = (typeof TELEPHONY_PROVIDERS)[number];

export const TELEPHONY_CALL_TYPES = [
  'INITIAL_SUBMISSION',
  'AGENT_ASSIGNED',
  'FINAL_REPORT',
  'RECALL',
  'CUSTOM',
  'VERIFICATION_UPDATE',
  'REVISIT_NOTIFICATION',
] as const;
export type TelephonyCallType = (typeof TELEPHONY_CALL_TYPES)[number];

/** Call types a Super Admin may pick in the manual call dialog. */
export const MANUAL_CALL_TYPES: TelephonyCallType[] = [
  'RECALL',
  'CUSTOM',
  'AGENT_ASSIGNED',
  'VERIFICATION_UPDATE',
  'REVISIT_NOTIFICATION',
  'INITIAL_SUBMISSION',
  'FINAL_REPORT',
];

export type TelephonyCallStatus =
  | 'INITIATED'
  | 'QUEUED'
  | 'RINGING'
  | 'IN_PROGRESS'
  | 'ANSWERED'
  | 'COMPLETED'
  | 'FAILED'
  | 'BUSY'
  | 'NO_ANSWER'
  | 'CANCELLED';

export const TERMINAL_CALL_STATUSES: TelephonyCallStatus[] = [
  'COMPLETED',
  'FAILED',
  'BUSY',
  'NO_ANSWER',
  'CANCELLED',
];

export interface TelephonyMakeCallRequest {
  customerMobile: string;
  callType: TelephonyCallType;
  physicalVerificationId: string;
  visitId?: string | null;
  callRecordId: string;
  createdBy?: string | null;
}

export interface TelephonyMakeCallResult {
  callSid: string | null;
  status: TelephonyCallStatus;
  providerRequest: Record<string, unknown>;
  providerResponse: Record<string, unknown>;
  startTime?: Date | null;
}

export interface TelephonyWebhookPayload {
  CallSid?: string;
  Status?: string;
  RecordingUrl?: string;
  DateCreated?: string;
  DateUpdated?: string;
  StartTime?: string;
  EndTime?: string;
  Duration?: string | number;
  ConversationDuration?: string | number;
  To?: string;
  From?: string;
  CustomField?: string;
  EventType?: string;
  Direction?: string;
  [key: string]: unknown;
}
