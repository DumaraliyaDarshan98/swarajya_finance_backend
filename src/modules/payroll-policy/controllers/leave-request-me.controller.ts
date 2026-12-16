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
  ApplyLeaveRequestDto,
  LeaveRequestListQueryDto,
} from '../dto/leave-request.dto';

type AuthedUser = { sub?: string };

@Controller('leave-requests')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.INTERNAL_USER)
export class LeaveRequestMeController {
  constructor(private readonly leave: LeaveRequestService) {}

  @Get('me/balance')
  myBalance(
    @Req() req: { user?: AuthedUser },
    @Query('year') year?: string,
  ) {
    return this.leave.getMyBalance(
      req.user!.sub!,
      year ? Number(year) : undefined,
    );
  }

  @Get('me')
  listMine(
    @Req() req: { user?: AuthedUser },
    @Query() query: LeaveRequestListQueryDto,
  ) {
    return this.leave.listMine(req.user!.sub!, query);
  }

  @Post('me')
  apply(
    @Req() req: { user?: AuthedUser },
    @Body() dto: ApplyLeaveRequestDto,
  ) {
    return this.leave.apply(req.user!.sub!, dto);
  }

  @Post('me/:id/cancel')
  cancel(
    @Req() req: { user?: AuthedUser },
    @Param('id') id: string,
  ) {
    return this.leave.cancelMine(req.user!.sub!, id);
  }
}
