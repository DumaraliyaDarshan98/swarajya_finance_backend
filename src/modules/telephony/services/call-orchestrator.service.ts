import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'crypto';
import { In, LessThan, LessThanOrEqual, Repository } from 'typeorm';
import { CallSession } from '../entities/call-session.entity';
import { PhysicalVerificationCall } from '../entities/physical-verification-call.entity';
import { CaseStatusEvent } from '../entities/case-status-event.entity';
import type { CallingConfiguration } from '../entities/calling-configuration.entity';
import { PhysicalVerification } from '../../physical-verification/entities/physical-verification.entity';
import { CallingConfigurationService, caseTypePairs } from './calling-configuration.service';
import { CallQuestionnaireService } from './call-questionnaire.service';
import { CallingConsentService } from './calling-consent.service';
import { CallLogService, callTypeLabel } from './call-log.service';
import { TelephonyProviderRegistry } from '../providers/telephony-provider.registry';
import { TelephonyProviderError } from '../interfaces/telephony-provider.interface';
import {
  TERMINAL_CALL_STATUSES,
  type TelephonyCallStatus,
  type TelephonyCallType,
  type TelephonyProviderName,
} from '../interfaces/telephony.interface';
import {
  BLOCKED_TRIGGER_STATUSES,
  CALL_LANGUAGE_LABELS,
  OPEN_SESSION_STATUSES,
  type CallLanguage,
  type CallSessionOrigin,
  type QuestionnaireSnapshot,
} from '../calling/calling.types';
import { maskMobile, normalizeIndianMobile } from '../calling/phone.util';
import {
  isWithinCallingWindow,
  nextAllowedCallTime,
  type CallingWindow,
} from '../calling/calling-hours.util';
import { isRetryableOutcome } from '../calling/status-mapping';

const DIAL_LOCK_MS = 5 * 60 * 1000;

export interface StatusEventResult {
  status: 'PROCESSED' | 'SKIPPED';
  result: Record<string, unknown>;
}

export interface CreateSessionParams {
  record: PhysicalVerification;
  callType: TelephonyCallType;
  origin: CallSessionOrigin;
  idempotencyKey: string;
  config?: CallingConfiguration | null;
  questionnaireId?: string | null;
  language?: CallLanguage | null;
  triggerStatus?: string | null;
  previousStatus?: string | null;
  triggerEventId?: string | null;
  initiatedBy?: string | null;
  remarks?: string | null;
}

export interface OutcomeDetails {
  hangupCause?: string | null;
  temporary?: boolean;
  reason?: string | null;
}

export function idempotencyKey(caseId: string, eventKey: string, configId: string): string {
  return createHash('sha256').update(`${caseId}|${eventKey}|${configId}`).digest('hex');
}

function isDuplicateKeyError(error: unknown): boolean {
  const e = error as { code?: string; driverError?: { code?: string } };
  return e?.code === 'ER_DUP_ENTRY' || e?.driverError?.code === 'ER_DUP_ENTRY';
}

/**
 * Owns the customer-call lifecycle: one session per logical call (frozen
 * questionnaire + language), one physical_verification_calls row per dial
 * attempt. Never runs inside the case-status transaction.
 */
@Injectable()
export class CallOrchestratorService {
  private readonly logger = new Logger(CallOrchestratorService.name);

  constructor(
    @InjectRepository(CallSession)
    private readonly sessionRepo: Repository<CallSession>,
    @InjectRepository(PhysicalVerificationCall)
    private readonly attemptRepo: Repository<PhysicalVerificationCall>,
    @InjectRepository(PhysicalVerification)
    private readonly caseRepo: Repository<PhysicalVerification>,
    private readonly configurations: CallingConfigurationService,
    private readonly questionnaires: CallQuestionnaireService,
    private readonly consent: CallingConsentService,
    private readonly logs: CallLogService,
    private readonly registry: TelephonyProviderRegistry,
    private readonly config: ConfigService,
  ) {}

  private get recordingEnabled(): boolean {
    return this.config.get<boolean>('calling.recordingEnabled') !== false;
  }

