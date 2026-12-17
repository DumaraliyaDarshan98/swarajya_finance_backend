import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { PhysicalVerificationMisService } from '../services/physical-verification-mis.service';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';
import { IsOptional, IsString } from 'class-validator';

class RejectMisDto {
  @IsOptional()
  @IsString()
  reason?: string;
}

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class PhysicalVerificationMisController {
  constructor(private readonly misService: PhysicalVerificationMisService) {}

  /** Super-admin / internal: MIS for a client */
  @Get('admin/clients/:clientId/mis')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  listForClient(
    @Param('clientId') clientId: string,
    @Query('status') status?: string,
    @Request() req?: any,
  ) {
    return this.misService.listForClient(clientId, status, req?.user);
  }

  /** Client portal: own MIS */
  @Get('mis/me')
  @Roles(Role.CLIENT_ADMIN, Role.CLIENT_USER)
  listMine(@Request() req: any, @Query('status') status?: string) {
    return this.misService.listMine(req.user, status);
  }

  @Post('mis/:id/accept')
  @Roles(Role.CLIENT_ADMIN, Role.CLIENT_USER)
  accept(@Param('id') id: string, @Request() req: any) {
    return this.misService.accept(id, req.user);
  }

  @Post('mis/:id/reject')
  @Roles(Role.CLIENT_ADMIN, Role.CLIENT_USER)
  reject(
    @Param('id') id: string,
    @Body() body: RejectMisDto,
    @Request() req: any,
  ) {
    return this.misService.reject(id, req.user, body?.reason);
  }
}
