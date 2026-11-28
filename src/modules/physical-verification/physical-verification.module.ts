import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PhysicalVerification } from './entities/physical-verification.entity';
import { PhysicalVerificationVisit } from './entities/physical-verification-visit.entity';
import { PhysicalLog } from './entities/physical-log.entity';
import { PhysicalFormTemplate } from './entities/physical-form-template.entity';
import { PhysicalVerificationService } from './services/physical-verification.service';
import { PhysicalVerificationVisitService } from './services/physical-verification-visit.service';
import { PhysicalFormTemplateService } from './services/physical-form-template.service';
import { PhysicalVerificationController } from './controllers/physical-verification.controller';
import { PhysicalVerificationFilesController } from './controllers/physical-verification-files.controller';
import { PhysicalFormTemplateController } from './controllers/physical-form-template.controller';
import { User } from '../user/entities/user.entity';
import { FieldAssistant } from '../field-assistance/entities/field-assistant.entity';
import { FieldAgentWalletModule } from '../field-agent-wallet/field-agent-wallet.module';
import { TelephonyModule } from '../telephony/telephony.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PhysicalVerification,
      PhysicalVerificationVisit,
      PhysicalLog,
      PhysicalFormTemplate,
      User,
      FieldAssistant,
    ]),
    FieldAgentWalletModule,
    TelephonyModule,
  ],
  controllers: [
    PhysicalVerificationFilesController,
    PhysicalVerificationController,
    PhysicalFormTemplateController,
  ],
  providers: [
    PhysicalVerificationService,
    PhysicalVerificationVisitService,
    PhysicalFormTemplateService,
  ],
  exports: [
    PhysicalVerificationService,
    PhysicalVerificationVisitService,
    PhysicalFormTemplateService,
  ],
})
export class PhysicalVerificationModule {}
