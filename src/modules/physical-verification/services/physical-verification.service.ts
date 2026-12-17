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
import { Repository } from 'typeorm';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { join, extname } from 'path';
import { randomUUID } from 'crypto';
import { PhysicalVerification } from '../entities/physical-verification.entity';
import { PhysicalLog, PhysicalLogAction } from '../entities/physical-log.entity';
import {
  UpdatePhysicalCaseStatusDto,
  UpdatePhysicalPriorityDto,
  UpsertPhysicalVerificationDto,
} from '../dto/upsert-physical-verification.dto';
import { ListPhysicalVerificationQueryDto } from '../dto/list-physical-verification-query.dto';
import { AssignFieldAgentDto } from '../dto/assign-field-agent.dto';
import { SaveFieldAgentSubmissionDto } from '../dto/save-field-agent-submission.dto';
import { UpdateAgentTrackingDto } from '../dto/update-agent-tracking.dto';
import { AdminReviewNoteDto, RejectPhysicalVerificationDto } from '../dto/admin-review.dto';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { Role } from '../../../common/enums/role.enum';
import { isPlatformStaff } from '../../../common/utils/platform-staff.util';
import { ReportingHierarchyService } from '../../../common/services/reporting-hierarchy.service';
import type {
  PhysicalPartyDetails,
  PhysicalVerificationStatus,
  DocumentTypeVerification,
} from '../interfaces/physical-verification.interface';
import type { FieldAgentSubmission } from '../interfaces/field-agent-submission.interface';
import { buildPhysicalReport } from '../helpers/build-report.helper';
import { User } from '../../user/entities/user.entity';
import { FieldAssistant } from '../../field-assistance/entities/field-assistant.entity';
import { FieldAgentWalletService } from '../../field-agent-wallet/services/field-agent-wallet.service';
import { PhysicalVerificationVisitService } from './physical-verification-visit.service';
import { PhysicalVerificationVisit } from '../entities/physical-verification-visit.entity';
import { TelephonyService } from '../../telephony/telephony.service';
import { PhysicalFormTemplateService } from './physical-form-template.service';
import { routeDistanceKm } from '../../field-agent-wallet/helpers/distance.helper';
import { OcrService } from '../../verification/services/ocr.service';
import { PhysicalVerificationAutoAssignService } from './physical-verification-auto-assign.service';
import { PhysicalVerificationMisService } from './physical-verification-mis.service';
import { mapOcrToPhysicalForm } from '../helpers/map-ocr-to-physical-form.helper';

type AuthedUser = { role: Role; clientId?: string; sub?: string };

export const PHYSICAL_UPLOAD_DIR = join(process.cwd(), 'uploads', 'physical-verifications');
const ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const MAX_FILE_SIZE = 10 * 1024 * 1024;

type UploadedFileLike = { buffer: Buffer; mimetype: string; originalname: string; size: number };

const emptyAddress = () => ({
  flatPlotNo: '',
  buildingName: '',
  landmark: '',
  state: '',
  city: '',
  pincode: '',
  address: '',
  businessName: '',
});

const emptyParty = (): PhysicalPartyDetails => ({
  customerName: '',
  agreementNumber: '',
  product: '',
  primaryMobile: '',
  secondaryMobile: '',
  email: '',
  secondaryEmail: '',
  mobile: '',
  alternateNumber: '',
  hasResidentialAddress: true,
  hasOfficeAddress: false,
  residential: emptyAddress(),
  office: { ...emptyAddress(), businessName: '' },
});

const combineAddressLine = (block?: {
  flatPlotNo?: string;
  buildingName?: string;
  address?: string;
}): string => {
  const parts = [block?.flatPlotNo, block?.buildingName]
    .map((p) => p?.trim())
    .filter(Boolean) as string[];
  if (parts.length) return parts.join(', ');
  return block?.address?.trim() || '';
};

const normalizeAddress = (
  block?: Partial<PhysicalPartyDetails['residential']> | null,
): PhysicalPartyDetails['residential'] => {
  const base = emptyAddress();
  if (!block) return base;
  const flatPlotNo =
    block.flatPlotNo?.trim() ||
    (!block.buildingName?.trim() && block.address?.trim() ? block.address.trim() : '') ||
    '';
  const buildingName = block.buildingName?.trim() || '';
  return {
    ...base,
    ...block,
    flatPlotNo,
    buildingName,
    landmark: block.landmark ?? '',
    state: block.state ?? '',
    city: block.city ?? '',
    pincode: block.pincode ?? '',
    businessName: block.businessName ?? '',
    address: combineAddressLine({ flatPlotNo, buildingName, address: block.address }),
  };
};

@Injectable()
export class PhysicalVerificationService {
  constructor(
    @InjectRepository(PhysicalVerification)
    private repo: Repository<PhysicalVerification>,
    @InjectRepository(PhysicalLog)
    private logRepo: Repository<PhysicalLog>,
    @InjectRepository(User)
    private userRepo: Repository<User>,
    @InjectRepository(FieldAssistant)
    private fieldAssistantRepo: Repository<FieldAssistant>,
    private fieldAgentWalletService: FieldAgentWalletService,
    @Inject(forwardRef(() => PhysicalVerificationVisitService))
    private visitService: PhysicalVerificationVisitService,
    private telephonyService: TelephonyService,
    private formTemplateService: PhysicalFormTemplateService,
    private ocrService: OcrService,
    private autoAssignService: PhysicalVerificationAutoAssignService,
    @Inject(forwardRef(() => PhysicalVerificationMisService))
    private misService: PhysicalVerificationMisService,
    private readonly hierarchy: ReportingHierarchyService,
  ) {}

  private normalizeOptional(value?: string | null): string | null {
    if (value == null) return null;
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
  }

