import type { PhysicalVerificationStatus } from '../interfaces/physical-verification.interface';

/**
 * Dashboard buckets for every role. A case can sit in more than one bucket
 * (e.g. Sampler Review and Pending Assignment), so counts are not meant to be summed.
 */
export const PHYSICAL_BUCKETS = {
  /** Client: saved but not submitted. */
  DRAFT: { statuses: ['DRAFT'] },
  /** Client: submitted, not yet with a field agent. */
  SUBMITTED: { statuses: ['IN_PROGRESS', 'PARTIAL_ASSIGNED'] },
  /** Client: work in progress after assignment / review. */
  IN_PROGRESS: {
    statuses: ['ASSIGNED', 'AGENT_ASSIGNED', 'AGENT_DRAFT', 'AGENT_SUBMITTED', 'APPROVED', 'REJECTED', 'ON_HOLD'],
  },
  /** Sampler: newly submitted, waiting for the sampler. */
  SAMPLER_REVIEW: { statuses: ['IN_PROGRESS'] },
  /** Sampler: submitted field cases with no agent on any address yet. */
  PENDING_ASSIGNMENT: { statuses: ['IN_PROGRESS'], fieldOnly: true },
  PARTIAL_ASSIGN: { statuses: ['PARTIAL_ASSIGNED'] },
  ON_FIELD: { statuses: ['ASSIGNED', 'AGENT_ASSIGNED', 'AGENT_DRAFT'] },
  /** Sampler: agent submitted, needs visit / document review. */
  PENDING_CASE_REVIEW: { statuses: ['AGENT_SUBMITTED'] },
  /** All visits approved; waiting for final status + report. */
  READY_FOR_REPORT: { statuses: ['APPROVED'] },
  REVISIT: { statuses: ['REJECTED'] },
  COMPLETED: { statuses: ['REPORT_GENERATED'] },
  ON_HOLD: { statuses: ['ON_HOLD'] },
  CANCELLED: { statuses: ['CANCEL', 'FAILED'] },
} as const satisfies Record<
  string,
  { statuses: readonly PhysicalVerificationStatus[]; fieldOnly?: boolean }
>;

export type PhysicalBucketKey = keyof typeof PHYSICAL_BUCKETS;
export const PHYSICAL_BUCKET_KEYS = Object.keys(PHYSICAL_BUCKETS) as PhysicalBucketKey[];

export function bucketStatuses(key: PhysicalBucketKey): PhysicalVerificationStatus[] {
  return [...PHYSICAL_BUCKETS[key].statuses];
}

export function bucketNeedsFieldMode(key: PhysicalBucketKey): boolean {
  return 'fieldOnly' in PHYSICAL_BUCKETS[key] && !!(PHYSICAL_BUCKETS[key] as { fieldOnly?: boolean }).fieldOnly;
}

/** Count per bucket from grouped (status, verificationMode) rows. */
export function countBuckets(
  rows: { status: string; mode: string | null; count: number }[],
): Record<PhysicalBucketKey, number> {
  const out = Object.fromEntries(PHYSICAL_BUCKET_KEYS.map((k) => [k, 0])) as Record<
    PhysicalBucketKey,
    number
  >;
  for (const key of PHYSICAL_BUCKET_KEYS) {
    const statuses = bucketStatuses(key) as string[];
    const fieldOnly = bucketNeedsFieldMode(key);
    for (const r of rows) {
      if (!statuses.includes(r.status)) continue;
      if (fieldOnly && (r.mode ?? 'FIELD_AND_DOCUMENT') === 'DOCUMENT') continue;
      out[key] += r.count;
    }
  }
  return out;
}
