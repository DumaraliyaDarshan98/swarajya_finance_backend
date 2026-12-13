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
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { Role } from '../../../common/enums/role.enum';

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
export class UsersController {
  constructor(private service: UsersService) {}

  @Get()
  list(@Query() query: ListUsersQueryDto, @Request() req: any) {
    return this.service.findAll(query, req.user);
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

  @Delete(':id')
  @UseGuards(PermissionsGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('INTERNAL_USER_MANAGEMENT', 'DELETE')
  deleteInternalUser(@Param('id') id: string) {
    return this.service.deleteById(id);
  }
}
