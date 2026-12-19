import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { NotificationService } from '../../notification/services/notification.service';
import type { NotificationIcon } from '../../notification/entities/user-notification.entity';
import { User } from '../../user/entities/user.entity';
import { UserAssignedClient } from '../../user/entities/user-assigned-client.entity';
import { Client } from '../../client/entities/client.entity';
import { isPlatformStaff } from '../../../common/utils/platform-staff.util';
import { PhysicalVerification } from '../entities/physical-verification.entity';
import { PhysicalVerificationVisit } from '../entities/physical-verification-visit.entity';
import { visitPartiesLabel } from '../helpers/visit-workflow.helper';

type Recipient = Pick<User, 'id' | 'email' | 'fullName'>;

/**
 * Physical-verification notifications. Every message is persisted (in-app), pushed over the
 * notifications socket and emailed per Super Admin settings. Delivery failures are logged and
 * never break the business action that triggered them.
 */
@Injectable()
export class PhysicalNotifyService {
  private readonly logger = new Logger(PhysicalNotifyService.name);

  constructor(
    private readonly notifications: NotificationService,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(UserAssignedClient)
    private readonly assignedClientRepo: Repository<UserAssignedClient>,
    @InjectRepository(Client) private readonly clientRepo: Repository<Client>,
    @InjectRepository(PhysicalVerificationVisit)
    private readonly visitRepo: Repository<PhysicalVerificationVisit>,
  ) {}

  private requestNo(parent: PhysicalVerification): string {
    return parent.agreementNumber?.trim() || parent.id.slice(0, 8).toUpperCase();
  }

  private async clientName(clientId: string): Promise<string> {
    const client = await this.clientRepo.findOne({ where: { id: clientId } });
    return client?.bankVendorName?.trim() || client?.companyName?.trim() || 'Client';
  }

  /** Samplers responsible for a client: users assigned to it, else the client's sampler email. */
  async samplersForClient(clientId: string): Promise<{ users: Recipient[]; fallbackEmail: string | null }> {
    const rows = await this.assignedClientRepo.find({ where: { clientId }, select: ['userId'] });
    const ids = [...new Set(rows.map((r) => r.userId))];
    const users = ids.length
      ? await this.userRepo.find({
          where: { id: In(ids), isActive: true },
          select: ['id', 'email', 'fullName', 'role'],
        })
      : [];
    const staff = users.filter((u) => isPlatformStaff(u.role));
    if (staff.length) return { users: staff, fallbackEmail: null };

    const client = await this.clientRepo.findOne({ where: { id: clientId } });
    const email = client?.samplerEmail?.trim() || null;
    if (!email) return { users: [], fallbackEmail: null };
    const byEmail = await this.userRepo.findOne({
      where: { email, isActive: true },
      select: ['id', 'email', 'fullName', 'role'],
    });
    if (byEmail && isPlatformStaff(byEmail.role)) {
      return { users: [byEmail], fallbackEmail: null };
    }
    return { users: [], fallbackEmail: email };
  }

  private async send(
    to: Recipient | { email: string },
    msg: { title: string; body: string; icon: NotificationIcon; ctaUrl: string; ctaLabel: string; dedupeKey: string },
  ): Promise<void> {
    const userId = 'id' in to ? to.id : undefined;
    try {
      await this.notifications.sendSystemNotification({
        userId,
        toEmail: to.email || undefined,
        name: 'fullName' in to ? to.fullName : undefined,
        subject: msg.title,
        title: msg.title,
        messageText: msg.body,
        icon: msg.icon,
        ctaUrl: msg.ctaUrl,
        ctaLabel: msg.ctaLabel,
        dedupeKey: userId ? msg.dedupeKey : undefined,
      });
    } catch (err) {
      this.logger.warn(`PV notify "${msg.title}" to ${userId ?? to.email} failed: ${String((err as Error)?.message ?? err)}`);
    }
  }

  async caseSubmitted(parent: PhysicalVerification): Promise<number> {
    const [{ users, fallbackEmail }, clientName] = await Promise.all([
      this.samplersForClient(parent.clientId),
      this.clientName(parent.clientId),
    ]);
    const reqNo = this.requestNo(parent);
    const stamp = (parent.submittedAt ?? new Date()).getTime();
    const msg = {
      title: `New verification request ${reqNo}`,
      body: `${clientName} submitted request ${reqNo}${parent.customerName ? ` (${parent.customerName})` : ''} for your review.`,
      icon: 'info' as NotificationIcon,
      ctaUrl: `/super-admin/physical-verification-view/${parent.id}`,
      ctaLabel: 'Review request',
      dedupeKey: `pv-submitted:${parent.id}:${stamp}`,
    };
    for (const u of users) await this.send(u, msg);
    if (!users.length && fallbackEmail) await this.send({ email: fallbackEmail }, msg);
    if (!users.length && !fallbackEmail) {
      this.logger.warn(`Request ${reqNo}: client ${parent.clientId} has no assigned sampler to notify`);
    }
    this.notifications.emitEvent(users.map((u) => u.id), 'pv:case-updated', { id: parent.id, status: parent.status });
    return users.length + (fallbackEmail ? 1 : 0);
  }

