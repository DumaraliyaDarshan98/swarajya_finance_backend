import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { ClientsService } from '../services/clients.service';
import { CreateClientDto } from '../dto/create-client.dto';
import { UpdateClientDto } from '../dto/update-client.dto';
import { UpdateClientStatusDto } from '../dto/update-client-status.dto';
import { RegisterClientDto } from '../dto/register-client.dto';
import { ListClientsQueryDto } from '../dto/list-clients-query.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import {
  RequireAnyModulePermissions,
  RequirePermissions,
} from '../../../common/decorators/permissions.decorator';
import { Role } from '../../../common/enums/role.enum';

@Controller('clients')
export class ClientsController {
  constructor(private service: ClientsService) {}

  @Post('register')
  register(@Body() dto: RegisterClientDto) {
    return this.service.registerClient(dto);
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('CLIENT_MANAGEMENT', 'ADD')
  create(@Body() dto: CreateClientDto) {
    return this.service.createClient(dto);
  }

  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequireAnyModulePermissions(
    { moduleCode: 'CLIENT_MANAGEMENT', anyOf: ['VIEW', 'LIST'] },
    { moduleCode: 'VERIFICATION', anyOf: ['VIEW', 'LIST', 'ADD'] },
    { moduleCode: 'FIELD_AGENT', anyOf: ['VIEW', 'LIST', 'ADD', 'EDIT'] },
    { moduleCode: 'INTERNAL_USER_MANAGEMENT', anyOf: ['VIEW', 'LIST', 'ADD', 'EDIT'] },
  )
  list(@Query() query: ListClientsQueryDto, @Request() req: any) {
    return this.service.findAll(query, req.user);
  }

  /** Own organization (must be before :id). */
  @Get('me')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.CLIENT_ADMIN, Role.CLIENT_USER)
  getMe(@Request() req: any) {
    return this.service.findMyClient(req.user);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN)
  @RequirePermissions('CLIENT_MANAGEMENT', 'VIEW', 'LIST')
  getById(@Param('id') id: string, @Request() req: any) {
    return this.service.findOne(id, req.user);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN)
  @RequirePermissions('CLIENT_MANAGEMENT', 'EDIT')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateClientDto,
    @Request() req: any,
  ) {
    return this.service.update(id, dto, req.user);
  }

  @Patch(':id/status')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('CLIENT_MANAGEMENT', 'EDIT')
  updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateClientStatusDto,
    @Request() req: any,
  ) {
    return this.service.updateStatus(id, dto, req.user);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('CLIENT_MANAGEMENT', 'DELETE')
  remove(@Param('id') id: string, @Request() req: any) {
    return this.service.softDelete(id, req.user);
  }
}