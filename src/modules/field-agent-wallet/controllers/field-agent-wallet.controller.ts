import { Controller, Get, Param, Patch, Put, Post, Body, Query, Request, UseGuards } from '@nestjs/common';
import { FieldAgentWalletService } from '../services/field-agent-wallet.service';
import { ListWalletTransactionsQueryDto } from '../dto/list-wallet-transactions-query.dto';
import { CreateWithdrawalDto } from '../dto/create-withdrawal.dto';
import { ListWithdrawalsQueryDto } from '../dto/list-withdrawals-query.dto';
import { ReviewWithdrawalDto } from '../dto/review-withdrawal.dto';
import { UpdatePayoutSettingsDto } from '../dto/update-payout-settings.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { Role } from '../../../common/enums/role.enum';

type AuthedReq = { user: { role: Role; clientId?: string; sub?: string } };

@Controller('field-agent-wallet')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class FieldAgentWalletController {
  constructor(private readonly service: FieldAgentWalletService) {}

  @Get('payout-settings')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.FIELD_AGENT)
  @RequirePermissions('FIELD_AGENT', 'VIEW', 'LIST')
  getPayoutSettings(@Request() req: AuthedReq) {
    return this.service.getPayoutSettings(req.user);
  }

  @Put('admin/payout-settings')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('FIELD_AGENT', 'EDIT')
  updatePayoutSettings(@Body() dto: UpdatePayoutSettingsDto, @Request() req: AuthedReq) {
    return this.service.updatePayoutSettings(dto, req.user);
  }

  @Get('me/summary')
  @Roles(Role.FIELD_AGENT)
  getMySummary(@Request() req: AuthedReq) {
    return this.service.getMySummary(req.user);
  }

  @Get('me/dashboard')
  @Roles(Role.FIELD_AGENT)
  getMyDashboard(@Request() req: AuthedReq) {
    return this.service.getMyDashboard(req.user);
  }

  @Get('me/transactions')
  @Roles(Role.FIELD_AGENT)
  listMyTransactions(@Query() query: ListWalletTransactionsQueryDto, @Request() req: AuthedReq) {
    return this.service.listTransactions(query, req.user);
  }

  @Get('me/withdraw-context')
  @Roles(Role.FIELD_AGENT)
  getMyWithdrawContext(@Request() req: AuthedReq) {
    return this.service.getMyWithdrawContext(req.user);
  }

  @Get('me/withdrawals')
  @Roles(Role.FIELD_AGENT)
  listMyWithdrawals(@Query() query: ListWithdrawalsQueryDto, @Request() req: AuthedReq) {
    return this.service.listWithdrawals(query, req.user);
  }

  @Post('me/withdrawals')
  @Roles(Role.FIELD_AGENT)
  createWithdrawal(@Body() dto: CreateWithdrawalDto, @Request() req: AuthedReq) {
    return this.service.createWithdrawal(dto, req.user);
  }

  @Get('admin/summary')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  getAdminSummary(@Request() req: AuthedReq) {
    return this.service.getAdminSummary(req.user);
  }

  @Get('admin/agents')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  listAgentOverviews(@Request() req: AuthedReq) {
    return this.service.listAgentOverviews(req.user);
  }

  @Get('admin/agents/:fieldAgentUserId')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  getAdminAgentOverview(
    @Param('fieldAgentUserId') fieldAgentUserId: string,
    @Request() req: AuthedReq,
  ) {
    return this.service.getAdminAgentOverview(fieldAgentUserId, req.user);
  }

  @Get('admin/transactions')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  listAdminTransactions(@Query() query: ListWalletTransactionsQueryDto, @Request() req: AuthedReq) {
    return this.service.listTransactions(query, req.user);
  }

  @Get('admin/withdrawals')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  listAdminWithdrawals(@Query() query: ListWithdrawalsQueryDto, @Request() req: AuthedReq) {
    return this.service.listWithdrawals(query, req.user);
  }

  @Patch('admin/withdrawals/:id/approve')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  approveWithdrawal(
    @Param('id') id: string,
    @Body() dto: ReviewWithdrawalDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.reviewWithdrawal(id, 'APPROVED', dto, req.user);
  }

  @Patch('admin/withdrawals/:id/reject')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  rejectWithdrawal(
    @Param('id') id: string,
    @Body() dto: ReviewWithdrawalDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.reviewWithdrawal(id, 'REJECTED', dto, req.user);
  }
}