  callingWindow(session: Pick<CallSession, 'callingHoursStart' | 'callingHoursEnd'>): CallingWindow {
    return {
      start: session.callingHoursStart || this.config.get<string>('calling.callingHoursStart') || '09:00',
      end: session.callingHoursEnd || this.config.get<string>('calling.callingHoursEnd') || '21:00',
      timeZone: this.config.get<string>('calling.timezone') || 'Asia/Kolkata',
    };
  }

  // ---------------------------------------------------------------------------
  // Automatic triggers
  // ---------------------------------------------------------------------------

  async handleStatusEvent(event: CaseStatusEvent): Promise<StatusEventResult> {
    const record = await this.caseRepo.findOne({ where: { id: event.physicalVerificationId } });
    if (!record) return { status: 'SKIPPED', result: { reason: 'Case no longer exists' } };
    if ((BLOCKED_TRIGGER_STATUSES as readonly string[]).includes(event.newStatus)) {
      return { status: 'SKIPPED', result: { reason: `${event.newStatus} never triggers a customer call` } };
    }

    const match = await this.configurations.findMatch(
      record,
      event.newStatus,
      event.previousStatus ?? null,
      event.occurredAt,
    );
    if (!match.config) {
      if (match.candidatesConsidered > 0 || /matches this case/.test(match.reason)) {
        await this.logs.add(record.id, 'CALL_SKIPPED', `Customer call skipped: ${match.reason}`, null, {
          eventId: event.id,
          newStatus: event.newStatus,
          previousStatus: event.previousStatus,
          pairs: caseTypePairs(record),
        });
      }
      return { status: 'SKIPPED', result: { reason: match.reason } };
    }

    const config = match.config;
    const eventKey = config.repeatPolicy === 'EVERY_TRANSITION' ? `EVENT:${event.id}` : `STATUS:${event.newStatus}`;
    const { session, created } = await this.createSession({
      record,
      callType: config.callType,
      origin: 'AUTO',
      idempotencyKey: idempotencyKey(record.id, eventKey, config.id),
      config,
      questionnaireId: config.questionnaireId,
      language: config.defaultLanguage,
      triggerStatus: event.newStatus,
      previousStatus: event.previousStatus,
      triggerEventId: event.id,
      initiatedBy: event.triggeredBy,
    });
    if (!created) {
      return {
        status: 'SKIPPED',
        result: { reason: 'A call for this case, status and configuration already exists', sessionId: session.id },
      };
    }
    return {
      status: 'PROCESSED',
      result: { sessionId: session.id, configurationId: config.id, tier: match.tier, sessionStatus: session.sessionStatus },
    };
  }

  // ---------------------------------------------------------------------------
  // Sessions
  // ---------------------------------------------------------------------------

  private resolveProvider(config?: CallingConfiguration | null): TelephonyProviderName {
    if (config?.provider) {
      if (!this.registry.isKnown(config.provider)) {
        throw new TelephonyProviderError(`Configuration provider "${config.provider}" is not supported`, false);
      }
      return config.provider;
    }
    return this.registry.activeName;
  }

