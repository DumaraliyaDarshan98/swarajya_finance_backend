import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import {
  SalaryPayable,
  SalaryPayeeType,
  SalaryPaymentStatus,
} from '../entities/salary-payable.entity';
import {
  SalaryPayment,
  SalaryPaymentMethod,
} from '../entities/salary-payment.entity';
import { SalaryPaymentAudit } from '../entities/salary-payment-audit.entity';
import {
  BusinessExpense,
  ExpenseCategory,
} from '../entities/business-expense.entity';
import { User } from '../../user/entities/user.entity';
import { FieldAssistant } from '../../field-assistance/entities/field-assistant.entity';
import { InternalUserAttendance } from '../../internal-user-attendance/entities/internal-user-attendance.entity';
import { Role } from '../../../common/enums/role.enum';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { istDateString } from '../../../common/utils/ist-time.util';
import {
  PayrollConfig,
  PayrollPolicyService,
} from '../../payroll-policy/services/payroll-policy.service';
import { LeaveBalanceService } from '../../payroll-policy/services/leave-balance.service';
import {
  GenerateSalaryPayablesDto,
  RecordSalaryPaymentDto,
  SalaryPayableQueryDto,
  UpdateSalaryPayableStatusDto,
} from '../dto/finance.dto';

type SalaryStructureLike = {
  netSalary?: number;
  monthlyCtc?: number;
  grossSalary?: number;
  currency?: string;
  effectiveFrom?: string;
  [key: string]: unknown;
};

export type AttendanceSalaryBreakdown = {
  year: number;
  month: number;
  periodFrom: string;
  periodTo: string;
  workWeekDays: 4 | 5;
  workingDays: number;
  presentDays: number;
  halfDays: number;
  /** Working days marked Leave (approved paid/sick; balance already consumed). */
  approvedLeaveDays: number;
  /** Working days marked Unpaid Leave (approved unpaid). */
  approvedUnpaidLeaveDays: number;
  absentDays: number;
  /**
   * Extra paid leave consumed at salary time for remaining absent days
   * (not already covered by approved Leave attendance).
   */
  paidLeaveUsed: number;
  /** Unpaid LOP days that cause salary cut (after paid leave / unless waived). */
  unpaidDays: number;
  unpaidDaysWaived: boolean;
  leaveBalanceBefore: number;
  leaveBalanceAfter: number;
  annualPaidLeaveDays: number;
  payableDays: number;
  fullMonthlySalary: number;
  dailyRate: number;
  adjustedSalary: number;
  formula: string;
};

@Injectable()
export class SalaryPaymentService {
  constructor(
    @InjectRepository(SalaryPayable)
    private readonly payableRepo: Repository<SalaryPayable>,
    @InjectRepository(SalaryPayment)
    private readonly paymentRepo: Repository<SalaryPayment>,
    @InjectRepository(SalaryPaymentAudit)
    private readonly auditRepo: Repository<SalaryPaymentAudit>,
    @InjectRepository(BusinessExpense)
    private readonly expenseRepo: Repository<BusinessExpense>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(FieldAssistant)
    private readonly faRepo: Repository<FieldAssistant>,
    @InjectRepository(InternalUserAttendance)
    private readonly attendanceRepo: Repository<InternalUserAttendance>,
    private readonly payrollPolicy: PayrollPolicyService,
    private readonly leaveBalance: LeaveBalanceService,
  ) {}

