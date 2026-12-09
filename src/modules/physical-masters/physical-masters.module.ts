import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PhysicalVerificationType } from './entities/physical-verification-type.entity';
import { PhysicalVerificationSubCategory } from './entities/physical-verification-sub-category.entity';
import { PhysicalProduct } from './entities/physical-product.entity';
import { PhysicalVerificationTypesService } from './services/physical-verification-types.service';
import { PhysicalVerificationSubCategoriesService } from './services/physical-verification-sub-categories.service';
import { PhysicalProductsService } from './services/physical-products.service';
import { PhysicalMastersSeedService } from './services/physical-masters-seed.service';
import { PhysicalVerificationTypesAdminController } from './controllers/physical-verification-types-admin.controller';
import { PhysicalVerificationSubCategoriesAdminController } from './controllers/physical-verification-sub-categories-admin.controller';
import { PhysicalProductsAdminController } from './controllers/physical-products-admin.controller';
import { PhysicalMastersOptionsController } from './controllers/physical-masters-options.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PhysicalVerificationType,
      PhysicalVerificationSubCategory,
      PhysicalProduct,
    ]),
  ],
  controllers: [
    PhysicalVerificationTypesAdminController,
    PhysicalVerificationSubCategoriesAdminController,
    PhysicalProductsAdminController,
    PhysicalMastersOptionsController,
  ],
  providers: [
    PhysicalVerificationTypesService,
    PhysicalVerificationSubCategoriesService,
    PhysicalProductsService,
    PhysicalMastersSeedService,
  ],
  exports: [
    PhysicalVerificationTypesService,
    PhysicalVerificationSubCategoriesService,
    PhysicalProductsService,
  ],
})
export class PhysicalMastersModule {}