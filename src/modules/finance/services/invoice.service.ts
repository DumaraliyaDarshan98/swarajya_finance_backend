import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, IsNull, Repository } from 'typeorm';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'fs';
import { join } from 'path';
import { ClientInvoice, InvoicePaymentStatus } from '../entities/client-invoice.entity';
import { InvoiceLineItem } from '../entities/invoice-line-item.entity';
import { InvoicePayment } from '../entities/invoice-payment.entity';
import { PhysicalVerificationMis } from '../../physical-verification/entities/physical-verification-mis.entity';
import { PhysicalVerification } from '../../physical-verification/entities/physical-verification.entity';
import { Client } from '../../client/entities/client.entity';
import { ClientBillingConfig } from '../../billing/entities/client-billing-config.entity';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { MailService } from '../../mail/services/mail.service';
import {
  GenerateInvoiceDto,
  RecordInvoicePaymentDto,
  FinancePeriodQueryDto,
} from '../dto/finance.dto';
import { istDateString } from '../../../common/utils/ist-time.util';

const INVOICE_UPLOAD_DIR = join(process.cwd(), 'uploads', 'invoices');

@Injectable()
export class InvoiceService {
  private readonly logger = new Logger(InvoiceService.name);

  constructor(
    @InjectRepository(ClientInvoice)
    private readonly invoiceRepo: Repository<ClientInvoice>,
    @InjectRepository(InvoiceLineItem)
    private readonly lineRepo: Repository<InvoiceLineItem>,
    @InjectRepository(InvoicePayment)
    private readonly paymentRepo: Repository<InvoicePayment>,
    @InjectRepository(PhysicalVerificationMis)
    private readonly misRepo: Repository<PhysicalVerificationMis>,
    @InjectRepository(PhysicalVerification)
    private readonly physicalRepo: Repository<PhysicalVerification>,
    @InjectRepository(Client)
    private readonly clientRepo: Repository<Client>,
    @InjectRepository(ClientBillingConfig)
    private readonly billingCfgRepo: Repository<ClientBillingConfig>,
    private readonly mailService: MailService,
  ) {}

