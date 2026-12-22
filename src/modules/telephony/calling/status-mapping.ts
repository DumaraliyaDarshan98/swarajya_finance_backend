import type { TelephonyCallStatus } from '../interfaces/telephony.interface';

const PLIVO_STATUS_MAP: Record<string, TelephonyCallStatus> = {
  queued: 'QUEUED',
  ringing: 'RINGING',
  'early-media': 'RINGING',
  'in-progress': 'IN_PROGRESS',
  completed: 'COMPLETED',
  busy: 'BUSY',
  'no-answer': 'NO_ANSWER',
  failed: 'FAILED',
  timeout: 'FAILED',
  cancel: 'CANCELLED',
  canceled: 'CANCELLED',
  cancelled: 'CANCELLED',
};

export function normalizePlivoStatus(raw?: string | null): TelephonyCallStatus {
  const key = (raw ?? '').trim().toLowerCase().replace(/_/g, '-');
  return PLIVO_STATUS_MAP[key] ?? 'IN_PROGRESS';
}

export function normalizeExotelStatus(raw?: string | null): TelephonyCallStatus {
  const normalized = (raw ?? '').toLowerCase().replace(/-/g, '_');
  switch (normalized) {
    case 'queued':
      return 'QUEUED';
    case 'ringing':
      return 'RINGING';
    case 'in_progress':
      return 'IN_PROGRESS';
    case 'answered':
      return 'ANSWERED';
    case 'completed':
      return 'COMPLETED';
    case 'failed':
      return 'FAILED';
    case 'busy':
      return 'BUSY';
    case 'no_answer':
      return 'NO_ANSWER';
    case 'canceled':
    case 'cancelled':
      return 'CANCELLED';
    default:
      return 'IN_PROGRESS';
  }
}

/**
 * Hangup causes that mean the number itself cannot be reached — retrying will
 * not help (Plivo HangupCauseName values, matched case-insensitively).
 */
const PERMANENT_HANGUP_CAUSES = [
  'invalid destination address',
  'unallocated number',
  'invalid number',
  'number changed',
  'destination out of order',
  'invalid number format',
  'forbidden',
  'unauthorized',
  'invalid caller id',
  'call rejected by carrier',
];

export function isPermanentHangupCause(cause?: string | null): boolean {
  const c = (cause ?? '').trim().toLowerCase();
  return !!c && PERMANENT_HANGUP_CAUSES.some((p) => c.includes(p));
}

/** Retry only BUSY, NO_ANSWER and temporary FAILED outcomes. */
export function isRetryableOutcome(status: TelephonyCallStatus, hangupCause?: string | null): boolean {
  if (status === 'BUSY' || status === 'NO_ANSWER') return true;
  if (status === 'FAILED') return !isPermanentHangupCause(hangupCause);
  return false;
}
