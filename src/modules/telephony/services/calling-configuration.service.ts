import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { CallingConfiguration } from '../entities/calling-configuration.entity';
import { CallQuestionnaire } from '../entities/call-questionnaire.entity';
import { CallSession } from '../entities/call-session.entity';
import { PhysicalVerificationType } from '../../physical-masters/entities/physical-verification-type.entity';
import { PhysicalVerificationSubCategory } from '../../physical-masters/entities/physical-verification-sub-category.entity';
import type { PhysicalVerification } from '../../physical-verification/entities/physical-verification.entity';
import type { PhysicalVerificationStatus } from '../../physical-verification/interfaces/physical-verification.interface';
import {
  BLOCKED_TRIGGER_STATUSES,
  CALL_LANGUAGES,
  CALL_LANGUAGE_LABELS,
  CALL_TRIGGER_STATUSES,
  type CallLanguage,
} from '../calling/calling.types';
import { TELEPHONY_CALL_TYPES, TELEPHONY_PROVIDERS } from '../interfaces/telephony.interface';
import { isValidHhMm } from '../calling/calling-hours.util';
import type {
  ListCallingConfigurationsQueryDto,
  UpsertCallingConfigurationDto,
} from '../dto/calling-configuration.dto';
import { PHYSICAL_VERIFICATION_MODES } from '../../physical-verification/entities/physical-verification.entity';

export type MatchTier = 'EXACT_SUBTYPE' | 'TYPE_ALL_SUBTYPES' | 'GLOBAL_FALLBACK';

export interface ConfigurationMatch {
  config: CallingConfiguration | null;
  tier: MatchTier | null;
  /** Why nothing matched (or why lower-priority candidates lost). */
  reason: string;
  candidatesConsidered: number;
}

export interface CaseTypePair {
  typeId: string;
  subtypeId: string | null;
}

/** Type/sub-type pairs of a case: every billing selection, falling back to the primary pair. */
export function caseTypePairs(record: Pick<
  PhysicalVerification,
  'verificationSelections' | 'physicalVerificationType' | 'verificationSubCategory'
>): CaseTypePair[] {
  const pairs: CaseTypePair[] = [];
  for (const s of record.verificationSelections ?? []) {
    if (s?.verificationTypeId) {
      pairs.push({ typeId: s.verificationTypeId, subtypeId: s.verificationSubCategoryId || null });
    }
  }
  if (!pairs.length && record.physicalVerificationType) {
    pairs.push({ typeId: record.physicalVerificationType, subtypeId: record.verificationSubCategory || null });
  }
  return pairs;
}

function windowsOverlap(
  aFrom: Date | null,
  aTo: Date | null,
  bFrom: Date | null,
  bTo: Date | null,
): boolean {
  const aStart = aFrom?.getTime() ?? -Infinity;
  const aEnd = aTo?.getTime() ?? Infinity;
  const bStart = bFrom?.getTime() ?? -Infinity;
  const bEnd = bTo?.getTime() ?? Infinity;
  return aStart <= bEnd && bStart <= aEnd;
}

function listsOverlap(a: string[] | null | undefined, b: string[] | null | undefined): boolean {
  if (!a?.length || !b?.length) return true;
  return a.some((x) => b.includes(x));
}

/** Pure matcher (unit-tested): exact sub-type → type with all sub-types → global fallback. */
export function selectConfiguration(
  configs: CallingConfiguration[],
  ctx: {
    pairs: CaseTypePair[];
    newStatus: string;
    previousStatus: string | null;
    verificationMode: string | null;
    at: Date;
  },
): ConfigurationMatch {
  const eligible = configs.filter((c) => {
    if (!c.isActive || c.triggerStatus !== ctx.newStatus) return false;
    if (c.effectiveFrom && c.effectiveFrom.getTime() > ctx.at.getTime()) return false;
    if (c.effectiveTo && c.effectiveTo.getTime() < ctx.at.getTime()) return false;
    if (c.fromStatuses?.length && !(ctx.previousStatus && c.fromStatuses.includes(ctx.previousStatus as never))) {
      return false;
    }
    if (c.verificationModes?.length && !(ctx.verificationMode && c.verificationModes.includes(ctx.verificationMode as never))) {
      return false;
    }
    return true;
  });

  const byPriority = (a: CallingConfiguration, b: CallingConfiguration) =>
    b.priority - a.priority || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();

  const tiers: Array<[MatchTier, (c: CallingConfiguration) => boolean]> = [
    [
      'EXACT_SUBTYPE',
      (c) =>
        !!c.verificationTypeId &&
        !!c.verificationSubtypeId &&
        ctx.pairs.some((p) => p.typeId === c.verificationTypeId && p.subtypeId === c.verificationSubtypeId),
    ],
    [
      'TYPE_ALL_SUBTYPES',
      (c) => !!c.verificationTypeId && !c.verificationSubtypeId && ctx.pairs.some((p) => p.typeId === c.verificationTypeId),
    ],
    ['GLOBAL_FALLBACK', (c) => c.isGlobalFallback && !c.verificationTypeId],
  ];

  for (const [tier, test] of tiers) {
    const hits = eligible.filter(test).sort(byPriority);
    if (hits.length) {
      return {
        config: hits[0],
        tier,
        reason: `Matched ${tier} configuration "${hits[0].name}" (priority ${hits[0].priority})`,
        candidatesConsidered: eligible.length,
      };
    }
  }

  const anyForStatus = configs.filter((c) => c.isActive && c.triggerStatus === ctx.newStatus).length;
  return {
    config: null,
    tier: null,
    reason: anyForStatus
      ? `No active configuration for status ${ctx.newStatus} matches this case's verification type/sub-type, source status (${ctx.previousStatus ?? 'n/a'}), mode or effective dates`
      : `No active calling configuration for status ${ctx.newStatus}`,
    candidatesConsidered: eligible.length,
  };
}

