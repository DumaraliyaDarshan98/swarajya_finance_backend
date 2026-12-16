import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { OfferLetterService } from '../services/offer-letter.service';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { Role } from '../../../common/enums/role.enum';
import {
  UpdateOfferLetterPackDto,
  UpsertOfferLetterPackDto,
} from '../dto/offer-letter.dto';

@Controller('admin/offer-letter')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
@RequirePermissions('SETTINGS', 'LIST')
export class OfferLetterAdminController {
  constructor(private readonly service: OfferLetterService) {}

  @Get('roles')
  listRoles() {
    return this.service.listPlatformRolesWithPackStatus();
  }

  @Get('packs')
  listPacks() {
    return this.service.listPacks();
  }

  @Get('packs/by-role/:customRoleId')
  getByRole(@Param('customRoleId') customRoleId: string) {
    return this.service.getPackByRole(customRoleId);
  }

  @Get('packs/:id')
  getOne(@Param('id') id: string) {
    return this.service.getPack(id);
  }

  @Post('packs')
  @RequirePermissions('SETTINGS', 'ADD')
  create(@Body() dto: UpsertOfferLetterPackDto) {
    return this.service.createPack(dto);
  }

  @Post('packs/seed/:customRoleId')
  @RequirePermissions('SETTINGS', 'ADD')
  seed(@Param('customRoleId') customRoleId: string) {
    return this.service.seedDefaultsForRole(customRoleId);
  }

  @Patch('packs/:id')
  @RequirePermissions('SETTINGS', 'EDIT')
  update(@Param('id') id: string, @Body() dto: UpdateOfferLetterPackDto) {
    return this.service.updatePack(id, dto);
  }

  @Delete('packs/:id')
  @RequirePermissions('SETTINGS', 'DELETE')
  remove(@Param('id') id: string) {
    return this.service.deletePack(id);
  }
}
