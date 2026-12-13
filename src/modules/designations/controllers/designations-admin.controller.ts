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
import { DesignationsService } from '../services/designations.service';
import {
  CreateDesignationDto,
  UpdateDesignationDto,
  UpdateDesignationFlagsDto,
} from '../dto/designation.dto';

@Controller('admin/designations')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
export class DesignationsAdminController {
  constructor(private readonly service: DesignationsService) {}

  @Get()
  @RequirePermissions('DESIGNATIONS', 'VIEW', 'LIST')
  list(@Query('activeOnly') activeOnly?: string) {
    return this.service.list({
      activeOnly: activeOnly === 'true' || activeOnly === '1',
    });
  }

  @Get(':id')
  @RequirePermissions('DESIGNATIONS', 'VIEW', 'LIST')
  getOne(@Param('id') id: string) {
    return this.service.getOne(id);
  }

  @Post()
  @RequirePermissions('DESIGNATIONS', 'ADD')
  create(@Body() dto: CreateDesignationDto) {
    return this.service.create(dto);
  }

  @Put(':id')
  @RequirePermissions('DESIGNATIONS', 'EDIT')
  update(@Param('id') id: string, @Body() dto: UpdateDesignationDto) {
    return this.service.update(id, dto);
  }

  @Patch(':id/flags')
  @RequirePermissions('DESIGNATIONS', 'EDIT')
  updateFlags(
    @Param('id') id: string,
    @Body() dto: UpdateDesignationFlagsDto,
  ) {
    return this.service.updateFlags(id, dto);
  }

  @Delete(':id')
  @RequirePermissions('DESIGNATIONS', 'DELETE')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}