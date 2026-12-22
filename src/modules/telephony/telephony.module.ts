import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PhysicalVerificationCall } from './entities/physical-verification-call.entity';
import { CallingConfiguration } from './entities/calling-configuration.entity';
import { CallQuestionnaire } from './entities/call-questionnaire.entity';
import { CallQuestion } from './entities/call-question.entity';
import { CallQuestionTranslation } from './entities/call-question-translation.entity';
import { CallQuestionOption } from './entities/call-question-option.entity';
import { CallSession } from './entities/call-session.entity';
import { CallResponse } from './entities/call-response.entity';
import { CallRecording } from './entities/call-recording.entity';
import { CallWebhookEvent } from './entities/call-webhook-event.entity';
import { CallingConsent } from './entities/calling-consent.entity';
import { CaseStatusEvent } from './entities/case-status-event.entity';
import { PhysicalVerification } from '../physical-verification/entities/physical-verification.entity';
import { PhysicalLog } from '../physical-verification/entities/physical-log.entity';
import { PhysicalVerificationVisit } from '../physical-verification/entities/physical-verification-visit.entity';
import { PhysicalVerificationType } from '../physical-masters/entities/physical-verification-type.entity';
import { PhysicalVerificationSubCategory } from '../physical-masters/entities/physical-verification-sub-category.entity';
import { User } from '../user/entities/user.entity';
import { TelephonyService } from './telephony.service';
import { ExotelProvider } from './providers/exotel.provider';
import { PlivoProvider } from './providers/plivo.provider';
import { TelephonyProviderRegistry } from './providers/telephony-provider.registry';
import { ExotelController } from './controllers/exotel.controller';
import { PlivoController } from './controllers/plivo.controller';
import { CustomerCallingController } from './controllers/customer-calling.controller';
import { CallingPermissionGuard } from './calling/calling-permissions';
import { CallingAccessService } from './services/calling-access.service';
import { CallLogService } from './services/call-log.service';
import { CallingConfigurationService } from './services/calling-configuration.service';
import { CallQuestionnaireService } from './services/call-questionnaire.service';
import { CallPromptService } from './services/call-prompt.service';
import { CallingConsentService } from './services/calling-consent.service';
import { CallOrchestratorService } from './services/call-orchestrator.service';
import { CaseStatusEventsService } from './services/case-status-events.service';
import { CallRecordingStorageService } from './services/call-recording-storage.service';
import { PlivoWebhookService } from './services/plivo-webhook.service';
import { CallingWorkerService } from './services/calling-worker.service';
import { CallingReportsService } from './services/calling-reports.service';
import { ProviderSettingsService } from './services/provider-settings.service';
import { PhysicalVerificationStatusSubscriber } from './subscribers/physical-verification-status.subscriber';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PhysicalVerificationCall,
      CallingConfiguration,
      CallQuestionnaire,
      CallQuestion,
      CallQuestionTranslation,
      CallQuestionOption,
      CallSession,
      CallResponse,
      CallRecording,
      CallWebhookEvent,
      CallingConsent,
      CaseStatusEvent,
      PhysicalVerification,
      PhysicalLog,
      PhysicalVerificationVisit,
      PhysicalVerificationType,
      PhysicalVerificationSubCategory,
      User,
    ]),
  ],
  controllers: [ExotelController, PlivoController, CustomerCallingController],
  providers: [
    TelephonyService,
    ExotelProvider,
    PlivoProvider,
    TelephonyProviderRegistry,
    CallingPermissionGuard,
    CallingAccessService,
    CallLogService,
    CallingConfigurationService,
    CallQuestionnaireService,
    CallPromptService,
    CallingConsentService,
    CallOrchestratorService,
    CaseStatusEventsService,
    CallRecordingStorageService,
    PlivoWebhookService,
    CallingWorkerService,
    CallingReportsService,
    ProviderSettingsService,
    PhysicalVerificationStatusSubscriber,
  ],
  exports: [TelephonyService],
})
export class TelephonyModule {}
