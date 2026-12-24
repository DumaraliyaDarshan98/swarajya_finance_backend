import {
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
import { FieldAssistant } from '../../field-assistance/entities/field-assistant.entity';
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

export const TRAINING_RESET_DURATION_KEY = 'TRAINING_RESET_DURATION_DAYS';
const DEFAULT_RESET_DAYS = 365;

export interface TrainingItemStatus {
  training: Training;
  isCompleted: boolean;
  completedAt: string | null;
  isCurrent: boolean;
  isLocked: boolean;
  hasExam: boolean;
  examPassed: boolean;
  lastExamResult: TrainingExamResultBand | null;
  lastExamScore: number | null;
}

export interface PublicExamQuestion {
  id: string;
  questionText: string;
  options: TrainingQuestionOption[];
  sortOrder: number;
}

export interface TrainingGateStatus {
  required: boolean;
  /**
   * Modules unlocked for the user.
   * True when phase is VALID or BUFFER (or no curriculum).
   */
  completed: boolean;
  /** All videos marked done (certificate may still be pending). */
  allVideosCompleted: boolean;
  certificateGenerated: boolean;
  /** REQUIRED | VALID | BUFFER | LOCKED | NOT_REQUIRED */
  phase: TrainingPhase;
  /** Skip training CTA during buffer period. */
  canSkip: boolean;
  /** Renewal / re-take allowed only after previous certificate expires. */
  renewalAvailable: boolean;
  daysRemaining: number | null;
  bufferEndsAt: string | null;
  bufferDays: number;
  reminderDays: number;
  curriculumKey: string | null;
  trainings: TrainingItemStatus[];
  /** Next video the user should watch (null when all videos done). */
  currentTraining: Training | null;
  /** @deprecated Prefer currentTraining — kept for older clients. */
  training: Training | null;
  userTraining: UserTraining | null;
  expiresAt: string | null;
  resetDurationDays: number;
  progress: { completed: number; total: number };
}

@Injectable()
export class TrainingService {
  private readonly logger = new Logger(TrainingService.name);

  constructor(
    @InjectRepository(Training)
    private readonly trainingRepo: Repository<Training>,
    @InjectRepository(UserTraining)
    private readonly userTrainingRepo: Repository<UserTraining>,
    @InjectRepository(TrainingCertificate)
    private readonly certificateRepo: Repository<TrainingCertificate>,
    @InjectRepository(TrainingCompletionHistory)
    private readonly historyRepo: Repository<TrainingCompletionHistory>,
    @InjectRepository(TrainingQuestion)
    private readonly questionRepo: Repository<TrainingQuestion>,
    @InjectRepository(TrainingExamAttempt)
    private readonly examAttemptRepo: Repository<TrainingExamAttempt>,
    @InjectRepository(TrainingNotificationLog)
    private readonly noticeLogRepo: Repository<TrainingNotificationLog>,
    @InjectRepository(SuperAdminSettings)
    private readonly settingsRepo: Repository<SuperAdminSettings>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(FieldAssistant)
    private readonly fieldAssistantRepo: Repository<FieldAssistant>,
    @InjectRepository(Client)
    private readonly clientRepo: Repository<Client>,
    @InjectRepository(RoleEntity)
    private readonly roleRepo: Repository<RoleEntity>,
    @Optional() private readonly notificationService?: NotificationService,
  ) {}

  // ---------- Admin CRUD ----------

  private normalizeMarks(dto: {
    passingMarks?: number;
    averagePassingMarks?: number;
    failMarks?: number;
  }): { passingMarks: number; averagePassingMarks: number; failMarks: number } {
    const passingMarks = Number(dto.passingMarks ?? 70);
    const averagePassingMarks = Number(dto.averagePassingMarks ?? 50);
    const failMarks = Number(dto.failMarks ?? averagePassingMarks);
    if (
      ![passingMarks, averagePassingMarks, failMarks].every(
        (n) => Number.isFinite(n) && n >= 0 && n <= 100,
      )
    ) {
      throw new BadRequestException('Marks must be between 0 and 100');
    }
    if (!(failMarks <= averagePassingMarks && averagePassingMarks <= passingMarks)) {
      throw new BadRequestException(
        'Require failMarks ≤ averagePassingMarks ≤ passingMarks',
      );
    }
    return { passingMarks, averagePassingMarks, failMarks };
  }

  private normalizeValidity(dto: {
    durationDays?: number;
    bufferDays?: number;
  }): { durationDays: number; bufferDays: number } {
    const durationDays = Number(dto.durationDays ?? DEFAULT_RESET_DAYS);
    const bufferDays = Number(dto.bufferDays ?? DEFAULT_TRAINING_BUFFER_DAYS);
    if (!Number.isFinite(durationDays) || durationDays < 1 || durationDays > 3650) {
      throw new BadRequestException(
        'Certificate duration must be between 1 and 3650 days',
      );
    }
    if (!Number.isFinite(bufferDays) || bufferDays < 0 || bufferDays > 90) {
      throw new BadRequestException('Buffer days must be between 0 and 90');
    }
    return {
      durationDays: Math.floor(durationDays),
      bufferDays: Math.floor(bufferDays),
    };
  }

  /** Validity for a role curriculum — taken from the first lesson (by play order). */
  private getCurriculumValidity(trainings: Training[]): {
    durationDays: number;
    bufferDays: number;
  } {
    const primary = trainings[0];
    const durationDays =
      primary && Number(primary.durationDays) > 0
        ? Math.floor(Number(primary.durationDays))
        : DEFAULT_RESET_DAYS;
    const bufferDays =
      primary &&
      primary.bufferDays != null &&
      Number.isFinite(Number(primary.bufferDays)) &&
      Number(primary.bufferDays) >= 0
        ? Math.floor(Number(primary.bufferDays))
        : DEFAULT_TRAINING_BUFFER_DAYS;
    return { durationDays, bufferDays };
  }

  async create(
    dto: CreateTrainingDto,
  ): Promise<APIResponseInterface<Training>> {
    const sortOrder =
      dto.sortOrder !== undefined
        ? dto.sortOrder
        : await this.nextSortOrder(dto.role);

    const marks = this.normalizeMarks(dto);
    const validity = this.normalizeValidity(dto);
    const entity = this.trainingRepo.create({
      role: dto.role,
      title: dto.title.trim(),
      videoUrl: dto.videoUrl.trim(),
      description: dto.description?.trim() || null,
      isActive: dto.isActive ?? true,
      sortOrder,
      ...marks,
      ...validity,
    });
    const saved = await this.trainingRepo.save(entity);
    return {
      code: HttpStatus.CREATED,
      message: 'Training created successfully',
      data: saved,
    };
  }

  async update(
    id: string,
    dto: UpdateTrainingDto,
  ): Promise<APIResponseInterface<Training>> {
    const row = await this.trainingRepo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Training not found');

    if (dto.role !== undefined) row.role = dto.role;
    if (dto.title !== undefined) row.title = dto.title.trim();
    if (dto.videoUrl !== undefined) row.videoUrl = dto.videoUrl.trim();
    if (dto.description !== undefined) {
      row.description = dto.description?.trim() || null;
    }
    if (dto.isActive !== undefined) row.isActive = dto.isActive;
    if (dto.sortOrder !== undefined) row.sortOrder = dto.sortOrder;
    if (dto.durationDays !== undefined || dto.bufferDays !== undefined) {
      const validity = this.normalizeValidity({
        durationDays: dto.durationDays ?? row.durationDays,
        bufferDays: dto.bufferDays ?? row.bufferDays,
      });
      row.durationDays = validity.durationDays;
      row.bufferDays = validity.bufferDays;
    }

    if (
      dto.passingMarks !== undefined ||
      dto.averagePassingMarks !== undefined ||
      dto.failMarks !== undefined
    ) {
      const marks = this.normalizeMarks({
        passingMarks: dto.passingMarks ?? Number(row.passingMarks),
        averagePassingMarks:
          dto.averagePassingMarks ?? Number(row.averagePassingMarks),
        failMarks: dto.failMarks ?? Number(row.failMarks),
      });
      row.passingMarks = marks.passingMarks;
      row.averagePassingMarks = marks.averagePassingMarks;
      row.failMarks = marks.failMarks;
    }

    const saved = await this.trainingRepo.save(row);
    return {
      code: HttpStatus.OK,
      message: 'Training updated successfully',
      data: saved,
    };
  }

  async remove(id: string): Promise<APIResponseInterface<null>> {
    const row = await this.trainingRepo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Training not found');
    await this.trainingRepo.remove(row);
    return {
      code: HttpStatus.OK,
      message: 'Training deleted successfully',
      data: null,
    };
  }

  async list(role?: string): Promise<APIResponseInterface<Training[]>> {
    const where: any = {};
    if (role && String(role).trim()) {
      where.role = String(role).trim();
    }
    const rows = await this.trainingRepo.find({
      where,
      order: { role: 'ASC', sortOrder: 'ASC', createdAt: 'ASC' },
    });
    return {
      code: HttpStatus.OK,
      message: 'Training list fetched successfully',
      data: rows,
    };
  }

  async findOne(id: string): Promise<APIResponseInterface<Training>> {
    const row = await this.trainingRepo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Training not found');
    return {
      code: HttpStatus.OK,
      message: 'Training fetched successfully',
      data: row,
    };
  }

  async changeStatus(
    id: string,
    dto: UpdateTrainingStatusDto,
  ): Promise<APIResponseInterface<Training>> {
    const row = await this.trainingRepo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Training not found');
    row.isActive = dto.isActive;
    const saved = await this.trainingRepo.save(row);
    return {
      code: HttpStatus.OK,
      message: `Training ${dto.isActive ? 'activated' : 'deactivated'} successfully`,
      data: saved,
    };
  }

  async getResetDuration(): Promise<
    APIResponseInterface<{
      durationDays: number;
      bufferDays: number;
      reminderDays: number;
      roleDurations: Array<{ roleKey: string; roleLabel: string; durationDays: number }>;
    }>
  > {
    const days = await this.getResetDurationDays();
    const bufferDays = await this.getBufferDays();
    const roleMap = await this.getRoleDurationMap();
    const roleDurations = await this.buildRoleDurationList(roleMap, days);
    return {
      code: HttpStatus.OK,
      message: 'Training reset duration fetched successfully',
      data: {
        durationDays: days,
        bufferDays,
        reminderDays: DEFAULT_TRAINING_REMINDER_DAYS,
        roleDurations,
      },
    };
  }

  async updateResetDuration(
    durationDays?: number,
    roleDurations?: RoleDurationDto[],
    bufferDays?: number,
  ): Promise<
    APIResponseInterface<{
      durationDays: number;
      bufferDays: number;
      reminderDays: number;
      roleDurations: Array<{ roleKey: string; roleLabel: string; durationDays: number }>;
    }>
  > {
    if (durationDays !== undefined) {
      const days = Number(durationDays);
      if (!Number.isFinite(days) || days < 1 || days > 3650) {
        throw new BadRequestException(
          'Training reset duration must be between 1 and 3650 days',
        );
      }
      await this.upsertSetting(
        TRAINING_RESET_DURATION_KEY,
        String(Math.floor(days)),
        'Default certificate validity days (fallback when role has no override)',
      );
    }

    if (bufferDays !== undefined) {
      const b = Number(bufferDays);
      if (!Number.isFinite(b) || b < 0 || b > 90) {
        throw new BadRequestException('Buffer days must be between 0 and 90');
      }
      await this.upsertSetting(
        TRAINING_BUFFER_DAYS_KEY,
        String(Math.floor(b)),
        'Days after certificate expiry before modules are hard-locked',
      );
    }

    if (roleDurations?.length) {
      const map = await this.getRoleDurationMap();
      for (const item of roleDurations) {
        const key = String(item.roleKey || '').trim();
        const d = Number(item.durationDays);
        if (!key) continue;
        if (!Number.isFinite(d) || d < 1 || d > 3650) {
          throw new BadRequestException(
            'Invalid duration for role ' + key + ' (1–3650 days)',
          );
        }
        map[key] = Math.floor(d);
      }
      await this.upsertSetting(
        TRAINING_ROLE_DURATION_KEY,
        JSON.stringify(map),
        'Per-role certificate validity days (JSON map)',
      );
    }

    return this.getResetDuration();
  }

  /** Acknowledge Skip during buffer — modules already unlocked; returns current status. */
  async skipBufferTraining(
    userId: string,
    role: string,
  ): Promise<APIResponseInterface<TrainingGateStatus>> {
    const status = await this.resolveTrainingStatus(userId, role);
    if (status.phase !== 'BUFFER' || !status.canSkip) {
      throw new BadRequestException(
        'Skip is only available during the certificate buffer period',
      );
    }
    return {
      code: HttpStatus.OK,
      message: 'Training skipped for now. Modules remain available during the buffer period.',
      data: status,
    };
  }

  // ---------- User flows ----------

  async getAssignedTraining(
    userId: string,
    role: string,
  ): Promise<APIResponseInterface<TrainingGateStatus>> {
    const status = await this.resolveTrainingStatus(userId, role);
    return {
      code: HttpStatus.OK,
      message: 'Assigned training status fetched successfully',
      data: status,
    };
  }

  async getTrainingStatusForLogin(
    userId: string,
    role: string,
  ): Promise<TrainingGateStatus> {
    return this.resolveTrainingStatus(userId, role);
  }

  /** Mark one video complete; unlocks the next video. Does not generate certificate. */
  async completeTraining(
    userId: string,
    role: string,
    trainingId: string,
  ): Promise<
    APIResponseInterface<{
      userTraining: UserTraining;
      status: TrainingGateStatus;
    }>
  > {
    const curriculumKey = await this.resolveCurriculumKey(userId, role);
    if (!curriculumKey) {
      throw new BadRequestException('Training is not required for this role');
    }

    const trainings = await this.getActiveTrainingsForRole(curriculumKey);
    if (!trainings.length) {
      throw new BadRequestException('No active training assigned for your role');
    }

    const lifecycle = await this.getLifecycleForUser(userId, trainings);
    if (lifecycle.phase === 'VALID') {
      throw new BadRequestException(
        'Certificate is still valid. Renewal training is available only after expiry.',
      );
    }

    const target = trainings.find((t) => t.id === trainingId);
    if (!target) {
      throw new BadRequestException('Training video not found for your role');
    }

    await this.applyExpiryResets(userId, trainings, lifecycle);

    const progressMap = await this.getUserProgressMap(
      userId,
      trainings.map((t) => t.id),
    );

    // Sequential: only current (first incomplete) video can be completed
    const current = trainings.find((t) => !progressMap.get(t.id)?.isCompleted);
    if (!current || current.id !== trainingId) {
      throw new BadRequestException(
        'Please complete the training videos in order',
      );
    }

    const qCount = await this.questionRepo.count({
      where: { trainingId, isActive: true },
    });
    if (qCount > 0) {
      const latestPass = await this.examAttemptRepo.findOne({
        where: { userId, trainingId, isPassed: true },
        order: { createdAt: 'DESC' },
      });
      if (!latestPass) {
        throw new BadRequestException(
          'Please pass the training exam before marking this video complete',
        );
      }
    }

    const now = new Date();
    let userTraining = progressMap.get(trainingId) || null;
    if (!userTraining) {
      userTraining = this.userTrainingRepo.create({
        userId,
        trainingId,
      });
    }
    userTraining.isCompleted = true;
    userTraining.completedAt = now;
    userTraining.expiresAt = null; // set when certificate is generated
    userTraining = await this.userTrainingRepo.save(userTraining);

    await this.historyRepo.save(
      this.historyRepo.create({
        userId,
        trainingId,
        certificateId: null,
        completedAt: now,
        expiresAt: null,
        resetReason: null,
      }),
    );

    const status = await this.resolveTrainingStatus(userId, role);
    return {
      code: HttpStatus.OK,
      message: status.allVideosCompleted
        ? 'All videos completed. You can generate your certificate now.'
        : 'Video completed. Next training unlocked.',
      data: { userTraining, status },
    };
  }

  /** Generate certificate only after all role videos are completed. */
  async generateCertificate(
    userId: string,
    role: string,
  ): Promise<
    APIResponseInterface<{
      certificate: TrainingCertificate;
      status: TrainingGateStatus;
    }>
  > {
    const curriculumKey = await this.resolveCurriculumKey(userId, role);
    if (!curriculumKey) {
      throw new BadRequestException('Training is not required for this role');
    }

    const trainings = await this.getActiveTrainingsForRole(curriculumKey);
    if (!trainings.length) {
      throw new BadRequestException('No active training assigned for your role');
    }

    const lifecycle = await this.getLifecycleForUser(userId, trainings);
    if (lifecycle.phase === 'VALID') {
      throw new BadRequestException(
        'Certificate already generated for this training',
      );
    }

    await this.applyExpiryResets(userId, trainings, lifecycle);

    const progressMap = await this.getUserProgressMap(
      userId,
      trainings.map((t) => t.id),
    );
    const allDone = trainings.every((t) => progressMap.get(t.id)?.isCompleted);
    if (!allDone) {
      throw new BadRequestException(
        'Complete all training videos before generating the certificate',
      );
    }

    const existingValid = await this.findValidCertificate(
      userId,
      trainings.map((t) => t.id),
    );
    if (existingValid) {
      throw new BadRequestException('Certificate already generated for this training');
    }

    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    const { durationDays: resetDays } = this.getCurriculumValidity(trainings);
    const now = new Date();
    const expiresAt = addDays(now, resetDays);

    for (const t of trainings) {
      const ut = progressMap.get(t.id);
      if (!ut) continue;
      ut.expiresAt = expiresAt;
      ut.completedAt = ut.completedAt || now;
      ut.isCompleted = true;
      await this.userTrainingRepo.save(ut);
    }

    const certificateNumber = this.buildCertificateNumber();
    const trainingTitle =
      trainings.length === 1
        ? trainings[0].title
        : `${await this.roleLabel(curriculumKey)} Training (${trainings.length} modules)`;

    const certificate = await this.certificateRepo.save(
      this.certificateRepo.create({
        userId,
        trainingId: trainings[0].id,
        userTrainingId: progressMap.get(trainings[0].id)?.id ?? null,
        certificateNumber,
        recipientName: (await this.resolveFullNames([userId])).get(userId) || user.fullName,
        trainingTitle,
        role: curriculumKey,
        issuedAt: now,
        validUntil: expiresAt,
      }),
    );

    await this.historyRepo.save(
      this.historyRepo.create({
        userId,
        trainingId: trainings[0].id,
        certificateId: certificate.id,
        completedAt: now,
        expiresAt,
        resetReason: null,
      }),
    );

    const status = await this.resolveTrainingStatus(userId, role);
    const [certificateWithLabel] = await this.enrichCertificatesWithRoleLabel([
      certificate,
    ]);
    return {
      code: HttpStatus.OK,
      message: 'Certificate generated successfully',
      data: { certificate: certificateWithLabel, status },
    };
  }

  async getMyCertificates(
    userId: string,
  ): Promise<
    APIResponseInterface<
      Array<TrainingCertificate & { roleLabel: string }>
    >
  > {
    const rows = await this.certificateRepo.find({
      where: { userId },
      order: { issuedAt: 'DESC' },
    });
    return {
      code: HttpStatus.OK,
      message: 'Certificates fetched successfully',
      data: await this.enrichCertificatesWithRoleLabel(rows),
    };
  }

  async getCertificateById(
    userId: string,
    certificateId: string,
    isSuperAdmin = false,
  ): Promise<APIResponseInterface<TrainingCertificate & { roleLabel: string }>> {
    const row = await this.certificateRepo.findOne({
      where: isSuperAdmin
        ? { id: certificateId }
        : { id: certificateId, userId },
    });
    if (!row) throw new NotFoundException('Certificate not found');
    const [enriched] = await this.enrichCertificatesWithRoleLabel([row]);
    return {
      code: HttpStatus.OK,
      message: 'Certificate fetched successfully',
      data: enriched,
    };
  }

  /** Super Admin: certificates for a field agent (by field_assistants.id). */
  async getCertificatesByFieldAssistant(
    fieldAssistantId: string,
  ): Promise<
    APIResponseInterface<{
      subjectName: string;
      subjectType: 'FIELD_AGENT';
      certificates: Array<
        TrainingCertificate & { userName?: string; userEmail?: string }
      >;
    }>
  > {
    const fa = await this.fieldAssistantRepo.findOne({
      where: { id: fieldAssistantId },
    });
    if (!fa) throw new NotFoundException('Field agent not found');

    const subjectName =
      fa.fullName ||
      [fa.firstName, fa.middleName, fa.lastName].filter(Boolean).join(' ') ||
      fa.fieldAgentId ||
      'Field Agent';

    if (!fa.userId) {
      return {
        code: HttpStatus.OK,
        message: 'No login user linked to this field agent yet',
        data: { subjectName, subjectType: 'FIELD_AGENT', certificates: [] },
      };
    }

    const user = await this.userRepo.findOne({ where: { id: fa.userId } });
    const rows = await this.certificateRepo.find({
      where: { userId: fa.userId },
      order: { issuedAt: 'DESC' },
    });

    const withLabels = await this.enrichCertificatesWithRoleLabel(rows);
    return {
      code: HttpStatus.OK,
      message: 'Certificates fetched successfully',
      data: {
        subjectName,
        subjectType: 'FIELD_AGENT',
        certificates: withLabels.map((c) => ({
          ...c,
          userName: user?.fullName,
          userEmail: user?.email,
        })),
      },
    };
  }

  /** Super Admin: certificates for CLIENT_ADMIN users belonging to a client. */
  async getCertificatesByClient(clientId: string): Promise<
    APIResponseInterface<{
      subjectName: string;
      subjectType: 'CLIENT';
      certificates: Array<
        TrainingCertificate & { userName?: string; userEmail?: string }
      >;
    }>
  > {
    const client = await this.clientRepo.findOne({ where: { id: clientId } });
    if (!client) throw new NotFoundException('Client not found');

    const users = await this.userRepo
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.client', 'client')
      .where('client.id = :clientId', { clientId })
      .andWhere('user.role = :role', { role: Role.CLIENT_ADMIN })
      .getMany();

    const subjectName =
      client.companyName || client.bankVendorName || client.email || 'Client';

    if (!users.length) {
      return {
        code: HttpStatus.OK,
        message: 'No client admin users found for this client',
        data: { subjectName, subjectType: 'CLIENT', certificates: [] },
      };
    }

    const userIds = users.map((u) => u.id);
    const rows = await this.certificateRepo.find({
      where: { userId: In(userIds) },
      order: { issuedAt: 'DESC' },
    });

    const userMap = new Map(users.map((u) => [u.id, u]));
    const withLabels = await this.enrichCertificatesWithRoleLabel(rows);
    return {
      code: HttpStatus.OK,
      message: 'Certificates fetched successfully',
      data: {
        subjectName,
        subjectType: 'CLIENT',
        certificates: withLabels.map((c) => {
          const u = userMap.get(c.userId);
          return {
            ...c,
            userName: u?.fullName,
            userEmail: u?.email,
          };
        }),
      },
    };
  }

  /** Admin: certificates for any user id (internal / client / field login). */
  async getCertificatesByUser(userId: string): Promise<
    APIResponseInterface<{
      subjectName: string;
      subjectType: 'USER';
      certificates: Array<
        TrainingCertificate & {
          userName?: string;
          userEmail?: string;
          examScore?: number | null;
          examResult?: string | null;
        }
      >;
    }>
  > {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    const rows = await this.certificateRepo.find({
      where: { userId },
      order: { issuedAt: 'DESC' },
    });

    const withExam = await this.enrichCertificatesWithExam(userId, rows);
    const enriched = await this.enrichCertificatesWithRoleLabel(withExam);

    return {
      code: HttpStatus.OK,
      message: 'Certificates fetched successfully',
      data: {
        subjectName: user.fullName || user.email || 'User',
        subjectType: 'USER',
        certificates: enriched.map((c) => ({
          ...c,
          userName: user.fullName,
          userEmail: user.email,
        })),
      },
    };
  }

  /**
   * Admin: users who completed a training lesson (and optional certificate / exam score).
   */
  async getTrainingCompleters(trainingId: string): Promise<
    APIResponseInterface<{
      trainingId: string;
      trainingTitle: string;
      role: string;
      completers: Array<{
        userId: string;
        fullName: string;
        email: string;
        role: string;
        customRoleName: string | null;
        completedAt: string | null;
        certificateId: string | null;
        certificateNumber: string | null;
        issuedAt: string | null;
        validUntil: string | null;
        examScore: number | null;
        examResult: string | null;
      }>;
    }>
  > {
    const training = await this.trainingRepo.findOne({ where: { id: trainingId } });
    if (!training) throw new NotFoundException('Training not found');

    const progressRows = await this.userTrainingRepo.find({
      where: { trainingId, isCompleted: true },
      order: { completedAt: 'DESC' },
    });

    if (!progressRows.length) {
      return {
        code: HttpStatus.OK,
        message: 'No completers found',
        data: {
          trainingId: training.id,
          trainingTitle: training.title,
          role: training.role,
          completers: [],
        },
      };
    }

    const userIds = [...new Set(progressRows.map((p) => p.userId))];
    const users = await this.userRepo.find({
      where: { id: In(userIds) },
      relations: ['customRole'],
    });
    const userMap = new Map(users.map((u) => [u.id, u]));

    const certs = await this.certificateRepo.find({
      where: { userId: In(userIds) },
      order: { issuedAt: 'DESC' },
    });
    // Prefer cert linked to this training, else latest for user
    const certByUser = new Map<string, TrainingCertificate>();
    for (const c of certs) {
      if (c.trainingId === trainingId) {
        if (!certByUser.has(c.userId)) certByUser.set(c.userId, c);
      }
    }
    for (const c of certs) {
      if (!certByUser.has(c.userId)) certByUser.set(c.userId, c);
    }

    const attempts = await this.examAttemptRepo.find({
      where: { trainingId, userId: In(userIds), isPassed: true },
      order: { createdAt: 'DESC' },
    });
    const attemptByUser = new Map<string, TrainingExamAttempt>();
    for (const a of attempts) {
      if (!attemptByUser.has(a.userId)) attemptByUser.set(a.userId, a);
    }

    const completers = progressRows.map((p) => {
      const u = userMap.get(p.userId);
      const cert = certByUser.get(p.userId);
      const attempt = attemptByUser.get(p.userId);
      return {
        userId: p.userId,
        fullName: u?.fullName || '—',
        email: u?.email || '—',
        role: String(u?.role || ''),
        customRoleName: u?.customRole?.name ?? null,
        completedAt: p.completedAt ? p.completedAt.toISOString() : null,
        certificateId: cert?.id ?? null,
        certificateNumber: cert?.certificateNumber ?? null,
        issuedAt: cert?.issuedAt ? cert.issuedAt.toISOString() : null,
        validUntil: cert?.validUntil ? cert.validUntil.toISOString() : null,
        examScore: attempt ? Number(attempt.score) : null,
        examResult: attempt?.result ?? null,
      };
    });

    return {
      code: HttpStatus.OK,
      message: 'Training completers fetched successfully',
      data: {
        trainingId: training.id,
        trainingTitle: training.title,
        role: training.role,
        completers,
      },
    };
  }

  private async enrichCertificatesWithExam(
    userId: string,
    certificates: TrainingCertificate[],
  ): Promise<
    Array<
      TrainingCertificate & {
        examScore?: number | null;
        examResult?: string | null;
      }
    >
  > {
    if (!certificates.length) return [];
    const trainingIds = [...new Set(certificates.map((c) => c.trainingId))];
    const attempts = await this.examAttemptRepo.find({
      where: { userId, trainingId: In(trainingIds), isPassed: true },
      order: { createdAt: 'DESC' },
    });
    const latestByTraining = new Map<string, TrainingExamAttempt>();
    for (const a of attempts) {
      if (!latestByTraining.has(a.trainingId)) latestByTraining.set(a.trainingId, a);
    }
    return certificates.map((c) => {
      const a = latestByTraining.get(c.trainingId);
      return {
        ...c,
        examScore: a ? Number(a.score) : null,
        examResult: a?.result ?? null,
      };
    });
  }

  /** Resolve custom-role UUIDs to readable names for certificate display. */
  private async enrichCertificatesWithRoleLabel<T extends TrainingCertificate>(
    certificates: T[],
  ): Promise<Array<T & { roleLabel: string }>> {
    if (!certificates.length) return [];
    const labelCache = new Map<string, string>();
    const result: Array<T & { roleLabel: string }> = [];
    for (const c of certificates) {
      let label = labelCache.get(c.role);
      if (!label) {
        label = await this.roleLabel(c.role);
        // Never expose a raw UUID on the certificate face.
        if (this.looksLikeUuid(label)) {
          label = c.trainingTitle || 'Assigned role';
        }
        labelCache.set(c.role, label);
      }
      result.push({ ...c, roleLabel: label });
    }
    const names = await this.resolveFullNames([...new Set(certificates.map((c) => c.userId))]);
    return result.map((c) => ({ ...c, recipientName: names.get(c.userId) || c.recipientName }));
  }

  /** Full name per user: field agents use first + middle + last from their profile. */
  private async resolveFullNames(userIds: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const ids = userIds.filter(Boolean);
    if (!ids.length) return map;
    const users = await this.userRepo.find({ where: { id: In(ids) } });
    for (const u of users) {
      if (u.fullName?.trim()) map.set(u.id, u.fullName.trim());
    }
    const agents = await this.fieldAssistantRepo.find({ where: { userId: In(ids) } });
    for (const fa of agents) {
      const parts = [fa.firstName, fa.middleName, fa.lastName].map((p) => p?.trim()).filter(Boolean).join(' ');
      const name = parts || fa.fullName?.trim();
      if (fa.userId && name) map.set(fa.userId, name);
    }
    return map;
  }

  private looksLikeUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value || '',
    );
  }

  // ---------- Internals ----------

  private emptyGateStatus(
    resetDurationDays: number,
    bufferDays: number,
    curriculumKey: string | null = null,
  ): TrainingGateStatus {
    return {
      required: false,
      completed: true,
      allVideosCompleted: true,
      certificateGenerated: false,
      phase: 'NOT_REQUIRED',
      canSkip: false,
      renewalAvailable: false,
      daysRemaining: null,
      bufferEndsAt: null,
      bufferDays,
      reminderDays: DEFAULT_TRAINING_REMINDER_DAYS,
      curriculumKey,
      trainings: [],
      currentTraining: null,
      training: null,
      userTraining: null,
      expiresAt: null,
      resetDurationDays,
      progress: { completed: 0, total: 0 },
    };
  }

  private async resolveTrainingStatus(
    userId: string,
    role: string,
  ): Promise<TrainingGateStatus> {
    const curriculumKey = await this.resolveCurriculumKey(userId, role);

    if (!curriculumKey) {
      return this.emptyGateStatus(
        DEFAULT_RESET_DAYS,
        DEFAULT_TRAINING_BUFFER_DAYS,
        null,
      );
    }

    const trainings = await this.getActiveTrainingsForRole(curriculumKey);
    if (!trainings.length) {
      return this.emptyGateStatus(
        DEFAULT_RESET_DAYS,
        DEFAULT_TRAINING_BUFFER_DAYS,
        curriculumKey,
      );
    }

    const { durationDays: resetDurationDays, bufferDays } =
      this.getCurriculumValidity(trainings);

    const lifecycle = await this.getLifecycleForUser(userId, trainings, bufferDays);
    await this.applyExpiryResets(userId, trainings, lifecycle);

    // Re-read lifecycle after possible progress reset
    const lifecycleAfter = await this.getLifecycleForUser(userId, trainings, bufferDays);

    const progressMap = await this.getUserProgressMap(
      userId,
      trainings.map((t) => t.id),
    );

    const questionCounts = await this.questionRepo
      .createQueryBuilder('q')
      .select('q.training_id', 'trainingId')
      .addSelect('COUNT(*)', 'cnt')
      .where('q.training_id IN (:...ids)', { ids: trainings.map((t) => t.id) })
      .andWhere('q.is_active = :active', { active: true })
      .groupBy('q.training_id')
      .getRawMany<{ trainingId: string; cnt: string }>();
    const qCountMap = new Map(
      questionCounts.map((r) => [r.trainingId, Number(r.cnt) || 0]),
    );
    const latestAttempts = await this.examAttemptRepo.find({
      where: { userId, trainingId: In(trainings.map((t) => t.id)) },
      order: { createdAt: 'DESC' },
    });
    const latestAttemptMap = new Map<string, TrainingExamAttempt>();
    for (const a of latestAttempts) {
      if (!latestAttemptMap.has(a.trainingId)) latestAttemptMap.set(a.trainingId, a);
    }

    // During VALID phase, lessons are complete for this cycle (renewal locked).
    const forceCompleted = lifecycleAfter.phase === 'VALID';

    let foundCurrent = false;
    const items: TrainingItemStatus[] = trainings.map((training) => {
      const ut = progressMap.get(training.id);
      const isCompleted = forceCompleted || !!ut?.isCompleted;
      let isCurrent = false;
      let isLocked = false;
      if (!isCompleted) {
        if (!foundCurrent) {
          isCurrent = true;
          foundCurrent = true;
        } else {
          isLocked = true;
        }
      }
      const attempt = latestAttemptMap.get(training.id) || null;
      return {
        training,
        isCompleted,
        completedAt: ut?.completedAt ? ut.completedAt.toISOString() : null,
        isCurrent,
        isLocked: forceCompleted ? true : isLocked,
        hasExam: (qCountMap.get(training.id) || 0) > 0,
        examPassed: !!attempt?.isPassed,
        lastExamResult: attempt?.result ?? null,
        lastExamScore: attempt ? Number(attempt.score) : null,
      };
    });
    const completedCount = items.filter((i) => i.isCompleted).length;
    const allVideosCompleted = completedCount === trainings.length;
    const currentTraining =
      items.find((i) => i.isCurrent)?.training ?? null;
    const currentUt = currentTraining
      ? progressMap.get(currentTraining.id) || null
      : null;

    const validCert = await this.findValidCertificate(
      userId,
      trainings.map((t) => t.id),
    );
    const latestCert = await this.findLatestCertificate(
      userId,
      trainings.map((t) => t.id),
    );
    const certificateGenerated =
      lifecycleAfter.phase === 'VALID' ||
      (lifecycleAfter.phase === 'BUFFER' && !!latestCert) ||
      !!validCert;

    // Modules unlocked during VALID and BUFFER
    const completed = lifecycleAfter.modulesUnlocked && (
      lifecycleAfter.phase === 'VALID' ||
      lifecycleAfter.phase === 'BUFFER' ||
      (allVideosCompleted && !!validCert)
    );

    // New user / locked: required + not completed → gate
    const required = true;
    const gateCompleted =
      lifecycleAfter.phase === 'VALID' || lifecycleAfter.phase === 'BUFFER'
        ? true
        : allVideosCompleted && !!validCert;

    await this.maybeSendTrainingReminders(userId, latestCert, lifecycleAfter);

    return {
      required,
      completed: gateCompleted,
      allVideosCompleted,
      certificateGenerated: certificateGenerated || gateCompleted && lifecycleAfter.phase === 'VALID',
      phase: lifecycleAfter.phase === 'NOT_REQUIRED' ? 'REQUIRED' : lifecycleAfter.phase,
      canSkip: lifecycleAfter.canSkip,
      renewalAvailable: lifecycleAfter.renewalAvailable,
      daysRemaining: lifecycleAfter.daysRemaining,
      bufferEndsAt: lifecycleAfter.bufferEndsAt
        ? lifecycleAfter.bufferEndsAt.toISOString()
        : null,
      bufferDays,
      reminderDays: DEFAULT_TRAINING_REMINDER_DAYS,
      curriculumKey,
      trainings: items,
      currentTraining,
      training: currentTraining,
      userTraining: currentUt,
      expiresAt: lifecycleAfter.expiresAt
        ? lifecycleAfter.expiresAt.toISOString()
        : null,
      resetDurationDays,
      progress: { completed: completedCount, total: trainings.length },
    };
  }



  // ---------- Admin questions ----------

  private validateQuestionPayload(dto: {
    options: TrainingQuestionOption[];
    correctOptionKey: string;
  }): void {
    const keys = dto.options.map((o) => o.key.trim());
    if (new Set(keys).size !== keys.length) {
      throw new BadRequestException('Option keys must be unique');
    }
    if (!keys.includes(dto.correctOptionKey.trim())) {
      throw new BadRequestException('correctOptionKey must match one option key');
    }
  }

  async listQuestions(
    trainingId: string,
  ): Promise<APIResponseInterface<TrainingQuestion[]>> {
    const training = await this.trainingRepo.findOne({ where: { id: trainingId } });
    if (!training) throw new NotFoundException('Training not found');
    const rows = await this.questionRepo.find({
      where: { trainingId },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    return {
      code: HttpStatus.OK,
      message: 'Questions fetched successfully',
      data: rows,
    };
  }

  async createQuestion(
    trainingId: string,
    dto: CreateTrainingQuestionDto,
  ): Promise<APIResponseInterface<TrainingQuestion>> {
    const training = await this.trainingRepo.findOne({ where: { id: trainingId } });
    if (!training) throw new NotFoundException('Training not found');
    const options = dto.options.map((o) => ({
      key: o.key.trim(),
      text: o.text.trim(),
    }));
    this.validateQuestionPayload({ options, correctOptionKey: dto.correctOptionKey });
    const last = await this.questionRepo.find({
      where: { trainingId },
      order: { sortOrder: 'DESC' },
      take: 1,
    });
    const sortOrder = dto.sortOrder !== undefined ? dto.sortOrder : (last[0]?.sortOrder ?? -1) + 1;
    const saved = await this.questionRepo.save(
      this.questionRepo.create({
        trainingId,
        questionText: dto.questionText.trim(),
        options,
        correctOptionKey: dto.correctOptionKey.trim(),
        sortOrder,
        isActive: dto.isActive ?? true,
      }),
    );
    return {
      code: HttpStatus.CREATED,
      message: 'Question created successfully',
      data: saved,
    };
  }

  async updateQuestion(
    trainingId: string,
    questionId: string,
    dto: UpdateTrainingQuestionDto,
  ): Promise<APIResponseInterface<TrainingQuestion>> {
    const row = await this.questionRepo.findOne({ where: { id: questionId, trainingId } });
    if (!row) throw new NotFoundException('Question not found');
    if (dto.questionText !== undefined) row.questionText = dto.questionText.trim();
    if (dto.options !== undefined) {
      row.options = dto.options.map((o) => ({ key: o.key.trim(), text: o.text.trim() }));
    }
    if (dto.correctOptionKey !== undefined) row.correctOptionKey = dto.correctOptionKey.trim();
    if (dto.sortOrder !== undefined) row.sortOrder = dto.sortOrder;
    if (dto.isActive !== undefined) row.isActive = dto.isActive;
    this.validateQuestionPayload({
      options: row.options,
      correctOptionKey: row.correctOptionKey,
    });
    const saved = await this.questionRepo.save(row);
    return {
      code: HttpStatus.OK,
      message: 'Question updated successfully',
      data: saved,
    };
  }

  async deleteQuestion(
    trainingId: string,
    questionId: string,
  ): Promise<APIResponseInterface<null>> {
    const row = await this.questionRepo.findOne({ where: { id: questionId, trainingId } });
    if (!row) throw new NotFoundException('Question not found');
    await this.questionRepo.remove(row);
    return {
      code: HttpStatus.OK,
      message: 'Question deleted successfully',
      data: null,
    };
  }

  // ---------- User exam ----------

  async getExamForUser(
    userId: string,
    role: string,
    trainingId: string,
  ): Promise<
    APIResponseInterface<{
      training: Training;
      questions: PublicExamQuestion[];
      settings: {
        passingMarks: number;
        averagePassingMarks: number;
        failMarks: number;
      };
    }>
  > {
    const curriculumKey = await this.resolveCurriculumKey(userId, role);
    if (!curriculumKey) {
      throw new BadRequestException('Exam is not available for this role');
    }
    const trainings = await this.getActiveTrainingsForRole(curriculumKey);
    const training = trainings.find((t) => t.id === trainingId);
    if (!training) throw new NotFoundException('Training not found for your role');

    const lifecycle = await this.getLifecycleForUser(userId, trainings);
    if (lifecycle.phase === 'VALID') {
      throw new BadRequestException(
        'Certificate is still valid. Renewal exam is available only after expiry.',
      );
    }

    await this.applyExpiryResets(userId, trainings, lifecycle);
    const progressMap = await this.getUserProgressMap(
      userId,
      trainings.map((t) => t.id),
    );
    const current = trainings.find((t) => !progressMap.get(t.id)?.isCompleted);
    if (!current || current.id !== trainingId) {
      throw new BadRequestException('Exam is only available for your current lesson');
    }

    const rows = await this.questionRepo.find({
      where: { trainingId, isActive: true },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    if (!rows.length) {
      throw new BadRequestException('No exam questions configured for this training');
    }

    return {
      code: HttpStatus.OK,
      message: 'Exam loaded successfully',
      data: {
        training,
        questions: rows.map((q) => ({
          id: q.id,
          questionText: q.questionText,
          options: q.options,
          sortOrder: q.sortOrder,
        })),
        settings: {
          passingMarks: Number(training.passingMarks),
          averagePassingMarks: Number(training.averagePassingMarks),
          failMarks: Number(training.failMarks),
        },
      },
    };
  }

  private bandForScore(
    score: number,
    passingMarks: number,
    averagePassingMarks: number,
    failMarks: number,
  ): TrainingExamResultBand {
    if (score >= passingMarks) return 'PASS';
    if (score >= averagePassingMarks && score >= failMarks) return 'AVERAGE';
    return 'FAIL';
  }

  async submitExam(
    userId: string,
    role: string,
    trainingId: string,
    dto: SubmitTrainingExamDto,
  ): Promise<
    APIResponseInterface<{
      attempt: TrainingExamAttempt;
      status: TrainingGateStatus;
      lessonCompleted: boolean;
    }>
  > {
    const curriculumKey = await this.resolveCurriculumKey(userId, role);
    if (!curriculumKey) {
      throw new BadRequestException('Exam is not available for this role');
    }
    const trainings = await this.getActiveTrainingsForRole(curriculumKey);
    const training = trainings.find((t) => t.id === trainingId);
    if (!training) throw new NotFoundException('Training not found for your role');

    const lifecycle = await this.getLifecycleForUser(userId, trainings);
    if (lifecycle.phase === 'VALID') {
      throw new BadRequestException(
        'Certificate is still valid. Renewal exam is available only after expiry.',
      );
    }

    await this.applyExpiryResets(userId, trainings, lifecycle);
    const progressMap = await this.getUserProgressMap(
      userId,
      trainings.map((t) => t.id),
    );
    const current = trainings.find((t) => !progressMap.get(t.id)?.isCompleted);
    if (!current || current.id !== trainingId) {
      throw new BadRequestException('Exam is only available for your current lesson');
    }

    const questions = await this.questionRepo.find({
      where: { trainingId, isActive: true },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    if (!questions.length) {
      throw new BadRequestException('No exam questions configured for this training');
    }

    const answerMap = new Map(
      dto.answers.map((a) => [a.questionId, a.selectedOptionKey.trim()]),
    );
    const graded: TrainingExamAnswerRow[] = [];
    let correct = 0;
    for (const q of questions) {
      const selected = answerMap.get(q.id) || '';
      const isCorrect = selected === q.correctOptionKey;
      if (isCorrect) correct += 1;
      graded.push({
        questionId: q.id,
        selectedOptionKey: selected,
        isCorrect,
      });
    }

    const total = questions.length;
    const score = Math.round((correct / total) * 10000) / 100;
    const passingMarks = Number(training.passingMarks);
    const averagePassingMarks = Number(training.averagePassingMarks);
    const failMarks = Number(training.failMarks);
    const result = this.bandForScore(
      score,
      passingMarks,
      averagePassingMarks,
      failMarks,
    );
    const isPassed = result === 'PASS' || result === 'AVERAGE';

    const attempt = await this.examAttemptRepo.save(
      this.examAttemptRepo.create({
        userId,
        trainingId,
        score,
        result,
        isPassed,
        totalQuestions: total,
        correctAnswers: correct,
        answers: graded,
        passingMarks,
        averagePassingMarks,
        failMarks,
      }),
    );

    let lessonCompleted = false;
    if (isPassed) {
      const now = new Date();
      let userTraining = progressMap.get(trainingId) || null;
      if (!userTraining) {
        userTraining = this.userTrainingRepo.create({ userId, trainingId });
      }
      userTraining.isCompleted = true;
      userTraining.completedAt = now;
      userTraining.expiresAt = null;
      await this.userTrainingRepo.save(userTraining);
      await this.historyRepo.save(
        this.historyRepo.create({
          userId,
          trainingId,
          certificateId: null,
          completedAt: now,
          expiresAt: null,
          resetReason: null,
        }),
      );
      lessonCompleted = true;
    }

    const status = await this.resolveTrainingStatus(userId, role);
    return {
      code: HttpStatus.OK,
      message: isPassed
        ? result === 'PASS'
          ? 'Exam passed. Lesson completed.'
          : 'Average pass. Lesson completed.'
        : 'Exam failed. Please retry after reviewing the video.',
      data: { attempt, status, lessonCompleted },
    };
  }

  private async applyExpiryResets(
    userId: string,
    trainings: Training[],
    lifecycle?: Awaited<ReturnType<TrainingService['getLifecycleForUser']>>,
  ): Promise<void> {
    if (!trainings.length) return;
    const life =
      lifecycle || (await this.getLifecycleForUser(userId, trainings));

    // Reset progress when certificate has expired (BUFFER or LOCKED) so renewal can start.
    // During BUFFER modules stay unlocked via phase; after LOCKED user is gated.
    if (life.phase !== 'BUFFER' && life.phase !== 'LOCKED') {
      return;
    }

    const ids = trainings.map((t) => t.id);
    const rows = await this.userTrainingRepo.find({
      where: { userId, trainingId: In(ids) },
    });
    const now = new Date();
    for (const userTraining of rows) {
      if (!userTraining.isCompleted) continue;
      // Only clear rows that belonged to the expired cycle (had expiresAt set)
      if (!userTraining.expiresAt) continue;
      if (userTraining.expiresAt.getTime() > now.getTime()) continue;

      const expiredAt = userTraining.expiresAt;
      const completedAt = userTraining.completedAt || now;
      userTraining.isCompleted = false;
      userTraining.expiresAt = null;
      await this.userTrainingRepo.save(userTraining);
      await this.historyRepo.save(
        this.historyRepo.create({
          userId,
          trainingId: userTraining.trainingId,
          certificateId: null,
          completedAt,
          expiresAt: expiredAt,
          resetReason:
            life.phase === 'BUFFER' ? 'DURATION_EXPIRED_BUFFER' : 'DURATION_EXPIRED',
        }),
      );
    }
  }

  private async getLifecycleForUser(
    userId: string,
    trainings: Training[],
    bufferDays?: number,
  ) {
    const buf = bufferDays ?? (await this.getBufferDays());
    const latest = await this.findLatestCertificate(
      userId,
      trainings.map((t) => t.id),
    );
    return resolvePhase({
      hasCurriculum: trainings.length > 0,
      validUntil: latest?.validUntil ?? null,
      bufferDays: buf,
    });
  }

  private async resolveCurriculumKey(
    userId: string,
    systemRole: string,
  ): Promise<string | null> {
    if (systemRole === Role.SUPER_ADMIN) return null;

    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) return null;

    // Prefer custom-role curriculum (Manager / HR / etc.)
    if (user.customRoleId) {
      const customTrainings = await this.getActiveTrainingsForRole(user.customRoleId);
      if (customTrainings.length) return user.customRoleId;
    }

    // System-role curriculum (FIELD_AGENT, CLIENT_ADMIN, …)
    const systemTrainings = await this.getActiveTrainingsForRole(systemRole);
    if (systemTrainings.length) return systemRole;

    return null;
  }

  private async getUserProgressMap(
    userId: string,
    trainingIds: string[],
  ): Promise<Map<string, UserTraining>> {
    const map = new Map<string, UserTraining>();
    if (!trainingIds.length) return map;
    const rows = await this.userTrainingRepo.find({
      where: { userId, trainingId: In(trainingIds) },
    });
    for (const row of rows) {
      map.set(row.trainingId, row);
    }
    return map;
  }

  private async findValidCertificate(
    userId: string,
    trainingIds: string[],
  ): Promise<TrainingCertificate | null> {
    if (!trainingIds.length) return null;
    const rows = await this.certificateRepo.find({
      where: { userId, trainingId: In(trainingIds) },
      order: { issuedAt: 'DESC' },
    });
    const now = Date.now();
    return (
      rows.find((c) => !c.validUntil || c.validUntil.getTime() > now) || null
    );
  }

  private async findLatestCertificate(
    userId: string,
    trainingIds: string[],
  ): Promise<TrainingCertificate | null> {
    if (!trainingIds.length) return null;
    const rows = await this.certificateRepo.find({
      where: { userId, trainingId: In(trainingIds) },
      order: { issuedAt: 'DESC' },
      take: 1,
    });
    return rows[0] || null;
  }

  private async getActiveTrainingsForRole(
    role: TrainingTargetRole,
  ): Promise<Training[]> {
    return this.trainingRepo.find({
      where: { role, isActive: true },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
  }

  private async nextSortOrder(role: TrainingTargetRole): Promise<number> {
    const last = await this.trainingRepo.findOne({
      where: { role },
      order: { sortOrder: 'DESC' },
    });
    return (last?.sortOrder ?? -1) + 1;
  }

  private async getResetDurationDays(): Promise<number> {
    const row = await this.settingsRepo.findOne({
      where: { key: TRAINING_RESET_DURATION_KEY },
    });
    if (!row || !row.status) return DEFAULT_RESET_DAYS;
    const n = Number(row.value);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_RESET_DAYS;
  }

  private async getResetDurationDaysForKey(roleKey: string): Promise<number> {
    const map = await this.getRoleDurationMap();
    const override = map[roleKey];
    if (Number.isFinite(override) && override > 0) return Math.floor(override);
    return this.getResetDurationDays();
  }

  private async getBufferDays(): Promise<number> {
    const row = await this.settingsRepo.findOne({
      where: { key: TRAINING_BUFFER_DAYS_KEY },
    });
    if (!row || !row.status) return DEFAULT_TRAINING_BUFFER_DAYS;
    const n = Number(row.value);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_TRAINING_BUFFER_DAYS;
  }

  private async getRoleDurationMap(): Promise<Record<string, number>> {
    const row = await this.settingsRepo.findOne({
      where: { key: TRAINING_ROLE_DURATION_KEY },
    });
    if (!row?.value) return {};
    try {
      const parsed = JSON.parse(row.value);
      if (!parsed || typeof parsed !== 'object') return {};
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        const n = Number(v);
        if (k && Number.isFinite(n) && n > 0) out[k] = Math.floor(n);
      }
      return out;
    } catch {
      return {};
    }
  }

  private async buildRoleDurationList(
    map: Record<string, number>,
    defaultDays: number,
  ): Promise<Array<{ roleKey: string; roleLabel: string; durationDays: number }>> {
    const keys = new Set<string>([
      Role.FIELD_AGENT,
      Role.CLIENT_ADMIN,
      ...Object.keys(map),
    ]);
    const distinctRoles = await this.trainingRepo
      .createQueryBuilder('t')
      .select('DISTINCT t.role', 'role')
      .getRawMany<{ role: string }>();
    for (const r of distinctRoles) {
      if (r.role) keys.add(r.role);
    }

    const rows: Array<{ roleKey: string; roleLabel: string; durationDays: number }> = [];
    for (const key of keys) {
      rows.push({
        roleKey: key,
        roleLabel: await this.roleLabel(key),
        durationDays: map[key] ?? defaultDays,
      });
    }
    rows.sort((a, b) => a.roleLabel.localeCompare(b.roleLabel));
    return rows;
  }

  private async upsertSetting(
    key: string,
    value: string,
    description: string,
  ): Promise<void> {
    let row = await this.settingsRepo.findOne({ where: { key } });
    if (!row) {
      row = this.settingsRepo.create({
        key,
        value,
        description,
        category: 'TRAINING',
        status: true,
      });
    } else {
      row.value = value;
      row.status = true;
      row.category = row.category || 'TRAINING';
      row.description = row.description || description;
    }
    await this.settingsRepo.save(row);
  }

  private async maybeSendTrainingReminders(
    userId: string,
    certificate: TrainingCertificate | null,
    lifecycle: ReturnType<typeof resolvePhase>,
  ): Promise<void> {
    if (!this.notificationService || !certificate?.validUntil) return;

    const noticeDate = utcDateKey();
    if (lifecycle.phase === 'VALID') {
      const daysLeft = lifecycle.daysRemaining;
      if (
        daysLeft != null &&
        daysLeft >= 1 &&
        daysLeft <= DEFAULT_TRAINING_REMINDER_DAYS
      ) {
        await this.sendTrainingNoticeOnce({
          userId,
          certificateId: certificate.id,
          noticeType: 'EXPIRY_REMINDER',
          noticeDate,
          daysRemaining: daysLeft,
          title: 'Training certificate expiring soon',
          body:
            daysLeft === 1
              ? 'Your training certificate expires tomorrow. Please renew after expiry.'
              : `Your training certificate is due to expire in ${daysLeft} days.`,
        });
      }
      return;
    }

    if (lifecycle.phase === 'BUFFER') {
      const daysLeft = lifecycle.daysRemaining ?? 0;
      await this.sendTrainingNoticeOnce({
        userId,
        certificateId: certificate.id,
        noticeType: 'BUFFER_REMINDER',
        noticeDate,
        daysRemaining: daysLeft,
        title: 'Training renewal buffer period',
        body:
          daysLeft <= 1
            ? 'Your certificate has expired. Complete training today — modules will lock after the buffer period.'
            : `Your certificate has expired. You have ${daysLeft} buffer day(s) left to renew (Skip is available). Modules stay enabled during the buffer.`,
      });
    }
  }

  private async sendTrainingNoticeOnce(input: {
    userId: string;
    certificateId: string;
    noticeType: TrainingNoticeType;
    noticeDate: string;
    daysRemaining: number | null;
    title: string;
    body: string;
  }): Promise<void> {
    const existing = await this.noticeLogRepo.findOne({
      where: {
        userId: input.userId,
        certificateId: input.certificateId,
        noticeType: input.noticeType,
        noticeDate: input.noticeDate,
      },
    });
    if (existing) return;

    try {
      await this.noticeLogRepo.save(
        this.noticeLogRepo.create({
          userId: input.userId,
          certificateId: input.certificateId,
          noticeType: input.noticeType,
          noticeDate: input.noticeDate,
          daysRemaining: input.daysRemaining,
        }),
      );
    } catch {
      // Unique constraint race — another request already logged today
      return;
    }

    try {
      await this.notificationService?.sendSystemNotification({
        userId: input.userId,
        subject: input.title,
        title: input.title,
        messageText: input.body,
        icon: 'warning',
        ctaUrl: '/training',
      });
    } catch (err) {
      this.logger.warn(
        `Failed to send training notification to ${input.userId}: ${String(err)}`,
      );
    }
  }

  /** Daily sweep: send reminders for users approaching expiry or in buffer. */
  async processDailyTrainingReminders(): Promise<{ processed: number }> {
    const bufferDays = await this.getBufferDays();
    const now = new Date();
    const windowStart = addDays(now, -bufferDays - 1);
    const windowEnd = addDays(now, DEFAULT_TRAINING_REMINDER_DAYS + 1);

    const certs = await this.certificateRepo
      .createQueryBuilder('c')
      .where('c.valid_until IS NOT NULL')
      .andWhere('c.valid_until BETWEEN :start AND :end', {
        start: windowStart,
        end: windowEnd,
      })
      .orderBy('c.issued_at', 'DESC')
      .getMany();

    const seen = new Set<string>();
    let processed = 0;
    for (const cert of certs) {
      if (seen.has(cert.userId)) continue;
      seen.add(cert.userId);
      const user = await this.userRepo.findOne({ where: { id: cert.userId } });
      if (!user) continue;
      await this.resolveTrainingStatus(user.id, String(user.role));
      processed += 1;
    }
    this.logger.log(`Training reminder sweep processed ${processed} users`);
    return { processed };
  }

  private buildCertificateNumber(): string {
    const stamp = new Date()
      .toISOString()
      .replace(/[-:TZ.]/g, '')
      .slice(0, 14);
    const rand = Math.floor(Math.random() * 9000 + 1000);
    return `CERT-${stamp}-${rand}`;
  }

  private async roleLabel(role: string): Promise<string> {
    if (role === Role.FIELD_AGENT) return 'Field Agent';
    if (role === Role.CLIENT_ADMIN) return 'Client Admin';
    if (role === Role.CLIENT_USER) return 'Client User';
    if (role === Role.INTERNAL_USER) return 'Internal User';
    const custom = await this.roleRepo.findOne({ where: { id: role } });
    if (custom?.name) return custom.name;
    return role;
  }
}
