import {
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { Role } from '../../../common/enums/role.enum';
import { User } from '../../user/entities/user.entity';
import { FieldAssistant } from '../../field-assistance/entities/field-assistant.entity';
import { FieldAssistantAddress } from '../../field-assistance/entities/field-assistant-address.entity';
import { FieldAgentAttendance } from '../../field-agent-attendance/entities/field-agent-attendance.entity';
import { GeoService } from '../../geo/geo.service';
import { haversineKm } from '../../field-agent-wallet/helpers/distance.helper';
import { PhysicalVerification } from '../entities/physical-verification.entity';
import {
  PhysicalVerificationVisit,
  VisitAutoAssignMeta,
} from '../entities/physical-verification-visit.entity';
import { PhysicalVerificationVisitService } from './physical-verification-visit.service';
import type { PhysicalAddressBlock } from '../interfaces/physical-verification.interface';
import { UserAssignedClient } from '../../user/entities/user-assigned-client.entity';
import { ReportingHierarchyService } from '../../../common/services/reporting-hierarchy.service';
import { isPlatformStaff } from '../../../common/utils/platform-staff.util';
import { istDateString } from '../../../common/utils/ist-time.util';

type AuthedUser = { role: Role; clientId?: string; sub?: string };

/** Soft-fail: never assign beyond this distance when visit geo is known. */
export const AUTO_ASSIGN_MAX_RADIUS_KM = 40;
/** After this many decline→retry cycles, leave visit for SA manual assign. */
export const AUTO_ASSIGN_MAX_ATTEMPTS = 3;

export type AssignmentCandidate = {
  fieldAgentUserId: string;
  name: string;
  openVisitCount: number;
  distanceKm: number | null;
  attendanceCheckedIn: boolean;
  pincodeMatch: boolean;
  cityMatch: boolean;
  clientMatch: boolean;
  withinRadius: boolean;
  latitude: number | null;
  longitude: number | null;
};

export type AutoAssignResult = {
  assigned: {
    visitId: string;
    fieldAgentUserId: string;
    agentName: string;
    reason: string;
  }[];
  skipped: { visitId: string; reason: string }[];
  candidates: AssignmentCandidate[];
};

@Injectable()
export class PhysicalVerificationAutoAssignService {
  private readonly logger = new Logger(PhysicalVerificationAutoAssignService.name);

  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(FieldAssistant)
    private readonly assistantRepo: Repository<FieldAssistant>,
    @InjectRepository(FieldAssistantAddress)
    private readonly addressRepo: Repository<FieldAssistantAddress>,
    @InjectRepository(FieldAgentAttendance)
    private readonly attendanceRepo: Repository<FieldAgentAttendance>,
    @InjectRepository(PhysicalVerification)
    private readonly parentRepo: Repository<PhysicalVerification>,
    @InjectRepository(PhysicalVerificationVisit)
    private readonly visitRepo: Repository<PhysicalVerificationVisit>,
    private readonly geoService: GeoService,
    @Inject(forwardRef(() => PhysicalVerificationVisitService))
    private readonly visitService: PhysicalVerificationVisitService,
    @InjectRepository(UserAssignedClient)
    private readonly assignedClientRepo: Repository<UserAssignedClient>,
    private readonly hierarchy: ReportingHierarchyService,
  ) {}

  private todayDate(): string {
    return istDateString();
  }

  private norm(value: string | null | undefined): string {
    return String(value || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  }

  private normPin(value: string | null | undefined): string {
    return String(value || '').replace(/\D/g, '').slice(0, 6);
  }

  private addressQueryFromBlock(block: PhysicalAddressBlock | Record<string, any> | null | undefined): string {
    const b = (block ?? {}) as Record<string, any>;
    return [
      b.flatPlotNo,
      b.buildingName,
      b.landmark,
      b.city,
      b.state,
      b.pincode,
      'India',
    ]
      .filter((p) => String(p || '').trim())
      .join(', ');
  }

  private readMeta(visit: PhysicalVerificationVisit): Required<
    Pick<VisitAutoAssignMeta, 'declinedAgentUserIds' | 'attempts'>
  > & { lastSkipReason: string | null } {
    return {
      declinedAgentUserIds: [...(visit.autoAssignMeta?.declinedAgentUserIds ?? [])],
      attempts: Number(visit.autoAssignMeta?.attempts ?? 0) || 0,
      lastSkipReason: visit.autoAssignMeta?.lastSkipReason ?? null,
    };
  }

  private async saveMeta(
    visit: PhysicalVerificationVisit,
    meta: {
      declinedAgentUserIds: string[];
      attempts: number;
      lastSkipReason?: string | null;
    },
  ): Promise<void> {
    visit.autoAssignMeta = {
      declinedAgentUserIds: meta.declinedAgentUserIds,
      attempts: meta.attempts,
      lastSkipReason: meta.lastSkipReason ?? null,
    };
    await this.visitRepo.save(visit);
  }

  private sortCandidates(list: AssignmentCandidate[]): AssignmentCandidate[] {
    return [...list].sort((a, b) => {
      // P1 pincode
      if (a.pincodeMatch !== b.pincodeMatch) return a.pincodeMatch ? -1 : 1;
      // P1 city
      if (a.cityMatch !== b.cityMatch) return a.cityMatch ? -1 : 1;
      // P2 checked-in
      if (a.attendanceCheckedIn !== b.attendanceCheckedIn) {
        return a.attendanceCheckedIn ? -1 : 1;
      }
      // P3 nearer (within-radius preferred; unknown distance last)
      if (a.withinRadius !== b.withinRadius) return a.withinRadius ? -1 : 1;
      const da = a.distanceKm ?? Number.POSITIVE_INFINITY;
      const db = b.distanceKm ?? Number.POSITIVE_INFINITY;
      if (da !== db) return da - db;
      // P5 client affinity
      if (a.clientMatch !== b.clientMatch) return a.clientMatch ? -1 : 1;
      // P4 workload
      if (a.openVisitCount !== b.openVisitCount) {
        return a.openVisitCount - b.openVisitCount;
      }
      return a.name.localeCompare(b.name);
    });
  }

  /**
   * Eligible pick (never silently pick a far agent):
   * - agent live GPS known (checked in today) → must be within AUTO_ASSIGN_MAX_RADIUS_KM;
   * - live GPS unknown → agent must work in the visit pincode or city;
   * - visit has no location and no pincode/city → only checked-in agents.
   */
  private isEligible(
    c: AssignmentCandidate,
    opts: { hasVisitGeo: boolean; hasVisitArea: boolean },
  ): boolean {
    if (opts.hasVisitGeo && c.distanceKm != null) return c.withinRadius;
    if (opts.hasVisitArea) return c.pincodeMatch || c.cityMatch;
    return c.attendanceCheckedIn;
  }

  private noEligibleReason(
    candidates: AssignmentCandidate[],
    opts: { hasVisitGeo: boolean; hasVisitArea: boolean; poolReason: string | null },
  ): string {
    if (opts.poolReason) return `${opts.poolReason} — needs manual assign`;
    const far = candidates.filter((c) => c.distanceKm != null && !c.withinRadius).length;
    const parts: string[] = [];
    if (opts.hasVisitArea) parts.push('no agent in the visit pincode/city');
    if (opts.hasVisitGeo) {
      parts.push(
        far
          ? `${far} checked-in agent(s) are farther than ${AUTO_ASSIGN_MAX_RADIUS_KM} km`
          : `no checked-in agent within ${AUTO_ASSIGN_MAX_RADIUS_KM} km`,
      );
    }
    if (!opts.hasVisitArea && !opts.hasVisitGeo) parts.push('no checked-in agent');
    return `${parts.join('; ')} (${candidates.length} active agent(s) checked) — needs manual assign`;
  }

  /**
   * Field agents that report (directly or through others) to the samplers assigned to the client.
   * Returns null when the client has no assigned sampler, meaning the legacy all-agent pool applies.
   */
  private async agentIdsForClientHierarchy(clientId: string): Promise<Set<string> | null> {
    const assignments = await this.assignedClientRepo.find({ where: { clientId }, select: ['userId'] });
    const assignedIds = [...new Set(assignments.map((a) => a.userId))];
    const samplers = assignedIds.length
      ? await this.userRepo.find({ where: { id: In(assignedIds), isActive: true }, select: ['id', 'role'] })
      : [];
    const samplerIds = samplers.filter((u) => isPlatformStaff(u.role)).map((u) => u.id);
    if (!samplerIds.length) {
      this.logger.warn(`Client ${clientId} has no assigned sampler; auto-assign uses all active field agents`);
      return null;
    }
    const subordinateIds = new Set<string>();
    for (const id of samplerIds) {
      for (const sub of await this.hierarchy.getSubordinateIds(id)) subordinateIds.add(sub);
    }
    return subordinateIds;
  }

  async listCandidatesForVisit(
    visit: PhysicalVerificationVisit,
    parent: PhysicalVerification,
    options?: { excludeUserIds?: string[] },
  ): Promise<{
    candidates: AssignmentCandidate[];
    hasVisitGeo: boolean;
    hasVisitArea: boolean;
    /** Why the agent pool is empty before any location check (null when agents exist). */
    poolReason: string | null;
  }> {
    const exclude = new Set(options?.excludeUserIds ?? []);
    const hierarchyAgentIds = await this.agentIdsForClientHierarchy(parent.clientId);
    const assistants = await this.assistantRepo.find({
      where: { status: 'Active' as any },
    });
    const activeAssistantIds = assistants
      .map((a) => a.userId)
      .filter((id): id is string => !!id);
    const inHierarchy = activeAssistantIds.filter(
      (id) => !hierarchyAgentIds || hierarchyAgentIds.has(id),
    );
    const userIds = inHierarchy.filter((id) => !exclude.has(id));

    const emptyPool = (poolReason: string) => ({
      candidates: [] as AssignmentCandidate[],
      hasVisitGeo: false,
      hasVisitArea: false,
      poolReason,
    });
    if (!activeAssistantIds.length) return emptyPool('No active field agent exists');
    if (!inHierarchy.length) {
      return emptyPool(
        "No active field agent reports to the samplers/users assigned to this client",
      );
    }
    if (!userIds.length) return emptyPool('All eligible agents already declined this visit');

    const agents = await this.userRepo.find({
      where: { id: In(userIds), role: Role.FIELD_AGENT, isActive: true },
    });
    const agentById = new Map(agents.map((u) => [u.id, u]));
    const activeUserIds = agents.map((u) => u.id);
    if (!activeUserIds.length) {
      return emptyPool('No active field agent login (user inactive or not a field agent)');
    }

    const assistantIds = assistants
      .filter((a) => a.userId && agentById.has(a.userId))
      .map((a) => a.id);

    const faAddresses =
      assistantIds.length > 0
        ? await this.addressRepo.find({
            where: { fieldAssistantId: In(assistantIds) },
          })
        : [];
    const addressesByFa = new Map<string, FieldAssistantAddress[]>();
    for (const addr of faAddresses) {
      const list = addressesByFa.get(addr.fieldAssistantId) ?? [];
      list.push(addr);
      addressesByFa.set(addr.fieldAssistantId, list);
    }

    const openRows = await this.visitRepo
      .createQueryBuilder('v')
      .select('v.assigned_field_agent_user_id', 'agentId')
      .addSelect('COUNT(*)', 'cnt')
      .where('v.assigned_field_agent_user_id IN (:...ids)', { ids: activeUserIds })
      .andWhere('v.status IN (:...statuses)', {
        statuses: ['AGENT_ASSIGNED', 'AGENT_DRAFT', 'AGENT_SUBMITTED'],
      })
      .groupBy('v.assigned_field_agent_user_id')
      .getRawMany<{ agentId: string; cnt: string }>();
    const openCount = new Map(
      openRows.map((r) => [r.agentId, Number(r.cnt) || 0]),
    );

    const attendance = await this.attendanceRepo.find({
      where: {
        fieldAgentUserId: In(activeUserIds),
        attendanceDate: this.todayDate(),
        checkOutAt: IsNull(),
      },
    });
    const attendanceByUser = new Map(
      attendance.map((row) => [row.fieldAgentUserId, row]),
    );

    const snap = (visit.addressSnapshot ?? {}) as PhysicalAddressBlock;
    const visitPin = this.normPin(snap.pincode);
    const visitCity = this.norm(snap.city);
    const hasVisitArea = !!(visitPin || visitCity);

    const snapLat = Number(visit.addressSnapshot?.latitude);
    const snapLng = Number(visit.addressSnapshot?.longitude);
    const pinned =
      visit.addressSnapshot?.latitude != null && Number.isFinite(snapLat) && Number.isFinite(snapLng)
        ? { lat: snapLat, lng: snapLng }
        : null;
    const geo = pinned ?? (await this.geoService.geocode(this.addressQueryFromBlock(snap)));
    const targetLat = geo?.lat ?? null;
    const targetLng = geo?.lng ?? null;
    const hasVisitGeo = targetLat != null && targetLng != null;

    const candidates: AssignmentCandidate[] = [];
    for (const assistant of assistants) {
      if (!assistant.userId || !agentById.has(assistant.userId)) continue;
      const user = agentById.get(assistant.userId)!;
      const att = attendanceByUser.get(assistant.userId);
      const lat = att?.latitude != null ? Number(att.latitude) : null;
      const lng = att?.longitude != null ? Number(att.longitude) : null;

      let distanceKm: number | null = null;
      if (
        hasVisitGeo &&
        lat != null &&
        lng != null &&
        Number.isFinite(lat) &&
        Number.isFinite(lng)
      ) {
        distanceKm =
          Math.round(haversineKm(lat, lng, targetLat!, targetLng!) * 100) / 100;
      }

      const faAddrs = addressesByFa.get(assistant.id) ?? [];
      const pinSources = [
        this.normPin(user.pincode),
        ...faAddrs.map((a) => this.normPin(a.postalCode)),
      ].filter(Boolean);
      const citySources = [
        this.norm(user.city),
        ...faAddrs.map((a) => this.norm(a.city)),
      ].filter(Boolean);

      const pincodeMatch = !!visitPin && pinSources.includes(visitPin);
      const cityMatch = !!visitCity && citySources.includes(visitCity);

      const assignedClient = String(assistant.assignCompanyClient || '').trim();
      const clientMatch =
        !assignedClient ||
        assignedClient === parent.clientId ||
        this.norm(assignedClient) === this.norm(parent.clientId);

      const withinRadius =
        distanceKm != null && distanceKm <= AUTO_ASSIGN_MAX_RADIUS_KM;

      candidates.push({
        fieldAgentUserId: assistant.userId,
        name: user.fullName?.trim() || user.email,
        openVisitCount: openCount.get(assistant.userId) ?? 0,
        distanceKm,
        attendanceCheckedIn: !!att,
        pincodeMatch,
        cityMatch,
        clientMatch,
        withinRadius,
        latitude: Number.isFinite(lat as number) ? (lat as number) : null,
        longitude: Number.isFinite(lng as number) ? (lng as number) : null,
      });
    }

    return {
      candidates: this.sortCandidates(candidates),
      hasVisitGeo,
      hasVisitArea,
      poolReason: null,
    };
  }

  /** @deprecated Prefer listCandidatesForVisit — kept for callers that only need a preview list. */
  async listCandidates(record: PhysicalVerification): Promise<AssignmentCandidate[]> {
    const visits = await this.visitRepo.find({
      where: { physicalVerificationId: record.id },
      order: { createdAt: 'ASC' },
    });
    const visit = visits[0];
    if (!visit) return [];
    const { candidates } = await this.listCandidatesForVisit(visit, record);
    return candidates;
  }

  private pickReason(c: AssignmentCandidate): string {
    const parts = ['Auto-assigned'];
    if (c.pincodeMatch) parts.push('pincode');
    else if (c.cityMatch) parts.push('city');
    if (c.attendanceCheckedIn) parts.push('checked-in');
    if (c.distanceKm != null) parts.push(`${c.distanceKm}km`);
    else if (c.pincodeMatch || c.cityMatch) parts.push('no live GPS');
    if (c.clientMatch) parts.push('client');
    parts.push(`load=${c.openVisitCount}`);
    return parts.join(' · ');
  }

  async autoAssignSingleVisit(
    visitId: string,
    actor: AuthedUser,
    options?: { excludeUserIds?: string[]; force?: boolean },
  ): Promise<AutoAssignResult> {
    const visit = await this.visitRepo.findOne({ where: { id: visitId } });
    if (!visit) throw new NotFoundException('Visit not found');

    const parent = await this.parentRepo.findOne({
      where: { id: visit.physicalVerificationId },
    });
    if (!parent) throw new NotFoundException('Parent case not found');

    if (visit.assignedFieldAgentUserId) {
      return {
        assigned: [],
        skipped: [{ visitId, reason: 'Already assigned' }],
        candidates: [],
      };
    }

    const meta = this.readMeta(visit);
    if (!options?.force && meta.attempts >= AUTO_ASSIGN_MAX_ATTEMPTS) {
      const reason = `Auto-assign retry cap (${AUTO_ASSIGN_MAX_ATTEMPTS}) reached — needs manual assign`;
      await this.saveMeta(visit, { ...meta, lastSkipReason: reason });
      return {
        assigned: [],
        skipped: [{ visitId, reason }],
        candidates: [],
      };
    }

    const excludeUserIds = [
      ...new Set([
        ...(options?.excludeUserIds ?? []),
        ...meta.declinedAgentUserIds,
      ]),
    ];

    const { candidates, hasVisitGeo, hasVisitArea, poolReason } =
      await this.listCandidatesForVisit(visit, parent, { excludeUserIds });

    const eligible = candidates.filter((c) =>
      this.isEligible(c, { hasVisitGeo, hasVisitArea }),
    );

    if (!eligible.length) {
      const reason = this.noEligibleReason(candidates, { hasVisitGeo, hasVisitArea, poolReason });
      await this.saveMeta(visit, { ...meta, lastSkipReason: reason });
      return {
        assigned: [],
        skipped: [{ visitId, reason }],
        candidates,
      };
    }

    const pick = eligible[0];
    try {
      const note = this.pickReason(pick);
      await this.visitService.assignVisitAgentSystem(
        visit.id,
        { fieldAgentUserId: pick.fieldAgentUserId, note },
        actor,
      );
      // Clear skip reason on success; keep declined history for future declines
      const fresh = await this.visitRepo.findOne({ where: { id: visit.id } });
      if (fresh) {
        await this.saveMeta(fresh, {
          ...this.readMeta(fresh),
          lastSkipReason: null,
        });
      }
      return {
        assigned: [
          {
            visitId: visit.id,
            fieldAgentUserId: pick.fieldAgentUserId,
            agentName: pick.name,
            reason: note,
          },
        ],
        skipped: [],
        candidates,
      };
    } catch (err) {
      const msg = (err as Error)?.message || String(err);
      this.logger.warn(`Auto-assign failed for visit ${visit.id}: ${msg}`);
      await this.saveMeta(visit, { ...meta, lastSkipReason: msg });
      return {
        assigned: [],
        skipped: [{ visitId, reason: msg }],
        candidates,
      };
    }
  }

  /**
   * Auto-assign each unassigned visit independently (per-visit geo + ranking).
   */
  async autoAssignVisitsForParent(
    parent: PhysicalVerification,
    actor: AuthedUser,
    options?: { force?: boolean },
  ): Promise<AutoAssignResult> {
    const visits = await this.visitRepo.find({
      where: { physicalVerificationId: parent.id },
      order: { addressType: 'ASC', createdAt: 'ASC' },
    });
    const unassigned = visits.filter((v) => !v.assignedFieldAgentUserId);

    const assigned: AutoAssignResult['assigned'] = [];
    const skipped: AutoAssignResult['skipped'] = [];
    let lastCandidates: AssignmentCandidate[] = [];

    // Soft load-balance across visits in this batch
    const loadBump = new Map<string, number>();

    for (const visit of unassigned) {
      const result = await this.autoAssignSingleVisit(visit.id, actor, {
        force: options?.force,
      });
      lastCandidates = result.candidates;

      if (result.assigned.length) {
        const a = result.assigned[0];
        // Re-pick if we already bumped this agent heavily in this batch and alternatives exist
        assigned.push(a);
        loadBump.set(a.fieldAgentUserId, (loadBump.get(a.fieldAgentUserId) ?? 0) + 1);
      } else {
        skipped.push(...result.skipped);
      }
    }

    return { assigned, skipped, candidates: lastCandidates };
  }

  /**
   * After agent decline: record exclusion, bump attempt, try next candidate.
   */
  async requeueAfterDecline(
    visitId: string,
    declinedAgentUserId: string,
    actor: AuthedUser,
  ): Promise<AutoAssignResult> {
    const visit = await this.visitRepo.findOne({ where: { id: visitId } });
    if (!visit) throw new NotFoundException('Visit not found');

    const meta = this.readMeta(visit);
    if (!meta.declinedAgentUserIds.includes(declinedAgentUserId)) {
      meta.declinedAgentUserIds.push(declinedAgentUserId);
    }

    if (meta.attempts >= AUTO_ASSIGN_MAX_ATTEMPTS) {
      const reason = `Decline retry cap (${AUTO_ASSIGN_MAX_ATTEMPTS}) reached — needs manual assign`;
      meta.lastSkipReason = reason;
      await this.saveMeta(visit, meta);
      return {
        assigned: [],
        skipped: [{ visitId, reason }],
        candidates: [],
      };
    }

    meta.attempts = (meta.attempts || 0) + 1;
    meta.lastSkipReason = null;
    await this.saveMeta(visit, meta);

    return this.autoAssignSingleVisit(visitId, actor, {
      excludeUserIds: meta.declinedAgentUserIds,
      force: true, // attempt counter already enforced above
    });
  }
}
