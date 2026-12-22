import {
  ForbiddenException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import type { Readable } from 'stream';
import { PhysicalVerificationCall } from './entities/physical-verification-call.entity';
import { CallWebhookEvent } from './entities/call-webhook-event.entity';
import { PhysicalVerification } from '../physical-verification/entities/physical-verification.entity';
import type {
  TelephonyCallStatus,
  TelephonyCallType,
  TelephonyWebhookPayload,
} from './interfaces/telephony.interface';
import { TERMINAL_CALL_STATUSES } from './interfaces/telephony.interface';
import { APIResponseInterface } from '../../common/interfaces/response.interface';
import { TelephonyProviderRegistry } from './providers/telephony-provider.registry';
import { CallOrchestratorService } from './services/call-orchestrator.service';
import { CaseStatusEventsService } from './services/case-status-events.service';
import { CallingAccessService } from './services/calling-access.service';
import { CallingReportsService } from './services/calling-reports.service';
import { CallRecordingStorageService } from './services/call-recording-storage.service';
import { CallLogService, callTypeLabel } from './services/call-log.service';
import type { CallingUser } from './calling/calling-permissions';
import type { CallLanguage } from './calling/calling.types';
import { maskMobile } from './calling/phone.util';

type AuthedUser = CallingUser;

export interface RecordingStream {
  stream: Readable;
  contentType: string;
  size: number | null;
  fileName: string;
}

/**
 * Entry point used by the physical verification module and the legacy Exotel
 * routes. Delegates to the provider-agnostic orchestrator; public method
 * signatures are unchanged.
 */
@Injectable()
export class TelephonyService {
  private readonly logger = new Logger(TelephonyService.name);

  constructor(
    @InjectRepository(PhysicalVerificationCall)
    private readonly callRepo: Repository<PhysicalVerificationCall>,
    @InjectRepository(CallWebhookEvent)
    private readonly webhookRepo: Repository<CallWebhookEvent>,
    private readonly registry: TelephonyProviderRegistry,
    private readonly orchestrator: CallOrchestratorService,
    private readonly statusEvents: CaseStatusEventsService,
    private readonly access: CallingAccessService,
    private readonly reports: CallingReportsService,
    private readonly recordings: CallRecordingStorageService,
    private readonly logs: CallLogService,
  ) {}

  // ---------------------------------------------------------------------------
  // Status-triggered calls (called by the physical verification module)
  // ---------------------------------------------------------------------------

  /**
   * Publishes a case status transition that was written with a query-builder
   * update (entity saves are captured automatically). Never throws.
   */
  publishStatusChange(
    record: PhysicalVerification,
    previousStatus: string | null,
    newStatus: string,
    triggeredBy?: string | null,
  ): void {
    void this.statusEvents.publish(record, previousStatus, newStatus, 'SUBMIT', triggeredBy ?? null);
  }

  /** @deprecated Status events now drive calls; kept for callers outside this module. */
  triggerInitialSubmissionCall(physicalVerificationId: string, createdBy?: string | null): void {
    void this.publishLegacy(physicalVerificationId, 'IN_PROGRESS', createdBy);
  }

  /** @deprecated REPORT_GENERATED is captured by the status subscriber. */
  triggerFinalReportCall(physicalVerificationId: string, createdBy?: string | null): void {
    void this.publishLegacy(physicalVerificationId, 'REPORT_GENERATED', createdBy);
  }

  private async publishLegacy(id: string, status: string, createdBy?: string | null): Promise<void> {
    try {
      const record = await this.access.findCase(id);
      if (record) await this.statusEvents.publish(record, null, status, 'LEGACY_TRIGGER', createdBy ?? null);
    } catch (error) {
      this.logger.warn(`Legacy call trigger failed for ${id}: ${String(error)}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Manual call / recall
  // ---------------------------------------------------------------------------

  async makeCall(
    physicalVerificationId: string,
    callType: TelephonyCallType,
    user: AuthedUser,
    visitId?: string | null,
    extra: { questionnaireId?: string | null; language?: CallLanguage | null; remarks?: string | null } = {},
  ): Promise<APIResponseInterface<unknown>> {
    if (!(await this.access.has(user, 'INITIATE_MANUAL_CALL'))) {
      throw new ForbiddenException('You are not allowed to place manual customer calls');
    }
    const record = await this.access.assertCaseAccess(physicalVerificationId, user);
    const { session, attempt } = await this.orchestrator.manualCall({
      record,
      callType,
      origin: callType === 'RECALL' ? 'RECALL' : 'MANUAL',
      questionnaireId: extra.questionnaireId ?? null,
      language: extra.language ?? null,
      remarks: extra.remarks ?? null,
      userId: user.sub ?? null,
      visitId: visitId ?? null,
    });
    const [data] = attempt ? await this.reports.sanitizeAttempts([attempt], true) : [null];
    return {
      code: HttpStatus.CREATED,
      message:
        session.sessionStatus === 'QUEUED'
          ? `Call queued: ${session.lastOutcome === 'OUTSIDE_CALLING_HOURS' ? 'outside calling hours, it will be placed when the window opens' : 'it will be placed shortly'}`
          : 'Outbound call initiated successfully',
      data: { ...(data ?? {}), session: { id: session.id, status: session.sessionStatus, nextAttemptAt: session.nextAttemptAt } },
    };
  }

  async recall(
    physicalVerificationId: string,
    user: AuthedUser,
    visitId?: string | null,
    extra: { questionnaireId?: string | null; language?: CallLanguage | null; remarks?: string | null; callType?: TelephonyCallType } = {},
  ): Promise<APIResponseInterface<unknown>> {
    if (!(await this.access.has(user, 'RECALL_CUSTOMER'))) {
      throw new ForbiddenException('Only super admin can recall customers');
    }
    const record = await this.access.assertCaseAccess(physicalVerificationId, user);
    const { session, attempt } = await this.orchestrator.manualCall({
      record,
      callType: extra.callType ?? 'RECALL',
      origin: 'RECALL',
      questionnaireId: extra.questionnaireId ?? null,
      language: extra.language ?? null,
      remarks: extra.remarks ?? null,
      userId: user.sub ?? null,
      visitId: visitId ?? null,
    });
    await this.logs.add(
      physicalVerificationId,
      'CALL_RECALLED',
      `Customer recalled at ${maskMobile(session.customerMobile)}${extra.remarks ? ` — ${extra.remarks}` : ''}`,
      user.sub ?? null,
      { callRecordId: attempt?.id ?? null, sessionId: session.id },
      visitId ?? null,
    );
    const [data] = attempt ? await this.reports.sanitizeAttempts([attempt], true) : [null];
    return {
      code: HttpStatus.CREATED,
      message:
        session.sessionStatus === 'QUEUED'
          ? 'Recall queued: it will be placed when calling hours allow'
          : 'Customer recall call initiated successfully',
      data: { ...(data ?? {}), session: { id: session.id, status: session.sessionStatus, nextAttemptAt: session.nextAttemptAt } },
    };
  }

  async getCallsByPhysicalVerificationId(
    physicalVerificationId: string,
    user: AuthedUser,
  ): Promise<APIResponseInterface<unknown[]>> {
    const { calls } = await this.reports.caseCalls(physicalVerificationId, user);
    return { code: HttpStatus.OK, message: 'Call history fetched successfully', data: calls };
  }

  // ---------------------------------------------------------------------------
  // Exotel StatusCallback (legacy flow, unchanged matching rules)
  // ---------------------------------------------------------------------------

  private parseWebhookDate(value?: string | null): Date | null {
    if (!value?.trim()) return null;
    const parsed = new Date(value.replace(' ', 'T'));
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private parseDuration(payload: TelephonyWebhookPayload): number | null {
    const raw = payload.ConversationDuration ?? payload.Duration;
    if (raw == null || raw === '') return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  async handleWebhook(
    payload?: TelephonyWebhookPayload | null,
  ): Promise<{ received: boolean; code?: number; message?: string }> {
    // Exotel expects HTTP 200 even on empty/malformed callbacks — never throw.
    if (!payload || typeof payload !== 'object') {
      this.logger.warn('Exotel webhook body is empty — check reverse-proxy Content-Type / body forwarding');
      return { code: HttpStatus.OK, message: 'Webhook received (empty payload)', received: true };
    }

    const exotel = this.registry.getExotel();
    const normalized = exotel.handleWebhook(payload) ?? payload;
    const callSid = String(normalized.CallSid ?? '').trim() || undefined;
    const customField = String(normalized.CustomField ?? '').trim() || undefined;
    const statusRaw = String(normalized.Status ?? '').trim() || undefined;
    const recordingUrl = String(normalized.RecordingUrl ?? '').trim() || undefined;

    const dedupeKey = `exotel:${callSid ?? customField ?? 'none'}:${statusRaw ?? ''}:${recordingUrl ? 'rec' : ''}`;
    try {
      await this.webhookRepo.insert({
        provider: 'exotel',
        eventType: 'status',
        dedupeKey: dedupeKey.slice(0, 191),
        providerCallId: callSid ?? null,
        callAttemptId: customField ?? null,
        payload: normalized as QueryDeepPartialEntity<Record<string, unknown>>,
        // Exotel does not sign callbacks; they are matched to an existing call record instead.
        signatureValid: false,
        processingStatus: 'RECEIVED',
      });
    } catch (error) {
      const code = (error as { code?: string; driverError?: { code?: string } })?.code ??
        (error as { driverError?: { code?: string } })?.driverError?.code;
      if (code === 'ER_DUP_ENTRY') {
        return { code: HttpStatus.OK, message: 'Webhook already processed', received: true };
      }
      // Missing audit table must not break the existing Exotel flow.
      this.logger.warn(`Could not store Exotel webhook event: ${String(error)}`);
    }

    let callRecord: PhysicalVerificationCall | null = null;
    if (customField) callRecord = await this.callRepo.findOne({ where: { id: customField } });
    if (!callRecord && callSid) callRecord = await this.callRepo.findOne({ where: { callSid } });
    if (!callRecord) {
      this.logger.warn(`Exotel webhook received for unknown call: ${callSid ?? customField ?? 'n/a'}`);
      await this.markWebhook(dedupeKey, 'IGNORED', 'Unknown call');
      return { code: HttpStatus.OK, message: 'Webhook received (unknown call)', received: true };
    }

    const wasTerminal = TERMINAL_CALL_STATUSES.includes(callRecord.status);
    const status: TelephonyCallStatus = exotel.normalizeWebhookStatus(statusRaw);
    callRecord.status = status;
    callRecord.rawProviderStatus = statusRaw ?? callRecord.rawProviderStatus ?? null;
    callRecord.callSid = callSid ?? callRecord.callSid;
    callRecord.providerCallId = callRecord.providerCallId ?? callRecord.callSid;
    callRecord.startTime = this.parseWebhookDate(String(normalized.StartTime ?? '') || null) ?? callRecord.startTime ?? new Date();
    callRecord.endTime = this.parseWebhookDate(String(normalized.EndTime ?? '') || null) ?? callRecord.endTime;
    const duration = this.parseDuration(normalized);
    if (duration != null) callRecord.recordingDuration = duration;

    if (recordingUrl) {
      const hadRecording = !!callRecord.recordingUrl;
      callRecord.recordingUrl = recordingUrl;
      if (!hadRecording) {
        await this.logs.add(
          callRecord.physicalVerificationId,
          'RECORDING_RECEIVED',
          `Call recording received for ${callTypeLabel(callRecord.callType)}`,
          callRecord.createdBy,
          { callRecordId: callRecord.id, callSid: callRecord.callSid },
          callRecord.visitId,
        );
      }
    }
    callRecord.providerResponse = { ...(callRecord.providerResponse ?? {}), lastWebhook: normalized };
    await this.callRepo.save(callRecord);

    if (TERMINAL_CALL_STATUSES.includes(status) && !wasTerminal) {
      await this.logs.add(
        callRecord.physicalVerificationId,
        status === 'COMPLETED' ? 'AUTO_CALL_COMPLETED' : 'AUTO_CALL_FAILED',
        status === 'COMPLETED'
          ? `${callTypeLabel(callRecord.callType)} call completed`
          : `${callTypeLabel(callRecord.callType)} call ended with status ${status}`,
        callRecord.createdBy,
        { callRecordId: callRecord.id, callSid: callRecord.callSid, status, duration: callRecord.recordingDuration },
        callRecord.visitId,
      );
      if (callRecord.sessionId) {
        await this.orchestrator.applyOutcome(callRecord.sessionId, status);
      }
    }
    await this.markWebhook(dedupeKey, 'PROCESSED', null);
    return { code: HttpStatus.OK, message: 'Webhook processed', received: true };
  }

  private async markWebhook(dedupeKey: string, status: 'PROCESSED' | 'IGNORED', error: string | null) {
    await this.webhookRepo
      .update({ dedupeKey: dedupeKey.slice(0, 191) }, { processingStatus: status, errorMessage: error, processedAt: new Date() })
      .catch(() => undefined);
  }

  // ---------------------------------------------------------------------------
  // Recordings
  // ---------------------------------------------------------------------------

  /**
   * Streams a recording after the same case-visibility checks as call history.
   * Local copies are preferred; legacy Exotel recordings are proxied.
   */
  async getRecordingStream(callRecordId: string, user: AuthedUser, opts: { download?: boolean } = {}): Promise<RecordingStream> {
    const callRecord = await this.callRepo.findOne({ where: { id: callRecordId } });
    if (!callRecord) throw new NotFoundException('Call record not found');
    await this.access.assertCaseAccess(callRecord.physicalVerificationId, user);
    if (opts.download && !(await this.access.has(user, 'DOWNLOAD_CALL_RECORDING'))) {
      throw new ForbiddenException('You are not allowed to download call recordings');
    }

    const local = await this.recordings.latestDownloadedForAttempt(callRecord.id);
    let result: RecordingStream | null = null;
    if (local) {
      const file = this.recordings.openLocal(local);
      result = { stream: file.stream, contentType: file.contentType, size: file.size || null, fileName: file.fileName };
    } else if ((callRecord.provider ?? 'exotel') === 'exotel' && callRecord.recordingUrl?.trim()) {
      const remote = await this.registry.getExotel().getRecording(callRecord.recordingUrl);
      result = {
        stream: remote.stream,
        contentType: remote.contentType?.startsWith('audio/') ? remote.contentType : 'audio/mpeg',
        size: remote.contentLength,
        fileName: `CALL-${callRecord.id}.mp3`,
      };
    }
    if (!result) {
      const pending = await this.recordings.forAttempt(callRecord.id);
      throw new NotFoundException(
        pending && ['PENDING', 'DOWNLOADING'].includes(pending.downloadStatus)
          ? 'Recording is still being processed'
          : 'Recording is not available for this call',
      );
    }
    if (opts.download) {
      await this.logs.add(callRecord.physicalVerificationId, 'RECORDING_ACCESSED', 'Call recording downloaded', user.sub ?? null, {
        callRecordId: callRecord.id,
      });
    }
    return result;
  }

  /** @deprecated Use getRecordingStream; kept for callers expecting a Buffer. */
  async getRecordingBuffer(callRecordId: string, user: AuthedUser): Promise<Buffer> {
    const { stream } = await this.getRecordingStream(callRecordId, user);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
    return Buffer.concat(chunks);
  }
}