  async createSession(params: CreateSessionParams): Promise<{ session: CallSession; created: boolean }> {
    const existing = await this.sessionRepo.findOne({ where: { idempotencyKey: params.idempotencyKey } });
    if (existing) return { session: existing, created: false };

    const { record, config } = params;
    const provider = this.resolveProvider(config);
    const providerImpl = this.registry.get(provider);
    const rawMobile = record.mobile?.trim() || record.applicant?.mobile?.trim() || '';
    const mobile = normalizeIndianMobile(rawMobile);

    let snapshot: QuestionnaireSnapshot | null = null;
    let failureReason: string | null = null;
    const notes: string[] = [];
    const questionnaireId = params.questionnaireId ?? null;
    if (questionnaireId) {
      const published = await this.questionnaires.resolvePublished(questionnaireId);
      if (!published) {
        failureReason = 'The configured questionnaire has no published version';
      } else if (!providerImpl.supportsQuestionnaire) {
        notes.push(`${provider} plays its own configured flow; questionnaire "${published.name}" is not used`);
      } else {
        snapshot = this.questionnaires.buildSnapshot(published);
      }
    }

    let language: CallLanguage = params.language ?? config?.defaultLanguage ?? 'en';
    if (snapshot && !snapshot.languages.includes(language)) {
      notes.push(`${CALL_LANGUAGE_LABELS[language]} not available in questionnaire; using ${CALL_LANGUAGE_LABELS[snapshot.defaultLanguage]}`);
      language = snapshot.defaultLanguage;
    }
    if (!snapshot && providerImpl.supportsQuestionnaire && !providerImpl.supportsTts(language)) {
      const fallback: CallLanguage = providerImpl.supportsTts('en') ? 'en' : language;
      if (fallback !== language) {
        notes.push(`${CALL_LANGUAGE_LABELS[language]} text-to-speech is not configured; notification played in ${CALL_LANGUAGE_LABELS[fallback]}`);
        language = fallback;
      }
    }
    if (!mobile.valid) failureReason = failureReason ?? `Customer mobile ${rawMobile ? 'is invalid' : 'is missing'}`;

    const now = new Date();
    const session = this.sessionRepo.create({
      physicalVerificationId: record.id,
      caseNumber: record.agreementNumber ?? null,
      provider,
      callingConfigurationId: config?.id ?? null,
      questionnaireId: snapshot?.questionnaireId ?? questionnaireId,
      questionnaireVersion: snapshot?.version ?? null,
      questionnaireSnapshot: snapshot,
      callType: params.callType,
      triggerStatus: (params.triggerStatus as never) ?? null,
      previousStatus: (params.previousStatus as never) ?? null,
      verificationTypeId: record.physicalVerificationType ?? null,
      verificationSubtypeId: record.verificationSubCategory ?? null,
      customerMobile: mobile.e164 ?? (rawMobile.slice(0, 20) || 'unknown'),
      language,
      languageNote: notes.length ? notes.join('; ').slice(0, 255) : null,
      sessionStatus: failureReason ? 'FAILED' : 'QUEUED',
      questionnaireStatus: snapshot ? 'NOT_STARTED' : 'NOT_APPLICABLE',
      triggerEventId: params.triggerEventId ?? null,
      idempotencyKey: params.idempotencyKey,
      origin: params.origin,
      initiatedBy: params.initiatedBy ?? null,
      remarks: params.remarks?.trim() || null,
      attemptCount: 0,
      maxAttempts: config?.maxAttempts ?? this.config.get<number>('calling.maxAttempts') ?? 3,
      retryIntervalMinutes: config?.retryIntervalMinutes ?? this.config.get<number>('calling.retryDelayMinutes') ?? 30,
      nextAttemptAt: failureReason ? null : now,
      callingHoursStart: config?.callingHoursStart ?? null,
      callingHoursEnd: config?.callingHoursEnd ?? null,
      callerId: config?.callerId ?? null,
      lastOutcome: failureReason ? 'NOT_DIALLED' : null,
      failureReason,
      completedAt: failureReason ? now : null,
    });

    let saved: CallSession;
    try {
      saved = await this.sessionRepo.save(session);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        const dup = await this.sessionRepo.findOne({ where: { idempotencyKey: params.idempotencyKey } });
        if (dup) return { session: dup, created: false };
      }
      throw error;
    }