  private mergeParty(
    base: PhysicalPartyDetails | null | undefined,
    dto?: Partial<PhysicalPartyDetails>,
  ): PhysicalPartyDetails {
    const current = base ?? emptyParty();
    if (!dto) {
      return {
        ...current,
        residential: normalizeAddress(current.residential),
        office: normalizeAddress(current.office),
      };
    }
    const primaryMobile =
      this.normalizeOptional(dto.primaryMobile) ??
      this.normalizeOptional(dto.mobile) ??
      current.primaryMobile ??
      current.mobile ??
      '';
    const secondaryMobile =
      this.normalizeOptional(dto.secondaryMobile) ??
      this.normalizeOptional(dto.alternateNumber) ??
      current.secondaryMobile ??
      current.alternateNumber ??
      '';
    const residential = normalizeAddress({
      ...current.residential,
      ...(dto.residential ?? {}),
    });
    const office = normalizeAddress({
      ...current.office,
      ...(dto.office ?? {}),
    });
    const residentialFilled = Boolean(
      residential.flatPlotNo?.trim() ||
        residential.buildingName?.trim() ||
        residential.address?.trim() ||
        residential.city?.trim() ||
        residential.state?.trim() ||
        residential.pincode?.trim(),
    );
    const officeFilled = Boolean(
      office.flatPlotNo?.trim() ||
        office.buildingName?.trim() ||
        office.address?.trim() ||
        office.businessName?.trim() ||
        office.city?.trim() ||
        office.state?.trim() ||
        office.pincode?.trim(),
    );
    return {
      ...current,
      ...dto,
      primaryMobile,
      secondaryMobile,
      mobile: primaryMobile,
      alternateNumber: secondaryMobile,
      email: this.normalizeOptional(dto.email) ?? current.email ?? '',
      secondaryEmail:
        this.normalizeOptional(dto.secondaryEmail) ?? current.secondaryEmail ?? '',
      // Prefer explicit true; also enable when address fields were filled (OCR may send false).
      hasResidentialAddress:
        dto.hasResidentialAddress === true ||
        (dto.hasResidentialAddress !== false && current.hasResidentialAddress) ||
        residentialFilled,
      hasOfficeAddress:
        dto.hasOfficeAddress === true ||
        (dto.hasOfficeAddress !== false && current.hasOfficeAddress) ||
        officeFilled,
      residential,
      office,
    };
  }

  private syncSearchFields(record: PhysicalVerification): void {
    const a = record.applicant;
    record.agreementNumber = this.normalizeOptional(
      a?.agreementNumber ?? (record as any).requestNumber,
    );
    record.customerName = this.normalizeOptional(a?.customerName);
    record.product = this.normalizeOptional(a?.product ?? record.product);
    record.mobile = this.normalizeOptional(a?.primaryMobile ?? a?.mobile);
    record.city = this.normalizeOptional(a?.residential?.city);
  }

  private mapDtoToFields(
    dto: UpsertPhysicalVerificationDto,
    existing?: PhysicalVerification,
  ): Partial<PhysicalVerification> {
    const requestNumber =
      this.normalizeOptional(dto.requestNumber) ??
      this.normalizeOptional(dto.applicant?.agreementNumber) ??
      existing?.agreementNumber ??
      null;
    const product =
      this.normalizeOptional(dto.product) ??
      this.normalizeOptional(dto.applicant?.product) ??
      existing?.product ??
      null;
    const subCategory =
      this.normalizeOptional(dto.verificationSubCategory) ??
      existing?.verificationSubCategory ??
      null;
    // fiType is set by the client from the sub-category name when the verification type is FI.
    const fiType =
      this.normalizeOptional(dto.fiType) ?? existing?.fiType ?? null;

    const applicantDto = {
      ...(dto.applicant ?? {}),
      agreementNumber: requestNumber ?? '',
      product: product ?? '',
    } as Partial<PhysicalPartyDetails>;

    const applicant = this.mergeParty(existing?.applicant, applicantDto);
    const coApplicant = dto.hasCoApplicant
      ? this.mergeParty(existing?.coApplicant ?? emptyParty(), {
          ...(dto.coApplicant as any),
          // Request number & product are shared once at case level.
          agreementNumber: '',
          product: '',
        })
      : emptyParty();

    const selections = Array.isArray(dto.verificationSelections)
      ? dto.verificationSelections
          .map((s) => ({
            verificationTypeId: (s.verificationTypeId || '').trim(),
            verificationSubCategoryId: (s.verificationSubCategoryId || '').trim(),
          }))
          .filter((s) => s.verificationTypeId && s.verificationSubCategoryId)
      : null;
    const primaryType =
      selections?.[0]?.verificationTypeId ||
      this.normalizeOptional(dto.physicalVerificationType);
    const primarySub =
      selections?.[0]?.verificationSubCategoryId || subCategory;

    return {
      physicalVerificationType: primaryType,
      verificationSubCategory: primarySub,
      verificationSelections: selections?.length
        ? selections
        : primaryType && primarySub
          ? [
              {
                verificationTypeId: primaryType,
                verificationSubCategoryId: primarySub,
              },
            ]
          : existing?.verificationSelections ?? null,
      fiType: this.normalizeOptional(fiType),
      applicant,
      hasCoApplicant: !!dto.hasCoApplicant,
      coApplicant: dto.hasCoApplicant ? coApplicant : emptyParty(),
      completeRemarks: (() => {
        if (Array.isArray(dto.completeRemarks)) {
          return dto.completeRemarks
            .map((r) => ({
              title: (r.title ?? '').trim(),
              remark: (r.remark ?? '').trim(),
            }))
            .filter((r) => r.title || r.remark);
        }
        return existing?.completeRemarks ?? null;
      })(),
      completeRemark: (() => {
        if (Array.isArray(dto.completeRemarks)) {
          const joined = dto.completeRemarks
            .map((r) => {
              const title = (r.title ?? '').trim();
              const remark = (r.remark ?? '').trim();
              if (!title && !remark) return '';
              return title && remark ? `${title}: ${remark}` : title || remark;
            })
            .filter(Boolean)
            .join('\n');
          return this.normalizeOptional(joined);
        }
        return this.normalizeOptional(dto.completeRemark) ?? existing?.completeRemark ?? null;
      })(),
      documentTypeVerifications: (dto.documentTypeVerifications ??
        existing?.documentTypeVerifications ??
        []) as DocumentTypeVerification[],
      // Priority only changes when Super Admin sends it explicitly.
      priority: dto.priority ?? existing?.priority ?? 'MEDIUM',
      product,
      agreementNumber: requestNumber,
    };
  }

