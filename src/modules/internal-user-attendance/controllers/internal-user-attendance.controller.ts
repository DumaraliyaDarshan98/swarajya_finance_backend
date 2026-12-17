import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { InternalUserAttendanceService } from '../services/internal-user-attendance.service';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { Role } from '../../../common/enums/role.enum';
import {
  ListIuAttendanceQueryDto,
  ReminderResponseDto,
} from '../dto/iu-attendance.dto';

@Controller('internal-user-attendance')
@UseGuards(JwtAuthGuard, RolesGuard)
export class InternalUserAttendanceController {
  constructor(private readonly service: InternalUserAttendanceService) {}

  @Get('me/today')
  @Roles(Role.INTERNAL_USER)
  today(@Request() req: { user: { sub: string } }) {
    return this.service.getTodayStatus(req.user.sub);
  }

  @Get('me')
  @Roles(Role.INTERNAL_USER)
  listMine(
    @Request() req: { user: { sub: string } },
    @Query() query: ListIuAttendanceQueryDto,
  ) {
    return this.service.listMine(req.user.sub, query);
  }

  @Post('me/check-in')
  @Roles(Role.INTERNAL_USER)
  checkIn(@Request() req: { user: { sub: string } }) {
    return this.service.checkIn(req.user.sub, { source: 'MANUAL' });
  }

  @Post('me/check-out')
  @Roles(Role.INTERNAL_USER)
  checkOut(@Request() req: { user: { sub: string } }) {
    return this.service.checkOut(req.user.sub, {
      source: 'MANUAL',
      reason: 'MANUAL',
    });
  }

  @Post('me/reminder-response')
  @Roles(Role.INTERNAL_USER)
  reminderResponse(
    @Request() req: { user: { sub: string } },
    @Body() body: ReminderResponseDto,
  ) {
    return this.service.respondReminder(req.user.sub, body.action);
  }

  /** Lightweight heartbeat — counts as real activity when tab is visible. */
  @Post('me/heartbeat')
  @Roles(Role.INTERNAL_USER)
  async heartbeat(@Request() req: { user: { sub: string } }) {
    await this.service.touchActivity(req.user.sub, true);
    return {
      code: 200,
      message: 'Activity recorded',
      data: { ok: true, at: new Date().toISOString() },
    };
  }

  @Get('admin')
  @UseGuards(PermissionsGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('ATTENDANCE', 'VIEW', 'LIST')
  listAdmin(
    @Query() query: ListIuAttendanceQueryDto,
    @Request() req: { user: { sub: string; role: string } },
  ) {
    return this.service.listAdmin(query, req.user);
  }
}
