import {
  BadRequestException,
  ForbiddenException,
  forwardRef,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { join, extname } from 'path';
import { randomUUID } from 'crypto';
import { PhysicalVerification } from '../entities/physical-verification.entity';
import { PhysicalVerificationVisit } from '../entities/physical-verification-visit.entity';
import { PhysicalLog, PhysicalLogAction } from '../entities/physical-log.entity';
import { AssignFieldAgentDto } from '../dto/assign-field-agent.dto';
import { SaveVisitFieldAgentSubmissionDto } from '../dto/save-visit-field-agent-submission.dto';
import { UpdateAgentTrackingDto } from '../dto/update-agent-tracking.dto';
import {
  AdminReviewNoteDto,
  RejectPhysicalVerificationDto,
  RescheduleVisitDto,
} from '../dto/admin-review.dto';
import { SaveStatementDto, SubmitCustomFormAnswersDto } from '../dto/physical-form-template.dto';
import type { PhysicalFormTemplate } from '../entities/physical-form-template.entity';
import {
  generateFormStatement,
  type StatementContext,
} from '../helpers/physical-form-statement.helper';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { Role } from '../../../common/enums/role.enum';
import { isPlatformStaff } from '../../../common/utils/platform-staff.util';
import { ReportingHierarchyService } from '../../../common/services/reporting-hierarchy.service';
import { User } from '../../user/entities/user.entity';
import { FieldAssistant } from '../../field-assistance/entities/field-assistant.entity';
import { ListAgentVisitsQueryDto } from '../dto/list-agent-visits-query.dto';
import {
  addressKeysNeedingGeo,
  allVisitsApproved,
  buildVisitsFromParent,
  rollupParentStatus,
  visitAddressLabel,
  visitPartiesLabel,
  type AddressCoord,
} from '../helpers/visit-workflow.helper';
import { partyAddresses } from '../helpers/party-addresses.helper';
import { GeoService } from '../../geo/geo.service';
import { PhysicalNotifyService } from './physical-notify.service';
import {
  scoreFormAnswers,
  validateRequiredAnswers,
} from '../helpers/physical-form-score.helper';
import {
  PHYSICAL_FORM_AUTO_APPROVE_THRESHOLD,
  type PhysicalFormAnswers,
} from '../interfaces/physical-form-template.interface';
import { PHYSICAL_UPLOAD_DIR, PhysicalVerificationService } from './physical-verification.service';
import { PhysicalFormTemplateService } from './physical-form-template.service';
import { FieldAgentWalletService } from '../../field-agent-wallet/services/field-agent-wallet.service';
import { routeDistanceKm } from '../../field-agent-wallet/helpers/distance.helper';
import { captureLocationMedia } from '../helpers/location-capture.helper';
import { FieldAgentTrackingGateway } from '../gateways/field-agent-tracking.gateway';

type AuthedUser = { role: Role; clientId?: string; sub?: string };
type UploadedFileLike = { buffer: Buffer; mimetype: string; originalname: string; size: number };

const ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const MAX_FILE_SIZE = 10 * 1024 * 1024;

@Injectable()
export class PhysicalVerificationVisitService {
  constructor(
    @InjectRepository(PhysicalVerification)
    private parentRepo: Repository<PhysicalVerification>,
    @InjectRepository(PhysicalVerificationVisit)
    private visitRepo: Repository<PhysicalVerificationVisit>,
    @InjectRepository(PhysicalLog)
    private logRepo: Repository<PhysicalLog>,
    @InjectRepository(User)
    private userRepo: Repository<User>,
    @InjectRepository(FieldAssistant)
    private fieldAssistantRepo: Repository<FieldAssistant>,
    private formTemplateService: PhysicalFormTemplateService,
    @Inject(forwardRef(() => PhysicalVerificationService))
    private physicalVerificationService: PhysicalVerificationService,
    private fieldAgentWalletService: FieldAgentWalletService,
    private readonly hierarchy: ReportingHierarchyService,
    private readonly trackingGateway: FieldAgentTrackingGateway,
    private readonly geoService: GeoService,
    private readonly notify: PhysicalNotifyService,
  ) {}

  async createVisitsForParent(
    parent: PhysicalVerification,
    userId?: string,
  ): Promise<PhysicalVerificationVisit[]> {
    const coords = await this.resolveAddressCoords(parent);
    const specs = buildVisitsFromParent(parent, coords);
    if (!specs.length) {
      throw new BadRequestException(
        'Add at least one residential or office address for the applicant or co-applicant',
      );
    }

    const saved = await this.visitRepo.manager.transaction(async (em) => {
      const repo = em.getRepository(PhysicalVerificationVisit);
      await repo.delete({ physicalVerificationId: parent.id });
      return repo.save(
        specs.map((spec) =>
          repo.create({
            physicalVerificationId: parent.id,
            addressType: spec.addressType,
            addressSnapshot: spec.addressSnapshot,
            status: 'IN_PROGRESS',
          }),
        ),
      );
    });

    for (const visit of saved) {
      const parties = visitPartiesLabel(visit);
      const snap = visit.addressSnapshot;
      const merged = (snap?.addressKeys?.length ?? 0) > 1;
      const mergeNote = !merged
        ? ''
        : snap?.groupedBy === 'PROXIMITY'
          ? ` (applicant and co-applicant addresses ${snap.groupedDistanceMeters ?? '≤500'} m apart grouped into one visit)`
          : ' (same address merged into one visit)';
      await this.addLog(
        parent.id,
        visit.id,
        'SUBMITTED',
        `${visit.addressType === 'RESIDENTIAL' ? 'Residential' : 'Office'} visit created${
          parties ? ` for ${parties}` : ''
        }${mergeNote}`,
        userId,
        {
          addressType: visit.addressType,
          addressKeys: snap?.addressKeys ?? [],
          groupedBy: snap?.groupedBy ?? null,
          groupedDistanceMeters: snap?.groupedDistanceMeters ?? null,
        },
      );
    }

    return saved;
  }

  /**
   * Coordinates for the visits: every pinned address location is kept (used for routing and
   * auto-assign). Addresses that could be proximity-grouped (types both parties have) and have
   * no pin get a full-address geocode within a time budget; unlocated ones are not grouped.
   */
  private async resolveAddressCoords(parent: PhysicalVerification): Promise<Map<string, AddressCoord>> {
    const coords = new Map<string, AddressCoord>();
    const all = [
      ...partyAddresses(parent.applicant, 'APPLICANT'),
      ...(parent.hasCoApplicant ? partyAddresses(parent.coApplicant, 'CO_APPLICANT') : []),
    ];
    for (const a of all) {
      if (a.latitude != null && a.longitude != null && Number.isFinite(Number(a.latitude)) && Number.isFinite(Number(a.longitude))) {
        coords.set(a.key, { lat: Number(a.latitude), lng: Number(a.longitude), source: 'PINNED' });
      }
    }
    const candidates = addressKeysNeedingGeo(parent).filter((a) => !coords.has(a.key));
    const deadline = Date.now() + 15000;
    for (const a of candidates) {
      const remaining = deadline - Date.now();
      if (remaining < 1000) continue;
      const line = a.address?.trim() || [a.flatPlotNo, a.buildingName].map((p) => p?.trim()).filter(Boolean).join(', ');
      const query = [line, a.landmark, a.city, a.state, a.pincode].map((p) => p?.trim()).filter(Boolean).join(', ');
      if (!line || !query) continue;
      try {
        const hit = await this.geoService.geocodePrecise(query, Math.min(6000, remaining));
        if (hit) coords.set(a.key, { lat: hit.lat, lng: hit.lng, source: 'GEOCODED' });
      } catch {
        // Unlocated addresses keep their own visit.
      }
    }
    return coords;
  }

  async deleteVisitsForParent(parentId: string): Promise<void> {
    await this.visitRepo.delete({ physicalVerificationId: parentId });
  }

  async listVisitsForParent(
    parentId: string,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit[]>> {
    await this.findParentOwned(parentId, user);
    const visits = await this.visitRepo.find({
      where: { physicalVerificationId: parentId },
      order: { addressType: 'ASC', createdAt: 'ASC' },
    });
    return {
      code: HttpStatus.OK,
      message: 'Physical verification visits fetched successfully',
      data: visits,
    };
  }

  async listAssignedVisits(
    user: AuthedUser,
    page = 1,
    limit = 10,
    search?: string,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit[]>> {
    if (user.role !== Role.FIELD_AGENT || !user.sub) {
      throw new ForbiddenException('Only field agents can list assigned visits');
    }

    const skip = (page - 1) * limit;
    const qb = this.visitRepo
      .createQueryBuilder('v')
      .leftJoinAndSelect('v.parent', 'parent')
      .leftJoinAndSelect('parent.client', 'client')
      .where('v.assigned_field_agent_user_id = :agentUserId', { agentUserId: user.sub })
      .andWhere('v.status != :approvedStatus', { approvedStatus: 'APPROVED' })
      .orderBy('v.updatedAt', 'DESC')
      .skip(skip)
      .take(limit);

    if (search?.trim()) {
      const term = `%${search.trim()}%`;
      qb.andWhere(
        `(parent.customer_name LIKE :term OR parent.agreement_number LIKE :term OR parent.mobile LIKE :term)`,
        { term },
      );
    }

    const [list, total] = await qb.getManyAndCount();
    return {
      code: HttpStatus.OK,
      message: 'Assigned visits fetched successfully',
      data: list,
      pagination: { total, page, pagePerRecord: limit },
    };
  }

  async listAgentVisitsForAdmin(
    query: ListAgentVisitsQueryDto,
    user: AuthedUser,
  ): Promise<
    APIResponseInterface<PhysicalVerificationVisit[]> & {
      counts?: {
        assigned: number;
        inProgress: number;
        pending: number;
        completed: number;
        all: number;
      };
    }
  > {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can view agent visits');
    }
    await this.hierarchy.assertCanAccessUser(user, query.fieldAgentUserId);

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));
    const skip = (page - 1) * limit;
    const tab = query.tab ?? 'all';

    const countsQb = this.visitRepo
      .createQueryBuilder('v')
      .leftJoin('v.parent', 'parent')
      .select('v.status', 'visitStatus')
      .addSelect('parent.status', 'parentStatus')
      .addSelect('COUNT(*)', 'count')
      .where('v.assigned_field_agent_user_id = :agentUserId', {
        agentUserId: query.fieldAgentUserId,
      })
      .groupBy('v.status')
      .addGroupBy('parent.status');

    const countRows = await countsQb.getRawMany<{
      visitStatus: string;
      parentStatus: string | null;
      count: string;
    }>();

    const counts = { assigned: 0, inProgress: 0, pending: 0, completed: 0, all: 0 };
    for (const row of countRows) {
      const n = Number(row.count) || 0;
      counts.all += n;
      const bucket = this.agentVisitTab(row.visitStatus, row.parentStatus);
      counts[bucket] += n;
    }

    const qb = this.visitRepo
      .createQueryBuilder('v')
      .leftJoinAndSelect('v.parent', 'parent')
      .leftJoinAndSelect('parent.client', 'client')
      .where('v.assigned_field_agent_user_id = :agentUserId', {
        agentUserId: query.fieldAgentUserId,
      })
      .orderBy('v.updatedAt', 'DESC')
      .skip(skip)
      .take(limit);

    this.applyAgentVisitTabFilter(qb, tab);

    const [list, total] = await qb.getManyAndCount();

    return {
      code: HttpStatus.OK,
      message: 'Agent visits fetched successfully',
      data: list,
      pagination: { total, page, pagePerRecord: limit },
      counts,
    };
  }

  private agentVisitTab(
    visitStatus: string,
    parentStatus?: string | null,
  ): 'assigned' | 'inProgress' | 'pending' | 'completed' {
    if (parentStatus === 'REPORT_GENERATED' || visitStatus === 'APPROVED' || visitStatus === 'REPORT_GENERATED') {
      return 'completed';
    }
    if (visitStatus === 'AGENT_ASSIGNED') return 'assigned';
    if (visitStatus === 'AGENT_DRAFT') return 'inProgress';
    return 'pending';
  }

  private applyAgentVisitTabFilter(
    qb: SelectQueryBuilder<PhysicalVerificationVisit>,
    tab: string,
  ): void {
    if (tab === 'all') return;
    if (tab === 'completed') {
      qb.andWhere(
        `(parent.status = 'REPORT_GENERATED' OR v.status IN ('APPROVED', 'REPORT_GENERATED'))`,
      );
      return;
    }
    qb.andWhere(`(parent.status IS NULL OR parent.status != 'REPORT_GENERATED')`);
    if (tab === 'assigned') {
      qb.andWhere(`v.status = 'AGENT_ASSIGNED'`);
      return;
    }
    if (tab === 'inprogress') {
      qb.andWhere(`v.status = 'AGENT_DRAFT'`);
      return;
    }
    qb.andWhere(`v.status IN ('AGENT_SUBMITTED', 'REJECTED')`);
  }

  async getVisitById(
    visitId: string,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    const visit = await this.findVisitOwned(visitId, user);
    const parent = await this.parentRepo.findOne({
      where: { id: visit.physicalVerificationId },
      relations: ['client'],
    });
    return {
      code: HttpStatus.OK,
      message: 'Visit fetched successfully',
      data: { ...visit, parent: parent ?? undefined } as PhysicalVerificationVisit,
    };
  }

  async assignVisitAgent(
    visitId: string,
    dto: AssignFieldAgentDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can assign field agents');
    }
    await this.findVisitOwned(visitId, user);
    await this.hierarchy.assertCanAccessUser(user, dto.fieldAgentUserId);
    return this.assignVisitAgentInternal(visitId, dto, user, false);
  }

  /** System / client-submit auto-assign (nearby + load balance) — bypasses SA-only gate. */
  async assignVisitAgentSystem(
    visitId: string,
    dto: AssignFieldAgentDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    return this.assignVisitAgentInternal(visitId, dto, user, true);
  }

  private async assignVisitAgentInternal(
    visitId: string,
    dto: AssignFieldAgentDto,
    user: AuthedUser,
    systemAssign: boolean,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    const visit = await this.visitRepo.findOne({ where: { id: visitId } });
    if (!visit) throw new NotFoundException('Visit not found');

    const parent = await this.parentRepo.findOne({
      where: { id: visit.physicalVerificationId },
    });
    if (!parent) throw new NotFoundException('Parent case not found');
    if (parent.status === 'REPORT_GENERATED') {
      throw new BadRequestException('Parent case is already completed');
    }

    const agentUser = await this.userRepo.findOne({ where: { id: dto.fieldAgentUserId } });
    if (!agentUser || agentUser.role !== Role.FIELD_AGENT) {
      throw new BadRequestException('Selected user is not an active field agent');
    }

    // Same agent already working the visit: keep their draft instead of resetting it.
    if (
      visit.assignedFieldAgentUserId === agentUser.id &&
      ['AGENT_ASSIGNED', 'AGENT_DRAFT'].includes(visit.status)
    ) {
      return { code: HttpStatus.OK, message: 'Visit is already assigned to this field agent', data: visit };
    }

    const isReassign = ['AGENT_ASSIGNED', 'AGENT_DRAFT', 'AGENT_SUBMITTED', 'APPROVED', 'REJECTED'].includes(
      visit.status,
    );
    const previousAgentName = visit.assignedFieldAgentName;
    const previousAgentId = visit.assignedFieldAgentUserId;
    const previousStatus = visit.status;

    const changes = {
      assignedFieldAgentUserId: agentUser.id,
      assignedFieldAgentName: agentUser.fullName?.trim() || agentUser.email,
      assignedAt: new Date(),
      status: 'AGENT_ASSIGNED' as const,
      fieldAgentSubmission: null,
      rejectionReason: null,
      adminReviewNote: null,
    };
    // Conditional write: a concurrent assignment of the same visit makes this one fail cleanly.
    const result = await this.visitRepo
      .createQueryBuilder()
      .update(PhysicalVerificationVisit)
      .set(changes as any)
      .where('id = :id', { id: visit.id })
      .andWhere('status = :previousStatus', { previousStatus })
      .andWhere(
        previousAgentId
          ? 'assigned_field_agent_user_id = :previousAgentId'
          : 'assigned_field_agent_user_id IS NULL',
        { previousAgentId },
      )
      .execute();
    if (!result.affected) {
      throw new BadRequestException(
        'This visit was just updated by someone else. Refresh and try again.',
      );
    }
    const saved = (await this.visitRepo.findOne({ where: { id: visit.id } })) ?? Object.assign(visit, changes);
    const syncedParent = await this.syncParentFromVisits(visit.physicalVerificationId);
    await this.notify.visitAssigned(syncedParent, saved);
    await this.notify.caseChanged(syncedParent);
    if (saved.assignedFieldAgentUserId) {
      this.trackingGateway.emitWorkMapRefresh(saved.assignedFieldAgentUserId, 'assigned');
      this.emitStopUpdated(saved, 'assigned');
    }

    const performerName = await this.resolvePerformerName(user.sub);
    const label = visit.addressType === 'RESIDENTIAL' ? 'Residential' : 'Office';
    const actorLabel = systemAssign
      ? `${performerName ?? 'System'} auto-assigned`
      : `${performerName ?? 'Super admin'} assigned`;
    await this.addLog(
      visit.physicalVerificationId,
      saved.id,
      isReassign ? 'AGENT_REASSIGNED' : 'AGENT_ASSIGNED',
      isReassign
        ? `${performerName ?? 'Super admin'} reassigned ${label} visit from ${previousAgentName ?? 'previous agent'} to ${saved.assignedFieldAgentName}`
        : `${actorLabel} ${label} visit to ${saved.assignedFieldAgentName}`,
      user.sub,
      {
        addressType: saved.addressType,
        note: dto.note?.trim() || null,
        systemAssign,
      },
    );

    return {
      code: HttpStatus.OK,
      message: isReassign
        ? 'Visit agent reassigned successfully'
        : systemAssign
          ? 'Visit auto-assigned successfully'
          : 'Visit agent assigned successfully',
      data: saved,
    };
  }

  async saveVisitSubmission(
    visitId: string,
    dto: SaveVisitFieldAgentSubmissionDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    if (user.role !== Role.FIELD_AGENT && !isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only field agents or platform staff can save verification details');
    }

    const visit = await this.findVisitOwned(visitId, user);
    await this.ensureParentNotCompleted(visit.physicalVerificationId);

    if (user.role === Role.FIELD_AGENT) {
      this.assertVisitEditable(visit);
    } else {
      this.assertVisitEditableByAdmin(visit);
    }

    const existing = visit.fieldAgentSubmission ?? {
      agentLocation: null,
      agentTracking: null,
      residential: null,
      office: null,
    };

    const preserveStatus = visit.status;
    visit.fieldAgentSubmission = {
      ...existing,
      agentLocation: dto.agentLocation ?? existing.agentLocation,
      agentTracking: dto.agentTracking !== undefined ? dto.agentTracking : existing.agentTracking,
      residential:
        visit.addressType === 'RESIDENTIAL'
          ? (dto.residential !== undefined ? dto.residential : existing.residential)
          : null,
      office:
        visit.addressType === 'OFFICE'
          ? (dto.office !== undefined ? dto.office : existing.office)
          : null,
      savedAt: new Date().toISOString(),
    };
    if (dto.customFormAnswers !== undefined) {
      visit.customFormAnswers = dto.customFormAnswers;
    }
    visit.status =
      isPlatformStaff(user.role) && preserveStatus === 'AGENT_SUBMITTED'
        ? 'AGENT_SUBMITTED'
        : 'AGENT_DRAFT';
    const saved = await this.visitRepo.save(visit);
    await this.syncParentFromVisits(visit.physicalVerificationId);

    if (isPlatformStaff(user.role)) {
      const performerName = await this.resolvePerformerName(user.sub);
      const label = visit.addressType === 'RESIDENTIAL' ? 'Residential' : 'Office';
      await this.addLog(
        visit.physicalVerificationId,
        saved.id,
        'AGENT_DRAFT_SAVED',
        `${performerName ?? 'Platform staff'} updated ${label} visit verification details`,
        user.sub,
      );
    }

    return {
      code: HttpStatus.OK,
      message: 'Verification draft saved successfully',
      data: saved,
    };
  }

  async submitVisitSubmission(
    visitId: string,
    user: AuthedUser,
    dto?: SubmitCustomFormAnswersDto,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    if (user.role !== Role.FIELD_AGENT) {
      throw new ForbiddenException('Only field agents can submit verification details');
    }

    const visit = await this.findVisitOwned(visitId, user);
    await this.ensureParentNotCompleted(visit.physicalVerificationId);
    this.assertVisitEditable(visit);

    const parent = await this.parentRepo.findOne({
      where: { id: visit.physicalVerificationId },
    });
    if (!parent) throw new NotFoundException('Parent case not found');

    // Ensure submission shell exists (trip tracking may already be present).
    if (!visit.fieldAgentSubmission) {
      visit.fieldAgentSubmission = {
        agentLocation: null,
        agentTracking: null,
        residential: null,
        office: null,
      };
    }

    const answers = (dto?.answers ?? visit.customFormAnswers ?? {}) as PhysicalFormAnswers;
    const template = await this.formTemplateService.findActiveForCase(
      parent.physicalVerificationType,
      parent.verificationSubCategory || parent.fiType,
    );

    let matchPercent: number | null = null;
    let autoApproved = false;

    if (!template) {
      throw new BadRequestException(
        'No active customer form is configured for this verification type and sub category. Contact Super Admin.',
      );
    }

    const requiredErrors = validateRequiredAnswers(template.sections, answers);
    if (requiredErrors.length) {
      throw new BadRequestException(requiredErrors.join('; '));
    }
    const scored = scoreFormAnswers(template.sections, answers);
    matchPercent = scored.percent;
    const threshold = Number(template.autoApproveThreshold ?? PHYSICAL_FORM_AUTO_APPROVE_THRESHOLD);
    autoApproved = scored.total > 0 && scored.percent >= threshold;

    visit.formTemplateId = template.id;
    visit.customFormAnswers = answers;
    visit.formMatchPercent = matchPercent;
    visit.formAutoApproved = autoApproved;
    visit.formStatement = null;

    await this.addLog(
      parent.id,
      visit.id,
      'AGENT_SUBMITTED',
      autoApproved
        ? `Custom form scored ${scored.percent}% (≥ ${threshold}%) — auto-approved`
        : `Custom form scored ${scored.percent}% (< ${threshold}%) — sent for review`,
      user.sub,
      {
        matched: scored.matched,
        total: scored.total,
        percent: scored.percent,
        threshold,
        autoApproved,
        details: scored.details,
      },
    );

    visit.fieldAgentSubmission = {
      ...visit.fieldAgentSubmission,
      submittedAt: new Date().toISOString(),
    };

    // If trip-end capture was missed, capture location images on submit.
    if (!visit.fieldAgentSubmission.locationCapture?.images?.length) {
      const loc =
        visit.fieldAgentSubmission.agentLocation ??
        visit.fieldAgentSubmission.agentTracking?.routeHistory?.slice(-1)?.[0];
      if (loc?.latitude && loc?.longitude) {
        try {
          const capture = await captureLocationMedia(loc.latitude, loc.longitude, visit.id);
          if (capture) {
            visit.fieldAgentSubmission = {
              ...visit.fieldAgentSubmission,
              locationCapture: capture,
            };
          }
        } catch {
          // ignore capture failures on submit
        }
      }
    }

    visit.status = autoApproved ? 'APPROVED' : 'AGENT_SUBMITTED';
    if (autoApproved) {
      visit.adminReviewNote = `Auto-approved by form match ${matchPercent}%`;
      visit.rejectionReason = null;
    }

    const saved = await this.visitRepo.save(visit);
    await this.syncParentFromVisits(visit.physicalVerificationId);
    this.emitStopUpdated(saved, 'submitted');
    if (saved.assignedFieldAgentUserId) {
      this.trackingGateway.emitWorkMapRefresh(saved.assignedFieldAgentUserId, 'submitted');
    }

    if (autoApproved) {
      try {
        await this.fieldAgentWalletService.creditForVisitApproval(parent, saved);
      } catch {
        // Wallet credit failure should not block submission.
      }
      try {
        const visits = await this.getVisitsForParentId(visit.physicalVerificationId);
        if (allVisitsApproved(visits)) {
          await this.physicalVerificationService.systemComplete(
            visit.physicalVerificationId,
            user.sub,
            `Auto-generated report after form match ${matchPercent}% on all visits`,
          );
        }
      } catch {
        // Leave as APPROVED for manual complete if auto-complete fails.
      }
    }

    return {
      code: HttpStatus.OK,
      message: autoApproved
        ? `Submitted and auto-approved (${matchPercent}% match)`
        : 'Verification details submitted for review',
      data: saved,
    };
  }

  async updateVisitTracking(
    visitId: string,
    dto: UpdateAgentTrackingDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    const visit = await this.findVisitOwned(visitId, user);
    await this.ensureParentNotCompleted(visit.physicalVerificationId);
    if (user.role === Role.FIELD_AGENT) {
      this.assertVisitEditable(visit);
    } else if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Not allowed to update agent tracking');
    }

    const capturedAt = dto.capturedAt ?? new Date().toISOString();
    const point = { latitude: String(dto.latitude), longitude: String(dto.longitude), capturedAt };
    const existing = visit.fieldAgentSubmission ?? {
      agentLocation: null,
      agentTracking: null,
      residential: null,
      office: null,
    };

    const prevHistory = existing.agentTracking?.routeHistory ?? [];
    const incomingHistory = Array.isArray(dto.routeHistory)
      ? dto.routeHistory.map((p) => ({
          latitude: String(p.latitude),
          longitude: String(p.longitude),
          capturedAt: p.capturedAt,
        }))
      : null;
    const mergedHistory = (incomingHistory?.length ? incomingHistory : [...prevHistory, point]).slice(
      -200,
    );
    const isDriving = dto.isDriving ?? existing.agentTracking?.isDriving ?? false;
    const distanceKm =
      dto.distanceKm != null && Number.isFinite(Number(dto.distanceKm))
        ? Math.round(Number(dto.distanceKm) * 100) / 100
        : !isDriving
          ? routeDistanceKm(mergedHistory)
          : existing.agentTracking?.distanceKm;

    visit.fieldAgentSubmission = {
      ...existing,
      agentLocation: point,
      agentTracking: {
        isDriving,
        destination:
          dto.destination ??
          existing.agentTracking?.destination ??
          (visit.addressType === 'RESIDENTIAL' ? 'residential' : 'office'),
        startedAt: existing.agentTracking?.startedAt,
        stoppedAt: !isDriving ? new Date().toISOString() : existing.agentTracking?.stoppedAt,
        routeHistory: mergedHistory,
        distanceKm: distanceKm != null ? Number(distanceKm) : undefined,
      },
    };

    if (user.role === Role.FIELD_AGENT && visit.status === 'AGENT_ASSIGNED') {
      visit.status = 'AGENT_DRAFT';
    }

    const saved = await this.visitRepo.save(visit);
    await this.syncParentFromVisits(visit.physicalVerificationId);
    this.emitTrackingLocation(saved, point, isDriving);
    return { code: HttpStatus.OK, message: 'Agent location updated', data: saved };
  }

  async startVisitTrip(
    visitId: string,
    dto: UpdateAgentTrackingDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    if (user.role !== Role.FIELD_AGENT) {
      throw new ForbiddenException('Only field agents can start a trip');
    }

    const visit = await this.findVisitOwned(visitId, user);
    await this.ensureParentNotCompleted(visit.physicalVerificationId);
    if (visit.status !== 'AGENT_ASSIGNED') {
      throw new BadRequestException('Trip can only be started for newly assigned visits');
    }

    const capturedAt = dto.capturedAt ?? new Date().toISOString();
    const point = { latitude: String(dto.latitude), longitude: String(dto.longitude), capturedAt };
    const destination = visit.addressType === 'RESIDENTIAL' ? 'residential' : 'office';

    visit.fieldAgentSubmission = {
      agentLocation: point,
      agentTracking: {
        isDriving: true,
        destination,
        startedAt: capturedAt,
        routeHistory: [point],
      },
      residential: null,
      office: null,
    };
    visit.status = 'AGENT_DRAFT';

    const saved = await this.visitRepo.save(visit);
    await this.syncParentFromVisits(visit.physicalVerificationId);
    this.emitTrackingLocation(saved, point, true);
    this.trackingGateway.emitWorkMapRefresh(
      saved.assignedFieldAgentUserId ?? user.sub ?? '',
      'trip_started',
    );

    const performerName = await this.resolvePerformerName(user.sub);
    const label = visit.addressType === 'RESIDENTIAL' ? 'Residential' : 'Office';
    await this.addLog(
      visit.physicalVerificationId,
      saved.id,
      'TRIP_STARTED',
      `${performerName ?? 'Field agent'} started trip to ${label} address`,
      user.sub,
      { addressType: visit.addressType, latitude: point.latitude, longitude: point.longitude },
    );

    return {
      code: HttpStatus.OK,
      message: 'Trip started successfully',
      data: saved,
    };
  }

  async endVisitTrip(
    visitId: string,
    dto: UpdateAgentTrackingDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    if (user.role !== Role.FIELD_AGENT) {
      throw new ForbiddenException('Only field agents can end a trip');
    }

    const visit = await this.findVisitOwned(visitId, user);
    await this.ensureParentNotCompleted(visit.physicalVerificationId);
    const tracking = visit.fieldAgentSubmission?.agentTracking;

    // Idempotent: trip already ended (double-click / retry) — return success.
    if (tracking && tracking.isDriving === false && tracking.stoppedAt) {
      return {
        code: HttpStatus.OK,
        message: 'Trip already ended',
        data: visit,
      };
    }

    if (!tracking?.isDriving) {
      throw new BadRequestException('No active trip to end. Start the trip first.');
    }

    const capturedAt = dto.capturedAt ?? new Date().toISOString();
    const point = { latitude: String(dto.latitude), longitude: String(dto.longitude), capturedAt };
    const existing = visit.fieldAgentSubmission!;
    const serverHistory = existing.agentTracking?.routeHistory ?? [];
    const clientHistory = Array.isArray(dto.routeHistory)
      ? dto.routeHistory.map((p) => ({
          latitude: String(p.latitude),
          longitude: String(p.longitude),
          capturedAt: p.capturedAt,
        }))
      : [];
    // Prefer richer client trail when mid-trip pings were sparse/missed.
    const baseHistory =
      clientHistory.length > serverHistory.length ? clientHistory : serverHistory;
    const routeHistory = [...baseHistory, point].slice(-200);
    const distanceKm =
      dto.distanceKm != null && Number.isFinite(Number(dto.distanceKm)) && Number(dto.distanceKm) > 0
        ? Math.round(Number(dto.distanceKm) * 100) / 100
        : routeDistanceKm(routeHistory);

    visit.fieldAgentSubmission = {
      ...existing,
      agentLocation: point,
      agentTracking: {
        ...existing.agentTracking!,
        isDriving: false,
        stoppedAt: capturedAt,
        routeHistory,
        distanceKm,
      },
    };

    // Auto-capture map URL + surrounding location images (5–10).
    try {
      const capture = await captureLocationMedia(point.latitude, point.longitude, visit.id);
      if (capture) {
        visit.fieldAgentSubmission = {
          ...visit.fieldAgentSubmission,
          locationCapture: capture,
        };
      }
    } catch {
      // Location image capture should not block ending the trip.
    }

    const saved = await this.visitRepo.save(visit);
    await this.syncParentFromVisits(visit.physicalVerificationId);
    this.emitTrackingLocation(saved, point, false);
    this.emitStopUpdated(saved, 'trip_ended', point);

    const performerName = await this.resolvePerformerName(user.sub);
    const captureCount = saved.fieldAgentSubmission?.locationCapture?.images?.length ?? 0;
    await this.addLog(
      visit.physicalVerificationId,
      saved.id,
      'TRIP_ENDED',
      `${performerName ?? 'Field agent'} ended trip (${distanceKm} km)${
        captureCount ? ` · ${captureCount} location images captured` : ''
      } and opened verification form`,
      user.sub,
      {
        distanceKm,
        routePoints: routeHistory.length,
        locationImages: captureCount,
        mapUrl: saved.fieldAgentSubmission?.locationCapture?.mapUrl,
      },
    );

    return {
      code: HttpStatus.OK,
      message: 'Trip ended successfully',
      data: saved,
    };
  }

  async declineVisitAssignment(
    visitId: string,
    user: AuthedUser,
  ): Promise<
    APIResponseInterface<PhysicalVerificationVisit> & {
      declinedAgentUserId?: string | null;
    }
  > {
    if (user.role !== Role.FIELD_AGENT) {
      throw new ForbiddenException('Only field agents can decline assigned visits');
    }

    const visit = await this.findVisitOwned(visitId, user);
    await this.ensureParentNotCompleted(visit.physicalVerificationId);
    if (!['AGENT_ASSIGNED', 'AGENT_DRAFT'].includes(visit.status)) {
      throw new BadRequestException('This visit cannot be removed from your list');
    }

    const agentName = visit.assignedFieldAgentName;
    const declinedAgentUserId = visit.assignedFieldAgentUserId;
    visit.assignedFieldAgentUserId = null;
    visit.assignedFieldAgentName = null;
    visit.assignedAt = null;
    visit.fieldAgentSubmission = null;
    visit.rejectionReason = null;
    visit.adminReviewNote = null;
    visit.rescheduledTo = null;
    visit.status = 'IN_PROGRESS';

    const saved = await this.visitRepo.save(visit);
    await this.syncParentFromVisits(visit.physicalVerificationId);

    const performerName = await this.resolvePerformerName(user.sub);
    const label = visit.addressType === 'RESIDENTIAL' ? 'Residential' : 'Office';
    await this.addLog(
      visit.physicalVerificationId,
      saved.id,
      'AGENT_DECLINED',
      `${performerName ?? agentName ?? 'Field agent'} removed ${label} visit from their assigned list`,
      user.sub,
      { addressType: visit.addressType, declinedAgentUserId },
    );

    return {
      code: HttpStatus.OK,
      message: 'Visit removed from your list successfully',
      data: saved,
      declinedAgentUserId,
    };
  }

  /** Field agent moves an open visit to a later date; every change is kept on the visit and logged. */
  async rescheduleVisit(
    visitId: string,
    dto: RescheduleVisitDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    if (user.role !== Role.FIELD_AGENT) {
      throw new ForbiddenException('Only the assigned field agent can reschedule a visit');
    }
    const visit = await this.findVisitOwned(visitId, user);
    await this.ensureParentNotCompleted(visit.physicalVerificationId);
    if (!['AGENT_ASSIGNED', 'AGENT_DRAFT'].includes(visit.status)) {
      throw new BadRequestException('Only visits that are not submitted yet can be rescheduled');
    }
    if (visit.fieldAgentSubmission?.agentTracking?.isDriving) {
      throw new BadRequestException('End the trip before rescheduling this visit');
    }

    const reason = dto.reason?.trim();
    if (!reason) throw new BadRequestException('Add the reason for rescheduling');
    const date = dto.date;
    const [y, m, d] = date.split('-').map(Number);
    const parsed = new Date(y, m - 1, d);
    if (parsed.getFullYear() !== y || parsed.getMonth() !== m - 1 || parsed.getDate() !== d) {
      throw new BadRequestException('Select a valid date');
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const maxDate = new Date(today);
    maxDate.setDate(maxDate.getDate() + 60);
    if (parsed <= today) throw new BadRequestException('Select a date after today');
    if (parsed > maxDate) throw new BadRequestException('A visit can be rescheduled up to 60 days ahead');
    const previous = visit.rescheduledTo ? String(visit.rescheduledTo).slice(0, 10) : null;
    if (previous === date) throw new BadRequestException('The visit is already scheduled for this date');

    const performerName = (await this.resolvePerformerName(user.sub)) ?? visit.assignedFieldAgentName ?? null;
    visit.rescheduledTo = date;
    visit.rescheduleHistory = [
      ...(visit.rescheduleHistory ?? []),
      { from: previous, to: date, reason, byUserId: user.sub ?? null, byName: performerName, at: new Date().toISOString() },
    ];
    const saved = await this.visitRepo.save(visit);

    const label = visit.addressType === 'RESIDENTIAL' ? 'Residential' : 'Office';
    const when = parsed.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    await this.addLog(
      visit.physicalVerificationId,
      saved.id,
      'VISIT_RESCHEDULED',
      `${performerName ?? 'Field agent'} rescheduled the ${label} visit to ${when}: ${reason}`,
      user.sub,
      { addressType: visit.addressType, from: previous, to: date, reason },
    );
    return { code: HttpStatus.OK, message: `Visit rescheduled to ${when}`, data: saved };
  }

  async approveVisit(
    visitId: string,
    dto: AdminReviewNoteDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can approve visits');
    }
    const visit = await this.findVisitOwned(visitId, user);
    const parent = await this.parentRepo.findOne({
      where: { id: visit.physicalVerificationId },
    });
    if (!parent) throw new NotFoundException('Parent case not found');
    if (parent.status === 'REPORT_GENERATED') {
      throw new BadRequestException('Parent case is already completed');
    }
    if (visit.status !== 'AGENT_SUBMITTED') {
      throw new BadRequestException('Only submitted visits can be approved');
    }
    visit.status = 'APPROVED';
    visit.adminReviewNote = dto.note?.trim() || null;
    visit.rejectionReason = null;
    const saved = await this.visitRepo.save(visit);
    const syncedParent = await this.syncParentFromVisits(visit.physicalVerificationId);
    try {
      await this.fieldAgentWalletService.creditForVisitApproval(parent, saved);
    } catch {
      // Wallet credit failure should not block approval.
    }
    const performerName = await this.resolvePerformerName(user.sub);
    await this.addLog(
      parent.id,
      saved.id,
      'APPROVED',
      `${performerName ?? 'Sampler'} approved ${visitPartiesLabel(saved) || saved.addressType} visit${saved.adminReviewNote ? `: ${saved.adminReviewNote}` : ''}`,
      user.sub,
      { visitId: saved.id, note: saved.adminReviewNote },
    );
    await this.notify.visitReviewed(syncedParent, saved, 'APPROVED', saved.adminReviewNote);
    await this.notify.caseChanged(syncedParent);
    return { code: HttpStatus.OK, message: 'Visit approved successfully', data: saved };
  }

  async rejectVisit(
    visitId: string,
    dto: RejectPhysicalVerificationDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can reject visits');
    }
    const visit = await this.findVisitOwned(visitId, user);
    const parent = await this.parentRepo.findOne({
      where: { id: visit.physicalVerificationId },
    });
    if (!parent) throw new NotFoundException('Parent case not found');
    if (parent.status === 'REPORT_GENERATED') {
      throw new BadRequestException('Parent case is already completed');
    }
    if (!['AGENT_SUBMITTED', 'APPROVED'].includes(visit.status)) {
      throw new BadRequestException('Only submitted or approved visits can be rejected');
    }
    visit.status = 'REJECTED';
    visit.rejectionReason = dto.reason.trim();
    visit.adminReviewNote = dto.note?.trim() || null;
    const saved = await this.visitRepo.save(visit);
    const syncedParent = await this.syncParentFromVisits(visit.physicalVerificationId);
    const performerName = await this.resolvePerformerName(user.sub);
    await this.addLog(
      parent.id,
      saved.id,
      'REJECTED',
      `${performerName ?? 'Sampler'} rejected ${visitPartiesLabel(saved) || saved.addressType} visit: ${saved.rejectionReason}`,
      user.sub,
      { visitId: saved.id, reason: saved.rejectionReason, note: saved.adminReviewNote },
    );
    await this.notify.visitReviewed(syncedParent, saved, 'REJECTED', saved.rejectionReason);
    await this.notify.caseChanged(syncedParent);
    return { code: HttpStatus.OK, message: 'Visit rejected successfully', data: saved };
  }

  async uploadVisitFile(
    visitId: string,
    key: string,
    file: UploadedFileLike | undefined,
    user: AuthedUser,
  ): Promise<APIResponseInterface<{ key: string; url: string }>> {
    if (user.role !== Role.FIELD_AGENT && !isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only field agents or platform staff can upload verification files');
    }
    if (!file?.buffer?.length) throw new BadRequestException('File is required');
    if (file.size > MAX_FILE_SIZE) throw new BadRequestException('File exceeds maximum size of 10MB');
    if (!file.mimetype || !ALLOWED_MIMES.includes(file.mimetype)) {
      throw new BadRequestException('Invalid file type');
    }

    const visit = await this.findVisitOwned(visitId, user);
    await this.ensureParentNotCompleted(visit.physicalVerificationId);
    if (user.role === Role.FIELD_AGENT) {
      this.assertVisitEditable(visit);
    } else {
      this.assertVisitEditableByAdmin(visit);
    }

    if (!existsSync(PHYSICAL_UPLOAD_DIR)) mkdirSync(PHYSICAL_UPLOAD_DIR, { recursive: true });
    const ext = extname(file.originalname || '') || '.bin';
    const storedFileName = `${visitId}-${key.replace(/[^a-zA-Z0-9._-]/g, '_')}-${randomUUID()}${ext}`;
    writeFileSync(join(PHYSICAL_UPLOAD_DIR, storedFileName), file.buffer);

    return {
      code: HttpStatus.OK,
      message: 'File uploaded successfully',
      data: { key, url: `/api/physical-verifications/files/view/${storedFileName}` },
    };
  }

  async syncParentFromVisits(parentId: string): Promise<PhysicalVerification> {
    const parent = await this.parentRepo.findOne({ where: { id: parentId } });
    if (!parent) throw new NotFoundException('Physical verification not found');
    const visits = await this.visitRepo.find({ where: { physicalVerificationId: parentId } });
    if (visits.length) {
      parent.status = rollupParentStatus(visits);
      return this.parentRepo.save(parent);
    }
    return parent;
  }

  // ------------------------------------------------------------ verification statements

  private visitStatementContext(
    parent: PhysicalVerification,
    visit: PhysicalVerificationVisit,
    reviewerName: string | null,
  ): StatementContext {
    const submittedAt = visit.fieldAgentSubmission?.submittedAt;
    return {
      subject: 'VISIT',
      requestNumber: parent.agreementNumber || parent.applicant?.agreementNumber || null,
      applicantName: parent.applicant?.customerName || parent.customerName || null,
      coApplicantName: parent.hasCoApplicant ? parent.coApplicant?.customerName || null : null,
      addressType: visit.addressType === 'OFFICE' ? 'Office' : 'Residential',
      address: visitAddressLabel(visit),
      agentName: visit.assignedFieldAgentName,
      reviewerName,
      date: submittedAt ? new Date(submittedAt) : new Date(),
    };
  }

  private async visitTemplate(
    parent: PhysicalVerification,
    visit: PhysicalVerificationVisit,
  ): Promise<PhysicalFormTemplate | null> {
    return (
      (await this.formTemplateService.findById(visit.formTemplateId)) ??
      (await this.formTemplateService.findActiveForCase(
        parent.physicalVerificationType,
        parent.verificationSubCategory || parent.fiType,
      ))
    );
  }

  private async loadVisitForStatement(
    visitId: string,
    user: AuthedUser,
  ): Promise<{ visit: PhysicalVerificationVisit; parent: PhysicalVerification }> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can write verification statements');
    }
    const visit = await this.findVisitOwned(visitId, user);
    const parent = await this.parentRepo.findOne({ where: { id: visit.physicalVerificationId } });
    if (!parent) throw new NotFoundException('Parent case not found');
    if (['REPORT_GENERATED', 'CANCEL'].includes(parent.status)) {
      throw new BadRequestException('The case is closed; the statement can no longer change');
    }
    if (!visit.customFormAnswers || !Object.keys(visit.customFormAnswers).length) {
      throw new BadRequestException('The field agent has not submitted the visit form yet');
    }
    return { visit, parent };
  }

  /** Composes the statement from the agent's submitted answers. */
  async generateVisitStatement(
    visitId: string,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    const { visit, parent } = await this.loadVisitForStatement(visitId, user);
    const template = await this.visitTemplate(parent, visit);
    if (!template) {
      throw new BadRequestException('No field visit form is configured for this verification type');
    }
    const performerName = await this.resolvePerformerName(user.sub);
    const generated = generateFormStatement(
      template,
      visit.customFormAnswers ?? {},
      this.visitStatementContext(parent, visit, performerName),
    );
    visit.formStatement = {
      text: generated.text,
      generatedAt: new Date().toISOString(),
      generatedByUserId: user.sub ?? null,
      generatedByName: performerName,
      edited: false,
    };
    const saved = await this.visitRepo.save(visit);
    await this.addLog(
      parent.id,
      saved.id,
      'STATEMENT_GENERATED',
      `${performerName ?? 'Sampler'} generated the verification statement for the ${visitPartiesLabel(saved) || saved.addressType} visit`,
      user.sub,
      { visitId: saved.id, outcome: generated.outcome, matchPercent: generated.matchPercent },
    );
    return { code: HttpStatus.OK, message: 'Statement generated', data: saved };
  }

  async saveVisitStatement(
    visitId: string,
    dto: SaveStatementDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationVisit>> {
    const { visit, parent } = await this.loadVisitForStatement(visitId, user);
    const performerName = await this.resolvePerformerName(user.sub);
    visit.formStatement = {
      text: dto.text.trim(),
      generatedAt: new Date().toISOString(),
      generatedByUserId: user.sub ?? null,
      generatedByName: performerName,
      edited: true,
    };
    const saved = await this.visitRepo.save(visit);
    await this.addLog(
      parent.id,
      saved.id,
      'STATEMENT_UPDATED',
      `${performerName ?? 'Sampler'} edited the verification statement for the ${visitPartiesLabel(saved) || saved.addressType} visit`,
      user.sub,
      { visitId: saved.id },
    );
    return { code: HttpStatus.OK, message: 'Statement saved', data: saved };
  }

  /** Before the report: compose statements for submitted visits that have none yet. */
  async fillMissingVisitStatements(
    parent: PhysicalVerification,
    visits: PhysicalVerificationVisit[],
    caseTemplate: PhysicalFormTemplate | null,
  ): Promise<PhysicalVerificationVisit[]> {
    const result: PhysicalVerificationVisit[] = [];
    for (const visit of visits) {
      const answers = visit.customFormAnswers ?? {};
      if (visit.formStatement?.text?.trim() || !Object.keys(answers).length) {
        result.push(visit);
        continue;
      }
      const template =
        (await this.formTemplateService.findById(visit.formTemplateId)) ?? caseTemplate;
      if (!template) {
        result.push(visit);
        continue;
      }
      const generated = generateFormStatement(
        template,
        answers,
        this.visitStatementContext(parent, visit, null),
      );
      visit.formStatement = {
        text: generated.text,
        generatedAt: new Date().toISOString(),
        generatedByUserId: null,
        generatedByName: 'System',
        edited: false,
      };
      result.push(await this.visitRepo.save(visit));
    }
    return result;
  }

  async getVisitsForParentId(parentId: string): Promise<PhysicalVerificationVisit[]> {
    return this.visitRepo.find({
      where: { physicalVerificationId: parentId },
      order: { addressType: 'ASC', createdAt: 'ASC' },
    });
  }

  async assertAllVisitsApproved(parentId: string): Promise<PhysicalVerificationVisit[]> {
    const visits = await this.getVisitsForParentId(parentId);
    if (!visits.length) throw new BadRequestException('No address visits found for this case');
    if (!allVisitsApproved(visits)) {
      throw new BadRequestException('All address visits must be approved before generating report');
    }
    return visits;
  }

  private async findParentOwned(id: string, user: AuthedUser): Promise<PhysicalVerification> {
    const record = await this.parentRepo.findOne({ where: { id } });
    if (!record) throw new NotFoundException('Physical verification not found');
    if (isPlatformStaff(user.role)) {
      const visits = await this.visitRepo.find({
        where: { physicalVerificationId: record.id },
        select: ['assignedFieldAgentUserId'],
      });
      await this.hierarchy.assertCanAccessVerificationCase(user, {
        clientId: record.clientId,
        assignedFieldAgentUserIds: [
          record.assignedFieldAgentUserId,
          ...visits.map((v) => v.assignedFieldAgentUserId),
        ],
      });
    } else if (record.clientId !== user.clientId) {
      throw new ForbiddenException('You can only access your own client verifications');
    }
    return record;
  }

  private async findVisitOwned(visitId: string, user: AuthedUser): Promise<PhysicalVerificationVisit> {
    const visit = await this.visitRepo.findOne({ where: { id: visitId } });
    if (!visit) throw new NotFoundException('Visit not found');
    if (user.role === Role.FIELD_AGENT) {
      if (!user.sub || visit.assignedFieldAgentUserId !== user.sub) {
        throw new ForbiddenException('This visit is not assigned to you');
      }
      return visit;
    }
    const parent = await this.parentRepo.findOne({
      where: { id: visit.physicalVerificationId },
    });
    if (!parent) throw new NotFoundException('Parent case not found');
    if (isPlatformStaff(user.role)) {
      await this.hierarchy.assertCanAccessVerificationCase(user, {
        clientId: parent.clientId,
        assignedFieldAgentUserIds: [
          parent.assignedFieldAgentUserId,
          visit.assignedFieldAgentUserId,
        ],
      });
    } else if (parent.clientId !== user.clientId) {
      throw new ForbiddenException('You can only access your own client verifications');
    }
    return visit;
  }

  private assertVisitEditable(visit: PhysicalVerificationVisit): void {
    if (!['AGENT_ASSIGNED', 'AGENT_DRAFT'].includes(visit.status)) {
      throw new BadRequestException('Visit submission is locked');
    }
  }

  private assertVisitEditableByAdmin(visit: PhysicalVerificationVisit): void {
    if (!['AGENT_SUBMITTED', 'AGENT_DRAFT'].includes(visit.status)) {
      throw new BadRequestException('Visit submission cannot be edited in current status');
    }
  }

  private async ensureParentNotCompleted(parentId: string): Promise<void> {
    const parent = await this.parentRepo.findOne({ where: { id: parentId } });
    if (parent?.status === 'REPORT_GENERATED') {
      throw new BadRequestException('This verification case is completed');
    }
  }

  private async resolvePerformerName(userId?: string): Promise<string | null> {
    if (!userId) return null;
    const user = await this.userRepo.findOne({ where: { id: userId } });
    return user?.fullName?.trim() || user?.email?.trim() || null;
  }

  private async addLog(
    physicalVerificationId: string,
    visitId: string | null,
    action: PhysicalLogAction,
    message: string,
    performedByUserId?: string | null,
    metadata?: Record<string, unknown> | null,
  ): Promise<void> {
    const log = this.logRepo.create({
      physicalVerificationId,
      physicalVerificationVisitId: visitId,
      action,
      message,
      performedByUserId: performedByUserId ?? null,
      performedByName: await this.resolvePerformerName(performedByUserId ?? undefined),
      metadata: metadata ?? null,
    });
    await this.logRepo.save(log);
  }

  private emitTrackingLocation(
    visit: PhysicalVerificationVisit,
    point: { latitude: string; longitude: string; capturedAt?: string },
    isDriving: boolean,
  ): void {
    const fieldAgentUserId = visit.assignedFieldAgentUserId;
    if (!fieldAgentUserId) return;
    const latitude = Number(point.latitude);
    const longitude = Number(point.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

    this.trackingGateway.emitLocationUpdate({
      fieldAgentUserId,
      visitId: visit.id,
      latitude,
      longitude,
      isDriving,
      capturedAt: point.capturedAt ?? new Date().toISOString(),
      status: visit.status,
    });
  }

  private emitStopUpdated(
    visit: PhysicalVerificationVisit,
    reason: 'trip_ended' | 'submitted' | 'tracking' | 'assigned',
    point?: { latitude: string; longitude: string; capturedAt?: string } | null,
  ): void {
    const fieldAgentUserId = visit.assignedFieldAgentUserId;
    if (!fieldAgentUserId) return;
    this.trackingGateway.emitStopUpdate({
      fieldAgentUserId,
      visitId: visit.id,
      status: visit.status,
      latitude: point?.latitude != null ? Number(point.latitude) : null,
      longitude: point?.longitude != null ? Number(point.longitude) : null,
      capturedAt: point?.capturedAt ?? new Date().toISOString(),
      reason,
    });
  }
}