  private async findOwned(id: string, user: AuthedUser): Promise<PhysicalVerification> {
    const record = await this.repo.findOne({ where: { id } });
    if (!record) {
      throw new NotFoundException('Physical verification not found');
    }
    if (user.role === Role.FIELD_AGENT) {
      if (!user.sub) {
        throw new ForbiddenException('This case is not assigned to you');
      }
      if (record.assignedFieldAgentUserId !== user.sub) {
        const visitAssigned = await this.repo.manager
          .getRepository(PhysicalVerificationVisit)
          .exist({
            where: {
              physicalVerificationId: record.id,
              assignedFieldAgentUserId: user.sub,
            } as any,
          });
        if (!visitAssigned) {
          throw new ForbiddenException('This case is not assigned to you');
        }
      }
      return record;
    }
    if (isPlatformStaff(user.role)) {
      const visits = await this.repo.manager
        .getRepository(PhysicalVerificationVisit)
        .find({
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

  private async resolvePerformerName(userId?: string): Promise<string | null> {
    if (!userId) return null;
    const user = await this.userRepo.findOne({ where: { id: userId } });
    return user?.fullName?.trim() || user?.email?.trim() || null;
  }

  private async addLog(
    physicalVerificationId: string,
    action: PhysicalLogAction,
    message: string,
    performedByUserId?: string | null,
    metadata?: Record<string, unknown> | null,
  ): Promise<void> {
    const performedByName = await this.resolvePerformerName(performedByUserId ?? undefined);
    const log = this.logRepo.create({
      physicalVerificationId,
      action,
      message,
      performedByUserId: performedByUserId ?? null,
      performedByName,
      metadata: metadata ?? null,
    });
    await this.logRepo.save(log);
  }

  async list(
    query: ListPhysicalVerificationQueryDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification[]>> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));
    const skip = (page - 1) * limit;
    const sortBy = query.sortBy ?? 'updatedAt';
    const sortDir = query.sortDir ?? 'DESC';

    const qb = this.repo
      .createQueryBuilder('pv')
      .orderBy(`pv.${sortBy}`, sortDir as 'ASC' | 'DESC')
      .skip(skip)
      .take(limit);

    if (user.role === Role.FIELD_AGENT) {
      if (!user.sub) {
        throw new ForbiddenException('Field agent identity missing');
      }
      qb.andWhere(
        `(pv.assigned_field_agent_user_id = :agentUserId
          OR EXISTS (
            SELECT 1 FROM physical_verification_visits fav
            WHERE fav.physical_verification_id = pv.id
              AND fav.assigned_field_agent_user_id = :agentUserId
          ))`,
        { agentUserId: user.sub },
      );
    } else if (isPlatformStaff(user.role)) {
      qb.leftJoinAndSelect('pv.client', 'client');
      const allowed = await this.hierarchy.applyPhysicalHierarchyFilter(
        qb as any,
        'pv',
        user,
        query.clientId,
      );
      if (!allowed) {
        return {
          code: HttpStatus.OK,
          message: 'Physical verifications fetched successfully',
          data: [],
          pagination: { total: 0, page, pagePerRecord: limit },
        };
      }
    } else {
      qb.andWhere('pv.client_id = :clientId', { clientId: user.clientId });
    }

    if (query.search?.trim()) {
      const term = `%${query.search.trim()}%`;
      qb.andWhere(
        `(pv.agreement_number LIKE :term OR pv.customer_name LIKE :term OR pv.product LIKE :term
          OR pv.mobile LIKE :term OR pv.city LIKE :term OR pv.physical_verification_type LIKE :term
          OR pv.assigned_field_agent_name LIKE :term)`,
        { term },
      );
    }

    if (query.status) {
      qb.andWhere('pv.status = :status', { status: query.status });
    }
    if (query.physicalVerificationType?.trim()) {
      qb.andWhere('pv.physical_verification_type = :pvt', {
        pvt: query.physicalVerificationType.trim(),
      });
    }
    if (query.fiType?.trim()) {
      qb.andWhere('pv.fi_type = :fiType', { fiType: query.fiType.trim() });
    }

    const [list, total] = await qb.getManyAndCount();
    return {
      code: HttpStatus.OK,
      message: 'Physical verifications fetched successfully',
      data: list,
      pagination: { total, page, pagePerRecord: limit },
    };
  }

  private async assertFieldAgentEditable(record: PhysicalVerification): Promise<void> {
    if (record.status === 'REPORT_GENERATED') {
      throw new BadRequestException('This verification case is completed');
    }
    if (!['AGENT_ASSIGNED', 'AGENT_DRAFT'].includes(record.status)) {
      throw new BadRequestException('Field agent submission is locked for this case');
    }
  }

  private async findRecordForAdminEdit(id: string): Promise<PhysicalVerification> {
    const record = await this.repo.findOne({ where: { id } });
    if (!record) throw new NotFoundException('Physical verification not found');
    if (record.status === 'REPORT_GENERATED') {
      throw new BadRequestException('This verification case is completed');
    }
    if (!['AGENT_SUBMITTED', 'AGENT_DRAFT'].includes(record.status)) {
      throw new BadRequestException('Verification details cannot be edited in current status');
    }
    return record;
  }

  private mergeFieldAgentSubmission(
    record: PhysicalVerification,
    dto: SaveFieldAgentSubmissionDto,
  ): FieldAgentSubmission {
    const existing = record.fieldAgentSubmission ?? {
      agentLocation: null,
      verifyResidential: !!record.applicant?.hasResidentialAddress,
      verifyOffice: !!record.applicant?.hasOfficeAddress,
      residential: null,
      office: null,
    };

    return {
      ...existing,
      verifyResidential: dto.verifyResidential ?? existing.verifyResidential,
      verifyOffice: dto.verifyOffice ?? existing.verifyOffice,
      agentLocation: dto.agentLocation ?? existing.agentLocation,
      agentTracking:
        dto.agentTracking !== undefined ? dto.agentTracking : existing.agentTracking ?? null,
      residential: dto.residential !== undefined ? dto.residential : existing.residential,
      office: dto.office !== undefined ? dto.office : existing.office,
      savedAt: new Date().toISOString(),
    };
  }

  private ensureUploadDir(): void {
    if (!existsSync(PHYSICAL_UPLOAD_DIR)) {
      mkdirSync(PHYSICAL_UPLOAD_DIR, { recursive: true });
    }
  }

  async stats(
    user: AuthedUser,
    clientIdFilter?: string,
  ): Promise<
    APIResponseInterface<{
      total: number;
      draft: number;
      inProgress: number;
      agentAssigned: number;
      agentDraft: number;
      agentSubmitted: number;
      approved: number;
      rejected: number;
      reportGenerated: number;
      failed: number;
    }>
  > {
    const qb = this.repo
      .createQueryBuilder('pv')
      .select('pv.status', 'status')
      .addSelect('COUNT(*)', 'count');

    if (user.role === Role.FIELD_AGENT) {
      if (!user.sub) {
        throw new ForbiddenException('Field agent identity missing');
      }
      qb.where(
        `(pv.assigned_field_agent_user_id = :agentUserId
          OR EXISTS (
            SELECT 1 FROM physical_verification_visits fav
            WHERE fav.physical_verification_id = pv.id
              AND fav.assigned_field_agent_user_id = :agentUserId
          ))`,
        { agentUserId: user.sub },
      );
    } else if (isPlatformStaff(user.role)) {
      const allowed = await this.hierarchy.applyPhysicalHierarchyFilter(
        qb as any,
        'pv',
        user,
        clientIdFilter,
      );
      if (!allowed) {
        return {
          code: HttpStatus.OK,
          message: 'Physical verification stats fetched successfully',
          data: {
            total: 0,
            draft: 0,
            inProgress: 0,
            agentAssigned: 0,
            agentDraft: 0,
            agentSubmitted: 0,
            approved: 0,
            rejected: 0,
            reportGenerated: 0,
            failed: 0,
          },
        };
      }
    } else {
      qb.where('pv.client_id = :clientId', { clientId: user.clientId });
    }

    const rows = await qb
      .groupBy('pv.status')
      .getRawMany<{ status: PhysicalVerificationStatus; count: string }>();

    const byStatus = new Map(rows.map((r) => [r.status, Number(r.count) || 0]));
    const total = [...byStatus.values()].reduce((a, b) => a + b, 0);

    return {
      code: HttpStatus.OK,
      message: 'Physical verification stats fetched successfully',
      data: {
        total,
        draft: byStatus.get('DRAFT') ?? 0,
        inProgress: byStatus.get('IN_PROGRESS') ?? 0,
        agentAssigned:
          (byStatus.get('AGENT_ASSIGNED') ?? 0) +
          (byStatus.get('ASSIGNED') ?? 0) +
          (byStatus.get('PARTIAL_ASSIGNED') ?? 0),
        agentDraft: byStatus.get('AGENT_DRAFT') ?? 0,
        agentSubmitted: byStatus.get('AGENT_SUBMITTED') ?? 0,
        approved: byStatus.get('APPROVED') ?? 0,
        rejected: byStatus.get('REJECTED') ?? 0,
        reportGenerated: byStatus.get('REPORT_GENERATED') ?? 0,
        failed: byStatus.get('FAILED') ?? 0,
      },
    };
  }

  async create(
    dto: UpsertPhysicalVerificationDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    let clientId: string;
    if (isPlatformStaff(user.role)) {
      const resolved =
        user.clientId || (dto as { clientId?: string }).clientId?.trim();
      if (!resolved) {
        throw new BadRequestException('Client is required');
      }
      clientId = resolved;
      await this.hierarchy.assertCanAccessClient(user, clientId);
    } else {
      if (!user.clientId) {
        throw new ForbiddenException('Client context missing');
      }
      clientId = user.clientId;
    }

    const entity = this.repo.create({
      clientId,
      client: { id: clientId } as any,
      ...this.mapDtoToFields(dto),
      status: 'DRAFT',
      reportPayload: null,
      reportGeneratedAt: null,
    });
    this.syncSearchFields(entity);

    const saved = await this.repo.save(entity);
    await this.addLog(
      saved.id,
      'CREATED',
      'Physical verification case created',
      user.sub,
    );
    return {
      code: HttpStatus.CREATED,
      message: 'Physical verification created successfully',
      data: saved,
    };
  }

  async getById(
    id: string,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    const record = await this.findOwned(id, user);
    const visits = await this.visitService.getVisitsForParentId(record.id);
    const withRequest = {
      ...record,
      visits,
      requestNumber: record.agreementNumber,
    };
    if (isPlatformStaff(user.role)) {
      const withClient = await this.repo.findOne({
        where: { id: record.id },
        relations: ['client', 'visits'],
      });
      return {
        code: HttpStatus.OK,
        message: 'Physical verification fetched successfully',
        data: {
          ...(withClient ?? record),
          visits,
          requestNumber: (withClient ?? record).agreementNumber,
        } as any,
      };
    }
    return {
      code: HttpStatus.OK,
      message: 'Physical verification fetched successfully',
      data: withRequest as any,
    };
  }

  async getLogs(
    id: string,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalLog[]>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can view activity logs');
    }
    await this.findOwned(id, user);
    const logs = await this.logRepo.find({
      where: { physicalVerificationId: id },
      order: { createdAt: 'DESC' },
    });
    return {
      code: HttpStatus.OK,
      message: 'Activity logs fetched successfully',
      data: logs,
    };
  }

  async update(
    id: string,
    dto: UpsertPhysicalVerificationDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    const record = await this.findOwned(id, user);
    if (record.status === 'REPORT_GENERATED') {
      throw new BadRequestException('Completed verifications cannot be edited');
    }
    // Priority is Super Admin only — ignore client-sent priority on general PATCH.
    const dtoForMap =
      isPlatformStaff(user.role) ? dto : { ...dto, priority: undefined };
    Object.assign(record, this.mapDtoToFields(dtoForMap, record));
    this.syncSearchFields(record);
    const saved = await this.repo.save(record);
    return {
      code: HttpStatus.OK,
      message: 'Physical verification updated successfully',
      data: saved,
    };
  }

  async submit(
    id: string,
    user: AuthedUser,
  ): Promise<
    APIResponseInterface<PhysicalVerification> & {
      assignment?: Awaited<
        ReturnType<PhysicalVerificationAutoAssignService['autoAssignVisitsForParent']>
      >;
    }
  > {
    const record = await this.findOwned(id, user);
    if (record.status === 'REPORT_GENERATED') {
      throw new BadRequestException('Verification is already completed');
    }
    if (['AGENT_ASSIGNED', 'AGENT_DRAFT', 'AGENT_SUBMITTED', 'APPROVED', 'REJECTED'].includes(record.status)) {
      throw new BadRequestException('Case is already in field agent workflow');
    }
    record.status = 'IN_PROGRESS';
    const saved = await this.repo.save(record);
    await this.visitService.createVisitsForParent(saved, user.sub);
    const withVisits = await this.visitService.getVisitsForParentId(saved.id);
    await this.syncParentFromVisits(saved.id);
    const refreshed = await this.repo.findOne({ where: { id: saved.id } });
    await this.addLog(
      saved.id,
      'SUBMITTED',
      `Case submitted with ${withVisits.length} address visit(s) for field verification`,
      user.sub,
      { visitCount: withVisits.length },
    );

    const parentForAssign = refreshed ?? saved;
    const assignment = await this.autoAssignService.autoAssignVisitsForParent(
      parentForAssign,
      user,
    );
    if (assignment.assigned.length) {
      await this.addLog(
        saved.id,
        'AUTO_ASSIGNED',
        `Auto-assigned ${assignment.assigned.length} visit(s): ${assignment.assigned
          .map((a) => a.agentName)
          .join(', ')}`,
        user.sub,
        { assigned: assignment.assigned },
      );
    }
    if (assignment.skipped.length) {
      await this.addLog(
        saved.id,
        'AUTO_ASSIGN_SKIPPED',
        `Needs manual assign (${assignment.skipped.length} visit(s)): ${assignment.skipped
          .map((s) => s.reason)
          .join('; ')}`,
        user.sub,
        { skipped: assignment.skipped },
      );
    }

    const visitsAfter = await this.visitService.getVisitsForParentId(saved.id);
    await this.syncParentFromVisits(saved.id);
    const finalRecord = await this.repo.findOne({ where: { id: saved.id } });

    console.log('[TELEPHONY] Submit success — triggering INITIAL_SUBMISSION call for case:', saved.id);
    this.telephonyService.triggerInitialSubmissionCall(saved.id, user.sub);

    const message = assignment.assigned.length
      ? `Submitted and auto-assigned ${assignment.assigned.length} visit(s)`
      : assignment.skipped.length
        ? 'Submitted. Some visits need manual field agent assignment.'
        : 'Physical verification submitted for field processing';

    return {
      code: HttpStatus.OK,
      message,
      data: { ...(finalRecord ?? refreshed ?? saved), visits: visitsAfter } as PhysicalVerification & {
        visits: PhysicalVerificationVisit[];
      },
      assignment,
    };
  }

  private async syncParentFromVisits(parentId: string): Promise<void> {
    await this.visitService.syncParentFromVisits(parentId);
  }

  async assignFieldAgent(
    id: string,
    dto: AssignFieldAgentDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can assign field agents');
    }

    const record = await this.findOwned(id, user);
    if (record.status === 'REPORT_GENERATED') {
      throw new BadRequestException('Completed verifications cannot be modified');
    }
    if (
      ![
        'IN_PROGRESS',
        'PARTIAL_ASSIGNED',
        'ASSIGNED',
        'AGENT_ASSIGNED',
        'AGENT_DRAFT',
        'AGENT_SUBMITTED',
        'APPROVED',
        'REJECTED',
      ].includes(record.status)
    ) {
      throw new BadRequestException(
        'Field agent can only be assigned when case is in progress or under review',
      );
    }

    await this.hierarchy.assertCanAccessUser(user, dto.fieldAgentUserId);

    const agentUser = await this.userRepo.findOne({
      where: { id: dto.fieldAgentUserId },
    });
    if (!agentUser || agentUser.role !== Role.FIELD_AGENT) {
      throw new BadRequestException('Selected user is not an active field agent');
    }

    const fieldAssistant = await this.fieldAssistantRepo.findOne({
      where: { userId: agentUser.id },
    });

    const isReassign = [
      'AGENT_ASSIGNED',
      'AGENT_DRAFT',
      'AGENT_SUBMITTED',
      'APPROVED',
      'REJECTED',
    ].includes(record.status);
    const previousAgentName = record.assignedFieldAgentName;

    record.assignedFieldAgentUserId = agentUser.id;
    record.assignedFieldAgentName = agentUser.fullName?.trim() || agentUser.email;
    record.assignedAt = new Date();
    record.status = 'AGENT_ASSIGNED';
    record.fieldAgentSubmission = null;
    record.rejectionReason = null;
    record.adminReviewNote = null;

    const saved = await this.repo.save(record);

    const performerName = await this.resolvePerformerName(user.sub);
    const agentLabel = saved.assignedFieldAgentName ?? 'field agent';
    const message = isReassign
      ? `${performerName ?? 'Super admin'} reassigned case from ${previousAgentName ?? 'previous agent'} to ${agentLabel}`
      : `${performerName ?? 'Super admin'} assigned case to field agent ${agentLabel}`;

    await this.addLog(
      saved.id,
      isReassign ? 'AGENT_REASSIGNED' : 'AGENT_ASSIGNED',
      message,
      user.sub,
      {
        fieldAgentUserId: agentUser.id,
        fieldAgentName: saved.assignedFieldAgentName,
        fieldAgentId: fieldAssistant?.fieldAgentId ?? null,
        note: dto.note?.trim() || null,
        previousAgentName: isReassign ? previousAgentName : null,
      },
    );

    return {
      code: HttpStatus.OK,
      message: isReassign
        ? 'Field agent reassigned successfully'
        : 'Field agent assigned successfully',
      data: saved,
    };
  }

