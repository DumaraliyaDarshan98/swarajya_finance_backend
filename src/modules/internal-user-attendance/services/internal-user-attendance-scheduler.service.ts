import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InternalUserAttendanceService } from './internal-user-attendance.service';
import { IU_ATTENDANCE_CONFIG } from '../internal-user-attendance.config';

/**
 * In-process IST attendance automation (same pattern as TrainingReminderService).
 * Idempotent jobs — safe if multiple ticks overlap slightly.
 */
@Injectable()
export class InternalUserAttendanceSchedulerService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(InternalUserAttendanceSchedulerService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(private readonly attendance: InternalUserAttendanceService) {}

  onModuleInit(): void {
    setTimeout(() => void this.tick(), 20_000);
    this.timer = setInterval(
      () => void this.tick(),
      IU_ATTENDANCE_CONFIG.tickMs,
    );
    this.logger.log(
      `IU attendance scheduler started (tick ${IU_ATTENDANCE_CONFIG.tickMs}ms, IST)`,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.attendance.runSchedulerTick();
    } catch (err) {
      this.logger.warn(`IU attendance tick failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }
}
