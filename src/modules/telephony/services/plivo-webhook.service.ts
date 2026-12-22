import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import * as plivo from 'plivo';
import { CallWebhookEvent } from '../entities/call-webhook-event.entity';
import { PhysicalVerificationCall } from '../entities/physical-verification-call.entity';
import { CallSession } from '../entities/call-session.entity';
import { CallResponse } from '../entities/call-response.entity';
import { CallRecording } from '../entities/call-recording.entity';
import { PlivoProvider, MOCK_RECORDING_HOST, type PlivoWebhookKind } from '../providers/plivo.provider';
import { TelephonyProviderError } from '../interfaces/telephony-provider.interface';
import { TERMINAL_CALL_STATUSES, type TelephonyCallStatus } from '../interfaces/telephony.interface';
import { runQuestionnaire, type EngineResult, type QuestionnaireStep } from '../calling/questionnaire-engine';
import { verifyToken } from '../calling/signed-url.util';
import { maskMobile } from '../calling/phone.util';
import { CallOrchestratorService } from './call-orchestrator.service';
import { CallingConsentService } from './calling-consent.service';
import { CallLogService, callTypeLabel } from './call-log.service';

export interface WebhookRequest {
  method: string;
  /** Path after the global /api prefix, including the query string, e.g. /plivo/webhooks/answer?attemptId=… */
  pathWithQuery: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
  query: Record<string, unknown>;
}

export interface WebhookReply {
  statusCode: number;
  contentType: 'application/xml' | 'text/plain';
  body: string;
}

type Verified = { simulated?: boolean };

const str = (v: unknown): string => (v == null ? '' : String(v)).trim();

function hangupXml(): string {
  const r = new plivo.Response();
  r.addHangup();
  return r.toXML();
}

function ok(body = 'OK'): WebhookReply {
  return { statusCode: 200, contentType: 'text/plain', body };
}

function xml(body: string): WebhookReply {
  return { statusCode: 200, contentType: 'application/xml', body };
}

function parseDate(value: unknown): Date | null {
  const s = str(value);
  if (!s) return null;
  const d = new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
}

@Injectable()
export class PlivoWebhookService {
  private readonly logger = new Logger(PlivoWebhookService.name);

  constructor(
    @InjectRepository(CallWebhookEvent)
    private readonly eventRepo: Repository<CallWebhookEvent>,
    @InjectRepository(PhysicalVerificationCall)
    private readonly attemptRepo: Repository<PhysicalVerificationCall>,
    @InjectRepository(CallSession)
    private readonly sessionRepo: Repository<CallSession>,
    @InjectRepository(CallResponse)
    private readonly responseRepo: Repository<CallResponse>,
    @InjectRepository(CallRecording)
    private readonly recordingRepo: Repository<CallRecording>,
    private readonly plivo: PlivoProvider,
    private readonly orchestrator: CallOrchestratorService,
    private readonly consent: CallingConsentService,
    private readonly logs: CallLogService,
    private readonly config: ConfigService,
  ) {}

  private get secret(): string {
    return this.config.get<string>('calling.urlSigningSecret') ?? 'change-me';
  }

  private get recordingEnabled(): boolean {
    return this.config.get<boolean>('calling.recordingEnabled') !== false;
  }

  /** Public URL Plivo signed: PLIVO_WEBHOOK_BASE_URL + path after the API prefix. */
  publicUrl(pathWithQuery: string): string {
    return `${this.plivo.webhookBaseUrl || 'http://localhost'}${pathWithQuery}`;
  }

  private dedupeKey(kind: PlivoWebhookKind, body: Record<string, unknown>, query: Record<string, unknown>): string {
    const call = str(body.CallUUID) || str(body.RequestUUID) || str(query.attemptId);
    switch (kind) {
      case 'answer':
        return `plivo:answer:${call}`;
      case 'input':
        return `plivo:input:${call}:${str(query.q)}:${str(query.n)}:${str(query.noinput) || '0'}`;
      case 'call-status':
        return `plivo:status:${call}:${str(body.CallStatus)}:${str(body.Event) || (str(body.HangupCause) ? 'hangup' : 'ring')}`;
      case 'recording': {
        const ready = [body.RecordingDuration, body.RecordingDurationMs].some((v) => str(v) !== '' && Number(str(v)) >= 0);
        return `plivo:recording:${str(body.RecordingID) || call}:${ready ? 'ready' : 'start'}`;
      }
    }
  }

