import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { FieldAgentAttendanceService } from './field-agent-attendance.service';

const TICK_MS = 5 * 60 * 1000;

/**
 * Runs the 7 PM IST field-agent auto check-out every few minutes (same in-process pattern as the
 * internal-user attendance scheduler). Agents still on an active visit are re-checked on later
 * ticks and checked out once that visit is no longer in progress.
 */
@Injectable()
export class FieldAgentAutoCheckoutSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FieldAgentAutoCheckoutSchedulerService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(private readonly attendance: FieldAgentAttendanceService) {}

  onModuleInit(): void {
    setTimeout(() => void this.tick(), 30_000);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const { checkedOut } = await this.attendance.runAutoCheckout();
      if (checkedOut) this.logger.log(`Auto check-out: ${checkedOut} field agent(s) checked out`);
    } catch (err) {
      this.logger.warn(`Field agent auto check-out failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }
}
