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
import { PhysicalVerificationType } from '../entities/physical-verification-type.entity';
import {
  CreatePhysicalVerificationTypeDto,
  UpdatePhysicalVerificationTypeDto,
  UpdatePhysicalVerificationTypeFlagsDto,
} from '../dto/physical-verification-type.dto';

export type PhysicalVerificationTypeOption = {
  id: string;
  name: string;
};

export type PhysicalVerificationTypesListPayload = {
  items: PhysicalVerificationType[];
  stats: { total: number; active: number; inactive: number };
};

@Injectable()
export class PhysicalVerificationTypesService {
  constructor(
    @InjectRepository(PhysicalVerificationType)
    private readonly repo: Repository<PhysicalVerificationType>,
  ) {}

  async list(options?: {
    activeOnly?: boolean;
  }): Promise<APIResponseInterface<PhysicalVerificationTypesListPayload>> {
    const where = options?.activeOnly ? { isActive: true } : undefined;
    const items = await this.repo.find({
      where,
      order: { name: 'ASC' },
    });
    const all = options?.activeOnly
      ? await this.repo.find({ select: { id: true, isActive: true } as any })
      : items;

    return {
      code: HttpStatus.OK,
      message: 'Verification types loaded',
      data: {
        items,
        stats: {
          total: all.length,
          active: all.filter((d) => d.isActive).length,
          inactive: all.filter((d) => !d.isActive).length,
        },
      },
    };
  }

  async listActiveOptions(): Promise<
    APIResponseInterface<PhysicalVerificationTypeOption[]>
  > {
    const rows = await this.repo.find({
      where: { isActive: true },
      order: { name: 'ASC' },
      select: { id: true, name: true },
    });
    return {
      code: HttpStatus.OK,
      message: 'Active verification types loaded',
      data: rows,
    };
  }

  async getOne(id: string): Promise<APIResponseInterface<PhysicalVerificationType>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Verification type not found');
    return {
      code: HttpStatus.OK,
      message: 'Verification type loaded',
      data: row,
    };
  }

  async findById(id: string): Promise<PhysicalVerificationType | null> {
    const trimmed = id?.trim();
    if (!trimmed) return null;
    return this.repo.findOne({ where: { id: trimmed } });
  }

  /** True when the stored value is an FI type id or a legacy FI code/name. */
  async isFiType(value?: string | null): Promise<boolean> {
    const raw = value?.trim();
    if (!raw) return false;
    if (raw === 'FI' || /^FI\b/i.test(raw)) return true;
    const row = await this.findById(raw);
    return !!row && /^FI\b/i.test(row.name);
  }

  async create(
    dto: CreatePhysicalVerificationTypeDto,
  ): Promise<APIResponseInterface<PhysicalVerificationType>> {
    const name = dto.name.trim();
    const clash = await this.repo
      .createQueryBuilder('t')
      .where('LOWER(t.name) = LOWER(:name)', { name })
      .getOne();
    if (clash) {
      throw new ConflictException(`Verification type "${name}" already exists`);
    }

    const row = this.repo.create({
      name,
      description: dto.description?.trim() || null,
      isActive: dto.isActive ?? true,
    });
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.CREATED,
      message: 'Verification type created',
      data: saved,
    };
  }

  async update(
    id: string,
    dto: UpdatePhysicalVerificationTypeDto,
  ): Promise<APIResponseInterface<PhysicalVerificationType>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Verification type not found');

    if (dto.name !== undefined) {
      const next = dto.name.trim();
      if (next.toLowerCase() !== row.name.toLowerCase()) {
        const clash = await this.repo
          .createQueryBuilder('t')
          .where('LOWER(t.name) = LOWER(:name)', { name: next })
          .getOne();
        if (clash) {
          throw new ConflictException(`Verification type "${next}" already exists`);
        }
      }
      row.name = next;
    }
    if (dto.description !== undefined) {
      row.description = dto.description?.trim() || null;
    }
    if (dto.isActive !== undefined) row.isActive = dto.isActive;

    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.OK,
      message: 'Verification type updated',
      data: saved,
    };
  }

  async updateFlags(
    id: string,
    dto: UpdatePhysicalVerificationTypeFlagsDto,
  ): Promise<APIResponseInterface<PhysicalVerificationType>> {
    if (dto.isActive === undefined) {
      throw new BadRequestException('Provide isActive');
    }
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Verification type not found');
    row.isActive = dto.isActive;
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.OK,
      message: 'Verification type flags updated',
      data: saved,
    };
  }

  async remove(id: string): Promise<APIResponseInterface<{ id: string }>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Verification type not found');
    await this.repo.remove(row);
    return {
      code: HttpStatus.OK,
      message: 'Verification type deleted',
      data: { id },
    };
  }
}
