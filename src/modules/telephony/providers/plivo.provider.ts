import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import * as plivo from 'plivo';
import {
  AuthenticationError,
  GeoPermissionError,
  InvalidRequestError,
  ResourceNotFoundError,
  ServerError,
} from 'plivo/dist/utils/exceptions';
import {
  TelephonyProviderError,
  type CallXmlInput,
  type InitiateCallRequest,
  type InitiateCallResult,
  type NormalizedRecording,
  type ProviderConfigStatus,
  type TelephonyProviderInterface,
  type WebhookSignatureInput,
} from '../interfaces/telephony-provider.interface';
import type { TelephonyCallStatus } from '../interfaces/telephony.interface';
import type { CallLanguage } from '../calling/calling.types';
import type { Prompt } from '../calling/questionnaire-engine';
import { normalizeIndianMobile } from '../calling/phone.util';
import { normalizePlivoStatus } from '../calling/status-mapping';
import { signToken } from '../calling/signed-url.util';
import { isAllowedHost, isPrivateOrLocalHost } from '../calling/url-safety.util';
import { silentMp3 } from '../calling/silent-mp3';

export const MOCK_RECORDING_HOST = 'mock.plivo.local';
const PROMPT_URL_TTL_SECONDS = 6 * 60 * 60;

type PlivoXmlNode = {
  addSpeak(body: string, attrs?: Record<string, string>): unknown;
  addPlay(body: string, attrs?: Record<string, string>): unknown;
};

export interface TtsVoice {
  voice: string;
  language: string;
}

export type PlivoWebhookKind = 'answer' | 'input' | 'call-status' | 'recording';

@Injectable()
export class PlivoProvider implements TelephonyProviderInterface {
  readonly providerName = 'plivo' as const;
  readonly supportsQuestionnaire = true;
  private readonly logger = new Logger(PlivoProvider.name);
  private client: plivo.Client | null = null;

  constructor(private readonly config: ConfigService) {}

  private get authId(): string {
    return (this.config.get<string>('plivo.authId') ?? '').trim();
  }

  private get authToken(): string {
    return (this.config.get<string>('plivo.authToken') ?? '').trim();
  }

  get fromNumber(): string {
    return (this.config.get<string>('plivo.fromNumber') ?? '').trim();
  }

  get webhookBaseUrl(): string {
    return (this.config.get<string>('plivo.webhookBaseUrl') ?? '').trim().replace(/\/+$/, '');
  }

  get mockMode(): boolean {
    return this.config.get<boolean>('plivo.mockMode') !== false;
  }

  private get signingSecret(): string {
    return this.config.get<string>('calling.urlSigningSecret') ?? 'change-me';
  }

  /** Token used for webhook signature checks; mock mode falls back to the signing secret. */
  get signatureToken(): string {
    return this.authToken || (this.mockMode ? this.signingSecret : '');
  }

  getConfigStatus(): ProviderConfigStatus {
    const missing: string[] = [];
    if (!this.authId) missing.push('PLIVO_AUTH_ID');
    if (!this.authToken) missing.push('PLIVO_AUTH_TOKEN');
    if (!this.fromNumber) missing.push('PLIVO_FROM_NUMBER');
    if (!this.webhookBaseUrl) missing.push('PLIVO_WEBHOOK_BASE_URL');
    else if (!/^https:\/\//i.test(this.webhookBaseUrl) && !this.mockMode) {
      missing.push('PLIVO_WEBHOOK_BASE_URL (must be public https)');
    }
    // Mock mode never reaches Plivo, so credentials are optional there.
    return { configured: this.mockMode || missing.length === 0, missing, mockMode: this.mockMode };
  }

