import {
  BadRequestException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BusinessExpense, ExpenseCategory } from '../entities/business-expense.entity';
import { User } from '../../user/entities/user.entity';
import { FieldAssistant } from '../../field-assistance/entities/field-assistant.entity';
import { FieldAgentWithdrawalRequest } from '../../field-agent-wallet/entities/field-agent-withdrawal-request.entity';
import { Role } from '../../../common/enums/role.enum';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { CreateExpenseDto, FinancePeriodQueryDto } from '../dto/finance.dto';
import { RevenueService } from './revenue.service';
import { SalaryPaymentService } from './salary-payment.service';

type ExpenseRow = {
  id: string;
  category: string;
  title: string;
  description: string | null;
  amount: number;
  amountPaid?: number;
  balanceDue?: number;
  paymentStatus?: string;
  expenseDate: string;
  expenseYear: number;
  expenseMonth: number;
  userId: string | null;
  userName: string | null;
  sourceType: string | null;
  sourceId: string | null;
  synthetic: boolean;
  accruedOnly?: boolean;
};

@Injectable()
export class ExpenseService {
  constructor(
    @InjectRepository(BusinessExpense)
    private readonly expenseRepo: Repository<BusinessExpense>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(FieldAssistant)
    private readonly faRepo: Repository<FieldAssistant>,
    @InjectRepository(FieldAgentWithdrawalRequest)
    private readonly withdrawalRepo: Repository<FieldAgentWithdrawalRequest>,
    private readonly revenueService: RevenueService,
    private readonly salaryPayments: SalaryPaymentService,
  ) {}

