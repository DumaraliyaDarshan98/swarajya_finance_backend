import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { Role } from '../../../common/enums/role.enum';
import { PayrollPolicyService } from '../services/payroll-policy.service';
import { LeaveBalanceService } from '../services/leave-balance.service';
import {
  AdjustLeaveBalanceDto,
  CreateCompanyHolidayDto,
  HolidayListQueryDto,
  LeaveBalanceQueryDto,
  UpdateCompanyHolidayDto,
  UpdateCompanyHolidayFlagsDto,
  UpdatePayrollConfigDto,
} from '../dto/payroll-policy.dto';

type AuthedUser = { sub?: string };

@Controller('admin/payroll-policy')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
export class PayrollPolicyAdminController {
  constructor(
    private readonly policy: PayrollPolicyService,
    private readonly leave: LeaveBalanceService,
  ) {}

  @Get('config')
  @RequirePermissions('SETTINGS', 'VIEW', 'LIST')
  getConfig() {
    return this.policy.getConfigResponse();
  }

  @Put('config')
  @RequirePermissions('SETTINGS', 'EDIT')
  updateConfig(@Body() dto: UpdatePayrollConfigDto) {
    return this.policy.updateConfig(dto);
  }

  @Get('holidays')
  @RequirePermissions('SETTINGS', 'VIEW', 'LIST')
  listHolidays(@Query() query: HolidayListQueryDto) {
    return this.policy.listHolidays({
      year: query.year,
      activeOnly: query.activeOnly === 'true' || query.activeOnly === '1',
    });
  }

  @Get('holidays/:id')
  @RequirePermissions('SETTINGS', 'VIEW', 'LIST')
  getHoliday(@Param('id') id: string) {
    return this.policy.getHoliday(id);
  }

  @Post('holidays')
  @RequirePermissions('SETTINGS', 'ADD', 'EDIT')
  createHoliday(@Body() dto: CreateCompanyHolidayDto) {
    return this.policy.createHoliday(dto);
  }

  @Put('holidays/:id')
  @RequirePermissions('SETTINGS', 'EDIT')
  updateHoliday(@Param('id') id: string, @Body() dto: UpdateCompanyHolidayDto) {
    return this.policy.updateHoliday(id, dto);
  }

  @Patch('holidays/:id/flags')
  @RequirePermissions('SETTINGS', 'EDIT')
  updateHolidayFlags(
    @Param('id') id: string,
    @Body() dto: UpdateCompanyHolidayFlagsDto,
  ) {
    return this.policy.updateHolidayFlags(id, dto);
  }

  @Delete('holidays/:id')
  @RequirePermissions('SETTINGS', 'DELETE', 'EDIT')
  removeHoliday(@Param('id') id: string) {
    return this.policy.removeHoliday(id);
  }

  @Get('leave-balances')
  @RequirePermissions('SETTINGS', 'VIEW', 'LIST')
  listLeaveBalances(@Query() query: LeaveBalanceQueryDto) {
    return this.leave.listBalances({
      year: query.year,
      userId: query.userId,
    });
  }

  @Get('leave-ledger/:userId')
  @RequirePermissions('SETTINGS', 'VIEW', 'LIST')
  listLeaveLedger(
    @Param('userId') userId: string,
    @Query('year') year?: string,
  ) {
    return this.leave.listLedger({
      userId,
      year: year ? Number(year) : undefined,
    });
  }

  @Post('leave-balances/adjust')
  @RequirePermissions('SETTINGS', 'EDIT')
  adjustLeave(
    @Body() dto: AdjustLeaveBalanceDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.leave.adjustBalance(dto, req.user?.sub);
  }
}
