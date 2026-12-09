import {
  BadRequestException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { Client } from '../../client/entities/client.entity';
import { PhysicalVerificationType } from '../../physical-masters/entities/physical-verification-type.entity';
import { PhysicalVerificationSubCategory } from '../../physical-masters/entities/physical-verification-sub-category.entity';
import { BillingTax } from '../entities/billing-tax.entity';
import { ClientBillingConfig } from '../entities/client-billing-config.entity';
import { UpsertClientBillingPricingDto } from '../dto/client-billing-pricing.dto';

function money(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

@Injectable()
export class ClientBillingPricingService {
  constructor(
    @InjectRepository(ClientBillingConfig)
    private readonly configRepo: Repository<ClientBillingConfig>,
    @InjectRepository(Client)
    private readonly clientRepo: Repository<Client>,
    @InjectRepository(BillingTax)
    private readonly taxRepo: Repository<BillingTax>,
    @InjectRepository(PhysicalVerificationType)
    private readonly typeRepo: Repository<PhysicalVerificationType>,
    @InjectRepository(PhysicalVerificationSubCategory)
    private readonly subRepo: Repository<PhysicalVerificationSubCategory>,
  ) {}

  private emptyPayload(clientId: string) {
    return {
      clientId,
      monthlyServerCost: 0,
      monthlySmsCost: 0,
      petrolCostPerKm: 0,
      currency: 'INR',
      taxes: [] as Array<{
        taxId: string;
        taxName: string;
        ratePercent: number;
      }>,
      verificationPrices: [] as Array<{
        verificationTypeId: string;
        verificationTypeName: string;
        verificationSubCategoryId: string;
        verificationSubCategoryName: string;
        amount: number;
      }>,
      notes: null as string | null,
      updatedAt: null as string | null,
    };
  }

  async getPricing(
    clientId: string,
  ): Promise<APIResponseInterface<ReturnType<ClientBillingPricingService['emptyPayload']>>> {
    const client = await this.clientRepo.findOne({ where: { id: clientId } });
    if (!client) throw new NotFoundException('Client not found');

    const row = await this.configRepo.findOne({ where: { clientId } });
    if (!row) {
      return {
        code: HttpStatus.OK,
        message: 'Client billing pricing loaded',
        data: this.emptyPayload(clientId),
      };
    }

    const taxIds = (row.taxes ?? []).map((t) => t.taxId).filter(Boolean);
    const taxes = taxIds.length
      ? await this.taxRepo.find({ where: { id: In(taxIds) } })
      : [];
    const taxNameById = new Map(taxes.map((t) => [t.id, t.name]));

    const prices = row.verificationPrices ?? [];
    const typeIds = [...new Set(prices.map((p) => p.verificationTypeId))];
    const subIds = [...new Set(prices.map((p) => p.verificationSubCategoryId))];
    const types = typeIds.length
      ? await this.typeRepo.find({ where: { id: In(typeIds) } })
      : [];
    const subs = subIds.length
      ? await this.subRepo.find({ where: { id: In(subIds) } })
      : [];
    const typeName = new Map(types.map((t) => [t.id, t.name]));
    const subName = new Map(subs.map((s) => [s.id, s.name]));

    return {
      code: HttpStatus.OK,
      message: 'Client billing pricing loaded',
      data: {
        clientId,
        monthlyServerCost: money(num(row.monthlyServerCost)),
        monthlySmsCost: money(num(row.monthlySmsCost)),
        petrolCostPerKm: money(num(row.petrolCostPerKm)),
        currency: row.currency || 'INR',
        taxes: (row.taxes ?? []).map((t) => ({
          taxId: t.taxId,
          taxName: taxNameById.get(t.taxId) || 'Tax',
          ratePercent: num(t.ratePercent),
        })),
        verificationPrices: prices.map((p) => ({
          verificationTypeId: p.verificationTypeId,
          verificationTypeName: typeName.get(p.verificationTypeId) || '—',
          verificationSubCategoryId: p.verificationSubCategoryId,
          verificationSubCategoryName:
            subName.get(p.verificationSubCategoryId) || '—',
          amount: money(num(p.amount)),
        })),
        notes: row.notes,
        updatedAt: row.updatedAt?.toISOString?.() ?? null,
      },
    };
  }

  async savePricing(
    clientId: string,
    dto: UpsertClientBillingPricingDto,
    updatedBy?: string,
  ) {
    const client = await this.clientRepo.findOne({ where: { id: clientId } });
    if (!client) throw new NotFoundException('Client not found');

    // Validate taxes
    const taxIds = [...new Set((dto.taxes ?? []).map((t) => t.taxId))];
    if (taxIds.length) {
      const found = await this.taxRepo.find({ where: { id: In(taxIds) } });
      if (found.length !== taxIds.length) {
        throw new BadRequestException('One or more selected taxes are invalid');
      }
    }

    // Validate verification pairs + uniqueness
    const seen = new Set<string>();
    for (const p of dto.verificationPrices ?? []) {
      const key = `${p.verificationTypeId}::${p.verificationSubCategoryId}`;
      if (seen.has(key)) {
        throw new BadRequestException(
          'Duplicate verification type / sub type pricing row',
        );
      }
      seen.add(key);
      const sub = await this.subRepo.findOne({
        where: { id: p.verificationSubCategoryId },
      });
      if (!sub) {
        throw new BadRequestException('Invalid verification sub category');
      }
      if (sub.verificationTypeId !== p.verificationTypeId) {
        throw new BadRequestException(
          'Sub category does not belong to the selected verification type',
        );
      }
    }

    let row = await this.configRepo.findOne({ where: { clientId } });
    if (!row) {
      row = this.configRepo.create({ clientId });
    }
    row.monthlyServerCost = money(dto.monthlyServerCost);
    row.monthlySmsCost = money(dto.monthlySmsCost);
    row.petrolCostPerKm = money(dto.petrolCostPerKm);
    row.currency = (dto.currency || 'INR').trim().toUpperCase() || 'INR';
    row.taxes = (dto.taxes ?? []).map((t) => ({
      taxId: t.taxId,
      ratePercent: num(t.ratePercent),
    }));
    row.verificationPrices = (dto.verificationPrices ?? []).map((p) => ({
      verificationTypeId: p.verificationTypeId,
      verificationSubCategoryId: p.verificationSubCategoryId,
      amount: money(p.amount),
    }));
    row.notes = dto.notes?.trim() || null;
    row.updatedBy = updatedBy ?? null;

    await this.configRepo.save(row);
    return this.getPricing(clientId);
  }

  async findConfig(clientId: string): Promise<ClientBillingConfig | null> {
    return this.configRepo.findOne({ where: { clientId } });
  }
}
