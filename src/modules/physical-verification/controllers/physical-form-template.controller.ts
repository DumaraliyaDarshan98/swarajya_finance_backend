import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { PhysicalFormTemplateService } from '../services/physical-form-template.service';
import {
  ListPhysicalFormTemplateQueryDto,
  ResolvePhysicalFormTemplateQueryDto,
  UpsertPhysicalFormTemplateDto,
} from '../dto/physical-form-template.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';

type AuthedReq = { user: { role: Role; clientId?: string; sub?: string } };

@Controller('physical-form-templates')
@UseGuards(JwtAuthGuard, RolesGuard)
export class PhysicalFormTemplateController {
  constructor(private service: PhysicalFormTemplateService) {}

  @Get()
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  list(@Query() query: ListPhysicalFormTemplateQueryDto) {
    return this.service.list(query);
  }

  @Get('resolve')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.FIELD_AGENT, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  resolve(@Query() query: ResolvePhysicalFormTemplateQueryDto, @Request() req: AuthedReq) {
    const forAgent = req.user.role === Role.FIELD_AGENT;
    return this.service.resolve(
      query.physicalVerificationType,
      query.verificationSubCategory,
      forAgent,
      query.formScope ?? 'FIELD_VISIT',
      query.documentType,
    );
  }

  /** Document types that have an active document form (suggestions on the request form). */
  @Get('document-forms')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  listDocumentForms() {
    return this.service.listDocumentForms();
  }

  @Get(':id')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  getById(@Param('id') id: string) {
    return this.service.getById(id);
  }

  @Post()
  @Roles(Role.SUPER_ADMIN)
  create(@Body() dto: UpsertPhysicalFormTemplateDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @Roles(Role.SUPER_ADMIN)
  update(@Param('id') id: string, @Body() dto: UpsertPhysicalFormTemplateDto) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @Roles(Role.SUPER_ADMIN)
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
