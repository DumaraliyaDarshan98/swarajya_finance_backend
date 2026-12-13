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
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { Role } from '../../../common/enums/role.enum';
import { PhysicalVerificationTypesService } from '../services/physical-verification-types.service';
import {
  CreatePhysicalVerificationTypeDto,
  UpdatePhysicalVerificationTypeDto,
  UpdatePhysicalVerificationTypeFlagsDto,
} from '../dto/physical-verification-type.dto';

@Controller('admin/physical-verification-types')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
export class PhysicalVerificationTypesAdminController {
  constructor(private readonly service: PhysicalVerificationTypesService) {}

  @Get()
  @RequirePermissions('PHYSICAL_VERIFICATION_TYPE', 'VIEW', 'LIST')
  list(@Query('activeOnly') activeOnly?: string) {
    return this.service.list({
      activeOnly: activeOnly === 'true' || activeOnly === '1',
    });
  }

  @Get(':id')
  @RequirePermissions('PHYSICAL_VERIFICATION_TYPE', 'VIEW', 'LIST')
  getOne(@Param('id') id: string) {
    return this.service.getOne(id);
  }

  @Post()
  @RequirePermissions('PHYSICAL_VERIFICATION_TYPE', 'ADD')
  create(@Body() dto: CreatePhysicalVerificationTypeDto) {
    return this.service.create(dto);
  }

  @Put(':id')
  @RequirePermissions('PHYSICAL_VERIFICATION_TYPE', 'EDIT')
  update(@Param('id') id: string, @Body() dto: UpdatePhysicalVerificationTypeDto) {
    return this.service.update(id, dto);
  }

  @Patch(':id/flags')
  @RequirePermissions('PHYSICAL_VERIFICATION_TYPE', 'EDIT')
  updateFlags(
    @Param('id') id: string,
    @Body() dto: UpdatePhysicalVerificationTypeFlagsDto,
  ) {
    return this.service.updateFlags(id, dto);
  }

  @Delete(':id')
  @RequirePermissions('PHYSICAL_VERIFICATION_TYPE', 'DELETE')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}