@Injectable()
export class CallingConfigurationService {
  constructor(
    @InjectRepository(CallingConfiguration)
    private readonly repo: Repository<CallingConfiguration>,
    @InjectRepository(CallQuestionnaire)
    private readonly questionnaireRepo: Repository<CallQuestionnaire>,
    @InjectRepository(CallSession)
    private readonly sessionRepo: Repository<CallSession>,
    @InjectRepository(PhysicalVerificationType)
    private readonly typeRepo: Repository<PhysicalVerificationType>,
    @InjectRepository(PhysicalVerificationSubCategory)
    private readonly subRepo: Repository<PhysicalVerificationSubCategory>,
  ) {}

  async meta() {
    const types = await this.typeRepo.find({ order: { name: 'ASC' } });
    const subs = await this.subRepo.find({ order: { name: 'ASC' } });
    return {
      triggerStatuses: CALL_TRIGGER_STATUSES,
      blockedStatuses: BLOCKED_TRIGGER_STATUSES,
      callTypes: TELEPHONY_CALL_TYPES,
      languages: CALL_LANGUAGES.map((code) => ({ code, label: CALL_LANGUAGE_LABELS[code] })),
      providers: TELEPHONY_PROVIDERS,
      verificationModes: PHYSICAL_VERIFICATION_MODES,
      verificationTypes: types.map((t) => ({
        id: t.id,
        name: t.name,
        isActive: t.isActive,
        subtypes: subs
          .filter((s) => s.verificationTypeId === t.id)
          .map((s) => ({ id: s.id, name: s.name, isActive: s.isActive })),
      })),
    };
  }

  async list(query: ListCallingConfigurationsQueryDto) {
    const qb = this.repo
      .createQueryBuilder('c')
      .leftJoinAndSelect('c.questionnaire', 'q')
      .orderBy('c.triggerStatus', 'ASC')
      .addOrderBy('c.priority', 'DESC')
      .addOrderBy('c.createdAt', 'ASC');
    if (query.search?.trim()) qb.andWhere('c.name LIKE :s', { s: `%${query.search.trim()}%` });
    if (query.triggerStatus) qb.andWhere('c.trigger_status = :ts', { ts: query.triggerStatus });
    if (query.verificationTypeId) qb.andWhere('c.verification_type_id = :vt', { vt: query.verificationTypeId });
    if (query.isActive) qb.andWhere('c.is_active = :ia', { ia: query.isActive === 'true' });
    const rows = await qb.getMany();
    return this.decorate(rows);
  }

  private async decorate(rows: CallingConfiguration[]) {
    if (!rows.length) return [];
    const typeIds = [...new Set(rows.map((r) => r.verificationTypeId).filter(Boolean))] as string[];
    const subIds = [...new Set(rows.map((r) => r.verificationSubtypeId).filter(Boolean))] as string[];
    const [types, subs, usage] = await Promise.all([
      typeIds.length ? this.typeRepo.find({ where: { id: In(typeIds) } }) : Promise.resolve([] as PhysicalVerificationType[]),
      subIds.length ? this.subRepo.find({ where: { id: In(subIds) } }) : Promise.resolve([] as PhysicalVerificationSubCategory[]),
      this.sessionRepo
        .createQueryBuilder('s')
        .select('s.calling_configuration_id', 'id')
        .addSelect('COUNT(*)', 'n')
        .where('s.calling_configuration_id IN (:...ids)', { ids: rows.map((r) => r.id) })
        .groupBy('s.calling_configuration_id')
        .getRawMany<{ id: string; n: string }>(),
    ]);
    return rows.map((r) => ({
      ...r,
      verificationTypeName: types.find((t) => t.id === r.verificationTypeId)?.name ?? null,
      verificationSubtypeName: subs.find((s) => s.id === r.verificationSubtypeId)?.name ?? null,
      questionnaireName: r.questionnaire?.name ?? null,
      usageCount: Number(usage.find((u) => u.id === r.id)?.n ?? 0),
    }));
  }

