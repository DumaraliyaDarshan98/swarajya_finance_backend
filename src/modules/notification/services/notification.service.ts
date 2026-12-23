import { HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MailService } from '../../mail/services/mail.service';
import { SuperAdminSettingsService } from '../../super-admin-settings/services/super-admin-settings.service';
import {
  NotificationIcon,
  UserNotification,
} from '../entities/user-notification.entity';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { NotificationsGateway } from '../gateways/notifications.gateway';

export interface NotificationPayload {
  /** Persist in-app notification for this user id */
  userId?: string;
  toEmail?: string;
  toPhone?: string;
  subject: string;
  template?: string;
  data?: Record<string, any>;
  messageText?: string;
  title?: string;
  name?: string;
  ctaUrl?: string;
  ctaLabel?: string;
  details?: string;
  icon?: NotificationIcon;
  /** When set, the same key for the same user is delivered (in-app and email) only once. */
  dedupeKey?: string;
  /** Workflow emails that must reach the recipient even when general email notifications are off. */
  alwaysEmail?: boolean;
}

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    private readonly mailService: MailService,
    private readonly superAdminSettingsService: SuperAdminSettingsService,
    @InjectRepository(UserNotification)
    private readonly repo: Repository<UserNotification>,
    private readonly gateway: NotificationsGateway,
  ) {}

  /**
   * Create in-app notification + optional email/SMS (respecting SA settings).
   */
  async sendSystemNotification(payload: NotificationPayload): Promise<void> {
    if (payload.userId) {
      const created = await this.createInApp({
        userId: payload.userId,
        title: payload.title || payload.subject,
        body:
          payload.messageText ||
          (typeof payload.data?.message === 'string'
            ? payload.data.message
            : payload.subject),
        icon: payload.icon || 'info',
        ctaUrl: payload.ctaUrl || payload.data?.ctaUrl || null,
        dedupeKey: payload.dedupeKey ?? null,
      });
      if (payload.dedupeKey && !created.isNew) {
        this.logger.log(`Notification "${payload.subject}" already delivered to user ${payload.userId}; skipped`);
        return;
      }
    }

    const settings =
      await this.superAdminSettingsService.getEffectiveSettings();

    const emailEnabled = !!settings.data?.sendEmailNotifications || !!payload.alwaysEmail;
    if (payload.toEmail && !emailEnabled) {
      this.logger.log(
        `Email "${payload.subject}" to ${payload.toEmail} skipped: "Send email notifications" is off in Super Admin settings`,
      );
    } else if (!payload.toEmail && payload.alwaysEmail) {
      this.logger.warn(`Email "${payload.subject}" not sent: recipient has no email address`);
    }

    if (emailEnabled && payload.toEmail) {
      const template = payload.template ?? 'generic-notification';
      const message =
        payload.messageText ||
        (typeof payload.data?.message === 'string'
          ? payload.data.message
          : payload.subject);

      if (template === 'generic-notification') {
        await this.mailService.sendGenericNotification({
          to: payload.toEmail,
          subject: payload.subject,
          title: payload.title || payload.data?.title || payload.subject,
          name: payload.name || payload.data?.name,
          message,
          details: payload.details || payload.data?.details,
          ctaUrl: payload.ctaUrl || payload.data?.ctaUrl,
          ctaLabel: payload.ctaLabel || payload.data?.ctaLabel,
        });
      } else {
        await this.mailService.sendMail(payload.toEmail, payload.subject, template, {
          title: payload.title || payload.subject,
          name: payload.name,
          message,
          details: payload.details,
          ctaUrl: payload.ctaUrl,
          ctaLabel: payload.ctaLabel || 'Open portal',
          ...(payload.data ?? {}),
        });
      }
    }

    if (settings.data?.sendSmsNotifications && payload.toPhone) {
      // SMS provider integration pending — log only.
      console.log(
        'SMS notification (stub):',
        payload.toPhone,
        payload.messageText ?? payload.subject,
      );
    }
  }

  async createInApp(input: {
    userId: string;
    title: string;
    body: string;
    icon?: NotificationIcon;
    ctaUrl?: string | null;
    dedupeKey?: string | null;
  }): Promise<UserNotification & { isNew: boolean }> {
    const dedupeKey = input.dedupeKey?.trim().slice(0, 191) || null;
    if (dedupeKey) {
      const existing = await this.repo.findOne({ where: { userId: input.userId, dedupeKey } });
      if (existing) return { ...existing, isNew: false };
    }
    const row = this.repo.create({
      userId: input.userId,
      title: input.title.slice(0, 180),
      body: input.body,
      icon: input.icon || 'info',
      read: false,
      ctaUrl: input.ctaUrl ?? null,
      dedupeKey,
    });
    let saved: UserNotification;
    try {
      saved = await this.repo.save(row);
    } catch (err) {
      // Concurrent insert of the same dedupe key: the unique index keeps one row.
      if (dedupeKey && /duplicate/i.test(String((err as Error)?.message))) {
        const existing = await this.repo.findOne({ where: { userId: input.userId, dedupeKey } });
        if (existing) return { ...existing, isNew: false };
      }
      throw err;
    }
    await this.pushNew(saved);
    return { ...saved, isNew: true };
  }

  private async pushNew(row: UserNotification): Promise<void> {
    try {
      const count = await this.repo.count({ where: { userId: row.userId, read: false } });
      this.gateway.emitNew(
        row.userId,
        {
          id: row.id,
          title: row.title,
          body: row.body,
          icon: row.icon,
          ctaUrl: row.ctaUrl,
          read: row.read,
          createdAt: (row.createdAt ?? new Date()).toISOString(),
        },
        count,
      );
    } catch (err) {
      this.logger.warn(`Notification socket push failed: ${String(err)}`);
    }
  }

  private async pushUnreadCount(userId: string): Promise<void> {
    try {
      const count = await this.repo.count({ where: { userId, read: false } });
      this.gateway.emitUnreadCount(userId, count);
    } catch (err) {
      this.logger.warn(`Unread count push failed: ${String(err)}`);
    }
  }

  /** Non-persisted "refresh" signal to specific users (e.g. case status changed). */
  emitEvent(userIds: string[], event: string, payload: Record<string, unknown>): void {
    try {
      this.gateway.emitEvent(userIds, event, payload);
    } catch (err) {
      this.logger.warn(`Socket event ${event} failed: ${String(err)}`);
    }
  }

  async listForUser(
    userId: string,
    limit = 50,
    offset = 0,
  ): Promise<APIResponseInterface<UserNotification[]>> {
    const take = Math.min(100, Math.max(1, limit));
    const skip = Math.max(0, offset);
    const [rows, total] = await this.repo.findAndCount({
      where: { userId },
      order: { createdAt: 'DESC', id: 'DESC' },
      take,
      skip,
    });
    return {
      code: HttpStatus.OK,
      message: 'Notifications fetched',
      data: rows,
      pagination: { total, page: Math.floor(skip / take) + 1, pagePerRecord: take },
    };
  }

  async unreadCount(
    userId: string,
  ): Promise<APIResponseInterface<{ count: number }>> {
    const count = await this.repo.count({ where: { userId, read: false } });
    return {
      code: HttpStatus.OK,
      message: 'Unread count fetched',
      data: { count },
    };
  }

  async markRead(
    id: string,
    userId: string,
  ): Promise<APIResponseInterface<UserNotification>> {
    const row = await this.repo.findOne({ where: { id, userId } });
    if (!row) throw new NotFoundException('Notification not found');
    row.read = true;
    const saved = await this.repo.save(row);
    await this.pushUnreadCount(userId);
    return {
      code: HttpStatus.OK,
      message: 'Marked as read',
      data: saved,
    };
  }

  async markAllRead(
    userId: string,
  ): Promise<APIResponseInterface<{ updated: number }>> {
    const result = await this.repo.update(
      { userId, read: false },
      { read: true },
    );
    await this.pushUnreadCount(userId);
    return {
      code: HttpStatus.OK,
      message: 'All notifications marked as read',
      data: { updated: result.affected ?? 0 },
    };
  }

  async remove(
    id: string,
    userId: string,
  ): Promise<APIResponseInterface<null>> {
    const row = await this.repo.findOne({ where: { id, userId } });
    if (!row) throw new NotFoundException('Notification not found');
    await this.repo.remove(row);
    await this.pushUnreadCount(userId);
    return {
      code: HttpStatus.OK,
      message: 'Notification deleted',
      data: null,
    };
  }
}
