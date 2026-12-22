import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { CallSession } from '../entities/call-session.entity';
import { PhysicalVerificationCall } from '../entities/physical-verification-call.entity';
import { CallResponse } from '../entities/call-response.entity';
import { CallRecording } from '../entities/call-recording.entity';
import { CallingConfiguration } from '../entities/calling-configuration.entity';
import { PhysicalVerification } from '../../physical-verification/entities/physical-verification.entity';
import { PhysicalVerificationType } from '../../physical-masters/entities/physical-verification-type.entity';
import { PhysicalVerificationSubCategory } from '../../physical-masters/entities/physical-verification-sub-category.entity';
import { CallingAccessService } from './calling-access.service';
import { CallRecordingStorageService } from './call-recording-storage.service';
import { CallingWorkerService } from './calling-worker.service';
import { maskMobile } from '../calling/phone.util';
import type { CallingUser } from '../calling/calling-permissions';

export interface CallHistoryFilters {
  page?: number;
  limit?: number;
  provider?: string;
  status?: string;
  callType?: string;
  triggerStatus?: string;
  verificationTypeId?: string;
  verificationSubtypeId?: string;
  language?: string;
  origin?: string;
  from?: string;
  to?: string;
  search?: string;
  physicalVerificationId?: string;
}

function csvCell(value: unknown): string {
  const s = value == null ? '' : value instanceof Date ? value.toISOString() : String(value);
  // Neutralise spreadsheet formulas.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

@Injectable()
export class CallingReportsService {
  constructor(
    @InjectRepository(CallSession)
    private readonly sessionRepo: Repository<CallSession>,
    @InjectRepository(PhysicalVerificationCall)
    private readonly attemptRepo: Repository<PhysicalVerificationCall>,
    @InjectRepository(CallResponse)
    private readonly responseRepo: Repository<CallResponse>,
    @InjectRepository(CallRecording)
    private readonly recordingRepo: Repository<CallRecording>,
    @InjectRepository(CallingConfiguration)
    private readonly configRepo: Repository<CallingConfiguration>,
    @InjectRepository(PhysicalVerificationType)
    private readonly typeRepo: Repository<PhysicalVerificationType>,
    @InjectRepository(PhysicalVerificationSubCategory)
    private readonly subRepo: Repository<PhysicalVerificationSubCategory>,
    private readonly access: CallingAccessService,
    private readonly recordings: CallRecordingStorageService,
    private readonly worker: CallingWorkerService,
  ) {}

  private recordingPath(attemptId: string): string {
    return `customer-calling/recordings/${attemptId}/audio`;
  }

  /** Attempt rows as sent to the browser: never includes provider recording URLs or raw payloads. */
  async sanitizeAttempts(attempts: PhysicalVerificationCall[], fullNumbers: boolean) {
    const ids = attempts.map((a) => a.id);
    const recs = ids.length ? await this.recordingRepo.find({ where: { callAttemptId: In(ids) } }) : [];
    return attempts.map((a) => {
      const rec = recs.filter((r) => r.callAttemptId === a.id).sort((x, y) => +y.createdAt - +x.createdAt)[0];
      const provider = a.provider || 'exotel';
      const hasRecording = rec?.downloadStatus === 'DOWNLOADED' || (provider === 'exotel' && !!a.recordingUrl?.trim());
      return {
        id: a.id,
        physicalVerificationId: a.physicalVerificationId,
        visitId: a.visitId,
        sessionId: a.sessionId,
        attemptNumber: a.attemptNumber,
        provider,
        callType: a.callType,
        status: a.status,
        rawProviderStatus: a.rawProviderStatus,
        hangupCause: a.hangupCause,
        errorMessage: a.providerErrorMessage ?? ((a.providerResponse?.error as string | undefined) || null),
        callSid: a.callSid,
        providerCallId: a.providerCallId ?? a.callSid,
        providerCallUuid: a.providerCallUuid,
        customerMobile: fullNumbers ? a.customerMobile : maskMobile(a.customerMobile),
        maskedMobile: maskMobile(a.customerMobile),
        recordingDuration: a.recordingDuration,
        durationSeconds: a.recordingDuration,
        startTime: a.startTime,
        endTime: a.endTime,
        answeredAt: a.answeredAt,
        createdBy: a.createdBy,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
        hasRecording,
        recordingStatus: rec?.downloadStatus ?? (hasRecording ? 'PROVIDER' : null),
        // Kept for the existing call-history UI, which shows "Play" when this is set.
        recordingUrl: hasRecording ? this.recordingPath(a.id) : null,
      };
    });
  }

  async caseCalls(physicalVerificationId: string, user: CallingUser) {
    await this.access.assertCaseAccess(physicalVerificationId, user);
    const full = await this.access.canSeeFullNumbers(user);
    const [attempts, sessions] = await Promise.all([
      this.attemptRepo.find({ where: { physicalVerificationId }, order: { createdAt: 'DESC' } }),
      this.sessionRepo.find({ where: { physicalVerificationId }, order: { createdAt: 'DESC' } }),
    ]);
    return {
      calls: await this.sanitizeAttempts(attempts, full),
      sessions: sessions.map((s) => this.sessionSummary(s, full)),
    };
  }

  private sessionSummary(s: CallSession, fullNumbers: boolean) {
    return {
      id: s.id,
      physicalVerificationId: s.physicalVerificationId,
      caseNumber: s.caseNumber,
      provider: s.provider,
      callType: s.callType,
      origin: s.origin,
      triggerStatus: s.triggerStatus,
      previousStatus: s.previousStatus,
      sessionStatus: s.sessionStatus,
      questionnaireStatus: s.questionnaireStatus,
      questionnaireId: s.questionnaireId,
      questionnaireName: s.questionnaireSnapshot?.name ?? null,
      questionnaireVersion: s.questionnaireVersion,
      language: s.language,
      languageNote: s.languageNote,
      customerMobile: fullNumbers ? s.customerMobile : maskMobile(s.customerMobile),
      maskedMobile: maskMobile(s.customerMobile),
      attemptCount: s.attemptCount,
      maxAttempts: s.maxAttempts,
      nextAttemptAt: s.nextAttemptAt,
      lastOutcome: s.lastOutcome,
      failureReason: s.failureReason,
      remarks: s.remarks,
      legalHold: s.legalHold,
      callingConfigurationId: s.callingConfigurationId,
      initiatedBy: s.initiatedBy,
      startedAt: s.startedAt,
      completedAt: s.completedAt,
      createdAt: s.createdAt,
    };
  }

  private async filteredQuery(filters: CallHistoryFilters, user: CallingUser) {
    const qb = this.sessionRepo
      .createQueryBuilder('s')
      .innerJoin(PhysicalVerification, 'pv', 'pv.id = s.physical_verification_id')
      .addSelect(['pv.customerName', 'pv.agreementNumber', 'pv.clientId', 'pv.status']);
    const visible = await this.access.applyCaseVisibility(qb, 'pv', user);
    if (!visible) qb.andWhere('1 = 0');
    if (filters.provider) qb.andWhere('s.provider = :provider', { provider: filters.provider });
    if (filters.status) qb.andWhere('s.session_status = :st', { st: filters.status });
    if (filters.callType) qb.andWhere('s.call_type = :ct', { ct: filters.callType });
    if (filters.triggerStatus) qb.andWhere('s.trigger_status = :ts', { ts: filters.triggerStatus });
    if (filters.verificationTypeId) qb.andWhere('s.verification_type_id = :vt', { vt: filters.verificationTypeId });
    if (filters.verificationSubtypeId) qb.andWhere('s.verification_subtype_id = :vs', { vs: filters.verificationSubtypeId });
    if (filters.language) qb.andWhere('s.language = :lang', { lang: filters.language });
    if (filters.origin) qb.andWhere('s.origin = :origin', { origin: filters.origin });
    if (filters.physicalVerificationId) qb.andWhere('s.physical_verification_id = :pvid', { pvid: filters.physicalVerificationId });
    if (filters.from) qb.andWhere('s.created_at >= :from', { from: new Date(filters.from) });
    if (filters.to) qb.andWhere('s.created_at <= :to', { to: new Date(filters.to) });
    if (filters.search?.trim()) {
      const term = filters.search.trim();
      const digits = term.replace(/\D/g, '');
      qb.andWhere(
        `(s.case_number LIKE :term OR pv.customer_name LIKE :term${digits.length >= 4 ? ' OR s.customer_mobile LIKE :digits' : ''})`,
        { term: `%${term}%`, digits: `%${digits}` },
      );
    }
    return qb;
  }

  async history(filters: CallHistoryFilters, user: CallingUser) {
    const page = Math.max(1, Number(filters.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(filters.limit) || 20));
    const qb = (await this.filteredQuery(filters, user))
      .orderBy('s.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);
    const { entities, raw } = await qb.getRawAndEntities();
    const total = await (await this.filteredQuery(filters, user)).getCount();
    const rows = await this.decorateSessions(entities, raw, user);
    return { items: rows, total, page, limit };
  }

  private async decorateSessions(sessions: CallSession[], raw: Array<Record<string, unknown>>, user: CallingUser) {
    if (!sessions.length) return [];
    const full = await this.access.canSeeFullNumbers(user);
    const ids = sessions.map((s) => s.id);
    const typeIds = [...new Set(sessions.map((s) => s.verificationTypeId).filter(Boolean))] as string[];
    const subIds = [...new Set(sessions.map((s) => s.verificationSubtypeId).filter(Boolean))] as string[];
    const configIds = [...new Set(sessions.map((s) => s.callingConfigurationId).filter(Boolean))] as string[];
    const [attempts, recs, types, subs, configs] = await Promise.all([
      this.attemptRepo.find({ where: { sessionId: In(ids) } }),
      this.recordingRepo.find({ where: { callSessionId: In(ids) } }),
      typeIds.length ? this.typeRepo.find({ where: { id: In(typeIds) } }) : Promise.resolve([] as PhysicalVerificationType[]),
      subIds.length ? this.subRepo.find({ where: { id: In(subIds) } }) : Promise.resolve([] as PhysicalVerificationSubCategory[]),
      configIds.length ? this.configRepo.find({ where: { id: In(configIds) } }) : Promise.resolve([] as CallingConfiguration[]),
    ]);
    return sessions.map((s) => {
      const r = raw.find((x) => x.s_id === s.id) ?? {};
      const own = attempts.filter((a) => a.sessionId === s.id).sort((a, b) => (a.attemptNumber ?? 0) - (b.attemptNumber ?? 0));
      const last = own[own.length - 1];
      const rec = recs.filter((x) => x.callSessionId === s.id).find((x) => x.downloadStatus === 'DOWNLOADED');
      return {
        ...this.sessionSummary(s, full),
        applicantName: (r.pv_customer_name as string) ?? null,
        caseStatus: (r.pv_status as string) ?? null,
        verificationTypeName: types.find((t) => t.id === s.verificationTypeId)?.name ?? null,
        verificationSubtypeName: subs.find((t) => t.id === s.verificationSubtypeId)?.name ?? null,
        configurationName: configs.find((c) => c.id === s.callingConfigurationId)?.name ?? null,
        lastAttemptId: last?.id ?? null,
        lastAttemptStatus: last?.status ?? null,
        durationSeconds: own.reduce((sum, a) => sum + (a.recordingDuration ?? 0), 0) || null,
        recordingAttemptId: rec?.callAttemptId ?? null,
        recordingStatus: rec?.downloadStatus ?? recs.find((x) => x.callSessionId === s.id)?.downloadStatus ?? null,
      };
    });
  }

  async sessionDetail(sessionId: string, user: CallingUser) {
    const session = await this.sessionRepo.findOne({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('Call session not found');
    await this.access.assertCaseAccess(session.physicalVerificationId, user);
    const full = await this.access.canSeeFullNumbers(user);
    const canSeeResponses = await this.access.has(user, 'VIEW_CALL_RESPONSES');
    const [attempts, responses, recs] = await Promise.all([
      this.attemptRepo.find({ where: { sessionId }, order: { attemptNumber: 'ASC' } }),
      canSeeResponses
        ? this.responseRepo.find({ where: { callSessionId: sessionId }, order: { answeredAt: 'ASC', tryNumber: 'ASC' } })
        : Promise.resolve([]),
      this.recordingRepo.find({ where: { callSessionId: sessionId }, order: { createdAt: 'ASC' } }),
    ]);
    const [decorated] = await this.decorateSessions([session], [], user);
    return {
      session: decorated,
      attempts: await this.sanitizeAttempts(attempts, full),
      responses: responses.map((r) => ({
        id: r.id,
        callAttemptId: r.callAttemptId,
        questionKey: r.questionKey,
        questionTitle: r.questionTitle,
        tryNumber: r.tryNumber,
        receivedDigit: r.receivedDigit,
        answerValue: r.answerValue,
        answerLabel: r.answerLabel,
        responseStatus: r.responseStatus,
        answeredAt: r.answeredAt,
      })),
      responsesHidden: !canSeeResponses,
      recordings: recs.map((r) => ({
        id: r.id,
        callAttemptId: r.callAttemptId,
        downloadStatus: r.downloadStatus,
        durationSeconds: r.durationSeconds,
        fileSize: r.fileSize,
        fileFormat: r.fileFormat,
        downloadedAt: r.downloadedAt,
        lastError: r.lastError,
        legalHold: r.legalHold,
        playbackPath: r.downloadStatus === 'DOWNLOADED' ? this.recordingPath(r.callAttemptId) : null,
      })),
    };
  }

  async dashboard(range: { from?: string; to?: string }, user: CallingUser) {
    const base = await this.filteredQuery({ from: range.from, to: range.to }, user);
    const byStatus = await base
      .clone()
      .select('s.session_status', 'status')
      .addSelect('COUNT(*)', 'n')
      .groupBy('s.session_status')
      .getRawMany<{ status: string; n: string }>();
    const byProvider = await base
      .clone()
      .select('s.provider', 'provider')
      .addSelect('COUNT(*)', 'n')
      .groupBy('s.provider')
      .getRawMany<{ provider: string; n: string }>();
    const byCallType = await base
      .clone()
      .select('s.call_type', 'callType')
      .addSelect('COUNT(*)', 'n')
      .groupBy('s.call_type')
      .getRawMany<{ callType: string; n: string }>();
    const byQuestionnaire = await base
      .clone()
      .select('s.questionnaire_status', 'status')
      .addSelect('COUNT(*)', 'n')
      .groupBy('s.questionnaire_status')
      .getRawMany<{ status: string; n: string }>();
    const byOutcome = await base
      .clone()
      .select('s.last_outcome', 'outcome')
      .addSelect('COUNT(*)', 'n')
      .groupBy('s.last_outcome')
      .getRawMany<{ outcome: string | null; n: string }>();
    const byTypeRaw = await base
      .clone()
      .select('s.verification_type_id', 'id')
      .addSelect('COUNT(*)', 'n')
      .groupBy('s.verification_type_id')
      .getRawMany<{ id: string | null; n: string }>();
    const bySubtypeRaw = await base
      .clone()
      .select('s.verification_subtype_id', 'id')
      .addSelect('COUNT(*)', 'n')
      .groupBy('s.verification_subtype_id')
      .getRawMany<{ id: string | null; n: string }>();
    const typeIds = byTypeRaw.map((r) => r.id).filter(Boolean) as string[];
    const subIds = bySubtypeRaw.map((r) => r.id).filter(Boolean) as string[];
    const [typeRows, subRows] = await Promise.all([
      typeIds.length ? this.typeRepo.find({ where: { id: In(typeIds) } }) : Promise.resolve([] as PhysicalVerificationType[]),
      subIds.length ? this.subRepo.find({ where: { id: In(subIds) } }) : Promise.resolve([] as PhysicalVerificationSubCategory[]),
    ]);
    const totals = byStatus.reduce((sum, r) => sum + Number(r.n), 0);
    const count = (rows: Array<{ n: string }>, pick: (r: never) => boolean) =>
      rows.filter((r) => pick(r as never)).reduce((sum, r) => sum + Number(r.n), 0);
    const completed = count(byStatus, (r: { status: string }) => r.status === 'COMPLETED');
    const qCompleted = count(byQuestionnaire, (r: { status: string }) => r.status === 'COMPLETED');
    const qTotal = count(byQuestionnaire, (r: { status: string }) => r.status !== 'NOT_APPLICABLE');
    const recent = await (await this.filteredQuery({ from: range.from, to: range.to, status: 'FAILED' }, user))
      .orderBy('s.updatedAt', 'DESC')
      .take(10)
      .getRawAndEntities();
    const latest = await (await this.filteredQuery({ from: range.from, to: range.to }, user))
      .orderBy('s.createdAt', 'DESC')
      .take(10)
      .getRawAndEntities();
    return {
      totals: {
        sessions: totals,
        completed,
        answerRate: totals ? Math.round((completed / totals) * 1000) / 10 : 0,
        questionnaireCompletionRate: qTotal ? Math.round((qCompleted / qTotal) * 1000) / 10 : 0,
      },
      byStatus: byStatus.map((r) => ({ status: r.status, count: Number(r.n) })),
      byProvider: byProvider.map((r) => ({ provider: r.provider, count: Number(r.n) })),
      byCallType: byCallType.map((r) => ({ callType: r.callType, count: Number(r.n) })),
      byOutcome: byOutcome.map((r) => ({ outcome: r.outcome, count: Number(r.n) })),
      byVerificationType: byTypeRaw.map((r) => ({
        id: r.id,
        name: typeRows.find((t) => t.id === r.id)?.name ?? (r.id ? 'Unknown' : 'Not set'),
        count: Number(r.n),
      })),
      byVerificationSubtype: bySubtypeRaw.map((r) => ({
        id: r.id,
        name: subRows.find((t) => t.id === r.id)?.name ?? (r.id ? 'Unknown' : 'Not set'),
        count: Number(r.n),
      })),
      byQuestionnaireStatus: byQuestionnaire.map((r) => ({ status: r.status, count: Number(r.n) })),
      recentFailures: await this.decorateSessions(recent.entities, recent.raw, user),
      recentCalls: await this.decorateSessions(latest.entities, latest.raw, user),
      recordings: await this.recordings.stats(),
      disk: await this.recordings.diskStatus(),
      worker: this.worker.status(),
    };
  }

  async exportCsv(filters: CallHistoryFilters, user: CallingUser): Promise<string> {
    const qb = (await this.filteredQuery(filters, user)).orderBy('s.createdAt', 'DESC').take(5000);
    const { entities, raw } = await qb.getRawAndEntities();
    const rows = await this.decorateSessions(entities, raw, user);
    const header = [
      'Created At', 'Case Number', 'Applicant', 'Provider', 'Mobile', 'Call Type', 'Origin', 'Trigger Status',
      'Verification Type', 'Sub-type', 'Questionnaire', 'Version', 'Language', 'Status', 'Questionnaire Status',
      'Attempts', 'Duration (s)', 'Last Outcome', 'Failure Reason', 'Recording',
    ];
    const lines = [header.map(csvCell).join(',')];
    for (const r of rows) {
      lines.push(
        [
          r.createdAt, r.caseNumber, r.applicantName, r.provider, r.customerMobile, r.callType, r.origin, r.triggerStatus,
          r.verificationTypeName, r.verificationSubtypeName, r.questionnaireName, r.questionnaireVersion, r.language,
          r.sessionStatus, r.questionnaireStatus, `${r.attemptCount}/${r.maxAttempts}`, r.durationSeconds, r.lastOutcome,
          r.failureReason, r.recordingStatus,
        ]
          .map(csvCell)
          .join(','),
      );
    }
    return lines.join('\r\n');
  }
}