  /** Entry point for all four Plivo callbacks. */
  async handle(kind: PlivoWebhookKind, req: WebhookRequest): Promise<WebhookReply> {
    const body = req.body ?? {};
    const query = req.query ?? {};
    const attemptId = str(query.attemptId);
    const { t: _token, ...safeQuery } = query;
    const payload = { query: safeQuery, body };

    const signatureValid = this.plivo.verifyWebhookSignature({
      method: req.method.toUpperCase() === 'GET' ? 'GET' : 'POST',
      url: this.publicUrl(req.pathWithQuery),
      headers: req.headers,
      params: req.method.toUpperCase() === 'POST' ? body : {},
    });
    const tokenValid = verifyToken(
      this.secret,
      str(query.t),
      kind,
      attemptId,
      str(query.q),
      str(query.n),
      str(query.noinput),
    );

    if (!signatureValid || !tokenValid) {
      await this.eventRepo
        .save(
          this.eventRepo.create({
            provider: 'plivo',
            eventType: kind,
            dedupeKey: `plivo:rejected:${randomUUID()}`,
            providerCallId: str(body.CallUUID) || null,
            callAttemptId: attemptId || null,
            payload,
            signatureValid: false,
            processingStatus: 'REJECTED',
            errorMessage: !signatureValid ? 'Invalid X-Plivo-Signature-V3' : 'Invalid callback token',
          }),
        )
        .catch(() => undefined);
      this.logger.warn(`Rejected Plivo ${kind} callback (${!signatureValid ? 'signature' : 'token'}) for attempt ${attemptId || 'n/a'}`);
      return { statusCode: 403, contentType: 'text/plain', body: 'Forbidden' };
    }

    return this.process(kind, attemptId, body, query, payload, {});
  }