  allowedCallerIds(): string[] {
    const extra = (this.config.get<string>('plivo.allowedCallerIds') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return [...new Set([this.fromNumber, ...extra].filter(Boolean).map((n) => this.digits(n)))];
  }

  private digits(n: string): string {
    return n.replace(/\D/g, '');
  }

  private getClient(): plivo.Client {
    if (!this.client) this.client = new plivo.Client(this.authId, this.authToken);
    return this.client;
  }

  webhookUrl(kind: PlivoWebhookKind, attemptId: string, extra: Record<string, string> = {}): string {
    const params = new URLSearchParams({ attemptId, ...extra });
    params.set('t', signToken(this.signingSecret, kind, attemptId, extra.q ?? '', extra.n ?? '', extra.noinput ?? ''));
    return `${this.webhookBaseUrl || 'http://localhost'}/plivo/webhooks/${kind}?${params.toString()}`;
  }

  promptUrl(fileName: string, now = Date.now()): string {
    const exp = String(Math.floor(now / 1000) + PROMPT_URL_TTL_SECONDS);
    const sig = signToken(this.signingSecret, 'prompt', fileName, exp);
    return `${this.webhookBaseUrl || 'http://localhost'}/plivo/prompts/${encodeURIComponent(fileName)}?exp=${exp}&sig=${sig}`;
  }

  async initiateCall(request: InitiateCallRequest): Promise<InitiateCallResult> {
    const status = this.getConfigStatus();
    if (!status.configured) {
      throw new TelephonyProviderError(
        `Plivo is selected but not configured. Missing: ${status.missing.join(', ')}`,
        false,
        'CONFIG_MISSING',
      );
    }
    const to = normalizeIndianMobile(request.customerMobile);
    if (!to.valid || !to.e164) {
      throw new TelephonyProviderError(to.reason ?? 'Invalid customer number', false, 'INVALID_NUMBER');
    }
    const from = this.digits(request.callerId?.trim() || this.fromNumber);
    if (!this.mockMode && !this.allowedCallerIds().includes(from)) {
      throw new TelephonyProviderError(
        `Caller ID ${from} is not an approved Plivo number (PLIVO_FROM_NUMBER / PLIVO_ALLOWED_CALLER_IDS)`,
        false,
        'CALLER_ID_NOT_APPROVED',
      );
    }

    const answerUrl = this.webhookUrl('answer', request.attemptId);
    const statusUrl = this.webhookUrl('call-status', request.attemptId);
    const params = {
      answerMethod: 'POST',
      hangupUrl: statusUrl,
      hangupMethod: 'POST',
      ringUrl: statusUrl,
      ringMethod: 'POST',
      ringTimeout: this.config.get<number>('plivo.ringTimeoutSeconds') ?? 45,
      timeLimit: this.config.get<number>('plivo.callTimeLimitSeconds') ?? 900,
    };
    const providerRequest = { from, to: to.e164.replace('+', ''), answerUrl, ...params, mock: this.mockMode };

    if (this.mockMode) {
      const requestUuid = `mock-${randomUUID()}`;
      this.logger.log(`[MOCK] Plivo call for attempt ${request.attemptId} → request_uuid ${requestUuid}`);
      return {
        providerCallId: requestUuid,
        status: 'QUEUED',
        rawStatus: 'queued',
        providerRequest,
        providerResponse: { mock: true, requestUuid, message: 'call fired (mock)' },
        startTime: new Date(),
      };
    }

    try {
      const response = (await this.getClient().calls.create(
        from,
        to.e164.replace('+', ''),
        answerUrl,
        params,
      )) as unknown as { requestUuid?: string | string[]; message?: string; apiId?: string };
      const requestUuid = Array.isArray(response.requestUuid) ? response.requestUuid[0] : response.requestUuid;
      return {
        providerCallId: requestUuid ?? null,
        status: 'QUEUED',
        rawStatus: 'queued',
        providerRequest,
        providerResponse: { requestUuid, message: response.message, apiId: response.apiId },
        startTime: new Date(),
      };
    } catch (error) {
      throw this.toProviderError(error);
    }
  }

  private toProviderError(error: unknown): TelephonyProviderError {
    const message = error instanceof Error ? error.message : String(error).split('\n')[0];
    if (error instanceof AuthenticationError) {
      return new TelephonyProviderError(`Plivo authentication failed: ${message}`, false, 'AUTH');
    }
    if (error instanceof GeoPermissionError) {
      return new TelephonyProviderError(`Plivo geo permission denied: ${message}`, false, 'GEO_PERMISSION');
    }
    if (error instanceof InvalidRequestError || error instanceof ResourceNotFoundError) {
      return new TelephonyProviderError(`Plivo rejected the request: ${message}`, false, 'INVALID_REQUEST');
    }
    if (error instanceof ServerError) {
      return new TelephonyProviderError(`Plivo server error: ${message}`, true, 'SERVER');
    }
    return new TelephonyProviderError(`Plivo request failed: ${message}`, true, 'NETWORK');
  }

  async getCallDetails(providerCallId: string): Promise<Record<string, unknown>> {
    if (this.mockMode) return { mock: true, callUuid: providerCallId };
    try {
      return (await this.getClient().calls.get(providerCallId)) as unknown as Record<string, unknown>;
    } catch (error) {
      throw this.toProviderError(error);
    }
  }

  async hangupCall(providerCallId: string): Promise<void> {
    if (this.mockMode) return;
    try {
      await this.getClient().calls.hangup(providerCallId);
    } catch (error) {
      throw this.toProviderError(error);
    }
  }

  private parseVoice(spec: string | undefined): TtsVoice | null {
    const [voice, language] = (spec ?? '').split('|').map((s) => s.trim());
    return voice && language ? { voice, language } : null;
  }

  ttsFor(language: CallLanguage): TtsVoice | null {
    const key = language === 'hi' ? 'plivo.ttsHindi' : language === 'gu' ? 'plivo.ttsGujarati' : 'plivo.ttsEnglish';
    return this.parseVoice(this.config.get<string>(key));
  }

  supportsTts(language: CallLanguage): boolean {
    return !!this.ttsFor(language);
  }

  private addPrompt(node: PlivoXmlNode, prompt: Prompt): void {
    if (prompt.audioFile) {
      node.addPlay(this.promptUrl(prompt.audioFile));
      return;
    }
    const voice = this.ttsFor(prompt.language) ?? this.ttsFor('en');
    if (!voice) {
      node.addSpeak(prompt.text);
      return;
    }
    node.addSpeak(prompt.text, { voice: voice.voice, language: voice.language });
  }

  /** Builds Plivo XML with the official SDK builder (text and attributes are XML-escaped). */
  generateCallXml(input: CallXmlInput): string {
    const { step, attemptId } = input;
    const response = new plivo.Response();
    if (step.startRecording) {
      const recordingUrl = this.webhookUrl('recording', attemptId);
      response.addRecord({
        action: recordingUrl,
        method: 'POST',
        recordSession: 'true',
        redirect: 'false',
        maxLength: String(this.config.get<number>('plivo.callTimeLimitSeconds') ?? 900),
        fileFormat: 'mp3',
        callbackUrl: recordingUrl,
        callbackMethod: 'POST',
      });
    }

    if (step.kind === 'END') {
      for (const p of step.prompts) this.addPrompt(response as unknown as PlivoXmlNode, p);
      response.addHangup();
      return response.toXML();
    }

    for (const p of step.preamble) this.addPrompt(response as unknown as PlivoXmlNode, p);
    const q = step.question;
    const words = q.prompt.text.split(/\s+/).filter(Boolean).length;
    const executionTimeout = Math.min(60, Math.max(5, q.timeoutSeconds + Math.ceil(words / 2.5)));
    const inputUrl = this.webhookUrl('input', attemptId, { q: q.key, n: String(q.tryNumber) });
    const getInput = response.addGetInput({
      action: inputUrl,
      method: 'POST',
      inputType: 'dtmf',
      executionTimeout: String(executionTimeout),
      digitEndTimeout: q.numDigits > 1 ? '5' : 'auto',
      numDigits: String(q.numDigits),
      finishOnKey: '#',
      redirect: 'true',
      log: 'true',
    }) as unknown as PlivoXmlNode;
    this.addPrompt(getInput, q.prompt);
    // Reached only when GetInput times out without digits.
    response.addRedirect(
      this.webhookUrl('input', attemptId, { q: q.key, n: String(q.tryNumber), noinput: '1' }),
      { method: 'POST' },
    );
    return response.toXML();
  }

  verifyWebhookSignature(input: WebhookSignatureInput): boolean {
    const header = (name: string): string => {
      const v = input.headers[name] ?? input.headers[name.toLowerCase()];
      return (Array.isArray(v) ? v[0] : v ?? '').toString();
    };
    const signature = header('x-plivo-signature-v3');
    const nonce = header('x-plivo-signature-v3-nonce');
    const token = this.signatureToken;
    if (!signature || !nonce || !token) return false;
    try {
      const params = Object.fromEntries(
        Object.entries(input.params ?? {}).map(([k, v]) => [k, v == null ? '' : String(v)]),
      );
      return plivo.validateV3Signature(input.method, input.url, nonce, token, signature, params);
    } catch (error) {
      this.logger.warn(`Plivo signature validation error: ${error instanceof Error ? error.message : error}`);
      return false;
    }
  }

  processRecording(payload: Record<string, unknown>): NormalizedRecording | null {
    const url = String(payload.RecordUrl ?? payload.RecordingUrl ?? payload.RecordingURL ?? '').trim();
    const id = String(payload.RecordingID ?? payload.RecordingId ?? '').trim();
    if (!url || !id) return null;
    // RecordingDuration is -1 (or absent) while a session recording is still running.
    let durationSeconds: number | null = null;
    const seconds = Number(String(payload.RecordingDuration ?? '').trim() || NaN);
    const millis = Number(String(payload.RecordingDurationMs ?? '').trim() || NaN);
    if (Number.isFinite(seconds) && seconds >= 0) durationSeconds = Math.round(seconds);
    else if (Number.isFinite(millis) && millis >= 0) durationSeconds = Math.round(millis / 1000);
    const ext = /\.(mp3|wav)(\?|$)/i.exec(url)?.[1]?.toLowerCase() ?? 'mp3';
    return { providerRecordingId: id, url, durationSeconds, format: ext };
  }

  recordingAllowedHosts(): string[] {
    return (this.config.get<string>('plivo.recordingAllowedHosts') ?? 'media.plivo.com,api.plivo.com')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  /** SSRF guard: https + allow-listed Plivo hosts only (mock host only in mock mode). */
  assertRecordingUrl(url: string): URL {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new TelephonyProviderError('Invalid recording URL', false, 'BAD_URL');
    }
    if (this.mockMode && parsed.hostname === MOCK_RECORDING_HOST) return parsed;
    if (parsed.protocol !== 'https:') {
      throw new TelephonyProviderError('Recording URL must use https', false, 'BAD_URL');
    }
    if (isPrivateOrLocalHost(parsed.hostname) || !isAllowedHost(parsed.hostname, this.recordingAllowedHosts())) {
      throw new TelephonyProviderError(`Recording host ${parsed.hostname} is not allowed`, false, 'BAD_URL');
    }
    return parsed;
  }

  async getRecording(
    url: string,
  ): Promise<{ stream: Readable; contentType: string | null; contentLength: number | null }> {
    const parsed = this.assertRecordingUrl(url);
    if (this.mockMode && parsed.hostname === MOCK_RECORDING_HOST) {
      const buf = silentMp3(3);
      return { stream: Readable.from(buf), contentType: 'audio/mpeg', contentLength: buf.length };
    }
    const response = await axios.get<Readable>(parsed.toString(), {
      responseType: 'stream',
      auth: { username: this.authId, password: this.authToken },
      timeout: 120000,
      maxRedirects: 3,
      beforeRedirect: (options: Record<string, unknown>) => {
        const host = String(options.hostname ?? '');
        if (isPrivateOrLocalHost(host) || !isAllowedHost(host, this.recordingAllowedHosts())) {
          throw new TelephonyProviderError(`Recording redirect to ${host} is not allowed`, false, 'BAD_URL');
        }
      },
    });
    const len = Number(response.headers['content-length']);
    return {
      stream: response.data,
      contentType: (response.headers['content-type'] as string | undefined) ?? null,
      contentLength: Number.isFinite(len) ? len : null,
    };
  }

  normalizeWebhookStatus(raw?: string | null): TelephonyCallStatus {
    return normalizePlivoStatus(raw);
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    if (this.mockMode) {
      return { ok: true, message: 'Mock mode is on: no request was sent to Plivo' };
    }
    const status = this.getConfigStatus();
    if (!status.configured) {
      return { ok: false, message: `Missing: ${status.missing.join(', ')}` };
    }
    try {
      const account = (await this.getClient().accounts.get()) as unknown as {
        name?: string;
        accountType?: string;
        cashCredits?: string;
      };
      return {
        ok: true,
        message: `Connected to Plivo account ${account.name ?? this.authId.slice(0, 6) + '…'} (${account.accountType ?? 'unknown type'})`,
      };
    } catch (error) {
      return { ok: false, message: this.toProviderError(error).message };
    }
  }
}