  async visitAssigned(parent: PhysicalVerification, visit: PhysicalVerificationVisit): Promise<void> {
    if (!visit.assignedFieldAgentUserId) return;
    const agent = await this.userRepo.findOne({
      where: { id: visit.assignedFieldAgentUserId },
      select: ['id', 'email', 'fullName'],
    });
    if (!agent) return;
    const reqNo = this.requestNo(parent);
    const label = visitPartiesLabel(visit) || (visit.addressType === 'RESIDENTIAL' ? 'Residential' : 'Office');
    await this.send(agent, {
      title: `New case assigned: ${reqNo}`,
      body: `Request ${reqNo}${parent.customerName ? ` for ${parent.customerName}` : ''} (${label}) has been assigned to you.`,
      icon: 'info',
      ctaUrl: `/field-agent/physical-case-view/${visit.id}`,
      ctaLabel: 'Open case',
      dedupeKey: `pv-visit-assigned:${visit.id}:${agent.id}:${(visit.assignedAt ?? new Date()).getTime()}`,
    });
  }

  async visitReviewed(
    parent: PhysicalVerification,
    visit: PhysicalVerificationVisit,
    decision: 'APPROVED' | 'REJECTED',
    note?: string | null,
  ): Promise<void> {
    if (!visit.assignedFieldAgentUserId) return;
    const agent = await this.userRepo.findOne({
      where: { id: visit.assignedFieldAgentUserId },
      select: ['id', 'email', 'fullName'],
    });
    if (!agent) return;
    const reqNo = this.requestNo(parent);
    const approved = decision === 'APPROVED';
    await this.send(agent, {
      title: approved ? `Case approved: ${reqNo}` : `Revisit required: ${reqNo}`,
      body: approved
        ? `Your verification for request ${reqNo} was approved.${note ? ` Remark: ${note}` : ''}`
        : `Your verification for request ${reqNo} was rejected and needs a revisit. It will reopen in your case list when the sampler re-assigns it.${note ? ` Reason: ${note}` : ''}`,
      icon: approved ? 'success' : 'warning',
      ctaUrl: `/field-agent/physical-case-view/${visit.id}`,
      ctaLabel: 'Open case',
      dedupeKey: `pv-visit-${decision.toLowerCase()}:${visit.id}:${Date.now()}`,
    });
  }

  /** Agents working the address the document belongs to (or every agent for a case-level document). */
  async documentReviewed(
    parent: PhysicalVerification,
    doc: { documentType?: string; addressKey?: string | null },
    decision: 'APPROVED' | 'REJECTED',
    note: string | null,
    reviewedAtIso: string,
  ): Promise<void> {
    const visits = await this.visitRepo.find({ where: { physicalVerificationId: parent.id } });
    const key = doc.addressKey?.trim();
    const agentIds = new Set(
      visits
        .filter((v) => !!v.assignedFieldAgentUserId)
        .filter((v) => !key || (v.addressSnapshot?.addressKeys ?? []).includes(key))
        .map((v) => v.assignedFieldAgentUserId as string),
    );
    if (!agentIds.size) return;
    const agents = await this.userRepo.find({
      where: { id: In([...agentIds]) },
      select: ['id', 'email', 'fullName'],
    });
    const reqNo = this.requestNo(parent);
    const label = doc.documentType?.trim() || 'Document';
    for (const agent of agents) {
      await this.send(agent, {
        title: `${label} ${decision === 'APPROVED' ? 'approved' : 'rejected'}: ${reqNo}`,
        body: `${label} on request ${reqNo} was ${decision === 'APPROVED' ? 'approved' : 'rejected'}.${note ? ` Remark: ${note}` : ''}`,
        icon: decision === 'APPROVED' ? 'success' : 'warning',
        ctaUrl: '/field-agent/loan-case-list',
        ctaLabel: 'Open cases',
        dedupeKey: `pv-doc-${decision.toLowerCase()}:${parent.id}:${label}:${reviewedAtIso}`,
      });
    }
  }

  /** Real-time "refresh" signal to everyone involved in a case (not persisted). */
  async caseChanged(parent: PhysicalVerification): Promise<void> {
    try {
      const [{ users }, clientUsers, visits] = await Promise.all([
        this.samplersForClient(parent.clientId),
        this.userRepo.find({ where: { client: { id: parent.clientId } }, select: ['id'] }),
        this.visitRepo.find({ where: { physicalVerificationId: parent.id }, select: ['assignedFieldAgentUserId'] }),
      ]);
      const ids = [
        ...users.map((u) => u.id),
        ...clientUsers.map((u) => u.id),
        ...visits.map((v) => v.assignedFieldAgentUserId ?? ''),
      ];
      this.notifications.emitEvent(ids, 'pv:case-updated', { id: parent.id, status: parent.status });
    } catch (err) {
      this.logger.warn(`pv:case-updated emit failed: ${String(err)}`);
    }
  }
}
