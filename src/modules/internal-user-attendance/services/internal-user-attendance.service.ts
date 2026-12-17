import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../user/entities/user.entity';
import { Role } from '../../../common/enums/role.enum';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import {
  addIstDays,
  istDateString,
  istHourMinute,
  minutesSinceIstMidnight,
} from '../../../common/utils/ist-time.util';
import {
  InternalUserAttendance,
  IuCheckoutReason,
  IuCheckSource,
} from '../entities/internal-user-attendance.entity';
import { ListIuAttendanceQueryDto } from '../dto/iu-attendance.dto';
import { IU_ATTENDANCE_CONFIG } from '../internal-user-attendance.config';
import { ReportingHierarchyService } from '../../../common/services/reporting-hierarchy.service';

@Injectable()
export class InternalUserAttendanceService {
  private readonly logger = new Logger(InternalUserAttendanceService.name);
  private readonly activityThrottle = new Map<string, number>();

  constructor(
    @InjectRepository(InternalUserAttendance)
    private readonly repo: Repository<InternalUserAttendance>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly hierarchy: ReportingHierarchyService,
  ) {}

  private async loadInternalUser(userId: string): Promise<User> {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: ['customRole'],
    });
    if (!user || user.role !== Role.INTERNAL_USER) {
      throw new NotFoundException('Internal user not found');
    }
    if (user.isActive === false) {
      throw new BadRequestException('Account is inactive');
    }
    return user;
  }

  private toView(row: InternalUserAttendance) {
    return {
      id: row.id,
      userId: row.userId,
      userName: row.userName,
      userEmail: row.userEmail,
      customRoleName: row.customRoleName,
      attendanceDate: row.attendanceDate,
      checkInAt: row.checkInAt,
      checkOutAt: row.checkOutAt,
      status: row.status,
      checkInSource: row.checkInSource,
      checkOutSource: row.checkOutSource,
      checkOutReason: row.checkOutReason,
      reminder9pmDue: row.reminder9pmDue,
      reminder9pmSentAt: row.reminder9pmSentAt,
      reminder9pmAckAt: row.reminder9pmAckAt,
      stillWorkingConfirmed: row.stillWorkingConfirmed,
      lastActivityAt: row.lastActivityAt,
      isOvernightSession: row.isOvernightSession,
      continuedFromDate: row.continuedFromDate,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  /** Touch last activity (throttled). Called from interceptor / heartbeat. */
  async touchActivity(userId: string, force = false): Promise<void> {
    const now = Date.now();
    const last = this.activityThrottle.get(userId) ?? 0;
    if (!force && now - last < IU_ATTENDANCE_CONFIG.activityWriteThrottleMs) {
      return;
    }
    this.activityThrottle.set(userId, now);
    await this.userRepo.update(
      { id: userId, role: Role.INTERNAL_USER },
      { lastActivityAt: new Date() },
    );
  }

  async getTodayStatus(userId: string): Promise<
    APIResponseInterface<{
      istDate: string;
      istTime: { hour: number; minute: number };
      exists: boolean;
      record: ReturnType<InternalUserAttendanceService['toView']> | null;
      isCheckedIn: boolean;
      canCheckIn: boolean;
      canCheckOut: boolean;
      reminder9pmDue: boolean;
      reminderTimeoutMs: number;
      lastActivityAt: string | null;
    }>
  > {
    const user = await this.loadInternalUser(userId);
    const istDate = istDateString();
    const istTime = istHourMinute();
    const record = await this.repo.findOne({
      where: { userId, attendanceDate: istDate },
    });
    const open = !!record && !record.checkOutAt;

    return {
      code: HttpStatus.OK,
      message: 'Attendance status fetched successfully',
      data: {
        istDate,
        istTime,
        exists: !!record,
        record: record ? this.toView(record) : null,
        isCheckedIn: open,
        canCheckIn: !record,
        canCheckOut: open,
        reminder9pmDue: !!(open && record?.reminder9pmDue && !record.reminder9pmAckAt),
        reminderTimeoutMs: IU_ATTENDANCE_CONFIG.reminderTimeoutMs,
        lastActivityAt: user.lastActivityAt
          ? user.lastActivityAt.toISOString()
          : null,
      },
    };
  }

  async checkIn(
    userId: string,
    opts?: { source?: IuCheckSource; continuedFromDate?: string | null },
  ): Promise<APIResponseInterface<ReturnType<InternalUserAttendanceService['toView']>>> {
    const user = await this.loadInternalUser(userId);
    const istDate = istDateString();
    const existing = await this.repo.findOne({
      where: { userId, attendanceDate: istDate },
    });
    if (existing) {
      if (!existing.checkOutAt) {
        throw new ConflictException('Already checked in for today');
      }
      throw new ConflictException(
        'Attendance for today already exists. Cannot create duplicate check-in.',
      );
    }

    // Close any stray open session from a previous IST date (safety).
    await this.closeOpenSessionsForUser(
      userId,
      'NEXT_DAY_CONTINUATION',
      'AUTO',
      false,
    );

    const now = new Date();
    await this.touchActivity(userId, true);

    const row = this.repo.create({
      userId: user.id,
      userName: user.fullName,
      userEmail: user.email,
      customRoleName: user.customRole?.name ?? null,
      attendanceDate: istDate,
      checkInAt: now,
      checkOutAt: null,
      status: 'Present',
      checkInSource: opts?.source ?? 'MANUAL',
      checkOutSource: null,
      checkOutReason: null,
      reminder9pmDue: false,
      reminder9pmSentAt: null,
      reminder9pmAckAt: null,
      stillWorkingConfirmed: false,
      lastActivityAt: now,
      isOvernightSession: !!opts?.continuedFromDate,
      continuedFromDate: opts?.continuedFromDate ?? null,
    });
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.CREATED,
      message: 'Checked in successfully',
      data: this.toView(saved),
    };
  }

  async checkOut(
    userId: string,
    opts?: {
      source?: IuCheckSource;
      reason?: IuCheckoutReason;
    },
  ): Promise<APIResponseInterface<ReturnType<InternalUserAttendanceService['toView']>>> {
    await this.loadInternalUser(userId);
    const istDate = istDateString();
    const record = await this.repo.findOne({
      where: { userId, attendanceDate: istDate },
    });
    if (!record) {
      throw new BadRequestException('No check-in found for today');
    }
    if (record.checkOutAt) {
      throw new ConflictException('Already checked out for today');
    }

    const user = await this.userRepo.findOne({ where: { id: userId } });
    const now = new Date();
    record.checkOutAt = now;
    record.checkOutSource = opts?.source ?? 'MANUAL';
    record.checkOutReason = opts?.reason ?? 'MANUAL';
    record.reminder9pmDue = false;
    record.lastActivityAt = user?.lastActivityAt ?? now;
    record.status = this.deriveStatus(record.checkInAt, now);
    const saved = await this.repo.save(record);
    return {
      code: HttpStatus.OK,
      message: 'Checked out successfully',
      data: this.toView(saved),
    };
  }

  private deriveStatus(checkInAt: Date, checkOutAt: Date): 'Present' | 'Half Day' {
    const hours =
      (checkOutAt.getTime() - checkInAt.getTime()) / (1000 * 60 * 60);
    return hours < 4 ? 'Half Day' : 'Present';
  }

  async respondReminder(
    userId: string,
    action: 'STILL_WORKING' | 'CHECK_OUT',
  ): Promise<APIResponseInterface<ReturnType<InternalUserAttendanceService['toView']>>> {
    const istDate = istDateString();
    const record = await this.repo.findOne({
      where: { userId, attendanceDate: istDate },
    });
    if (!record || record.checkOutAt) {
      throw new BadRequestException('No active attendance session');
    }
    if (!record.reminder9pmDue && !record.reminder9pmSentAt) {
      throw new BadRequestException('No pending 9:00 PM reminder');
    }

    if (action === 'CHECK_OUT') {
      return this.checkOut(userId, { source: 'MANUAL', reason: 'MANUAL' });
    }

    const now = new Date();
    record.reminder9pmDue = false;
    record.reminder9pmAckAt = now;
    record.stillWorkingConfirmed = true;
    await this.touchActivity(userId, true);
    const saved = await this.repo.save(record);
    return {
      code: HttpStatus.OK,
      message: 'Marked as still working — session remains active',
      data: this.toView(saved),
    };
  }

  async listMine(
    userId: string,
    query: ListIuAttendanceQueryDto,
  ): Promise<APIResponseInterface<{ items: ReturnType<InternalUserAttendanceService['toView']>[]; total: number; page: number; limit: number }>> {
    await this.loadInternalUser(userId);
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const qb = this.repo
      .createQueryBuilder('a')
      .where('a.user_id = :userId', { userId })
      .orderBy('a.attendance_date', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);
    if (query.fromDate) qb.andWhere('a.attendance_date >= :fromDate', { fromDate: query.fromDate });
    if (query.toDate) qb.andWhere('a.attendance_date <= :toDate', { toDate: query.toDate });
    if (query.status) qb.andWhere('a.status = :status', { status: query.status });
    const [rows, total] = await qb.getManyAndCount();
    return {
      code: HttpStatus.OK,
      message: 'Attendance history fetched successfully',
      data: {
        items: rows.map((r) => this.toView(r)),
        total,
        page,
        limit,
      },
    };
  }

  async listAdmin(
    query: ListIuAttendanceQueryDto,
    viewer?: { sub?: string; role?: string },
  ): Promise<APIResponseInterface<{ items: ReturnType<InternalUserAttendanceService['toView']>[]; total: number; page: number; limit: number }>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const qb = this.repo
      .createQueryBuilder('a')
      .orderBy('a.attendance_date', 'DESC')
      .addOrderBy('a.check_in_at', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);
    if (query.userId) qb.andWhere('a.user_id = :userId', { userId: query.userId });
    if (query.fromDate) qb.andWhere('a.attendance_date >= :fromDate', { fromDate: query.fromDate });
    if (query.toDate) qb.andWhere('a.attendance_date <= :toDate', { toDate: query.toDate });
    if (query.status) qb.andWhere('a.status = :status', { status: query.status });
    if (query.search?.trim()) {
      qb.andWhere(
        '(a.user_name LIKE :q OR a.user_email LIKE :q)',
        { q: `%${query.search.trim()}%` },
      );
    }

    if (viewer && !this.hierarchy.isSuperAdmin(viewer)) {
      const accessible = await this.hierarchy.getAccessibleUserIds(viewer);
      if (!accessible?.length) {
        return {
          code: HttpStatus.OK,
          message: 'Admin attendance list fetched successfully',
          data: { items: [], total: 0, page, limit },
        };
      }
      qb.andWhere('a.user_id IN (:...accessibleIds)', {
        accessibleIds: accessible,
      });
    }

    const [rows, total] = await qb.getManyAndCount();
    return {
      code: HttpStatus.OK,
      message: 'Admin attendance list fetched successfully',
      data: {
        items: rows.map((r) => this.toView(r)),
        total,
        page,
        limit,
      },
    };
  }

  private async closeOpenSessionsForUser(
    userId: string,
    reason: IuCheckoutReason,
    source: IuCheckSource,
    onlyToday: boolean,
  ): Promise<number> {
    const qb = this.repo
      .createQueryBuilder('a')
      .where('a.user_id = :userId', { userId })
      .andWhere('a.check_out_at IS NULL');
    if (onlyToday) {
      qb.andWhere('a.attendance_date = :d', { d: istDateString() });
    }
    const open = await qb.getMany();
    const now = new Date();
    for (const row of open) {
      const user = await this.userRepo.findOne({ where: { id: userId } });
      row.checkOutAt = now;
      row.checkOutSource = source;
      row.checkOutReason = reason;
      row.reminder9pmDue = false;
      row.lastActivityAt = user?.lastActivityAt ?? now;
      row.status = this.deriveStatus(row.checkInAt, now);
      await this.repo.save(row);
    }
    return open.length;
  }

  // ─── Scheduler jobs (idempotent) ─────────────────────────────────

  /** 21:00 IST — flag open sessions for reminder popup */
  async jobSend9pmReminders(): Promise<number> {
    const { hour, minute } = istHourMinute();
    if (
      hour !== IU_ATTENDANCE_CONFIG.reminderHourIst ||
      minute !== IU_ATTENDANCE_CONFIG.reminderMinuteIst
    ) {
      return 0;
    }
    const today = istDateString();
    const rows = await this.repo
      .createQueryBuilder('a')
      .where('a.attendance_date = :today', { today })
      .andWhere('a.check_out_at IS NULL')
      .andWhere('a.reminder_9pm_sent_at IS NULL')
      .getMany();

    const now = new Date();
    let n = 0;
    for (const row of rows) {
      row.reminder9pmDue = true;
      row.reminder9pmSentAt = now;
      await this.repo.save(row);
      n++;
    }
    if (n) this.logger.log(`9PM reminders flagged for ${n} internal user(s)`);
    return n;
  }

  /** Unanswered reminder → auto checkout after timeout */
  async jobReminderTimeouts(): Promise<number> {
    const today = istDateString();
    const timeoutMs = IU_ATTENDANCE_CONFIG.reminderTimeoutMs;
    const rows = await this.repo
      .createQueryBuilder('a')
      .where('a.attendance_date = :today', { today })
      .andWhere('a.check_out_at IS NULL')
      .andWhere('a.reminder_9pm_due = :due', { due: true })
      .andWhere('a.reminder_9pm_ack_at IS NULL')
      .andWhere('a.still_working_confirmed = :sw', { sw: false })
      .andWhere('a.reminder_9pm_sent_at IS NOT NULL')
      .getMany();

    const now = Date.now();
    let n = 0;
    for (const row of rows) {
      const sent = row.reminder9pmSentAt?.getTime() ?? 0;
      if (!sent || now - sent < timeoutMs) continue;
      await this.performSystemCheckout(row, 'REMINDER_TIMEOUT', 'AUTO');
      n++;
    }
    if (n) this.logger.log(`Reminder-timeout auto checkout: ${n}`);
    return n;
  }

  /**
   * Pre-midnight: open sessions with no activity in last N minutes → checkout.
   * Active users are left open until midnight close + continuation.
   */
  async jobPreMidnightInactivity(): Promise<number> {
    const mins = minutesSinceIstMidnight();
    const windowStart = 24 * 60 - IU_ATTENDANCE_CONFIG.preMidnightWindowMinutes;
    if (mins < windowStart) return 0;

    const today = istDateString();
    const inactivityMs = IU_ATTENDANCE_CONFIG.inactivityMinutes * 60 * 1000;
    const rows = await this.repo
      .createQueryBuilder('a')
      .where('a.attendance_date = :today', { today })
      .andWhere('a.check_out_at IS NULL')
      .getMany();

    const now = Date.now();
    let n = 0;
    for (const row of rows) {
      const user = await this.userRepo.findOne({ where: { id: row.userId } });
      const last = user?.lastActivityAt?.getTime() ?? row.checkInAt.getTime();
      if (now - last >= inactivityMs) {
        await this.performSystemCheckout(
          row,
          'INACTIVITY_BEFORE_MIDNIGHT',
          'AUTO',
          user?.lastActivityAt ?? null,
        );
        n++;
      }
    }
    if (n) this.logger.log(`Pre-midnight inactivity checkout: ${n}`);
    return n;
  }

  /**
   * At IST midnight boundary (00:00–00:02): close remaining open sessions for
   * *yesterday*, then auto check-in for users with recent activity.
   */
  async jobMidnightCloseAndContinue(): Promise<{ closed: number; continued: number }> {
    const { hour, minute } = istHourMinute();
    // Run only in first 2 minutes after midnight IST
    if (!(hour === 0 && minute <= 2)) {
      return { closed: 0, continued: 0 };
    }

    const today = istDateString();
    const yesterday = addIstDays(today, -1);
    const inactivityMs = IU_ATTENDANCE_CONFIG.inactivityMinutes * 60 * 1000;
    const now = Date.now();

    const openYesterday = await this.repo
      .createQueryBuilder('a')
      .where('a.attendance_date = :yesterday', { yesterday })
      .andWhere('a.check_out_at IS NULL')
      .getMany();

    let closed = 0;
    let continued = 0;
    for (const row of openYesterday) {
      const user = await this.userRepo.findOne({
        where: { id: row.userId },
        relations: ['customRole'],
      });
      const last = user?.lastActivityAt?.getTime() ?? 0;
      const recentlyActive = last && now - last < inactivityMs;

      await this.performSystemCheckout(
        row,
        recentlyActive ? 'NEXT_DAY_CONTINUATION' : 'MIDNIGHT_CLOSE',
        'AUTO',
        user?.lastActivityAt ?? null,
      );
      closed++;

      if (recentlyActive && user) {
        const existsToday = await this.repo.findOne({
          where: { userId: row.userId, attendanceDate: today },
        });
        if (!existsToday) {
          await this.checkIn(row.userId, {
            source: 'AUTO_CONTINUATION',
            continuedFromDate: yesterday,
          });
          continued++;
        }
      }
    }

    if (closed || continued) {
      this.logger.log(
        `Midnight close=${closed}, auto continuation check-in=${continued}`,
      );
    }
    return { closed, continued };
  }

  /**
   * Safety net during the day after midnight: if user was closed and is active
   * again with no today record, auto check-in (night shift continuation).
   */
  async jobContinuationCheckIns(): Promise<number> {
    const today = istDateString();
    const inactivityMs = IU_ATTENDANCE_CONFIG.inactivityMinutes * 60 * 1000;
    const now = Date.now();

    const users = await this.userRepo.find({
      where: { role: Role.INTERNAL_USER, isActive: true },
      relations: ['customRole'],
    });

    let n = 0;
    for (const user of users) {
      const last = user.lastActivityAt?.getTime() ?? 0;
      if (!last || now - last >= inactivityMs) continue;

      const todayRow = await this.repo.findOne({
        where: { userId: user.id, attendanceDate: today },
      });
      if (todayRow) continue;

      // Only auto-continue if they had an open→closed overnight session yesterday
      const yesterday = addIstDays(today, -1);
      const yRow = await this.repo.findOne({
        where: { userId: user.id, attendanceDate: yesterday },
      });
      if (
        !yRow?.checkOutAt ||
        !['NEXT_DAY_CONTINUATION', 'MIDNIGHT_CLOSE', 'INACTIVITY_BEFORE_MIDNIGHT'].includes(
          String(yRow.checkOutReason),
        )
      ) {
        continue;
      }

      await this.checkIn(user.id, {
        source: 'AUTO_CONTINUATION',
        continuedFromDate: yesterday,
      });
      n++;
    }
    if (n) this.logger.log(`Continuation auto check-ins: ${n}`);
    return n;
  }

  private async performSystemCheckout(
    row: InternalUserAttendance,
    reason: IuCheckoutReason,
    source: IuCheckSource,
    lastActivityAt?: Date | null,
  ): Promise<void> {
    if (row.checkOutAt) return;
    const now = new Date();
    row.checkOutAt = now;
    row.checkOutSource = source;
    row.checkOutReason = reason;
    row.reminder9pmDue = false;
    row.lastActivityAt = lastActivityAt ?? row.lastActivityAt ?? now;
    row.status = this.deriveStatus(row.checkInAt, now);
    await this.repo.save(row);
  }

  async runSchedulerTick(): Promise<void> {
    await this.jobSend9pmReminders();
    await this.jobReminderTimeouts();
    await this.jobPreMidnightInactivity();
    await this.jobMidnightCloseAndContinue();
    await this.jobContinuationCheckIns();
  }

  /**
   * Mark working days as Leave / Unpaid Leave / Half Day from an approved leave request.
   * Does not overwrite an existing Present day with check-in (ops conflict → skip).
   */
  async markDaysFromLeaveRequest(input: {
    userId: string;
    leaveRequestId: string;
    dates: string[];
    /** PAID/SICK → Leave; UNPAID → Unpaid Leave */
    paid: boolean;
    isHalfDay: boolean;
  }): Promise<{ marked: string[]; skipped: string[] }> {
    const user = await this.userRepo.findOne({
      where: { id: input.userId },
      relations: ['customRole'],
    });
    if (!user) throw new NotFoundException('User not found');

    const marked: string[] = [];
    const skipped: string[] = [];
    const noon = (d: string) => new Date(`${d}T06:30:00.000Z`); // ~12:00 IST

    for (const date of input.dates) {
      let row = await this.repo.findOne({
        where: { userId: input.userId, attendanceDate: date },
      });
      if (row && row.status === 'Present' && row.checkInAt && !row.leaveRequestId) {
        skipped.push(date);
        continue;
      }

      const status = input.paid
        ? input.isHalfDay
          ? 'Half Day'
          : 'Leave'
        : 'Unpaid Leave';

      if (!row) {
        row = this.repo.create({
          userId: user.id,
          userName: user.fullName,
          userEmail: user.email,
          customRoleName: user.customRole?.name ?? null,
          attendanceDate: date,
          checkInAt: noon(date),
          checkOutAt: noon(date),
          status,
          leaveRequestId: input.leaveRequestId,
          checkInSource: 'SYSTEM',
          checkOutSource: 'SYSTEM',
          checkOutReason: 'MANUAL',
          reminder9pmDue: false,
          reminder9pmSentAt: null,
          reminder9pmAckAt: null,
          stillWorkingConfirmed: false,
          lastActivityAt: noon(date),
          isOvernightSession: false,
          continuedFromDate: null,
        });
      } else {
        row.status = status;
        row.leaveRequestId = input.leaveRequestId;
        row.checkInSource = 'SYSTEM';
        row.checkOutSource = 'SYSTEM';
        if (!row.checkOutAt) row.checkOutAt = noon(date);
      }
      await this.repo.save(row);
      marked.push(date);
    }
    return { marked, skipped };
  }

  /**
   * Clear attendance rows created/updated by a leave request (admin reject override).
   * Only removes / resets rows still linked to this leaveRequestId.
   */
  async clearDaysFromLeaveRequest(input: {
    userId: string;
    leaveRequestId: string;
  }): Promise<{ cleared: string[] }> {
    const rows = await this.repo.find({
      where: {
        userId: input.userId,
        leaveRequestId: input.leaveRequestId,
      },
    });
    const cleared: string[] = [];
    for (const row of rows) {
      // System-only leave markers → delete; otherwise just unlink leave status
      if (
        row.checkInSource === 'SYSTEM' &&
        row.checkOutSource === 'SYSTEM' &&
        (row.status === 'Leave' ||
          row.status === 'Unpaid Leave' ||
          row.status === 'Half Day')
      ) {
        await this.repo.remove(row);
      } else {
        row.leaveRequestId = null;
        if (
          row.status === 'Leave' ||
          row.status === 'Unpaid Leave'
        ) {
          row.status = 'Absent';
        }
        await this.repo.save(row);
      }
      cleared.push(row.attendanceDate);
    }
    return { cleared };
  }
}
