const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidHhMm(value?: string | null): boolean {
  return !!value && HHMM.test(value);
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

/** Offset of `timeZone` from UTC at `date`, in minutes (Asia/Kolkata = +330). */
function offsetMinutes(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

/** UTC instant for a wall-clock time (y-m-d hh:mm) in `timeZone`. */
function zonedTimeToUtc(y: number, m: number, d: number, minutesOfDay: number, timeZone: string): Date {
  const guess = new Date(Date.UTC(y, m - 1, d, 0, minutesOfDay, 0));
  const offset = offsetMinutes(guess, timeZone);
  return new Date(guess.getTime() - offset * 60000);
}

export interface CallingWindow {
  start: string;
  end: string;
  timeZone: string;
}

export function isWithinCallingWindow(now: Date, window: CallingWindow): boolean {
  const p = zonedParts(now, window.timeZone);
  const minutes = p.hour * 60 + p.minute;
  return minutes >= toMinutes(window.start) && minutes < toMinutes(window.end);
}

/**
 * Earliest instant >= `candidate` that falls inside the daily calling window.
 * Used for first dials and for retries pushed outside calling hours.
 */
export function nextAllowedCallTime(candidate: Date, window: CallingWindow): Date {
  if (isWithinCallingWindow(candidate, window)) return candidate;
  const p = zonedParts(candidate, window.timeZone);
  const minutes = p.hour * 60 + p.minute;
  const startMin = toMinutes(window.start);
  if (minutes < startMin) {
    return zonedTimeToUtc(p.year, p.month, p.day, startMin, window.timeZone);
  }
  const tomorrow = new Date(Date.UTC(p.year, p.month - 1, p.day + 1, 12, 0, 0));
  const t = zonedParts(tomorrow, 'UTC');
  return zonedTimeToUtc(t.year, t.month, t.day, startMin, window.timeZone);
}
