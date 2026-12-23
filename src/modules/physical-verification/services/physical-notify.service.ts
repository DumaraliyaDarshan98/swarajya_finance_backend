import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { NotificationService } from '../../notification/services/notification.service';
import type { NotificationIcon } from '../../notification/entities/user-notification.entity';
import { User } from '../../user/entities/user.entity';
import { UserAssignedClient } from '../../user/entities/user-assigned-client.entity';
import { Client } from '../../client/entities/client.entity';
import { PhysicalVerification } from '../entities/physical-verification.entity';
import { PhysicalVerificationVisit } from '../entities/physical-verification-visit.entity';
import { PhysicalVerificationType } from '../../physical-masters/entities/physical-verification-type.entity';
import { PhysicalVerificationSubCategory } from '../../physical-masters/entities/physical-verification-sub-category.entity';
import type { PhysicalAddressBlock, PhysicalPartyDetails } from '../interfaces/physical-verification.interface';
import { visitPartiesLabel } from '../helpers/visit-workflow.helper';

type Recipient = Pick<User, 'id' | 'email' | 'fullName'>;

const MODE_LABELS: Record<string, string> = {
  DOCUMENT: 'Document only',
  FIELD: 'Field visit',
  FIELD_AND_DOCUMENT: 'Field visit + documents',
};

function maskMobile(value?: string | null): string {
  const digits = (value ?? '').replace(/\D/g, '');
  if (digits.length < 6) return value?.trim() || '—';
  return `${digits.slice(0, 2)}${'X'.repeat(digits.length - 5)}${digits.slice(-3)}`;
}

