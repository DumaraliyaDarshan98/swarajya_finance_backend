export interface NormalizedMobile {
  valid: boolean;
  /** +91XXXXXXXXXX */
  e164: string | null;
  /** 10-digit national number */
  national: string | null;
  reason?: string;
}

/**
 * Indian mobile numbers only: 10 digits starting 6-9, optionally prefixed with
 * 0, 91 or +91. Landlines and foreign numbers are rejected.
 */
export function normalizeIndianMobile(input?: string | null): NormalizedMobile {
  const raw = (input ?? '').trim();
  if (!raw) return { valid: false, e164: null, national: null, reason: 'Customer mobile is missing' };
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(digits)) {
    return { valid: false, e164: null, national: null, reason: `Invalid Indian mobile number: ${maskMobile(raw)}` };
  }
  return { valid: true, e164: `+91${digits}`, national: digits };
}

/** 98XXXXXX10 style mask for logs and restricted views. */
export function maskMobile(input?: string | null): string {
  const digits = (input ?? '').replace(/\D/g, '');
  if (digits.length < 6) return digits ? '*'.repeat(digits.length) : '';
  const tail = digits.slice(-10);
  return `${tail.slice(0, 2)}${'X'.repeat(Math.max(tail.length - 4, 0))}${tail.slice(-2)}`;
}
