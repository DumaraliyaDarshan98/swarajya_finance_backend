import {
  BadRequestException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { User } from '../../user/entities/user.entity';
import { Role } from '../../../common/enums/role.enum';
import { EmployeeLeaveBalance } from '../entities/employee-leave-balance.entity';
import {
  EmployeeLeaveLedger,
  LeaveLedgerEntryType,
  LeaveLedgerSource,
} from '../entities/employee-leave-ledger.entity';
import { PayrollPolicyService } from './payroll-policy.service';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { AdjustLeaveBalanceDto } from '../dto/payroll-policy.dto';


export type LeaveBalanceView = {
  id: string;
  userId: string;
  userName: string | null;
  leaveYear: number;
  entitledDays: number;
  usedDays: number;
  balanceDays: number;
  joiningDate: string | null;
};

@Injectable()
export class LeaveBalanceService {
  constructor(
    @InjectRepository(EmployeeLeaveBalance)
    private readonly balanceRepo: Repository<EmployeeLeaveBalance>,
    @InjectRepository(EmployeeLeaveLedger)
    private readonly ledgerRepo: Repository<EmployeeLeaveLedger>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly payrollPolicy: PayrollPolicyService,
  ) {}

  private moneyNum(n: number | string): number {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  private money(n: number): string {
    return this.moneyNum(n).toFixed(2);
  }

  /**
   * Pro-rate annual entitlement from joining date within the leave year.
   * Joined before year → full. Joined mid-year → months remaining / 12.
   */
  computeEntitlement(
    annualPaidLeaveDays: number,
    leaveYear: number,
    joiningDate: string | null | undefined,
  ): number {
    const annual = this.moneyNum(annualPaidLeaveDays);
    if (!joiningDate) return annual;
    const joinY = Number(joiningDate.slice(0, 4));
    const joinM = Number(joiningDate.slice(5, 7));
    if (joinY > leaveYear) return 0;
    if (joinY < leaveYear) return annual;
    const monthsActive = 12 - joinM + 1;
    return this.moneyNum((annual * monthsActive) / 12);
  }

  async ensureBalance(
    userId: string,
    leaveYear: number,
    joiningDate?: string | null,
  ): Promise<EmployeeLeaveBalance> {
    let row = await this.balanceRepo.findOne({
      where: { userId, leaveYear },
    });
    if (row) return row;

    const user =
      joiningDate !== undefined
        ? null
        : await this.userRepo.findOne({
            where: { id: userId },
            select: ['id', 'joiningDate'],
          });
    const join = joiningDate ?? user?.joiningDate ?? null;
    const config = await this.payrollPolicy.getConfig();
    const entitled = this.computeEntitlement(
      config.annualPaidLeaveDays,
      leaveYear,
      join,
    );

    row = this.balanceRepo.create({
      id: randomUUID(),
      userId,
      leaveYear,
      entitledDays: this.money(entitled),
      usedDays: this.money(0),
      balanceDays: this.money(entitled),
      joiningDate: join,
    });
    const saved = await this.balanceRepo.save(row);

    if (entitled > 0) {
      await this.ledgerRepo.save(
        this.ledgerRepo.create({
          id: randomUUID(),
          userId,
          leaveYear,
          leaveMonth: null,
          entryType: 'ENTITLEMENT',
          days: this.money(entitled),
          source: 'SYSTEM',
          salaryPayableId: null,
          notes: `Annual entitlement for ${leaveYear}`,
          createdByUserId: null,
        }),
      );
    }
    return saved;
  }

  async getAvailableBalance(
    userId: string,
    leaveYear: number,
    joiningDate?: string | null,
  ): Promise<number> {
    const row = await this.ensureBalance(userId, leaveYear, joiningDate);
    return this.moneyNum(row.balanceDays);
  }

  /**
   * Consume paid leave days (reduces balance). Returns days actually consumed.
   */
  async consumePaidLeave(input: {
    userId: string;
    leaveYear: number;
    leaveMonth: number;
    days: number;
    salaryPayableId?: string | null;
    notes?: string | null;
    actorUserId?: string | null;
    joiningDate?: string | null;
  }): Promise<number> {
    const want = this.moneyNum(input.days);
    if (want <= 0) return 0;

    const row = await this.ensureBalance(
      input.userId,
      input.leaveYear,
      input.joiningDate,
    );
    const available = this.moneyNum(row.balanceDays);
    const used = Math.min(want, available);
    if (used <= 0) return 0;

    row.usedDays = this.money(this.moneyNum(row.usedDays) + used);
    row.balanceDays = this.money(this.moneyNum(row.entitledDays) - this.moneyNum(row.usedDays));
    await this.balanceRepo.save(row);

    await this.ledgerRepo.save(
      this.ledgerRepo.create({
        id: randomUUID(),
        userId: input.userId,
        leaveYear: input.leaveYear,
        leaveMonth: input.leaveMonth,
        entryType: 'PAID_LEAVE_USED',
        days: this.money(used),
        source: 'SALARY_GENERATE',
        salaryPayableId: input.salaryPayableId ?? null,
        notes: input.notes ?? null,
        createdByUserId: input.actorUserId ?? null,
      }),
    );
    return used;
  }

  /**
   * Restore previously consumed paid leave (e.g. admin rejects an approved request).
   */
  async restorePaidLeave(input: {
    userId: string;
    leaveYear: number;
    leaveMonth: number;
    days: number;
    notes?: string | null;
    actorUserId?: string | null;
    joiningDate?: string | null;
  }): Promise<number> {
    const want = this.moneyNum(input.days);
    if (want <= 0) return 0;

    const row = await this.ensureBalance(
      input.userId,
      input.leaveYear,
      input.joiningDate,
    );
    const usedNow = this.moneyNum(row.usedDays);
    const restored = Math.min(want, usedNow);
    if (restored <= 0) return 0;

    row.usedDays = this.money(usedNow - restored);
    row.balanceDays = this.money(
      this.moneyNum(row.entitledDays) - this.moneyNum(row.usedDays),
    );
    await this.balanceRepo.save(row);

    await this.ledgerRepo.save(
      this.ledgerRepo.create({
        id: randomUUID(),
        userId: input.userId,
        leaveYear: input.leaveYear,
        leaveMonth: input.leaveMonth,
        entryType: 'PAID_LEAVE_RESTORED',
        days: this.money(restored),
        source: 'LEAVE_REVIEW',
        salaryPayableId: null,
        notes: input.notes ?? null,
        createdByUserId: input.actorUserId ?? null,
      }),
    );
    return restored;
  }

  async recordUnpaidLop(input: {
    userId: string;
    leaveYear: number;
    leaveMonth: number;
    days: number;
    salaryPayableId?: string | null;
    notes?: string | null;
    actorUserId?: string | null;
  }): Promise<void> {
    const days = this.moneyNum(input.days);
    if (days <= 0) return;
    await this.ledgerRepo.save(
      this.ledgerRepo.create({
        id: randomUUID(),
        userId: input.userId,
        leaveYear: input.leaveYear,
        leaveMonth: input.leaveMonth,
        entryType: 'UNPAID_LOP',
        days: this.money(days),
        source: 'SALARY_GENERATE',
        salaryPayableId: input.salaryPayableId ?? null,
        notes: input.notes ?? null,
        createdByUserId: input.actorUserId ?? null,
      }),
    );
  }

  async recordWaive(input: {
    userId: string;
    leaveYear: number;
    leaveMonth: number;
    days: number;
    salaryPayableId?: string | null;
    notes?: string | null;
    actorUserId?: string | null;
  }): Promise<void> {
    const days = this.moneyNum(input.days);
    if (days <= 0) return;
    await this.ledgerRepo.save(
      this.ledgerRepo.create({
        id: randomUUID(),
        userId: input.userId,
        leaveYear: input.leaveYear,
        leaveMonth: input.leaveMonth,
        entryType: 'WAIVED',
        days: this.money(days),
        source: 'ADMIN_WAIVE',
        salaryPayableId: input.salaryPayableId ?? null,
        notes: input.notes ?? 'Admin waived unpaid leave deduction',
        createdByUserId: input.actorUserId ?? null,
      }),
    );
  }

  private toView(
    row: EmployeeLeaveBalance,
    userName: string | null,
  ): LeaveBalanceView {
    return {
      id: row.id,
      userId: row.userId,
      userName,
      leaveYear: row.leaveYear,
      entitledDays: this.moneyNum(row.entitledDays),
      usedDays: this.moneyNum(row.usedDays),
      balanceDays: this.moneyNum(row.balanceDays),
      joiningDate: row.joiningDate,
    };
  }

  async listBalances(options?: {
    year?: number;
    userId?: string;
  }): Promise<APIResponseInterface<{ items: LeaveBalanceView[] }>> {
    const year = options?.year ?? new Date().getFullYear();
    if (options?.userId) {
      const row = await this.ensureBalance(options.userId, year);
      const user = await this.userRepo.findOne({
        where: { id: options.userId },
        select: ['id', 'fullName'],
      });
      return {
        code: HttpStatus.OK,
        message: 'Leave balance loaded',
        data: { items: [this.toView(row, user?.fullName ?? null)] },
      };
    }

    const users = await this.userRepo.find({
      where: { role: Role.INTERNAL_USER, isActive: true },
      select: ['id', 'fullName', 'joiningDate', 'role'],
    });
    const items: LeaveBalanceView[] = [];
    for (const u of users) {
      const row = await this.ensureBalance(u.id, year, u.joiningDate);
      items.push(this.toView(row, u.fullName));
    }
    items.sort((a, b) => (a.userName || '').localeCompare(b.userName || ''));
    return {
      code: HttpStatus.OK,
      message: 'Leave balances loaded',
      data: { items },
    };
  }

  async listLedger(options: {
    userId: string;
    year?: number;
  }): Promise<APIResponseInterface<{ items: EmployeeLeaveLedger[] }>> {
    const qb = this.ledgerRepo
      .createQueryBuilder('l')
      .where('l.user_id = :userId', { userId: options.userId })
      .orderBy('l.created_at', 'DESC');
    if (options.year) {
      qb.andWhere('l.leave_year = :year', { year: options.year });
    }
    const items = await qb.getMany();
    return {
      code: HttpStatus.OK,
      message: 'Leave ledger loaded',
      data: { items },
    };
  }

  async adjustBalance(
    dto: AdjustLeaveBalanceDto,
    actorUserId?: string,
  ): Promise<APIResponseInterface<LeaveBalanceView>> {
    const days = this.moneyNum(dto.days);
    if (days === 0) throw new BadRequestException('days cannot be 0');

    const user = await this.userRepo.findOne({
      where: { id: dto.userId },
      select: ['id', 'fullName', 'joiningDate'],
    });
    if (!user) throw new NotFoundException('User not found');

    const row = await this.ensureBalance(
      dto.userId,
      dto.leaveYear,
      user.joiningDate,
    );
    row.entitledDays = this.money(this.moneyNum(row.entitledDays) + days);
    row.balanceDays = this.money(
      this.moneyNum(row.entitledDays) - this.moneyNum(row.usedDays),
    );
    if (this.moneyNum(row.balanceDays) < 0) {
      throw new BadRequestException(
        'Adjustment would make leave balance negative',
      );
    }
    await this.balanceRepo.save(row);

    await this.ledgerRepo.save(
      this.ledgerRepo.create({
        id: randomUUID(),
        userId: dto.userId,
        leaveYear: dto.leaveYear,
        leaveMonth: null,
        entryType: 'ADJUSTMENT' as LeaveLedgerEntryType,
        days: this.money(days),
        source: 'MANUAL' as LeaveLedgerSource,
        salaryPayableId: null,
        notes: dto.notes?.trim() || 'Manual leave entitlement adjustment',
        createdByUserId: actorUserId ?? null,
      }),
    );

    return {
      code: HttpStatus.OK,
      message: 'Leave balance adjusted',
      data: this.toView(row, user.fullName),
    };
  }
}
