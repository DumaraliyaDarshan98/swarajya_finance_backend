const fs = require('fs');
const p = require('path').join(
  __dirname,
  '..',
  'src/modules/training/services/training.service.ts',
);
let s = fs.readFileSync(p, 'utf8');
const marker = 'export const TRAINING_RESET_DURATION_KEY';
const idx = s.indexOf(marker);
if (idx < 0) throw new Error('marker not found');

const newImports = `import {
  BadRequestException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Training, TrainingTargetRole } from '../entities/training.entity';
import { UserTraining } from '../entities/user-training.entity';
import { TrainingCertificate } from '../entities/training-certificate.entity';
import { TrainingCompletionHistory } from '../entities/training-completion-history.entity';
import {
  TrainingQuestion,
  TrainingQuestionOption,
} from '../entities/training-question.entity';
import {
  TrainingExamAttempt,
  TrainingExamAnswerRow,
  TrainingExamResultBand,
} from '../entities/training-exam-attempt.entity';
import {
  TrainingNotificationLog,
  TrainingNoticeType,
} from '../entities/training-notification-log.entity';
import { SuperAdminSettings } from '../../super-admin-settings/entities/super-admin-settings.entity';
import { User } from '../../user/entities/user.entity';
import { Client } from '../../client/entities/client.entity';
import { FieldAssistant } from '../../field-assistance/entities/field-assistance.entity';
import { Role as RoleEntity } from '../../role/entities/role.entity';
import { Role } from '../../../common/enums/role.enum';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { NotificationService } from '../../notification/services/notification.service';
import {
  CreateTrainingDto,
  CreateTrainingQuestionDto,
  RoleDurationDto,
  SubmitTrainingExamDto,
  UpdateTrainingDto,
  UpdateTrainingQuestionDto,
  UpdateTrainingStatusDto,
} from '../dto/training.dto';
import {
  DEFAULT_TRAINING_BUFFER_DAYS,
  DEFAULT_TRAINING_REMINDER_DAYS,
  TRAINING_BUFFER_DAYS_KEY,
  TRAINING_ROLE_DURATION_KEY,
  TrainingPhase,
  addDays,
  resolvePhase,
  utcDateKey,
} from '../training-lifecycle';

`;

fs.writeFileSync(p, newImports + s.slice(idx));
console.log('Patched imports OK');
