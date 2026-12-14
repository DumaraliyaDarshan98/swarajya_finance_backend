import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { TrainingService } from './training.service';

/** Runs a daily reminder sweep without requiring @nestjs/schedule. */
@Injectable()
export class TrainingReminderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TrainingReminderService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(private readonly trainingService: TrainingService) {}

  onModuleInit(): void {
    // First sweep shortly after boot, then every 24h.
    setTimeout(() => void this.runSweep(), 15_000);
    this.timer = setInterval(() => void this.runSweep(), 24 * 60 * 60 * 1000);
    this.logger.log('Training reminder scheduler started (every 24h)');
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async runSweep(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.trainingService.processDailyTrainingReminders();
    } catch (err) {
      this.logger.warn(`Training reminder sweep failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }
}
