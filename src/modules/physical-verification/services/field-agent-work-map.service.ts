import { ForbiddenException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PhysicalVerificationVisit } from '../entities/physical-verification-visit.entity';
import { FieldAgentAttendance } from '../../field-agent-attendance/entities/field-agent-attendance.entity';
import { FieldAssistant } from '../../field-assistance/entities/field-assistant.entity';
import { GeoService } from '../../geo/geo.service';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { Role } from '../../../common/enums/role.enum';
import { isPlatformStaff } from '../../../common/utils/platform-staff.util';
import { visitAddressLabel } from '../helpers/visit-workflow.helper';
import { FieldAgentWorkMapQueryDto } from '../dto/field-agent-work-map-query.dto';

type AuthedUser = { role: Role; clientId?: string; sub?: string };

const AVG_SPEED_KMH = 28;
const SERVICE_MINUTES = 12;
const PRIORITY_RANK: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

export type WorkMapStopStatus =
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'SUBMITTED'
  | 'COMPLETED'
  | 'REJECTED'
  | 'OTHER';

export interface WorkMapStopDto {
  sequence: number;
  visitId: string;
  parentId: string;
  caseNumber: string | null;
  applicantName: string | null;
  addressType: string;
  addressLabel: string;
  status: string;
  stopStatus: WorkMapStopStatus;
  completed: boolean;
  priority: string;
  latitude: number | null;
  longitude: number | null;
  distanceFromPrevKm: number | null;
  etaMinutesFromPrev: number | null;
  cumulativeEtaMinutes: number | null;
  estimatedArrivalAt: string | null;
  assignedAt: string | null;
  isDriving: boolean;
}

export interface WorkMapAgentLocationDto {
  latitude: number;
  longitude: number;
  source: 'tracking' | 'attendance' | 'unknown';
  isDriving: boolean;
  capturedAt: string | null;
  icon: 'bike' | 'person';
  visitId: string | null;
}

export interface FieldAgentWorkMapDto {
  fieldAgentUserId: string;
  fieldAgentName: string | null;
  fieldAgentCode: string | null;
  date: string;
  agentLocation: WorkMapAgentLocationDto | null;
  totalStops: number;
  completedStops: number;
  pendingStops: number;
  totalDistanceKm: number;
  totalEtaMinutes: number;
  stops: WorkMapStopDto[];
  polyline: Array<{ lat: number; lng: number; kind: 'agent' | 'stop'; visitId?: string }>;
}

@Injectable()
export class FieldAgentWorkMapService {
  constructor(
    @InjectRepository(PhysicalVerificationVisit)
    private readonly visitRepo: Repository<PhysicalVerificationVisit>,
    @InjectRepository(FieldAgentAttendance)
    private readonly attendanceRepo: Repository<FieldAgentAttendance>,
    @InjectRepository(FieldAssistant)
    private readonly fieldAssistantRepo: Repository<FieldAssistant>,
    private readonly geoService: GeoService,
  ) {}