  private money(n: number): string {
    return (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
  }

  private periodBounds(year: number, month: number): {
    from: string;
    to: string;
    label: string;
    dueDate: string;
  } {
    const from = `${year}-${String(month).padStart(2, '0')}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const to = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    const label = new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en-IN', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
    return { from, to, label, dueDate: to };
  }

  private async nextInvoiceNumber(year: number, month: number): Promise<string> {
    const prefix = `INV-${year}${String(month).padStart(2, '0')}-`;
    const last = await this.invoiceRepo
      .createQueryBuilder('i')
      .where('i.invoice_number LIKE :p', { p: `${prefix}%` })
      .orderBy('i.invoice_number', 'DESC')
      .getOne();
    let seq = 1;
    if (last?.invoiceNumber) {
      const part = last.invoiceNumber.split('-').pop();
      const n = Number(part);
      if (Number.isFinite(n)) seq = n + 1;
    }
    return `${prefix}${String(seq).padStart(4, '0')}`;
  }

  private ensureDir(): void {
    if (!existsSync(INVOICE_UPLOAD_DIR)) {
      mkdirSync(INVOICE_UPLOAD_DIR, { recursive: true });
    }
  }

  private async buildPdfBuffer(invoice: ClientInvoice): Promise<Buffer> {
    const lines = (invoice.lineItems || [])
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map(
        (l, i) =>
          `<tr>
            <td>${i + 1}</td>
            <td>${l.description}</td>
            <td style="text-align:right">${l.quantity}</td>
            <td style="text-align:right">₹${l.unitRate}</td>
            <td style="text-align:right">₹${l.amount}</td>
          </tr>`,
      )
      .join('');

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/>
      <style>
        body{font-family:Arial,sans-serif;font-size:12px;color:#111;padding:24px}
        h1{font-size:20px;margin:0 0 8px}
        table{width:100%;border-collapse:collapse;margin-top:16px}
        th,td{border:1px solid #ddd;padding:8px;vertical-align:top}
        th{background:#f5f5f5;text-align:left}
        .muted{color:#666}
        .totals{margin-top:16px;width:280px;margin-left:auto}
        .totals td{border:none;padding:4px 0}
        .totals .strong{font-weight:700;font-size:14px}
      </style></head><body>
      <h1>Tax Invoice</h1>
      <div><strong>${invoice.invoiceNumber}</strong></div>
      <div class="muted">Issued: ${invoice.issuedAt.toISOString().slice(0, 10)} · Period: ${invoice.periodFrom} to ${invoice.periodTo}</div>
      <div style="margin-top:12px"><strong>Bill To</strong><br/>${invoice.clientName || ''}<br/>${invoice.clientEmail || ''}</div>
      <table>
        <thead><tr><th>#</th><th>Description</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
        <tbody>${lines || '<tr><td colspan="5">No line items</td></tr>'}</tbody>
      </table>
      <table class="totals">
        <tr><td>Subtotal</td><td style="text-align:right">₹${invoice.subtotal}</td></tr>
        <tr><td>Tax</td><td style="text-align:right">₹${invoice.taxTotal}</td></tr>
        <tr class="strong"><td>Total</td><td style="text-align:right">₹${invoice.totalAmount}</td></tr>
        <tr><td>Paid</td><td style="text-align:right">₹${invoice.amountPaid}</td></tr>
        <tr class="strong"><td>Balance Due</td><td style="text-align:right">₹${invoice.balanceDue}</td></tr>
      </table>
      <p class="muted" style="margin-top:24px">Status: ${invoice.status}</p>
      </body></html>`;

    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const puppeteer = require('puppeteer');
      const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
      try {
        const page = await browser.newPage();
        await page.setContent(html, { waitUntil: 'networkidle0' });
        const pdf = await page.pdf({
          format: 'A4',
          printBackground: true,
          margin: { top: '16mm', bottom: '16mm', left: '12mm', right: '12mm' },
        });
        return Buffer.from(pdf);
      } finally {
        await browser.close();
      }
    } catch (err) {
      this.logger.warn(`Puppeteer PDF failed, writing HTML fallback: ${String(err)}`);
      return Buffer.from(html, 'utf8');
    }
  }

  private toView(inv: ClientInvoice) {
    return {
      id: inv.id,
      clientId: inv.clientId,
      clientName: inv.clientName,
      clientEmail: inv.clientEmail,
      invoiceNumber: inv.invoiceNumber,
      billingYear: inv.billingYear,
      billingMonth: inv.billingMonth,
      periodFrom: inv.periodFrom,
      periodTo: inv.periodTo,
      issuedAt: inv.issuedAt,
      dueDate: inv.dueDate,
      status: inv.status,
      currency: inv.currency,
      subtotal: Number(inv.subtotal),
      taxTotal: Number(inv.taxTotal),
      totalAmount: Number(inv.totalAmount),
      amountPaid: Number(inv.amountPaid),
      balanceDue: Number(inv.balanceDue),
      pdfUrl: inv.pdfUrl,
      emailSentAt: inv.emailSentAt,
      notes: inv.notes,
      lineItems: (inv.lineItems || []).map((l) => ({
        id: l.id,
        misId: l.misId,
        physicalVerificationId: l.physicalVerificationId,
        category: l.category,
        description: l.description,
        quantity: Number(l.quantity),
        unitRate: Number(l.unitRate),
        amount: Number(l.amount),
        metaJson: l.metaJson,
      })),
      payments: (inv.payments || []).map((p) => ({
        id: p.id,
        amount: Number(p.amount),
        paymentDate: p.paymentDate,
        paymentMethod: p.paymentMethod,
        transactionReference: p.transactionReference,
        chequeNumber: p.chequeNumber,
        chequeBank: p.chequeBank,
        chequeDate: p.chequeDate,
        remarks: p.remarks,
        createdAt: p.createdAt,
      })),
      createdAt: inv.createdAt,
    };
  }

