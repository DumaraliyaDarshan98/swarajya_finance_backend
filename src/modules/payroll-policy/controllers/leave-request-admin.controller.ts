import {
  Body,
  Controller,
  Get,
  Param,
  Post,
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
import { LeaveRequestService } from '../services/leave-request.service';
import {
  LeaveRequestListQueryDto,
  ReviewLeaveRequestDto,
} from '../dto/leave-request.dto';

type AuthedUser = { sub?: string; role?: string };

/** Leave approvals for Super Admin and managers (hierarchy-scoped). */
@Controller('admin/leave-requests')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
@RequirePermissions('LEAVE_MANAGEMENT', 'VIEW', 'LIST', 'EDIT')
export class LeaveRequestAdminController {
  constructor(private readonly leave: LeaveRequestService) {}

  @Get()
  list(
    @Query() query: LeaveRequestListQueryDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.leave.listAdmin(query, req.user);
  }

  @Post(':id/approve')
  @RequirePermissions('LEAVE_MANAGEMENT', 'EDIT')
  approve(
    @Param('id') id: string,
    @Body() dto: ReviewLeaveRequestDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.leave.approve(id, req.user!.sub!, dto);
  }

  @Post(':id/reject')
  @RequirePermissions('LEAVE_MANAGEMENT', 'EDIT')
  reject(
    @Param('id') id: string,
    @Body() dto: ReviewLeaveRequestDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.leave.reject(id, req.user!.sub!, dto);
  }
}