  async getWorkMap(
    query: FieldAgentWorkMapQueryDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<FieldAgentWorkMapDto>> {
    if (!isPlatformStaff(user.role) && user.role !== Role.SUPER_ADMIN) {
      throw new ForbiddenException('Only platform staff can view agent work map');
    }

    const date = query.date?.trim() || this.todayYmd();
    const agentUserId = query.fieldAgentUserId;

    const assistant = await this.fieldAssistantRepo.findOne({
      where: { userId: agentUserId },
    });

    const visits = await this.loadVisitsForDay(agentUserId, date);
    const attendance = await this.attendanceRepo.findOne({
      where: { fieldAgentUserId: agentUserId, attendanceDate: date },
    });

    const agentLocation = this.resolveAgentLocation(visits, attendance);
    const startPoint = agentLocation
      ? { lat: agentLocation.latitude, lng: agentLocation.longitude }
      : null;

    const enriched = await Promise.all(
      visits.map(async (visit) => {
        const coords = await this.resolveVisitCoords(visit);
        return { visit, ...coords };
      }),
    );

    const sequenced = this.sequenceStops(enriched, startPoint);
    const stops = this.buildStopDtos(sequenced, startPoint);
    const withCoords = stops.filter((s) => s.latitude != null && s.longitude != null);
    const totalDistanceKm = withCoords.reduce(
      (sum, s) => sum + (s.distanceFromPrevKm ?? 0),
      0,
    );
    const totalEtaMinutes =
      withCoords.reduce((sum, s) => sum + (s.etaMinutesFromPrev ?? 0), 0) +
      withCoords.length * SERVICE_MINUTES;

    const polyline: FieldAgentWorkMapDto['polyline'] = [];
    if (agentLocation) {
      polyline.push({
        lat: agentLocation.latitude,
        lng: agentLocation.longitude,
        kind: 'agent',
      });
    }
    for (const stop of stops) {
      if (stop.latitude != null && stop.longitude != null) {
        polyline.push({
          lat: stop.latitude,
          lng: stop.longitude,
          kind: 'stop',
          visitId: stop.visitId,
        });
      }
    }

    const completedStops = stops.filter((s) => s.completed).length;

    return {
      code: HttpStatus.OK,
      message: 'Field agent work map fetched successfully',
      data: {
        fieldAgentUserId: agentUserId,
        fieldAgentName:
          assistant?.fullName ||
          [assistant?.firstName, assistant?.lastName].filter(Boolean).join(' ') ||
          visits[0]?.assignedFieldAgentName ||
          null,
        fieldAgentCode: assistant?.fieldAgentId ?? null,
        date,
        agentLocation,
        totalStops: stops.length,
        completedStops,
        pendingStops: Math.max(0, stops.length - completedStops),
        totalDistanceKm: Math.round(totalDistanceKm * 10) / 10,
        totalEtaMinutes,
        stops,
        polyline,
      },
    };
  }

  private async loadVisitsForDay(
    agentUserId: string,
    date: string,
  ): Promise<PhysicalVerificationVisit[]> {
    const qb = this.visitRepo
      .createQueryBuilder('v')
      .leftJoinAndSelect('v.parent', 'parent')
      .leftJoinAndSelect('parent.client', 'client')
      .where('v.assigned_field_agent_user_id = :agentUserId', { agentUserId })
      .andWhere(
        `(
          DATE(v.assigned_at) = :date
          OR v.status IN ('AGENT_ASSIGNED', 'AGENT_DRAFT')
          OR (
            v.status IN ('AGENT_SUBMITTED', 'APPROVED', 'REPORT_GENERATED', 'REJECTED')
            AND DATE(v.updated_at) = :date
          )
        )`,
        { date },
      )
      .orderBy('v.updatedAt', 'DESC')
      .take(80);

    return qb.getMany();
  }

  private resolveAgentLocation(
    visits: PhysicalVerificationVisit[],
    attendance: FieldAgentAttendance | null,
  ): WorkMapAgentLocationDto | null {
    let best: WorkMapAgentLocationDto | null = null;

    for (const visit of visits) {
      const tracking = visit.fieldAgentSubmission?.agentTracking;
      const history = tracking?.routeHistory ?? [];
      const last = history.length ? history[history.length - 1] : visit.fieldAgentSubmission?.agentLocation;
      if (!last?.latitude || !last?.longitude) continue;

      const lat = Number(last.latitude);
      const lng = Number(last.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const capturedAt = last.capturedAt ?? null;
      const isDriving = !!tracking?.isDriving;
      const candidate: WorkMapAgentLocationDto = {
        latitude: lat,
        longitude: lng,
        source: 'tracking',
        isDriving,
        capturedAt,
        icon: isDriving ? 'bike' : 'person',
        visitId: visit.id,
      };

      if (!best) {
        best = candidate;
        continue;
      }
      const bestTs = best.capturedAt ? Date.parse(best.capturedAt) : 0;
      const candTs = capturedAt ? Date.parse(capturedAt) : 0;
      if (candTs >= bestTs) best = candidate;
    }

    if (best) return best;

    if (attendance?.latitude && attendance?.longitude) {
      const lat = Number(attendance.latitude);
      const lng = Number(attendance.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return {
          latitude: lat,
          longitude: lng,
          source: 'attendance',
          isDriving: false,
          capturedAt: attendance.checkInAt
            ? new Date(attendance.checkInAt).toISOString()
            : null,
          icon: 'person',
          visitId: null,
        };
      }
    }

    return null;
  }

  private async resolveVisitCoords(
    visit: PhysicalVerificationVisit,
  ): Promise<{ latitude: number | null; longitude: number | null }> {
    const submission = visit.fieldAgentSubmission;
    const geo =
      visit.addressType === 'OFFICE'
        ? submission?.office?.addressGeo
        : submission?.residential?.addressGeo;

    const fromGeoLat = geo?.latitude != null ? Number(geo.latitude) : NaN;
    const fromGeoLng = geo?.longitude != null ? Number(geo.longitude) : NaN;
    if (Number.isFinite(fromGeoLat) && Number.isFinite(fromGeoLng)) {
      return { latitude: fromGeoLat, longitude: fromGeoLng };
    }

    const agentLoc = submission?.agentLocation;
    if (agentLoc?.latitude && agentLoc?.longitude) {
      const lat = Number(agentLoc.latitude);
      const lng = Number(agentLoc.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return { latitude: lat, longitude: lng };
      }
    }

    const label = visitAddressLabel(visit);
    if (!label) return { latitude: null, longitude: null };

    const geocoded = await this.geoService.geocode(label);
    if (!geocoded) return { latitude: null, longitude: null };
    return { latitude: geocoded.lat, longitude: geocoded.lng };
  }

  private sequenceStops(
    items: Array<{
      visit: PhysicalVerificationVisit;
      latitude: number | null;
      longitude: number | null;
    }>,
    start: { lat: number; lng: number } | null,
  ): Array<{
    visit: PhysicalVerificationVisit;
    latitude: number | null;
    longitude: number | null;
  }> {
    const completed = items.filter((i) => this.isCompleted(i.visit));
    const open = items.filter((i) => !this.isCompleted(i.visit));

    const sortedCompleted = [...completed].sort((a, b) => {
      const ta = a.visit.updatedAt ? new Date(a.visit.updatedAt).getTime() : 0;
      const tb = b.visit.updatedAt ? new Date(b.visit.updatedAt).getTime() : 0;
      return ta - tb;
    });

    const withCoords = open.filter((i) => i.latitude != null && i.longitude != null);
    const withoutCoords = open.filter((i) => i.latitude == null || i.longitude == null);

    withCoords.sort((a, b) => {
      const pa = PRIORITY_RANK[(a.visit.parent as any)?.priority ?? 'MEDIUM'] ?? 1;
      const pb = PRIORITY_RANK[(b.visit.parent as any)?.priority ?? 'MEDIUM'] ?? 1;
      if (pa !== pb) return pa - pb;
      return 0;
    });

    const orderedOpen: typeof withCoords = [];
    let cursor = start;
    const remaining = [...withCoords];

    while (remaining.length) {
      let bestIdx = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < remaining.length; i++) {
        const item = remaining[i];
        const dist = cursor
          ? this.haversineKm(cursor.lat, cursor.lng, item.latitude!, item.longitude!)
          : PRIORITY_RANK[(item.visit.parent as any)?.priority ?? 'MEDIUM'] ?? 1;
        const priorityBoost =
          (PRIORITY_RANK[(item.visit.parent as any)?.priority ?? 'MEDIUM'] ?? 1) * 0.01;
        const score = dist + priorityBoost;
        if (score < bestDist) {
          bestDist = score;
          bestIdx = i;
        }
      }
      const next = remaining.splice(bestIdx, 1)[0];
      orderedOpen.push(next);
      cursor = { lat: next.latitude!, lng: next.longitude! };
    }

    withoutCoords.sort((a, b) => {
      const pa = PRIORITY_RANK[(a.visit.parent as any)?.priority ?? 'MEDIUM'] ?? 1;
      const pb = PRIORITY_RANK[(b.visit.parent as any)?.priority ?? 'MEDIUM'] ?? 1;
      return pa - pb;
    });

    // Show remaining open work first (active route), then completed today.
    return [...orderedOpen, ...withoutCoords, ...sortedCompleted];
  }

  private buildStopDtos(
    sequenced: Array<{
      visit: PhysicalVerificationVisit;
      latitude: number | null;
      longitude: number | null;
    }>,
    start: { lat: number; lng: number } | null,
  ): WorkMapStopDto[] {
    const now = Date.now();
    let cursor = start;
    let cumulative = 0;
    const stops: WorkMapStopDto[] = [];

    sequenced.forEach((item, index) => {
      const visit = item.visit;
      const parent = visit.parent as any;
      let distanceFromPrevKm: number | null = null;
      let etaMinutesFromPrev: number | null = null;

      if (cursor && item.latitude != null && item.longitude != null) {
        distanceFromPrevKm =
          Math.round(this.haversineKm(cursor.lat, cursor.lng, item.latitude, item.longitude) * 10) /
          10;
        etaMinutesFromPrev = Math.max(1, Math.round((distanceFromPrevKm / AVG_SPEED_KMH) * 60));
        cumulative += etaMinutesFromPrev + SERVICE_MINUTES;
        cursor = { lat: item.latitude, lng: item.longitude };
      } else if (item.latitude != null && item.longitude != null) {
        cumulative += SERVICE_MINUTES;
        cursor = { lat: item.latitude, lng: item.longitude };
      }

      const completed = this.isCompleted(visit);
      const stopStatus = this.mapStopStatus(visit, parent?.status);

      stops.push({
        sequence: index + 1,
        visitId: visit.id,
        parentId: visit.physicalVerificationId,
        caseNumber: parent?.agreementNumber ?? null,
        applicantName:
          parent?.customerName ||
          parent?.applicant?.customerName ||
          parent?.applicant?.fullName ||
          null,
        addressType: visit.addressType,
        addressLabel: visitAddressLabel(visit),
        status: visit.status,
        stopStatus,
        completed,
        priority: parent?.priority ?? 'MEDIUM',
        latitude: item.latitude,
        longitude: item.longitude,
        distanceFromPrevKm: completed ? distanceFromPrevKm : distanceFromPrevKm,
        etaMinutesFromPrev: completed ? null : etaMinutesFromPrev,
        cumulativeEtaMinutes: completed ? null : cumulative || null,
        estimatedArrivalAt:
          completed || !cumulative
            ? null
            : new Date(now + cumulative * 60_000).toISOString(),
        assignedAt: visit.assignedAt ? new Date(visit.assignedAt).toISOString() : null,
        isDriving: !!visit.fieldAgentSubmission?.agentTracking?.isDriving,
      });
    });

    return stops;
  }

  private isCompleted(visit: PhysicalVerificationVisit): boolean {
    const parentStatus = (visit.parent as any)?.status;
    return (
      parentStatus === 'REPORT_GENERATED' ||
      visit.status === 'APPROVED' ||
      visit.status === 'REPORT_GENERATED' ||
      visit.status === 'AGENT_SUBMITTED'
    );
  }

  private mapStopStatus(
    visit: PhysicalVerificationVisit,
    parentStatus?: string | null,
  ): WorkMapStopStatus {
    if (
      parentStatus === 'REPORT_GENERATED' ||
      visit.status === 'APPROVED' ||
      visit.status === 'REPORT_GENERATED'
    ) {
      return 'COMPLETED';
    }
    if (visit.status === 'AGENT_SUBMITTED') return 'SUBMITTED';
    if (visit.status === 'AGENT_DRAFT') return 'IN_PROGRESS';
    if (visit.status === 'AGENT_ASSIGNED') return 'ASSIGNED';
    if (visit.status === 'REJECTED') return 'REJECTED';
    return 'OTHER';
  }

  private haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  private todayYmd(): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }
}
