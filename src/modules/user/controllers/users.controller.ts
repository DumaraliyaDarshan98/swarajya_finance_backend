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
import { UsersService } from '../services/users.service';
import { ListUsersQueryDto } from '../dto/list-users-query.dto';
import { CreateInternalUserDto } from '../dto/create-internal-user.dto';
import { CreateClientUserDto } from '../dto/create-client-user.dto';
import { UpdateInternalUserDto } from '../dto/update-internal-user.dto';
import { UpdateUserStatusDto } from '../dto/update-user-status.dto';
import { SetReportingPersonsDto } from '../dto/set-reporting-persons.dto';
import { HierarchyQueryDto } from '../dto/hierarchy-query.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import {
  RequireAnyModulePermissions,
  RequirePermissions,
} from '../../../common/decorators/permissions.decorator';
import { Role } from '../../../common/enums/role.enum';

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
export class UsersController {
  constructor(private service: UsersService) {}

  @Get()
  @UseGuards(PermissionsGuard)
  @RequireAnyModulePermissions(
    { moduleCode: 'INTERNAL_USER_MANAGEMENT', anyOf: ['VIEW', 'LIST'] },
    { moduleCode: 'USER_MANAGEMENT', anyOf: ['VIEW', 'LIST'] },
  )
  list(@Query() query: ListUsersQueryDto, @Request() req: any) {
    return this.service.findAll(query, req.user);
  }

  /** Field-agent picker for verification screens (assign agent); always scoped to role FIELD_AGENT. */
  @Get('field-agent-options')
  @UseGuards(PermissionsGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequireAnyModulePermissions(
    { moduleCode: 'VERIFICATION', anyOf: ['VIEW', 'LIST', 'EDIT'] },
    { moduleCode: 'FIELD_AGENT', anyOf: ['VIEW', 'LIST'] },
    { moduleCode: 'INTERNAL_USER_MANAGEMENT', anyOf: ['VIEW', 'LIST'] },
  )
  listFieldAgentOptions(@Query() query: ListUsersQueryDto, @Request() req: any) {
    return this.service.findAll({ ...query, role: Role.FIELD_AGENT }, req.user);
  }

  @Get('hierarchy/tree')
  @UseGuards(PermissionsGuard)
  @RequirePermissions('INTERNAL_USER_MANAGEMENT', 'VIEW', 'LIST')
  getHierarchyTree(@Query() query: HierarchyQueryDto, @Request() req: any) {
    return this.service.getHierarchyTree(req.user, {
      search: query.search,
      role: query.role,
      userType: query.userType,
    });
  }

  @Get('hierarchy/eligible-managers')
  @UseGuards(PermissionsGuard)
  @RequireAnyModulePermissions(
    { moduleCode: 'INTERNAL_USER_MANAGEMENT', anyOf: ['VIEW', 'LIST', 'ADD', 'EDIT'] },
    { moduleCode: 'USER_MANAGEMENT', anyOf: ['VIEW', 'LIST', 'ADD', 'EDIT'] },
    { moduleCode: 'FIELD_AGENT', anyOf: ['VIEW', 'LIST', 'ADD', 'EDIT'] },
  )
  listEligibleManagers(
    @Query() query: HierarchyQueryDto,
    @Request() req: any,
  ) {
    return this.service.listEligibleReportingPersons(req.user, {
      excludeUserId: query.excludeUserId,
      forUserId: query.forUserId,
      search: query.search,
      limit: query.limit,
    });
  }

  @Post()
  @UseGuards(PermissionsGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('INTERNAL_USER_MANAGEMENT', 'ADD')
  createInternalUser(@Body() dto: CreateInternalUserDto) {
    return this.service.createInternalUser(dto);
  }

  @Post('client-users')
  @Roles(Role.CLIENT_ADMIN, Role.CLIENT_USER)
  createClientUser(@Body() dto: CreateClientUserDto, @Request() req: any) {
    return this.service.createClientUser(dto, req.user);
  }

  @Get('me')
  getMe(@Request() req: any) {
    return this.service.getMe(req.user.sub);
  }

  @Patch('me')
  updateMe(@Body() dto: UpdateInternalUserDto, @Request() req: any) {
    return this.service.updateMe(req.user.sub, dto);
  }

  @Get(':id')
  getOne(@Param('id') id: string, @Request() req: any) {
    return this.service.findOne(id, req.user);
  }

  @Patch(':id')
  @UseGuards(PermissionsGuard)
  @RequirePermissions('INTERNAL_USER_MANAGEMENT', 'EDIT')
  updateInternalUser(
    @Param('id') id: string,
    @Body() dto: UpdateInternalUserDto,
    @Request() req: any,
  ) {
    return this.service.updateInternalUser(id, dto, req.user);
  }

  @Patch(':id/status')
  @UseGuards(PermissionsGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('INTERNAL_USER_MANAGEMENT', 'EDIT')
  updateUserStatus(
    @Param('id') id: string,
    @Body() dto: UpdateUserStatusDto,
    @Request() req: any,
  ) {
    return this.service.updateUserStatus(id, dto, req.user);
  }

  @Patch(':id/reporting-persons')
  @UseGuards(PermissionsGuard)
  @RequirePermissions('INTERNAL_USER_MANAGEMENT', 'EDIT')
  setReportingPersons(
    @Param('id') id: string,
    @Body() dto: SetReportingPersonsDto,
    @Request() req: any,
  ) {
    return this.service.setUserReportingPersons(
      id,
      dto.reportingPersonIds ?? [],
      req.user,
    );
  }

  @Delete(':id')
  @UseGuards(PermissionsGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('INTERNAL_USER_MANAGEMENT', 'DELETE')
  deleteInternalUser(@Param('id') id: string) {
    return this.service.deleteById(id);
  }
}
