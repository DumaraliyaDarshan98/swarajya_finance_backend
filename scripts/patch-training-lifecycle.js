/**
 * Patches training.service.ts for role-based lifecycle.
 * Run: node scripts/patch-training-lifecycle.js
 */
const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, '..', 'src/modules/training/services/training.service.ts');
let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

function replaceOnce(label, from, to) {
  const normalizedFrom = from.replace(/\r\n/g, '\n');
  if (!s.includes(normalizedFrom)) {
    console.error('MISSING block:', label);
    console.error('Looking for start:', normalizedFrom.slice(0, 80));
    process.exit(1);
  }
  s = s.replace(normalizedFrom, to);
  console.log('Patched:', label);
}

replaceOnce(
  'list filter',
  `if (role === 'FIELD_AGENT' || role === 'CLIENT_ADMIN') {
      where.role = role;
    }`,
  `if (role && String(role).trim()) {
      where.role = String(role).trim();
    }`,
);

replaceOnce(
  'getResetDuration return shape',
  `  async getResetDuration(): Promise<
    APIResponseInterface<{ durationDays: number }>
  > {
    const days = await this.getResetDurationDays();
    return {
      code: HttpStatus.OK,
      message: 'Training reset duration fetched successfully',
      data: { durationDays: days },
    };
  }`,
  `  async getResetDuration(): Promise<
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
  }`,
);

replaceOnce(
  'updateResetDuration signature',
  `  async updateResetDuration(
    durationDays: number,
  ): Promise<APIResponseInterface<{ durationDays: number }>> {
    const days = Number(durationDays);
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      throw new BadRequestException(
        'Training reset duration must be between 1 and 3650 days',
      );
    }

    let row = await this.settingsRepo.findOne({
      where: { key: TRAINING_RESET_DURATION_KEY },
    });
    if (!row) {
      row = this.settingsRepo.create({
        key: TRAINING_RESET_DURATION_KEY,
        value: String(Math.floor(days)),
        description:
          'Number of days after which user training expires and must be completed again',
        category: 'TRAINING',
        status: true,
      });
    } else {
      row.value = String(Math.floor(days));
      row.status = true;
      row.category = row.category || 'TRAINING';
      row.description =
        row.description ||
        'Number of days after which user training expires and must be completed again';
    }
    await this.settingsRepo.save(row);

    return {
      code: HttpStatus.OK,
      message: 'Training reset duration updated successfully',
      data: { durationDays: Math.floor(days) },
    };
  }`,
  `  async updateResetDuration(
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
  }`,
);

replaceOnce(
  'completeTraining role gate',
  `    if (role !== Role.FIELD_AGENT && role !== Role.CLIENT_ADMIN) {
      throw new BadRequestException('Training is not required for this role');
    }

    const trainings = await this.getActiveTrainingsForRole(
      role as TrainingTargetRole,
    );
    if (!trainings.length) {
      throw new BadRequestException('No active training assigned for your role');
    }

    const target = trainings.find((t) => t.id === trainingId);
    if (!target) {
      throw new BadRequestException('Training video not found for your role');
    }

    await this.applyExpiryResets(userId, trainings);`,
  `    const curriculumKey = await this.resolveCurriculumKey(userId, role);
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

    await this.applyExpiryResets(userId, trainings, lifecycle);`,
);

replaceOnce(
  'generateCertificate gate',
  `    if (role !== Role.FIELD_AGENT && role !== Role.CLIENT_ADMIN) {
      throw new BadRequestException('Training is not required for this role');
    }

    const trainings = await this.getActiveTrainingsForRole(
      role as TrainingTargetRole,
    );
    if (!trainings.length) {
      throw new BadRequestException('No active training assigned for your role');
    }

    await this.applyExpiryResets(userId, trainings);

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

    const resetDays = await this.getResetDurationDays();
    const now = new Date();
    const expiresAt = new Date(now);
    expiresAt.setDate(expiresAt.getDate() + resetDays);`,
  `    const curriculumKey = await this.resolveCurriculumKey(userId, role);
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

    const resetDays = await this.getResetDurationDaysForKey(curriculumKey);
    const now = new Date();
    const expiresAt = addDays(now, resetDays);`,
);

replaceOnce(
  'certificate role snapshot',
  `        : \`\${this.roleLabel(role)} Training (\${trainings.length} modules)\`;

    const certificate = await this.certificateRepo.save(
      this.certificateRepo.create({
        userId,
        trainingId: trainings[0].id,
        userTrainingId: progressMap.get(trainings[0].id)?.id ?? null,
        certificateNumber,
        recipientName: user.fullName,
        trainingTitle,
        role,`,
  `        : \`\${await this.roleLabel(curriculumKey)} Training (\${trainings.length} modules)\`;

    const certificate = await this.certificateRepo.save(
      this.certificateRepo.create({
        userId,
        trainingId: trainings[0].id,
        userTrainingId: progressMap.get(trainings[0].id)?.id ?? null,
        certificateNumber,
        recipientName: user.fullName,
        trainingTitle,
        role: curriculumKey,`,
);

// Exam gates
replaceOnce(
  'getExamForUser gate',
  `    if (role !== Role.FIELD_AGENT && role !== Role.CLIENT_ADMIN) {
      throw new BadRequestException('Exam is not available for this role');
    }
    const trainings = await this.getActiveTrainingsForRole(role as TrainingTargetRole);
    const training = trainings.find((t) => t.id === trainingId);
    if (!training) throw new NotFoundException('Training not found for your role');

    await this.applyExpiryResets(userId, trainings);`,
  `    const curriculumKey = await this.resolveCurriculumKey(userId, role);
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

    await this.applyExpiryResets(userId, trainings, lifecycle);`,
);

replaceOnce(
  'submitExam gate',
  `    if (role !== Role.FIELD_AGENT && role !== Role.CLIENT_ADMIN) {
      throw new BadRequestException('Exam is not available for this role');
    }
    const trainings = await this.getActiveTrainingsForRole(role as TrainingTargetRole);
    const training = trainings.find((t) => t.id === trainingId);
    if (!training) throw new NotFoundException('Training not found for your role');

    await this.applyExpiryResets(userId, trainings);`,
  `    const curriculumKey = await this.resolveCurriculumKey(userId, role);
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

    await this.applyExpiryResets(userId, trainings, lifecycle);`,
);

fs.writeFileSync(file, s.replace(/\n/g, '\r\n'));
console.log('Core patches done.');