  private money(n: number): number {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  private moneyStr(n: number): string {
    return this.money(n).toFixed(2);
  }

  private async collectDynamicExpenses(
    query: FinancePeriodQueryDto,
  ): Promise<ExpenseRow[]> {
    const rows: ExpenseRow[] = [];
    const year = query.year ?? new Date().getFullYear();
    const payableKeys = await this.salaryPayments.getPayableKeys(
      query.year,
      query.month,
    );
    const payables = await this.salaryPayments.listPayablesForExpense(
      query.year,
      query.month,
    );

    // Generated salary payables (accrued) — not automatically treated as paid
    for (const p of payables) {
      const category =
        p.payeeType === 'FIELD_AGENT'
          ? 'FIELD_AGENT_SALARY'
          : 'INTERNAL_SALARY';
      const date = `${p.payYear}-${String(p.payMonth).padStart(2, '0')}-01`;
      rows.push({
        id: `salary-payable-${p.id}`,
        category,
        title: `Salary accrued — ${p.payeeName}`,
        description: `Generated salary payable (${p.status}); paid only when payment is recorded`,
        amount: this.money(Number(p.totalSalary)),
        amountPaid: this.money(Number(p.amountPaid)),
        balanceDue: this.money(Number(p.balanceDue)),
        paymentStatus: p.status,
        expenseDate: date,
        expenseYear: p.payYear,
        expenseMonth: p.payMonth,
        userId: p.payeeUserId,
        userName: p.payeeName,
        sourceType: 'SALARY_PAYABLE',
        sourceId: p.id,
        synthetic: false,
        accruedOnly: true,
      });
    }

    // Projection fallback for IU months without a generated payable
    const users = await this.userRepo.find({
      where: { role: Role.INTERNAL_USER, isActive: true },
      select: ['id', 'fullName', 'salaryStructure', 'isActive', 'role'],
    });
    for (const u of users) {
      const salary = (u.salaryStructure || {}) as {
        netSalary?: number;
        monthlyCtc?: number;
        grossSalary?: number;
      };
      const amount =
        Number(salary.netSalary) ||
        Number(salary.monthlyCtc) ||
        Number(salary.grossSalary) ||
        0;
      if (amount <= 0) continue;

      const months = query.month
        ? [query.month]
        : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
      for (const month of months) {
        const now = new Date();
        if (
          !query.month &&
          year === now.getFullYear() &&
          month > now.getMonth() + 1
        ) {
          continue;
        }
        const key = `INTERNAL_USER:${u.id}:${year}:${month}`;
        if (payableKeys.has(key)) continue;

        const date = `${year}-${String(month).padStart(2, '0')}-01`;
        rows.push({
          id: `salary-${u.id}-${year}-${month}`,
          category: 'INTERNAL_SALARY',
          title: `Salary (projected) — ${u.fullName}`,
          description:
            'Projected from salary structure; generate salary record to track payments',
          amount: this.money(amount),
          amountPaid: 0,
          balanceDue: this.money(amount),
          paymentStatus: 'PENDING',
          expenseDate: date,
          expenseYear: year,
          expenseMonth: month,
          userId: u.id,
          userName: u.fullName,
          sourceType: 'USER_SALARY',
          sourceId: u.id,
          synthetic: true,
          accruedOnly: true,
        });
      }
    }

    // Projection fallback for FA months without a generated payable
    const agents = await this.faRepo.find({ where: { status: 'Active' } });
    for (const fa of agents) {
      if (!fa.userId) continue;
      const salary = (fa.salaryStructure || {}) as {
        netSalary?: number;
        monthlyCtc?: number;
        grossSalary?: number;
      };
      const amount =
        Number(salary.netSalary) ||
        Number(salary.monthlyCtc) ||
        Number(salary.grossSalary) ||
        0;
      if (amount <= 0) continue;

      const months = query.month
        ? [query.month]
        : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
      for (const month of months) {
        const now = new Date();
        if (
          !query.month &&
          year === now.getFullYear() &&
          month > now.getMonth() + 1
        ) {
          continue;
        }
        const key = `FIELD_AGENT:${fa.userId}:${year}:${month}`;
        if (payableKeys.has(key)) continue;

        const date = `${year}-${String(month).padStart(2, '0')}-01`;
        rows.push({
          id: `fa-salary-${fa.userId}-${year}-${month}`,
          category: 'FIELD_AGENT_SALARY',
          title: `Salary (projected) — ${fa.fullName || fa.fieldAgentId}`,
          description:
            'Projected from field agent salary structure; generate salary record to track payments',
          amount: this.money(amount),
          amountPaid: 0,
          balanceDue: this.money(amount),
          paymentStatus: 'PENDING',
          expenseDate: date,
          expenseYear: year,
          expenseMonth: month,
          userId: fa.userId,
          userName: fa.fullName,
          sourceType: 'FA_SALARY',
          sourceId: fa.id,
          synthetic: true,
          accruedOnly: true,
        });
      }
    }

    // Approved field agent withdrawals
    const wQb = this.withdrawalRepo
      .createQueryBuilder('w')
      .where('w.status = :st', { st: 'APPROVED' });
    if (query.year) {
      wQb.andWhere('YEAR(w.reviewed_at) = :y', { y: query.year });
    }
    if (query.month) {
      wQb.andWhere('MONTH(w.reviewed_at) = :m', { m: query.month });
    }
    const withdrawals = await wQb.getMany();
    for (const w of withdrawals) {
      const d = w.reviewedAt || w.createdAt;
      const wYear = d.getFullYear();
      const wMonth = d.getMonth() + 1;
      rows.push({
        id: `withdrawal-${w.id}`,
        category: 'FIELD_AGENT_WITHDRAWAL',
        title: `FA Withdrawal — ${w.fieldAgentName || w.fieldAgentCode || 'Agent'}`,
        description: w.remarks || w.adminRemarks || 'Approved field agent withdrawal',
        amount: this.money(Number(w.amount)),
        expenseDate: d.toISOString().slice(0, 10),
        expenseYear: wYear,
        expenseMonth: wMonth,
        userId: w.fieldAgentUserId,
        userName: w.fieldAgentName,
        sourceType: 'FA_WITHDRAWAL',
        sourceId: w.id,
        synthetic: true,
      });
    }

    // Manual / stored business expenses (includes SALARY_PAYMENT sync rows)
    const eQb = this.expenseRepo.createQueryBuilder('e');
    if (query.year) eQb.andWhere('e.expense_year = :y', { y: query.year });
    if (query.month) eQb.andWhere('e.expense_month = :m', { m: query.month });
    if (query.category) eQb.andWhere('e.category = :c', { c: query.category });
    const stored = await eQb.orderBy('e.expense_date', 'DESC').getMany();
    for (const e of stored) {
      // Avoid double-counting accrued salary when payment sync rows exist
      rows.push({
        id: e.id,
        category: e.category,
        title: e.title,
        description: e.description,
        amount: this.money(Number(e.amount)),
        expenseDate: e.expenseDate,
        expenseYear: e.expenseYear,
        expenseMonth: e.expenseMonth,
        userId: e.userId,
        userName: e.userName,
        sourceType: e.sourceType,
        sourceId: e.sourceId,
        synthetic: false,
        accruedOnly: false,
      });
    }

    let filtered = rows;
    if (query.category) {
      filtered = filtered.filter((r) => r.category === query.category);
    }
    return filtered;
  }

  async getMonitoring(
    query: FinancePeriodQueryDto & { userId?: string },
  ): Promise<APIResponseInterface<Record<string, unknown>>> {
    let rows = await this.collectDynamicExpenses(query);
    if ((query as any).userId) {
      const uid = (query as any).userId as string;
      rows = rows.filter((r) => r.userId === uid);
    }

    let totalCashExpenses = 0;
    let salaryAccrued = 0;
    let salaryPaid = 0;
    let iuSalaryAccrued = 0;
    let iuSalaryPaid = 0;
    let faSalaryAccrued = 0;
    let faSalaryPaid = 0;
    let faWithdrawalTotal = 0;
    let otherTotal = 0;

    const monthMap = new Map<
      string,
      {
        year: number;
        month: number;
        total: number;
        salaryAccrued: number;
        salaryPaid: number;
        fieldAgent: number;
        other: number;
      }
    >();
    const categoryMap = new Map<string, number>();
    const userMap = new Map<
      string,
      { userId: string; userName: string; total: number }
    >();

    for (const r of rows) {
      const isIuSalary = r.category === 'INTERNAL_SALARY';
      const isFaSalary = r.category === 'FIELD_AGENT_SALARY';
      const isFaWithdrawal =
        r.category === 'FIELD_AGENT_WITHDRAWAL' ||
        r.category === 'FIELD_AGENT_WALLET';
      const isSalaryPaymentSync = r.sourceType === 'SALARY_PAYMENT';
      const isSalaryAccrued =
        (isIuSalary || isFaSalary) &&
        (r.accruedOnly || r.sourceType === 'SALARY_PAYABLE' || r.sourceType === 'USER_SALARY' || r.sourceType === 'FA_SALARY');

      if (isSalaryAccrued) {
        salaryAccrued += r.amount;
        const paidPart = this.money(r.amountPaid ?? 0);
        salaryPaid += paidPart;
        if (isIuSalary) {
          iuSalaryAccrued += r.amount;
          iuSalaryPaid += paidPart;
        } else {
          faSalaryAccrued += r.amount;
          faSalaryPaid += paidPart;
        }
        // Cash out for salaries comes from amountPaid on payable (not accrued amount)
        totalCashExpenses += paidPart;
      } else if (isSalaryPaymentSync) {
        // Payment sync rows are already reflected in payable.amountPaid;
        // keep them in items for audit but do not double-count cash.
      } else if (isFaWithdrawal) {
        faWithdrawalTotal += r.amount;
        totalCashExpenses += r.amount;
      } else {
        otherTotal += r.amount;
        totalCashExpenses += r.amount;
      }

      const cashForMonth = isSalaryAccrued
        ? this.money(r.amountPaid ?? 0)
        : isSalaryPaymentSync
          ? 0
          : r.amount;

      const mk = `${r.expenseYear}-${String(r.expenseMonth).padStart(2, '0')}`;
      const m =
        monthMap.get(mk) || {
          year: r.expenseYear,
          month: r.expenseMonth,
          total: 0,
          salaryAccrued: 0,
          salaryPaid: 0,
          fieldAgent: 0,
          other: 0,
        };
      m.total += cashForMonth;
      if (isSalaryAccrued) {
        m.salaryAccrued += r.amount;
        m.salaryPaid += this.money(r.amountPaid ?? 0);
      } else if (isFaWithdrawal) {
        m.fieldAgent += r.amount;
      } else if (!isSalaryPaymentSync) {
        m.other += r.amount;
      }
      monthMap.set(mk, m);

      const catAmount = isSalaryAccrued
        ? this.money(r.amountPaid ?? 0) || r.amount
        : isSalaryPaymentSync
          ? r.amount
          : r.amount;
      categoryMap.set(
        r.category,
        (categoryMap.get(r.category) || 0) +
          (isSalaryPaymentSync ? r.amount : isSalaryAccrued ? r.amount : catAmount),
      );

      if (r.userId && !isSalaryPaymentSync) {
        const add = isSalaryAccrued ? this.money(r.amountPaid ?? 0) : r.amount;
        if (add > 0 || isSalaryAccrued) {
          const u =
            userMap.get(r.userId) || {
              userId: r.userId,
              userName: r.userName || 'Unknown',
              total: 0,
            };
          u.total += isSalaryAccrued ? r.amount : add;
          userMap.set(r.userId, u);
        }
      }
    }

    return {
      code: HttpStatus.OK,
      message: 'Expense monitoring fetched',
      data: {
        summary: {
          totalExpenses: this.money(totalCashExpenses),
          totalInternalUserSalary: this.money(iuSalaryAccrued),
          totalInternalUserSalaryPaid: this.money(iuSalaryPaid),
          totalInternalUserSalaryPending: this.money(
            iuSalaryAccrued - iuSalaryPaid,
          ),
          totalFieldAgentSalary: this.money(faSalaryAccrued),
          totalFieldAgentSalaryPaid: this.money(faSalaryPaid),
          totalFieldAgentSalaryPending: this.money(
            faSalaryAccrued - faSalaryPaid,
          ),
          totalFieldAgentExpenses: this.money(
            faSalaryAccrued + faWithdrawalTotal,
          ),
          totalFieldAgentWithdrawals: this.money(faWithdrawalTotal),
          totalSalaryPayable: this.money(salaryAccrued),
          totalSalaryPaid: this.money(salaryPaid),
          totalSalaryPending: this.money(salaryAccrued - salaryPaid),
          otherExpenses: this.money(otherTotal),
          itemCount: rows.length,
        },
        monthWise: Array.from(monthMap.values())
          .map((r) => ({
            ...r,
            total: this.money(r.total),
            salary: this.money(r.salaryAccrued),
            salaryAccrued: this.money(r.salaryAccrued),
            salaryPaid: this.money(r.salaryPaid),
            fieldAgent: this.money(r.fieldAgent),
            other: this.money(r.other),
          }))
          .sort((a, b) => a.year - b.year || a.month - b.month),
        categoryWise: Array.from(categoryMap.entries())
          .map(([category, amount]) => ({
            category,
            amount: this.money(amount),
          }))
          .sort((a, b) => b.amount - a.amount),
        userWise: Array.from(userMap.values())
          .map((u) => ({ ...u, total: this.money(u.total) }))
          .sort((a, b) => b.total - a.total),
        items: rows
          .sort((a, b) => (a.expenseDate < b.expenseDate ? 1 : -1))
          .map((r) => ({
            ...r,
            amount: this.money(r.amount),
            amountPaid:
              r.amountPaid !== undefined ? this.money(r.amountPaid) : undefined,
            balanceDue:
              r.balanceDue !== undefined ? this.money(r.balanceDue) : undefined,
          })),
      },
    };
  }

  async createManual(
    dto: CreateExpenseDto,
    actorUserId?: string,
  ): Promise<APIResponseInterface<ExpenseRow>> {
    // Prevent duplicate manual salary rows that mirror a generated payable
    if (
      (dto.category === 'INTERNAL_SALARY' ||
        dto.category === 'FIELD_AGENT_SALARY') &&
      dto.userId
    ) {
      const d = new Date(dto.expenseDate);
      const year = d.getUTCFullYear();
      const month = d.getUTCMonth() + 1;
      const keys = await this.salaryPayments.getPayableKeys(year, month);
      const payeeType =
        dto.category === 'FIELD_AGENT_SALARY'
          ? 'FIELD_AGENT'
          : 'INTERNAL_USER';
      if (keys.has(`${payeeType}:${dto.userId}:${year}:${month}`)) {
        throw new BadRequestException(
          'A salary payable already exists for this user/period. Record payment via Salary Payment Tracking instead of adding a duplicate expense.',
        );
      }
    }

    const d = new Date(dto.expenseDate);
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const entity = this.expenseRepo.create({
      category: dto.category as ExpenseCategory,
      title: dto.title.trim(),
      description: dto.description?.trim() || null,
      amount: this.moneyStr(dto.amount),
      currency: 'INR',
      expenseDate: dto.expenseDate.slice(0, 10),
      expenseYear: year,
      expenseMonth: month,
      userId: dto.userId ?? null,
      userName: dto.userName?.trim() || null,
      sourceType: 'MANUAL',
      sourceId: null,
      createdByUserId: actorUserId ?? null,
    });
    const saved = await this.expenseRepo.save(entity);
    return {
      code: HttpStatus.CREATED,
      message: 'Expense recorded',
      data: {
        id: saved.id,
        category: saved.category,
        title: saved.title,
        description: saved.description,
        amount: this.money(Number(saved.amount)),
        expenseDate: saved.expenseDate,
        expenseYear: saved.expenseYear,
        expenseMonth: saved.expenseMonth,
        userId: saved.userId,
        userName: saved.userName,
        sourceType: saved.sourceType,
        sourceId: saved.sourceId,
        synthetic: false,
      },
    };
  }

  async deleteManual(id: string): Promise<APIResponseInterface<{ id: string }>> {
    const row = await this.expenseRepo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Expense not found');
    if (row.sourceType === 'SALARY_PAYMENT') {
      throw new BadRequestException(
        'Salary payment expenses are managed via Salary Payment Tracking',
      );
    }
    await this.expenseRepo.remove(row);
    return {
      code: HttpStatus.OK,
      message: 'Expense deleted',
      data: { id },
    };
  }

  async getOverallFinancialSummary(
    query: FinancePeriodQueryDto,
  ): Promise<APIResponseInterface<Record<string, unknown>>> {
    const [rev, exp] = await Promise.all([
      this.revenueService.getMonitoring(query),
      this.getMonitoring(query),
    ]);
    const r = (rev.data?.summary || {}) as Record<string, number>;
    const e = (exp.data?.summary || {}) as Record<string, number>;
    const received = Number(r.totalReceived) || 0;
    const expenses = Number(e.totalExpenses) || 0;
    return {
      code: HttpStatus.OK,
      message: 'Overall financial summary',
      data: {
        totalBilledRevenue: r.totalBilled ?? 0,
        totalReceivedRevenue: received,
        totalOutstandingRevenue: r.outstanding ?? 0,
        totalExpenses: expenses,
        totalSalaryPayable: e.totalSalaryPayable ?? 0,
        totalSalaryPaid: e.totalSalaryPaid ?? 0,
        totalSalaryPending: e.totalSalaryPending ?? 0,
        netReceivedAfterExpenses: this.money(received - expenses),
        filters: { year: query.year ?? null, month: query.month ?? null },
      },
    };
  }
}
