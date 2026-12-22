import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TelephonyProviderRegistry } from '../providers/telephony-provider.registry';
import { TELEPHONY_PROVIDERS, type TelephonyProviderName } from '../interfaces/telephony.interface';
import { CALL_LANGUAGES } from '../calling/calling.types';
import { maskMobile } from '../calling/phone.util';
import { CallingWorkerService } from './calling-worker.service';
import { CallRecordingStorageService } from './call-recording-storage.service';

export interface LastTest {
  provider: TelephonyProviderName;
  ok: boolean;
  message: string;
  at: Date;
  by: string | null;
}

/** Read-only provider/calling settings for Super Admin. Secrets are never returned. */
@Injectable()
export class ProviderSettingsService {
  private lastTests = new Map<TelephonyProviderName, LastTest>();

  constructor(
    private readonly registry: TelephonyProviderRegistry,
    private readonly config: ConfigService,
    private readonly worker: CallingWorkerService,
    private readonly recordings: CallRecordingStorageService,
  ) {}

  async status() {
    const raw = (this.config.get<string>('telephony.provider') ?? 'exotel').trim().toLowerCase();
    const plivo = this.registry.getPlivo();
    const providers = TELEPHONY_PROVIDERS.map((name) => {
      const p = this.registry.get(name);
      const s = p.getConfigStatus();
      return {
        name,
        selected: name === raw,
        configured: s.configured,
        missing: s.missing,
        mockMode: s.mockMode,
        supportsQuestionnaire: p.supportsQuestionnaire,
        lastTest: this.lastTests.get(name) ?? null,
      };
    });
    const base = plivo.webhookBaseUrl;
    return {
      selectedProvider: raw,
      selectedProviderValid: this.registry.isKnown(raw),
      providers,
      plivo: {
        mockMode: plivo.mockMode,
        authIdConfigured: !!(this.config.get<string>('plivo.authId') ?? '').trim(),
        authTokenConfigured: !!(this.config.get<string>('plivo.authToken') ?? '').trim(),
        callerId: plivo.fromNumber ? maskMobile(plivo.fromNumber) : null,
        callerIdConfigured: !!plivo.fromNumber,
        approvedCallerIdCount: plivo.allowedCallerIds().length,
        webhookBaseUrl: base || null,
        webhookUrls: base
          ? {
              answer: `${base}/plivo/webhooks/answer`,
              input: `${base}/plivo/webhooks/input`,
              callStatus: `${base}/plivo/webhooks/call-status`,
              recording: `${base}/plivo/webhooks/recording`,
            }
          : null,
        tts: Object.fromEntries(CALL_LANGUAGES.map((l) => [l, plivo.ttsFor(l)])),
        recordingAllowedHosts: plivo.recordingAllowedHosts(),
      },
      calling: {
        timezone: this.config.get<string>('calling.timezone'),
        callingHours: `${this.config.get<string>('calling.callingHoursStart')}-${this.config.get<string>('calling.callingHoursEnd')}`,
        defaultMaxAttempts: this.config.get<number>('calling.maxAttempts'),
        defaultRetryMinutes: this.config.get<number>('calling.retryDelayMinutes'),
        recordingEnabled: this.config.get<boolean>('calling.recordingEnabled') !== false,
        requireExplicitConsent: !!this.config.get<boolean>('calling.requireExplicitConsent'),
        recordingRetentionDays: this.config.get<number>('calling.recordingRetentionDays'),
        recordingPurgeEnabled: !!this.config.get<boolean>('calling.recordingPurgeEnabled'),
        recordingMaxSizeMb: this.config.get<number>('calling.recordingMaxSizeMb'),
      },
      storage: await this.recordings.diskStatus(),
      worker: this.worker.status(),
    };
  }

  async test(provider: string, userId: string | null) {
    if (!this.registry.isKnown(provider)) throw new BadRequestException(`Unknown provider "${provider}"`);
    const result = await this.registry.get(provider).testConnection();
    const entry: LastTest = { provider, ok: result.ok, message: result.message, at: new Date(), by: userId };
    this.lastTests.set(provider, entry);
    return entry;
  }
}