  /** Customer / reference of an MIS: from its physical case, or the manually entered details. */
  private async misCaseInfo(
    mis: PhysicalVerificationMis,
  ): Promise<{ customerName: string | null; requestNumber: string | null }> {
    if (!mis.physicalVerificationId) {
      return {
        customerName: mis.manualCase?.customerName || null,
        requestNumber: mis.manualCase?.requestNumber || null,
      };
    }
    const phys = await this.physicalRepo.findOne({ where: { id: mis.physicalVerificationId } });
    return {
      customerName: phys?.customerName || null,
      requestNumber: phys?.agreementNumber || null,
    };
  }

  async previewUnbilledMis(
    clientId: string,
    year: number,
    month: number,
  ): Promise<APIResponseInterface<Record<string, unknown>>> {
    const { from, to, label } = this.periodBounds(year, month);
    const fromDt = new Date(`${from}T00:00:00.000Z`);
    const toDt = new Date(`${to}T23:59:59.999Z`);
    const misRows = await this.misRepo.find({
      where: {
        clientId,
        status: 'ACCEPTED',
        invoiceId: IsNull(),
        decidedAt: Between(fromDt, toDt),
      },
      order: { decidedAt: 'ASC' },
    });
    let total = 0;
    const items: Array<Record<string, unknown>> = [];
    for (const mis of misRows) {
      const amount = (mis.billingPreview || []).reduce(
        (s, l) => s + (Number(l.amount) || 0),
        0,
      );
      total += amount;
      const info = await this.misCaseInfo(mis);
      items.push({
        misId: mis.id,
        physicalVerificationId: mis.physicalVerificationId,
        customerName: info.customerName,
        requestNumber: info.requestNumber,
        decidedAt: mis.decidedAt,
        amount,
        billingPreview: mis.billingPreview,
      });
    }
    return {
      code: HttpStatus.OK,
      message: 'Unbilled approved MIS preview',
      data: {
        clientId,
        year,
        month,
        periodLabel: label,
        periodFrom: from,
        periodTo: to,
        count: items.length,
        totalAmount: Number(this.money(total)),
        items,
      },
    };
  }

