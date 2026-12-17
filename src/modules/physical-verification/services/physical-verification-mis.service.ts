import {
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { PhysicalVerificationMis } from '../entities/physical-verification-mis.entity';
import { PhysicalVerification } from '../entities/physical-verification.entity';
import { ClientBillingConfig } from '../../billing/entities/client-billing-config.entity';
import { PhysicalVerificationType } from '../../physical-masters/entities/physical-verification-type.entity';
import { PhysicalVerificationSubCategory } from '../../physical-masters/entities/physical-verification-sub-category.entity';
import { User } from '../../user/entities/user.entity';
import { Role } from '../../../common/enums/role.enum';
import { NotificationService } from '../../notification/services/notification.service';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { ReportingHierarchyService } from '../../../common/services/reporting-hierarchy.service';

type AuthedUser = { sub: string; role: string; clientId?: string };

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
    });
    const saved = await this.misRepo.save(row);
    await this.notifyClientAdmins(
      physical.clientId,
      'MIS ready for review',
      `Physical case ${physical.customerName || physical.id} is closed. Please accept or reject the MIS billing item.`,
      '/client-admin/mis',
      'warning',
    );
    await this.notifySuperAdmins(
      'New physical MIS pending',
      `Client MIS pending for case ${physical.customerName || physical.id}.`,
      `/super-admin/client-view/${physical.clientId}?tab=mis`,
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

  async listForClient(
    clientId: string,
    status?: string,
    viewer?: AuthedUser,
  ): Promise<APIResponseInterface<any[]>> {
    if (viewer) {
      await this.hierarchy.assertCanAccessClient(viewer, clientId);
    }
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
        totalAmount: (r.billingPreview ?? []).reduce(
          (sum, line) => sum + (Number(line.amount) || 0),
          0,
        ),
      };
    });
  }

  async accept(
    id: string,
    user: AuthedUser,
  ): Promise<APIResponseInterface<PhysicalVerificationMis>> {
    const row = await this.requireClientMis(id, user);
    if (row.status !== 'PENDING') {
      throw new BadRequestException('Only pending MIS can be accepted');
    }
    row.status = 'ACCEPTED';
    row.decidedByUserId = user.sub;
    row.decidedAt = new Date();
    row.rejectReason = null;
    const saved = await this.misRepo.save(row);

    await this.notifySuperAdmins(
      'MIS accepted by client',
      `Client accepted MIS for physical case ${row.physicalVerificationId}. Billing will include this case.`,
      `/super-admin/client-view/${row.clientId}?tab=mis`,
      'success',
    );
    await this.notifyClientAdmins(
      row.clientId,
      'MIS accepted',
      'Your MIS acceptance was recorded. Charges will appear in billing history.',
      '/client-admin/mis',
      'success',
    );

    return {
      code: HttpStatus.OK,
      message: 'MIS accepted successfully',
      data: saved,
    };
  }

  async reject(
    id: string,
    user: AuthedUser,
    reason?: string,
  ): Promise<APIResponseInterface<PhysicalVerificationMis>> {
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
    const saved = await this.misRepo.save(row);

    await this.notifySuperAdmins(
      'MIS rejected by client',
      `Client rejected MIS for physical case ${row.physicalVerificationId}. Reason: ${trimmedReason}`,
      `/super-admin/client-view/${row.clientId}?tab=mis`,
      'warning',
    );
    await this.notifyClientAdmins(
      row.clientId,
      'MIS rejected',
      'Your MIS rejection was recorded.',
      '/client-admin/mis',
      'warning',
    );

    return {
      code: HttpStatus.OK,
      message: 'MIS rejected successfully',
      data: saved,
    };
  }

  private async requireClientMis(id: string, user: AuthedUser) {
    if (
      user.role !== Role.CLIENT_ADMIN &&
      user.role !== Role.CLIENT_USER &&
      user.role !== Role.SUPER_ADMIN
    ) {
      throw new ForbiddenException('Not allowed');
    }
    const row = await this.misRepo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('MIS record not found');
    if (
      (user.role === Role.CLIENT_ADMIN || user.role === Role.CLIENT_USER) &&
      row.clientId !== user.clientId
    ) {
      throw new ForbiddenException('Not your organization MIS');
    }
    return row;
  }

  private async notifyClientAdmins(
    clientId: string,
    title: string,
    body: string,
    ctaUrl: string,
    icon: 'info' | 'success' | 'warning' | 'danger' | 'primary',
  ) {
    const recipients = await this.userRepo.find({
      where: { role: Role.CLIENT_ADMIN, client: { id: clientId } as any },
    });
    for (const admin of recipients) {
      if (!admin?.id) continue;
      await this.notificationService
        .sendSystemNotification({
          userId: admin.id,
          toEmail: admin.email,
          subject: title,
          title,
          messageText: body,
          icon,
          ctaUrl,
          ctaLabel: 'Open MIS',
        })
        .catch((e) =>
          this.logger.warn(`MIS notify client ${admin.id}: ${e?.message ?? e}`),
        );
    }
  }

  private async notifySuperAdmins(
    title: string,
    body: string,
    ctaUrl: string,
    icon: 'info' | 'success' | 'warning' | 'danger' | 'primary',
  ) {
    const recipients = await this.userRepo.find({
      where: { role: Role.SUPER_ADMIN },
    });
    for (const admin of recipients) {
      if (!admin?.id) continue;
      await this.notificationService
        .sendSystemNotification({
          userId: admin.id,
          toEmail: admin.email,
          subject: title,
          title,
          messageText: body,
          icon,
          ctaUrl,
          ctaLabel: 'Open MIS',
        })
        .catch((e) =>
          this.logger.warn(`MIS notify admin ${admin.id}: ${e?.message ?? e}`),
        );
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
