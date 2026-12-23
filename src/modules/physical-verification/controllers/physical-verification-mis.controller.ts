import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PhysicalVerificationMisService } from '../services/physical-verification-mis.service';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { Role } from '../../../common/enums/role.enum';

class RejectMisDto {
  @IsOptional()
  @IsString()
  reason?: string;
}

class MisCommentDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

class MisLineEditDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unitRate?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount: number;
}

class EditMisDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => MisLineEditDto)
  lines: MisLineEditDto[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class PhysicalVerificationMisController {
  constructor(private readonly misService: PhysicalVerificationMisService) {}

  /** Super-admin / internal (Client Management access): MIS for a client */
  @Get('admin/clients/:clientId/mis')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('CLIENT_MANAGEMENT', 'VIEW', 'LIST')
  listForClient(
    @Param('clientId') clientId: string,
    @Query('status') status?: string,
    @Request() req?: any,
  ) {
    return this.misService.listForClient(clientId, status, req?.user);
  }

  /** Platform: edit amounts — the client must approve again. */
  @Patch('admin/mis/:id')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('CLIENT_MANAGEMENT', 'EDIT')
  edit(@Param('id') id: string, @Body() body: EditMisDto, @Request() req: any) {
    return this.misService.platformEdit(id, req.user, body?.lines, body?.comment);
  }

  /** Platform: reply to a client rejection and send back for approval. */
  @Post('admin/mis/:id/resend')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('CLIENT_MANAGEMENT', 'EDIT')
  resend(@Param('id') id: string, @Body() body: MisCommentDto, @Request() req: any) {
    return this.misService.resend(id, req.user, body?.comment);
  }

  /** Platform: agree with the client rejection (final). */
  @Post('admin/mis/:id/confirm-rejection')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('CLIENT_MANAGEMENT', 'EDIT')
  confirmRejection(@Param('id') id: string, @Body() body: MisCommentDto, @Request() req: any) {
    return this.misService.confirmRejection(id, req.user, body?.comment);
  }

  @Post('admin/mis/:id/comment')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('CLIENT_MANAGEMENT', 'EDIT')
  platformComment(@Param('id') id: string, @Body() body: MisCommentDto, @Request() req: any) {
    return this.misService.platformComment(id, req.user, body?.comment);
  }

  /** Client portal: own MIS */
  @Get('mis/me')
  @Roles(Role.CLIENT_ADMIN, Role.CLIENT_USER)
  listMine(@Request() req: any, @Query('status') status?: string) {
    return this.misService.listMine(req.user, status);
  }

  @Post('mis/:id/accept')
  @Roles(Role.CLIENT_ADMIN, Role.CLIENT_USER)
  accept(@Param('id') id: string, @Body() body: MisCommentDto, @Request() req: any) {
    return this.misService.accept(id, req.user, body?.comment);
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

  @Post('mis/:id/comment')
  @Roles(Role.CLIENT_ADMIN, Role.CLIENT_USER)
  clientComment(@Param('id') id: string, @Body() body: MisCommentDto, @Request() req: any) {
    return this.misService.clientComment(id, req.user, body?.comment);
  }
}
