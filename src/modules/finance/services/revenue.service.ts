import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientInvoice } from '../entities/client-invoice.entity';
import { InvoicePayment } from '../entities/invoice-payment.entity';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { FinancePeriodQueryDto } from '../dto/finance.dto';
import { InvoiceService } from './invoice.service';

@Injectable()
export class RevenueService {
  constructor(
    @InjectRepository(ClientInvoice)
    private readonly invoiceRepo: Repository<ClientInvoice>,
    @InjectRepository(InvoicePayment)
    private readonly paymentRepo: Repository<InvoicePayment>,
    private readonly invoiceService: InvoiceService,
  ) {}

  private money(n: number): number {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  async getMonitoring(
    query: FinancePeriodQueryDto,
  ): Promise<APIResponseInterface<Record<string, unknown>>> {
    await this.invoiceService.refreshOverdueStatuses();

    const qb = this.invoiceRepo
      .createQueryBuilder('i')
      .where('i.status != :cancelled', { cancelled: 'CANCELLED' });
    if (query.year) qb.andWhere('i.billing_year = :y', { y: query.year });
    if (query.month) qb.andWhere('i.billing_month = :m', { m: query.month });
    if (query.clientId) qb.andWhere('i.client_id = :cid', { cid: query.clientId });
    if (query.status) qb.andWhere('i.status = :s', { s: query.status });

    const invoices = await qb.orderBy('i.issued_at', 'DESC').getMany();

    let totalBilled = 0;
    let totalReceived = 0;
    let totalPending = 0;
    let totalOverdue = 0;

    const monthMap = new Map<
      string,
      { year: number; month: number; billed: number; received: number; pending: number; overdue: number }
    >();
    const clientMap = new Map<
      string,
      {
        clientId: string;
        clientName: string;
        billed: number;
        received: number;
        pending: number;
        overdue: number;
        invoiceCount: number;
      }
    >();

    const invoiceRows = invoices.map((inv) => {
      const billed = Number(inv.totalAmount) || 0;
      const received = Number(inv.amountPaid) || 0;
      const balance = Number(inv.balanceDue) || 0;
      totalBilled += billed;
      totalReceived += received;

      if (inv.status === 'OVERDUE') totalOverdue += balance;
      else if (balance > 0) totalPending += balance;

      const mk = `${inv.billingYear}-${String(inv.billingMonth).padStart(2, '0')}`;
      const mRow = monthMap.get(mk) || {
        year: inv.billingYear,
        month: inv.billingMonth,
        billed: 0,
        received: 0,
        pending: 0,
        overdue: 0,
      };
      mRow.billed += billed;
      mRow.received += received;
      if (inv.status === 'OVERDUE') mRow.overdue += balance;
      else if (balance > 0) mRow.pending += balance;
      monthMap.set(mk, mRow);

      const cRow = clientMap.get(inv.clientId) || {
        clientId: inv.clientId,
        clientName: inv.clientName || 'Unknown',
        billed: 0,
        received: 0,
        pending: 0,
        overdue: 0,
        invoiceCount: 0,
      };
      cRow.billed += billed;
      cRow.received += received;
      cRow.invoiceCount += 1;
      if (inv.status === 'OVERDUE') cRow.overdue += balance;
      else if (balance > 0) cRow.pending += balance;
      clientMap.set(inv.clientId, cRow);

      return {
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        clientId: inv.clientId,
        clientName: inv.clientName,
        billingYear: inv.billingYear,
        billingMonth: inv.billingMonth,
        issuedAt: inv.issuedAt,
        dueDate: inv.dueDate,
        status: inv.status,
        totalAmount: this.money(billed),
        amountPaid: this.money(received),
        balanceDue: this.money(balance),
      };
    });

    return {
      code: HttpStatus.OK,
      message: 'Revenue monitoring fetched',
      data: {
        summary: {
          totalRevenueGenerated: this.money(totalBilled),
          totalBilled: this.money(totalBilled),
          totalReceived: this.money(totalReceived),
          totalPending: this.money(totalPending),
          totalOverdue: this.money(totalOverdue),
          outstanding: this.money(totalPending + totalOverdue),
          invoiceCount: invoices.length,
        },
        monthWise: Array.from(monthMap.values())
          .map((r) => ({
            ...r,
            billed: this.money(r.billed),
            received: this.money(r.received),
            pending: this.money(r.pending),
            overdue: this.money(r.overdue),
          }))
          .sort((a, b) => a.year - b.year || a.month - b.month),
        clientWise: Array.from(clientMap.values())
          .map((r) => ({
            ...r,
            billed: this.money(r.billed),
            received: this.money(r.received),
            pending: this.money(r.pending),
            overdue: this.money(r.overdue),
          }))
          .sort((a, b) => b.billed - a.billed),
        invoices: invoiceRows,
      },
    };
  }

  async getFinancialSummary(
    query: FinancePeriodQueryDto,
  ): Promise<APIResponseInterface<Record<string, unknown>>> {
    const revenue = await this.getMonitoring(query);
    const summary = revenue.data?.summary as Record<string, number>;
    return {
      code: HttpStatus.OK,
      message: 'Financial summary (revenue portion)',
      data: {
        totalBilledRevenue: summary?.totalBilled ?? 0,
        totalReceivedRevenue: summary?.totalReceived ?? 0,
        totalOutstandingRevenue: summary?.outstanding ?? 0,
        filters: { year: query.year ?? null, month: query.month ?? null },
      },
    };
  }
}
