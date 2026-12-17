import {
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { User } from '../../user/entities/user.entity';
import { Role } from '../../../common/enums/role.enum';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { InternalUserAttendanceService } from '../../internal-user-attendance/services/internal-user-attendance.service';
import {
  EmployeeLeaveRequest,
  LeaveRequestStatus,
  LeaveRequestType,
} from '../entities/employee-leave-request.entity';
import { PayrollPolicyService } from './payroll-policy.service';
import { LeaveBalanceService } from './leave-balance.service';
import {
  ApplyLeaveRequestDto,
  LeaveRequestListQueryDto,
  ReviewLeaveRequestDto,
} from '../dto/leave-request.dto';
import { ReportingHierarchyService } from '../../../common/services/reporting-hierarchy.service';

@Injectable()
export class LeaveRequestService {
  constructor(
    @InjectRepository(EmployeeLeaveRequest)
    private readonly repo: Repository<EmployeeLeaveRequest>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly payrollPolicy: PayrollPolicyService,
    private readonly leaveBalance: LeaveBalanceService,
    private readonly attendance: InternalUserAttendanceService,
    private readonly hierarchy: ReportingHierarchyService,
  ) {}

  private moneyNum(n: number | string): number {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  private money(n: number): string {
    return this.moneyNum(n).toFixed(2);
  }

  private usesPaidPool(type: LeaveRequestType): boolean {
    return type === 'PAID' || type === 'SICK';
  }

  private toView(row: EmployeeLeaveRequest) {
    return {
      id: row.id,
      userId: row.userId,
      userName: row.userName,
      leaveType: row.leaveType,
      fromDate: row.fromDate,
      toDate: row.toDate,
      isHalfDay: !!row.isHalfDay,
      dayCount: this.moneyNum(row.dayCount),
      reason: row.reason,
      status: row.status,
      reviewedByUserId: row.reviewedByUserId,
      reviewedAt: row.reviewedAt,
      reviewNote: row.reviewNote,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private async expandWorkingDates(
    fromDate: string,
    toDate: string,
    joiningDate?: string | null,
  ): Promise<string[]> {
    return this.payrollPolicy.listWorkingDays({
      from: fromDate.slice(0, 10),
      to: toDate.slice(0, 10),
      joiningDate,
    });
  }

  async getMyBalance(
    userId: string,
    year?: number,
  ): Promise<APIResponseInterface<Record<string, unknown>>> {
    const leaveYear = year || new Date().getFullYear();
    const user = await this.userRepo.findOne({
      where: { id: userId },
      select: ['id', 'fullName', 'joiningDate', 'role'],
    });
    if (!user) throw new NotFoundException('User not found');
    const bal = await this.leaveBalance.ensureBalance(
      userId,
      leaveYear,
      user.joiningDate,
    );
    const pending = await this.repo
      .createQueryBuilder('r')
      .where('r.user_id = :userId', { userId })
      .andWhere('r.status = :st', { st: 'PENDING' })
      .andWhere('YEAR(r.from_date) = :year', { year: leaveYear })
      .getMany();
    const pendingDays = this.moneyNum(
      pending.reduce((s, p) => s + this.moneyNum(p.dayCount), 0),
    );
    return {
      code: HttpStatus.OK,
      message: 'Leave balance loaded',
      data: {
        leaveYear,
        entitledDays: this.moneyNum(bal.entitledDays),
        usedDays: this.moneyNum(bal.usedDays),
        balanceDays: this.moneyNum(bal.balanceDays),
        pendingDays,
        availableAfterPending: this.moneyNum(
          this.moneyNum(bal.balanceDays) - pendingDays,
        ),
        joiningDate: user.joiningDate,
      },
    };
  }

  async listMine(
    userId: string,
    query?: LeaveRequestListQueryDto,
  ): Promise<APIResponseInterface<{ items: ReturnType<LeaveRequestService['toView']>[] }>> {
    const qb = this.repo
      .createQueryBuilder('r')
      .where('r.user_id = :userId', { userId })
      .orderBy('r.created_at', 'DESC');
    if (query?.status) qb.andWhere('r.status = :st', { st: query.status });
    if (query?.year) {
      qb.andWhere('YEAR(r.from_date) = :year', { year: query.year });
    }
    const items = await qb.getMany();
    return {
      code: HttpStatus.OK,
      message: 'Leave requests loaded',
      data: { items: items.map((i) => this.toView(i)) },
    };
  }

  async listAdmin(
    query?: LeaveRequestListQueryDto,
    viewer?: { sub?: string; role?: string },
  ): Promise<APIResponseInterface<{ items: ReturnType<LeaveRequestService['toView']>[] }>> {
    const qb = this.repo.createQueryBuilder('r').orderBy('r.created_at', 'DESC');
    if (query?.status) qb.andWhere('r.status = :st', { st: query.status });
    if (query?.userId) qb.andWhere('r.user_id = :userId', { userId: query.userId });
    if (query?.year) {
      qb.andWhere('YEAR(r.from_date) = :year', { year: query.year });
    }
    if (query?.month) {
      qb.andWhere('MONTH(r.from_date) = :month', { month: query.month });
    }

    if (viewer && !this.hierarchy.isSuperAdmin(viewer)) {
      const accessible = await this.hierarchy.getAccessibleUserIds(viewer);
      if (!accessible?.length) {
        return {
          code: HttpStatus.OK,
          message: 'Leave requests loaded',
          data: { items: [] },
        };
      }
      qb.andWhere('r.user_id IN (:...accessibleIds)', {
        accessibleIds: accessible,
      });
    }

    const items = await qb.getMany();
    return {
      code: HttpStatus.OK,
      message: 'Leave requests loaded',
      data: { items: items.map((i) => this.toView(i)) },
    };
  }

  private async assertCanReview(
    actorUserId: string,
    leaveUserId: string,
  ): Promise<void> {
    const actor = await this.userRepo.findOne({
      where: { id: actorUserId },
      select: ['id', 'role'],
    });
    if (!actor) throw new ForbiddenException('Actor not found');
    if (actor.role === Role.SUPER_ADMIN) return;
    const allowed = await this.hierarchy.canAccessUser(
      { sub: actorUserId, role: actor.role },
      leaveUserId,
    );
    if (!allowed || actorUserId === leaveUserId) {
      throw new ForbiddenException(
        'You can only review leave for users in your reporting hierarchy',
      );
    }
  }

  async apply(
    userId: string,
    dto: ApplyLeaveRequestDto,
  ): Promise<APIResponseInterface<ReturnType<LeaveRequestService['toView']>>> {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      select: ['id', 'fullName', 'joiningDate', 'role', 'isActive'],
    });
    if (!user || user.role !== Role.INTERNAL_USER) {
      throw new ForbiddenException('Only internal users can apply leave');
    }
    if (user.isActive === false) {
      throw new BadRequestException('Account is inactive');
    }

    const fromDate = dto.fromDate.slice(0, 10);
    const toDate = dto.toDate.slice(0, 10);
    if (toDate < fromDate) {
      throw new BadRequestException('toDate must be on or after fromDate');
    }

    const isHalfDay = !!dto.isHalfDay;
    if (isHalfDay && fromDate !== toDate) {
      throw new BadRequestException('Half-day leave must be a single date');
    }

    const workingDates = await this.expandWorkingDates(
      fromDate,
      toDate,
      user.joiningDate,
    );
    if (!workingDates.length) {
      throw new BadRequestException(
        'No working days in the selected range (weekends/holidays/joining)',
      );
    }

    const dayCount = isHalfDay ? 0.5 : workingDates.length;

    // Overlap with pending/approved
    const overlap = await this.repo
      .createQueryBuilder('r')
      .where('r.user_id = :userId', { userId })
      .andWhere('r.status IN (:...sts)', { sts: ['PENDING', 'APPROVED'] })
      .andWhere('r.from_date <= :toDate', { toDate })
      .andWhere('r.to_date >= :fromDate', { fromDate })
      .getOne();
    if (overlap) {
      throw new BadRequestException(
        `Overlaps existing ${overlap.status} leave (${overlap.fromDate} → ${overlap.toDate})`,
      );
    }

    if (this.usesPaidPool(dto.leaveType)) {
      const year = Number(fromDate.slice(0, 4));
      const available = await this.leaveBalance.getAvailableBalance(
        userId,
        year,
        user.joiningDate,
      );
      const pending = await this.repo
        .createQueryBuilder('r')
        .where('r.user_id = :userId', { userId })
        .andWhere('r.status = :st', { st: 'PENDING' })
        .andWhere('r.leave_type IN (:...types)', { types: ['PAID', 'SICK'] })
        .getMany();
      const pendingDays = pending.reduce(
        (s, p) => s + this.moneyNum(p.dayCount),
        0,
      );
      if (available - pendingDays + 0.001 < dayCount) {
        throw new BadRequestException(
          `Insufficient leave balance. Available ${this.moneyNum(available - pendingDays)}, requested ${dayCount}`,
        );
      }
    }

    const row = this.repo.create({
      id: randomUUID(),
      userId,
      userName: user.fullName,
      leaveType: dto.leaveType,
      fromDate,
      toDate,
      isHalfDay,
      dayCount: this.money(dayCount),
      reason: dto.reason?.trim() || null,
      status: 'PENDING',
      reviewedByUserId: null,
      reviewedAt: null,
      reviewNote: null,
    });
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.CREATED,
      message: 'Leave request submitted',
      data: this.toView(saved),
    };
  }

  async approve(
    id: string,
    actorUserId: string,
    dto?: ReviewLeaveRequestDto,
  ): Promise<APIResponseInterface<ReturnType<LeaveRequestService['toView']>>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Leave request not found');
    await this.assertCanReview(actorUserId, row.userId);

    // Already approved — allow admin to refresh review note only
    if (row.status === 'APPROVED') {
      if (dto?.reviewNote?.trim()) {
        row.reviewNote = dto.reviewNote.trim();
        row.reviewedByUserId = actorUserId;
        row.reviewedAt = new Date();
        const saved = await this.repo.save(row);
        return {
          code: HttpStatus.OK,
          message: 'Leave already approved — review note updated',
          data: this.toView(saved),
        };
      }
      return {
        code: HttpStatus.OK,
        message: 'Leave already approved',
        data: this.toView(row),
      };
    }

    const user = await this.userRepo.findOne({
      where: { id: row.userId },
      select: ['id', 'joiningDate'],
    });
    const workingDates = await this.expandWorkingDates(
      row.fromDate,
      row.toDate,
      user?.joiningDate,
    );
    if (!workingDates.length) {
      throw new BadRequestException('No working days left to approve in range');
    }

    const dayCount = row.isHalfDay ? 0.5 : workingDates.length;
    const paid = this.usesPaidPool(row.leaveType);

    if (paid) {
      const year = Number(row.fromDate.slice(0, 4));
      const available = await this.leaveBalance.getAvailableBalance(
        row.userId,
        year,
        user?.joiningDate,
      );
      if (available + 0.001 < dayCount) {
        throw new BadRequestException(
          `Insufficient leave balance to approve (${available} available, ${dayCount} needed)`,
        );
      }
      await this.leaveBalance.consumePaidLeave({
        userId: row.userId,
        leaveYear: year,
        leaveMonth: Number(row.fromDate.slice(5, 7)),
        days: dayCount,
        notes: `Approved ${row.leaveType} leave ${row.fromDate}→${row.toDate}`,
        actorUserId,
        joiningDate: user?.joiningDate,
      });
    }

    await this.attendance.markDaysFromLeaveRequest({
      userId: row.userId,
      leaveRequestId: row.id,
      dates: workingDates,
      paid,
      isHalfDay: !!row.isHalfDay,
    });

    row.status = 'APPROVED' as LeaveRequestStatus;
    row.dayCount = this.money(dayCount);
    row.reviewedByUserId = actorUserId;
    row.reviewedAt = new Date();
    row.reviewNote = dto?.reviewNote?.trim() || row.reviewNote;
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.OK,
      message: 'Leave request approved',
      data: this.toView(saved),
    };
  }

  async reject(
    id: string,
    actorUserId: string,
    dto?: ReviewLeaveRequestDto,
  ): Promise<APIResponseInterface<ReturnType<LeaveRequestService['toView']>>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Leave request not found');
    await this.assertCanReview(actorUserId, row.userId);

    // Reverse an approved leave: restore balance + clear attendance markers
    if (row.status === 'APPROVED') {
      const user = await this.userRepo.findOne({
        where: { id: row.userId },
        select: ['id', 'joiningDate'],
      });
      const paid = this.usesPaidPool(row.leaveType);
      const dayCount = this.moneyNum(row.dayCount);
      if (paid && dayCount > 0) {
        await this.leaveBalance.restorePaidLeave({
          userId: row.userId,
          leaveYear: Number(row.fromDate.slice(0, 4)),
          leaveMonth: Number(row.fromDate.slice(5, 7)),
          days: dayCount,
          notes: `Rejected previously approved ${row.leaveType} leave ${row.fromDate}→${row.toDate}`,
          actorUserId,
          joiningDate: user?.joiningDate,
        });
      }
      await this.attendance.clearDaysFromLeaveRequest({
        userId: row.userId,
        leaveRequestId: row.id,
      });
    } else if (row.status === 'REJECTED') {
      if (dto?.reviewNote?.trim()) {
        row.reviewNote = dto.reviewNote.trim();
        row.reviewedByUserId = actorUserId;
        row.reviewedAt = new Date();
        const saved = await this.repo.save(row);
        return {
          code: HttpStatus.OK,
          message: 'Leave already rejected — review note updated',
          data: this.toView(saved),
        };
      }
      return {
        code: HttpStatus.OK,
        message: 'Leave already rejected',
        data: this.toView(row),
      };
    }

    row.status = 'REJECTED';
    row.reviewedByUserId = actorUserId;
    row.reviewedAt = new Date();
    row.reviewNote = dto?.reviewNote?.trim() || row.reviewNote;
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.OK,
      message: 'Leave request rejected',
      data: this.toView(saved),
    };
  }

  async cancelMine(
    userId: string,
    id: string,
  ): Promise<APIResponseInterface<ReturnType<LeaveRequestService['toView']>>> {
    const row = await this.repo.findOne({ where: { id, userId } });
    if (!row) throw new NotFoundException('Leave request not found');
    if (row.status !== 'PENDING') {
      throw new BadRequestException('Only pending requests can be cancelled');
    }
    row.status = 'CANCELLED';
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.OK,
      message: 'Leave request cancelled',
      data: this.toView(saved),
    };
  }
}
