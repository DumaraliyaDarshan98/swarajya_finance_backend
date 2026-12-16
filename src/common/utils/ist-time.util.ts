/** Asia/Kolkata (IST) helpers — attendance automation must not use server-local or bare UTC date. */

const IST = 'Asia/Kolkata';

export function getIstParts(date = new Date()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: IST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24, // 24:00 edge → 0
    minute: get('minute'),
    second: get('second'),
  };
}

/** Calendar date in IST as YYYY-MM-DD */
export function istDateString(date = new Date()): string {
  const { year, month, day } = getIstParts(date);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Add calendar days to an IST YYYY-MM-DD string */
export function addIstDays(yyyyMmDd: string, days: number): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  // Noon UTC avoids DST edge; IST has no DST but keep stable.
  const utc = new Date(Date.UTC(y, m - 1, d, 6, 30, 0));
  utc.setUTCDate(utc.getUTCDate() + days);
  return istDateString(utc);
}

export function istHourMinute(date = new Date()): { hour: number; minute: number } {
  const { hour, minute } = getIstParts(date);
  return { hour, minute };
}

export function minutesSinceIstMidnight(date = new Date()): number {
  const { hour, minute } = getIstParts(date);
  return hour * 60 + minute;
}
