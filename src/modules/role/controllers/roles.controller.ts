import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { RolesService } from '../services/roles.service';
import { CreateRoleDto } from '../dto/create-role.dto';
import { UpdateRoleDto } from '../dto/update-role.dto';
import { ListRolesQueryDto } from '../dto/list-roles-query.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import {
  RequireAnyModulePermissions,
  RequirePermissions,
} from '../../../common/decorators/permissions.decorator';
import { Role } from '../../../common/enums/role.enum';

@Controller('roles')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class RolesController {
  constructor(private service: RolesService) {}

  @Post()
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequirePermissions('ROLE_MANAGEMENT', 'ADD')
  create(@Body() dto: CreateRoleDto, @Request() req: any) {
    return this.service.create(dto, req.user);
  }

  @Get('modules')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequirePermissions('ROLE_MANAGEMENT', 'VIEW', 'LIST')
  getModules(@Request() req: any) {
    return this.service.getModules(req.user);
  }

  @Get()
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequireAnyModulePermissions(
    { moduleCode: 'ROLE_MANAGEMENT', anyOf: ['VIEW', 'LIST'] },
    { moduleCode: 'INTERNAL_USER_MANAGEMENT', anyOf: ['VIEW', 'LIST', 'ADD', 'EDIT'] },
    { moduleCode: 'USER_MANAGEMENT', anyOf: ['VIEW', 'LIST', 'ADD', 'EDIT'] },
    { moduleCode: 'TRAINING', anyOf: ['VIEW', 'LIST', 'ADD', 'EDIT'] },
  )
  list(@Query() query: ListRolesQueryDto, @Request() req: any) {
    return this.service.findAll(query, req.user);
  }

  @Get(':id')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequirePermissions('ROLE_MANAGEMENT', 'VIEW', 'LIST')
  getById(@Param('id') id: string, @Request() req: any) {
    return this.service.findOne(id, req.user);
  }

  @Patch(':id')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequirePermissions('ROLE_MANAGEMENT', 'EDIT')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateRoleDto,
    @Request() req: any,
  ) {
    return this.service.update(id, dto, req.user);
  }

  @Delete(':id')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequirePermissions('ROLE_MANAGEMENT', 'DELETE')
  remove(@Param('id') id: string, @Request() req: any) {
    return this.service.remove(id, req.user);
  }
}