  async generate(
    dto: GenerateInvoiceDto,
    actorUserId?: string,
  ): Promise<APIResponseInterface<ReturnType<InvoiceService['toView']>>> {
    const client = await this.clientRepo.findOne({ where: { id: dto.clientId } });
    if (!client) throw new NotFoundException('Client not found');

    const existingPeriod = await this.invoiceRepo.find({
      where: {
        clientId: dto.clientId,
        billingYear: dto.year,
        billingMonth: dto.month,
      },
    });
    const activeExisting = existingPeriod.find((e) => e.status !== 'CANCELLED');
    if (activeExisting) {
      throw new ConflictException(
        `Invoice already exists for this client and month (${activeExisting.invoiceNumber})`,
      );
    }

    const { from, to, label } = this.periodBounds(dto.year, dto.month);
    const fromDt = new Date(`${from}T00:00:00.000Z`);
    const toDt = new Date(`${to}T23:59:59.999Z`);

    const misRows = await this.misRepo.find({
      where: {
        clientId: dto.clientId,
        status: 'ACCEPTED',
        invoiceId: IsNull(),
        decidedAt: Between(fromDt, toDt),
      },
      order: { decidedAt: 'ASC' },
    });

    if (!misRows.length) {
      throw new BadRequestException(
        'No approved (accepted) unbilled MIS records found for the selected month',
      );
    }

    const lineEntities: InvoiceLineItem[] = [];
    let subtotal = 0;
    let sort = 1;
    for (const mis of misRows) {
      const info = await this.misCaseInfo(mis);
      const preview = mis.billingPreview || [];
      const amount = preview.reduce((s, l) => s + (Number(l.amount) || 0), 0);
      const unitRate = preview.length === 1 ? Number(preview[0].unitRate) || amount : amount;
      const descParts = [
        `MIS ${info.requestNumber || (mis.physicalVerificationId ?? mis.id).slice(0, 8)}`,
        info.customerName,
        preview
          .map((p) => p.verificationSubCategoryName || p.verificationTypeName)
          .filter(Boolean)
          .join(', '),
      ].filter(Boolean);
      subtotal += amount;
      lineEntities.push(
        this.lineRepo.create({
          misId: mis.id,
          physicalVerificationId: mis.physicalVerificationId,
          category: 'MIS',
          description: descParts.join(' — '),
          quantity: '1.00',
          unitRate: this.money(unitRate),
          amount: this.money(amount),
          sortOrder: sort++,
          metaJson: { billingPreview: preview },
        }),
      );
    }

    // Optional tax from client billing config (ratePercent on subtotal)
    let taxTotal = 0;
    const cfg = await this.billingCfgRepo.findOne({
      where: { clientId: dto.clientId },
    });
    const taxes = cfg?.taxes || [];
    if (taxes.length) {
      for (const t of taxes) {
        const rate = Number(t.ratePercent) || 0;
        if (rate <= 0) continue;
        const taxAmt = (subtotal * rate) / 100;
        taxTotal += taxAmt;
        lineEntities.push(
          this.lineRepo.create({
            misId: null,
            physicalVerificationId: null,
            category: 'TAX',
            description: `Tax (${rate}%)`,
            quantity: '1.00',
            unitRate: this.money(taxAmt),
            amount: this.money(taxAmt),
            sortOrder: sort++,
            metaJson: { taxId: t.taxId, ratePercent: rate },
          }),
        );
      }
    }

    const total = subtotal + taxTotal;
    const invoiceNumber = await this.nextInvoiceNumber(dto.year, dto.month);
    const dueIn = dto.dueInDays ?? 15;
    const dueDate = istDateString(
      new Date(Date.now() + dueIn * 24 * 60 * 60 * 1000),
    );

    const invoice = this.invoiceRepo.create({
      clientId: client.id,
      clientName: client.companyName,
      clientEmail: client.email,
      invoiceNumber,
      billingYear: dto.year,
      billingMonth: dto.month,
      periodFrom: from,
      periodTo: to,
      issuedAt: new Date(),
      dueDate,
      status: 'PENDING',
      currency: 'INR',
      subtotal: this.money(subtotal),
      taxTotal: this.money(taxTotal),
      totalAmount: this.money(total),
      amountPaid: this.money(0),
      balanceDue: this.money(total),
      createdByUserId: actorUserId ?? null,
      notes: dto.notes ?? `Monthly invoice for ${label}`,
    });

    const savedId = await this.invoiceRepo.manager.transaction(async (manager) => {
      // Re-check duplicate inside transaction
      const clash = await manager.findOne(ClientInvoice, {
        where: {
          clientId: dto.clientId,
          billingYear: dto.year,
          billingMonth: dto.month,
        },
      });
      if (clash && clash.status !== 'CANCELLED') {
        throw new ConflictException(
          `Invoice already exists for this client and month (${clash.invoiceNumber})`,
        );
      }

      const lockedMis = await manager.find(PhysicalVerificationMis, {
        where: {
          clientId: dto.clientId,
          status: 'ACCEPTED',
          invoiceId: IsNull(),
          decidedAt: Between(fromDt, toDt),
        },
        order: { decidedAt: 'ASC' },
      });
      const lockedIds = new Set(lockedMis.map((m) => m.id));
      for (const m of misRows) {
        if (!lockedIds.has(m.id)) {
          throw new ConflictException(
            'One or more MIS records were billed concurrently; please retry',
          );
        }
      }

      const savedInv = await manager.save(ClientInvoice, invoice);
      for (const line of lineEntities) {
        line.invoiceId = savedInv.id;
      }
      await manager.save(InvoiceLineItem, lineEntities);

      const now = new Date();
      for (const mis of misRows) {
        mis.invoiceId = savedInv.id;
        mis.billedAt = now;
        await manager.save(PhysicalVerificationMis, mis);
      }
      return savedInv.id;
    });

    const full = await this.invoiceRepo.findOne({
      where: { id: savedId },
      relations: ['lineItems', 'payments'],
    });
    if (!full) throw new NotFoundException('Invoice not found after create');

    // PDF + email
    try {
      const pdf = await this.buildPdfBuffer(full);
      this.ensureDir();
      const fileName = `${full.invoiceNumber}.pdf`;
      const abs = join(INVOICE_UPLOAD_DIR, fileName);
      writeFileSync(abs, pdf);
      full.pdfPath = abs;
      full.pdfUrl = `/api/finance/invoices/${full.id}/pdf`;
      if (full.clientEmail) {
        try {
          await this.mailService.sendInvoiceEmail(
            full.clientEmail,
            full.clientName || 'Client',
            full.invoiceNumber,
            label,
            `₹${full.totalAmount}`,
            pdf,
          );
          full.emailSentAt = new Date();
        } catch (mailErr) {
          this.logger.warn(`Invoice email failed: ${String(mailErr)}`);
        }
      }
      await this.invoiceRepo.save(full);
    } catch (pdfErr) {
      this.logger.warn(`Invoice PDF failed: ${String(pdfErr)}`);
    }

    const refreshed = await this.invoiceRepo.findOne({
      where: { id: savedId },
      relations: ['lineItems', 'payments'],
    });

    return {
      code: HttpStatus.CREATED,
      message: 'Invoice generated successfully',
      data: this.toView(refreshed!),
    };
  }

