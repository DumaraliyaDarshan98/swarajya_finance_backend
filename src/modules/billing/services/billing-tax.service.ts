import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { BillingTax } from '../entities/billing-tax.entity';
import {
  CreateBillingTaxDto,
  UpdateBillingTaxDto,
  UpdateBillingTaxFlagsDto,
} from '../dto/billing-tax.dto';

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

@Injectable()
export class BillingTaxService {
  constructor(
    @InjectRepository(BillingTax)
    private readonly repo: Repository<BillingTax>,
  ) {}

  async list(options?: { activeOnly?: boolean }) {
    const where = options?.activeOnly ? { isActive: true } : undefined;
    const items = await this.repo.find({ where, order: { name: 'ASC' } });
    const all = options?.activeOnly
      ? await this.repo.find({ select: { id: true, isActive: true } as any })
      : items;
    return {
      code: HttpStatus.OK,
      message: 'Taxes loaded',
      data: {
        items: items.map((t) => ({ ...t, ratePercent: num(t.ratePercent) })),
        stats: {
          total: all.length,
          active: all.filter((d) => d.isActive).length,
          inactive: all.filter((d) => !d.isActive).length,
        },
      },
    };
  }

  async listActiveOptions(): Promise<
    APIResponseInterface<Array<{ id: string; name: string; ratePercent: number }>>
  > {
    const rows = await this.repo.find({
      where: { isActive: true },
      order: { name: 'ASC' },
      select: { id: true, name: true, ratePercent: true },
    });
    return {
      code: HttpStatus.OK,
      message: 'Active taxes loaded',
      data: rows.map((r) => ({
        id: r.id,
        name: r.name,
        ratePercent: num(r.ratePercent),
      })),
    };
  }

  async create(dto: CreateBillingTaxDto) {
    const name = dto.name.trim();
    const clash = await this.repo
      .createQueryBuilder('t')
      .where('LOWER(t.name) = LOWER(:name)', { name })
      .getOne();
    if (clash) throw new ConflictException(`Tax "${name}" already exists`);
    const row = this.repo.create({
      name,
      ratePercent: dto.ratePercent,
      description: dto.description?.trim() || null,
      isActive: dto.isActive ?? true,
    });
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.CREATED,
      message: 'Tax created',
      data: { ...saved, ratePercent: num(saved.ratePercent) },
    };
  }

  async update(id: string, dto: UpdateBillingTaxDto) {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Tax not found');
    if (dto.name !== undefined) {
      const next = dto.name.trim();
      if (next.toLowerCase() !== row.name.toLowerCase()) {
        const clash = await this.repo
          .createQueryBuilder('t')
          .where('LOWER(t.name) = LOWER(:name)', { name: next })
          .getOne();
        if (clash) throw new ConflictException(`Tax "${next}" already exists`);
      }
      row.name = next;
    }
    if (dto.ratePercent !== undefined) row.ratePercent = dto.ratePercent;
    if (dto.description !== undefined) {
      row.description = dto.description?.trim() || null;
    }
    if (dto.isActive !== undefined) row.isActive = dto.isActive;
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.OK,
      message: 'Tax updated',
      data: { ...saved, ratePercent: num(saved.ratePercent) },
    };
  }

  async updateFlags(id: string, dto: UpdateBillingTaxFlagsDto) {
    if (dto.isActive === undefined) {
      throw new BadRequestException('Provide isActive');
    }
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Tax not found');
    row.isActive = dto.isActive;
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.OK,
      message: 'Tax flags updated',
      data: { ...saved, ratePercent: num(saved.ratePercent) },
    };
  }

  async remove(id: string) {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Tax not found');
    await this.repo.remove(row);
    return {
      code: HttpStatus.OK,
      message: 'Tax deleted',
      data: { id },
    };
  }
}
