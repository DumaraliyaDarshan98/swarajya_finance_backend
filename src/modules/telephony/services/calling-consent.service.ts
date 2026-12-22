import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CallingConsent } from '../entities/calling-consent.entity';
import { maskMobile, normalizeIndianMobile } from '../calling/phone.util';
import type { ConsentStatus } from '../calling/calling.types';

export interface ConsentDecision {
  allowed: boolean;
  reason: string | null;
}

/** Opt-out / do-not-call suppression list and optional explicit-consent mode. */
@Injectable()
export class CallingConsentService {
  constructor(
    @InjectRepository(CallingConsent)
    private readonly repo: Repository<CallingConsent>,
    private readonly config: ConfigService,
  ) {}

  async check(e164: string): Promise<ConsentDecision> {
    const row = await this.repo.findOne({ where: { mobileNumber: e164, scope: 'ALL' } });
    if (row && (row.consentStatus === 'OPTED_OUT' || row.consentStatus === 'DNC')) {
      return { allowed: false, reason: `Number is on the suppression list (${row.consentStatus})` };
    }
    if (this.config.get<boolean>('calling.requireExplicitConsent') && row?.consentStatus !== 'OPTED_IN') {
      return { allowed: false, reason: 'Explicit calling consent is required and has not been recorded' };
    }
    return { allowed: true, reason: null };
  }

  async record(
    mobile: string,
    status: ConsentStatus,
    source: string,
    opts: { reason?: string | null; recordedBy?: string | null; physicalVerificationId?: string | null } = {},
  ): Promise<CallingConsent> {
    const n = normalizeIndianMobile(mobile);
    if (!n.valid || !n.e164) throw new BadRequestException(n.reason ?? 'Invalid mobile number');
    const existing = await this.repo.findOne({ where: { mobileNumber: n.e164, scope: 'ALL' } });
    const values = {
      consentStatus: status,
      source,
      reason: opts.reason ?? null,
      recordedBy: opts.recordedBy ?? null,
      physicalVerificationId: opts.physicalVerificationId ?? null,
    };
    if (existing) {
      await this.repo.update(existing.id, values);
      return { ...existing, ...values };
    }
    return this.repo.save(this.repo.create({ mobileNumber: n.e164, scope: 'ALL', ...values }));
  }

  async list(search?: string) {
    const qb = this.repo.createQueryBuilder('c').orderBy('c.updated_at', 'DESC').limit(500);
    if (search?.trim()) {
      const digits = search.replace(/\D/g, '');
      if (digits) qb.andWhere('c.mobile_number LIKE :m', { m: `%${digits}%` });
    }
    const rows = await qb.getMany();
    return rows.map((r) => ({ ...r, maskedMobile: maskMobile(r.mobileNumber) }));
  }

  async remove(id: string) {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Entry not found');
    await this.repo.delete(id);
    return { deleted: true };
  }
}