  async list(
    query: FinancePeriodQueryDto,
    scopeClientId?: string,
  ): Promise<APIResponseInterface<{ items: ReturnType<InvoiceService['toView']>[]; total: number }>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const qb = this.invoiceRepo
      .createQueryBuilder('i')
      .leftJoinAndSelect('i.lineItems', 'lines')
      .leftJoinAndSelect('i.payments', 'payments')
      .orderBy('i.issuedAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);
    if (scopeClientId) qb.andWhere('i.client_id = :cid', { cid: scopeClientId });
    else if (query.clientId) qb.andWhere('i.client_id = :cid', { cid: query.clientId });
    if (query.year) qb.andWhere('i.billing_year = :y', { y: query.year });
    if (query.month) qb.andWhere('i.billing_month = :m', { m: query.month });
    if (query.status) qb.andWhere('i.status = :s', { s: query.status });
    const [rows, total] = await qb.getManyAndCount();
    return {
      code: HttpStatus.OK,
      message: 'Invoices fetched',
      data: { items: rows.map((r) => this.toView(r)), total },
    };
  }

  async getOne(
    id: string,
    scopeClientId?: string,
  ): Promise<APIResponseInterface<ReturnType<InvoiceService['toView']>>> {
    const inv = await this.invoiceRepo.findOne({
      where: { id },
      relations: ['lineItems', 'payments'],
    });
    if (!inv) throw new NotFoundException('Invoice not found');
    if (scopeClientId && inv.clientId !== scopeClientId) {
      throw new NotFoundException('Invoice not found');
    }
    return {
      code: HttpStatus.OK,
      message: 'Invoice fetched',
      data: this.toView(inv),
    };
  }

