import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PhysicalVerification } from './entities/physical-verification.entity';
import { PhysicalVerificationVisit } from './entities/physical-verification-visit.entity';
import { PhysicalLog } from './entities/physical-log.entity';
import { PhysicalFormTemplate } from './entities/physical-form-template.entity';
import { PhysicalVerificationMis } from './entities/physical-verification-mis.entity';
import { PhysicalVerificationService } from './services/physical-verification.service';
import { PhysicalVerificationVisitService } from './services/physical-verification-visit.service';
import { PhysicalFormTemplateService } from './services/physical-form-template.service';
import { PhysicalVerificationMisService } from './services/physical-verification-mis.service';
import { PhysicalVerificationController } from './controllers/physical-verification.controller';
import { PhysicalVerificationFilesController } from './controllers/physical-verification-files.controller';
import { PhysicalFormTemplateController } from './controllers/physical-form-template.controller';
import { PhysicalVerificationMisController } from './controllers/physical-verification-mis.controller';
import { User } from '../user/entities/user.entity';
import { FieldAssistant } from '../field-assistance/entities/field-assistant.entity';
import { FieldAssistantAddress } from '../field-assistance/entities/field-assistant-address.entity';
import { FieldAgentAttendance } from '../field-agent-attendance/entities/field-agent-attendance.entity';
import { ClientBillingConfig } from '../billing/entities/client-billing-config.entity';
import { PhysicalVerificationType } from '../physical-masters/entities/physical-verification-type.entity';
import { PhysicalVerificationSubCategory } from '../physical-masters/entities/physical-verification-sub-category.entity';
import { FieldAgentWalletModule } from '../field-agent-wallet/field-agent-wallet.module';
import { TelephonyModule } from '../telephony/telephony.module';
import { VerificationModule } from '../verification/verification.module';
import { GeoModule } from '../geo/geo.module';
import { NotificationModule } from '../notification/notification.module';
import { PhysicalVerificationAutoAssignService } from './services/physical-verification-auto-assign.service';
import { FieldAgentWorkMapService } from './services/field-agent-work-map.service';
import { FieldAgentTrackingGateway } from './gateways/field-agent-tracking.gateway';
import { PhysicalNotifyService } from './services/physical-notify.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PhysicalVerification,
      PhysicalVerificationVisit,
      PhysicalLog,
      PhysicalFormTemplate,
      PhysicalVerificationMis,
      User,
      FieldAssistant,
      FieldAssistantAddress,
      FieldAgentAttendance,
      ClientBillingConfig,
      PhysicalVerificationType,
      PhysicalVerificationSubCategory,
    ]),
    FieldAgentWalletModule,
    TelephonyModule,
    VerificationModule,
    GeoModule,
    NotificationModule,
  ],
  controllers: [
    PhysicalVerificationFilesController,
    PhysicalVerificationController,
    PhysicalFormTemplateController,
    PhysicalVerificationMisController,
  ],
  providers: [
    PhysicalVerificationService,
    PhysicalVerificationVisitService,
    PhysicalFormTemplateService,
    PhysicalVerificationAutoAssignService,
    PhysicalVerificationMisService,
    FieldAgentWorkMapService,
    FieldAgentTrackingGateway,
    PhysicalNotifyService,
  ],
  exports: [
    PhysicalVerificationService,
    PhysicalVerificationVisitService,
    PhysicalFormTemplateService,
    PhysicalVerificationAutoAssignService,
    PhysicalVerificationMisService,
    FieldAgentWorkMapService,
    FieldAgentTrackingGateway,
  ],
})
export class PhysicalVerificationModule {}
