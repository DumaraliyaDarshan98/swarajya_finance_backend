/** Certificate / training gate lifecycle phases. */
export type TrainingPhase =
  | 'NOT_REQUIRED'
  | 'REQUIRED'
  | 'VALID'
  | 'BUFFER'
  | 'LOCKED';

export const DEFAULT_TRAINING_BUFFER_DAYS = 5;
export const DEFAULT_TRAINING_REMINDER_DAYS = 5;
export const TRAINING_ROLE_DURATION_KEY = 'TRAINING_ROLE_DURATION_DAYS';
export const TRAINING_BUFFER_DAYS_KEY = 'TRAINING_BUFFER_DAYS';

export function startOfUtcDay(d = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export function utcDateKey(d = new Date()): string {
  return startOfUtcDay(d).toISOString().slice(0, 10);
}

export function addDays(date: Date, days: number): Date {
  const out = new Date(date.getTime());
  out.setUTCDate(out.getUTCDate() + days);
  return out;
}

export function daysBetweenUtc(from: Date, to: Date): number {
  const a = startOfUtcDay(from).getTime();
  const b = startOfUtcDay(to).getTime();
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}

/**
 * Resolve gate phase from the latest certificate validity + buffer window.
 * - VALID: certificate still valid
 * - BUFFER: expired but within bufferDays (modules stay enabled, Skip allowed)
 * - LOCKED: buffer ended (only training allowed)
 * - REQUIRED: no certificate yet (new user / first cycle)
 */
export function resolvePhase(opts: {
  hasCurriculum: boolean;
  validUntil: Date | null;
  now?: Date;
  bufferDays?: number;
}): {
  phase: TrainingPhase;
  modulesUnlocked: boolean;
  canSkip: boolean;
  renewalAvailable: boolean;
  daysRemaining: number | null;
  bufferEndsAt: Date | null;
  expiresAt: Date | null;
} {
  const now = opts.now ?? new Date();
  const bufferDays = opts.bufferDays ?? DEFAULT_TRAINING_BUFFER_DAYS;

  if (!opts.hasCurriculum) {
    return {
      phase: 'NOT_REQUIRED',
      modulesUnlocked: true,
      canSkip: false,
      renewalAvailable: false,
      daysRemaining: null,
      bufferEndsAt: null,
      expiresAt: null,
    };
  }

  if (!opts.validUntil) {
    return {
      phase: 'REQUIRED',
      modulesUnlocked: false,
      canSkip: false,
      renewalAvailable: true,
      daysRemaining: null,
      bufferEndsAt: null,
      expiresAt: null,
    };
  }

  const expiresAt = opts.validUntil;
  const bufferEndsAt = addDays(expiresAt, bufferDays);
  const msLeft = expiresAt.getTime() - now.getTime();

  if (msLeft > 0) {
    const daysRemaining = Math.max(
      1,
      Math.ceil(msLeft / (24 * 60 * 60 * 1000)),
    );
    return {
      phase: 'VALID',
      modulesUnlocked: true,
      canSkip: false,
      renewalAvailable: false,
      daysRemaining,
      bufferEndsAt,
      expiresAt,
    };
  }

  if (now.getTime() <= bufferEndsAt.getTime()) {
    const daysRemaining = Math.max(
      0,
      Math.ceil((bufferEndsAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)),
    );
    return {
      phase: 'BUFFER',
      modulesUnlocked: true,
      canSkip: true,
      renewalAvailable: true,
      daysRemaining,
      bufferEndsAt,
      expiresAt,
    };
  }

  return {
    phase: 'LOCKED',
    modulesUnlocked: false,
    canSkip: false,
    renewalAvailable: true,
    daysRemaining: 0,
    bufferEndsAt,
    expiresAt,
  };
}
