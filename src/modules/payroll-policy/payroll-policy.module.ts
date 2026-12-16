import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SuperAdminSettings } from '../super-admin-settings/entities/super-admin-settings.entity';
import { User } from '../user/entities/user.entity';
import { InternalUserAttendanceModule } from '../internal-user-attendance/internal-user-attendance.module';
import { CompanyHoliday } from './entities/company-holiday.entity';
import { EmployeeLeaveBalance } from './entities/employee-leave-balance.entity';
import { EmployeeLeaveLedger } from './entities/employee-leave-ledger.entity';
import { EmployeeLeaveRequest } from './entities/employee-leave-request.entity';
import { PayrollPolicyService } from './services/payroll-policy.service';
import { LeaveBalanceService } from './services/leave-balance.service';
import { LeaveRequestService } from './services/leave-request.service';
import { PayrollPolicyAdminController } from './controllers/payroll-policy-admin.controller';
import { LeaveRequestMeController } from './controllers/leave-request-me.controller';
import { LeaveRequestAdminController } from './controllers/leave-request-admin.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SuperAdminSettings,
      CompanyHoliday,
      EmployeeLeaveBalance,
      EmployeeLeaveLedger,
      EmployeeLeaveRequest,
      User,
    ]),
    InternalUserAttendanceModule,
  ],
  controllers: [
    PayrollPolicyAdminController,
    LeaveRequestMeController,
    LeaveRequestAdminController,
  ],
  providers: [PayrollPolicyService, LeaveBalanceService, LeaveRequestService],
  exports: [PayrollPolicyService, LeaveBalanceService, LeaveRequestService],
})
export class PayrollPolicyModule {}