  private money(n: number): string {
    return (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
  }

  private moneyNum(n: number | string): number {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  private extractAmount(salary: SalaryStructureLike | null | undefined): number {
    if (!salary) return 0;
    return (
      Number(salary.netSalary) ||
      Number(salary.monthlyCtc) ||
      Number(salary.grossSalary) ||
      0
    );
  }

  /** Month bounds in IST YYYY-MM-DD; for current month ends at today. */
  private monthPeriod(year: number, month: number): {
    from: string;
    to: string;
  } {
    const from = `${year}-${String(month).padStart(2, '0')}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    let to = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    const today = istDateString();
    if (to > today) to = today;
    return { from, to };
  }

  private async computeAttendanceSalary(
    userId: string,
    year: number,
    month: number,
    fullMonthlySalary: number,
    options?: {
      effectiveFrom?: string | null;
      joiningDate?: string | null;
      waiveUnpaidDeduction?: boolean;
      config?: PayrollConfig;
      /** When true, only preview — do not mutate leave balances. */
      previewOnly?: boolean;
      salaryPayableId?: string | null;
      actorUserId?: string | null;
    },
  ): Promise<AttendanceSalaryBreakdown> {
    const config = options?.config || (await this.payrollPolicy.getConfig());
    const { from, to } = this.monthPeriod(year, month);
    const workingDaysList = await this.payrollPolicy.listWorkingDays({
      from,
      to,
      effectiveFrom: options?.effectiveFrom,
      joiningDate: options?.joiningDate,
      config,
    });
    const workingDays = workingDaysList.length;

    const rows = await this.attendanceRepo
      .createQueryBuilder('a')
      .where('a.userId = :userId', { userId })
      .andWhere('a.attendanceDate >= :from', { from })
      .andWhere('a.attendanceDate <= :to', { to })
      .getMany();

    const byDate = new Map(rows.map((r) => [r.attendanceDate, r.status]));
    let presentDays = 0;
    let halfDays = 0;
    let approvedLeaveDays = 0;
    let approvedUnpaidLeaveDays = 0;
    let absentDays = 0;
    let attendedPayable = 0;

    for (const d of workingDaysList) {
      const st = byDate.get(d);
      if (st === 'Present') {
        presentDays += 1;
        attendedPayable += 1;
      } else if (st === 'Half Day') {
        // Includes half-day attendance and half-day paid leave marked on attendance
        halfDays += 1;
        attendedPayable += 0.5;
      } else if (st === 'Leave') {
        approvedLeaveDays += 1;
        attendedPayable += 1;
      } else if (st === 'Unpaid Leave') {
        approvedUnpaidLeaveDays += 1;
        // not payable
      } else {
        // Explicit Absent or no attendance record → LOP / auto paid-leave candidate
        absentDays += 1;
      }
    }

    const leaveBalanceBefore = await this.leaveBalance.getAvailableBalance(
      userId,
      year,
      options?.joiningDate,
    );
    // Approved Leave already consumed balance on approve — only auto-apply to remaining absents
    const paidLeaveUsed = this.moneyNum(
      Math.min(absentDays, leaveBalanceBefore),
    );
    const unpaidFromAbsent = this.moneyNum(absentDays - paidLeaveUsed);
    const unpaidRaw = this.moneyNum(
      unpaidFromAbsent + approvedUnpaidLeaveDays,
    );
    const waive = !!options?.waiveUnpaidDeduction;
    const unpaidDays = waive ? 0 : unpaidRaw;
    const unpaidDaysWaived = waive && unpaidRaw > 0;

    let payableDays = this.moneyNum(
      attendedPayable + paidLeaveUsed + (waive ? unpaidRaw : 0),
    );
    // Cap at working days
    if (payableDays > workingDays) payableDays = workingDays;

    const dailyRate =
      workingDays > 0 ? this.moneyNum(fullMonthlySalary / workingDays) : 0;
    const adjustedSalary =
      workingDays > 0
        ? this.moneyNum(dailyRate * payableDays)
        : this.moneyNum(fullMonthlySalary);

    let leaveBalanceAfter = this.moneyNum(leaveBalanceBefore - paidLeaveUsed);

    if (!options?.previewOnly) {
      if (paidLeaveUsed > 0) {
        const consumed = await this.leaveBalance.consumePaidLeave({
          userId,
          leaveYear: year,
          leaveMonth: month,
          days: paidLeaveUsed,
          salaryPayableId: options?.salaryPayableId,
          notes: `Paid leave applied for ${year}-${String(month).padStart(2, '0')} salary`,
          actorUserId: options?.actorUserId,
          joiningDate: options?.joiningDate,
        });
        leaveBalanceAfter = this.moneyNum(leaveBalanceBefore - consumed);
      }
      if (unpaidRaw > 0 && !waive) {
        await this.leaveBalance.recordUnpaidLop({
          userId,
          leaveYear: year,
          leaveMonth: month,
          days: unpaidRaw,
          salaryPayableId: options?.salaryPayableId,
          notes: `Unpaid LOP deduction for ${year}-${String(month).padStart(2, '0')}`,
          actorUserId: options?.actorUserId,
        });
      }
      if (unpaidDaysWaived) {
        await this.leaveBalance.recordWaive({
          userId,
          leaveYear: year,
          leaveMonth: month,
          days: unpaidRaw,
          salaryPayableId: options?.salaryPayableId,
          notes: `Admin waived unpaid deduction for ${year}-${String(month).padStart(2, '0')}`,
          actorUserId: options?.actorUserId,
        });
      }
    }

    const formulaParts: string[] = [];
    if (workingDays > 0) {
      formulaParts.push(
        `(₹${this.moneyNum(fullMonthlySalary)} / ${workingDays} working days) × ${this.moneyNum(payableDays)} payable days`,
      );
      if (approvedLeaveDays > 0) {
        formulaParts.push(`${approvedLeaveDays} approved paid leave`);
      }
      if (paidLeaveUsed > 0) {
        formulaParts.push(`${paidLeaveUsed} auto paid leave on absent`);
      }
      if (unpaidRaw > 0) {
        formulaParts.push(
          waive
            ? `${unpaidRaw} unpaid waived by admin`
            : `${unpaidRaw} unpaid LOP cut`,
        );
      }
    } else {
      formulaParts.push('Full monthly salary (no working days in period)');
    }

    return {
      year,
      month,
      periodFrom: from,
      periodTo: to,
      workWeekDays: config.workWeekDays,
      workingDays,
      presentDays,
      halfDays,
      approvedLeaveDays: this.moneyNum(approvedLeaveDays),
      approvedUnpaidLeaveDays: this.moneyNum(approvedUnpaidLeaveDays),
      absentDays,
      paidLeaveUsed,
      unpaidDays: unpaidRaw,
      unpaidDaysWaived,
      leaveBalanceBefore: this.moneyNum(leaveBalanceBefore),
      leaveBalanceAfter,
      annualPaidLeaveDays: config.annualPaidLeaveDays,
      payableDays: this.moneyNum(payableDays),
      fullMonthlySalary: this.moneyNum(fullMonthlySalary),
      dailyRate,
      adjustedSalary,
      formula: formulaParts.join(' · '),
    };
  }

  private deriveStatus(
    total: number,
    paid: number,
    current?: SalaryPaymentStatus,
  ): SalaryPaymentStatus {
    if (current === 'ON_HOLD' && paid <= 0) return 'ON_HOLD';
    if (paid <= 0) return 'PENDING';
    if (paid + 0.001 >= total) return 'PAID';
    return 'PARTIALLY_PAID';
  }

  private toView(row: SalaryPayable) {
    const payments = (row.payments || [])
      .slice()
      .sort((a, b) => (a.paymentDate < b.paymentDate ? 1 : -1))
      .map((p) => ({
        id: p.id,
        payeeName: p.payeeName,
        payYear: p.payYear,
        payMonth: p.payMonth,
        totalSalaryAmount: this.moneyNum(p.totalSalaryAmount),
        amount: this.moneyNum(p.amount),
        paymentDate: p.paymentDate,
        paymentMethod: p.paymentMethod,
        transactionReference: p.transactionReference,
        chequeNumber: p.chequeNumber,
        chequeBank: p.chequeBank,
        chequeDate: p.chequeDate,
        remarks: p.remarks,
        expenseId: p.expenseId,
        recordedByUserId: p.recordedByUserId,
        createdAt: p.createdAt,
      }));

    const snapshot = row.salaryStructureSnapshot || {};
    const attendanceBreakdown =
      (snapshot as { attendanceBreakdown?: AttendanceSalaryBreakdown })
        .attendanceBreakdown || null;

    return {
      id: row.id,
      payeeType: row.payeeType,
      payeeUserId: row.payeeUserId,
      payeeProfileId: row.payeeProfileId,
      payeeName: row.payeeName,
      payeeCode: row.payeeCode,
      payYear: row.payYear,
      payMonth: row.payMonth,
      currency: row.currency,
      totalSalary: this.moneyNum(row.totalSalary),
      amountPaid: this.moneyNum(row.amountPaid),
      balanceDue: this.moneyNum(row.balanceDue),
      remainingPayable: this.moneyNum(row.balanceDue),
      status: row.status,
      salaryStructureSnapshot: row.salaryStructureSnapshot,
      attendanceBreakdown,
      notes: row.notes,
      generatedByUserId: row.generatedByUserId,
      payments,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private async writeAudit(input: {
    payableId: string;
    paymentId?: string | null;
    action: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    details?: string | null;
    actorUserId?: string | null;
  }): Promise<void> {
    await this.auditRepo.save(
      this.auditRepo.create({
        id: randomUUID(),
        payableId: input.payableId,
        paymentId: input.paymentId ?? null,
        action: input.action,
        fromStatus: input.fromStatus ?? null,
        toStatus: input.toStatus ?? null,
        details: input.details ?? null,
        actorUserId: input.actorUserId ?? null,
      }),
    );
  }

  private expenseCategory(payeeType: SalaryPayeeType): ExpenseCategory {
    return payeeType === 'FIELD_AGENT'
      ? 'FIELD_AGENT_SALARY'
      : 'INTERNAL_SALARY';
  }

  private async syncExpenseForPayment(
    payable: SalaryPayable,
    payment: SalaryPayment,
    actorUserId?: string,
  ): Promise<string> {
    const existing = await this.expenseRepo.findOne({
      where: { sourceType: 'SALARY_PAYMENT', sourceId: payment.id },
    });
    if (existing) return existing.id;

    const entity = this.expenseRepo.create({
      id: randomUUID(),
      category: this.expenseCategory(payable.payeeType),
      title: `Salary paid — ${payable.payeeName} (${payable.payYear}-${String(payable.payMonth).padStart(2, '0')})`,
      description:
        payment.remarks ||
        `${payment.paymentMethod} payment for salary period ${payable.payYear}-${String(payable.payMonth).padStart(2, '0')}`,
      amount: this.money(this.moneyNum(payment.amount)),
      currency: payable.currency || 'INR',
      expenseDate: payment.paymentDate,
      expenseYear: Number(payment.paymentDate.slice(0, 4)),
      expenseMonth: Number(payment.paymentDate.slice(5, 7)),
      userId: payable.payeeUserId,
      userName: payable.payeeName,
      sourceType: 'SALARY_PAYMENT',
      sourceId: payment.id,
      createdByUserId: actorUserId ?? null,
    });
    const saved = await this.expenseRepo.save(entity);
    return saved.id;
  }

  async generate(
    dto: GenerateSalaryPayablesDto,
    actorUserId?: string,
  ): Promise<APIResponseInterface<Record<string, unknown>>> {
    const year = dto.year;
    const month = dto.month;
    const types: SalaryPayeeType[] =
      dto.payeeType === 'INTERNAL_USER' || dto.payeeType === 'FIELD_AGENT'
        ? [dto.payeeType]
        : ['INTERNAL_USER', 'FIELD_AGENT'];

    const created: ReturnType<SalaryPaymentService['toView']>[] = [];
    const skipped: Array<{ payeeName: string; reason: string }> = [];

    if (types.includes('INTERNAL_USER')) {
      const payrollConfig = await this.payrollPolicy.getConfig();
      const waiveAll = !!dto.waiveLeaveDeductions;
      const waiveIds = new Set(dto.waiveLeaveDeductionUserIds || []);

      const users = await this.userRepo.find({
        where: { role: Role.INTERNAL_USER, isActive: true },
        select: [
          'id',
          'fullName',
          'salaryStructure',
          'joiningDate',
          'isActive',
          'role',
        ],
      });
      for (const u of users) {
        const structure = (u.salaryStructure || null) as SalaryStructureLike | null;
        const fullAmount = this.extractAmount(structure);
        if (fullAmount <= 0) {
          skipped.push({
            payeeName: u.fullName || u.id,
            reason: 'No salary structure / amount',
          });
          continue;
        }
        const existing = await this.payableRepo.findOne({
          where: {
            payeeType: 'INTERNAL_USER',
            payeeUserId: u.id,
            payYear: year,
            payMonth: month,
          },
        });
        if (existing) {
          skipped.push({
            payeeName: u.fullName || u.id,
            reason: 'Salary record already generated for period',
          });
          continue;
        }

        const waiveUnpaid = waiveAll || waiveIds.has(u.id);
        const attendance = await this.computeAttendanceSalary(
          u.id,
          year,
          month,
          fullAmount,
          {
            effectiveFrom: structure?.effectiveFrom || null,
            joiningDate: u.joiningDate,
            waiveUnpaidDeduction: waiveUnpaid,
            config: payrollConfig,
            previewOnly: true,
          },
        );
        if (attendance.workingDays <= 0) {
          skipped.push({
            payeeName: u.fullName || u.id,
            reason:
              'No payable working days in period (check work week / holidays / joining / effectiveFrom)',
          });
          continue;
        }
        if (attendance.adjustedSalary <= 0) {
          skipped.push({
            payeeName: u.fullName || u.id,
            reason: `Attendance-based salary is ₹0 (${attendance.absentDays} absent of ${attendance.workingDays} working days; paid leave ${attendance.paidLeaveUsed}, unpaid ${attendance.unpaidDays})`,
          });
          continue;
        }

        const amount = attendance.adjustedSalary;
        const attendanceNote = `Attendance (${payrollConfig.workWeekDays}-day week): ${attendance.payableDays}/${attendance.workingDays} days (P=${attendance.presentDays}, H=${attendance.halfDays}, A=${attendance.absentDays}, PaidLeave=${attendance.paidLeaveUsed}, Unpaid=${attendance.unpaidDays}${attendance.unpaidDaysWaived ? ' waived' : ''}). Leave bal ${attendance.leaveBalanceBefore}→${attendance.leaveBalanceAfter}. Full ₹${attendance.fullMonthlySalary} → Payable ₹${amount}`;
        const notes = [dto.notes?.trim(), attendanceNote]
          .filter(Boolean)
          .join(' | ');

        const snapshot: Record<string, unknown> = {
          ...(structure || {}),
          attendanceBreakdown: attendance,
        };

        const row = this.payableRepo.create({
          id: randomUUID(),
          payeeType: 'INTERNAL_USER',
          payeeUserId: u.id,
          payeeProfileId: u.id,
          payeeName: u.fullName || 'Internal User',
          payeeCode: null,
          payYear: year,
          payMonth: month,
          currency: structure?.currency || 'INR',
          totalSalary: this.money(amount),
          amountPaid: this.money(0),
          balanceDue: this.money(amount),
          status: 'PENDING',
          salaryStructureSnapshot: snapshot,
          notes,
          generatedByUserId: actorUserId ?? null,
        });
        const saved = await this.payableRepo.save(row);

        // Persist leave ledger against the payable (paid leave consume + unpaid/waive)
        if (attendance.paidLeaveUsed > 0) {
          await this.leaveBalance.consumePaidLeave({
            userId: u.id,
            leaveYear: year,
            leaveMonth: month,
            days: attendance.paidLeaveUsed,
            salaryPayableId: saved.id,
            notes: `Paid leave applied for ${year}-${String(month).padStart(2, '0')} salary`,
            actorUserId,
            joiningDate: u.joiningDate,
          });
        }
        if (attendance.unpaidDays > 0 && !attendance.unpaidDaysWaived) {
          await this.leaveBalance.recordUnpaidLop({
            userId: u.id,
            leaveYear: year,
            leaveMonth: month,
            days: attendance.unpaidDays,
            salaryPayableId: saved.id,
            notes: `Unpaid LOP deduction for ${year}-${String(month).padStart(2, '0')}`,
            actorUserId,
          });
        }
        if (attendance.unpaidDaysWaived && attendance.unpaidDays > 0) {
          await this.leaveBalance.recordWaive({
            userId: u.id,
            leaveYear: year,
            leaveMonth: month,
            days: attendance.unpaidDays,
            salaryPayableId: saved.id,
            notes: `Admin waived unpaid deduction for ${year}-${String(month).padStart(2, '0')}`,
            actorUserId,
          });
        }

        await this.writeAudit({
          payableId: saved.id,
          action: 'GENERATED',
          fromStatus: null,
          toStatus: 'PENDING',
          details: `Generated INTERNAL_USER salary for ${year}-${month} from attendance: ${attendance.formula}`,
          actorUserId,
        });
        created.push(this.toView(saved));
      }
    }

    if (types.includes('FIELD_AGENT')) {
      const agents = await this.faRepo.find({
        where: { status: 'Active' },
      });
      for (const fa of agents) {
        if (!fa.userId) {
          skipped.push({
            payeeName: fa.fullName || fa.fieldAgentId || fa.id,
            reason: 'No linked login user',
          });
          continue;
        }
        const structure = (fa.salaryStructure || null) as SalaryStructureLike | null;
        const amount = this.extractAmount(structure);
        if (amount <= 0) {
          skipped.push({
            payeeName: fa.fullName || fa.fieldAgentId || fa.id,
            reason: 'No salary structure / amount',
          });
          continue;
        }
        const existing = await this.payableRepo.findOne({
          where: {
            payeeType: 'FIELD_AGENT',
            payeeUserId: fa.userId,
            payYear: year,
            payMonth: month,
          },
        });
        if (existing) {
          skipped.push({
            payeeName: fa.fullName || fa.fieldAgentId || fa.id,
            reason: 'Salary record already generated for period',
          });
          continue;
        }
        const row = this.payableRepo.create({
          id: randomUUID(),
          payeeType: 'FIELD_AGENT',
          payeeUserId: fa.userId,
          payeeProfileId: fa.id,
          payeeName: fa.fullName || `${fa.firstName} ${fa.lastName}`.trim(),
          payeeCode: fa.fieldAgentId,
          payYear: year,
          payMonth: month,
          currency: structure?.currency || 'INR',
          totalSalary: this.money(amount),
          amountPaid: this.money(0),
          balanceDue: this.money(amount),
          status: 'PENDING',
          salaryStructureSnapshot: structure
            ? (structure as Record<string, unknown>)
            : null,
          notes: dto.notes?.trim() || null,
          generatedByUserId: actorUserId ?? null,
        });
        const saved = await this.payableRepo.save(row);
        await this.writeAudit({
          payableId: saved.id,
          action: 'GENERATED',
          fromStatus: null,
          toStatus: 'PENDING',
          details: `Generated FIELD_AGENT salary for ${year}-${month}`,
          actorUserId,
        });
        created.push(this.toView(saved));
      }
    }

    return {
      code: HttpStatus.CREATED,
      message: `Generated ${created.length} salary record(s)`,
      data: {
        year,
        month,
        createdCount: created.length,
        skippedCount: skipped.length,
        created,
        skipped,
      },
    };
  }

  async list(
    query: SalaryPayableQueryDto,
  ): Promise<
    APIResponseInterface<{
      items: ReturnType<SalaryPaymentService['toView']>[];
      total: number;
      summary: Record<string, number>;
    }>
  > {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const qb = this.payableRepo
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.payments', 'pay')
      .orderBy('p.payYear', 'DESC')
      .addOrderBy('p.payMonth', 'DESC')
      .addOrderBy('p.payeeName', 'ASC');

    if (query.year) qb.andWhere('p.payYear = :year', { year: query.year });
    if (query.month) qb.andWhere('p.payMonth = :month', { month: query.month });
    if (query.payeeType) {
      qb.andWhere('p.payeeType = :payeeType', { payeeType: query.payeeType });
    }
    if (query.status) {
      qb.andWhere('p.status = :status', { status: query.status });
    }
    if (query.payeeUserId) {
      qb.andWhere('p.payeeUserId = :uid', { uid: query.payeeUserId });
    }
    if (query.search?.trim()) {
      qb.andWhere(
        '(p.payeeName LIKE :q OR p.payeeCode LIKE :q)',
        { q: `%${query.search.trim()}%` },
      );
    }

    const [rows, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const summaryQb = this.payableRepo.createQueryBuilder('p');
    if (query.year) summaryQb.andWhere('p.payYear = :year', { year: query.year });
    if (query.month) {
      summaryQb.andWhere('p.payMonth = :month', { month: query.month });
    }
    if (query.payeeType) {
      summaryQb.andWhere('p.payeeType = :payeeType', {
        payeeType: query.payeeType,
      });
    }
    if (query.status) {
      summaryQb.andWhere('p.status = :status', { status: query.status });
    }
    if (query.payeeUserId) {
      summaryQb.andWhere('p.payeeUserId = :uid', { uid: query.payeeUserId });
    }
    if (query.search?.trim()) {
      summaryQb.andWhere(
        '(p.payeeName LIKE :q OR p.payeeCode LIKE :q)',
        { q: `%${query.search.trim()}%` },
      );
    }
    const allForSummary = await summaryQb.getMany();

    let totalPayable = 0;
    let totalPaid = 0;
    let totalPending = 0;
    let iuPayable = 0;
    let iuPaid = 0;
    let faPayable = 0;
    let faPaid = 0;

    for (const r of allForSummary) {
      const ts = this.moneyNum(r.totalSalary);
      const ap = this.moneyNum(r.amountPaid);
      const bd = this.moneyNum(r.balanceDue);
      totalPayable += ts;
      totalPaid += ap;
      totalPending += bd;
      if (r.payeeType === 'INTERNAL_USER') {
        iuPayable += ts;
        iuPaid += ap;
      } else if (r.payeeType === 'FIELD_AGENT') {
        faPayable += ts;
        faPaid += ap;
      }
    }

    return {
      code: HttpStatus.OK,
      message: 'Salary payables fetched',
      data: {
        items: rows.map((r) => this.toView(r)),
        total,
        summary: {
          totalPayable: this.moneyNum(totalPayable),
          totalPaid: this.moneyNum(totalPaid),
          totalPending: this.moneyNum(totalPending),
          internalUserPayable: this.moneyNum(iuPayable),
          internalUserPaid: this.moneyNum(iuPaid),
          internalUserPending: this.moneyNum(iuPayable - iuPaid),
          fieldAgentPayable: this.moneyNum(faPayable),
          fieldAgentPaid: this.moneyNum(faPaid),
          fieldAgentPending: this.moneyNum(faPayable - faPaid),
          count: total,
        },
      },
    };
  }

  async getOne(
    id: string,
  ): Promise<APIResponseInterface<ReturnType<SalaryPaymentService['toView']>>> {
    const row = await this.payableRepo.findOne({
      where: { id },
      relations: ['payments'],
    });
    if (!row) throw new NotFoundException('Salary payable not found');
    return {
      code: HttpStatus.OK,
      message: 'Salary payable fetched',
      data: this.toView(row),
    };
  }

  async updateStatus(
    id: string,
    dto: UpdateSalaryPayableStatusDto,
    actorUserId?: string,
  ): Promise<APIResponseInterface<ReturnType<SalaryPaymentService['toView']>>> {
    const row = await this.payableRepo.findOne({
      where: { id },
      relations: ['payments'],
    });
    if (!row) throw new NotFoundException('Salary payable not found');

    const from = row.status;
    if (dto.status === 'ON_HOLD') {
      if (row.status === 'PAID') {
        throw new BadRequestException('Cannot hold a fully paid salary');
      }
      row.status = 'ON_HOLD';
    } else if (dto.status === 'PENDING') {
      row.status = this.deriveStatus(
        this.moneyNum(row.totalSalary),
        this.moneyNum(row.amountPaid),
      );
    } else {
      throw new BadRequestException(
        'Only ON_HOLD or PENDING (release hold) can be set manually',
      );
    }

    if (dto.notes?.trim()) {
      row.notes = dto.notes.trim();
    }
    await this.payableRepo.save(row);
    await this.writeAudit({
      payableId: row.id,
      action: 'STATUS_CHANGE',
      fromStatus: from,
      toStatus: row.status,
      details: dto.notes?.trim() || `Status changed from ${from} to ${row.status}`,
      actorUserId,
    });

    const refreshed = await this.payableRepo.findOne({
      where: { id },
      relations: ['payments'],
    });
    return {
      code: HttpStatus.OK,
      message: 'Salary status updated',
      data: this.toView(refreshed!),
    };
  }

  async recordPayment(
    payableId: string,
    dto: RecordSalaryPaymentDto,
    actorUserId?: string,
  ): Promise<APIResponseInterface<ReturnType<SalaryPaymentService['toView']>>> {
    const payable = await this.payableRepo.findOne({
      where: { id: payableId },
      relations: ['payments'],
    });
    if (!payable) throw new NotFoundException('Salary payable not found');
    if (payable.status === 'ON_HOLD') {
      throw new BadRequestException(
        'Salary is On Hold. Release hold before recording payment',
      );
    }
    if (payable.status === 'PAID') {
      throw new BadRequestException('Salary is already fully paid');
    }

    const amount = this.moneyNum(dto.amount);
    const balance = this.moneyNum(payable.balanceDue);
    if (amount > balance + 0.01) {
      throw new BadRequestException(
        `Payment amount exceeds remaining payable (₹${payable.balanceDue})`,
      );
    }

    const method = dto.paymentMethod as SalaryPaymentMethod;
    if (method === 'CHEQUE' && !dto.chequeNumber?.trim()) {
      throw new BadRequestException('Cheque number is required for cheque payments');
    }
    if (
      ['RTGS', 'NEFT', 'UPI', 'BANK_TRANSFER'].includes(method) &&
      !dto.transactionReference?.trim()
    ) {
      throw new BadRequestException(
        'Transaction / reference number is required for this payment method',
      );
    }

    const txnRef = dto.transactionReference?.trim() || null;
    if (txnRef) {
      const dup = await this.paymentRepo.findOne({
        where: { payableId: payable.id, transactionReference: txnRef },
      });
      if (dup) {
        throw new ConflictException(
          'Duplicate payment: transaction/reference already recorded for this salary period',
        );
      }
    } else {
      const sameDay = await this.paymentRepo.findOne({
        where: {
          payableId: payable.id,
          paymentDate: dto.paymentDate.slice(0, 10),
          paymentMethod: method,
          amount: this.money(amount),
        },
      });
      if (sameDay) {
        throw new ConflictException(
          'Duplicate payment: identical cash/cheque payment already recorded for this date',
        );
      }
    }

    const fromStatus = payable.status;
    const payment = this.paymentRepo.create({
      id: randomUUID(),
      payableId: payable.id,
      payeeName: payable.payeeName,
      payYear: payable.payYear,
      payMonth: payable.payMonth,
      totalSalaryAmount: payable.totalSalary,
      amount: this.money(amount),
      paymentDate: dto.paymentDate.slice(0, 10),
      paymentMethod: method,
      transactionReference: txnRef,
      chequeNumber: dto.chequeNumber?.trim() || null,
      chequeBank: dto.chequeBank?.trim() || null,
      chequeDate: dto.chequeDate || null,
      remarks: dto.remarks?.trim() || null,
      recordedByUserId: actorUserId ?? null,
      expenseId: null,
    });
    await this.paymentRepo.save(payment);

    const expenseId = await this.syncExpenseForPayment(
      payable,
      payment,
      actorUserId,
    );
    await this.paymentRepo.update(
      { id: payment.id },
      { expenseId },
    );
    payment.expenseId = expenseId;

    const paid = this.moneyNum(payable.amountPaid) + amount;
    const total = this.moneyNum(payable.totalSalary);
    const nextStatus = this.deriveStatus(total, paid);
    // Use update() — avoid cascade save on payable.payments which nulls payable_id
    await this.payableRepo.update(
      { id: payable.id },
      {
        amountPaid: this.money(paid),
        balanceDue: this.money(Math.max(0, total - paid)),
        status: nextStatus,
      },
    );
    payable.amountPaid = this.money(paid);
    payable.balanceDue = this.money(Math.max(0, total - paid));
    payable.status = nextStatus;

    await this.writeAudit({
      payableId: payable.id,
      paymentId: payment.id,
      action: 'PAYMENT_RECORDED',
      fromStatus,
      toStatus: payable.status,
      details: `Paid ₹${this.money(amount)} via ${method}${txnRef ? ` ref=${txnRef}` : ''}`,
      actorUserId,
    });

    const refreshed = await this.payableRepo.findOne({
      where: { id: payable.id },
      relations: ['payments'],
    });
    return {
      code: HttpStatus.OK,
      message: 'Salary payment recorded',
      data: this.toView(refreshed!),
    };
  }

  async getHistory(
    query: SalaryPayableQueryDto,
  ): Promise<APIResponseInterface<Record<string, unknown>>> {
    const list = await this.list(query);
    const payableIds = (list.data?.items || []).map((i) => i.id);
    let audits: SalaryPaymentAudit[] = [];
    if (payableIds.length) {
      audits = await this.auditRepo
        .createQueryBuilder('a')
        .where('a.payableId IN (:...ids)', { ids: payableIds })
        .orderBy('a.createdAt', 'DESC')
        .take(200)
        .getMany();
    }

    const paymentQb = this.paymentRepo
      .createQueryBuilder('pay')
      .innerJoinAndSelect('pay.payable', 'p')
      .orderBy('pay.paymentDate', 'DESC')
      .addOrderBy('pay.createdAt', 'DESC');

    if (query.year) paymentQb.andWhere('pay.payYear = :year', { year: query.year });
    if (query.month) {
      paymentQb.andWhere('pay.payMonth = :month', { month: query.month });
    }
    if (query.payeeType) {
      paymentQb.andWhere('p.payeeType = :payeeType', {
        payeeType: query.payeeType,
      });
    }
    if (query.payeeUserId) {
      paymentQb.andWhere('p.payeeUserId = :uid', { uid: query.payeeUserId });
    }
    if (query.search?.trim()) {
      paymentQb.andWhere(
        '(pay.payeeName LIKE :q OR pay.transactionReference LIKE :q)',
        { q: `%${query.search.trim()}%` },
      );
    }

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const [payments, paymentTotal] = await paymentQb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return {
      code: HttpStatus.OK,
      message: 'Salary payment history fetched',
      data: {
        summary: list.data?.summary ?? {},
        payables: list.data?.items ?? [],
        payableTotal: list.data?.total ?? 0,
        payments: payments.map((p) => ({
          id: p.id,
          payableId: p.payableId,
          payeeType: p.payable?.payeeType,
          payeeName: p.payeeName,
          payYear: p.payYear,
          payMonth: p.payMonth,
          totalSalaryAmount: this.moneyNum(p.totalSalaryAmount),
          amount: this.moneyNum(p.amount),
          paymentDate: p.paymentDate,
          paymentMethod: p.paymentMethod,
          transactionReference: p.transactionReference,
          remarks: p.remarks,
          expenseId: p.expenseId,
          status: p.payable?.status,
          createdAt: p.createdAt,
        })),
        paymentTotal,
        audits: audits.map((a) => ({
          id: a.id,
          payableId: a.payableId,
          paymentId: a.paymentId,
          action: a.action,
          fromStatus: a.fromStatus,
          toStatus: a.toStatus,
          details: a.details,
          actorUserId: a.actorUserId,
          createdAt: a.createdAt,
        })),
      },
    };
  }

  /** Keys of generated payables for expense de-duplication against synthetic rows */
  async getPayableKeys(
    year?: number,
    month?: number,
  ): Promise<Set<string>> {
    const qb = this.payableRepo.createQueryBuilder('p').select([
      'p.payeeType AS payeeType',
      'p.payeeUserId AS payeeUserId',
      'p.payYear AS payYear',
      'p.payMonth AS payMonth',
    ]);
    if (year) qb.andWhere('p.payYear = :year', { year });
    if (month) qb.andWhere('p.payMonth = :month', { month });
    const rows = await qb.getRawMany();
    return new Set(
      rows.map(
        (r) =>
          `${r.payeeType}:${r.payeeUserId}:${r.payYear}:${r.payMonth}`,
      ),
    );
  }

  async listPayablesForExpense(
    year?: number,
    month?: number,
  ): Promise<SalaryPayable[]> {
    const qb = this.payableRepo.createQueryBuilder('p');
    if (year) qb.andWhere('p.payYear = :year', { year });
    if (month) qb.andWhere('p.payMonth = :month', { month });
    return qb.getMany();
  }

  /**
   * Admin override: remove unpaid LOP salary cut on an existing payable
   * (restore pay for unpaid days). Paid leave already consumed stays used.
   */
  async waiveLeaveDeduction(
    payableId: string,
    actorUserId?: string,
  ): Promise<APIResponseInterface<ReturnType<SalaryPaymentService['toView']>>> {
    const payable = await this.payableRepo.findOne({
      where: { id: payableId },
      relations: ['payments'],
    });
    if (!payable) throw new NotFoundException('Salary payable not found');
    if (payable.payeeType !== 'INTERNAL_USER') {
      throw new BadRequestException(
        'Leave deduction waive applies only to Internal User salaries',
      );
    }

    const snapshot = (payable.salaryStructureSnapshot || {}) as Record<
      string,
      unknown
    >;
    const breakdown = snapshot.attendanceBreakdown as
      | AttendanceSalaryBreakdown
      | undefined;
    if (!breakdown) {
      throw new BadRequestException('No attendance breakdown on this payable');
    }
    if (breakdown.unpaidDaysWaived) {
      throw new BadRequestException('Unpaid leave deduction already waived');
    }
    const unpaid = this.moneyNum(breakdown.unpaidDays);
    if (unpaid <= 0) {
      throw new BadRequestException('No unpaid leave deduction to waive');
    }

    const addBack = this.moneyNum(breakdown.dailyRate * unpaid);
    const newTotal = this.moneyNum(this.moneyNum(payable.totalSalary) + addBack);
    const paid = this.moneyNum(payable.amountPaid);
    const nextStatus = this.deriveStatus(newTotal, paid, payable.status);

    const nextBreakdown: AttendanceSalaryBreakdown = {
      ...breakdown,
      unpaidDaysWaived: true,
      payableDays: this.moneyNum(
        Math.min(
          breakdown.workingDays,
          this.moneyNum(breakdown.payableDays) + unpaid,
        ),
      ),
      adjustedSalary: newTotal,
      formula: `${breakdown.formula} · admin waived ${unpaid} unpaid days (+₹${addBack})`,
    };
    snapshot.attendanceBreakdown = nextBreakdown;

    await this.payableRepo.update(
      { id: payable.id },
      {
        totalSalary: this.money(newTotal),
        balanceDue: this.money(Math.max(0, newTotal - paid)),
        status: nextStatus,
        salaryStructureSnapshot: snapshot as Record<string, unknown>,
        notes: [payable.notes, `Admin waived unpaid LOP ${unpaid} day(s) (+₹${addBack})`]
          .filter(Boolean)
          .join(' | '),
      } as any,
    );

    await this.leaveBalance.recordWaive({
      userId: payable.payeeUserId,
      leaveYear: payable.payYear,
      leaveMonth: payable.payMonth,
      days: unpaid,
      salaryPayableId: payable.id,
      notes: `Admin waived unpaid deduction after generate`,
      actorUserId,
    });

    await this.writeAudit({
      payableId: payable.id,
      action: 'LEAVE_DEDUCTION_WAIVED',
      fromStatus: payable.status,
      toStatus: nextStatus,
      details: `Waived ${unpaid} unpaid day(s); salary +₹${addBack}`,
      actorUserId,
    });

    const refreshed = await this.payableRepo.findOne({
      where: { id: payable.id },
      relations: ['payments'],
    });
    return {
      code: HttpStatus.OK,
      message: 'Unpaid leave deduction waived',
      data: this.toView(refreshed!),
    };
  }

  /**
   * Admin override: re-apply unpaid LOP salary cut after it was waived.
   */
  async applyLeaveDeduction(
    payableId: string,
    actorUserId?: string,
  ): Promise<APIResponseInterface<ReturnType<SalaryPaymentService['toView']>>> {
    const payable = await this.payableRepo.findOne({
      where: { id: payableId },
      relations: ['payments'],
    });
    if (!payable) throw new NotFoundException('Salary payable not found');
    if (payable.payeeType !== 'INTERNAL_USER') {
      throw new BadRequestException(
        'Leave deduction applies only to Internal User salaries',
      );
    }

    const snapshot = (payable.salaryStructureSnapshot || {}) as Record<
      string,
      unknown
    >;
    const breakdown = snapshot.attendanceBreakdown as
      | AttendanceSalaryBreakdown
      | undefined;
    if (!breakdown) {
      throw new BadRequestException('No attendance breakdown on this payable');
    }
    if (!breakdown.unpaidDaysWaived) {
      throw new BadRequestException(
        'Unpaid leave deduction is already applied',
      );
    }
    const unpaid = this.moneyNum(breakdown.unpaidDays);
    if (unpaid <= 0) {
      throw new BadRequestException('No unpaid leave days to deduct');
    }

    const cut = this.moneyNum(breakdown.dailyRate * unpaid);
    const newTotal = this.moneyNum(
      Math.max(0, this.moneyNum(payable.totalSalary) - cut),
    );
    const paid = this.moneyNum(payable.amountPaid);
    if (paid > newTotal + 0.001) {
      throw new BadRequestException(
        `Cannot add deduction: already paid ₹${this.money(paid)} exceeds adjusted salary ₹${this.money(newTotal)}. Reverse payments first.`,
      );
    }
    const nextStatus = this.deriveStatus(newTotal, paid, payable.status);

    const nextBreakdown: AttendanceSalaryBreakdown = {
      ...breakdown,
      unpaidDaysWaived: false,
      payableDays: this.moneyNum(
        Math.max(0, this.moneyNum(breakdown.payableDays) - unpaid),
      ),
      adjustedSalary: newTotal,
      formula: `${breakdown.formula} · admin re-applied ${unpaid} unpaid days (−₹${cut})`,
    };
    snapshot.attendanceBreakdown = nextBreakdown;

    await this.payableRepo.update(
      { id: payable.id },
      {
        totalSalary: this.money(newTotal),
        balanceDue: this.money(Math.max(0, newTotal - paid)),
        status: nextStatus,
        salaryStructureSnapshot: snapshot as Record<string, unknown>,
        notes: [
          payable.notes,
          `Admin re-applied unpaid LOP ${unpaid} day(s) (−₹${cut})`,
        ]
          .filter(Boolean)
          .join(' | '),
      } as any,
    );

    await this.leaveBalance.recordUnpaidLop({
      userId: payable.payeeUserId,
      leaveYear: payable.payYear,
      leaveMonth: payable.payMonth,
      days: unpaid,
      salaryPayableId: payable.id,
      notes: `Admin re-applied unpaid deduction after waive`,
      actorUserId,
    });

    await this.writeAudit({
      payableId: payable.id,
      action: 'LEAVE_DEDUCTION_APPLIED',
      fromStatus: payable.status,
      toStatus: nextStatus,
      details: `Re-applied ${unpaid} unpaid day(s); salary −₹${cut}`,
      actorUserId,
    });

    const refreshed = await this.payableRepo.findOne({
      where: { id: payable.id },
      relations: ['payments'],
    });
    return {
      code: HttpStatus.OK,
      message: 'Unpaid leave deduction applied',
      data: this.toView(refreshed!),
    };
  }
}
