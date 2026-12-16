/**
 * Internal User attendance automation (IST / Asia/Kolkata).
 * Override via env without code changes.
 */
export const IU_ATTENDANCE_CONFIG = {
  /** 9:00 PM IST reminder */
  reminderHourIst: Number(process.env.IU_ATTENDANCE_REMINDER_HOUR_IST ?? 21),
  reminderMinuteIst: Number(process.env.IU_ATTENDANCE_REMINDER_MINUTE_IST ?? 0),

  /** Unanswered popup → auto checkout (default 7 minutes; range 5–10) */
  reminderTimeoutMs: Number(
    process.env.IU_ATTENDANCE_REMINDER_TIMEOUT_MS ?? 7 * 60 * 1000,
  ),

  /** Pre-midnight inactivity window (minutes without activity) */
  inactivityMinutes: Number(process.env.IU_ATTENDANCE_INACTIVITY_MINUTES ?? 5),

  /**
   * Minutes before IST midnight to run inactivity / close checks
   * e.g. 10 → from 23:50 IST
   */
  preMidnightWindowMinutes: Number(
    process.env.IU_ATTENDANCE_PRE_MIDNIGHT_WINDOW_MINUTES ?? 10,
  ),

  /** Scheduler tick */
  tickMs: Number(process.env.IU_ATTENDANCE_TICK_MS ?? 60_000),

  /** Throttle DB writes for last activity */
  activityWriteThrottleMs: Number(
    process.env.IU_ATTENDANCE_ACTIVITY_THROTTLE_MS ?? 30_000,
  ),
};
