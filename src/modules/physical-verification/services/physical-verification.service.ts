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
import { In, Repository } from 'typeorm';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { UserAssignedClient } from '../../user/entities/user-assigned-client.entity';
import { join, extname } from 'path';
import { randomUUID } from 'crypto';
import {
  PhysicalVerification,
  PhysicalVerificationMode,
  modeNeedsAddress,
  modeNeedsDocuments,
} from '../entities/physical-verification.entity';
import { PhysicalLog, PhysicalLogAction } from '../entities/physical-log.entity';
import {
  CheckPhysicalDuplicateDto,
  CompletePhysicalVerificationDto,
  ReviewPhysicalDocumentDto,
  SetPhysicalFinalStatusDto,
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
  DocumentVerificationForm,
} from '../interfaces/physical-verification.interface';
import type { FieldAgentSubmission } from '../interfaces/field-agent-submission.interface';
import type { PhysicalFormAnswers } from '../interfaces/physical-form-template.interface';
import { buildPhysicalReport } from '../helpers/build-report.helper';
import {
  buildAnswerRows,
  generateFormStatement,
  missingRequiredLabels,
  type StatementContext,
} from '../helpers/physical-form-statement.helper';
import { generateCaseReportStatement } from '../helpers/case-report-statement.helper';
import { scoreFormAnswers } from '../helpers/physical-form-score.helper';
import type { PhysicalFormTemplate } from '../entities/physical-form-template.entity';
import type {
  GenerateStatementDto,
  SaveDocumentFormDto,
  SaveStatementDto,
} from '../dto/physical-form-template.dto';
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
import {
  addressDedupeKey,
  addressHasContent,
  buildAddressLabelMap,
  partyAddresses,
  roleLabel,
  syncLegacyAddressFields,
} from '../helpers/party-addresses.helper';
import { isAutoAssignEligible } from '../helpers/visit-workflow.helper';
import type { PhysicalPartyRole } from '../interfaces/physical-verification.interface';
import {
  bucketNeedsFieldMode,
  bucketStatuses,
  countBuckets,
  type PhysicalBucketKey,
} from '../helpers/physical-buckets.helper';
import { PhysicalNotifyService } from './physical-notify.service';
import { PermissionsService } from '../../../common/services/permissions.service';

type AuthedUser = { role: Role; clientId?: string; sub?: string };

export type PhysicalDuplicateCase = {
  id: string;
  requestNumber: string | null;
  customerName: string | null;
  mobile: string | null;
  product: string | null;
  verificationMode: PhysicalVerificationMode;
  status: PhysicalVerificationStatus;
  finalStatus: string | null;
  clientName: string | null;
  createdAt: Date;
  submittedAt: Date | null;
  reportGeneratedAt: Date | null;
  sameAddress: boolean;
  matchReasons: { kind: 'ADDRESS' | 'MOBILE' | 'EMAIL'; text: string }[];
  matchedAddresses: { label: string; customerName: string; address: string }[];
};