  async uploadFieldFile(
    id: string,
    key: string,
    file: UploadedFileLike | undefined,
    user: AuthedUser,
  ): Promise<APIResponseInterface<{ key: string; url: string }>> {
    if (user.role !== Role.FIELD_AGENT && !isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only field agents or platform staff can upload verification files');
    }
    if (!file?.buffer?.length) {
      throw new BadRequestException('File is required');
    }
    if (file.size > MAX_FILE_SIZE) {
      throw new BadRequestException('File exceeds maximum size of 10MB');
    }
    if (!file.mimetype || !ALLOWED_MIMES.includes(file.mimetype)) {
      throw new BadRequestException('Invalid file type');
    }

    const record =
      user.role === Role.FIELD_AGENT
        ? await this.findOwned(id, user)
        : await this.findRecordForAdminEdit(id);
    if (user.role === Role.FIELD_AGENT) {
      await this.assertFieldAgentEditable(record);
    }

    this.ensureUploadDir();
    const ext = extname(file.originalname || '') || '.bin';
    const storedFileName = `${id}-${key.replace(/[^a-zA-Z0-9._-]/g, '_')}-${randomUUID()}${ext}`;
    writeFileSync(join(PHYSICAL_UPLOAD_DIR, storedFileName), file.buffer);
    const url = `/api/physical-verifications/files/view/${storedFileName}`;

    return {
      code: HttpStatus.OK,
      message: 'File uploaded successfully',
      data: { key, url },
    };
  }

