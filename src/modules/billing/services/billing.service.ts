import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, In, Repository } from 'typeorm';
import { BillingRateConfig } from '../entities/billing-rate-config.entity';
import { BillingTax } from '../entities/billing-tax.entity';
import { ClientBillingConfig } from '../entities/client-billing-config.entity';
import { UpdateBillingRatesDto } from '../dto/billing.dto';
import { Client } from '../../client/entities/client.entity';
import { OcrVerification } from '../../ocr-verification/entities/ocr-verification.entity';
import { DigitalVerification } from '../../digital-verification/entities/digital-verification.entity';
import { PhysicalVerification } from '../../physical-verification/entities/physical-verification.entity';
import { PhysicalVerificationType } from '../../physical-masters/entities/physical-verification-type.entity';
import { PhysicalVerificationSubCategory } from '../../physical-masters/entities/physical-verification-sub-category.entity';
import { PhysicalVerificationMis } from '../../physical-verification/entities/physical-verification-mis.entity';
import type { OcrDocumentsPayload } from '../../ocr-verification/interfaces/ocr-documents-payload.interface';
import type { ScrapePayload } from '../../digital-verification/interfaces/scrape-payload.interface';
import type { APIResponseInterface } from '../../../common/interfaces/response.interface';
import type {
  BillingLineItem,
  BillingRatesView,
  BillingUsageCounts,
  ClientBillDetail,
  ClientBillHistoryMonth,
  ClientBillSummary,
  ClientPricingSnapshot,
} from '../interfaces/billing.interface';
function money(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0);
}

function endOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function parseDateBound(raw: string | undefined, fallback: Date): Date {
  if (!raw?.trim()) return fallback;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? fallback : d;
}

