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
import { PhysicalProduct } from '../entities/physical-product.entity';
import {
  CreatePhysicalProductDto,
  UpdatePhysicalProductDto,
  UpdatePhysicalProductFlagsDto,
} from '../dto/physical-product.dto';

export type PhysicalProductOption = { id: string; name: string };

export type PhysicalProductsListPayload = {
  items: PhysicalProduct[];
  stats: { total: number; active: number; inactive: number };
};

@Injectable()
export class PhysicalProductsService {
  constructor(
    @InjectRepository(PhysicalProduct)
    private readonly repo: Repository<PhysicalProduct>,
  ) {}

  async list(options?: {
    activeOnly?: boolean;
  }): Promise<APIResponseInterface<PhysicalProductsListPayload>> {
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
      message: 'Products loaded',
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

  async listActiveOptions(): Promise<APIResponseInterface<PhysicalProductOption[]>> {
    const rows = await this.repo.find({
      where: { isActive: true },
      order: { name: 'ASC' },
      select: { id: true, name: true },
    });
    return {
      code: HttpStatus.OK,
      message: 'Active products loaded',
      data: rows,
    };
  }

  async getOne(id: string): Promise<APIResponseInterface<PhysicalProduct>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Product not found');
    return {
      code: HttpStatus.OK,
      message: 'Product loaded',
      data: row,
    };
  }

  async create(
    dto: CreatePhysicalProductDto,
  ): Promise<APIResponseInterface<PhysicalProduct>> {
    const name = dto.name.trim();
    const clash = await this.repo
      .createQueryBuilder('p')
      .where('LOWER(p.name) = LOWER(:name)', { name })
      .getOne();
    if (clash) {
      throw new ConflictException(`Product "${name}" already exists`);
    }

    const row = this.repo.create({
      name,
      description: dto.description?.trim() || null,
      isActive: dto.isActive ?? true,
    });
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.CREATED,
      message: 'Product created',
      data: saved,
    };
  }

  async update(
    id: string,
    dto: UpdatePhysicalProductDto,
  ): Promise<APIResponseInterface<PhysicalProduct>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Product not found');

    if (dto.name !== undefined) {
      const next = dto.name.trim();
      if (next.toLowerCase() !== row.name.toLowerCase()) {
        const clash = await this.repo
          .createQueryBuilder('p')
          .where('LOWER(p.name) = LOWER(:name)', { name: next })
          .getOne();
        if (clash) {
          throw new ConflictException(`Product "${next}" already exists`);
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
      message: 'Product updated',
      data: saved,
    };
  }

  async updateFlags(
    id: string,
    dto: UpdatePhysicalProductFlagsDto,
  ): Promise<APIResponseInterface<PhysicalProduct>> {
    if (dto.isActive === undefined) {
      throw new BadRequestException('Provide isActive');
    }
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Product not found');
    row.isActive = dto.isActive;
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.OK,
      message: 'Product flags updated',
      data: saved,
    };
  }

  async remove(id: string): Promise<APIResponseInterface<{ id: string }>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Product not found');
    await this.repo.remove(row);
    return {
      code: HttpStatus.OK,
      message: 'Product deleted',
      data: { id },
    };
  }
}