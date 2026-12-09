import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PhysicalVerificationType } from '../entities/physical-verification-type.entity';
import { PhysicalVerificationSubCategory } from '../entities/physical-verification-sub-category.entity';
import { PhysicalProduct } from '../entities/physical-product.entity';
import {
  PHYSICAL_PRODUCT_SEED,
  PHYSICAL_SUB_CATEGORY_SEED,
  PHYSICAL_VERIFICATION_TYPE_SEED,
} from '../seed/physical-masters.seed-data';

@Injectable()
export class PhysicalMastersSeedService implements OnModuleInit {
  private readonly logger = new Logger(PhysicalMastersSeedService.name);

  constructor(
    @InjectRepository(PhysicalVerificationType)
    private readonly typeRepo: Repository<PhysicalVerificationType>,
    @InjectRepository(PhysicalVerificationSubCategory)
    private readonly subRepo: Repository<PhysicalVerificationSubCategory>,
    @InjectRepository(PhysicalProduct)
    private readonly productRepo: Repository<PhysicalProduct>,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.seedIfEmpty();
    } catch (err) {
      this.logger.warn(
        `Physical masters seed skipped: ${(err as Error)?.message || err}`,
      );
    }
  }

  async seedIfEmpty(): Promise<void> {
    const typeCount = await this.typeRepo.count();
    if (typeCount > 0) return;

    this.logger.log('Seeding physical verification masters…');

    const nameToId = new Map<string, string>();
    for (const name of PHYSICAL_VERIFICATION_TYPE_SEED) {
      const row = this.typeRepo.create({
        name,
        isActive: true,
      });
      const saved = await this.typeRepo.save(row);
      nameToId.set(name, saved.id);
    }

    for (const [typeName, names] of Object.entries(PHYSICAL_SUB_CATEGORY_SEED)) {
      const typeId = nameToId.get(typeName);
      if (!typeId) continue;
      for (const name of names) {
        const row = this.subRepo.create({
          verificationTypeId: typeId,
          name,
          isActive: true,
        });
        await this.subRepo.save(row);
      }
    }

    for (const name of PHYSICAL_PRODUCT_SEED) {
      const row = this.productRepo.create({ name, isActive: true });
      await this.productRepo.save(row);
    }

    this.logger.log('Physical verification masters seeded');
  }
}
