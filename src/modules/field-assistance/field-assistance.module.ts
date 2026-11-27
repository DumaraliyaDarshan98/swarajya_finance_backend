import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FieldAssistanceController } from './controllers/field-assistance.controller';
import { FieldAssistancePublicController } from './controllers/field-assistance-public.controller';
import { FieldAgentPortalController } from './controllers/field-agent-portal.controller';
import { FieldAssistanceService } from './services/field-assistance.service';
import { FieldAssistant } from './entities/field-assistant.entity';
import { FieldAssistantAddress } from './entities/field-assistant-address.entity';
import { FieldAssistantEmergencyContact } from './entities/field-assistant-emergency-contact.entity';
import { FieldAssistantEducation } from './entities/field-assistant-education.entity';
import { FieldAssistantBankAccount } from './entities/field-assistant-bank-account.entity';
import { FieldAssistantFamilyMember } from './entities/field-assistant-family-member.entity';
import { FieldAssistantIdentification } from './entities/field-assistant-identification.entity';
import { FieldAssistantPreviousEmployment } from './entities/field-assistant-previous-employment.entity';
import { FieldAssistantIdSequence } from './entities/field-assistant-id-sequence.entity';
import { UserModule } from '../user/user.module';
import { MailModule } from '../mail/mail.module';
import { FieldAgentWalletModule } from '../field-agent-wallet/field-agent-wallet.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      FieldAssistant,
      FieldAssistantAddress,
      FieldAssistantEmergencyContact,
      FieldAssistantEducation,
      FieldAssistantBankAccount,
      FieldAssistantFamilyMember,
      FieldAssistantIdentification,
      FieldAssistantPreviousEmployment,
      FieldAssistantIdSequence,
    ]),
    UserModule,
    MailModule,
    FieldAgentWalletModule,
  ],
  controllers: [FieldAssistanceController, FieldAssistancePublicController, FieldAgentPortalController],
  providers: [FieldAssistanceService],
  exports: [FieldAssistanceService],
})
export class FieldAssistanceModule {}