  async saveFieldAgentSubmission(
    id: string,
    dto: SaveFieldAgentSubmissionDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    if (user.role !== Role.FIELD_AGENT && !isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only field agents or platform staff can save verification details');
    }

    const record =
      user.role === Role.FIELD_AGENT
        ? await this.findOwned(id, user)
        : await this.findRecordForAdminEdit(id);

    if (user.role === Role.FIELD_AGENT) {
      await this.assertFieldAgentEditable(record);
      record.fieldAgentSubmission = this.mergeFieldAgentSubmission(record, dto);
      record.status = 'AGENT_DRAFT';
    } else {
      const preserveStatus = record.status;
      record.fieldAgentSubmission = this.mergeFieldAgentSubmission(record, dto);
      record.status = preserveStatus;
    }

    const saved = await this.repo.save(record);

    if (user.role === Role.FIELD_AGENT) {
      const performerName = await this.resolvePerformerName(user.sub);
      await this.addLog(
        saved.id,
        'AGENT_DRAFT_SAVED',
        `${performerName ?? 'Field agent'} saved verification draft`,
        user.sub,
      );
    } else {
      const performerName = await this.resolvePerformerName(user.sub);
      await this.addLog(
        saved.id,
        'AGENT_DRAFT_SAVED',
        `${performerName ?? 'Super admin'} updated field verification details`,
        user.sub,
      );
    }

    return {
      code: HttpStatus.OK,
      message: 'Verification draft saved successfully',
      data: saved,
    };
  }

