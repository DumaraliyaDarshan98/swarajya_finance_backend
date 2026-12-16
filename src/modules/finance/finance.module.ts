import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClientInvoice } from './entities/client-invoice.entity';
import { InvoiceLineItem } from './entities/invoice-line-item.entity';
import { InvoicePayment } from './entities/invoice-payment.entity';
import { BusinessExpense } from './entities/business-expense.entity';
import { SalaryPayable } from './entities/salary-payable.entity';
import { SalaryPayment } from './entities/salary-payment.entity';
import { SalaryPaymentAudit } from './entities/salary-payment-audit.entity';
import { PhysicalVerificationMis } from '../physical-verification/entities/physical-verification-mis.entity';
import { PhysicalVerification } from '../physical-verification/entities/physical-verification.entity';
import { Client } from '../client/entities/client.entity';
import { ClientBillingConfig } from '../billing/entities/client-billing-config.entity';
import { User } from '../user/entities/user.entity';
import { FieldAssistant } from '../field-assistance/entities/field-assistant.entity';
import { FieldAgentWithdrawalRequest } from '../field-agent-wallet/entities/field-agent-withdrawal-request.entity';
import { InternalUserAttendance } from '../internal-user-attendance/entities/internal-user-attendance.entity';
import { MailModule } from '../mail/mail.module';
import { PayrollPolicyModule } from '../payroll-policy/payroll-policy.module';
import { InvoiceService } from './services/invoice.service';
import { RevenueService } from './services/revenue.service';
import { ExpenseService } from './services/expense.service';
import { SalaryPaymentService } from './services/salary-payment.service';
import { FinanceAdminController } from './controllers/finance-admin.controller';
import { FinanceClientController } from './controllers/finance-client.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ClientInvoice,
      InvoiceLineItem,
      InvoicePayment,
      BusinessExpense,
      SalaryPayable,
      SalaryPayment,
      SalaryPaymentAudit,
      PhysicalVerificationMis,
      PhysicalVerification,
      Client,
      ClientBillingConfig,
      User,
      FieldAssistant,
      FieldAgentWithdrawalRequest,
      InternalUserAttendance,
    ]),
    MailModule,
    PayrollPolicyModule,
  ],
  controllers: [FinanceAdminController, FinanceClientController],
  providers: [
    InvoiceService,
    RevenueService,
    ExpenseService,
    SalaryPaymentService,
  ],
  exports: [
    InvoiceService,
    RevenueService,
    ExpenseService,
    SalaryPaymentService,
  ],
})
export class FinanceModule {}