  async get(id: string) {
    const row = await this.repo.findOne({ where: { id }, relations: { questionnaire: true } });
    if (!row) throw new NotFoundException('Calling configuration not found');
    return (await this.decorate([row]))[0];
  }

  private async validate(dto: UpsertCallingConfigurationDto, excludeId?: string): Promise<Partial<CallingConfiguration>> {
    if ((BLOCKED_TRIGGER_STATUSES as readonly string[]).includes(dto.triggerStatus)) {
      throw new BadRequestException(`${dto.triggerStatus} can never trigger a customer call`);
    }
    const isGlobal = !!dto.isGlobalFallback;
    let typeId = dto.verificationTypeId?.trim() || null;
    let subtypeId = dto.verificationSubtypeId?.trim() || null;
    if (isGlobal) {
      if (typeId || subtypeId) {
        throw new BadRequestException('A global fallback configuration cannot target a verification type or sub-type');
      }
      typeId = null;
      subtypeId = null;
    } else {
      if (!typeId) throw new BadRequestException('Verification type is required (or mark it as global fallback)');
      const type = await this.typeRepo.findOne({ where: { id: typeId } });
      if (!type) throw new BadRequestException('Verification type not found in master data');
      if (subtypeId) {
        const sub = await this.subRepo.findOne({ where: { id: subtypeId } });
        if (!sub || sub.verificationTypeId !== typeId) {
          throw new BadRequestException('Verification sub-type does not belong to the selected type');
        }
      }
    }

    const allowed = (dto.allowedLanguages?.length ? dto.allowedLanguages : [dto.defaultLanguage]) as CallLanguage[];
    if (!allowed.includes(dto.defaultLanguage as CallLanguage)) {
      throw new BadRequestException('Default language must be one of the allowed languages');
    }

    const start = dto.callingHoursStart?.trim() || null;
    const end = dto.callingHoursEnd?.trim() || null;
    if (!!start !== !!end) throw new BadRequestException('Set both calling hours start and end, or neither');
    if (start && end && (!isValidHhMm(start) || !isValidHhMm(end) || start >= end)) {
      throw new BadRequestException('Calling hours start must be before end (HH:mm, same day)');
    }

    const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : null;
    const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    if (effectiveFrom && effectiveTo && effectiveFrom >= effectiveTo) {
      throw new BadRequestException('Effective from must be before effective to');
    }

    const questionnaireId = dto.questionnaireId?.trim() || null;
    if (questionnaireId) {
      const q = await this.questionnaireRepo.findOne({ where: { id: questionnaireId } });
      if (!q) throw new BadRequestException('Questionnaire not found');
      if (q.publicationStatus === 'ARCHIVED' && !(await this.hasPublishedVersion(q.familyId))) {
        throw new BadRequestException('The selected questionnaire has no published version');
      }
      const qLangs = q.languages?.length ? q.languages : [q.defaultLanguage];
      const missing = allowed.filter((l) => !qLangs.includes(l));
      if (missing.length) {
        throw new BadRequestException(
          `Questionnaire "${q.name}" has no ${missing.map((l) => CALL_LANGUAGE_LABELS[l]).join(', ')} translation`,
        );
      }
    }

    const values: Partial<CallingConfiguration> = {
      name: dto.name.trim(),
      isGlobalFallback: isGlobal,
      verificationTypeId: typeId,
      verificationSubtypeId: subtypeId,
      triggerStatus: dto.triggerStatus as PhysicalVerificationStatus,
      fromStatuses: dto.fromStatuses?.length ? (dto.fromStatuses as PhysicalVerificationStatus[]) : null,
      verificationModes: dto.verificationModes?.length ? (dto.verificationModes as never) : null,
      callType: dto.callType as never,
      questionnaireId,
      defaultLanguage: dto.defaultLanguage as CallLanguage,
      allowedLanguages: allowed,
      provider: (dto.provider as never) || null,
      callerId: dto.callerId?.trim() || null,
      priority: dto.priority ?? 100,
      repeatPolicy: (dto.repeatPolicy as never) ?? 'ONCE_PER_CASE',
      maxAttempts: dto.maxAttempts,
      retryIntervalMinutes: dto.retryIntervalMinutes,
      callingHoursStart: start,
      callingHoursEnd: end,
      effectiveFrom,
      effectiveTo,
      isActive: dto.isActive ?? true,
    };
    if (values.isActive) await this.assertNoConflict(values, excludeId);
    return values;
  }