function formatAddress(a: PhysicalAddressBlock | undefined | null): string {
  if (!a) return '';
  const place = [a.city, a.state].map((s) => s?.trim()).filter(Boolean).join(', ');
  return [place, a.pincode?.trim()].filter(Boolean).join(' - ');
}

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
    @InjectRepository(PhysicalVerificationType)
    private readonly typeRepo: Repository<PhysicalVerificationType>,
    @InjectRepository(PhysicalVerificationSubCategory)
    private readonly subRepo: Repository<PhysicalVerificationSubCategory>,
  ) {}

  /** Readable case summary for the sampler email. */
  private async caseDetails(parent: PhysicalVerification, clientName: string): Promise<string> {
    const pairs = parent.verificationSelections?.length
      ? parent.verificationSelections
      : parent.physicalVerificationType
        ? [{ verificationTypeId: parent.physicalVerificationType, verificationSubCategoryId: parent.verificationSubCategory ?? '' }]
        : [];
    const typeIds = [...new Set(pairs.map((p) => p.verificationTypeId).filter(Boolean))];
    const subIds = [...new Set(pairs.map((p) => p.verificationSubCategoryId).filter(Boolean))];
    const [types, subs, submitter] = await Promise.all([
      typeIds.length ? this.typeRepo.find({ where: { id: In(typeIds) } }) : Promise.resolve([]),
      subIds.length ? this.subRepo.find({ where: { id: In(subIds) } }) : Promise.resolve([]),
      parent.createdByUserId
        ? this.userRepo.findOne({ where: { id: parent.createdByUserId }, select: ['id', 'fullName', 'email'] })
        : Promise.resolve(null),
    ]);
    const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? id;
    const subName = (id: string) => subs.find((s) => s.id === id)?.name ?? id;
    const verification = pairs
      .map((p) => (p.verificationSubCategoryId ? `${typeName(p.verificationTypeId)} / ${subName(p.verificationSubCategoryId)}` : typeName(p.verificationTypeId)))
      .join(', ');

    const partyLines = (label: string, party: PhysicalPartyDetails | null | undefined): string[] => {
      if (!party) return [];
      const lines = [`${label}: ${party.customerName?.trim() || '—'}`, `${label} mobile: ${maskMobile(party.primaryMobile || party.mobile)}`];
      const addresses = party.addresses?.length
        ? party.addresses.map((a) => ({ kind: a.addressType, text: formatAddress(a) }))
        : [
            ...(party.hasResidentialAddress ? [{ kind: 'RESIDENTIAL', text: formatAddress(party.residential) }] : []),
            ...(party.hasOfficeAddress ? [{ kind: 'OFFICE', text: formatAddress(party.office) }] : []),
          ];
      for (const a of addresses) {
        if (a.text) lines.push(`${label} ${a.kind === 'OFFICE' ? 'office' : 'residence'}: ${a.text}`);
      }
      return lines;
    };

    const submitted = parent.submittedAt ?? new Date();
    return [
      `Client: ${clientName}`,
      `Request number: ${this.requestNo(parent)}`,
      parent.product ? `Product: ${parent.product}` : '',
      verification ? `Verification: ${verification}` : '',
      `Mode: ${MODE_LABELS[parent.verificationMode] ?? parent.verificationMode}`,
      `Priority: ${parent.priority ? parent.priority.charAt(0) + parent.priority.slice(1).toLowerCase() : 'Medium'}`,
      ...partyLines('Applicant', parent.applicant),
      ...(parent.hasCoApplicant ? partyLines('Co-applicant', parent.coApplicant) : []),
      submitter ? `Submitted by: ${submitter.fullName || submitter.email}` : '',
      `Submitted on: ${submitted.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  private requestNo(parent: PhysicalVerification): string {
    return parent.agreementNumber?.trim() || parent.id.slice(0, 8).toUpperCase();
  }

  private async clientName(clientId: string): Promise<string> {
    const client = await this.clientRepo.findOne({ where: { id: clientId } });
    return client?.bankVendorName?.trim() || client?.companyName?.trim() || 'Client';
  }

  /**
   * Users responsible for a client: every active user the client is assigned to (any role),
   * else the client's sampler email.
   */
  async samplersForClient(clientId: string): Promise<{ users: Recipient[]; fallbackEmail: string | null }> {
    const rows = await this.assignedClientRepo.find({ where: { clientId }, select: ['userId'] });
    const ids = [...new Set(rows.map((r) => r.userId))];
    const users = ids.length
      ? await this.userRepo.find({
          where: { id: In(ids), isActive: true },
          select: ['id', 'email', 'fullName', 'role'],
        })
      : [];
    if (ids.length && users.length < ids.length) {
      this.logger.warn(`Client ${clientId}: ${ids.length - users.length} assigned user(s) are inactive or deleted and will not be notified`);
    }
    if (users.length) return { users, fallbackEmail: null };

    const client = await this.clientRepo.findOne({ where: { id: clientId } });
    const email = client?.samplerEmail?.trim() || null;
    if (!email) return { users: [], fallbackEmail: null };
    const byEmail = await this.userRepo.findOne({
      where: { email, isActive: true },
      select: ['id', 'email', 'fullName', 'role'],
    });
    if (byEmail) {
      return { users: [byEmail], fallbackEmail: null };
    }
    return { users: [], fallbackEmail: email };
  }

  private async send(
    to: Recipient | { email: string },
    msg: {
      title: string;
      body: string;
      icon: NotificationIcon;
      ctaUrl: string;
      ctaLabel: string;
      dedupeKey: string;
      details?: string;
      alwaysEmail?: boolean;
    },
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
        details: msg.details,
        alwaysEmail: msg.alwaysEmail,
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
    let details: string | undefined;
    try {
      details = await this.caseDetails(parent, clientName);
    } catch (err) {
      this.logger.warn(`Request ${reqNo}: could not build case details for email: ${String(err)}`);
    }
    const msg = {
      title: `New verification request ${reqNo}`,
      body: `${clientName} submitted request ${reqNo}${parent.customerName ? ` (${parent.customerName})` : ''} for your review.`,
      icon: 'info' as NotificationIcon,
      ctaUrl: `/super-admin/physical-verification-view/${parent.id}`,
      ctaLabel: 'Review request',
      dedupeKey: `pv-submitted:${parent.id}:${stamp}`,
      details,
      alwaysEmail: true,
    };
    if (users.length) {
      this.logger.log(
        `Request ${reqNo} (${clientName}): notifying sampler(s) ${users.map((u) => u.email || u.fullName || u.id).join(', ')}`,
      );
    } else if (fallbackEmail) {
      this.logger.log(`Request ${reqNo} (${clientName}): no assigned sampler user; emailing client sampler email ${fallbackEmail}`);
    }
    for (const u of users) await this.send(u, msg);
    if (!users.length && fallbackEmail) await this.send({ email: fallbackEmail }, msg);
    if (!users.length && !fallbackEmail) {
      this.logger.warn(
        `Request ${reqNo} (${clientName}): no sampler to notify. Assign this client to an active internal user (User Management → Internal Users → assigned clients) or set the client's sampler email.`,
      );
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
    const visitByAgent = new Map<string, string>();
    for (const v of visits) {
      if (!v.assignedFieldAgentUserId) continue;
      if (key && !(v.addressSnapshot?.addressKeys ?? []).includes(key)) continue;
      if (!visitByAgent.has(v.assignedFieldAgentUserId)) visitByAgent.set(v.assignedFieldAgentUserId, v.id);
    }
    const agentIds = new Set(visitByAgent.keys());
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
        ctaUrl: `/field-agent/physical-case-view/${visitByAgent.get(agent.id)}`,
        ctaLabel: 'Open case',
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