function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Normalize to YYYY-MM-DD (local calendar day). */
function toDateOnly(input: string | Date | null | undefined, fallback = new Date()): string {
  const d =
    typeof input === 'string' && /^\d{4}-\d{2}-\d{2}/.test(input)
      ? new Date(`${input.slice(0, 10)}T00:00:00`)
      : input instanceof Date
        ? input
        : typeof input === 'string'
          ? new Date(input)
          : fallback;
  const safe = Number.isNaN(d.getTime()) ? fallback : d;
  const y = safe.getFullYear();
  const m = String(safe.getMonth() + 1).padStart(2, '0');
  const day = String(safe.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dateOnlyToDate(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T00:00:00`);
}

function addDays(iso: string, days: number): string {
  const d = dateOnlyToDate(iso);
  d.setDate(d.getDate() + days);
  return toDateOnly(d);
}

function monthsBetween(
  from: Date,
  to: Date,
): Array<{ year: number; month: number; start: Date; end: Date }> {
  const out: Array<{ year: number; month: number; start: Date; end: Date }> = [];
  let cursor = startOfMonth(from);
  const last = startOfMonth(to);
  while (cursor <= last) {
    out.push({
      year: cursor.getFullYear(),
      month: cursor.getMonth() + 1,
      start: startOfMonth(cursor),
      end: endOfMonth(cursor),
    });
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
  }
  return out;
}

function countSuccessfulScrapes(payload: ScrapePayload | null | undefined): Array<{
  key: string;
  scrapedAt: string;
}> {
  if (!payload || typeof payload !== 'object') return [];
  const rows: Array<{ key: string; scrapedAt: string }> = [];
  for (const [key, entry] of Object.entries(payload)) {
    if (key === 'pipeline') continue;
    if (!entry || typeof entry !== 'object') continue;
    if ((entry as { success?: boolean }).success !== true) continue;
    rows.push({
      key,
      scrapedAt: String((entry as { scrapedAt?: string }).scrapedAt || ''),
    });
  }
  return rows;
}

function countSuccessfulOcrDocs(payload: OcrDocumentsPayload | null | undefined): Array<{
  key: string;
  label: string;
  fileName: string | null;
}> {
  if (!payload) return [];
  const docs = [...(payload.documents ?? []), ...(payload.extraDocuments ?? [])];
  return docs
    .filter((d) => d?.ocrSuccess === true)
    .map((d) => ({
      key: d.key,
      label: d.label || d.documentType || 'Document',
      fileName: d.fileName ?? null,
    }));
}

@Injectable()
export class BillingService {
  constructor(
    @InjectRepository(BillingRateConfig)
    private readonly ratesRepo: Repository<BillingRateConfig>,
    @InjectRepository(ClientBillingConfig)
    private readonly clientBillingRepo: Repository<ClientBillingConfig>,
    @InjectRepository(BillingTax)
    private readonly taxRepo: Repository<BillingTax>,
    @InjectRepository(Client)
    private readonly clientRepo: Repository<Client>,
    @InjectRepository(OcrVerification)
    private readonly ocrRepo: Repository<OcrVerification>,
    @InjectRepository(DigitalVerification)
    private readonly digitalRepo: Repository<DigitalVerification>,
    @InjectRepository(PhysicalVerification)
    private readonly physicalRepo: Repository<PhysicalVerification>,
    @InjectRepository(PhysicalVerificationType)
    private readonly typeRepo: Repository<PhysicalVerificationType>,
    @InjectRepository(PhysicalVerificationSubCategory)
    private readonly subRepo: Repository<PhysicalVerificationSubCategory>,
    @InjectRepository(PhysicalVerificationMis)
    private readonly misRepo: Repository<PhysicalVerificationMis>,
  ) {}

  private emptyRates(): BillingRatesView {
    return {
      id: null,
      ocrDocumentCharge: 0,
      scrapeSiteCharge: 0,
      serverCostPerDocument: 0,
      serverCostPerScrape: 0,
      triangulationCost: 0,
      physicalVerificationCost: 0,
      monthlySmsCost: 0,
      monthlyEmailCost: 0,
      monthlyOtherCost: 0,
      currency: 'INR',
      effectiveFrom: null,
      effectiveTo: null,
      isActive: false,
      notes: null,
      updatedAt: null,
      createdAt: null,
    };
  }

  private async loadRateRows(): Promise<BillingRateConfig[]> {
    return this.ratesRepo.find({
      order: { effectiveFrom: 'DESC', createdAt: 'DESC' },
    });
  }

  private withPeriodBounds(
    rows: BillingRateConfig[],
    today = toDateOnly(new Date()),
  ): BillingRatesView[] {
    // Ascending for period math, then reverse for API (newest first).
    const asc = [...rows].sort((a, b) => {
      const af = toDateOnly(a.effectiveFrom);
      const bf = toDateOnly(b.effectiveFrom);
      if (af === bf) {
        return (b.createdAt?.getTime?.() ?? 0) - (a.createdAt?.getTime?.() ?? 0);
      }
      return af < bf ? -1 : 1;
    });

    const views: BillingRatesView[] = [];
    for (let i = 0; i < asc.length; i++) {
      const row = asc[i];
      const from = toDateOnly(row.effectiveFrom);
      const next = asc[i + 1];
      const effectiveTo = next ? addDays(toDateOnly(next.effectiveFrom), -1) : null;
      const isActive =
        from <= today && (effectiveTo == null || effectiveTo >= today);
      views.push({
        id: row.id,
        ocrDocumentCharge: num(row.ocrDocumentCharge),
        scrapeSiteCharge: num(row.scrapeSiteCharge),
        serverCostPerDocument: num(row.serverCostPerDocument),
        serverCostPerScrape: num(row.serverCostPerScrape),
        triangulationCost: num(row.triangulationCost),
        physicalVerificationCost: num(row.physicalVerificationCost),
        monthlySmsCost: num(row.monthlySmsCost),
        monthlyEmailCost: num(row.monthlyEmailCost),
        monthlyOtherCost: num(row.monthlyOtherCost),
        currency: row.currency || 'INR',
        effectiveFrom: from,
        effectiveTo,
        isActive,
        notes: row.notes ?? null,
        updatedAt: row.updatedAt?.toISOString?.() ?? null,
        createdAt: row.createdAt?.toISOString?.() ?? null,
      });
    }
    return views.reverse();
  }

  /** Pick the price sheet effective on a calendar day. */
  private pickRatesForDate(
    rows: BillingRateConfig[],
    when: Date | string,
  ): BillingRatesView {
    if (!rows.length) return this.emptyRates();
    const day = toDateOnly(when);
    const sorted = [...rows].sort((a, b) => {
      const af = toDateOnly(a.effectiveFrom);
      const bf = toDateOnly(b.effectiveFrom);
      if (af === bf) {
        return (b.createdAt?.getTime?.() ?? 0) - (a.createdAt?.getTime?.() ?? 0);
      }
      return af < bf ? 1 : -1; // DESC
    });
    const match =
      sorted.find((r) => toDateOnly(r.effectiveFrom) <= day) ?? sorted[sorted.length - 1];
    const views = this.withPeriodBounds(rows, day);
    return views.find((v) => v.id === match.id) ?? this.emptyRates();
  }

  async getRates(): Promise<APIResponseInterface<BillingRatesView>> {
    const rows = await this.loadRateRows();
    const today = toDateOnly(new Date());
    const active = this.pickRatesForDate(rows, today);
    return {
      code: HttpStatus.OK,
      message: 'Billing rates fetched',
      data: { ...active, isActive: !!active.id },
    };
  }

  async getRateHistory(): Promise<APIResponseInterface<BillingRatesView[]>> {
    const rows = await this.loadRateRows();
    return {
      code: HttpStatus.OK,
      message: 'Billing rate history fetched',
      data: this.withPeriodBounds(rows),
    };
  }

  async saveRates(
    dto: UpdateBillingRatesDto,
    userId?: string,
  ): Promise<APIResponseInterface<BillingRatesView>> {
    const effectiveFrom = toDateOnly(dto.effectiveFrom || new Date());

    let row =
      (
        await this.ratesRepo.find({
          where: { effectiveFrom },
          order: { createdAt: 'DESC' },
          take: 1,
        })
      )[0] ?? null;

    if (!row) {
      row = this.ratesRepo.create({ effectiveFrom });
    }

    row.effectiveFrom = effectiveFrom;
    row.ocrDocumentCharge = dto.ocrDocumentCharge;
    row.scrapeSiteCharge = dto.scrapeSiteCharge;
    row.serverCostPerDocument = dto.serverCostPerDocument;
    row.serverCostPerScrape = dto.serverCostPerScrape;
    row.triangulationCost = dto.triangulationCost;
    row.physicalVerificationCost = dto.physicalVerificationCost;
    row.monthlySmsCost = dto.monthlySmsCost;
    row.monthlyEmailCost = dto.monthlyEmailCost;
    row.monthlyOtherCost = dto.monthlyOtherCost;
    row.currency = (dto.currency || 'INR').trim().toUpperCase() || 'INR';
    row.updatedBy = userId ?? null;
    row.notes = dto.notes?.trim() || null;

    await this.ratesRepo.save(row);
    const rows = await this.loadRateRows();
    const view = this.pickRatesForDate(rows, effectiveFrom);

    return {
      code: HttpStatus.OK,
      message: `Billing rates saved for ${effectiveFrom}. Earlier months keep their original prices.`,
      data: view,
    };
  }

  private async requireClient(clientId: string): Promise<Client> {
    const client = await this.clientRepo.findOne({ where: { id: clientId } });
    if (!client) throw new NotFoundException('Client not found');
    return client;
  }

  /**
   * Build a bill for [from, to]. Each line item uses the rate sheet that was
   * effective on its occurrence date — so November stays at Nov prices even
   * after December rates are updated.
   */
  private async buildBillForClient(
    client: Client,
    from: Date,
    to: Date,
    rateRows: BillingRateConfig[],
  ): Promise<ClientBillDetail> {
    const lineItems: BillingLineItem[] = [];
    let lineSeq = 0;
    const pushLine = (item: Omit<BillingLineItem, 'id'>) => {
      lineSeq += 1;
      lineItems.push({ ...item, id: `line_${lineSeq}` });
    };

    const usage: BillingUsageCounts = {
      successfulOcrDocuments: 0,
      successfulScrapes: 0,
      triangulationCases: 0,
      physicalVerifications: 0,
      monthsCovered: 0,
    };

    const periodRates = { ...this.pickRatesForDate(rateRows, from) };

    const ocrRows = await this.ocrRepo.find({
      where: {
        clientId: client.id,
        createdAt: Between(from, to),
      },
      order: { createdAt: 'ASC' },
    });

    for (const ocr of ocrRows) {
      const whenDate = ocr.reportGeneratedAt ?? ocr.updatedAt ?? ocr.createdAt;
      const when = whenDate.toISOString();
      const rates = this.pickRatesForDate(rateRows, whenDate);
      const docs = countSuccessfulOcrDocs(ocr.documentsPayload);
      for (const doc of docs) {
        usage.successfulOcrDocuments += 1;
        const ocrAmt = money(rates.ocrDocumentCharge);
        const srvAmt = money(rates.serverCostPerDocument);
        pushLine({
          category: 'OCR_DOCUMENT',
          categoryLabel: 'OCR document',
          occurredAt: when,
          quantity: 1,
          unitRate: ocrAmt,
          amount: ocrAmt,
          description: `Successful OCR — ${doc.label}${doc.fileName ? ` (${doc.fileName})` : ''}`,
          referenceType: 'ocr',
          referenceId: ocr.id,
          meta: { documentKey: doc.key, rateEffectiveFrom: rates.effectiveFrom },
        });
        if (srvAmt > 0) {
          pushLine({
            category: 'OCR_SERVER',
            categoryLabel: 'Server cost (document)',
            occurredAt: when,
            quantity: 1,
            unitRate: srvAmt,
            amount: srvAmt,
            description: `Server cost for OCR document — ${doc.label}`,
            referenceType: 'ocr',
            referenceId: ocr.id,
            meta: { documentKey: doc.key, rateEffectiveFrom: rates.effectiveFrom },
          });
        }
      }

      const scrapes = countSuccessfulScrapes(ocr.scrapePayload);
      for (const scrape of scrapes) {
        usage.successfulScrapes += 1;
        const scrapeAmt = money(rates.scrapeSiteCharge);
        const scrapeSrv = money(rates.serverCostPerScrape);
        const at = scrape.scrapedAt || when;
        pushLine({
          category: 'SCRAPE_SITE',
          categoryLabel: 'Scrape site',
          occurredAt: at,
          quantity: 1,
          unitRate: scrapeAmt,
          amount: scrapeAmt,
          description: `Successful site scrape — ${scrape.key} (from OCR case)`,
          referenceType: 'ocr',
          referenceId: ocr.id,
          meta: { scrapeKey: scrape.key, source: 'ocr', rateEffectiveFrom: rates.effectiveFrom },
        });
        if (scrapeSrv > 0) {
          pushLine({
            category: 'SCRAPE_SERVER',
            categoryLabel: 'Server cost (scrape)',
            occurredAt: at,
            quantity: 1,
            unitRate: scrapeSrv,
            amount: scrapeSrv,
            description: `Server cost for scrape — ${scrape.key}`,
            referenceType: 'ocr',
            referenceId: ocr.id,
            meta: { scrapeKey: scrape.key, source: 'ocr', rateEffectiveFrom: rates.effectiveFrom },
          });
        }
      }
    }

    const digitalRows = await this.digitalRepo.find({
      where: {
        clientId: client.id,
        createdAt: Between(from, to),
      },
      order: { createdAt: 'ASC' },
    });

    const triangulationEnabled = !!client.setting?.triangulation;

    for (const dig of digitalRows) {
      const whenDate = dig.reportGeneratedAt ?? dig.updatedAt ?? dig.createdAt;
      const when = whenDate.toISOString();
      const rates = this.pickRatesForDate(rateRows, whenDate);
      const scrapes = countSuccessfulScrapes(dig.scrapePayload);
      for (const scrape of scrapes) {
        usage.successfulScrapes += 1;
        const scrapeAmt = money(rates.scrapeSiteCharge);
        const scrapeSrv = money(rates.serverCostPerScrape);
        const at = scrape.scrapedAt || when;
        pushLine({
          category: 'SCRAPE_SITE',
          categoryLabel: 'Scrape site',
          occurredAt: at,
          quantity: 1,
          unitRate: scrapeAmt,
          amount: scrapeAmt,
          description: `Successful site scrape — ${scrape.key} (from digital verification)`,
          referenceType: 'digital',
          referenceId: dig.id,
          meta: {
            scrapeKey: scrape.key,
            source: 'digital',
            rateEffectiveFrom: rates.effectiveFrom,
          },
        });
        if (scrapeSrv > 0) {
          pushLine({
            category: 'SCRAPE_SERVER',
            categoryLabel: 'Server cost (scrape)',
            occurredAt: at,
            quantity: 1,
            unitRate: scrapeSrv,
            amount: scrapeSrv,
            description: `Server cost for scrape — ${scrape.key}`,
            referenceType: 'digital',
            referenceId: dig.id,
            meta: {
              scrapeKey: scrape.key,
              source: 'digital',
              rateEffectiveFrom: rates.effectiveFrom,
            },
          });
        }
      }

      if (
        triangulationEnabled &&
        dig.status === 'REPORT_GENERATED' &&
        money(rates.triangulationCost) > 0
      ) {
        usage.triangulationCases += 1;
        const amt = money(rates.triangulationCost);
        pushLine({
          category: 'TRIANGULATION',
          categoryLabel: 'Triangulation',
          occurredAt: when,
          quantity: 1,
          unitRate: amt,
          amount: amt,
          description: `Triangulation case completed — digital verification ${dig.id.slice(0, 8)}…`,
          referenceType: 'digital',
          referenceId: dig.id,
          meta: { rateEffectiveFrom: rates.effectiveFrom },
        });
      }
    }

    // Client-wise pricing (verification type/sub + monthly + taxes).
    const clientCfg = await this.clientBillingRepo.findOne({
      where: { clientId: client.id },
    });
    let clientPricing: ClientPricingSnapshot | null = null;
    const priceCurrency = clientCfg?.currency || periodRates.currency || 'INR';

    // Physical: only closed (REPORT_GENERATED) cases with client-accepted MIS.
    const acceptedMis = await this.misRepo.find({
      where: {
        clientId: client.id,
        status: 'ACCEPTED',
        decidedAt: Between(from, to),
      },
      order: { decidedAt: 'ASC' },
    });
    const acceptedIds = acceptedMis
      .map((m) => m.physicalVerificationId)
      .filter((id): id is string => !!id);
    const physicalRows = acceptedIds.length
      ? await this.physicalRepo.find({
          where: {
            id: In(acceptedIds),
            clientId: client.id,
            status: 'REPORT_GENERATED' as any,
          },
        })
      : [];
    const physById = new Map(physicalRows.map((p) => [p.id, p]));

    const priceMap = new Map<string, number>();
    for (const p of clientCfg?.verificationPrices ?? []) {
      priceMap.set(
        `${p.verificationTypeId}::${p.verificationSubCategoryId}`,
        money(num(p.amount)),
      );
    }

    const allSelections = physicalRows.flatMap((p) =>
      p.verificationSelections?.length
        ? p.verificationSelections
        : p.physicalVerificationType && p.verificationSubCategory
          ? [
              {
                verificationTypeId: p.physicalVerificationType,
                verificationSubCategoryId: p.verificationSubCategory,
              },
            ]
          : [],
    );
    const typeIds = [
      ...new Set(
        allSelections
          .map((s) => s.verificationTypeId)
          .filter((v): v is string => !!v?.trim()),
      ),
    ];
    const subIds = [
      ...new Set(
        allSelections
          .map((s) => s.verificationSubCategoryId)
          .filter((v): v is string => !!v?.trim()),
      ),
    ];
    const types = typeIds.length
      ? await this.typeRepo.find({ where: { id: In(typeIds) } })
      : [];
    const subs = subIds.length
      ? await this.subRepo.find({ where: { id: In(subIds) } })
      : [];
    const typeName = new Map(types.map((t) => [t.id, t.name]));
    const subName = new Map(subs.map((s) => [s.id, s.name]));

    for (const mis of acceptedMis) {
      const phys = mis.physicalVerificationId ? physById.get(mis.physicalVerificationId) : undefined;
      const manual = !mis.physicalVerificationId ? mis.manualCase : null;
      if (!phys && !manual) continue;
      if (manual && !mis.billingPreview?.length) continue;
      usage.physicalVerifications += 1;
      const whenDate = mis.decidedAt || phys?.reportGeneratedAt || phys?.createdAt || mis.createdAt;
      const when = whenDate.toISOString();
      const customerName = phys?.customerName || manual?.customerName || '';
      const selections =
        mis.billingPreview?.length || !phys
          ? (mis.billingPreview ?? []).map((l) => ({
              verificationTypeId: l.verificationTypeId,
              verificationSubCategoryId: l.verificationSubCategoryId,
              unitRate: money(num(l.unitRate)),
              quantity: Math.max(1, Math.floor(num(l.quantity ?? 1)) || 1),
              amount: money(num(l.amount)),
              tLabel:
                l.verificationTypeName ||
                typeName.get(l.verificationTypeId) ||
                l.verificationTypeId,
              sLabel:
                l.verificationSubCategoryName ||
                subName.get(l.verificationSubCategoryId) ||
                l.verificationSubCategoryId,
            }))
          : (
              phys!.verificationSelections?.length
                ? phys!.verificationSelections
                : phys!.physicalVerificationType && phys!.verificationSubCategory
                  ? [
                      {
                        verificationTypeId: phys!.physicalVerificationType,
                        verificationSubCategoryId: phys!.verificationSubCategory,
                      },
                    ]
                  : []
            ).map((s) => {
              const unitRate = money(
                priceMap.get(
                  `${s.verificationTypeId}::${s.verificationSubCategoryId}`,
                ) ?? 0,
              );
              const quantity = Math.max(1, Math.floor(num((s as { quantity?: number }).quantity ?? 1)) || 1);
              return {
                ...s,
                unitRate,
                quantity,
                amount: money(unitRate * quantity),
                tLabel:
                  typeName.get(s.verificationTypeId) ||
                  s.verificationTypeId ||
                  'Verification',
                sLabel:
                  subName.get(s.verificationSubCategoryId) ||
                  s.verificationSubCategoryId ||
                  'Sub type',
              };
            });

      for (const sel of selections) {
        pushLine({
          category: 'PHYSICAL_VERIFICATION',
          categoryLabel: 'Physical verification',
          occurredAt: when,
          quantity: sel.quantity,
          unitRate: sel.unitRate,
          amount: sel.amount,
          description: `${manual ? 'Physical MIS (entered manually)' : 'Physical closed (MIS accepted)'} — ${sel.tLabel} / ${sel.sLabel}${
            customerName ? ` — ${customerName}` : ''
          }`,
          referenceType: 'physical',
          referenceId: phys?.id ?? mis.id,
          meta: {
            verificationTypeId: sel.verificationTypeId,
            verificationSubCategoryId: sel.verificationSubCategoryId,
            misId: mis.id,
            misStatus: mis.status,
          },
        });
      }
    }

    const months = monthsBetween(from, to);
    usage.monthsCovered = months.length;
    const taxSelections = clientCfg?.taxes ?? [];
    const taxIds = taxSelections.map((t) => t.taxId).filter(Boolean);
    const taxRows = taxIds.length
      ? await this.taxRepo.find({ where: { id: In(taxIds) } })
      : [];
    const taxNameById = new Map(taxRows.map((t) => [t.id, t.name]));
    const taxBreakdown: ClientPricingSnapshot['taxes'] = [];

    for (const m of months) {
      const label = m.start.toLocaleString('en-IN', {
        month: 'long',
        year: 'numeric',
      });
      const stamp = m.end.toISOString();
      const monthKeyId = monthKey(m.start);
      let monthlyBase = 0;

      const serverAmt = money(num(clientCfg?.monthlyServerCost));
      if (serverAmt > 0) {
        monthlyBase = money(monthlyBase + serverAmt);
        pushLine({
          category: 'MONTHLY_SERVER',
          categoryLabel: 'Server (monthly)',
          occurredAt: stamp,
          quantity: 1,
          unitRate: serverAmt,
          amount: serverAmt,
          description: `Monthly server cost — ${label}`,
          referenceType: 'monthly',
          referenceId: monthKeyId,
        });
      }

      const smsAmt = money(num(clientCfg?.monthlySmsCost));
      if (smsAmt > 0) {
        monthlyBase = money(monthlyBase + smsAmt);
        pushLine({
          category: 'MONTHLY_SMS',
          categoryLabel: 'SMS (monthly)',
          occurredAt: stamp,
          quantity: 1,
          unitRate: smsAmt,
          amount: smsAmt,
          description: `Monthly SMS cost — ${label}`,
          referenceType: 'monthly',
          referenceId: monthKeyId,
        });
      }

      for (const sel of taxSelections) {
        const rate = num(sel.ratePercent);
        const taxAmt = money((monthlyBase * rate) / 100);
        if (taxAmt <= 0 && rate <= 0) continue;
        const taxName = taxNameById.get(sel.taxId) || 'Tax';
        pushLine({
          category: 'TAX',
          categoryLabel: taxName,
          occurredAt: stamp,
          quantity: 1,
          unitRate: taxAmt,
          amount: taxAmt,
          description: `${taxName} (${rate}%) on monthly charges — ${label}`,
          referenceType: 'monthly',
          referenceId: monthKeyId,
          meta: { taxId: sel.taxId, ratePercent: rate, monthlyBase },
        });
        const existing = taxBreakdown.find((t) => t.taxId === sel.taxId);
        if (existing) {
          existing.amount = money(existing.amount + taxAmt);
        } else {
          taxBreakdown.push({
            taxId: sel.taxId,
            taxName,
            ratePercent: rate,
            amount: taxAmt,
          });
        }
      }
    }

    if (clientCfg) {
      clientPricing = {
        monthlyServerCost: money(num(clientCfg.monthlyServerCost)),
        monthlySmsCost: money(num(clientCfg.monthlySmsCost)),
        petrolCostPerKm: money(num(clientCfg.petrolCostPerKm)),
        taxes: taxBreakdown,
      };
      // Surface client monthly rates into rates view for existing UI cards.
      periodRates.monthlySmsCost = clientPricing.monthlySmsCost;
      periodRates.monthlyOtherCost = clientPricing.monthlyServerCost;
      periodRates.physicalVerificationCost = 0;
      periodRates.currency = priceCurrency;
    }

    lineItems.sort(
      (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
    );

    const totalsByCategory: Record<string, number> = {};
    let totalAmount = 0;
    for (const line of lineItems) {
      totalsByCategory[line.category] = money(
        (totalsByCategory[line.category] || 0) + line.amount,
      );
      totalAmount = money(totalAmount + line.amount);
    }

    return {
      clientId: client.id,
      companyName: client.companyName || client.email || client.id,
      email: client.email ?? null,
      currency: priceCurrency,
      periodFrom: from.toISOString(),
      periodTo: to.toISOString(),
      rates: periodRates,
      clientPricing,
      usage,
      totalsByCategory,
      totalAmount,
      lineItems,
    };
  }

  async getClientBill(
    clientId: string,
    fromRaw?: string,
    toRaw?: string,
  ): Promise<APIResponseInterface<ClientBillDetail>> {
    const client = await this.requireClient(clientId);
    const now = new Date();
    const from = parseDateBound(fromRaw, startOfMonth(now));
    const to = parseDateBound(toRaw, endOfMonth(now));
    const rateRows = await this.loadRateRows();
    const bill = await this.buildBillForClient(client, from, to, rateRows);
    return {
      code: HttpStatus.OK,
      message: 'Client bill calculated',
      data: bill,
    };
  }

  async getClientBillHistory(
    clientId: string,
  ): Promise<APIResponseInterface<ClientBillHistoryMonth[]>> {
    const client = await this.requireClient(clientId);
    const rateRows = await this.loadRateRows();

    const [ocrMin, digMin, physMin, clientCfg] = await Promise.all([
      this.ocrRepo
        .createQueryBuilder('o')
        .select('MIN(o.created_at)', 'min')
        .where('o.client_id = :id', { id: clientId })
        .getRawOne<{ min: Date | string | null }>(),
      this.digitalRepo
        .createQueryBuilder('d')
        .select('MIN(d.created_at)', 'min')
        .where('d.client_id = :id', { id: clientId })
        .getRawOne<{ min: Date | string | null }>(),
      this.physicalRepo
        .createQueryBuilder('p')
        .select('MIN(p.created_at)', 'min')
        .where('p.client_id = :id', { id: clientId })
        .getRawOne<{ min: Date | string | null }>(),
      this.clientBillingRepo.findOne({ where: { clientId } }),
    ]);

    const dates = [ocrMin?.min, digMin?.min, physMin?.min]
      .filter(Boolean)
      .map((d) => new Date(d as string | Date))
      .filter((d) => !Number.isNaN(d.getTime()));

    const hasClientMonthly =
      !!clientCfg &&
      (num(clientCfg.monthlyServerCost) > 0 ||
        num(clientCfg.monthlySmsCost) > 0 ||
        (clientCfg.taxes?.length ?? 0) > 0 ||
        (clientCfg.verificationPrices?.length ?? 0) > 0);

    if (hasClientMonthly && clientCfg?.createdAt) {
      dates.push(new Date(clientCfg.createdAt));
    }

    if (!dates.length) {
      return {
        code: HttpStatus.OK,
        message: 'No billing history',
        data: [],
      };
    }

    const earliest = startOfMonth(dates.reduce((a, b) => (a < b ? a : b)));
    const latest = startOfMonth(new Date());
    const months = monthsBetween(earliest, latest);
    const history: ClientBillHistoryMonth[] = [];

    for (const m of months) {
      const bill = await this.buildBillForClient(client, m.start, m.end, rateRows);
      if (bill.totalAmount <= 0) {
        continue;
      }
      history.push({
        year: m.year,
        month: m.month,
        label: m.start.toLocaleString('en-IN', { month: 'long', year: 'numeric' }),
        periodFrom: m.start.toISOString(),
        periodTo: m.end.toISOString(),
        totalAmount: bill.totalAmount,
        usage: bill.usage,
        rates: bill.rates,
      });
    }

    history.reverse();
    return {
      code: HttpStatus.OK,
      message: 'Billing history fetched',
      data: history,
    };
  }

  async listClientSummaries(opts: {
    page?: number;
    limit?: number;
    search?: string;
  }): Promise<APIResponseInterface<ClientBillSummary[]>> {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(100, Math.max(1, opts.limit ?? 20));
    const qb = this.clientRepo.createQueryBuilder('c').orderBy('c.createdAt', 'DESC');

    if (opts.search?.trim()) {
      const s = `%${opts.search.trim()}%`;
      qb.andWhere(
        '(c.companyName LIKE :s OR c.email LIKE :s OR c.phone LIKE :s OR c.bankVendorName LIKE :s)',
        { s },
      );
    }

    const [clients, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const rateRows = await this.loadRateRows();
    const rates = this.pickRatesForDate(rateRows, new Date());
    const now = new Date();
    const monthFrom = startOfMonth(now);
    const monthTo = endOfMonth(now);
    const lifeFrom = new Date(2000, 0, 1);

    const data: ClientBillSummary[] = [];
    for (const client of clients) {
      const current = await this.buildBillForClient(client, monthFrom, monthTo, rateRows);
      const lifetime = await this.buildBillForClient(client, lifeFrom, monthTo, rateRows);
      data.push({
        clientId: client.id,
        companyName: client.companyName || client.email || client.id,
        email: client.email ?? null,
        currency: rates.currency,
        currentMonthTotal: current.totalAmount,
        lifetimeTotal: lifetime.totalAmount,
        usage: current.usage,
      });
    }

    return {
      code: HttpStatus.OK,
      message: 'Client billing summaries fetched',
      data,
      pagination: { total, page, pagePerRecord: limit },
    };
  }

  async getCurrentMonthTotalsMap(
    clientIds: string[],
  ): Promise<APIResponseInterface<Record<string, number>>> {
    const rateRows = await this.loadRateRows();
    const now = new Date();
    const from = startOfMonth(now);
    const to = endOfMonth(now);
    const map: Record<string, number> = {};

    for (const id of clientIds) {
      if (!id) continue;
      try {
        const client = await this.requireClient(id);
        const bill = await this.buildBillForClient(client, from, to, rateRows);
        map[id] = bill.totalAmount;
      } catch {
        map[id] = 0;
      }
    }

    return {
      code: HttpStatus.OK,
      message: 'Current month totals',
      data: map,
    };
  }
}
