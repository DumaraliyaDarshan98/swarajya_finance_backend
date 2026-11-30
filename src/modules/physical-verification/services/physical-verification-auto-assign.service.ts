import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { Role } from '../../../common/enums/role.enum';
import { User } from '../../user/entities/user.entity';
import { FieldAssistant } from '../../field-assistance/entities/field-assistant.entity';
import { FieldAgentAttendance } from '../../field-agent-attendance/entities/field-agent-attendance.entity';
import { GeoService } from '../../geo/geo.service';
import { haversineKm } from '../../field-agent-wallet/helpers/distance.helper';
import { PhysicalVerification } from '../entities/physical-verification.entity';
import { PhysicalVerificationVisit } from '../entities/physical-verification-visit.entity';
import { PhysicalVerificationVisitService } from './physical-verification-visit.service';

type AuthedUser = { role: Role; clientId?: string; sub?: string };

export type AssignmentCandidate = {
  fieldAgentUserId: string;
  name: string;
  openVisitCount: number;
  distanceKm: number | null;
  attendanceCheckedIn: boolean;
  latitude: number | null;
  longitude: number | null;
};

@Injectable()
export class PhysicalVerificationAutoAssignService {
  private readonly logger = new Logger(PhysicalVerificationAutoAssignService.name);

  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(FieldAssistant)
    private readonly assistantRepo: Repository<FieldAssistant>,
    @InjectRepository(FieldAgentAttendance)
    private readonly attendanceRepo: Repository<FieldAgentAttendance>,
    @InjectRepository(PhysicalVerificationVisit)
    private readonly visitRepo: Repository<PhysicalVerificationVisit>,
    private readonly geoService: GeoService,
    private readonly visitService: PhysicalVerificationVisitService,
  ) {}

  private todayDate(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private addressQuery(record: PhysicalVerification): string {
    const a = (record.applicant ?? {}) as Record<string, any>;
    const block = a.residential ?? a.office ?? {};
    return [
      block.flatPlotNo,
      block.buildingName,
      block.landmark,
      block.city,
      block.state,
      block.pincode,
      'India',
    ]
      .filter((p) => String(p || '').trim())
      .join(', ');
  }

  async listCandidates(record: PhysicalVerification): Promise<AssignmentCandidate[]> {
    const assistants = await this.assistantRepo.find({
      where: { status: 'Active' as any },
    });
    const userIds = assistants
      .map((a) => a.userId)
      .filter((id): id is string => !!id);

    if (!userIds.length) return [];

    const agents = await this.userRepo.find({
      where: { id: In(userIds), role: Role.FIELD_AGENT },
    });
    const agentById = new Map(agents.map((u) => [u.id, u]));

    const openRows = await this.visitRepo
      .createQueryBuilder('v')
      .select('v.assigned_field_agent_user_id', 'agentId')
      .addSelect('COUNT(*)', 'cnt')
      .where('v.assigned_field_agent_user_id IN (:...ids)', { ids: userIds })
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
        fieldAgentUserId: In(userIds),
        attendanceDate: this.todayDate(),
        checkOutAt: IsNull(),
      },
    });
    const attendanceByUser = new Map(
      attendance.map((row) => [row.fieldAgentUserId, row]),
    );

    const geo = await this.geoService.geocode(this.addressQuery(record));
    const targetLat = geo?.lat ?? null;
    const targetLng = geo?.lng ?? null;

    const candidates: AssignmentCandidate[] = [];
    for (const assistant of assistants) {
      if (!assistant.userId || !agentById.has(assistant.userId)) continue;
      const user = agentById.get(assistant.userId)!;
      const att = attendanceByUser.get(assistant.userId);
      const lat = att?.latitude != null ? Number(att.latitude) : null;
      const lng = att?.longitude != null ? Number(att.longitude) : null;
      let distanceKm: number | null = null;
      if (
        targetLat != null &&
        targetLng != null &&
        lat != null &&
        lng != null &&
        Number.isFinite(lat) &&
        Number.isFinite(lng)
      ) {
        distanceKm = Math.round(haversineKm(lat, lng, targetLat, targetLng) * 100) / 100;
      }
      candidates.push({
        fieldAgentUserId: assistant.userId,
        name: user.fullName?.trim() || user.email,
        openVisitCount: openCount.get(assistant.userId) ?? 0,
        distanceKm,
        attendanceCheckedIn: !!att,
        latitude: Number.isFinite(lat as number) ? (lat as number) : null,
        longitude: Number.isFinite(lng as number) ? (lng as number) : null,
      });
    }

    // Prefer: checked-in nearby agents with fewer open cases.
    candidates.sort((a, b) => {
      if (a.attendanceCheckedIn !== b.attendanceCheckedIn) {
        return a.attendanceCheckedIn ? -1 : 1;
      }
      const da = a.distanceKm ?? Number.POSITIVE_INFINITY;
      const db = b.distanceKm ?? Number.POSITIVE_INFINITY;
      if (da !== db) return da - db;
      if (a.openVisitCount !== b.openVisitCount) {
        return a.openVisitCount - b.openVisitCount;
      }
      return a.name.localeCompare(b.name);
    });

    return candidates;
  }

  /**
   * Auto-assign unassigned visits: nearest checked-in agents first,
   * then load-balance across agents with fewer open cases.
   */
  async autoAssignVisitsForParent(
    parent: PhysicalVerification,
    actor: AuthedUser,
  ): Promise<{
    assigned: { visitId: string; fieldAgentUserId: string; agentName: string }[];
    skipped: string[];
    candidates: AssignmentCandidate[];
  }> {
    const visits = await this.visitRepo.find({
      where: { physicalVerificationId: parent.id },
      order: { addressType: 'ASC', createdAt: 'ASC' },
    });
    const unassigned = visits.filter((v) => !v.assignedFieldAgentUserId);
    const candidates = await this.listCandidates(parent);
    const assigned: {
      visitId: string;
      fieldAgentUserId: string;
      agentName: string;
    }[] = [];
    const skipped: string[] = [];

    if (!candidates.length) {
      return {
        assigned,
        skipped: unassigned.map((v) => v.id),
        candidates,
      };
    }

    // Round-robin among the least-loaded nearby agents so busy agents are skipped.
    const working = candidates.map((c) => ({ ...c }));
    for (const visit of unassigned) {
      working.sort((a, b) => {
        if (a.attendanceCheckedIn !== b.attendanceCheckedIn) {
          return a.attendanceCheckedIn ? -1 : 1;
        }
        const da = a.distanceKm ?? Number.POSITIVE_INFINITY;
        const db = b.distanceKm ?? Number.POSITIVE_INFINITY;
        if (da !== db) return da - db;
        return a.openVisitCount - b.openVisitCount;
      });
      const pick = working[0];
      if (!pick) {
        skipped.push(visit.id);
        continue;
      }
      try {
        await this.visitService.assignVisitAgentSystem(
          visit.id,
          { fieldAgentUserId: pick.fieldAgentUserId, note: 'Auto-assigned (nearby + load balance)' },
          actor,
        );
        assigned.push({
          visitId: visit.id,
          fieldAgentUserId: pick.fieldAgentUserId,
          agentName: pick.name,
        });
        pick.openVisitCount += 1;
      } catch (err) {
        this.logger.warn(
          `Auto-assign failed for visit ${visit.id}: ${(err as Error)?.message || err}`,
        );
        skipped.push(visit.id);
      }
    }

    return { assigned, skipped, candidates };
  }
}
