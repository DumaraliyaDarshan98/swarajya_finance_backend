import {
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { In, Repository } from 'typeorm';
import {
  PhysicalMisActivity,
  PhysicalMisBillingLine,
  PhysicalMisStatus,
  PhysicalVerificationMis,
} from '../entities/physical-verification-mis.entity';
import { PhysicalVerification } from '../entities/physical-verification.entity';
import { ClientBillingConfig } from '../../billing/entities/client-billing-config.entity';
import { PhysicalVerificationType } from '../../physical-masters/entities/physical-verification-type.entity';
import { PhysicalVerificationSubCategory } from '../../physical-masters/entities/physical-verification-sub-category.entity';
import { User } from '../../user/entities/user.entity';
import { UserAssignedClient } from '../../user/entities/user-assigned-client.entity';
import { Role } from '../../../common/enums/role.enum';
import { NotificationService } from '../../notification/services/notification.service';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { ReportingHierarchyService } from '../../../common/services/reporting-hierarchy.service';
import { PermissionsService } from '../../../common/services/permissions.service';
import { buildAddressLabelMap } from '../helpers/party-addresses.helper';

type AuthedUser = { sub: string; role: string; clientId?: string };
type NotifyIcon = 'info' | 'success' | 'warning' | 'danger' | 'primary';

export type MisLineEdit = { unitRate?: number; quantity?: number; amount?: number };

export type MisDocumentSummary = {
  total: number;
  groups: {
    key: string;
    label: string;
    count: number;
    documents: { documentType: string; fileName: string | null; fileUrl: string | null; reviewStatus: string }[];
  }[];
};

/** Statuses the platform side may edit (anything not final and not invoiced). */
const PLATFORM_EDITABLE: PhysicalMisStatus[] = ['PENDING', 'ACCEPTED', 'REJECTED'];

@Injectable()
export class PhysicalVerificationMisService {
  private readonly logger = new Logger(PhysicalVerificationMisService.name);

  constructor(
    @InjectRepository(PhysicalVerificationMis)
    private readonly misRepo: Repository<PhysicalVerificationMis>,
    @InjectRepository(PhysicalVerification)
    private readonly physicalRepo: Repository<PhysicalVerification>,
    @InjectRepository(ClientBillingConfig)
    private readonly billingCfgRepo: Repository<ClientBillingConfig>,
    @InjectRepository(PhysicalVerificationType)
    private readonly typeRepo: Repository<PhysicalVerificationType>,
    @InjectRepository(PhysicalVerificationSubCategory)
    private readonly subRepo: Repository<PhysicalVerificationSubCategory>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(UserAssignedClient)
    private readonly assignedClientRepo: Repository<UserAssignedClient>,
    private readonly notificationService: NotificationService,
    private readonly hierarchy: ReportingHierarchyService,
    private readonly permissions: PermissionsService,
  ) {}

  /** Create PENDING MIS when a physical case is closed (REPORT_GENERATED). */
  async ensurePendingForClosedCase(
    physical: PhysicalVerification,
  ): Promise<PhysicalVerificationMis | null> {
    if (!physical?.id || !physical.clientId) return null;
    if (physical.status !== 'REPORT_GENERATED') return null;

    const existing = await this.misRepo.findOne({
      where: { physicalVerificationId: physical.id },
    });
    if (existing) {
      if (existing.invoiceId || existing.status !== 'PENDING') return existing;
      return this.recalculateAfterReclose(existing, physical);
    }

    const billingPreview = await this.buildBillingPreview(physical);
    const row = this.misRepo.create({
      clientId: physical.clientId,
      physicalVerificationId: physical.id,
      status: 'PENDING',
      billingPreview,
      rejectReason: null,
      decidedByUserId: null,
      decidedAt: null,
      activity: [
        this.entry({
          action: 'CREATED',
          side: 'SYSTEM',
          byUserId: null,
          byName: null,
          message: 'MIS created when the case was closed.',
          statusAfter: 'PENDING',
        }),
      ],
    });
    const saved = await this.misRepo.save(row);
    const ref = physical.agreementNumber || physical.customerName || physical.id;
    await this.notifyClientAdmins(
      physical.clientId,
      'MIS ready for review',
      `Physical case ${ref} is closed. Please approve or reject the MIS billing item.`,
      'warning',
    );
    await this.notifyPlatform(
      physical.clientId,
      'New physical MIS pending',
      `Client MIS pending for case ${ref}.`,
      'info',
    );
    return saved;
  }

  /**
   * A closed case was re-opened: a not-yet-invoiced MIS goes back to Pending so it cannot be
   * billed while the case is open. Returns what happened, for the case log.
   */
  async holdForReopenedCase(
    physical: PhysicalVerification,
    byName: string,
    comment: string,
  ): Promise<{ misId: string; action: 'HELD' | 'ALREADY_INVOICED' | 'UNCHANGED' } | null> {
    const row = await this.misRepo.findOne({ where: { physicalVerificationId: physical.id } });
    if (!row) return null;
    if (row.invoiceId) return { misId: row.id, action: 'ALREADY_INVOICED' };
    if (row.status === 'REJECTION_CONFIRMED') return { misId: row.id, action: 'UNCHANGED' };
    const before = row.status;
    row.status = 'PENDING';
    row.decidedByUserId = null;
    row.decidedAt = null;
    row.rejectReason = null;
    row.activity = [
      ...(row.activity ?? []),
      this.entry({
        action: 'EDITED',
        side: 'SYSTEM',
        byUserId: null,
        byName: null,
        message: `Case re-opened by ${byName}: ${comment}. Billing will be recalculated when the case is closed again.`,
        statusBefore: before,
        statusAfter: 'PENDING',
      }),
    ];
    await this.misRepo.save(row);
    return { misId: row.id, action: 'HELD' };
  }

  private async recalculateAfterReclose(
    row: PhysicalVerificationMis,
    physical: PhysicalVerification,
  ): Promise<PhysicalVerificationMis> {
    row.billingPreview = await this.buildBillingPreview(physical);
    row.activity = [
      ...(row.activity ?? []),
      this.entry({
        action: 'EDITED',
        side: 'SYSTEM',
        byUserId: null,
        byName: null,
        message: `Case closed again. Billing recalculated (new total ${this.formatMoney(this.total(row.billingPreview))}).`,
        statusBefore: 'PENDING',
        statusAfter: 'PENDING',
      }),
    ];
    const saved = await this.misRepo.save(row);
    const ref = physical.agreementNumber || physical.customerName || physical.id;
    await this.notifyClientAdmins(
      physical.clientId,
      'MIS ready for review',
      `Re-opened case ${ref} is closed again. Please review and approve the MIS.`,
      'warning',
    );
    return saved;
  }

  /** The client may decide on a case-based MIS only while its case is closed. */
  private async assertCaseClosed(row: PhysicalVerificationMis): Promise<void> {
    if (!row.physicalVerificationId) return;
    const pv = await this.physicalRepo.findOne({
      where: { id: row.physicalVerificationId },
      select: ['id', 'status'],
    });
    if (pv && pv.status !== 'REPORT_GENERATED') {
      throw new BadRequestException('This case was re-opened. You can approve or reject the MIS after it is closed again.');
    }
  }

  private async buildBillingPreview(physical: PhysicalVerification) {
    const cfg = await this.billingCfgRepo.findOne({
      where: { clientId: physical.clientId },
    });
    const priceMap = new Map<string, number>();
    for (const p of cfg?.verificationPrices ?? []) {
      priceMap.set(
        `${p.verificationTypeId}::${p.verificationSubCategoryId}`,
        Number(p.amount) || 0,
      );
    }

    const selections: { verificationTypeId: string; verificationSubCategoryId: string; quantity?: number }[] =
      physical.verificationSelections?.length
        ? physical.verificationSelections
        : physical.physicalVerificationType && physical.verificationSubCategory
          ? [
              {
                verificationTypeId: physical.physicalVerificationType,
                verificationSubCategoryId: physical.verificationSubCategory,
              },
            ]
          : [];

    const typeIds = [...new Set(selections.map((s) => s.verificationTypeId))];
    const subIds = [
      ...new Set(selections.map((s) => s.verificationSubCategoryId)),
    ];
    const types = typeIds.length
      ? await this.typeRepo.find({ where: { id: In(typeIds) } })
      : [];
    const subs = subIds.length
      ? await this.subRepo.find({ where: { id: In(subIds) } })
      : [];
    const typeName = new Map(types.map((t) => [t.id, t.name]));
    const subName = new Map(subs.map((s) => [s.id, s.name]));

    return selections.map((s): PhysicalMisBillingLine => {
      const unitRate = priceMap.get(
        `${s.verificationTypeId}::${s.verificationSubCategoryId}`,
      ) ?? 0;
      const quantity = this.quantity(s.quantity);
      return {
        verificationTypeId: s.verificationTypeId,
        verificationSubCategoryId: s.verificationSubCategoryId,
        verificationTypeName:
          typeName.get(s.verificationTypeId) || s.verificationTypeId,
        verificationSubCategoryName:
          subName.get(s.verificationSubCategoryId) ||
          s.verificationSubCategoryId,
        unitRate,
        quantity,
        amount: this.round(unitRate * quantity),
      };
    });
  }

  /** Uploaded documents of a case, grouped by party address (case-level documents last). */
  private documentSummary(pv: PhysicalVerification): MisDocumentSummary {
    const labels = buildAddressLabelMap(pv);
    const groups = new Map<string, MisDocumentSummary['groups'][number]>();
    let total = 0;
    for (const doc of pv.documentTypeVerifications ?? []) {
      if (!doc?.fileUrl && !doc?.fileName?.trim()) continue;
      total += 1;
      const key = doc.addressKey && labels.has(doc.addressKey) ? doc.addressKey : '';
      if (!groups.has(key)) {
        groups.set(key, {
          key: key || 'CASE',
          label: key ? labels.get(key)! : 'Case level (not linked to an address)',
          count: 0,
          documents: [],
        });
      }
      const group = groups.get(key)!;
      group.count += 1;
      group.documents.push({
        documentType: doc.documentType?.trim() || 'Document',
        fileName: doc.fileName || null,
        fileUrl: doc.fileUrl || null,
        reviewStatus: doc.reviewStatus ?? 'PENDING',
      });
    }
    const ordered = [...groups.entries()]
      .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : 0))
      .map(([, g]) => g);
    return { total, groups: ordered };
  }

  // ------------------------------------------------------------------ listing

  async listForClient(
    clientId: string,
    status?: string,
    viewer?: AuthedUser,
  ): Promise<APIResponseInterface<any[]>> {
    if (viewer) await this.assertPlatformClientAccess(viewer, clientId);
    const where: any = { clientId };
    if (status?.trim()) where.status = status.trim().toUpperCase();
    const rows = await this.misRepo.find({
      where,
      order: { createdAt: 'DESC' },
    });
    const enriched = await this.enrich(rows);
    return {
      code: HttpStatus.OK,
      message: 'MIS records fetched',
      data: enriched,
    };
  }

  async listMine(
    user: AuthedUser,
    status?: string,
  ): Promise<APIResponseInterface<any[]>> {
    if (!user.clientId) {
      throw new ForbiddenException('No client organization linked');
    }
    return this.listForClient(user.clientId, status);
  }

  private async enrich(rows: PhysicalVerificationMis[]) {
    if (!rows.length) return [];
    const pvIds = rows.map((r) => r.physicalVerificationId).filter((id): id is string => !!id);
    const cases = pvIds.length ? await this.physicalRepo.find({ where: { id: In(pvIds) } }) : [];
    const byId = new Map(cases.map((c) => [c.id, c]));
    return rows.map((r) => {
      const pv = r.physicalVerificationId ? byId.get(r.physicalVerificationId) : undefined;
      const manual = r.manualCase;
      return {
        ...r,
        activity: r.activity ?? [],
        isManual: !r.physicalVerificationId,
        physicalCase: pv
          ? {
              id: pv.id,
              customerName: pv.customerName,
              product: pv.product,
              status: pv.status,
              reportGeneratedAt: pv.reportGeneratedAt,
              physicalVerificationType: pv.physicalVerificationType,
              verificationSubCategory: pv.verificationSubCategory,
              verificationSelections: pv.verificationSelections,
              requestNumber: pv.agreementNumber,
            }
          : manual
            ? {
                id: null,
                customerName: manual.customerName,
                product: manual.product,
                status: null,
                reportGeneratedAt: manual.closedAt,
                requestNumber: manual.requestNumber,
              }
            : null,
        documents: pv ? this.documentSummary(pv) : { total: 0, groups: [] },
        totalQuantity: (r.billingPreview ?? []).reduce((sum, l) => sum + this.quantity(l.quantity), 0),
        totalAmount: this.total(r.billingPreview),
      };
    });
  }

  private async one(row: PhysicalVerificationMis) {
    const [enriched] = await this.enrich([row]);
    return enriched;
  }

  // ------------------------------------------------------------------ client side

  async accept(
    id: string,
    user: AuthedUser,
    comment?: string,
  ): Promise<APIResponseInterface<any>> {
    const row = await this.requireClientMis(id, user);
    if (row.status !== 'PENDING') {
      throw new BadRequestException('Only pending MIS can be approved');
    }
    await this.assertCaseClosed(row);
    const note = comment?.trim() || null;
    row.status = 'ACCEPTED';
    row.decidedByUserId = user.sub;
    row.decidedAt = new Date();
    row.rejectReason = null;
    await this.addActivity(row, user, 'CLIENT', 'APPROVED', note, 'PENDING');
    const saved = await this.misRepo.save(row);
    const ref = await this.caseRef(row);

    await this.notifyPlatform(
      row.clientId,
      'MIS approved by client',
      `Client approved MIS for case ${ref}.${note ? ` Comment: ${note}` : ''} Billing will include this case.`,
      'success',
    );
    return { code: HttpStatus.OK, message: 'MIS approved successfully', data: await this.one(saved) };
  }

  async reject(
    id: string,
    user: AuthedUser,
    reason?: string,
  ): Promise<APIResponseInterface<any>> {
    const row = await this.requireClientMis(id, user);
    if (row.status !== 'PENDING') {
      throw new BadRequestException('Only pending MIS can be rejected');
    }
    await this.assertCaseClosed(row);
    const trimmedReason = reason?.trim() || '';
    if (!trimmedReason) {
      throw new BadRequestException('Rejection reason is required');
    }
    row.status = 'REJECTED';
    row.decidedByUserId = user.sub;
    row.decidedAt = new Date();
    row.rejectReason = trimmedReason;
    await this.addActivity(row, user, 'CLIENT', 'REJECTED', trimmedReason, 'PENDING');
    const saved = await this.misRepo.save(row);
    const ref = await this.caseRef(row);

    await this.notifyPlatform(
      row.clientId,
      'MIS rejected by client',
      `Client rejected MIS for case ${ref}. Reason: ${trimmedReason}. Review it: resend with changes or approve the rejection.`,
      'warning',
    );
    return { code: HttpStatus.OK, message: 'MIS rejected successfully', data: await this.one(saved) };
  }

  async clientComment(id: string, user: AuthedUser, message?: string): Promise<APIResponseInterface<any>> {
    const row = await this.requireClientMis(id, user);
    const text = this.requireText(message, 'Comment is required');
    await this.addActivity(row, user, 'CLIENT', 'COMMENT', text);
    const saved = await this.misRepo.save(row);
    await this.notifyPlatform(
      row.clientId,
      'New MIS comment from client',
      `${await this.caseRef(row)}: ${text}`,
      'info',
    );
    return { code: HttpStatus.OK, message: 'Comment added', data: await this.one(saved) };
  }

  // ------------------------------------------------------------------ platform side

  /** Edit amounts; the client must approve again (status back to PENDING). */
  async platformEdit(
    id: string,
    user: AuthedUser,
    lines: MisLineEdit[] | undefined,
    comment?: string,
  ): Promise<APIResponseInterface<any>> {
    const row = await this.requirePlatformMis(id, user);
    this.assertPlatformEditable(row);
    const current = row.billingPreview ?? [];
    if (!Array.isArray(lines) || lines.length !== current.length) {
      throw new BadRequestException('Send one entry per billing line');
    }

    const changes: NonNullable<PhysicalMisActivity['changes']> = [];
    const next: PhysicalMisBillingLine[] = current.map((line, i) => {
      const updated = this.applyLineEdit(line, lines[i], i, true);
      const label = `${line.verificationTypeName || 'Type'} / ${line.verificationSubCategoryName || 'Sub'}`;
      const before = { unitRate: Number(line.unitRate) || 0, quantity: this.quantity(line.quantity), amount: Number(line.amount) || 0 };
      for (const field of ['unitRate', 'quantity', 'amount'] as const) {
        if (updated[field] !== before[field]) {
          changes.push({ line: label, field, from: before[field], to: updated[field] as number });
        }
      }
      return updated;
    });
    if (!changes.length) {
      throw new BadRequestException('No changes to save');
    }

    const before = row.status;
    row.billingPreview = next;
    row.status = 'PENDING';
    row.decidedByUserId = null;
    row.decidedAt = null;
    row.rejectReason = null;
    await this.addActivity(row, user, 'PLATFORM', 'EDITED', comment?.trim() || null, before, changes);
    const saved = await this.misRepo.save(row);
    const ref = await this.caseRef(row);

    await this.notifyClientAdmins(
      row.clientId,
      'MIS updated — approval needed',
      `MIS for case ${ref} was updated (new total ${this.formatMoney(this.total(next))}).${comment?.trim() ? ` Comment: ${comment.trim()}` : ''} Please review and approve.`,
      'warning',
    );
    return { code: HttpStatus.OK, message: 'MIS updated and sent to the client for approval', data: await this.one(saved) };
  }

  /** Client rejected: reply with a comment and send back for approval. */
  async resend(id: string, user: AuthedUser, comment?: string): Promise<APIResponseInterface<any>> {
    const row = await this.requirePlatformMis(id, user);
    if (row.status !== 'REJECTED') {
      throw new BadRequestException('Only client-rejected MIS can be resent');
    }
    const text = this.requireText(comment, 'Add a comment for the client before resending');
    row.status = 'PENDING';
    row.decidedByUserId = null;
    row.decidedAt = null;
    row.rejectReason = null;
    await this.addActivity(row, user, 'PLATFORM', 'RESENT', text, 'REJECTED');
    const saved = await this.misRepo.save(row);

    await this.notifyClientAdmins(
      row.clientId,
      'MIS resent for approval',
      `MIS for case ${await this.caseRef(row)} was sent back for your approval. Comment: ${text}`,
      'warning',
    );
    return { code: HttpStatus.OK, message: 'MIS resent to the client', data: await this.one(saved) };
  }

  /** Client rejected: platform agrees, the rejection becomes final. */
  async confirmRejection(id: string, user: AuthedUser, comment?: string): Promise<APIResponseInterface<any>> {
    const row = await this.requirePlatformMis(id, user);
    if (row.status !== 'REJECTED') {
      throw new BadRequestException('Only client-rejected MIS can be approved as rejected');
    }
    const note = comment?.trim() || null;
    row.status = 'REJECTION_CONFIRMED';
    await this.addActivity(row, user, 'PLATFORM', 'REJECTION_CONFIRMED', note, 'REJECTED');
    const saved = await this.misRepo.save(row);

    await this.notifyClientAdmins(
      row.clientId,
      'MIS rejection approved',
      `Your rejection of MIS for case ${await this.caseRef(row)} was approved. It will not be billed.${note ? ` Comment: ${note}` : ''}`,
      'info',
    );
    return { code: HttpStatus.OK, message: 'Rejection approved', data: await this.one(saved) };
  }

  async platformComment(id: string, user: AuthedUser, message?: string): Promise<APIResponseInterface<any>> {
    const row = await this.requirePlatformMis(id, user);
    const text = this.requireText(message, 'Comment is required');
    await this.addActivity(row, user, 'PLATFORM', 'COMMENT', text);
    const saved = await this.misRepo.save(row);
    await this.notifyClientAdmins(
      row.clientId,
      'New MIS comment',
      `${await this.caseRef(row)}: ${text}`,
      'info',
    );
    return { code: HttpStatus.OK, message: 'Comment added', data: await this.one(saved) };
  }

  // ------------------------------------------------------------------ add MIS manually

  /** Closed cases of a client that have no MIS yet, with the default billing lines. */
  async listCandidates(clientId: string, viewer: AuthedUser): Promise<APIResponseInterface<any[]>> {
    await this.assertCreateAccess(viewer, clientId);
    const cases = await this.physicalRepo.find({
      where: { clientId, status: 'REPORT_GENERATED' as any },
      order: { reportGeneratedAt: 'DESC' },
      take: 300,
    });
    const existing = cases.length
      ? await this.misRepo.find({
          where: { physicalVerificationId: In(cases.map((c) => c.id)) },
          select: ['physicalVerificationId'],
        })
      : [];
    const taken = new Set(existing.map((m) => m.physicalVerificationId));
    const open = cases.filter((c) => !taken.has(c.id));
    const data = await Promise.all(
      open.map(async (pv) => ({
        id: pv.id,
        customerName: pv.customerName,
        requestNumber: pv.agreementNumber,
        product: pv.product,
        reportGeneratedAt: pv.reportGeneratedAt,
        lines: await this.buildBillingPreview(pv),
        documents: this.documentSummary(pv),
      })),
    );
    return { code: HttpStatus.OK, message: 'Cases without MIS fetched', data };
  }

  /**
   * Add MIS for a closed case. Platform-created MIS waits for client approval;
   * client-created MIS is approved by the client right away (rates come from the billing setup).
   */
  async create(
    clientId: string,
    viewer: AuthedUser,
    physicalVerificationId: string,
    lines: MisLineEdit[] | undefined,
    comment?: string,
  ): Promise<APIResponseInterface<any>> {
    const side = await this.assertCreateAccess(viewer, clientId);
    const physical = await this.physicalRepo.findOne({ where: { id: physicalVerificationId, clientId } });
    if (!physical) throw new NotFoundException('Case not found for this client');
    if (physical.status !== 'REPORT_GENERATED') {
      throw new BadRequestException('MIS can be added only for closed (report generated) cases');
    }
    if (await this.misRepo.findOne({ where: { physicalVerificationId } })) {
      throw new BadRequestException('This case already has an MIS record');
    }
    const preview = await this.buildBillingPreview(physical);
    if (!preview.length) {
      throw new BadRequestException('This case has no verification type / sub category to bill');
    }
    if (lines && lines.length !== preview.length) {
      throw new BadRequestException('Send one entry per billing line');
    }
    const billingPreview = preview.map((line, i) => this.applyLineEdit(line, lines?.[i], i, side === 'PLATFORM'));
    const note = comment?.trim() || null;
    if (note && note.length > 2000) throw new BadRequestException('Comment is too long (max 2000 characters)');

    const actor = await this.userRepo.findOne({ where: { id: viewer.sub }, select: ['id', 'fullName', 'email'] });
    const byName = actor?.fullName || actor?.email || null;
    const now = new Date();
    const row = this.misRepo.create({
      clientId,
      physicalVerificationId,
      status: side === 'CLIENT' ? 'ACCEPTED' : 'PENDING',
      billingPreview,
      rejectReason: null,
      decidedByUserId: side === 'CLIENT' ? viewer.sub : null,
      decidedAt: side === 'CLIENT' ? now : null,
      activity: [
        this.entry({
          action: 'CREATED',
          side,
          byUserId: viewer.sub ?? null,
          byName,
          message: note ?? `MIS added manually by ${side === 'CLIENT' ? 'the client' : 'Swarajya'}.`,
          statusAfter: side === 'CLIENT' ? 'ACCEPTED' : 'PENDING',
        }),
      ],
    });
    const saved = await this.misRepo.save(row);
    const ref = physical.agreementNumber || physical.customerName || physical.id;
    const total = this.formatMoney(this.total(billingPreview));
    if (side === 'CLIENT') {
      await this.notifyPlatform(clientId, 'MIS added by client', `Client added and approved MIS for case ${ref} (${total}).`, 'success');
    } else {
      await this.notifyClientAdmins(
        clientId,
        'MIS ready for review',
        `MIS for case ${ref} (${total}) was added by Swarajya. Please approve or reject it.`,
        'warning',
      );
    }
    return { code: HttpStatus.CREATED, message: 'MIS added', data: await this.one(saved) };
  }

  /** Active verification type / sub category pairs with the client's configured rate (0 when not priced). */
  async rateCard(clientId: string, viewer: AuthedUser): Promise<APIResponseInterface<any[]>> {
    await this.assertCreateAccess(viewer, clientId);
    const data = await this.rateOptions(clientId);
    return { code: HttpStatus.OK, message: 'Rate card fetched', data };
  }

  private async rateOptions(clientId: string) {
    const [cfg, types, subs] = await Promise.all([
      this.billingCfgRepo.findOne({ where: { clientId } }),
      this.typeRepo.find({ where: { isActive: true } as any, order: { name: 'ASC' } as any }),
      this.subRepo.find({ where: { isActive: true } as any, order: { name: 'ASC' } as any }),
    ]);
    const priceMap = new Map<string, number>();
    for (const p of cfg?.verificationPrices ?? []) {
      priceMap.set(`${p.verificationTypeId}::${p.verificationSubCategoryId}`, Number(p.amount) || 0);
    }
    const out: {
      verificationTypeId: string;
      verificationTypeName: string;
      verificationSubCategoryId: string;
      verificationSubCategoryName: string;
      unitRate: number;
      priced: boolean;
    }[] = [];
    for (const t of types) {
      for (const s of subs.filter((x) => x.verificationTypeId === t.id)) {
        const key = `${t.id}::${s.id}`;
        out.push({
          verificationTypeId: t.id,
          verificationTypeName: t.name,
          verificationSubCategoryId: s.id,
          verificationSubCategoryName: s.name,
          unitRate: priceMap.get(key) ?? 0,
          priced: priceMap.has(key),
        });
      }
    }
    return out;
  }

  /**
   * Add MIS entered directly (no physical case). Same approval rules as `create`:
   * platform-created waits for the client; client-created is approved right away at billing-setup rates.
   */
  async createManual(
    clientId: string,
    viewer: AuthedUser,
    input: {
      customerName?: string;
      requestNumber?: string;
      product?: string;
      closedAt?: string;
      lines?: (MisLineEdit & { verificationTypeId?: string; verificationSubCategoryId?: string })[];
      comment?: string;
    },
  ): Promise<APIResponseInterface<any>> {
    const side = await this.assertCreateAccess(viewer, clientId);
    const customerName = input.customerName?.trim();
    if (!customerName) throw new BadRequestException('Customer name is required');
    if (!input.lines?.length) throw new BadRequestException('Add at least one verification line');

    const options = new Map(
      (await this.rateOptions(clientId)).map((o) => [`${o.verificationTypeId}::${o.verificationSubCategoryId}`, o]),
    );
    const billingPreview = input.lines.map((l, i) => {
      const opt = options.get(`${l.verificationTypeId}::${l.verificationSubCategoryId}`);
      if (!opt) throw new BadRequestException(`Pick a valid verification type and sub category for line ${i + 1}`);
      const base: PhysicalMisBillingLine = {
        verificationTypeId: opt.verificationTypeId,
        verificationSubCategoryId: opt.verificationSubCategoryId,
        verificationTypeName: opt.verificationTypeName,
        verificationSubCategoryName: opt.verificationSubCategoryName,
        unitRate: opt.unitRate,
        quantity: 1,
        amount: opt.unitRate,
      };
      return this.applyLineEdit(base, l, i, side === 'PLATFORM');
    });

    let closedAt: string | null = null;
    if (input.closedAt?.trim()) {
      const d = new Date(input.closedAt);
      if (Number.isNaN(d.getTime())) throw new BadRequestException('Closed date is not valid');
      closedAt = d.toISOString();
    }
    const note = input.comment?.trim() || null;
    if (note && note.length > 2000) throw new BadRequestException('Comment is too long (max 2000 characters)');

    const actor = await this.userRepo.findOne({ where: { id: viewer.sub }, select: ['id', 'fullName', 'email'] });
    const now = new Date();
    const row = this.misRepo.create({
      clientId,
      physicalVerificationId: null,
      manualCase: {
        customerName: customerName.slice(0, 200),
        requestNumber: input.requestNumber?.trim().slice(0, 100) || null,
        product: input.product?.trim().slice(0, 150) || null,
        closedAt,
      },
      status: side === 'CLIENT' ? 'ACCEPTED' : 'PENDING',
      billingPreview,
      rejectReason: null,
      decidedByUserId: side === 'CLIENT' ? viewer.sub : null,
      decidedAt: side === 'CLIENT' ? now : null,
      activity: [
        this.entry({
          action: 'CREATED',
          side,
          byUserId: viewer.sub ?? null,
          byName: actor?.fullName || actor?.email || null,
          message: note ?? `MIS entered manually by ${side === 'CLIENT' ? 'the client' : 'Swarajya'}.`,
          statusAfter: side === 'CLIENT' ? 'ACCEPTED' : 'PENDING',
        }),
      ],
    });
    const saved = await this.misRepo.save(row);
    const ref = input.requestNumber?.trim() || customerName;
    const total = this.formatMoney(this.total(billingPreview));
    if (side === 'CLIENT') {
      await this.notifyPlatform(clientId, 'MIS added by client', `Client entered and approved MIS for ${ref} (${total}).`, 'success');
    } else {
      await this.notifyClientAdmins(
        clientId,
        'MIS ready for review',
        `MIS for ${ref} (${total}) was entered by Swarajya. Please approve or reject it.`,
        'warning',
      );
    }
    return { code: HttpStatus.CREATED, message: 'MIS added', data: await this.one(saved) };
  }

  async myRateCard(user: AuthedUser) {
    if (!user.clientId) throw new ForbiddenException('No client organization linked');
    return this.rateCard(user.clientId, user);
  }

  async createMineManual(user: AuthedUser, input: Parameters<PhysicalVerificationMisService['createManual']>[2]) {
    if (!user.clientId) throw new ForbiddenException('No client organization linked');
    return this.createManual(user.clientId, user, input);
  }

  async listMyCandidates(user: AuthedUser) {
    if (!user.clientId) throw new ForbiddenException('No client organization linked');
    return this.listCandidates(user.clientId, user);
  }

  async createMine(user: AuthedUser, physicalVerificationId: string, lines?: MisLineEdit[], comment?: string) {
    if (!user.clientId) throw new ForbiddenException('No client organization linked');
    return this.create(user.clientId, user, physicalVerificationId, lines, comment);
  }

  /** Client admins, super admins, and users with access to the MIS (Billing) or Client module. */
  private async assertCreateAccess(user: AuthedUser, clientId: string): Promise<'CLIENT' | 'PLATFORM'> {
    const isClient = user.role === Role.CLIENT_ADMIN || user.role === Role.CLIENT_USER;
    if (isClient && user.clientId !== clientId) throw new ForbiddenException('Not your organization');
    if (user.role !== Role.CLIENT_ADMIN && user.role !== Role.SUPER_ADMIN) {
      const access = ['VIEW', 'LIST', 'ADD', 'EDIT'];
      const allowed =
        (await this.permissions.userHasPermission(user.sub, user.role, 'BILLING', access)) ||
        (await this.permissions.userHasPermission(user.sub, user.role, 'CLIENT_MANAGEMENT', access));
      if (!allowed) throw new ForbiddenException('You need access to the MIS or Client module to add MIS');
    }
    if (isClient) return 'CLIENT';
    await this.assertPlatformClientAccess(user, clientId);
    return 'PLATFORM';
  }

  // ------------------------------------------------------------------ access

  /** Platform users may work with clients in their scope (hierarchy + assigned clients). */
  private async assertPlatformClientAccess(user: AuthedUser, clientId: string): Promise<void> {
    if (user.role === Role.SUPER_ADMIN) return;
    if (user.role !== Role.INTERNAL_USER) {
      throw new ForbiddenException('Not allowed');
    }
    const allowed = await this.hierarchy.getPhysicalAccessibleClientIds(user);
    if (allowed && !allowed.includes(clientId)) {
      throw new ForbiddenException('This client is not assigned to you or your team');
    }
  }

  private async requirePlatformMis(id: string, user: AuthedUser) {
    const row = await this.misRepo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('MIS record not found');
    await this.assertPlatformClientAccess(user, row.clientId);
    return row;
  }

  private assertPlatformEditable(row: PhysicalVerificationMis): void {
    if (row.invoiceId) {
      throw new BadRequestException('This MIS is already invoiced and cannot be edited');
    }
    if (!PLATFORM_EDITABLE.includes(row.status)) {
      throw new BadRequestException('This MIS is closed and cannot be edited');
    }
  }

  private async requireClientMis(id: string, user: AuthedUser) {
    if (user.role !== Role.CLIENT_ADMIN && user.role !== Role.CLIENT_USER) {
      throw new ForbiddenException('Not allowed');
    }
    const row = await this.misRepo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('MIS record not found');
    if (row.clientId !== user.clientId) {
      throw new ForbiddenException('Not your organization MIS');
    }
    return row;
  }

  // ------------------------------------------------------------------ helpers

  private entry(e: Omit<PhysicalMisActivity, 'id' | 'at'>): PhysicalMisActivity {
    return { id: randomUUID(), at: new Date().toISOString(), ...e };
  }

  private async addActivity(
    row: PhysicalVerificationMis,
    user: AuthedUser,
    side: 'CLIENT' | 'PLATFORM',
    action: PhysicalMisActivity['action'],
    message: string | null,
    statusBefore?: PhysicalMisStatus,
    changes?: PhysicalMisActivity['changes'],
  ): Promise<void> {
    const actor = await this.userRepo.findOne({ where: { id: user.sub }, select: ['id', 'fullName', 'email'] });
    row.activity = [
      ...(row.activity ?? []),
      this.entry({
        action,
        side,
        byUserId: user.sub ?? null,
        byName: actor?.fullName || actor?.email || null,
        message,
        changes: changes?.length ? changes : undefined,
        statusBefore,
        statusAfter: statusBefore ? row.status : undefined,
      }),
    ];
  }

  private requireText(value: string | undefined, error: string): string {
    const text = value?.trim();
    if (!text) throw new BadRequestException(error);
    if (text.length > 2000) throw new BadRequestException('Comment is too long (max 2000 characters)');
    return text;
  }

  private money(value: unknown, label: string): number {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) throw new BadRequestException(`${label} must be 0 or more`);
    return Math.round(n * 100) / 100;
  }

  private round(n: number): number {
    return Math.round(n * 100) / 100;
  }

  private quantity(value: unknown): number {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n >= 1 ? n : 1;
  }

  private count(value: unknown, label: string): number {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 1000) {
      throw new BadRequestException(`${label} must be a whole number from 1 to 1000`);
    }
    return n;
  }

  /** Count is always editable; rate and amount only by the platform. Amount defaults to rate × count. */
  private applyLineEdit(
    line: PhysicalMisBillingLine,
    edit: MisLineEdit | undefined,
    index: number,
    canEditMoney: boolean,
  ): PhysicalMisBillingLine {
    const quantity =
      edit?.quantity === undefined || edit?.quantity === null
        ? this.quantity(line.quantity)
        : this.count(edit.quantity, `Count for line ${index + 1}`);
    const unitRate =
      canEditMoney && edit?.unitRate !== undefined && edit?.unitRate !== null
        ? this.money(edit.unitRate, `Unit rate for line ${index + 1}`)
        : Number(line.unitRate) || 0;
    const amount =
      canEditMoney && edit?.amount !== undefined && edit?.amount !== null
        ? this.money(edit.amount, `Amount for line ${index + 1}`)
        : this.round(unitRate * quantity);
    return { ...line, unitRate, quantity, amount };
  }

  private total(lines: PhysicalMisBillingLine[] | null | undefined): number {
    return (lines ?? []).reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
  }

  private formatMoney(n: number): string {
    return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  private async caseRef(row: PhysicalVerificationMis): Promise<string> {
    if (!row.physicalVerificationId) {
      return row.manualCase?.requestNumber || row.manualCase?.customerName || row.id;
    }
    const pv = await this.physicalRepo.findOne({
      where: { id: row.physicalVerificationId },
      select: ['id', 'agreementNumber', 'customerName'],
    });
    return pv?.agreementNumber || pv?.customerName || row.physicalVerificationId;
  }

  private async notifyClientAdmins(clientId: string, title: string, body: string, icon: NotifyIcon) {
    const recipients = await this.userRepo.find({
      where: { role: Role.CLIENT_ADMIN, client: { id: clientId } as any },
    });
    await this.notifyUsers(recipients, title, body, '/client-admin/mis', icon);
  }

  /** Super admins plus internal users the client is assigned to. */
  private async notifyPlatform(clientId: string, title: string, body: string, icon: NotifyIcon) {
    const assigned = await this.assignedClientRepo.find({ where: { clientId }, select: ['userId'] });
    const assignedIds = [...new Set(assigned.map((a) => a.userId))];
    const [admins, internals] = await Promise.all([
      this.userRepo.find({ where: { role: Role.SUPER_ADMIN } }),
      assignedIds.length
        ? this.userRepo.find({ where: { id: In(assignedIds), role: Role.INTERNAL_USER, isActive: true } })
        : Promise.resolve([] as User[]),
    ]);
    await this.notifyUsers(
      [...admins, ...internals],
      title,
      body,
      `/super-admin/client-view/${clientId}?tab=mis`,
      icon,
    );
  }

  private async notifyUsers(users: User[], title: string, body: string, ctaUrl: string, icon: NotifyIcon) {
    const seen = new Set<string>();
    for (const u of users) {
      if (!u?.id || seen.has(u.id)) continue;
      seen.add(u.id);
      await this.notificationService
        .sendSystemNotification({
          userId: u.id,
          toEmail: u.email,
          subject: title,
          title,
          messageText: body,
          icon,
          ctaUrl,
          ctaLabel: 'Open MIS',
        })
        .catch((e) => this.logger.warn(`MIS notify ${u.id}: ${e?.message ?? e}`));
    }
  }

  /** Accepted MIS physical IDs for a client (for billing inclusion). */
  async acceptedPhysicalIds(clientId: string): Promise<Set<string>> {
    const rows = await this.misRepo.find({
      where: { clientId, status: 'ACCEPTED' },
      select: ['physicalVerificationId'],
    });
    return new Set(rows.map((r) => r.physicalVerificationId).filter((id): id is string => !!id));
  }
}
