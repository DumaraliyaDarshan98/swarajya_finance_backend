import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { Role } from '../../../common/enums/role.enum';
import { FieldAssistanceService } from '../services/field-assistance.service';
import { ListFieldAssistantsQueryDto } from '../dto/list-field-assistants-query.dto';
import { UpsertFieldAssistantDto } from '../dto/field-assistant.dto';
import { UpdateFieldAssistantInsuranceDto } from '../dto/update-field-assistant-insurance.dto';

@Controller('field-assistants')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
export class FieldAssistanceController {
  constructor(private readonly service: FieldAssistanceService) {}

  /**
   * Create Field Assistant
   * - Validates age >= 18 (based on dateOfBirth)
   * - Validates only one Active bank account in bankDetails
   * - Creates nested records in separate tables (addresses, banks, education, etc.)
   */
  @Post()
  @RequirePermissions('FIELD_AGENT', 'ADD')
  create(@Body() dto: UpsertFieldAssistantDto, @Request() req: any) {
    return this.service.create(dto, req.user?.sub);
  }

  /**
   * Listing API
   * Supports pagination, searching, and sorting.
   *
   * Query params:
   * - page, limit
   * - search: searches name, fieldAgentId, office/personal mobile/email
   * - sortBy: createdAt | fullName | fieldAgentId | status
   * - sortOrder: ASC | DESC
   */
  @Get()
  @RequirePermissions('FIELD_AGENT', 'VIEW', 'LIST')
  list(@Query() query: ListFieldAssistantsQueryDto, @Request() req: any) {
    return this.service.list(query, req.user);
  }

  /** Get Field Assistant with all nested details */
  @Get(':id')
  @RequirePermissions('FIELD_AGENT', 'VIEW', 'LIST')
  getById(@Param('id') id: string, @Request() req: any) {
    return this.service.getById(id, req.user);
  }

  /**
   * Edit/Update Field Assistant
   * Replaces nested details using cascade + orphan delete.
   */
  @Patch(':id')
  @RequirePermissions('FIELD_AGENT', 'EDIT')
  update(
    @Param('id') id: string,
    @Body() dto: UpsertFieldAssistantDto,
    @Request() req: any,
  ) {
    return this.service.update(id, dto, req.user?.sub);
  }

  /** Save insurance details from agent view page */
  @Patch(':id/insurance')
  @RequirePermissions('FIELD_AGENT', 'EDIT')
  updateInsurance(
    @Param('id') id: string,
    @Body() dto: UpdateFieldAssistantInsuranceDto,
    @Request() req: any,
  ) {
    return this.service.updateInsurance(id, dto, req.user?.sub);
  }

  /** Delete Field Assistant */
  @Delete(':id')
  @RequirePermissions('FIELD_AGENT', 'DELETE')
  delete(@Param('id') id: string) {
    return this.service.delete(id);
  }

  /** Update status quickly from listing page */
  @Patch(':id/status')
  @RequirePermissions('FIELD_AGENT', 'EDIT')
  updateStatus(
    @Param('id') id: string,
    @Body() body: { status: 'Active' | 'Inactive' | 'Pending' },
    @Request() req: any,
  ) {
    return this.service.updateStatus(id, body.status, req.user?.sub);
  }
}