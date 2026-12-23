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

type AuthedUser = { sub: string; role: string; clientId?: string };
type NotifyIcon = 'info' | 'success' | 'warning' | 'danger' | 'primary';

export type MisLineEdit = { unitRate?: number; amount: number };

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
    if (existing) return existing;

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

    const selections =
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

    return selections.map((s) => {
      const unitRate = priceMap.get(
        `${s.verificationTypeId}::${s.verificationSubCategoryId}`,
      ) ?? 0;
      return {
        verificationTypeId: s.verificationTypeId,
        verificationSubCategoryId: s.verificationSubCategoryId,
        verificationTypeName:
          typeName.get(s.verificationTypeId) || s.verificationTypeId,
        verificationSubCategoryName:
          subName.get(s.verificationSubCategoryId) ||
          s.verificationSubCategoryId,
        unitRate,
        amount: unitRate,
      };
    });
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
    const pvIds = rows.map((r) => r.physicalVerificationId);
    const cases = await this.physicalRepo.find({
      where: { id: In(pvIds) },
    });
    const byId = new Map(cases.map((c) => [c.id, c]));
    return rows.map((r) => {
      const pv = byId.get(r.physicalVerificationId);
      return {
        ...r,
        activity: r.activity ?? [],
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
          : null,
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
      const edit = lines[i];
      const amount = this.money(edit?.amount, `Amount for line ${i + 1}`);
      const unitRate =
        edit?.unitRate === undefined || edit?.unitRate === null
          ? Number(line.unitRate) || 0
          : this.money(edit.unitRate, `Unit rate for line ${i + 1}`);
      const label = `${line.verificationTypeName || 'Type'} / ${line.verificationSubCategoryName || 'Sub'}`;
      if (unitRate !== (Number(line.unitRate) || 0)) {
        changes.push({ line: label, field: 'unitRate', from: Number(line.unitRate) || 0, to: unitRate });
      }
      if (amount !== (Number(line.amount) || 0)) {
        changes.push({ line: label, field: 'amount', from: Number(line.amount) || 0, to: amount });
      }
      return { ...line, unitRate, amount };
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

  private total(lines: PhysicalMisBillingLine[] | null | undefined): number {
    return (lines ?? []).reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
  }

  private formatMoney(n: number): string {
    return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  private async caseRef(row: PhysicalVerificationMis): Promise<string> {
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
    return new Set(rows.map((r) => r.physicalVerificationId));
  }
}
