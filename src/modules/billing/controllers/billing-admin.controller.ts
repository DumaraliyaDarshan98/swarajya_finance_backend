import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';
import { BillingService } from '../services/billing.service';
import { BillingTaxService } from '../services/billing-tax.service';
import { ClientBillingPricingService } from '../services/client-billing-pricing.service';
import { BillingPeriodQueryDto, UpdateBillingRatesDto } from '../dto/billing.dto';
import { UpsertClientBillingPricingDto } from '../dto/client-billing-pricing.dto';
import type { AuthedUser } from '../../../common/interfaces/authed-user.interface';

@Controller('admin/billing')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
export class BillingAdminController {
  constructor(
    private readonly billing: BillingService,
    private readonly taxes: BillingTaxService,
    private readonly clientPricing: ClientBillingPricingService,
  ) {}

  @Get('tax-options')
  taxOptions() {
    return this.taxes.listActiveOptions();
  }

  @Get('clients/:clientId/pricing')
  getClientPricing(@Param('clientId') clientId: string) {
    return this.clientPricing.getPricing(clientId);
  }

  @Put('clients/:clientId/pricing')
  saveClientPricing(
    @Param('clientId') clientId: string,
    @Body() dto: UpsertClientBillingPricingDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.clientPricing.savePricing(clientId, dto, req.user?.sub);
  }

  @Get('rates')
  getRates() {
    return this.billing.getRates();
  }

  /** Full price-sheet history with effective periods. */
  @Get('rates/history')
  getRateHistory() {
    return this.billing.getRateHistory();
  }

  @Put('rates')
  saveRates(@Body() dto: UpdateBillingRatesDto, @Req() req: { user?: AuthedUser }) {
    return this.billing.saveRates(dto, req.user?.sub);
  }

  @Get('clients/summary')
  clientSummaries(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
  ) {
    return this.billing.listClientSummaries({
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
      search,
    });
  }

  @Get('clients/month-totals')
  monthTotals(@Query('clientIds') clientIds?: string) {
    const ids = String(clientIds || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return this.billing.getCurrentMonthTotalsMap(ids);
  }

  @Get('clients/:clientId/bill')
  clientBill(@Param('clientId') clientId: string, @Query() query: BillingPeriodQueryDto) {
    return this.billing.getClientBill(clientId, query.from, query.to);
  }

  @Get('clients/:clientId/history')
  clientHistory(@Param('clientId') clientId: string) {
    return this.billing.getClientBillHistory(clientId);
  }
}