  async submitFieldAgentSubmission(
    id: string,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    if (user.role !== Role.FIELD_AGENT) {
      throw new ForbiddenException('Only field agents can submit verification details');
    }

    const record = await this.findOwned(id, user);
    await this.assertFieldAgentEditable(record);

    if (!record.fieldAgentSubmission) {
      throw new BadRequestException('Please save verification details before submitting');
    }

    record.fieldAgentSubmission = {
      ...record.fieldAgentSubmission,
      submittedAt: new Date().toISOString(),
      agentTracking: record.fieldAgentSubmission.agentTracking
        ? {
            ...record.fieldAgentSubmission.agentTracking,
            isDriving: false,
            stoppedAt: new Date().toISOString(),
          }
        : record.fieldAgentSubmission.agentTracking,
    };
    record.status = 'AGENT_SUBMITTED';
    const saved = await this.repo.save(record);

    const performerName = await this.resolvePerformerName(user.sub);
    await this.addLog(
      saved.id,
      'AGENT_SUBMITTED',
      `${performerName ?? 'Field agent'} submitted field verification details`,
      user.sub,
    );

    return {
      code: HttpStatus.OK,
      message: 'Verification details submitted successfully',
      data: saved,
    };
  }

  async updateAgentTracking(
    id: string,
    dto: UpdateAgentTrackingDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    const record = await this.findOwned(id, user);

    if (user.role === Role.FIELD_AGENT) {
      await this.assertFieldAgentEditable(record);
    } else if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Not allowed to update agent tracking');
    }

    const capturedAt = dto.capturedAt ?? new Date().toISOString();
    const point = {
      latitude: String(dto.latitude),
      longitude: String(dto.longitude),
      capturedAt,
    };

    const existing = record.fieldAgentSubmission ?? {
      agentLocation: null,
      agentTracking: null,
      verifyResidential: !!record.applicant?.hasResidentialAddress,
      verifyOffice: !!record.applicant?.hasOfficeAddress,
      residential: null,
      office: null,
    };

    const prevTracking = existing.agentTracking ?? {
      isDriving: false,
      destination: null,
      routeHistory: [],
    };

    const isDriving = dto.isDriving ?? prevTracking.isDriving;
    const destination = dto.destination ?? prevTracking.destination;
    const clientHistory = Array.isArray(dto.routeHistory)
      ? dto.routeHistory.map((p) => ({
          latitude: String(p.latitude),
          longitude: String(p.longitude),
          capturedAt: p.capturedAt,
        }))
      : null;
    const routeHistory = [...(clientHistory?.length ? clientHistory : prevTracking.routeHistory ?? [])];

    if (isDriving || !clientHistory?.length) {
      const last = routeHistory[routeHistory.length - 1];
      const isDuplicate =
        last &&
        last.latitude === point.latitude &&
        last.longitude === point.longitude;
      if (!isDuplicate) {
        routeHistory.push(point);
        if (routeHistory.length > 200) {
          routeHistory.splice(0, routeHistory.length - 200);
        }
      }
    }

    const startedAt =
      isDriving && !prevTracking.isDriving
        ? capturedAt
        : prevTracking.startedAt;
    const stoppedAt =
      !isDriving && prevTracking.isDriving
        ? capturedAt
        : isDriving
          ? undefined
          : prevTracking.stoppedAt;

    const distanceKm =
      dto.distanceKm != null && Number.isFinite(Number(dto.distanceKm))
        ? Math.round(Number(dto.distanceKm) * 100) / 100
        : !isDriving
          ? routeDistanceKm(routeHistory)
          : prevTracking.distanceKm;

    record.fieldAgentSubmission = {
      ...existing,
      agentLocation: point,
      agentTracking: {
        isDriving,
        destination,
        startedAt,
        stoppedAt,
        routeHistory,
        distanceKm: distanceKm != null ? Number(distanceKm) : undefined,
      },
    };

    if (user.role === Role.FIELD_AGENT && record.status === 'AGENT_ASSIGNED') {
      record.status = 'AGENT_DRAFT';
    }

    const saved = await this.repo.save(record);

