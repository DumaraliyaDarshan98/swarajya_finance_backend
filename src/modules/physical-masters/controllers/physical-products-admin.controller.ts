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
import { PhysicalProductsService } from '../services/physical-products.service';
import {
  CreatePhysicalProductDto,
  UpdatePhysicalProductDto,
  UpdatePhysicalProductFlagsDto,
} from '../dto/physical-product.dto';

@Controller('admin/physical-products')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
export class PhysicalProductsAdminController {
  constructor(private readonly service: PhysicalProductsService) {}

  @Get()
  @RequirePermissions('PHYSICAL_PRODUCT', 'VIEW', 'LIST')
  list(@Query('activeOnly') activeOnly?: string) {
    return this.service.list({
      activeOnly: activeOnly === 'true' || activeOnly === '1',
    });
  }

  @Get(':id')
  @RequirePermissions('PHYSICAL_PRODUCT', 'VIEW', 'LIST')
  getOne(@Param('id') id: string) {
    return this.service.getOne(id);
  }

  @Post()
  @RequirePermissions('PHYSICAL_PRODUCT', 'ADD')
  create(@Body() dto: CreatePhysicalProductDto) {
    return this.service.create(dto);
  }

  @Put(':id')
  @RequirePermissions('PHYSICAL_PRODUCT', 'EDIT')
  update(@Param('id') id: string, @Body() dto: UpdatePhysicalProductDto) {
    return this.service.update(id, dto);
  }

  @Patch(':id/flags')
  @RequirePermissions('PHYSICAL_PRODUCT', 'EDIT')
  updateFlags(
    @Param('id') id: string,
    @Body() dto: UpdatePhysicalProductFlagsDto,
  ) {
    return this.service.updateFlags(id, dto);
  }

  @Delete(':id')
  @RequirePermissions('PHYSICAL_PRODUCT', 'DELETE')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}