const normalizeCustomerName = (v?: string | null): string =>
  (v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** Last 10 digits, so `+91 98765 43210` and `9876543210` compare equal. */
const normalizeMobile = (v?: string | null): string => (v ?? '').replace(/\D/g, '').slice(-10);

const normalizeEmail = (v?: string | null): string => (v ?? '').trim().toLowerCase();

/** Primary + secondary mobiles (10 digits) and emails (lowercase) of a party. */
const partyContacts = (party: Partial<PhysicalPartyDetails> | null | undefined) => ({
  mobiles: new Set(
    [party?.primaryMobile, party?.mobile, party?.secondaryMobile, party?.alternateNumber]
      .map(normalizeMobile)
      .filter((m) => m.length === 10),
  ),
  emails: new Set(
    [party?.email, party?.secondaryEmail].map(normalizeEmail).filter((e) => e.includes('@')),
  ),
});

const formatAddressText = (a: {
  businessName?: string;
  flatPlotNo?: string;
  buildingName?: string;
  address?: string;
  landmark?: string;
  city?: string;
  state?: string;
  pincode?: string;
}): string =>
  [
    a.businessName,
    a.flatPlotNo || (!a.buildingName ? a.address : ''),
    a.buildingName,
    a.landmark,
    a.city,
    a.state,
    a.pincode,
  ]
    .map((p) => p?.trim())
    .filter(Boolean)
    .join(', ');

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
    private readonly notify: PhysicalNotifyService,
    private readonly permissions: PermissionsService,
  ) {}

  /**
   * Drafts belong to whoever created them: staff (other than Super Admin) only see a draft
   * they or their subordinates created. Returns false when the viewer can see no drafts at all.
   */
  private async applyDraftVisibility(
    qb: { andWhere: (sql: string, params?: Record<string, unknown>) => unknown },
    user: AuthedUser,
  ): Promise<void> {
    if (!isPlatformStaff(user.role) || this.hierarchy.isSuperAdmin(user)) return;
    const ids = (await this.hierarchy.getAccessibleUserIds(user as any)) ?? [];
    if (!ids.length) {
      qb.andWhere(`pv.status <> 'DRAFT'`);
      return;
    }
    qb.andWhere(`(pv.status <> 'DRAFT' OR pv.created_by_user_id IN (:...draftOwnerIds))`, {
      draftOwnerIds: ids,
    });
  }

  private async assertDraftVisible(record: PhysicalVerification, user: AuthedUser): Promise<void> {
    if (record.status !== 'DRAFT') return;
    if (!isPlatformStaff(user.role) || this.hierarchy.isSuperAdmin(user)) return;
    const ids = (await this.hierarchy.getAccessibleUserIds(user as any)) ?? [];
    if (!record.createdByUserId || !ids.includes(record.createdByUserId)) {
      throw new NotFoundException('Physical verification not found');
    }
  }

  private normalizeOptional(value?: string | null): string | null {
    if (value == null) return null;
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
  }

  private mergeParty(
    base: PhysicalPartyDetails | null | undefined,
    dto: Partial<PhysicalPartyDetails> | undefined,
    role: PhysicalPartyRole,
  ): PhysicalPartyDetails {
    const current = base ?? emptyParty();
    if (!dto) {
      return syncLegacyAddressFields(
        {
          ...current,
          residential: normalizeAddress(current.residential),
          office: normalizeAddress(current.office),
        },
        role,
        normalizeAddress,
      );
    }
    const merged = this.mergePartyFields(current, dto);
    // Callers that still send only residential / office (OCR import, older clients) replace the list.
    const sentLegacyOnly =
      dto.addresses === undefined &&
      (dto.residential !== undefined ||
        dto.office !== undefined ||
        dto.hasResidentialAddress !== undefined ||
        dto.hasOfficeAddress !== undefined);
    if (sentLegacyOnly) delete merged.addresses;
    return syncLegacyAddressFields(merged, role, normalizeAddress);
  }

  private mergePartyFields(
    current: PhysicalPartyDetails,
    dto: Partial<PhysicalPartyDetails>,
  ): PhysicalPartyDetails {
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

    const verificationMode: PhysicalVerificationMode =
      dto.verificationMode ?? existing?.verificationMode ?? 'FIELD_AND_DOCUMENT';
    const needsAddress = modeNeedsAddress(verificationMode);
    const needsDocuments = modeNeedsDocuments(verificationMode);
    const stripAddresses = (party: PhysicalPartyDetails): PhysicalPartyDetails =>
      needsAddress
        ? party
        : {
            ...party,
            hasResidentialAddress: false,
            hasOfficeAddress: false,
            residential: emptyParty().residential,
            office: emptyParty().office,
            addresses: [],
          };

    const applicant = this.mergeParty(existing?.applicant, applicantDto, 'APPLICANT');
    const coApplicant = dto.hasCoApplicant
      ? this.mergeParty(
          existing?.coApplicant ?? emptyParty(),
          {
            ...(dto.coApplicant as any),
            // Request number & product are shared once at case level.
            agreementNumber: '',
            product: '',
          },
          'CO_APPLICANT',
        )
      : emptyParty();

    const validKeys = new Set<string>();
    if (needsAddress) {
      for (const a of partyAddresses(applicant, 'APPLICANT')) validKeys.add(a.key);
      if (dto.hasCoApplicant) {
        for (const a of partyAddresses(coApplicant, 'CO_APPLICANT')) validKeys.add(a.key);
      }
    }
    // Remarks / documents bound to a removed address fall back to case level.
    const keepKey = (key?: string | null) => {
      const k = (key ?? '').trim();
      return k && validKeys.has(k) ? k : null;
    };

    const selections = Array.isArray(dto.verificationSelections)
      ? dto.verificationSelections
          .map((s) => ({
            verificationTypeId: (s.verificationTypeId || '').trim(),
            verificationSubCategoryId: (s.verificationSubCategoryId || '').trim(),
            quantity: Math.max(1, Math.floor(Number(s.quantity) || 1)),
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
                quantity: 1,
              },
            ]
          : existing?.verificationSelections ?? null,
      fiType: this.normalizeOptional(fiType),
      verificationMode,
      applicant: stripAddresses(applicant),
      hasCoApplicant: !!dto.hasCoApplicant,
      coApplicant: dto.hasCoApplicant ? stripAddresses(coApplicant) : emptyParty(),
      completeRemarks: (() => {
        if (Array.isArray(dto.completeRemarks)) {
          return dto.completeRemarks
            .map((r) => ({
              title: (r.title ?? '').trim(),
              remark: (r.remark ?? '').trim(),
              addressKey: keepKey(r.addressKey),
            }))
            .filter((r) => r.title || r.remark);
        }
        return (existing?.completeRemarks ?? []).map((r) => ({
          ...r,
          addressKey: keepKey(r.addressKey),
        }));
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
      // Field-only cases keep just the documents attached to an address.
      documentTypeVerifications: (dto.documentTypeVerifications
        ? this.carryDocumentReviews(
            dto.documentTypeVerifications as DocumentTypeVerification[],
            existing?.documentTypeVerifications ?? [],
          )
        : existing?.documentTypeVerifications ?? []
      )
        .map((d) => ({ ...d, addressKey: keepKey(d.addressKey) }))
        .filter((d) => needsDocuments || !!d.addressKey) as DocumentTypeVerification[],
      // Priority only changes when Super Admin sends it explicitly.
      priority: dto.priority ?? existing?.priority ?? 'MEDIUM',
      product,
      agreementNumber: requestNumber,
    };
  }

  /**
   * Keep an existing review and sampler verification form only when the same document
   * (type + key + file) is resent unchanged.
   */
  private carryDocumentReviews(
    incoming: DocumentTypeVerification[],
    existing: DocumentTypeVerification[],
  ): DocumentTypeVerification[] {
    const sig = (d: DocumentTypeVerification) =>
      [d.documentType, d.documentPrimaryKey, d.fileUrl ?? ''].map((v) => (v ?? '').trim()).join('|');
    const reviewed = new Map(
      existing.filter((d) => d.reviewStatus || d.verificationForm).map((d) => [sig(d), d]),
    );
    return incoming.map((d) => {
      const prev = reviewed.get(sig(d));
      const base: DocumentTypeVerification = {
        documentType: d.documentType ?? '',
        documentPrimaryKey: d.documentPrimaryKey ?? '',
        remark: d.remark ?? '',
        fileName: d.fileName ?? '',
        fileUrl: d.fileUrl,
        addressKey: d.addressKey ?? null,
      };
      if (!prev) return base;
      return {
        ...base,
        ...(prev.reviewStatus
          ? {
              reviewStatus: prev.reviewStatus,
              reviewNote: prev.reviewNote ?? null,
              reviewedByUserId: prev.reviewedByUserId ?? null,
              reviewedByName: prev.reviewedByName ?? null,
              reviewedAt: prev.reviewedAt ?? null,
            }
          : {}),
        verificationForm: prev.verificationForm ?? null,
      };
    });
  }

  private hasDocumentContent(d: DocumentTypeVerification | null | undefined): boolean {
    return !!(d?.documentType?.trim() || d?.fileUrl?.trim() || d?.fileName?.trim());
  }

  /** Throws unless every document on a document-mode case has been verified (approved or rejected). */
  private assertDocumentsVerified(record: PhysicalVerification): void {
    if (!modeNeedsDocuments(record.verificationMode)) return;
    const docs = (record.documentTypeVerifications ?? []).filter((d) => this.hasDocumentContent(d));
    if (!docs.length) return;
    const pending = docs.filter((d) => d.reviewStatus !== 'APPROVED' && d.reviewStatus !== 'REJECTED').length;
    if (pending) {
      throw new BadRequestException(
        `${pending} document(s) still need to be approved or rejected before the report can be generated.`,
      );
    }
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
      await this.assertDraftVisible(record, user);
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
      await this.applyDraftVisibility(qb, user);
    } else {
      qb.andWhere('pv.client_id = :clientId', { clientId: user.clientId });
    }

    if (query.bucket) {
      this.applyBucket(qb, query.bucket);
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
    const lastActions = await this.lastUserActions(list.map((r) => r.id));
    return {
      code: HttpStatus.OK,
      message: 'Physical verifications fetched successfully',
      data: list.map((r) => Object.assign(r, { lastAction: lastActions.get(r.id) ?? null })),
      pagination: { total, page, pagePerRecord: limit },
    };
  }

  /** Latest log entry performed by a user (not the system) for each case. */
  private async lastUserActions(
    ids: string[],
  ): Promise<Map<string, { action: string; by: string | null; userId: string | null; at: Date }>> {
    const out = new Map<string, { action: string; by: string | null; userId: string | null; at: Date }>();
    if (!ids.length) return out;
    const logs = await this.logRepo
      .createQueryBuilder('l')
      .select(['l.id', 'l.physicalVerificationId', 'l.action', 'l.performedByName', 'l.performedByUserId', 'l.createdAt'])
      .where('l.physicalVerificationId IN (:...ids)', { ids })
      .andWhere('l.performedByUserId IS NOT NULL')
      .andWhere(
        `l.created_at = (SELECT MAX(l2.created_at) FROM physical_logs l2
          WHERE l2.physical_verification_id = l.physical_verification_id
            AND l2.performed_by_user_id IS NOT NULL)`,
      )
      .getMany();
    for (const log of logs) {
      if (out.has(log.physicalVerificationId)) continue;
      out.set(log.physicalVerificationId, {
        action: log.action,
        by: log.performedByName,
        userId: log.performedByUserId,
        at: log.createdAt,
      });
    }
    return out;
  }

  private applyBucket(
    qb: { andWhere: (sql: string, params?: Record<string, unknown>) => unknown },
    bucket: PhysicalBucketKey,
  ): void {
    qb.andWhere('pv.status IN (:...bucketStatuses)', { bucketStatuses: bucketStatuses(bucket) });
    if (bucketNeedsFieldMode(bucket)) {
      qb.andWhere(`pv.verification_mode <> 'DOCUMENT'`);
    }
  }

  private async assertFieldAgentEditable(record: PhysicalVerification): Promise<void> {
    if (record.status === 'REPORT_GENERATED') {
      throw new BadRequestException('This verification case is completed');
    }
    if (!['AGENT_ASSIGNED', 'AGENT_DRAFT'].includes(record.status)) {
      throw new BadRequestException('Field agent submission is locked for this case');
    }
  }

  private async findRecordForAdminEdit(id: string, user: AuthedUser): Promise<PhysicalVerification> {
    const record = await this.findOwned(id, user);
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
      buckets: Record<PhysicalBucketKey, number>;
    }>
  > {
    const qb = this.repo
      .createQueryBuilder('pv')
      .select('pv.status', 'status')
      .addSelect('pv.verification_mode', 'mode')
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
            buckets: countBuckets([]),
          },
        };
      }
      await this.applyDraftVisibility(qb, user);
    } else {
      qb.where('pv.client_id = :clientId', { clientId: user.clientId });
    }

    const rawRows = await qb
      .groupBy('pv.status')
      .addGroupBy('pv.verification_mode')
      .getRawMany<{ status: PhysicalVerificationStatus; mode: string | null; count: string }>();
    const rows = rawRows.map((r) => ({ ...r, count: Number(r.count) || 0 }));

    const byStatus = new Map<PhysicalVerificationStatus, number>();
    for (const r of rows) byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + r.count);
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
        buckets: countBuckets(rows),
      },
    };
  }

  async create(
    dto: UpsertPhysicalVerificationDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    let clientId: string;
    if (isPlatformStaff(user.role)) {
      const resolved = dto.clientId?.trim() || user.clientId;
      if (!resolved) {
        throw new BadRequestException('Client is required');
      }
      clientId = resolved;
      await this.hierarchy.assertCanAccessPhysicalClient(user, clientId);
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
      createdByUserId: user.sub ?? null,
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

  /**
   * Similar cases of the same client: any applicant / co-applicant mobile or email in common,
   * or the same customer (name, mobile or email) at an address that would be visited as the
   * same place (same `addressDedupeKey`).
   */
  async findDuplicates(
    dto: CheckPhysicalDuplicateDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalDuplicateCase[]>> {
    const empty = { code: HttpStatus.OK, message: 'No duplicate cases found', data: [] };
    if (user.role === Role.FIELD_AGENT) {
      throw new ForbiddenException('Field agents cannot create physical verifications');
    }

    let clientId = isPlatformStaff(user.role) ? dto.clientId?.trim() || user.clientId : user.clientId;
    if (!clientId && dto.excludeId) {
      clientId = (await this.repo.findOne({ where: { id: dto.excludeId }, select: ['id', 'clientId'] }))
        ?.clientId;
    }
    if (!clientId) return empty;

    const parties: { role: PhysicalPartyRole; party: PhysicalPartyDetails }[] = [
      { role: 'APPLICANT', party: this.mergeParty(null, dto.applicant as any, 'APPLICANT') },
    ];
    if (dto.hasCoApplicant && dto.coApplicant) {
      parties.push({
        role: 'CO_APPLICANT',
        party: this.mergeParty(null, dto.coApplicant as any, 'CO_APPLICANT'),
      });
    }

    const incoming = parties.map(({ role, party }) => ({
      name: normalizeCustomerName(party.customerName),
      ...partyContacts(party),
      keys: new Set(partyAddresses(party, role).filter(addressHasContent).map(addressDedupeKey)),
    }));
    const names = [...new Set(incoming.filter((p) => p.keys.size).map((p) => p.name).filter(Boolean))];
    const mobiles = [...new Set(incoming.flatMap((p) => [...p.mobiles]))];
    const emails = [...new Set(incoming.flatMap((p) => [...p.emails]))];
    if (!names.length && !mobiles.length && !emails.length) return empty;

    const qb = this.repo
      .createQueryBuilder('pv')
      .leftJoinAndSelect('pv.client', 'client')
      .where('pv.client_id = :dupClientId', { dupClientId: clientId })
      .andWhere(`pv.status NOT IN ('CANCEL', 'FAILED')`)
      .orderBy('pv.createdAt', 'DESC')
      .take(100);
    const json = (col: string, field: string) => `JSON_UNQUOTE(JSON_EXTRACT(pv.${col}, '$.${field}'))`;
    const identity: string[] = [];
    if (names.length) identity.push('LOWER(TRIM(pv.customer_name)) IN (:...dupNames)');
    for (const col of ['applicant', 'co_applicant']) {
      if (mobiles.length) {
        for (const f of ['primaryMobile', 'secondaryMobile']) {
          identity.push(`RIGHT(${json(col, f)}, 10) IN (:...dupMobiles)`);
        }
      }
      if (emails.length) {
        for (const f of ['email', 'secondaryEmail']) {
          identity.push(`LOWER(TRIM(${json(col, f)})) IN (:...dupEmails)`);
        }
      }
    }
    if (mobiles.length) identity.push('RIGHT(pv.mobile, 10) IN (:...dupMobiles)');
    qb.andWhere(`(${identity.join(' OR ')})`, {
      dupNames: names,
      dupMobiles: mobiles,
      dupEmails: emails,
    });
    if (dto.excludeId) qb.andWhere('pv.id <> :dupExcludeId', { dupExcludeId: dto.excludeId });

    if (isPlatformStaff(user.role)) {
      const allowed = await this.hierarchy.applyPhysicalHierarchyFilter(qb as any, 'pv', user, clientId);
      if (!allowed) return empty;
      await this.applyDraftVisibility(qb, user);
    } else if (clientId !== user.clientId) {
      return empty;
    }

    const candidates = await qb.getMany();
    const matches: PhysicalDuplicateCase[] = [];
    for (const record of candidates) {
      const labels = buildAddressLabelMap(record);
      const existingParties: { role: PhysicalPartyRole; party: PhysicalPartyDetails | null }[] = [
        { role: 'APPLICANT', party: record.applicant },
      ];
      if (record.hasCoApplicant) existingParties.push({ role: 'CO_APPLICANT', party: record.coApplicant });

      const matchedAddresses: PhysicalDuplicateCase['matchedAddresses'] = [];
      const matchReasons: PhysicalDuplicateCase['matchReasons'] = [];
      const seen = new Set<string>();
      const seenContacts = new Set<string>();
      for (const { role, party } of existingParties) {
        if (!party) continue;
        const name = normalizeCustomerName(party.customerName);
        const contacts = partyContacts(party);
        const who = `${roleLabel(role)}${party.customerName?.trim() ? ` (${party.customerName.trim()})` : ''}`;
        for (const p of incoming) {
          for (const m of p.mobiles) {
            if (contacts.mobiles.has(m) && !seenContacts.has(`M:${m}`)) {
              seenContacts.add(`M:${m}`);
              matchReasons.push({ kind: 'MOBILE', text: `Mobile ${m} · ${who}` });
            }
          }
          for (const e of p.emails) {
            if (contacts.emails.has(e) && !seenContacts.has(`E:${e}`)) {
              seenContacts.add(`E:${e}`);
              matchReasons.push({ kind: 'EMAIL', text: `Email ${e} · ${who}` });
            }
          }
        }
        const sameCustomer = incoming.filter(
          (p) =>
            (name && p.name === name) ||
            [...p.mobiles].some((m) => contacts.mobiles.has(m)) ||
            [...p.emails].some((e) => contacts.emails.has(e)),
        );
        if (!sameCustomer.length) continue;
        for (const address of partyAddresses(party, role)) {
          const key = addressDedupeKey(address);
          if (seen.has(key) || !sameCustomer.some((p) => p.keys.has(key))) continue;
          seen.add(key);
          matchedAddresses.push({
            label: labels.get(address.key) ?? roleLabel(role),
            customerName: party.customerName?.trim() || '',
            address: formatAddressText(address),
          });
        }
      }
      if (matchedAddresses.length) {
        matchReasons.unshift({ kind: 'ADDRESS', text: 'Same customer at the same address' });
      }
      if (!matchReasons.length) continue;

      matches.push({
        id: record.id,
        requestNumber: record.agreementNumber,
        customerName: record.customerName,
        mobile: record.mobile,
        product: record.product,
        verificationMode: record.verificationMode,
        status: record.status,
        finalStatus: record.finalStatus,
        clientName:
          record.client?.bankVendorName?.trim() || record.client?.companyName?.trim() || null,
        createdAt: record.createdAt,
        submittedAt: record.submittedAt,
        reportGeneratedAt: record.reportGeneratedAt,
        sameAddress: matchedAddresses.length > 0,
        matchReasons,
        matchedAddresses,
      });
    }

    // Same address first; newest first within each group (candidates are already newest first).
    const sorted = [...matches.filter((m) => m.sameAddress), ...matches.filter((m) => !m.sameAddress)].slice(0, 15);
    return {
      code: HttpStatus.OK,
      message: sorted.length
        ? `${sorted.length} similar case(s) found for this customer`
        : 'No duplicate cases found',
      data: sorted,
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
    if (!isPlatformStaff(user.role) && record.status !== 'DRAFT') {
      return this.updateDocumentsAfterSubmit(record, dto, user);
    }
    if (
      dto.verificationMode &&
      dto.verificationMode !== record.verificationMode &&
      record.status !== 'DRAFT'
    ) {
      throw new BadRequestException(
        'Verification mode can only be changed while the case is a draft',
      );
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

  /**
   * After submission the client may only correct documents (e.g. ones the sampler rejected).
   * Applicant / address data is locked because field visits were already built from it.
   */
  private async updateDocumentsAfterSubmit(
    record: PhysicalVerification,
    dto: UpsertPhysicalVerificationDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    if (['CANCEL', 'FAILED'].includes(record.status)) {
      throw new BadRequestException('This request is closed and can no longer be edited');
    }
    if (!dto.documentTypeVerifications) {
      throw new BadRequestException(
        'This request has been submitted. Only documents can be corrected now.',
      );
    }
    const fields = this.mapDtoToFields(
      {
        documentTypeVerifications: dto.documentTypeVerifications,
        hasCoApplicant: record.hasCoApplicant,
        verificationMode: record.verificationMode,
      } as UpsertPhysicalVerificationDto,
      record,
    );
    record.documentTypeVerifications = fields.documentTypeVerifications ?? [];
    const saved = await this.repo.save(record);
    await this.addLog(
      saved.id,
      'UPDATED',
      'Client updated documents after submission (applicant and address details are locked)',
      user.sub,
      { documentCount: saved.documentTypeVerifications?.length ?? 0 },
    );
    return {
      code: HttpStatus.OK,
      message: 'Documents updated. Applicant and address details are locked after submission.',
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
    const noAssignment = { assigned: [], skipped: [], candidates: [] };
    if (record.status === 'REPORT_GENERATED') {
      throw new BadRequestException('Verification is already completed');
    }
    if (record.status !== 'DRAFT') {
      // Re-submitting regenerates visits, so it is only safe before any agent is assigned.
      const existingVisits = await this.visitService.getVisitsForParentId(record.id);
      const anyAssigned =
        !!record.assignedFieldAgentUserId ||
        existingVisits.some((v) => !!v.assignedFieldAgentUserId);
      if (!['IN_PROGRESS', 'ON_HOLD'].includes(record.status) || anyAssigned) {
        throw new BadRequestException(
          'This request is already submitted and in progress. Move it back to Initiate (draft) to resubmit.',
        );
      }
      if (!isPlatformStaff(user.role) && record.status === 'IN_PROGRESS') {
        return {
          code: HttpStatus.OK,
          message: 'Request already submitted',
          data: { ...record, visits: existingVisits } as PhysicalVerification & {
            visits: PhysicalVerificationVisit[];
          },
          assignment: noAssignment,
        };
      }
    }

    if (!modeNeedsAddress(record.verificationMode)) {
      const hasDocument = (record.documentTypeVerifications ?? []).some(
        (d) => d?.documentType?.trim() || d?.fileUrl?.trim(),
      );
      if (!hasDocument) {
        throw new BadRequestException(
          'Add at least one document for document verification',
        );
      }
    }

    const fromStatus = record.status;
    const transitioned = await this.transitionToSubmitted(record.id, fromStatus);
    if (!transitioned) {
      const current = await this.repo.findOne({ where: { id: record.id } });
      return {
        code: HttpStatus.OK,
        message: 'Request already submitted',
        data: {
          ...(current ?? record),
          visits: await this.visitService.getVisitsForParentId(record.id),
        } as PhysicalVerification & { visits: PhysicalVerificationVisit[] },
        assignment: noAssignment,
      };
    }
    const firstSubmit = fromStatus === 'DRAFT';
    const submittedRecord = (await this.repo.findOne({ where: { id: record.id } })) ?? record;
    await this.telephonyService.publishStatusChange(submittedRecord, fromStatus, 'IN_PROGRESS', user.sub);

    if (!modeNeedsAddress(record.verificationMode)) {
      const savedDoc = submittedRecord;
      await this.visitService.deleteVisitsForParent(savedDoc.id);
      await this.addLog(
        savedDoc.id,
        'SUBMITTED',
        'Case submitted for document verification (no field visit)',
        user.sub,
        { verificationMode: savedDoc.verificationMode },
      );
      if (firstSubmit) await this.notify.caseSubmitted(savedDoc);
      await this.notify.caseChanged(savedDoc);
      return {
        code: HttpStatus.OK,
        message: 'Submitted for document verification',
        data: { ...savedDoc, visits: [] } as PhysicalVerification & {
          visits: PhysicalVerificationVisit[];
        },
        assignment: noAssignment,
      };
    }

    const saved = submittedRecord;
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
    const autoEligible = isAutoAssignEligible(parentForAssign, withVisits.length);
    const assignment = autoEligible
      ? await this.autoAssignService.autoAssignVisitsForParent(parentForAssign, user)
      : { assigned: [], skipped: [], candidates: [] };
    if (!autoEligible) {
      await this.addLog(
        saved.id,
        'AUTO_ASSIGN_SKIPPED',
        parentForAssign.verificationMode !== 'FIELD'
          ? `Manual assignment: ${withVisits.length} visit(s) on a ${parentForAssign.verificationMode === 'FIELD_AND_DOCUMENT' ? 'field and document' : 'document'} case`
          : `Manual assignment: ${withVisits.length} unique addresses (auto-assign runs only for a single address)`,
        user.sub,
        { visitCount: withVisits.length, verificationMode: parentForAssign.verificationMode },
      );
    }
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
    if (firstSubmit) await this.notify.caseSubmitted(finalRecord ?? saved);
    await this.notify.caseChanged(finalRecord ?? saved);

    const message = assignment.assigned.length
      ? `Submitted and auto-assigned ${assignment.assigned.length} visit(s)`
      : !autoEligible
        ? `Submitted with ${withVisits.length} field visit(s). Assign field agents from the case details page.`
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

  /** Atomic status move so concurrent / double submits cannot both build visits. */
  private async transitionToSubmitted(id: string, fromStatus: PhysicalVerificationStatus): Promise<boolean> {
    const set: Record<string, unknown> = { status: 'IN_PROGRESS' };
    if (fromStatus === 'DRAFT') set.submittedAt = () => 'CURRENT_TIMESTAMP';
    const result = await this.repo
      .createQueryBuilder()
      .update(PhysicalVerification)
      .set(set as any)
      .where('id = :id AND status = :fromStatus', { id, fromStatus })
      .execute();
    return (result.affected ?? 0) > 0;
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
    if (!modeNeedsAddress(record.verificationMode)) {
      throw new BadRequestException(
        'Document verification cases do not need a field agent',
      );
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
        : await this.findRecordForAdminEdit(id, user);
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
        : await this.findRecordForAdminEdit(id, user);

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

    const record = await this.findOwned(id, user);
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

    const record = await this.findOwned(id, user);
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
    this.assertDocumentsVerified(record);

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

    // Only the automatic path reaches here without a final status: every visit matched the
    // expected answers, so the outcome is Positive by System.
    if (!record.finalStatus) {
      record.finalStatus = 'POSITIVE';
      record.finalStatusRemark = 'All questionnaire answers matched the expected answers';
      record.finalStatusByUserId = null;
      record.finalStatusByName = 'System';
      record.finalStatusAt = new Date();
      await this.addLog(record.id, 'FINAL_STATUS_SET', 'Final status set to POSITIVE by System', null, {
        from: null,
        to: 'POSITIVE',
        remark: record.finalStatusRemark,
        automatic: true,
      });
    }

    // Automatic completion has no sampler to write it, so the system composes the statement.
    if (!record.reportStatement?.text?.trim()) {
      record.reportStatement = {
        text: generateCaseReportStatement(record, visits).text,
        generatedAt: new Date().toISOString(),
        generatedByUserId: null,
        generatedByName: 'System',
        edited: false,
      };
    }
    record.reportPayload = buildPhysicalReport(record, visits, template);
    record.status = 'REPORT_GENERATED';
    record.reportGeneratedAt = new Date();
    const saved = await this.repo.save(record);
    await this.fieldAgentWalletService.creditForPhysicalCompletion(saved, visits);
    await this.addLog(saved.id, 'COMPLETED', reason, performedByUserId);
    await this.misService.ensurePendingForClosedCase(saved).catch(() => undefined);
    await this.notify.caseChanged(saved);
    return saved;
  }

  /**
   * Re-open a closed case: back to Sampler Review so it can be edited and closed again.
   * Allowed for super admins, platform users with access to the case (Verification / Final report edit)
   * and the client admin of the case's client. A comment is required; each re-open is logged.
   */
  async reopen(
    id: string,
    user: AuthedUser,
    comment: string | undefined,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    const isClientAdmin = user.role === Role.CLIENT_ADMIN;
    if (!isPlatformStaff(user.role) && !isClientAdmin) {
      throw new ForbiddenException('Only client admins and platform staff can re-open a case');
    }
    if (user.role === Role.INTERNAL_USER) {
      const allowed =
        !!user.sub &&
        ((await this.permissions.userHasPermission(user.sub, user.role, 'VERIFICATION', ['EDIT'])) ||
          (await this.permissions.userHasPermission(user.sub, user.role, 'PV_FINAL_REPORT', ['EDIT'])));
      if (!allowed) throw new ForbiddenException('You need edit access to verifications to re-open a case');
    }
    const text = comment?.trim();
    if (!text) throw new BadRequestException('Add a comment explaining why the case is re-opened');
    if (text.length > 2000) throw new BadRequestException('Comment is too long (max 2000 characters)');

    const record = await this.findOwned(id, user);
    if (record.status !== 'REPORT_GENERATED') {
      throw new BadRequestException('Only closed cases can be re-opened');
    }

    const previousClosedAt = record.reportGeneratedAt ?? null;
    record.status = 'IN_PROGRESS';
    record.reportGeneratedAt = null;
    const saved = await this.repo.save(record);

    const performerName = (await this.resolvePerformerName(user.sub)) ?? (isClientAdmin ? 'Client admin' : 'Sampler');
    const mis = await this.misService.holdForReopenedCase(saved, performerName, text).catch(() => null);
    await this.addLog(saved.id, 'REOPENED', `${performerName} re-opened the case: ${text}`, user.sub, {
      comment: text,
      side: isClientAdmin ? 'CLIENT' : 'PLATFORM',
      from: 'REPORT_GENERATED',
      to: 'IN_PROGRESS',
      previousClosedAt,
      finalStatus: saved.finalStatus ?? null,
      mis,
    });
    await this.notify.caseChanged(saved);
    return {
      code: HttpStatus.OK,
      message: 'Case re-opened — it is back in Sampler Review',
      data: saved,
    };
  }

  /** Close / re-open history of a case, newest first (visible to everyone who can open the case). */
  async reopenHistory(id: string, user: AuthedUser): Promise<APIResponseInterface<PhysicalLog[]>> {
    await this.findOwned(id, user);
    const logs = await this.logRepo.find({
      where: { physicalVerificationId: id, action: In(['REOPENED', 'COMPLETED']) as any },
      order: { createdAt: 'DESC' },
    });
    return { code: HttpStatus.OK, message: 'Re-open history fetched', data: logs };
  }

  private async loadForReportStatement(id: string, user: AuthedUser): Promise<PhysicalVerification> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can write the report statement');
    }
    const record = await this.findOwned(id, user);
    if (['DRAFT', 'CANCEL', 'FAILED'].includes(record.status)) {
      throw new BadRequestException('The report statement can be written only on submitted, open cases');
    }
    if (record.status === 'REPORT_GENERATED') {
      throw new BadRequestException('The report is already generated; re-open the case to change the statement');
    }
    return record;
  }

  /** Composes one statement for the whole case from the visits, documents and outcome. */
  async generateReportStatement(
    id: string,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    const record = await this.loadForReportStatement(id, user);
    const visits = await this.visitService.getVisitsForParentId(record.id);
    const performerName = await this.resolvePerformerName(user.sub);
    const generated = generateCaseReportStatement(record, visits);
    record.reportStatement = {
      text: generated.text,
      generatedAt: new Date().toISOString(),
      generatedByUserId: user.sub ?? null,
      generatedByName: performerName,
      edited: false,
    };
    const saved = await this.repo.save(record);
    await this.addLog(
      saved.id,
      'STATEMENT_GENERATED',
      `${performerName ?? 'Sampler'} generated the report verification statement`,
      user.sub,
      { scope: 'REPORT', outcome: generated.outcome },
    );
    return { code: HttpStatus.OK, message: 'Statement generated', data: saved };
  }

  async saveReportStatement(
    id: string,
    dto: SaveStatementDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    const text = dto.text?.trim();
    if (!text) throw new BadRequestException('The statement cannot be empty');
    const record = await this.loadForReportStatement(id, user);
    const performerName = await this.resolvePerformerName(user.sub);
    const hadStatement = !!record.reportStatement?.text?.trim();
    record.reportStatement = {
      text,
      generatedAt: new Date().toISOString(),
      generatedByUserId: user.sub ?? null,
      generatedByName: performerName,
      edited: true,
    };
    const saved = await this.repo.save(record);
    await this.addLog(
      saved.id,
      'STATEMENT_UPDATED',
      hadStatement
        ? `${performerName ?? 'Sampler'} edited the report verification statement`
        : `${performerName ?? 'Sampler'} wrote the report verification statement`,
      user.sub,
      { scope: 'REPORT' },
    );
    return { code: HttpStatus.OK, message: 'Statement saved', data: saved };
  }

  /** Final outcome of the case. Can be changed until the report is generated; history is logged. */
  async setFinalStatus(
    id: string,
    dto: SetPhysicalFinalStatusDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can set the final status');
    }
    const record = await this.findOwned(id, user);
    if (['DRAFT', 'CANCEL', 'FAILED'].includes(record.status)) {
      throw new BadRequestException('Final status can be set only on submitted, open cases');
    }
    if (record.status === 'REPORT_GENERATED') {
      throw new BadRequestException('The report is already generated; the final status is locked');
    }
    await this.applyFinalStatus(record, dto.finalStatus, dto.remark, user);
    const saved = await this.repo.save(record);
    return {
      code: HttpStatus.OK,
      message: `Final status set to ${dto.finalStatus}`,
      data: saved,
    };
  }

  private async applyFinalStatus(
    record: PhysicalVerification,
    finalStatus: SetPhysicalFinalStatusDto['finalStatus'],
    remark: string | undefined | null,
    user: AuthedUser,
  ): Promise<void> {
    const previous = record.finalStatus;
    const cleanRemark = remark?.trim() || null;
    if (previous === finalStatus && (record.finalStatusRemark ?? null) === cleanRemark) return;
    const performerName = await this.resolvePerformerName(user.sub);
    record.finalStatus = finalStatus;
    record.finalStatusRemark = cleanRemark;
    record.finalStatusByUserId = user.sub ?? null;
    record.finalStatusByName = performerName;
    record.finalStatusAt = new Date();
    await this.addLog(
      record.id,
      'FINAL_STATUS_SET',
      previous
        ? `${performerName ?? 'Sampler'} changed final status from ${previous} to ${finalStatus}`
        : `${performerName ?? 'Sampler'} set final status to ${finalStatus}`,
      user.sub,
      { from: previous ?? null, to: finalStatus, remark: cleanRemark },
    );
  }

  async complete(
    id: string,
    user: AuthedUser,
    dto: CompletePhysicalVerificationDto = {},
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can complete and generate report');
    }

    const record = await this.findOwned(id, user);
    if (!record) throw new NotFoundException('Physical verification not found');
    if (record.status === 'REPORT_GENERATED') {
      return {
        code: HttpStatus.OK,
        message: 'Physical verification already completed',
        data: record,
      };
    }
    if (!record.reportStatement?.text?.trim()) {
      throw new BadRequestException(
        'Generate or write the verification statement before generating the report',
      );
    }
    if (!dto.finalStatus && !record.finalStatus) {
      throw new BadRequestException(
        'Select the final status (Positive, Negative or Refer) before generating the report',
      );
    }

    const visits = await this.visitService.getVisitsForParentId(record.id);
    if (!modeNeedsAddress(record.verificationMode)) {
      if (!['IN_PROGRESS', 'APPROVED'].includes(record.status)) {
        throw new BadRequestException(
          'Document verification can be completed only after the case is submitted',
        );
      }
    } else if (visits.length) {
      await this.visitService.assertAllVisitsApproved(record.id);
    } else if (!['AGENT_SUBMITTED', 'APPROVED'].includes(record.status)) {
      throw new BadRequestException(
        'Case must be submitted by field agent or approved before completion',
      );
    }
    this.assertDocumentsVerified(record);

    if (dto.finalStatus) {
      await this.applyFinalStatus(record, dto.finalStatus, dto.remark, user);
      await this.repo.save(record);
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

  /**
   * Team Leader / sampler overview within the viewer's hierarchy:
   * bucket counts per client, per sampler (via assigned clients) and visit counts per field agent.
   */
  async teamOverview(user: AuthedUser): Promise<
    APIResponseInterface<{
      clients: { clientId: string; clientName: string; total: number; buckets: Record<PhysicalBucketKey, number> }[];
      samplers: {
        userId: string;
        name: string;
        clientIds: string[];
        total: number;
        buckets: Record<PhysicalBucketKey, number>;
      }[];
      agents: {
        userId: string;
        name: string;
        assigned: number;
        inField: number;
        submitted: number;
        approved: number;
        revisit: number;
        completed: number;
      }[];
    }>
  > {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can view the team overview');
    }

    const qb = this.repo
      .createQueryBuilder('pv')
      .leftJoin('pv.client', 'client')
      .select('pv.client_id', 'clientId')
      .addSelect('MAX(COALESCE(client.bank_vendor_name, client.company_name))', 'clientName')
      .addSelect('pv.status', 'status')
      .addSelect('pv.verification_mode', 'mode')
      .addSelect('COUNT(*)', 'count');
    const allowed = await this.hierarchy.applyPhysicalHierarchyFilter(qb as any, 'pv', user);
    const empty = { clients: [], samplers: [], agents: [] };
    if (!allowed) {
      return { code: HttpStatus.OK, message: 'Team overview fetched', data: empty };
    }
    await this.applyDraftVisibility(qb, user);
    const raw = await qb
      .groupBy('pv.client_id')
      .addGroupBy('pv.status')
      .addGroupBy('pv.verification_mode')
      .getRawMany<{ clientId: string; clientName: string | null; status: string; mode: string | null; count: string }>();

    const rowsByClient = new Map<string, { name: string; rows: { status: string; mode: string | null; count: number }[] }>();
    for (const r of raw) {
      const entry = rowsByClient.get(r.clientId) ?? { name: r.clientName?.trim() || 'Client', rows: [] };
      entry.rows.push({ status: r.status, mode: r.mode, count: Number(r.count) || 0 });
      rowsByClient.set(r.clientId, entry);
    }
    const clients = [...rowsByClient.entries()]
      .map(([clientId, e]) => ({
        clientId,
        clientName: e.name,
        total: e.rows.reduce((a, b) => a + b.count, 0),
        buckets: countBuckets(e.rows),
      }))
      .sort((a, b) => a.clientName.localeCompare(b.clientName));

    const accessibleIds = await this.hierarchy.getAccessibleUserIds(user as any);
    const assignedRepo = this.repo.manager.getRepository(UserAssignedClient);
    const assignments = await assignedRepo.find({
      where: accessibleIds ? { userId: In(accessibleIds.length ? accessibleIds : ['__none__']) } : {},
      select: ['userId', 'clientId'],
    });
    const clientsBySampler = new Map<string, string[]>();
    for (const a of assignments) {
      clientsBySampler.set(a.userId, [...(clientsBySampler.get(a.userId) ?? []), a.clientId]);
    }
    const samplerUsers = clientsBySampler.size
      ? await this.userRepo.find({
          where: { id: In([...clientsBySampler.keys()]) },
          select: ['id', 'fullName', 'email', 'role'],
        })
      : [];
    const samplers = samplerUsers
      .filter((u) => isPlatformStaff(u.role))
      .map((u) => {
        const ids = [...new Set(clientsBySampler.get(u.id) ?? [])];
        const rows = ids.flatMap((cid) => rowsByClient.get(cid)?.rows ?? []);
        return {
          userId: u.id,
          name: u.fullName?.trim() || u.email,
          clientIds: ids,
          total: rows.reduce((a, b) => a + b.count, 0),
          buckets: countBuckets(rows),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const agentWhere = accessibleIds
      ? { role: Role.FIELD_AGENT, id: In(accessibleIds.length ? accessibleIds : ['__none__']) }
      : { role: Role.FIELD_AGENT };
    const agentUsers = await this.userRepo.find({
      where: agentWhere as any,
      select: ['id', 'fullName', 'email'],
    });
    const agentCounts = agentUsers.length
      ? await this.repo.manager
          .getRepository(PhysicalVerificationVisit)
          .createQueryBuilder('v')
          .select('v.assigned_field_agent_user_id', 'agentId')
          .addSelect('v.status', 'status')
          .addSelect('COUNT(*)', 'count')
          .where('v.assigned_field_agent_user_id IN (:...agentIds)', { agentIds: agentUsers.map((a) => a.id) })
          .groupBy('v.assigned_field_agent_user_id')
          .addGroupBy('v.status')
          .getRawMany<{ agentId: string; status: string; count: string }>()
      : [];
    const agents = agentUsers
      .map((a) => {
        const mine = agentCounts.filter((c) => c.agentId === a.id);
        const n = (...statuses: string[]) =>
          mine.filter((c) => statuses.includes(c.status)).reduce((s, c) => s + (Number(c.count) || 0), 0);
        return {
          userId: a.id,
          name: a.fullName?.trim() || a.email,
          assigned: n('IN_PROGRESS', 'ASSIGNED', 'AGENT_ASSIGNED'),
          inField: n('AGENT_DRAFT'),
          submitted: n('AGENT_SUBMITTED'),
          approved: n('APPROVED'),
          revisit: n('REJECTED'),
          completed: n('REPORT_GENERATED'),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      code: HttpStatus.OK,
      message: 'Team overview fetched',
      data: { clients, samplers, agents },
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
    const record = await this.findOwned(id, user);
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
    const record = await this.findOwned(id, user);
    if (record.status === 'REPORT_GENERATED') {
      throw new BadRequestException('Closed cases cannot change status');
    }
    if (
      !modeNeedsAddress(record.verificationMode) &&
      ['AGENT_ASSIGNED', 'AGENT_SUBMITTED'].includes(dto.status)
    ) {
      throw new BadRequestException(
        'Document verification cases have no field agent, so On Field / Report Draft cannot be set',
      );
    }
    if (dto.status === 'REPORT_GENERATED') {
      const canReport =
        !!user.sub &&
        (await this.permissions.userHasPermission(user.sub, user.role, 'PV_FINAL_REPORT', ['EDIT']));
      if (!canReport) {
        throw new ForbiddenException('You do not have permission to generate the final report');
      }
      return this.complete(id, user);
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
      'STATUS_CHANGED',
      `Case status changed from ${prev} to ${dto.status}`,
      user.sub,
      { from: prev, to: dto.status, note: dto.note?.trim() || null },
    );
    await this.notify.caseChanged(saved);
    return {
      code: HttpStatus.OK,
      message: 'Case status updated successfully',
      data: saved,
    };
  }

  async reviewDocument(
    id: string,
    index: number,
    dto: ReviewPhysicalDocumentDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can review documents');
    }
    const record = await this.findOwned(id, user);
    if (!modeNeedsDocuments(record.verificationMode)) {
      throw new BadRequestException('This case has no document verification');
    }
    if (['DRAFT', 'REPORT_GENERATED', 'CANCEL'].includes(record.status)) {
      throw new BadRequestException('Documents can be reviewed only on submitted, open cases');
    }
    const docs = [...(record.documentTypeVerifications ?? [])];
    if (!Number.isInteger(index) || index < 0 || index >= docs.length) {
      throw new NotFoundException('Document not found');
    }
    const note = dto.note?.trim() || null;
    if (!note) {
      throw new BadRequestException(
        dto.status === 'REJECTED'
          ? 'Please give a reason when rejecting a document'
          : 'Please add a remark when approving a document',
      );
    }
    if (
      !docs[index].verificationForm &&
      (await this.formTemplateService.findDocumentTemplate(this.casePairs(record), docs[index].documentType))
    ) {
      throw new BadRequestException('Fill and submit the verification form before approving or rejecting this document');
    }
    const performerName = await this.resolvePerformerName(user.sub);
    const reviewedAt = new Date().toISOString();
    docs[index] = {
      ...docs[index],
      reviewStatus: dto.status,
      reviewNote: note,
      reviewedByUserId: user.sub ?? null,
      reviewedByName: performerName,
      reviewedAt,
    };
    record.documentTypeVerifications = docs;
    const saved = await this.repo.save(record);

    const label = docs[index].documentType?.trim() || `Document ${index + 1}`;
    await this.addLog(
      saved.id,
      dto.status === 'APPROVED' ? 'DOCUMENT_APPROVED' : 'DOCUMENT_REJECTED',
      `${performerName ?? 'Sampler'} ${dto.status === 'APPROVED' ? 'approved' : 'rejected'} ${label}${note ? `: ${note}` : ''}`,
      user.sub,
      { index, documentType: label, status: dto.status, note },
    );
    await this.notify.documentReviewed(saved, docs[index], dto.status, note, reviewedAt);
    await this.notify.caseChanged(saved);

    return {
      code: HttpStatus.OK,
      message: dto.status === 'APPROVED' ? 'Document approved' : 'Document rejected',
      data: saved,
    };
  }

  // ------------------------------------------------------------ document verification forms

  /** Case type/sub pairs in priority order: primary pair first, then billing selections. */
  private casePairs(record: PhysicalVerification): { type: string; sub: string }[] {
    const pairs = [
      { type: record.physicalVerificationType ?? '', sub: record.verificationSubCategory ?? record.fiType ?? '' },
      ...(record.verificationSelections ?? []).map((s) => ({
        type: s.verificationTypeId,
        sub: s.verificationSubCategoryId,
      })),
    ];
    const seen = new Set<string>();
    return pairs.filter((p) => {
      const key = `${p.type}|${p.sub}`;
      if (!p.type || !p.sub || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  private documentStatementContext(
    record: PhysicalVerification,
    doc: DocumentTypeVerification,
    reviewerName: string | null,
  ): StatementContext {
    return {
      subject: 'DOCUMENT',
      requestNumber: record.agreementNumber || record.applicant?.agreementNumber || null,
      applicantName: record.applicant?.customerName || record.customerName || null,
      coApplicantName: record.hasCoApplicant ? record.coApplicant?.customerName || null : null,
      documentType: doc.documentType || null,
      documentNumber: doc.documentPrimaryKey || null,
      reviewerName,
      date: new Date(),
    };
  }

  private async loadDocumentForEdit(
    id: string,
    index: number,
    user: AuthedUser,
  ): Promise<{ record: PhysicalVerification; docs: DocumentTypeVerification[] }> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can fill document verification forms');
    }
    const record = await this.findOwned(id, user);
    if (!modeNeedsDocuments(record.verificationMode)) {
      throw new BadRequestException('This case has no document verification');
    }
    if (['DRAFT', 'REPORT_GENERATED', 'CANCEL'].includes(record.status)) {
      throw new BadRequestException('Document forms can be changed only on submitted, open cases');
    }
    const docs = [...(record.documentTypeVerifications ?? [])];
    if (!Number.isInteger(index) || index < 0 || index >= docs.length) {
      throw new NotFoundException('Document not found');
    }
    return { record, docs };
  }

  private async requireDocumentTemplate(
    record: PhysicalVerification,
    doc: DocumentTypeVerification,
  ): Promise<PhysicalFormTemplate> {
    const template = await this.formTemplateService.findDocumentTemplate(
      this.casePairs(record),
      doc.documentType,
    );
    if (!template) {
      throw new BadRequestException(
        'No active form is set up in the form builder for this verification type and sub category',
      );
    }
    return template;
  }

  private buildDocumentForm(
    template: PhysicalFormTemplate,
    answers: PhysicalFormAnswers,
    previous: DocumentVerificationForm | null | undefined,
    user: AuthedUser,
    performerName: string | null,
  ): DocumentVerificationForm {
    const score = scoreFormAnswers(template.sections, answers);
    return {
      templateId: template.id,
      templateName: template.name,
      answers,
      answerRows: buildAnswerRows(template.sections, answers),
      matchPercent: score.total ? score.percent : null,
      statement: previous?.templateId === template.id ? previous.statement ?? null : null,
      savedAt: new Date().toISOString(),
      savedByUserId: user.sub ?? null,
      savedByName: performerName,
    };
  }

  /** Document form (from the form builder) per document index; null when none is configured. */
  async getDocumentForms(
    id: string,
    user: AuthedUser,
  ): Promise<APIResponseInterface<{ index: number; template: PhysicalFormTemplate | null }[]>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can view document verification forms');
    }
    const record = await this.findOwned(id, user);
    const pairs = this.casePairs(record);
    const data = await Promise.all(
      (record.documentTypeVerifications ?? []).map(async (doc, index) => ({
        index,
        template: this.hasDocumentContent(doc)
          ? await this.formTemplateService.findDocumentTemplate(pairs, doc.documentType)
          : null,
      })),
    );
    return { code: HttpStatus.OK, message: 'Document forms resolved', data };
  }

  async saveDocumentForm(
    id: string,
    index: number,
    dto: SaveDocumentFormDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    const { record, docs } = await this.loadDocumentForEdit(id, index, user);
    const template = await this.requireDocumentTemplate(record, docs[index]);
    const missing = missingRequiredLabels(template.sections, dto.answers ?? {});
    if (missing.length) {
      throw new BadRequestException(`Fill the required fields first: ${missing.join(', ')}`);
    }
    const performerName = await this.resolvePerformerName(user.sub);
    docs[index] = {
      ...docs[index],
      verificationForm: this.buildDocumentForm(
        template,
        dto.answers ?? {},
        docs[index].verificationForm,
        user,
        performerName,
      ),
    };
    record.documentTypeVerifications = docs;
    const saved = await this.repo.save(record);
    const label = docs[index].documentType?.trim() || `Document ${index + 1}`;
    await this.addLog(
      saved.id,
      'DOCUMENT_FORM_SAVED',
      `${performerName ?? 'Sampler'} submitted the verification form for ${label}`,
      user.sub,
      { index, documentType: label, templateId: template.id },
    );
    return { code: HttpStatus.OK, message: 'Verification form saved', data: saved };
  }

  async generateDocumentStatement(
    id: string,
    index: number,
    dto: GenerateStatementDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    const { record, docs } = await this.loadDocumentForEdit(id, index, user);
    const doc = docs[index];
    const template = await this.requireDocumentTemplate(record, doc);
    const answers = dto.answers ?? doc.verificationForm?.answers ?? {};
    const missing = missingRequiredLabels(template.sections, answers);
    if (missing.length) {
      throw new BadRequestException(`Fill the required fields first: ${missing.join(', ')}`);
    }
    const performerName = await this.resolvePerformerName(user.sub);
    const form = this.buildDocumentForm(template, answers, doc.verificationForm, user, performerName);
    const generated = generateFormStatement(
      template,
      answers,
      this.documentStatementContext(record, doc, performerName),
    );
    form.statement = {
      text: generated.text,
      generatedAt: new Date().toISOString(),
      generatedByUserId: user.sub ?? null,
      generatedByName: performerName,
      edited: false,
    };
    docs[index] = { ...doc, verificationForm: form };
    record.documentTypeVerifications = docs;
    const saved = await this.repo.save(record);
    const label = doc.documentType?.trim() || `Document ${index + 1}`;
    await this.addLog(
      saved.id,
      'STATEMENT_GENERATED',
      `${performerName ?? 'Sampler'} generated the verification statement for ${label}`,
      user.sub,
      { index, documentType: label, outcome: generated.outcome, matchPercent: generated.matchPercent },
    );
    return { code: HttpStatus.OK, message: 'Statement generated', data: saved };
  }

  async saveDocumentStatement(
    id: string,
    index: number,
    dto: SaveStatementDto,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerification>> {
    const { record, docs } = await this.loadDocumentForEdit(id, index, user);
    const form = docs[index].verificationForm;
    if (!form) {
      throw new BadRequestException('Fill the verification form and generate the statement first');
    }
    const performerName = await this.resolvePerformerName(user.sub);
    docs[index] = {
      ...docs[index],
      verificationForm: {
        ...form,
        statement: {
          text: dto.text.trim(),
          generatedAt: new Date().toISOString(),
          generatedByUserId: user.sub ?? null,
          generatedByName: performerName,
          edited: true,
        },
      },
    };
    record.documentTypeVerifications = docs;
    const saved = await this.repo.save(record);
    const label = docs[index].documentType?.trim() || `Document ${index + 1}`;
    await this.addLog(
      saved.id,
      'STATEMENT_UPDATED',
      `${performerName ?? 'Sampler'} edited the verification statement for ${label}`,
      user.sub,
      { index, documentType: label },
    );
    return { code: HttpStatus.OK, message: 'Statement saved', data: saved };
  }

  async delete(id: string, user: AuthedUser): Promise<APIResponseInterface<null>> {
    if (!isPlatformStaff(user.role)) {
      throw new ForbiddenException('Only platform staff can delete verifications');
    }
    const record = await this.findOwned(id, user);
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
        : submitted.message,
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
        : submitted.message,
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
    if (!modeNeedsAddress(parent.verificationMode)) {
      throw new BadRequestException(
        'Document verification cases do not need a field agent',
      );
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

    const parent = await this.repo.findOne({ where: { id: declined.data.physicalVerificationId } });
    const siblingCount = parent
      ? (await this.visitService.getVisitsForParentId(parent.id)).length
      : 0;
    if (!parent || !isAutoAssignEligible(parent, siblingCount)) {
      await this.addLog(
        declined.data.physicalVerificationId,
        'AUTO_ASSIGN_SKIPPED',
        'Visit declined — waiting for manual assignment',
        user.sub,
        { visitId, previousAgentUserId: declinedAgentUserId },
      );
      return { ...declined, message: 'Visit declined — awaiting manual assign' };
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