  private async process(
    kind: PlivoWebhookKind,
    attemptId: string,
    body: Record<string, unknown>,
    query: Record<string, unknown>,
    payload: Record<string, unknown>,
    verified: Verified,
  ): Promise<WebhookReply> {
    const dedupeKey = this.dedupeKey(kind, body, query);
    let event: CallWebhookEvent;
    try {
      event = await this.eventRepo.save(
        this.eventRepo.create({
          provider: 'plivo',
          eventType: kind,
          dedupeKey,
          providerEventId: str(body.RecordingID) || null,
          providerCallId: str(body.CallUUID) || null,
          callAttemptId: attemptId || null,
          payload: verified.simulated ? { ...payload, simulated: true } : payload,
          signatureValid: true,
          processingStatus: 'RECEIVED',
        }),
      );
    } catch (error) {
      const code = (error as { code?: string; driverError?: { code?: string } }).code ??
        (error as { driverError?: { code?: string } }).driverError?.code;
      if (code !== 'ER_DUP_ENTRY') throw error;
      const previous = await this.eventRepo.findOne({ where: { dedupeKey } });
      // Duplicate delivery: replay the exact response so the call flow stays consistent.
      if (previous?.responseBody) {
        return kind === 'answer' || kind === 'input' ? xml(previous.responseBody) : ok(previous.responseBody);
      }
      return kind === 'answer' || kind === 'input' ? xml(hangupXml()) : ok('Duplicate');
    }

    try {
      const reply = await this.dispatch(kind, attemptId, body, query);
      await this.eventRepo.update(event.id, {
        processingStatus: reply.ignored ? 'IGNORED' : 'PROCESSED',
        errorMessage: reply.note ?? null,
        responseBody: reply.reply.body,
        processedAt: new Date(),
      });
      return reply.reply;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Plivo ${kind} callback failed for attempt ${attemptId}: ${message}`);
      await this.eventRepo.update(event.id, { processingStatus: 'FAILED', errorMessage: message.slice(0, 2000), processedAt: new Date() });
      return kind === 'answer' || kind === 'input' ? xml(hangupXml()) : ok('Error recorded');
    }
  }

  private async findAttempt(
    attemptId: string,
    body: Record<string, unknown>,
  ): Promise<{ attempt: PhysicalVerificationCall | null; note?: string }> {
    if (!attemptId) return { attempt: null, note: 'Missing attemptId' };
    const attempt = await this.attemptRepo.findOne({ where: { id: attemptId } });
    if (!attempt || attempt.provider !== 'plivo') return { attempt: null, note: 'Unknown call attempt' };
    const requestUuid = str(body.RequestUUID) || str(body.ALegRequestUUID);
    if (requestUuid && attempt.providerCallId && requestUuid !== attempt.providerCallId) {
      return { attempt: null, note: `RequestUUID ${requestUuid} does not match attempt` };
    }
    const callUuid = str(body.CallUUID);
    if (callUuid && attempt.providerCallUuid && callUuid !== attempt.providerCallUuid) {
      return { attempt: null, note: `CallUUID ${callUuid} does not match attempt` };
    }
    if (callUuid && !attempt.providerCallUuid) {
      attempt.providerCallUuid = callUuid;
      await this.attemptRepo.update(attempt.id, { providerCallUuid: callUuid });
    }
    return { attempt };
  }

  private async dispatch(
    kind: PlivoWebhookKind,
    attemptId: string,
    body: Record<string, unknown>,
    query: Record<string, unknown>,
  ): Promise<{ reply: WebhookReply; ignored?: boolean; note?: string; step?: QuestionnaireStep | null }> {
    const { attempt, note } = await this.findAttempt(attemptId, body);
    if (!attempt) {
      this.logger.warn(`Plivo ${kind} callback ignored: ${note}`);
      return { reply: kind === 'answer' || kind === 'input' ? xml(hangupXml()) : ok('Unknown call'), ignored: true, note };
    }
    switch (kind) {
      case 'answer':
        return this.onAnswer(attempt, body);
      case 'input':
        return this.onInput(attempt, body, query);
      case 'call-status':
        return this.onStatus(attempt, body);
      case 'recording':
        return this.onRecording(attempt, body);
    }
  }

  private async onAnswer(attempt: PhysicalVerificationCall, body: Record<string, unknown>) {
    const session = attempt.sessionId ? await this.sessionRepo.findOne({ where: { id: attempt.sessionId } }) : null;
    if (!session || !['DIALING', 'IN_CALL'].includes(session.sessionStatus)) {
      return { reply: xml(hangupXml()), ignored: true, note: 'Session is not active', step: null };
    }
    if (!TERMINAL_CALL_STATUSES.includes(attempt.status)) {
      await this.attemptRepo.update(attempt.id, {
        status: 'IN_PROGRESS',
        rawProviderStatus: str(body.CallStatus) || 'in-progress',
        answeredAt: attempt.answeredAt ?? new Date(),
      });
    }
    if (session.questionnaireSnapshot && session.questionnaireStatus === 'NOT_STARTED') {
      await this.sessionRepo.update(session.id, { questionnaireStatus: 'IN_PROGRESS' });
    }
    const result = runQuestionnaire(
      {
        snapshot: session.questionnaireSnapshot,
        language: session.language,
        callType: session.callType,
        recordingEnabled: this.recordingEnabled,
      },
      { kind: 'START' },
    );
    return { reply: xml(this.plivo.generateCallXml({ attemptId: attempt.id, step: result.step })), step: result.step };
  }

  private async onInput(attempt: PhysicalVerificationCall, body: Record<string, unknown>, query: Record<string, unknown>) {
    const session = attempt.sessionId ? await this.sessionRepo.findOne({ where: { id: attempt.sessionId } }) : null;
    if (!session || !session.questionnaireSnapshot) {
      return { reply: xml(hangupXml()), ignored: true, note: 'No questionnaire for this call', step: null };
    }
    const noInput = str(query.noinput) === '1';
    const digits = noInput ? null : str(body.Digits) || null;
    const result: EngineResult = runQuestionnaire(
      {
        snapshot: session.questionnaireSnapshot,
        language: session.language,
        callType: session.callType,
        recordingEnabled: this.recordingEnabled,
      },
      { kind: 'INPUT', questionKey: str(query.q), tryNumber: Number(str(query.n)) || 1, digits },
    );

    if (result.answer) {
      await this.responseRepo
        .save(
          this.responseRepo.create({
            callSessionId: session.id,
            callAttemptId: attempt.id,
            questionId: result.answer.questionId,
            questionKey: result.answer.questionKey,
            questionTitle: result.answer.questionTitle,
            tryNumber: result.answer.tryNumber,
            receivedDigit: result.answer.receivedDigit,
            answerValue: result.answer.answerValue,
            answerLabel: result.answer.answerLabel,
            responseStatus: result.answer.status,
            answeredAt: new Date(),
          }),
        )
        .catch((error: { code?: string }) => {
          if (error?.code !== 'ER_DUP_ENTRY') throw error;
        });
    }

    if (result.optOut) {
      await this.consent.record(session.customerMobile, 'OPTED_OUT', 'IVR', {
        reason: `Customer opted out during ${callTypeLabel(session.callType)} call`,
        physicalVerificationId: session.physicalVerificationId,
      });
      await this.logs.add(
        session.physicalVerificationId,
        'CALL_OPTED_OUT',
        `Customer ${maskMobile(session.customerMobile)} opted out of automated calls via keypad`,
        null,
        { sessionId: session.id, callRecordId: attempt.id },
      );
    }

    if (result.step.kind === 'END' && result.step.outcome !== 'NOTIFICATION') {
      const completed = result.step.outcome === 'COMPLETED';
      await this.sessionRepo.update(session.id, { questionnaireStatus: completed ? 'COMPLETED' : 'INCOMPLETE' });
      const answers = await this.responseRepo.find({
        where: { callSessionId: session.id, responseStatus: 'ANSWERED' },
        order: { answeredAt: 'ASC' },
      });
      await this.logs.add(
        session.physicalVerificationId,
        'CALL_QUESTIONNAIRE_COMPLETED',
        `${callTypeLabel(session.callType)} questionnaire ${completed ? 'completed' : 'ended incomplete'} (${answers.length} answer(s))`,
        null,
        {
          sessionId: session.id,
          callRecordId: attempt.id,
          outcome: result.step.outcome,
          answers: answers.map((a) => ({ question: a.questionTitle, answer: a.answerLabel ?? a.answerValue })),
        },
      );
    }
    return { reply: xml(this.plivo.generateCallXml({ attemptId: attempt.id, step: result.step })), step: result.step };
  }

  private async onStatus(attempt: PhysicalVerificationCall, body: Record<string, unknown>) {
    const raw = str(body.CallStatus);
    const status: TelephonyCallStatus = this.plivo.normalizeWebhookStatus(raw);
    const alreadyTerminal = TERMINAL_CALL_STATUSES.includes(attempt.status);
    const hangupCause = str(body.HangupCause) || null;
    const duration = Number(str(body.Duration) || str(body.BillDuration));

    const update: Partial<PhysicalVerificationCall> = {
      rawProviderStatus: raw || attempt.rawProviderStatus,
      hangupCause: hangupCause ?? attempt.hangupCause,
    };
    if (!alreadyTerminal) update.status = status;
    if (Number.isFinite(duration) && str(body.Duration)) update.recordingDuration = duration;
    const answerTime = parseDate(body.AnswerTime);
    if (answerTime && !attempt.answeredAt) update.answeredAt = answerTime;
    const start = parseDate(body.StartTime);
    if (start) update.startTime = start;
    const end = parseDate(body.EndTime);
    if (end) update.endTime = end;
    else if (TERMINAL_CALL_STATUSES.includes(status) && !attempt.endTime) update.endTime = new Date();
    update.providerResponse = { ...(attempt.providerResponse ?? {}), lastWebhook: body };
    await this.attemptRepo.update(attempt.id, update as QueryDeepPartialEntity<PhysicalVerificationCall>);

    if (alreadyTerminal || !TERMINAL_CALL_STATUSES.includes(status)) {
      return { reply: ok('Status recorded'), step: null };
    }

    const label = callTypeLabel(attempt.callType);
    await this.logs.add(
      attempt.physicalVerificationId,
      status === 'COMPLETED' ? 'AUTO_CALL_COMPLETED' : 'AUTO_CALL_FAILED',
      status === 'COMPLETED'
        ? `${label} call completed`
        : `${label} call ended with status ${status}${hangupCause ? ` (${hangupCause})` : ''}`,
      attempt.createdBy,
      { callRecordId: attempt.id, sessionId: attempt.sessionId, status, rawStatus: raw, hangupCause, duration: update.recordingDuration ?? null },
      attempt.visitId,
    );
    if (attempt.sessionId) {
      await this.orchestrator.applyOutcome(attempt.sessionId, status, { hangupCause });
    }
    return { reply: ok('Status recorded'), step: null };
  }

  private async onRecording(attempt: PhysicalVerificationCall, body: Record<string, unknown>) {
    const normalized = this.plivo.processRecording(body);
    if (!normalized) return { reply: ok('No recording'), ignored: true, note: 'Missing RecordingID/RecordUrl', step: null };
    try {
      this.plivo.assertRecordingUrl(normalized.url);
    } catch (error) {
      const message = error instanceof TelephonyProviderError ? error.message : String(error);
      return { reply: ok('Rejected'), ignored: true, note: message, step: null };
    }

    const existing = await this.recordingRepo.findOne({
      where: { provider: 'plivo', providerRecordingId: normalized.providerRecordingId },
    });
    const ready = normalized.durationSeconds != null;
    if (existing) {
      if (ready && existing.downloadStatus === 'PENDING') {
        await this.recordingRepo.update(existing.id, {
          durationSeconds: normalized.durationSeconds,
          providerRecordingUrl: normalized.url,
          nextRetryAt: new Date(),
        });
      }
    } else {
      await this.recordingRepo.save(
        this.recordingRepo.create({
          callSessionId: attempt.sessionId,
          callAttemptId: attempt.id,
          physicalVerificationId: attempt.physicalVerificationId,
          provider: 'plivo',
          providerRecordingId: normalized.providerRecordingId,
          providerRecordingUrl: normalized.url,
          durationSeconds: normalized.durationSeconds,
          fileFormat: normalized.format,
          downloadStatus: 'PENDING',
          // The "recording started" callback arrives before the file exists.
          nextRetryAt: ready ? new Date() : new Date(Date.now() + 60 * 1000),
        }),
      );
      await this.logs.add(
        attempt.physicalVerificationId,
        'RECORDING_RECEIVED',
        `Call recording received for ${callTypeLabel(attempt.callType)}`,
        attempt.createdBy,
        { callRecordId: attempt.id, sessionId: attempt.sessionId, provider: 'plivo' },
        attempt.visitId,
      );
    }
    if (ready && !attempt.recordingDuration && normalized.durationSeconds != null) {
      await this.attemptRepo.update(attempt.id, { recordingDuration: normalized.durationSeconds });
    }
    return { reply: ok('Recording registered'), step: null };
  }

  // ---------------------------------------------------------------------------
  // Mock-mode simulator (never reaches Plivo)
  // ---------------------------------------------------------------------------

  async simulate(
    attemptId: string,
    scenario: { outcome: 'completed' | 'busy' | 'no-answer' | 'failed'; digits?: string[] },
  ): Promise<Array<Record<string, unknown>>> {
    const attempt = await this.attemptRepo.findOne({ where: { id: attemptId } });
    if (!attempt || attempt.provider !== 'plivo') throw new Error('Unknown Plivo call attempt');
    const callUuid = attempt.providerCallUuid || `mock-call-${randomUUID()}`;
    const base = { CallUUID: callUuid, RequestUUID: attempt.providerCallId ?? '', Direction: 'outbound' };
    const transcript: Array<Record<string, unknown>> = [];
    const run = async (kind: PlivoWebhookKind, body: Record<string, unknown>, query: Record<string, unknown> = {}) => {
      const fullQuery = { attemptId, ...query };
      const reply = await this.process(kind, attemptId, { ...base, ...body }, fullQuery, { query: fullQuery, body }, { simulated: true });
      transcript.push({ callback: kind, query, body, response: reply.body });
      return reply;
    };

    if (scenario.outcome !== 'completed') {
      await run('call-status', { CallStatus: 'ringing', Event: 'Ring' });
      await run('call-status', {
        CallStatus: scenario.outcome,
        Event: 'Hangup',
        HangupCause: scenario.outcome === 'busy' ? 'User Busy' : scenario.outcome === 'no-answer' ? 'No Answer' : 'Network Error',
        Duration: '0',
      });
      return transcript;
    }

    await run('call-status', { CallStatus: 'ringing', Event: 'Ring' });
    let reply = await run('answer', { CallStatus: 'in-progress' });
    const recordingId = `mock-rec-${randomUUID()}`;
    if (reply.body.includes('<Record')) {
      await run('recording', { RecordingID: recordingId, RecordUrl: `https://${MOCK_RECORDING_HOST}/${recordingId}.mp3` });
    }
    for (const d of scenario.digits ?? []) {
      const m = /plivo\/webhooks\/input\?[^"<]*?q=([^&"<]+)&amp;n=(\d+)/.exec(reply.body);
      if (!m) break;
      reply = await run('input', { Digits: d }, { q: decodeURIComponent(m[1]), n: m[2], ...(d === '' ? { noinput: '1' } : {}) });
    }
    if (reply.body.includes('<Record') || transcript.some((t) => t.callback === 'recording')) {
      await run('recording', {
        RecordingID: recordingId,
        RecordUrl: `https://${MOCK_RECORDING_HOST}/${recordingId}.mp3`,
        RecordingDuration: '42',
        RecordingDurationMs: '42000',
      });
    }
    await run('call-status', { CallStatus: 'completed', Event: 'Hangup', HangupCause: 'Normal Hangup', Duration: '42', BillDuration: '60' });
    return transcript;
  }
}
