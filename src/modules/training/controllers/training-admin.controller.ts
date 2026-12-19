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
import { TrainingService } from '../services/training.service';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import {
  RequireAnyModulePermissions,
  RequirePermissions,
} from '../../../common/decorators/permissions.decorator';
import { Role } from '../../../common/enums/role.enum';
import {
  CreateTrainingDto,
  CreateTrainingQuestionDto,
  UpdateTrainingDto,
  UpdateTrainingQuestionDto,
  UpdateTrainingResetConfigDto,
  UpdateTrainingStatusDto,
} from '../dto/training.dto';

@Controller('admin/trainings')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class TrainingAdminController {
  constructor(private readonly trainingService: TrainingService) {}

  @Post()
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('TRAINING', 'ADD')
  create(@Body() dto: CreateTrainingDto) {
    return this.trainingService.create(dto);
  }

  @Get()
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('TRAINING', 'VIEW', 'LIST')
  list(@Query('role') role?: string) {
    return this.trainingService.list(role);
  }

  @Get('reset-config')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('TRAINING', 'VIEW', 'LIST')
  getResetConfig() {
    return this.trainingService.getResetDuration();
  }

  @Put('reset-config')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('TRAINING', 'EDIT')
  updateResetConfig(@Body() dto: UpdateTrainingResetConfigDto) {
    return this.trainingService.updateResetDuration(
      dto.durationDays !== undefined ? Number(dto.durationDays) : undefined,
      dto.roleDurations,
      dto.bufferDays !== undefined ? Number(dto.bufferDays) : undefined,
    );
  }

  @Post('reminders/run')
  @Roles(Role.SUPER_ADMIN)
  @RequirePermissions('TRAINING', 'EDIT')
  runReminders() {
    return this.trainingService.processDailyTrainingReminders();
  }

  @Get('certificates/by-client/:clientId')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequireAnyModulePermissions(
    { moduleCode: 'TRAINING', anyOf: ['VIEW', 'LIST'] },
    { moduleCode: 'CLIENT_MANAGEMENT', anyOf: ['VIEW', 'LIST', 'EDIT'] },
  )
  certificatesByClient(@Param('clientId') clientId: string) {
    return this.trainingService.getCertificatesByClient(clientId);
  }

  @Get('certificates/by-field-agent/:fieldAssistantId')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequireAnyModulePermissions(
    { moduleCode: 'TRAINING', anyOf: ['VIEW', 'LIST'] },
    { moduleCode: 'FIELD_AGENT', anyOf: ['VIEW', 'LIST', 'EDIT'] },
  )
  certificatesByFieldAgent(@Param('fieldAssistantId') fieldAssistantId: string) {
    return this.trainingService.getCertificatesByFieldAssistant(fieldAssistantId);
  }

  @Get('certificates/by-user/:userId')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequireAnyModulePermissions(
    { moduleCode: 'TRAINING', anyOf: ['VIEW', 'LIST'] },
    { moduleCode: 'INTERNAL_USER_MANAGEMENT', anyOf: ['VIEW', 'LIST', 'EDIT'] },
  )
  certificatesByUser(@Param('userId') userId: string) {
    return this.trainingService.getCertificatesByUser(userId);
  }

  @Get(':id/completers')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('TRAINING', 'VIEW', 'LIST')
  completers(@Param('id') id: string) {
    return this.trainingService.getTrainingCompleters(id);
  }

  @Get(':id/questions')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('TRAINING', 'VIEW', 'LIST')
  listQuestions(@Param('id') id: string) {
    return this.trainingService.listQuestions(id);
  }

  @Post(':id/questions')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('TRAINING', 'ADD')
  createQuestion(@Param('id') id: string, @Body() dto: CreateTrainingQuestionDto) {
    return this.trainingService.createQuestion(id, dto);
  }

  @Put(':id/questions/:questionId')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('TRAINING', 'EDIT')
  updateQuestion(
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Body() dto: UpdateTrainingQuestionDto,
  ) {
    return this.trainingService.updateQuestion(id, questionId, dto);
  }

  @Delete(':id/questions/:questionId')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('TRAINING', 'DELETE')
  deleteQuestion(
    @Param('id') id: string,
    @Param('questionId') questionId: string,
  ) {
    return this.trainingService.deleteQuestion(id, questionId);
  }

  @Get(':id')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('TRAINING', 'VIEW', 'LIST')
  findOne(@Param('id') id: string) {
    return this.trainingService.findOne(id);
  }

  @Put(':id')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('TRAINING', 'EDIT')
  update(@Param('id') id: string, @Body() dto: UpdateTrainingDto) {
    return this.trainingService.update(id, dto);
  }

  @Patch(':id/status')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('TRAINING', 'EDIT')
  changeStatus(
    @Param('id') id: string,
    @Body() dto: UpdateTrainingStatusDto,
  ) {
    return this.trainingService.changeStatus(id, dto);
  }

  @Delete(':id')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('TRAINING', 'DELETE')
  remove(@Param('id') id: string) {
    return this.trainingService.remove(id);
  }
}