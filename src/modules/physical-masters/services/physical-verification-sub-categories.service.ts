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
import { PhysicalVerificationSubCategory } from '../entities/physical-verification-sub-category.entity';
import { PhysicalVerificationType } from '../entities/physical-verification-type.entity';
import {
  CreatePhysicalVerificationSubCategoryDto,
  UpdatePhysicalVerificationSubCategoryDto,
  UpdatePhysicalVerificationSubCategoryFlagsDto,
} from '../dto/physical-verification-sub-category.dto';
export type PhysicalVerificationSubCategoryOption = {
  id: string;
  name: string;
  verificationTypeId: string;
};

export type PhysicalVerificationSubCategoriesListPayload = {
  items: PhysicalVerificationSubCategory[];
  stats: { total: number; active: number; inactive: number };
};

@Injectable()
export class PhysicalVerificationSubCategoriesService {
  constructor(
    @InjectRepository(PhysicalVerificationSubCategory)
    private readonly repo: Repository<PhysicalVerificationSubCategory>,
    @InjectRepository(PhysicalVerificationType)
    private readonly typeRepo: Repository<PhysicalVerificationType>,
  ) {}

  async list(options?: {
    activeOnly?: boolean;
    verificationTypeId?: string;
  }): Promise<APIResponseInterface<PhysicalVerificationSubCategoriesListPayload>> {
    const qb = this.repo
      .createQueryBuilder('s')
      .leftJoinAndSelect('s.verificationType', 'vt')
      .orderBy('vt.name', 'ASC')
      .addOrderBy('s.name', 'ASC');

    if (options?.activeOnly) {
      qb.andWhere('s.is_active = :active', { active: true });
    }
    if (options?.verificationTypeId) {
      qb.andWhere('s.verification_type_id = :typeId', {
        typeId: options.verificationTypeId,
      });
    }

    const items = await qb.getMany();
    const allForStats = options?.activeOnly
      ? await this.repo.find({
          where: options.verificationTypeId
            ? { verificationTypeId: options.verificationTypeId }
            : {},
          select: { id: true, isActive: true } as any,
        })
      : items;

    return {
      code: HttpStatus.OK,
      message: 'Sub categories loaded',
      data: {
        items,
        stats: {
          total: allForStats.length,
          active: allForStats.filter((d) => d.isActive).length,
          inactive: allForStats.filter((d) => !d.isActive).length,
        },
      },
    };
  }

  async listActiveOptions(query: {
    verificationTypeId?: string;
  }): Promise<APIResponseInterface<PhysicalVerificationSubCategoryOption[]>> {
    const verificationTypeId = query.verificationTypeId?.trim();

    const where: Record<string, unknown> = { isActive: true };
    if (verificationTypeId) where.verificationTypeId = verificationTypeId;

    const rows = await this.repo.find({
      where,
      order: { name: 'ASC' },
      select: { id: true, name: true, verificationTypeId: true },
    });
    return {
      code: HttpStatus.OK,
      message: 'Active sub categories loaded',
      data: rows,
    };
  }

  async getOne(
    id: string,
  ): Promise<APIResponseInterface<PhysicalVerificationSubCategory>> {
    const row = await this.repo.findOne({
      where: { id },
      relations: { verificationType: true },
    });
    if (!row) throw new NotFoundException('Sub category not found');
    return {
      code: HttpStatus.OK,
      message: 'Sub category loaded',
      data: row,
    };
  }

  private async assertTypeExists(typeId: string): Promise<PhysicalVerificationType> {
    const type = await this.typeRepo.findOne({ where: { id: typeId } });
    if (!type) throw new BadRequestException('Invalid verification type');
    return type;
  }

  async create(
    dto: CreatePhysicalVerificationSubCategoryDto,
  ): Promise<APIResponseInterface<PhysicalVerificationSubCategory>> {
    await this.assertTypeExists(dto.verificationTypeId);
    const name = dto.name.trim();
    const clash = await this.repo
      .createQueryBuilder('s')
      .where('s.verification_type_id = :typeId', {
        typeId: dto.verificationTypeId,
      })
      .andWhere('LOWER(s.name) = LOWER(:name)', { name })
      .getOne();
    if (clash) {
      throw new ConflictException(
        `Sub category "${name}" already exists for this verification type`,
      );
    }

    const row = this.repo.create({
      verificationTypeId: dto.verificationTypeId,
      name,
      description: dto.description?.trim() || null,
      isActive: dto.isActive ?? true,
    });
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.CREATED,
      message: 'Sub category created',
      data: saved,
    };
  }

  async update(
    id: string,
    dto: UpdatePhysicalVerificationSubCategoryDto,
  ): Promise<APIResponseInterface<PhysicalVerificationSubCategory>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Sub category not found');

    const typeId = dto.verificationTypeId ?? row.verificationTypeId;
    if (dto.verificationTypeId !== undefined) {
      await this.assertTypeExists(dto.verificationTypeId);
      row.verificationTypeId = dto.verificationTypeId;
    }

    if (dto.name !== undefined) {
      const next = dto.name.trim();
      if (next.toLowerCase() !== row.name.toLowerCase() || typeId !== row.verificationTypeId) {
        const clash = await this.repo
          .createQueryBuilder('s')
          .where('s.verification_type_id = :typeId', { typeId })
          .andWhere('LOWER(s.name) = LOWER(:name)', { name: next })
          .andWhere('s.id != :id', { id })
          .getOne();
        if (clash) {
          throw new ConflictException(
            `Sub category "${next}" already exists for this verification type`,
          );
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
      message: 'Sub category updated',
      data: saved,
    };
  }

  async updateFlags(
    id: string,
    dto: UpdatePhysicalVerificationSubCategoryFlagsDto,
  ): Promise<APIResponseInterface<PhysicalVerificationSubCategory>> {
    if (dto.isActive === undefined) {
      throw new BadRequestException('Provide isActive');
    }
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Sub category not found');
    row.isActive = dto.isActive;
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.OK,
      message: 'Sub category flags updated',
      data: saved,
    };
  }

  async remove(id: string): Promise<APIResponseInterface<{ id: string }>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Sub category not found');
    await this.repo.remove(row);
    return {
      code: HttpStatus.OK,
      message: 'Sub category deleted',
      data: { id },
    };
  }
}