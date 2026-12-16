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
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';
import { LeaveRequestService } from '../services/leave-request.service';
import {
  LeaveRequestListQueryDto,
  ReviewLeaveRequestDto,
} from '../dto/leave-request.dto';

type AuthedUser = { sub?: string };

/** Super Admin leave approvals (P0). */
@Controller('admin/leave-requests')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN)
export class LeaveRequestAdminController {
  constructor(private readonly leave: LeaveRequestService) {}

  @Get()
  list(@Query() query: LeaveRequestListQueryDto) {
    return this.leave.listAdmin(query);
  }

  @Post(':id/approve')
  approve(
    @Param('id') id: string,
    @Body() dto: ReviewLeaveRequestDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.leave.approve(id, req.user!.sub!, dto);
  }

  @Post(':id/reject')
  reject(
    @Param('id') id: string,
    @Body() dto: ReviewLeaveRequestDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.leave.reject(id, req.user!.sub!, dto);
  }
}