  private async hasPublishedVersion(familyId: string): Promise<boolean> {
    return (await this.questionnaireRepo.count({ where: { familyId, publicationStatus: 'PUBLISHED' } })) > 0;
  }

  /** Two active configs conflict when they target the same scope and status at the same priority and could both apply. */
  private async assertNoConflict(values: Partial<CallingConfiguration>, excludeId?: string): Promise<void> {
    const others = await this.repo.find({
      where: { triggerStatus: values.triggerStatus, isActive: true },
    });
    const conflict = others.find(
      (o) =>
        o.id !== excludeId &&
        o.isGlobalFallback === values.isGlobalFallback &&
        (o.verificationTypeId ?? null) === (values.verificationTypeId ?? null) &&
        (o.verificationSubtypeId ?? null) === (values.verificationSubtypeId ?? null) &&
        o.priority === values.priority &&
        windowsOverlap(o.effectiveFrom, o.effectiveTo, values.effectiveFrom ?? null, values.effectiveTo ?? null) &&
        listsOverlap(o.fromStatuses, values.fromStatuses) &&
        listsOverlap(o.verificationModes, values.verificationModes),
    );
    if (conflict) {
      throw new ConflictException(
        `Conflicts with active configuration "${conflict.name}" (same type/sub-type, trigger status, priority and overlapping dates). Change the priority, dates or deactivate one of them.`,
      );
    }
  }

  async create(dto: UpsertCallingConfigurationDto, userId: string | null) {
    const values = await this.validate(dto);
    const saved = await this.repo.save(this.repo.create({ ...values, createdBy: userId, updatedBy: userId }));
    return this.get(saved.id);
  }

  async update(id: string, dto: UpsertCallingConfigurationDto, userId: string | null) {
    const existing = await this.repo.findOne({ where: { id } });
    if (!existing) throw new NotFoundException('Calling configuration not found');
    const values = await this.validate(dto, id);
    await this.repo.update(id, { ...values, updatedBy: userId });
    return this.get(id);
  }

  async setActive(id: string, isActive: boolean, userId: string | null) {
    const existing = await this.repo.findOne({ where: { id } });
    if (!existing) throw new NotFoundException('Calling configuration not found');
    if (isActive) await this.assertNoConflict({ ...existing, isActive: true }, id);
    await this.repo.update(id, { isActive, updatedBy: userId });
    return this.get(id);
  }

  async duplicate(id: string, userId: string | null) {
    const existing = await this.repo.findOne({ where: { id } });
    if (!existing) throw new NotFoundException('Calling configuration not found');
    const { id: _id, createdAt: _c, updatedAt: _u, questionnaire: _q, ...rest } = existing;
    const copy = await this.repo.save(
      this.repo.create({
        ...rest,
        name: `${existing.name} (copy)`.slice(0, 150),
        // Copies start inactive so they never conflict with the original.
        isActive: false,
        createdBy: userId,
        updatedBy: userId,
      }),
    );
    return this.get(copy.id);
  }

  async remove(id: string) {
    const existing = await this.repo.findOne({ where: { id } });
    if (!existing) throw new NotFoundException('Calling configuration not found');
    const used = await this.sessionRepo.count({ where: { callingConfigurationId: id } });
    if (used) {
      throw new ConflictException(
        `This configuration was used by ${used} call(s) and cannot be deleted. Deactivate it instead.`,
      );
    }
    await this.repo.delete(id);
    return { deleted: true };
  }

  async findMatch(
    record: Pick<
      PhysicalVerification,
      'verificationSelections' | 'physicalVerificationType' | 'verificationSubCategory' | 'verificationMode'
    >,
    newStatus: string,
    previousStatus: string | null,
    at = new Date(),
  ): Promise<ConfigurationMatch> {
    const configs = await this.repo.find({ where: { triggerStatus: newStatus as never, isActive: true } });
    return selectConfiguration(configs, {
      pairs: caseTypePairs(record),
      newStatus,
      previousStatus,
      verificationMode: record.verificationMode ?? null,
      at,
    });
  }

  findById(id: string) {
    return this.repo.findOne({ where: { id } });
  }
}
