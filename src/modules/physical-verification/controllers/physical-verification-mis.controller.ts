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
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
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

  /** Document count for the line (amount = rate × count when amount is not sent). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  quantity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount?: number;
}

class CreateMisDto {
  @IsString()
  @IsNotEmpty()
  physicalVerificationId: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MisLineEditDto)
  lines?: MisLineEditDto[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

class ManualMisLineDto extends MisLineEditDto {
  @IsString()
  @IsNotEmpty()
  verificationTypeId: string;

  @IsString()
  @IsNotEmpty()
  verificationSubCategoryId: string;
}

class CreateManualMisDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  customerName: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  requestNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  product?: string;

  @IsOptional()
  @IsString()
  closedAt?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ManualMisLineDto)
  lines: ManualMisLineDto[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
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

  /** Platform: closed cases of the client that have no MIS yet. */
  @Get('admin/clients/:clientId/mis/candidates')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  listCandidates(@Param('clientId') clientId: string, @Request() req: any) {
    return this.misService.listCandidates(clientId, req.user);
  }

  /** Platform: add MIS for a closed case (client approves it). */
  @Post('admin/clients/:clientId/mis')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  createForClient(@Param('clientId') clientId: string, @Body() body: CreateMisDto, @Request() req: any) {
    return this.misService.create(clientId, req.user, body.physicalVerificationId, body.lines, body.comment);
  }

  /** Platform: verification type / sub category options with the client's rates. */
  @Get('admin/clients/:clientId/mis/rate-card')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  rateCard(@Param('clientId') clientId: string, @Request() req: any) {
    return this.misService.rateCard(clientId, req.user);
  }

  /** Platform: add MIS entered directly, without a physical case (client approves it). */
  @Post('admin/clients/:clientId/mis/manual')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  createManualForClient(@Param('clientId') clientId: string, @Body() body: CreateManualMisDto, @Request() req: any) {
    return this.misService.createManual(clientId, req.user, body);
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

  @Get('mis/me/candidates')
  @Roles(Role.CLIENT_ADMIN, Role.CLIENT_USER)
  listMyCandidates(@Request() req: any) {
    return this.misService.listMyCandidates(req.user);
  }

  /** Client portal: add MIS for a closed case (approved by the client on creation). */
  @Post('mis/me')
  @Roles(Role.CLIENT_ADMIN, Role.CLIENT_USER)
  createMine(@Body() body: CreateMisDto, @Request() req: any) {
    return this.misService.createMine(req.user, body.physicalVerificationId, body.lines, body.comment);
  }

  @Get('mis/me/rate-card')
  @Roles(Role.CLIENT_ADMIN, Role.CLIENT_USER)
  myRateCard(@Request() req: any) {
    return this.misService.myRateCard(req.user);
  }

  /** Client portal: add MIS entered directly (approved on creation, billing-setup rates). */
  @Post('mis/me/manual')
  @Roles(Role.CLIENT_ADMIN, Role.CLIENT_USER)
  createMineManual(@Body() body: CreateManualMisDto, @Request() req: any) {
    return this.misService.createMineManual(req.user, body);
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
