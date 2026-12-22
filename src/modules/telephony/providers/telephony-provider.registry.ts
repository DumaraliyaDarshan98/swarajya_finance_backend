import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  TELEPHONY_PROVIDERS,
  type TelephonyProviderName,
} from '../interfaces/telephony.interface';
import {
  TelephonyProviderError,
  type TelephonyProviderInterface,
} from '../interfaces/telephony-provider.interface';
import { ExotelProvider } from './exotel.provider';
import { PlivoProvider } from './plivo.provider';

/**
 * Resolves telephony providers. The active provider comes only from
 * TELEPHONY_PROVIDER (or an explicit per-configuration override); there is no
 * silent fallback to another provider when the selected one is misconfigured.
 */
@Injectable()
export class TelephonyProviderRegistry implements OnModuleInit {
  private readonly logger = new Logger(TelephonyProviderRegistry.name);

  constructor(
    private readonly config: ConfigService,
    private readonly exotel: ExotelProvider,
    private readonly plivo: PlivoProvider,
  ) {}

  onModuleInit(): void {
    const raw = this.rawSelection();
    if (!this.isKnown(raw)) {
      this.logger.error(
        `TELEPHONY_PROVIDER="${raw}" is not supported (expected ${TELEPHONY_PROVIDERS.join(' | ')}). Customer calls will fail until it is fixed.`,
      );
      return;
    }
    const status = this.get(raw).getConfigStatus();
    if (status.mockMode) {
      this.logger.warn(`Telephony provider: ${raw} (MOCK MODE — no real calls will be placed)`);
    } else if (!status.configured) {
      this.logger.error(
        `Telephony provider "${raw}" is selected but not configured. Missing: ${status.missing.join(', ')}`,
      );
    } else {
      this.logger.log(`Telephony provider: ${raw}`);
    }
    const secret = this.config.get<string>('calling.urlSigningSecret') ?? '';
    if (raw === 'plivo' && !status.mockMode && (secret === 'change-me' || secret.length < 32)) {
      this.logger.error(
        'CALL_URL_SIGNING_SECRET should be a random value of at least 32 characters when real Plivo calls are enabled.',
      );
    }
  }

  private rawSelection(): string {
    return (this.config.get<string>('telephony.provider') ?? 'exotel').trim().toLowerCase();
  }

  isKnown(name: string | null | undefined): name is TelephonyProviderName {
    return !!name && (TELEPHONY_PROVIDERS as readonly string[]).includes(name);
  }

  /** Name from TELEPHONY_PROVIDER; throws if the value is not a supported provider. */
  get activeName(): TelephonyProviderName {
    const raw = this.rawSelection();
    if (!this.isKnown(raw)) {
      throw new TelephonyProviderError(
        `TELEPHONY_PROVIDER="${raw}" is not supported (expected ${TELEPHONY_PROVIDERS.join(' | ')})`,
        false,
        'CONFIG_MISSING',
      );
    }
    return raw;
  }

  getActive(): TelephonyProviderInterface {
    return this.get(this.activeName);
  }

  get(name: string | null | undefined): TelephonyProviderInterface {
    if (name === 'plivo') return this.plivo;
    if (name === 'exotel' || name == null || name === '') return this.exotel;
    throw new TelephonyProviderError(`Unknown telephony provider "${name}"`, false, 'CONFIG_MISSING');
  }

  getPlivo(): PlivoProvider {
    return this.plivo;
  }

  getExotel(): ExotelProvider {
    return this.exotel;
  }
}