  async getPdfBuffer(id: string, scopeClientId?: string): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const inv = await this.invoiceRepo.findOne({
      where: { id },
      relations: ['lineItems', 'payments'],
    });
    if (!inv) throw new NotFoundException('Invoice not found');
    if (scopeClientId && inv.clientId !== scopeClientId) {
      throw new NotFoundException('Invoice not found');
    }
    if (inv.pdfPath && existsSync(inv.pdfPath)) {
      const buf = readFileSync(inv.pdfPath);
      const isPdf = inv.pdfPath.endsWith('.pdf');
      return {
        buffer: buf,
        filename: `${inv.invoiceNumber}${isPdf ? '.pdf' : '.html'}`,
        contentType: isPdf ? 'application/pdf' : 'text/html',
      };
    }
    const pdf = await this.buildPdfBuffer(inv);
    return {
      buffer: pdf,
      filename: `${inv.invoiceNumber}.pdf`,
      contentType: 'application/pdf',
    };
  }

  private deriveStatus(total: number, paid: number, dueDate: string | null): InvoicePaymentStatus {
    if (paid <= 0) {
      if (dueDate && dueDate < istDateString()) return 'OVERDUE';
      return 'PENDING';
    }
    if (paid + 0.001 >= total) return 'PAID';
    return 'PARTIALLY_PAID';
  }

  async recordPayment(
    invoiceId: string,
    dto: RecordInvoicePaymentDto,
    actorUserId?: string,
  ): Promise<APIResponseInterface<ReturnType<InvoiceService['toView']>>> {
    const inv = await this.invoiceRepo.findOne({
      where: { id: invoiceId },
      relations: ['lineItems', 'payments'],
    });
    if (!inv) throw new NotFoundException('Invoice not found');
    if (inv.status === 'CANCELLED') {
      throw new BadRequestException('Cannot pay a cancelled invoice');
    }

    const amount = Number(dto.amount);
    const balance = Number(inv.balanceDue);
    if (amount > balance + 0.01) {
      throw new BadRequestException(
        `Payment amount exceeds balance due (₹${inv.balanceDue})`,
      );
    }

    if (dto.paymentMethod === 'CHEQUE' && !dto.chequeNumber?.trim()) {
      throw new BadRequestException('Cheque number is required for cheque payments');
    }
    if (
      ['RTGS', 'NEFT', 'UPI', 'BANK_TRANSFER'].includes(dto.paymentMethod) &&
      !dto.transactionReference?.trim()
    ) {
      throw new BadRequestException(
        'Transaction / UTR reference is required for this payment method',
      );
    }

    const payment = this.paymentRepo.create({
      invoiceId: inv.id,
      amount: this.money(amount),
      paymentDate: dto.paymentDate,
      paymentMethod: dto.paymentMethod as any,
      transactionReference: dto.transactionReference?.trim() || null,
      chequeNumber: dto.chequeNumber?.trim() || null,
      chequeBank: dto.chequeBank?.trim() || null,
      chequeDate: dto.chequeDate || null,
      remarks: dto.remarks?.trim() || null,
      recordedByUserId: actorUserId ?? null,
    });
    await this.paymentRepo.save(payment);

    const paid = Number(inv.amountPaid) + amount;
    const total = Number(inv.totalAmount);
    inv.amountPaid = this.money(paid);
    inv.balanceDue = this.money(Math.max(0, total - paid));
    inv.status = this.deriveStatus(total, paid, inv.dueDate);
    await this.invoiceRepo.save(inv);

    const refreshed = await this.invoiceRepo.findOne({
      where: { id: inv.id },
      relations: ['lineItems', 'payments'],
    });
    return {
      code: HttpStatus.OK,
      message: 'Payment recorded successfully',
      data: this.toView(refreshed!),
    };
  }

  /** Mark overdue PENDING invoices past due date */
  async refreshOverdueStatuses(): Promise<number> {
    const today = istDateString();
    const rows = await this.invoiceRepo
      .createQueryBuilder('i')
      .where('i.status IN (:...st)', { st: ['PENDING', 'PARTIALLY_PAID'] })
      .andWhere('i.due_date IS NOT NULL')
      .andWhere('i.due_date < :today', { today })
      .andWhere('CAST(i.balance_due AS DECIMAL(14,2)) > 0')
      .getMany();
    let n = 0;
    for (const inv of rows) {
      if (inv.status === 'OVERDUE') continue;
      inv.status = 'OVERDUE';
      await this.invoiceRepo.save(inv);
      n++;
    }
    return n;
  }
}