    return {
      code: HttpStatus.OK,
      message: 'Agent location updated',
      data: saved,
    };
  }

  async approve(
    id: string,
    dto: AdminReviewNoteDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can approve verifications');
    }

    const record = await this.repo.findOne({ where: { id } });
    if (!record) throw new NotFoundException('Physical verification not found');
    if (record.status === 'REPORT_GENERATED') {
      throw new BadRequestException('Completed verifications cannot be approved');
    }
    if (record.status !== 'AGENT_SUBMITTED') {
      throw new BadRequestException('Only submitted agent verifications can be approved');
    }

    record.status = 'APPROVED';
    record.adminReviewNote = dto.note?.trim() || null;
    record.rejectionReason = null;
    const saved = await this.repo.save(record);

    const performerName = await this.resolvePerformerName(user.sub);
    await this.addLog(
      saved.id,
      'APPROVED',
      `${performerName ?? 'Super admin'} approved field agent verification`,
      user.sub,
      { note: dto.note?.trim() || null },
    );

    return {
      code: HttpStatus.OK,
      message: 'Physical verification approved successfully',
      data: saved,
    };
  }

  async reject(
    id: string,
    dto: RejectPhysicalVerificationDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can reject verifications');
    }

    const record = await this.repo.findOne({ where: { id } });
    if (!record) throw new NotFoundException('Physical verification not found');
    if (record.status === 'REPORT_GENERATED') {
      throw new BadRequestException('Completed verifications cannot be rejected');
    }
    if (!['AGENT_SUBMITTED', 'APPROVED'].includes(record.status)) {
      throw new BadRequestException('Only submitted or approved verifications can be rejected');
    }

    record.status = 'REJECTED';
    record.rejectionReason = dto.reason.trim();
    record.adminReviewNote = dto.note?.trim() || null;
    const saved = await this.repo.save(record);

    const performerName = await this.resolvePerformerName(user.sub);
    await this.addLog(
      saved.id,
      'REJECTED',
      `${performerName ?? 'Super admin'} rejected field agent verification: ${dto.reason.trim()}`,
      user.sub,
      { reason: dto.reason.trim(), note: dto.note?.trim() || null },
    );

    return {
      code: HttpStatus.OK,
      message: 'Physical verification rejected successfully',
      data: saved,
    };
  }

  /**
   * System/auto completion after form match ≥ threshold (skips SUPER_ADMIN role check).
   */
  async systemComplete(
    id: string,
    performedByUserId?: string,
    reason = 'Auto-completed after form match threshold',
  ): Promise<PhysicalVerification> {
    const record = await this.repo.findOne({ where: { id } });
    if (!record) throw new NotFoundException('Physical verification not found');
    if (record.status === 'REPORT_GENERATED') return record;

    const visits = await this.visitService.getVisitsForParentId(record.id);
    if (visits.length) {
      await this.visitService.assertAllVisitsApproved(record.id);
    }

    let template: Awaited<
      ReturnType<PhysicalFormTemplateService['resolve']>
    >['data'] = null;
    if (record.physicalVerificationType && record.verificationSubCategory) {
      try {
        const resolved = await this.formTemplateService.resolve(
          record.physicalVerificationType,
          record.verificationSubCategory,
          false,
        );
        template = resolved.data ?? null;
      } catch {
        template = null;
      }
    }

    record.reportPayload = buildPhysicalReport(record, visits, template);
    record.status = 'REPORT_GENERATED';
    record.reportGeneratedAt = new Date();
    const saved = await this.repo.save(record);
    await this.fieldAgentWalletService.creditForPhysicalCompletion(saved, visits);
    await this.addLog(saved.id, 'COMPLETED', reason, performedByUserId);
    this.telephonyService.triggerFinalReportCall(saved.id, performedByUserId);
    await this.misService.ensurePendingForClosedCase(saved).catch(() => undefined);
    return saved;
  }

  async complete(
    id: string,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can complete and generate report');
    }

    const record = await this.repo.findOne({ where: { id } });
    if (!record) throw new NotFoundException('Physical verification not found');
    if (record.status === 'REPORT_GENERATED') {
      return {
        code: HttpStatus.OK,
        message: 'Physical verification already completed',
        data: record,
      };
    }

    const visits = await this.visitService.getVisitsForParentId(record.id);
    if (visits.length) {
      await this.visitService.assertAllVisitsApproved(record.id);
    } else if (!['AGENT_SUBMITTED', 'APPROVED'].includes(record.status)) {
      throw new BadRequestException(
        'Case must be submitted by field agent or approved before completion',
      );
    }

    const saved = await this.systemComplete(
      id,
      user.sub,
      `${(await this.resolvePerformerName(user.sub)) ?? 'Super admin'} completed physical verification and generated report`,
    );

    return {
      code: HttpStatus.OK,
      message: 'Physical verification completed successfully',
      data: saved,
    };
  }

  async updatePriority(
    id: string,
    dto: UpdatePhysicalPriorityDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can update priority');
    }
    const record = await this.repo.findOne({ where: { id } });
    if (!record) throw new NotFoundException('Physical verification not found');
    if (record.status === 'REPORT_GENERATED' || record.status === 'CANCEL') {
      throw new BadRequestException('Priority cannot be changed for closed/cancelled cases');
    }
    record.priority = dto.priority;
    const saved = await this.repo.save(record);
    await this.addLog(
      saved.id,
      'UPDATED',
      `Priority set to ${dto.priority}`,
      user.sub,
      { priority: dto.priority },
    );
    return {
      code: HttpStatus.OK,
      message: 'Priority updated successfully',
      data: saved,
    };
  }

  async updateCaseStatus(
    id: string,
    dto: UpdatePhysicalCaseStatusDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can update case status');
    }
    const record = await this.repo.findOne({ where: { id } });
    if (!record) throw new NotFoundException('Physical verification not found');
    if (record.status === 'REPORT_GENERATED') {
      throw new BadRequestException('Closed cases cannot change status');
    }
    const prev = record.status;
    record.status = dto.status;
    if (dto.status === 'REJECTED' && dto.note?.trim()) {
      record.rejectionReason = dto.note.trim();
    }
    if (dto.status === 'ON_HOLD' || dto.status === 'CANCEL') {
      record.adminReviewNote = dto.note?.trim() || record.adminReviewNote;
    }
    const saved = await this.repo.save(record);
    await this.addLog(
      saved.id,
      'UPDATED',
      `Case status changed from ${prev} to ${dto.status}`,
      user.sub,
      { from: prev, to: dto.status, note: dto.note?.trim() || null },
    );
    return {
      code: HttpStatus.OK,
      message: 'Case status updated successfully',
      data: saved,
    };
  }

  async delete(id: string, user: AuthedUser): Promise<APIResponseInterface<null>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can delete verifications');
    }
    const record = await this.repo.findOne({ where: { id } });
    if (!record) {
      throw new NotFoundException('Physical verification not found');
    }
    await this.repo.remove(record);
    return {
      code: HttpStatus.OK,
      message: 'Physical verification deleted successfully',
      data: null,
    };
  }

  /**
   * Physical-form OCR extract → suggested form for client preview/edit.
   * Uses dedicated /extract-physical-form (not identify/verify KYC OCR).
   */
  async extractPreview(
    file: UploadedFileLike | undefined,
    documentType: string | undefined,
    _user: AuthedUser,
  ): Promise<
    APIResponseInterface<{
      documentType: string;
      confidence: number | null;
      extractedData: Record<string, unknown>;
      suggestedForm: ReturnType<typeof mapOcrToPhysicalForm>;
      rawOcr: Record<string, unknown>;
    }>
  > {
    if (!file?.buffer?.length) throw new BadRequestException('File is required');
    if (file.size > MAX_FILE_SIZE) {
      throw new BadRequestException('File exceeds maximum size of 10MB');
    }
    if (!file.mimetype || !ALLOWED_MIMES.includes(file.mimetype)) {
      throw new BadRequestException('Invalid file type. Use PDF or image (jpg/png/webp).');
    }

    const extracted = await this.ocrService.extractPhysicalForm(file);
    const payload = extracted.data;
    const resolvedType =
      documentType?.trim() ||
      payload?.documentType?.trim() ||
      'Other';

    const suggestedForm = mapOcrToPhysicalForm(
      {
        ...(payload?.raw ?? {}),
        suggestedForm: payload?.suggestedForm,
        extractedData: payload?.extractedData,
        documentType: resolvedType,
      },
      {
        fileName: file.originalname,
        documentType: resolvedType,
      },
    );

    return {
      code: HttpStatus.OK,
      message: 'Document extracted. Review suggested form before saving.',
      data: {
        documentType: resolvedType,
        confidence: payload?.confidence ?? null,
        extractedData: (payload?.extractedData ?? {}) as Record<string, unknown>,
        suggestedForm,
        rawOcr: (payload?.raw ?? {}) as Record<string, unknown>,
      },
    };
  }

  /**
   * Create draft from reviewed form, optionally submit + auto-assign nearby agents.
   */
  async createFromExtract(
    dto: UpsertPhysicalVerificationDto,
    user: AuthedUser,
    options?: { submitAndAssign?: boolean },
  ): Promise<
    APIResponseInterface<{
      record: PhysicalVerification;
      assignment?: Awaited<
        ReturnType<PhysicalVerificationAutoAssignService['autoAssignVisitsForParent']>
      >;
    }>
  > {
    const created = await this.create(dto, user);
    const record = created.data;
    if (!record) {
      throw new BadRequestException('Failed to create physical verification from extract');
    }
    if (!options?.submitAndAssign) {
      return {
        code: HttpStatus.CREATED,
        message: 'Draft created from extracted document. Review and submit when ready.',
        data: { record },
      };
    }

    const submitted = await this.submit(record.id, user);
    const refreshed = await this.getById(record.id, user);
    const assignment = submitted.assignment ?? {
      assigned: [],
      skipped: [],
      candidates: [],
    };
    return {
      code: HttpStatus.OK,
      message: assignment.assigned.length
        ? `Case submitted and auto-assigned to ${assignment.assigned
            .map((a) => a.agentName)
            .join(', ')}`
        : 'Case submitted. No available field agent for auto-assign — Super Admin can assign manually.',
      data: {
        record: refreshed.data ?? submitted.data!,
        assignment,
      },
    };
  }

  async submitAndAutoAssign(
    id: string,
    user: AuthedUser,
  ): Promise<
    APIResponseInterface<{
      record: PhysicalVerification;
      assignment: Awaited<
        ReturnType<PhysicalVerificationAutoAssignService['autoAssignVisitsForParent']>
      >;
    }>
  > {
    const submitted = await this.submit(id, user);
    const refreshed = await this.getById(id, user);
    const assignment = submitted.assignment ?? {
      assigned: [],
      skipped: [],
      candidates: [],
    };
    return {
      code: HttpStatus.OK,
      message: assignment.assigned.length
        ? `Submitted and auto-assigned (${assignment.assigned.length} visit(s))`
        : 'Submitted. Auto-assign found no available agents — Super Admin can assign manually.',
      data: { record: refreshed.data ?? submitted.data!, assignment },
    };
  }

  async reAutoAssignParent(
    id: string,
    user: AuthedUser,
  ): Promise<
    APIResponseInterface<{
      record: PhysicalVerification;
      assignment: Awaited<
        ReturnType<PhysicalVerificationAutoAssignService['autoAssignVisitsForParent']>
      >;
    }>
  > {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can re-auto-assign');
    }
    const parent = await this.repo.findOne({ where: { id } });
    if (!parent) throw new NotFoundException('Physical verification not found');
    if (parent.status === 'REPORT_GENERATED') {
      throw new BadRequestException('Completed verifications cannot be modified');
    }

    const assignment = await this.autoAssignService.autoAssignVisitsForParent(
      parent,
      user,
      { force: true },
    );
    if (assignment.assigned.length) {
      await this.addLog(
        id,
        'AUTO_ASSIGNED',
        `Re-auto-assigned ${assignment.assigned.length} visit(s): ${assignment.assigned
          .map((a) => a.agentName)
          .join(', ')}`,
        user.sub,
        { assigned: assignment.assigned },
      );
    }
    if (assignment.skipped.length) {
      await this.addLog(
        id,
        'AUTO_ASSIGN_SKIPPED',
        `Re-auto-assign skipped: ${assignment.skipped.map((s) => s.reason).join('; ')}`,
        user.sub,
        { skipped: assignment.skipped },
      );
    }

    const refreshed = await this.getById(id, user);
    return {
      code: HttpStatus.OK,
      message: assignment.assigned.length
        ? `Auto-assigned ${assignment.assigned.length} visit(s)`
        : 'No eligible agent — visits left for manual assign',
      data: { record: refreshed.data ?? parent, assignment },
    };
  }

  async reAutoAssignVisit(
    visitId: string,
    user: AuthedUser,
  ): Promise<
    APIResponseInterface<{
      visit: PhysicalVerificationVisit;
      assignment: Awaited<
        ReturnType<PhysicalVerificationAutoAssignService['autoAssignSingleVisit']>
      >;
    }>
  > {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can re-auto-assign');
    }
    const assignment = await this.autoAssignService.autoAssignSingleVisit(
      visitId,
      user,
      { force: true },
    );
    const visit = await this.visitService.getVisitById(visitId, user);
    if (assignment.assigned.length) {
      await this.addLog(
        visit.data!.physicalVerificationId,
        'AUTO_ASSIGNED',
        `Re-auto-assigned visit to ${assignment.assigned[0].agentName}`,
        user.sub,
        { assigned: assignment.assigned, visitId },
      );
    }
    return {
      code: HttpStatus.OK,
      message: assignment.assigned.length
        ? `Auto-assigned to ${assignment.assigned[0].agentName}`
        : assignment.skipped[0]?.reason || 'No eligible agent',
      data: { visit: visit.data!, assignment },
    };
  }

  async declineVisitAndRequeue(
    visitId: string,
    user: AuthedUser,
  ): Promise<
    APIResponseInterface<PhysicalVerificationVisit> & {
      requeue?: Awaited<
        ReturnType<PhysicalVerificationAutoAssignService['requeueAfterDecline']>
      >;
    }
  > {
    const declined = await this.visitService.declineVisitAssignment(visitId, user);
    const declinedAgentUserId = declined.declinedAgentUserId;
    if (!declinedAgentUserId || !declined.data) {
      return declined;
    }

    // System actor for requeue so assignVisitAgentSystem is allowed
    const systemActor: AuthedUser = {
      role: Role.SUPER_ADMIN,
      sub: user.sub,
    };
    const requeue = await this.autoAssignService.requeueAfterDecline(
      visitId,
      declinedAgentUserId,
      systemActor,
    );

    if (requeue.assigned.length) {
      await this.addLog(
        declined.data.physicalVerificationId,
        'AUTO_ASSIGNED',
        `Re-auto-assigned after decline to ${requeue.assigned[0].agentName}`,
        user.sub,
        { assigned: requeue.assigned, visitId, previousAgentUserId: declinedAgentUserId },
      );
    } else if (requeue.skipped.length) {
      await this.addLog(
        declined.data.physicalVerificationId,
        'AUTO_ASSIGN_SKIPPED',
        `After decline: ${requeue.skipped[0].reason}`,
        user.sub,
        { skipped: requeue.skipped, visitId },
      );
    }

    const refreshed = await this.visitService.getVisitById(visitId, {
      role: Role.SUPER_ADMIN,
      sub: user.sub,
    });

    return {
      code: HttpStatus.OK,
      message: requeue.assigned.length
        ? 'Visit declined — reassigned to next available agent'
        : 'Visit declined — awaiting manual assign',
      data: refreshed.data ?? declined.data,
      requeue,
    };
  }
}