    const label = callTypeLabel(params.callType);
    if (failureReason) {
      await this.logs.add(record.id, 'AUTO_CALL_FAILED', `${label} call not placed: ${failureReason}`, params.initiatedBy, {
        sessionId: saved.id,
        callType: params.callType,
      });
    } else {
      await this.logs.add(
        record.id,
        'CALL_QUEUED',
        `${label} call queued via ${provider}${config ? ` (configuration "${config.name}")` : ''}`,
        params.initiatedBy,
        {
          sessionId: saved.id,
          callType: params.callType,
          provider,
          configurationId: config?.id ?? null,
          questionnaireVersion: saved.questionnaireVersion,
          language,
          origin: params.origin,
        },
      );
    }
    return { session: saved, created: true };
  }

  // ---------------------------------------------------------------------------
  // Manual calls / recall / retry
  // ---------------------------------------------------------------------------

  async manualCall(params: {
    record: PhysicalVerification;
    callType: TelephonyCallType;
    origin: 'MANUAL' | 'RECALL';
    questionnaireId?: string | null;
    language?: CallLanguage | null;
    remarks?: string | null;
    userId: string | null;
    visitId?: string | null;
  }): Promise<{ session: CallSession; attempt: PhysicalVerificationCall | null }> {
    const open = await this.sessionRepo.count({
      where: {
        physicalVerificationId: params.record.id,
        sessionStatus: In(['DIALING', 'IN_CALL']),
      },
    });
    if (open) throw new ConflictException('A call to this customer is already in progress');

    const { session } = await this.createSession({
      record: params.record,
      callType: params.callType,
      origin: params.origin,
      idempotencyKey: idempotencyKey(params.record.id, `${params.origin}:${randomUUID()}`, 'manual'),
      questionnaireId: params.questionnaireId ?? null,
      language: params.language ?? null,
      triggerStatus: params.record.status,
      initiatedBy: params.userId,
      remarks: params.remarks ?? null,
    });
    if (session.sessionStatus === 'FAILED') {
      throw new BadRequestException(session.failureReason ?? 'Call could not be placed');
    }
    const attempt = await this.dispatchSession(session.id, { visitId: params.visitId ?? null, manual: true });
    const fresh = await this.sessionRepo.findOneOrFail({ where: { id: session.id } });
    return { session: fresh, attempt };
  }

  async retrySession(sessionId: string, reason: string, userId: string | null) {
    const session = await this.sessionRepo.findOne({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('Call session not found');
    if (OPEN_SESSION_STATUSES.includes(session.sessionStatus)) {
      throw new ConflictException('This call is still queued or in progress');
    }
    if (session.sessionStatus === 'COMPLETED') {
      throw new ConflictException('The customer already answered this call. Use Recall to call again.');
    }
    if (session.sessionStatus === 'SUPPRESSED') {
      throw new ConflictException('The number is suppressed (opted out / no consent); it cannot be retried');
    }
    if (!normalizeIndianMobile(session.customerMobile).valid) {
      throw new BadRequestException('The customer number is invalid; correct the case and use Recall');
    }
    await this.sessionRepo.update(session.id, {
      sessionStatus: 'QUEUED',
      maxAttempts: Math.max(session.maxAttempts, session.attemptCount + 1),
      nextAttemptAt: new Date(),
      completedAt: null,
      failureReason: null,
      lockedUntil: null,
    });
    await this.logs.add(
      session.physicalVerificationId,
      'CALL_RETRY_SCHEDULED',
      `${callTypeLabel(session.callType)} call manually retried: ${reason}`,
      userId,
      { sessionId: session.id, reason, manual: true },
    );
    const attempt = await this.dispatchSession(session.id, { manual: true });
    return { session: await this.sessionRepo.findOneOrFail({ where: { id: session.id } }), attempt };
  }

  // ---------------------------------------------------------------------------
  // Dispatch
  // ---------------------------------------------------------------------------

  async dispatchDue(limit = 10): Promise<number> {
    const due = await this.sessionRepo.find({
      where: [
        { sessionStatus: 'QUEUED', nextAttemptAt: LessThanOrEqual(new Date()) },
        { sessionStatus: 'RETRY_SCHEDULED', nextAttemptAt: LessThanOrEqual(new Date()) },
      ],
      order: { nextAttemptAt: 'ASC' },
      take: limit,
      select: ['id'],
    });
    let dialled = 0;
    for (const s of due) {
      try {
        if (await this.dispatchSession(s.id)) dialled += 1;
      } catch (error) {
        this.logger.error(`Dispatch failed for session ${s.id}: ${String(error)}`);
      }
    }
    return dialled;
  }

  /** Atomically claims a due session and dials it. Returns the attempt, or null if nothing was dialled. */
  async dispatchSession(
    sessionId: string,
    opts: { visitId?: string | null; manual?: boolean } = {},
  ): Promise<PhysicalVerificationCall | null> {
    const now = new Date();
    const claim = await this.sessionRepo
      .createQueryBuilder()
      .update(CallSession)
      .set({ sessionStatus: 'DIALING', lockedUntil: new Date(now.getTime() + DIAL_LOCK_MS) })
      .where('id = :id', { id: sessionId })
      .andWhere('session_status IN (:...st)', { st: ['QUEUED', 'RETRY_SCHEDULED'] })
      .andWhere('(next_attempt_at IS NULL OR next_attempt_at <= :now)', { now })
      .execute();
    if (!claim.affected) return null;

    const session = await this.sessionRepo.findOneOrFail({ where: { id: sessionId } });
    const record = await this.caseRepo.findOne({ where: { id: session.physicalVerificationId } });
    const label = callTypeLabel(session.callType);

    const finish = async (values: Partial<CallSession>, logAction?: 'CALL_SKIPPED' | 'AUTO_CALL_FAILED', message?: string) => {
      await this.sessionRepo.update(session.id, { lockedUntil: null, ...values });
      if (logAction && message) {
        await this.logs.add(session.physicalVerificationId, logAction, message, session.initiatedBy, {
          sessionId: session.id,
          callType: session.callType,
        });
      }
      return null;
    };

    if (!record) return finish({ sessionStatus: 'CANCELLED', failureReason: 'Case deleted', completedAt: now });
    if (session.origin === 'AUTO' && (record.status === 'CANCEL' || record.status === 'FAILED')) {
      return finish(
        { sessionStatus: 'CANCELLED', lastOutcome: 'CASE_CLOSED', failureReason: `Case moved to ${record.status}`, completedAt: now },
        'CALL_SKIPPED',
        `${label} call cancelled: case is ${record.status}`,
      );
    }

    const mobile = normalizeIndianMobile(session.customerMobile);
    if (!mobile.valid || !mobile.e164) {
      return finish(
        { sessionStatus: 'FAILED', lastOutcome: 'INVALID_NUMBER', failureReason: mobile.reason, completedAt: now },
        'AUTO_CALL_FAILED',
        `${label} call not placed: invalid customer number`,
      );
    }

    const consent = await this.consent.check(mobile.e164);
    if (!consent.allowed) {
      return finish(
        { sessionStatus: 'SUPPRESSED', lastOutcome: 'SUPPRESSED', failureReason: consent.reason, completedAt: now },
        'CALL_SKIPPED',
        `${label} call to ${maskMobile(mobile.e164)} suppressed: ${consent.reason}`,
      );
    }

    const window = this.callingWindow(session);
    if (!isWithinCallingWindow(now, window)) {
      const next = nextAllowedCallTime(now, window);
      return finish(
        { sessionStatus: session.attemptCount ? 'RETRY_SCHEDULED' : 'QUEUED', nextAttemptAt: next, lastOutcome: 'OUTSIDE_CALLING_HOURS' },
        'CALL_SKIPPED',
        `${label} call deferred to ${next.toISOString()} (outside calling hours ${window.start}-${window.end} ${window.timeZone})`,
      );
    }

    if (session.attemptCount >= session.maxAttempts) {
      return finish({ sessionStatus: 'FAILED', lastOutcome: 'MAX_ATTEMPTS', failureReason: 'Maximum attempts reached', completedAt: now });
    }

    let provider;
    try {
      provider = this.registry.get(session.provider);
    } catch (error) {
      return finish(
        { sessionStatus: 'FAILED', lastOutcome: 'PROVIDER_ERROR', failureReason: String((error as Error).message), completedAt: now },
        'AUTO_CALL_FAILED',
        `${label} call not placed: ${(error as Error).message}`,
      );
    }
    const providerStatus = provider.getConfigStatus();
    if (!providerStatus.configured) {
      const message = `${session.provider} is selected but not configured (missing ${providerStatus.missing.join(', ')})`;
      return finish(
        { sessionStatus: 'FAILED', lastOutcome: 'PROVIDER_NOT_CONFIGURED', failureReason: message, completedAt: now },
        'AUTO_CALL_FAILED',
        `${label} call not placed: ${message}`,
      );
    }

    const attemptNumber = session.attemptCount + 1;
    const attempt = await this.attemptRepo.save(
      this.attemptRepo.create({
        physicalVerificationId: session.physicalVerificationId,
        visitId: opts.visitId ?? null,
        customerMobile: mobile.e164,
        callType: session.callType,
        status: 'INITIATED',
        createdBy: session.initiatedBy,
        provider: session.provider,
        sessionId: session.id,
        attemptNumber,
      }),
    );
    await this.sessionRepo.update(session.id, {
      attemptCount: attemptNumber,
      startedAt: session.startedAt ?? now,
      lastOutcome: 'DIALING',
    });
    await this.logs.add(
      session.physicalVerificationId,
      'AUTO_CALL_INITIATED',
      `${label} call initiated to ${maskMobile(mobile.e164)} via ${session.provider} (attempt ${attemptNumber}/${session.maxAttempts})`,
      session.initiatedBy,
      { callRecordId: attempt.id, sessionId: session.id, callType: session.callType, provider: session.provider, attemptNumber },
      opts.visitId ?? null,
    );

    try {
      const result = await provider.initiateCall({
        attemptId: attempt.id,
        sessionId: session.id,
        physicalVerificationId: session.physicalVerificationId,
        visitId: opts.visitId ?? null,
        customerMobile: session.provider === 'exotel' ? (mobile.national ?? mobile.e164) : mobile.e164,
        callType: session.callType,
        callerId: session.callerId,
        createdBy: session.initiatedBy,
      });
      attempt.providerCallId = result.providerCallId;
      attempt.providerCallUuid = result.providerCallUuid ?? null;
      // Exotel callbacks are matched by CallSid (legacy column).
      if (session.provider === 'exotel') attempt.callSid = result.providerCallId;
      attempt.status = result.status;
      attempt.rawProviderStatus = result.rawStatus ?? null;
      attempt.providerRequest = result.providerRequest;
      attempt.providerResponse = result.providerResponse;
      attempt.startTime = result.startTime ?? now;
      await this.attemptRepo.save(attempt);
      const inCallLockMs =
        ((this.config.get<number>('plivo.ringTimeoutSeconds') ?? 45) +
          (this.config.get<number>('plivo.callTimeLimitSeconds') ?? 900)) *
          1000 +
        10 * 60 * 1000;
      await this.sessionRepo.update(session.id, {
        sessionStatus: 'IN_CALL',
        lockedUntil: new Date(Date.now() + inCallLockMs),
        lastOutcome: result.status,
      });
      return attempt;
    } catch (error) {
      const providerError =
        error instanceof TelephonyProviderError
          ? error
          : new TelephonyProviderError(error instanceof Error ? error.message : String(error), true);
      attempt.status = 'FAILED';
      attempt.providerErrorCode = providerError.code ?? null;
      attempt.providerErrorMessage = providerError.message;
      attempt.providerResponse = { error: providerError.message };
      attempt.endTime = new Date();
      await this.attemptRepo.save(attempt);
      await this.logs.add(
        session.physicalVerificationId,
        'AUTO_CALL_FAILED',
        `${label} call failed: ${providerError.message}`,
        session.initiatedBy,
        { callRecordId: attempt.id, sessionId: session.id, error: providerError.message, code: providerError.code },
        opts.visitId ?? null,
      );
      await this.applyOutcome(session.id, 'FAILED', {
        temporary: providerError.temporary,
        reason: providerError.message,
      });
      if (opts.manual && !providerError.temporary) {
        throw new BadRequestException(providerError.message);
      }
      return attempt;
    }
  }

  // ---------------------------------------------------------------------------
  // Outcomes
  // ---------------------------------------------------------------------------

  /** Called once an attempt reaches a terminal provider status. Decides retry vs. final state. */
  async applyOutcome(sessionId: string, status: TelephonyCallStatus, details: OutcomeDetails = {}): Promise<void> {
    const session = await this.sessionRepo.findOne({ where: { id: sessionId } });
    if (!session || !['DIALING', 'IN_CALL'].includes(session.sessionStatus)) return;
    const now = new Date();
    const label = callTypeLabel(session.callType);

    if (status === 'COMPLETED' || status === 'ANSWERED') {
      const questionnaireStatus =
        session.questionnaireStatus === 'IN_PROGRESS' || session.questionnaireStatus === 'NOT_STARTED'
          ? 'INCOMPLETE'
          : session.questionnaireStatus;
      await this.sessionRepo.update(session.id, {
        sessionStatus: 'COMPLETED',
        questionnaireStatus: session.questionnaireSnapshot ? questionnaireStatus : 'NOT_APPLICABLE',
        lastOutcome: 'COMPLETED',
        completedAt: now,
        lockedUntil: null,
      });
      return;
    }

    if (status === 'CANCELLED') {
      await this.sessionRepo.update(session.id, {
        sessionStatus: 'CANCELLED',
        lastOutcome: 'CANCELLED',
        failureReason: details.reason ?? 'Call cancelled',
        completedAt: now,
        lockedUntil: null,
      });
      return;
    }

    const retryable = details.temporary !== false && isRetryableOutcome(status, details.hangupCause);
    if (retryable && session.attemptCount < session.maxAttempts) {
      const next = nextAllowedCallTime(
        new Date(now.getTime() + session.retryIntervalMinutes * 60 * 1000),
        this.callingWindow(session),
      );
      await this.sessionRepo.update(session.id, {
        sessionStatus: 'RETRY_SCHEDULED',
        nextAttemptAt: next,
        lastOutcome: status,
        lockedUntil: null,
      });
      await this.logs.add(
        session.physicalVerificationId,
        'CALL_RETRY_SCHEDULED',
        `${label} call ${status.toLowerCase().replace('_', ' ')}; retry ${session.attemptCount + 1}/${session.maxAttempts} scheduled for ${next.toISOString()}`,
        null,
        { sessionId: session.id, status, hangupCause: details.hangupCause ?? null, nextAttemptAt: next.toISOString() },
      );
      return;
    }

    const why = retryable
      ? `all ${session.maxAttempts} attempt(s) used`
      : `not retried (${details.reason ?? details.hangupCause ?? status})`;
    await this.sessionRepo.update(session.id, {
      sessionStatus: 'FAILED',
      lastOutcome: status,
      failureReason: `${status}: ${why}`.slice(0, 1000),
      completedAt: now,
      lockedUntil: null,
    });
    await this.logs.add(session.physicalVerificationId, 'AUTO_CALL_FAILED', `${label} call ended without success: ${why}`, null, {
      sessionId: session.id,
      status,
      hangupCause: details.hangupCause ?? null,
    });
  }

  /** Recovers sessions whose dial or final callback never arrived (crash, lost webhook). */
  async reconcileStuck(): Promise<number> {
    const now = new Date();
    const stuck = await this.sessionRepo.find({
      where: { sessionStatus: In(['DIALING', 'IN_CALL']), lockedUntil: LessThan(now) },
      take: 20,
    });
    for (const session of stuck) {
      const attempt = await this.attemptRepo.findOne({
        where: { sessionId: session.id, attemptNumber: session.attemptCount },
      });
      if (attempt && !TERMINAL_CALL_STATUSES.includes(attempt.status)) {
        const answered = !!attempt.answeredAt;
        attempt.status = answered ? 'COMPLETED' : 'FAILED';
        attempt.rawProviderStatus = 'callback-timeout';
        attempt.providerErrorMessage = answered ? null : 'No final status callback received from provider';
        attempt.endTime = attempt.endTime ?? now;
        await this.attemptRepo.save(attempt);
      }
      const status: TelephonyCallStatus = attempt?.status === 'COMPLETED' ? 'COMPLETED' : 'FAILED';
      await this.applyOutcome(session.id, status, {
        temporary: true,
        reason: status === 'FAILED' ? 'No final status callback received' : null,
      });
      this.logger.warn(`Reconciled stuck call session ${session.id} as ${status}`);
    }
    return stuck.length;
  }
}
