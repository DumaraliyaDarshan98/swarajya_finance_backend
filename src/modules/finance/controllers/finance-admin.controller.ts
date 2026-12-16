import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';
import type { AuthedUser } from '../../../common/interfaces/authed-user.interface';
import { InvoiceService } from '../services/invoice.service';
import { RevenueService } from '../services/revenue.service';
import { ExpenseService } from '../services/expense.service';
import { SalaryPaymentService } from '../services/salary-payment.service';
import {
  CreateExpenseDto,
  FinancePeriodQueryDto,
  GenerateInvoiceDto,
  GenerateSalaryPayablesDto,
  RecordInvoicePaymentDto,
  RecordSalaryPaymentDto,
  SalaryPayableQueryDto,
  UpdateSalaryPayableStatusDto,
} from '../dto/finance.dto';

@Controller('admin/finance')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
export class FinanceAdminController {
  constructor(
    private readonly invoices: InvoiceService,
    private readonly revenue: RevenueService,
    private readonly expenses: ExpenseService,
    private readonly salaries: SalaryPaymentService,
  ) {}

  @Get('revenue')
  revenueMonitoring(@Query() query: FinancePeriodQueryDto) {
    return this.revenue.getMonitoring(query);
  }

  @Get('expenses')
  expenseMonitoring(@Query() query: FinancePeriodQueryDto) {
    return this.expenses.getMonitoring(query);
  }

  @Get('summary')
  overallSummary(@Query() query: FinancePeriodQueryDto) {
    return this.expenses.getOverallFinancialSummary(query);
  }

  @Post('expenses')
  createExpense(
    @Body() dto: CreateExpenseDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.expenses.createManual(dto, req.user?.sub);
  }

  @Delete('expenses/:id')
  deleteExpense(@Param('id') id: string) {
    return this.expenses.deleteManual(id);
  }

  @Get('invoices/preview')
  preview(
    @Query('clientId') clientId: string,
    @Query('year') year: string,
    @Query('month') month: string,
  ) {
    return this.invoices.previewUnbilledMis(
      clientId,
      Number(year),
      Number(month),
    );
  }

  @Post('invoices/generate')
  generate(
    @Body() dto: GenerateInvoiceDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.invoices.generate(dto, req.user?.sub);
  }

  @Get('invoices')
  listInvoices(@Query() query: FinancePeriodQueryDto) {
    return this.invoices.list(query);
  }

  @Get('invoices/:id')
  getInvoice(@Param('id') id: string) {
    return this.invoices.getOne(id);
  }

  @Get('invoices/:id/pdf')
  async downloadPdf(
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const file = await this.invoices.getPdfBuffer(id);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.send(file.buffer);
  }

  @Post('invoices/:id/payments')
  recordPayment(
    @Param('id') id: string,
    @Body() dto: RecordInvoicePaymentDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.invoices.recordPayment(id, dto, req.user?.sub);
  }

  @Post('salary-payables/generate')
  generateSalaryPayables(
    @Body() dto: GenerateSalaryPayablesDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.salaries.generate(dto, req.user?.sub);
  }

  @Get('salary-payables')
  listSalaryPayables(@Query() query: SalaryPayableQueryDto) {
    return this.salaries.list(query);
  }

  @Get('salary-payables/history')
  salaryPaymentHistory(@Query() query: SalaryPayableQueryDto) {
    return this.salaries.getHistory(query);
  }

  @Get('salary-payables/:id')
  getSalaryPayable(@Param('id') id: string) {
    return this.salaries.getOne(id);
  }

  @Post('salary-payables/:id/payments')
  recordSalaryPayment(
    @Param('id') id: string,
    @Body() dto: RecordSalaryPaymentDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.salaries.recordPayment(id, dto, req.user?.sub);
  }

  @Post('salary-payables/:id/status')
  updateSalaryStatus(
    @Param('id') id: string,
    @Body() dto: UpdateSalaryPayableStatusDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.salaries.updateStatus(id, dto, req.user?.sub);
  }

  @Post('salary-payables/:id/waive-leave-deduction')
  waiveLeaveDeduction(
    @Param('id') id: string,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.salaries.waiveLeaveDeduction(id, req.user?.sub);
  }

  @Post('salary-payables/:id/apply-leave-deduction')
  applyLeaveDeduction(
    @Param('id') id: string,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.salaries.applyLeaveDeduction(id, req.user?.sub);
  }
}
