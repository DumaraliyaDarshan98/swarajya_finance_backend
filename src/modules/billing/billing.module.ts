import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingRateConfig } from './entities/billing-rate-config.entity';
import { BillingTax } from './entities/billing-tax.entity';
import { ClientBillingConfig } from './entities/client-billing-config.entity';
import { BillingService } from './services/billing.service';
import { BillingTaxService } from './services/billing-tax.service';
import { ClientBillingPricingService } from './services/client-billing-pricing.service';
import { BillingAdminController } from './controllers/billing-admin.controller';
import { BillingClientController } from './controllers/billing-client.controller';
import { BillingTaxAdminController } from './controllers/billing-tax-admin.controller';
import { Client } from '../client/entities/client.entity';
import { OcrVerification } from '../ocr-verification/entities/ocr-verification.entity';
import { DigitalVerification } from '../digital-verification/entities/digital-verification.entity';
import { PhysicalVerification } from '../physical-verification/entities/physical-verification.entity';
import { PhysicalVerificationType } from '../physical-masters/entities/physical-verification-type.entity';
import { PhysicalVerificationSubCategory } from '../physical-masters/entities/physical-verification-sub-category.entity';
import { PhysicalVerificationMis } from '../physical-verification/entities/physical-verification-mis.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      BillingRateConfig,
      BillingTax,
      ClientBillingConfig,
      Client,
      OcrVerification,
      DigitalVerification,
      PhysicalVerification,
      PhysicalVerificationType,
      PhysicalVerificationSubCategory,
      PhysicalVerificationMis,
    ]),
  ],
  controllers: [
    BillingAdminController,
    BillingClientController,
    BillingTaxAdminController,
  ],
  providers: [BillingService, BillingTaxService, ClientBillingPricingService],
  exports: [
    BillingService,
    BillingTaxService,
    ClientBillingPricingService,
    TypeOrmModule,
  ],
})
export class BillingModule {}
