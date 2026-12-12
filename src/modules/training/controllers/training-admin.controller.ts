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
import { Roles } from '../../../common/decorators/roles.decorator';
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
@UseGuards(JwtAuthGuard, RolesGuard)
export class TrainingAdminController {
  constructor(private readonly trainingService: TrainingService) {}

  @Post()
  @Roles(Role.SUPER_ADMIN)
  create(@Body() dto: CreateTrainingDto) {
    return this.trainingService.create(dto);
  }

  @Get()
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  list(@Query('role') role?: string) {
    return this.trainingService.list(role);
  }

  @Get('reset-config')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  getResetConfig() {
    return this.trainingService.getResetDuration();
  }

  @Put('reset-config')
  @Roles(Role.SUPER_ADMIN)
  updateResetConfig(@Body() dto: UpdateTrainingResetConfigDto) {
    return this.trainingService.updateResetDuration(Number(dto.durationDays));
  }

  @Get('certificates/by-client/:clientId')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  certificatesByClient(@Param('clientId') clientId: string) {
    return this.trainingService.getCertificatesByClient(clientId);
  }

  @Get('certificates/by-field-agent/:fieldAssistantId')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  certificatesByFieldAgent(@Param('fieldAssistantId') fieldAssistantId: string) {
    return this.trainingService.getCertificatesByFieldAssistant(fieldAssistantId);
  }

  @Get(':id/questions')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  listQuestions(@Param('id') id: string) {
    return this.trainingService.listQuestions(id);
  }

  @Post(':id/questions')
  @Roles(Role.SUPER_ADMIN)
  createQuestion(@Param('id') id: string, @Body() dto: CreateTrainingQuestionDto) {
    return this.trainingService.createQuestion(id, dto);
  }

  @Put(':id/questions/:questionId')
  @Roles(Role.SUPER_ADMIN)
  updateQuestion(
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Body() dto: UpdateTrainingQuestionDto,
  ) {
    return this.trainingService.updateQuestion(id, questionId, dto);
  }

  @Delete(':id/questions/:questionId')
  @Roles(Role.SUPER_ADMIN)
  deleteQuestion(
    @Param('id') id: string,
    @Param('questionId') questionId: string,
  ) {
    return this.trainingService.deleteQuestion(id, questionId);
  }

  @Get(':id')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  findOne(@Param('id') id: string) {
    return this.trainingService.findOne(id);
  }

  @Put(':id')
  @Roles(Role.SUPER_ADMIN)
  update(@Param('id') id: string, @Body() dto: UpdateTrainingDto) {
    return this.trainingService.update(id, dto);
  }

  @Patch(':id/status')
  @Roles(Role.SUPER_ADMIN)
  changeStatus(
    @Param('id') id: string,
    @Body() dto: UpdateTrainingStatusDto,
  ) {
    return this.trainingService.changeStatus(id, dto);
  }

  @Delete(':id')
  @Roles(Role.SUPER_ADMIN)
  remove(@Param('id') id: string) {
    return this.trainingService.remove(id);
  }
}
