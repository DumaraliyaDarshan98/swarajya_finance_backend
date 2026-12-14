const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, '..', 'src/modules/training/services/training.service.ts');
let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

const startMarker = '  // ---------- Internals ----------\n\n  private async resolveTrainingStatus(';
const endMarker = '\n\n\n  // ---------- Admin questions ----------';
const start = s.indexOf(startMarker);
const end = s.indexOf(endMarker);
if (start < 0 || end < 0) {
  console.error('markers not found', start, end);
  process.exit(1);
}

const newResolve = `  // ---------- Internals ----------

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
    const bufferDays = await this.getBufferDays();
    const curriculumKey = await this.resolveCurriculumKey(userId, role);
    const resetDurationDays = curriculumKey
      ? await this.getResetDurationDaysForKey(curriculumKey)
      : await this.getResetDurationDays();

    if (!curriculumKey) {
      return this.emptyGateStatus(resetDurationDays, bufferDays, null);
    }

    const trainings = await this.getActiveTrainingsForRole(curriculumKey);
    if (!trainings.length) {
      return this.emptyGateStatus(resetDurationDays, bufferDays, curriculumKey);
    }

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
`;

s = s.slice(0, start) + newResolve + s.slice(end);

// Replace applyExpiryResets through roleLabel
const applyStart = s.indexOf('  private async applyExpiryResets(');
const applyEnd = s.lastIndexOf('}\n');
if (applyStart < 0) {
  console.error('applyExpiryResets not found');
  process.exit(1);
}

const helpers = `  private async applyExpiryResets(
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
              : \`Your training certificate is due to expire in \${daysLeft} days.\`,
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
            : \`Your certificate has expired. You have \${daysLeft} buffer day(s) left to renew (Skip is available). Modules stay enabled during the buffer.\`,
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
        \`Failed to send training notification to \${input.userId}: \${String(err)}\`,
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
    this.logger.log(\`Training reminder sweep processed \${processed} users\`);
    return { processed };
  }

  private buildCertificateNumber(): string {
    const stamp = new Date()
      .toISOString()
      .replace(/[-:TZ.]/g, '')
      .slice(0, 14);
    const rand = Math.floor(Math.random() * 9000 + 1000);
    return \`CERT-\${stamp}-\${rand}\`;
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
`;

s = s.slice(0, applyStart) + helpers;
fs.writeFileSync(file, s.replace(/\n/g, '\r\n'));
console.log('Status + helpers patched OK');
