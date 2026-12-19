import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FieldAgentAttendance } from './entities/field-agent-attendance.entity';
import { FieldAssistant } from '../field-assistance/entities/field-assistant.entity';
import { FieldAssistantAddress } from '../field-assistance/entities/field-assistant-address.entity';
import { FieldAgentAttendanceService } from './services/field-agent-attendance.service';
import { FieldAgentAttendanceController } from './controllers/field-agent-attendance.controller';
import { FieldAgentAutoCheckoutSchedulerService } from './services/field-agent-auto-checkout-scheduler.service';
import { PhysicalVerificationVisit } from '../physical-verification/entities/physical-verification-visit.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      FieldAgentAttendance,
      FieldAssistant,
      FieldAssistantAddress,
      PhysicalVerificationVisit,
    ]),
  ],
  controllers: [FieldAgentAttendanceController],
  providers: [FieldAgentAttendanceService, FieldAgentAutoCheckoutSchedulerService],
  exports: [FieldAgentAttendanceService],
})
export class FieldAgentAttendanceModule {}
