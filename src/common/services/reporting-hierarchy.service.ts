import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SelectQueryBuilder, ObjectLiteral } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { User } from '../../modules/user/entities/user.entity';
import { UserReportingRelationship } from '../../modules/user/entities/user-reporting-relationship.entity';
import { UserAssignedClient } from '../../modules/user/entities/user-assigned-client.entity';
import { Client } from '../../modules/client/entities/client.entity';
import { FieldAssistant } from '../../modules/field-assistance/entities/field-assistant.entity';
import { Role } from '../enums/role.enum';

export type HierarchyViewer = {
  sub?: string;
  role?: string;
  clientId?: string | null;
};

export type HierarchyUserSummary = {
  id: string;
  fullName: string;
  email: string;
  role: Role | string;
  customRoleId: string | null;
  customRoleName: string | null;
  employeeType: string | null;
  isActive: boolean;
  userType: 'SUPER_ADMIN' | 'INTERNAL_EMPLOYEE' | 'FIELD_AGENT' | 'CLIENT_MANAGER' | 'CLIENT_USER' | 'OTHER';
};

export type HierarchyTreeNode = HierarchyUserSummary & {
  reportingPersons: HierarchyUserSummary[];
  directReportCount: number;
  assignedClients: { id: string; name: string }[];
  children: HierarchyTreeNode[];
};

/** Scope used by verification case modules for INTERNAL_USER managers. */
export type VerificationAccessScope =
  | { unrestricted: true }
  | { unrestricted: false; clientIds: string[]; userIds: string[] };

@Injectable()
export class ReportingHierarchyService {
  constructor(
    @InjectRepository(UserReportingRelationship)
    private readonly relRepo: Repository<UserReportingRelationship>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Client)
    private readonly clientRepo: Repository<Client>,
    @InjectRepository(FieldAssistant)
    private readonly faRepo: Repository<FieldAssistant>,
    @InjectRepository(UserAssignedClient)
    private readonly assignedClientRepo: Repository<UserAssignedClient>,
  ) {}

  isSuperAdmin(viewer: HierarchyViewer | string | undefined | null): boolean {
    const role = typeof viewer === 'string' ? viewer : viewer?.role;
    return role === Role.SUPER_ADMIN;
  }

  /**
   * null = unrestricted (Super Admin). Otherwise the set of user IDs the viewer may access.
   * Always includes the viewer themselves.
   */
  async getAccessibleUserIds(
    viewer: HierarchyViewer,
  ): Promise<string[] | null> {
    if (this.isSuperAdmin(viewer)) return null;
    const viewerId = viewer.sub;
    if (!viewerId) return [];
    const subordinates = await this.getSubordinateIds(viewerId);
    return Array.from(new Set([viewerId, ...subordinates]));
  }

  async canAccessUser(
    viewer: HierarchyViewer,
    targetUserId: string,
  ): Promise<boolean> {
    if (this.isSuperAdmin(viewer)) return true;
    if (!viewer.sub) return false;
    if (viewer.sub === targetUserId) return true;
    const accessible = await this.getAccessibleUserIds(viewer);
    if (accessible === null) return true;
    return accessible.includes(targetUserId);
  }

  async assertCanAccessUser(
    viewer: HierarchyViewer,
    targetUserId: string,
  ): Promise<void> {
    const ok = await this.canAccessUser(viewer, targetUserId);
    if (!ok) {
      throw new BadRequestException(
        'You do not have access to this user within your reporting hierarchy',
      );
    }
  }

  /**
   * Verification visibility scope for platform staff.
   * Super Admin → unrestricted.
   * Internal managers → clients + subordinate users (for assigned agents).
   */
  async getVerificationAccessScope(
    viewer: HierarchyViewer,
  ): Promise<VerificationAccessScope> {
    if (this.isSuperAdmin(viewer)) {
      return { unrestricted: true };
    }
    const [clientIds, userIds] = await Promise.all([
      this.getPhysicalAccessibleClientIds(viewer),
      this.getAccessibleUserIds(viewer),
    ]);
    return {
      unrestricted: false,
      clientIds: clientIds ?? [],
      userIds: userIds ?? [],
    };
  }

  async canAccessClient(
    viewer: HierarchyViewer,
    clientId: string | null | undefined,
  ): Promise<boolean> {
    if (this.isSuperAdmin(viewer)) return true;
    if (!clientId) return false;
    const clientIds = await this.getAccessibleClientIds(viewer);
    if (clientIds === null) return true;
    return clientIds.includes(clientId);
  }

  async assertCanAccessClient(
    viewer: HierarchyViewer,
    clientId: string | null | undefined,
  ): Promise<void> {
    const ok = await this.canAccessClient(viewer, clientId);
    if (!ok) {
      throw new ForbiddenException(
        'You can only access clients within your reporting hierarchy',
      );
    }
  }

  /** Client is within the viewer's physical scope (hierarchy + assigned clients). */
  async assertCanAccessPhysicalClient(
    viewer: HierarchyViewer,
    clientId: string | null | undefined,
  ): Promise<void> {
    if (this.isSuperAdmin(viewer)) {
      if (!clientId) throw new BadRequestException('Client is required');
      const exists = await this.clientRepo.exist({ where: { id: clientId } });
      if (!exists) throw new NotFoundException('Client not found');
      return;
    }
    const clientIds = clientId
      ? await this.getPhysicalAccessibleClientIds(viewer)
      : [];
    if (!clientId || !clientIds?.includes(clientId)) {
      throw new ForbiddenException(
        'You can only create physical verifications for clients assigned to you or your team',
      );
    }
  }

  /**
   * Case is visible if its client is in hierarchy scope OR any assigned
   * field-agent user id is in the manager's subordinate set.
   */
  async canAccessVerificationCase(
    viewer: HierarchyViewer,
    opts: {
      clientId?: string | null;
      assignedFieldAgentUserIds?: Array<string | null | undefined>;
    },
  ): Promise<boolean> {
    if (this.isSuperAdmin(viewer)) return true;
    const scope = await this.getVerificationAccessScope(viewer);
    if (scope.unrestricted) return true;

    if (opts.clientId && scope.clientIds.includes(opts.clientId)) {
      return true;
    }
    for (const agentId of opts.assignedFieldAgentUserIds ?? []) {
      if (agentId && scope.userIds.includes(agentId)) return true;
    }
    return false;
  }

  async assertCanAccessVerificationCase(
    viewer: HierarchyViewer,
    opts: {
      clientId?: string | null;
      assignedFieldAgentUserIds?: Array<string | null | undefined>;
    },
  ): Promise<void> {
    const ok = await this.canAccessVerificationCase(viewer, opts);
    if (!ok) {
      throw new ForbiddenException(
        'You can only access verification cases within your reporting hierarchy',
      );
    }
  }

  /**
   * Apply client-only hierarchy filter (digital / OCR).
   * Returns false when the viewer has no accessible clients (caller should short-circuit empty).
   */
  async applyClientHierarchyFilter(
    qb: SelectQueryBuilder<ObjectLiteral>,
    alias: string,
    viewer: HierarchyViewer,
    optionalClientId?: string | null,
  ): Promise<boolean> {
    if (this.isSuperAdmin(viewer)) {
      if (optionalClientId?.trim()) {
        qb.andWhere(`${alias}.client_id = :hierarchyClientId`, {
          hierarchyClientId: optionalClientId.trim(),
        });
      }
      return true;
    }

    const clientIds = await this.getAccessibleClientIds(viewer);
    if (clientIds === null) {
      if (optionalClientId?.trim()) {
        qb.andWhere(`${alias}.client_id = :hierarchyClientId`, {
          hierarchyClientId: optionalClientId.trim(),
        });
      }
      return true;
    }
    if (!clientIds.length) return false;

    if (optionalClientId?.trim()) {
      if (!clientIds.includes(optionalClientId.trim())) return false;
      qb.andWhere(`${alias}.client_id = :hierarchyClientId`, {
        hierarchyClientId: optionalClientId.trim(),
      });
      return true;
    }

    qb.andWhere(`${alias}.client_id IN (:...hierarchyClientIds)`, {
      hierarchyClientIds: clientIds,
    });
    return true;
  }

  /**
   * Apply physical-case hierarchy filter:
   * client in scope OR parent assigned agent in scope OR any visit assigned agent in scope.
   */
  async applyPhysicalHierarchyFilter(
    qb: SelectQueryBuilder<ObjectLiteral>,
    alias: string,
    viewer: HierarchyViewer,
    optionalClientId?: string | null,
  ): Promise<boolean> {
    if (this.isSuperAdmin(viewer)) {
      if (optionalClientId?.trim()) {
        qb.andWhere(`${alias}.client_id = :hierarchyClientId`, {
          hierarchyClientId: optionalClientId.trim(),
        });
      }
      return true;
    }

    const scope = await this.getVerificationAccessScope(viewer);
    if (scope.unrestricted) {
      if (optionalClientId?.trim()) {
        qb.andWhere(`${alias}.client_id = :hierarchyClientId`, {
          hierarchyClientId: optionalClientId.trim(),
        });
      }
      return true;
    }

    const { clientIds, userIds } = scope;
    if (!clientIds.length && !userIds.length) return false;

    if (optionalClientId?.trim()) {
      const cid = optionalClientId.trim();
      if (!clientIds.includes(cid)) {
        // Still allow if filtering by client outside scope but cases assigned to subordinate agents
        // under that client — keep OR with agent filter constrained to this client.
        if (!userIds.length) return false;
        qb.andWhere(`${alias}.client_id = :hierarchyClientId`, {
          hierarchyClientId: cid,
        });
        qb.andWhere(
          `(
            ${alias}.assigned_field_agent_user_id IN (:...hierarchyUserIds)
            OR EXISTS (
              SELECT 1 FROM physical_verification_visits hv
              WHERE hv.physical_verification_id = ${alias}.id
                AND hv.assigned_field_agent_user_id IN (:...hierarchyUserIds)
            )
          )`,
          { hierarchyUserIds: userIds },
        );
        return true;
      }
      qb.andWhere(`${alias}.client_id = :hierarchyClientId`, {
        hierarchyClientId: cid,
      });
      return true;
    }

    const parts: string[] = [];
    const params: Record<string, string[]> = {};
    if (clientIds.length) {
      parts.push(`${alias}.client_id IN (:...hierarchyClientIds)`);
      params.hierarchyClientIds = clientIds;
    }
    if (userIds.length) {
      parts.push(`${alias}.assigned_field_agent_user_id IN (:...hierarchyUserIds)`);
      parts.push(`EXISTS (
        SELECT 1 FROM physical_verification_visits hv
        WHERE hv.physical_verification_id = ${alias}.id
          AND hv.assigned_field_agent_user_id IN (:...hierarchyUserIds)
      )`);
      params.hierarchyUserIds = userIds;
    }
    qb.andWhere(`(${parts.join(' OR ')})`, params);
    return true;
  }

  async getReportingPersonIds(userId: string): Promise<string[]> {
    const rows = await this.relRepo.find({
      where: { userId },
      select: ['reportingPersonId'],
    });
    return rows.map((r) => r.reportingPersonId);
  }

  async getDirectReportIds(managerId: string): Promise<string[]> {
    const rows = await this.relRepo.find({
      where: { reportingPersonId: managerId },
      select: ['userId'],
    });
    return rows.map((r) => r.userId);
  }

  /** Transitive subordinates (all levels below). Does not include self. */
  async getSubordinateIds(managerId: string): Promise<string[]> {
    const allEdges = await this.relRepo.find({
      select: ['userId', 'reportingPersonId'],
    });
    const childrenByManager = new Map<string, string[]>();
    for (const e of allEdges) {
      const list = childrenByManager.get(e.reportingPersonId) ?? [];
      list.push(e.userId);
      childrenByManager.set(e.reportingPersonId, list);
    }

    const result: string[] = [];
    const seen = new Set<string>([managerId]);
    const queue = [...(childrenByManager.get(managerId) ?? [])];
    while (queue.length) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      result.push(id);
      for (const child of childrenByManager.get(id) ?? []) {
        if (!seen.has(child)) queue.push(child);
      }
    }
    return result;
  }

  async getReportingPersons(
    userId: string,
  ): Promise<HierarchyUserSummary[]> {
    const ids = await this.getReportingPersonIds(userId);
    if (!ids.length) return [];
    const users = await this.userRepo.find({
      where: { id: In(ids) },
      relations: ['customRole'],
    });
    return users.map((u) => this.toSummary(u));
  }

  async getReportingPersonsMap(
    userIds: string[],
  ): Promise<Map<string, HierarchyUserSummary[]>> {
    const map = new Map<string, HierarchyUserSummary[]>();
    if (!userIds.length) return map;
    const rows = await this.relRepo.find({
      where: { userId: In(userIds) },
    });
    if (!rows.length) {
      for (const id of userIds) map.set(id, []);
      return map;
    }
    const managerIds = [...new Set(rows.map((r) => r.reportingPersonId))];
    const managers = await this.userRepo.find({
      where: { id: In(managerIds) },
      relations: ['customRole'],
    });
    const managerMap = new Map(
      managers.map((m) => [m.id, this.toSummary(m)] as const),
    );
    for (const id of userIds) map.set(id, []);
    for (const row of rows) {
      const summary = managerMap.get(row.reportingPersonId);
      if (!summary) continue;
      const list = map.get(row.userId) ?? [];
      list.push(summary);
      map.set(row.userId, list);
    }
    return map;
  }

  /**
   * Replace reporting persons for a user. Pass [] to clear.
   * Validates self-report, existence, circular hierarchy.
   */
  async setReportingPersons(
    userId: string,
    reportingPersonIds: string[] | null | undefined,
  ): Promise<HierarchyUserSummary[]> {
    if (reportingPersonIds == null) {
      return this.getReportingPersons(userId);
    }

    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    const unique = [
      ...new Set(
        reportingPersonIds
          .map((id) => (id ?? '').trim())
          .filter((id) => id.length > 0),
      ),
    ];

    await this.validateReportingPersons(userId, unique);

    await this.relRepo.delete({ userId });
    if (unique.length) {
      await this.relRepo.save(
        unique.map((reportingPersonId) =>
          this.relRepo.create({
            id: randomUUID(),
            userId,
            reportingPersonId,
          }),
        ),
      );
    }

    // Keep legacy FA display field in sync when the user is a field agent.
    if (user.role === Role.FIELD_AGENT) {
      await this.syncFieldAgentReportingDisplay(userId, unique);
    }

    return this.getReportingPersons(userId);
  }

  async validateReportingPersons(
    userId: string,
    reportingPersonIds: string[],
  ): Promise<void> {
    if (reportingPersonIds.includes(userId)) {
      throw new BadRequestException(
        'A user cannot be their own reporting person',
      );
    }

    if (!reportingPersonIds.length) return;

    const managers = await this.userRepo.find({
      where: { id: In(reportingPersonIds) },
    });
    if (managers.length !== reportingPersonIds.length) {
      throw new BadRequestException(
        'One or more reporting persons were not found',
      );
    }
    for (const m of managers) {
      if (m.isActive === false) {
        throw new BadRequestException(
          `Reporting person ${m.id} is inactive and cannot be assigned`,
        );
      }
    }

    const subordinates = await this.getSubordinateIds(userId);
    const subordinateSet = new Set(subordinates);
    for (const managerId of reportingPersonIds) {
      if (subordinateSet.has(managerId)) {
        throw new BadRequestException(
          'Circular reporting relationship detected. A subordinate cannot be set as a reporting person.',
        );
      }
    }
  }

  /**
   * Eligible managers for the reporting-person picker.
   * Platform staff for platform/FA users; same-client users for client staff.
   */
  async listEligibleReportingPersons(params: {
    excludeUserId?: string;
    forUserId?: string;
    search?: string;
    limit?: number;
  }): Promise<HierarchyUserSummary[]> {
    const limit = Math.min(200, Math.max(1, params.limit ?? 100));
    const qb = this.userRepo
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.customRole', 'customRole')
      .leftJoin('user.client', 'client')
      .where('user.is_active = true')
      .andWhere('user.role IN (:...roles)', {
        roles: [
          Role.SUPER_ADMIN,
          Role.INTERNAL_USER,
          Role.CLIENT_ADMIN,
          Role.CLIENT_USER,
        ],
      })
      .orderBy('user.fullName', 'ASC')
      .take(limit);

    // Never offer the target user (or an explicit exclude) as their own manager.
    const excludedIds = [
      ...new Set(
        [params.excludeUserId, params.forUserId]
          .map((id) => (id ?? '').trim())
          .filter((id) => id.length > 0),
      ),
    ];
    if (excludedIds.length) {
      qb.andWhere('user.id NOT IN (:...excludedIds)', { excludedIds });
    }

    if (params.forUserId) {
      const target = await this.userRepo.findOne({
        where: { id: params.forUserId },
        relations: ['client'],
      });
      if (target?.client?.id) {
        qb.andWhere(
          '(user.role IN (:...platformRoles) OR client.id = :clientId)',
          {
            platformRoles: [Role.SUPER_ADMIN, Role.INTERNAL_USER],
            clientId: target.client.id,
          },
        );
      } else {
        // Internal / FA / Super Admin targets: prefer platform managers.
        qb.andWhere('user.role IN (:...platformRoles)', {
          platformRoles: [Role.SUPER_ADMIN, Role.INTERNAL_USER],
        });
      }

      // Exclude current subordinates to reduce invalid picks (server still validates).
      const subs = await this.getSubordinateIds(params.forUserId);
      if (subs.length) {
        qb.andWhere('user.id NOT IN (:...subs)', { subs });
      }
    }

    if (params.search?.trim()) {
      const term = `%${params.search.trim()}%`;
      qb.andWhere('(user.fullName LIKE :term OR user.email LIKE :term)', {
        term,
      });
    }

    const users = await qb.getMany();
    return users.map((u) => this.toSummary(u));
  }

  /**
   * Client IDs visible to the viewer via hierarchy:
   * - clients of subordinate CLIENT_* users
   * - clients referenced by subordinate field agents' assignCompanyClient
   */
  async getAccessibleClientIds(
    viewer: HierarchyViewer,
  ): Promise<string[] | null> {
    if (this.isSuperAdmin(viewer)) return null;
    const accessibleUserIds = await this.getAccessibleUserIds(viewer);
    if (!accessibleUserIds?.length) return [];

    const clientUsers = await this.userRepo
      .createQueryBuilder('u')
      .leftJoin('u.client', 'c')
      .select(['u.id', 'c.id'])
      .where('u.id IN (:...ids)', { ids: accessibleUserIds })
      .andWhere('u.role IN (:...roles)', {
        roles: [Role.CLIENT_ADMIN, Role.CLIENT_USER],
      })
      .getMany();

    const clientIds = new Set<string>();
    for (const u of clientUsers) {
      if (u.client?.id) clientIds.add(u.client.id);
    }

    const faUserIds = accessibleUserIds.filter((id) => id !== viewer.sub);
    if (faUserIds.length) {
      const agents = await this.faRepo
        .createQueryBuilder('fa')
        .select(['fa.id', 'fa.userId', 'fa.assignCompanyClient'])
        .where('fa.user_id IN (:...ids)', { ids: faUserIds })
        .getMany();

      const refs = agents
        .map((a) => a.assignCompanyClient?.trim())
        .filter((v): v is string => !!v);

      if (refs.length) {
        const clients = await this.clientRepo
          .createQueryBuilder('c')
          .select(['c.id', 'c.companyName'])
          .where('c.deleted_at IS NULL')
          .andWhere(
            '(c.id IN (:...refs) OR c.company_name IN (:...refs))',
            { refs },
          )
          .getMany();
        for (const c of clients) clientIds.add(c.id);
      }
    }

    return [...clientIds];
  }

  /**
   * Hierarchy clients plus clients explicitly assigned to the viewer or any
   * subordinate (user_assigned_clients). Used for physical verification scope.
   */
  async getPhysicalAccessibleClientIds(
    viewer: HierarchyViewer,
  ): Promise<string[] | null> {
    if (this.isSuperAdmin(viewer)) return null;
    const [hierarchyClientIds, accessibleUserIds] = await Promise.all([
      this.getAccessibleClientIds(viewer),
      this.getAccessibleUserIds(viewer),
    ]);
    const assigned = await this.getAssignedClientIdsForUsers(
      accessibleUserIds ?? [],
    );
    return [...new Set([...(hierarchyClientIds ?? []), ...assigned])];
  }

  async getAssignedClientIdsForUsers(userIds: string[]): Promise<string[]> {
    if (!userIds.length) return [];
    const rows = await this.assignedClientRepo
      .createQueryBuilder('uac')
      .innerJoin('uac.client', 'c')
      .select(['uac.clientId'])
      .where('uac.user_id IN (:...userIds)', { userIds })
      .andWhere('c.deleted_at IS NULL')
      .getMany();
    return [...new Set(rows.map((r) => r.clientId))];
  }

  async getAssignedClients(
    userId: string,
  ): Promise<{ id: string; name: string }[]> {
    const rows = await this.assignedClientRepo.find({
      where: { userId },
      relations: ['client'],
    });
    return rows
      .filter((r) => r.client && !r.client.deletedAt)
      .map((r) => ({
        id: r.client.id,
        name: r.client.bankVendorName || r.client.companyName || r.client.id,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Replace assigned clients for a user. Pass [] to clear; null/undefined leaves unchanged. */
  async setAssignedClients(
    userId: string,
    clientIds: string[] | null | undefined,
  ): Promise<{ id: string; name: string }[]> {
    if (clientIds == null) return this.getAssignedClients(userId);

    const unique = [
      ...new Set(
        clientIds.map((id) => (id ?? '').trim()).filter((id) => id.length > 0),
      ),
    ];
    if (unique.length) {
      const found = await this.clientRepo
        .createQueryBuilder('c')
        .select(['c.id'])
        .where('c.id IN (:...ids)', { ids: unique })
        .andWhere('c.deleted_at IS NULL')
        .getMany();
      if (found.length !== unique.length) {
        throw new BadRequestException(
          'One or more assigned clients were not found',
        );
      }
    }

    await this.assignedClientRepo.delete({ userId });
    if (unique.length) {
      await this.assignedClientRepo.save(
        unique.map((clientId) =>
          this.assignedClientRepo.create({
            id: randomUUID(),
            userId,
            clientId,
          }),
        ),
      );
    }
    return this.getAssignedClients(userId);
  }

  async getHierarchyTree(
    viewer: HierarchyViewer,
    filters?: {
      search?: string;
      role?: string;
      userType?: string;
    },
  ): Promise<HierarchyTreeNode[]> {
    const accessible = await this.getAccessibleUserIds(viewer);

    const allQb = this.userRepo
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.customRole', 'customRole')
      .leftJoinAndSelect('user.client', 'client')
      .where('user.is_active = true')
      .orderBy('user.fullName', 'ASC');

    if (accessible) {
      if (!accessible.length) return [];
      allQb.andWhere('user.id IN (:...ids)', { ids: accessible });
    }

    if (filters?.role) {
      allQb.andWhere('user.role = :role', { role: filters.role });
    }
    if (filters?.search?.trim()) {
      const term = `%${filters.search.trim()}%`;
      allQb.andWhere(
        '(user.fullName LIKE :term OR user.email LIKE :term)',
        { term },
      );
    }

    let users = await allQb.getMany();
    if (filters?.userType) {
      users = users.filter(
        (u) => this.resolveUserType(u) === filters.userType,
      );
    }

    const userIds = users.map((u) => u.id);
    const reportingMap = await this.getReportingPersonsMap(userIds);
    const edges = userIds.length
      ? await this.relRepo.find({ where: { userId: In(userIds) } })
      : [];

    const childrenByManager = new Map<string, string[]>();
    const userIdSet = new Set(userIds);
    for (const e of edges) {
      if (userIdSet.has(e.reportingPersonId) && userIdSet.has(e.userId)) {
        const list = childrenByManager.get(e.reportingPersonId) ?? [];
        list.push(e.userId);
        childrenByManager.set(e.reportingPersonId, list);
      }
    }

    const assignedClientsMap = await this.getAssignedClientsMap(users);

    const nodeMap = new Map<string, HierarchyTreeNode>();
    for (const u of users) {
      const summary = this.toSummary(u);
      nodeMap.set(u.id, {
        ...summary,
        reportingPersons: reportingMap.get(u.id) ?? [],
        directReportCount: (childrenByManager.get(u.id) ?? []).length,
        assignedClients: assignedClientsMap.get(u.id) ?? [],
        children: [],
      });
    }

    const roots: HierarchyTreeNode[] = [];

    for (const u of users) {
      const node = nodeMap.get(u.id)!;
      const parents = (reportingMap.get(u.id) ?? [])
        .map((p) => p.id)
        .filter((pid) => nodeMap.has(pid));
      if (!parents.length) {
        roots.push(node);
        continue;
      }
      // Attach under first visible parent to avoid duplicating multi-parent nodes in the tree.
      const parentNode = nodeMap.get(parents[0]);
      if (parentNode) {
        parentNode.children.push(node);
      } else {
        roots.push(node);
      }
    }

    for (const node of nodeMap.values()) {
      node.children.sort((a, b) => a.fullName.localeCompare(b.fullName));
    }
    roots.sort((a, b) => a.fullName.localeCompare(b.fullName));
    return roots;
  }

  async getDirectReportsSummaries(
    managerId: string,
  ): Promise<HierarchyUserSummary[]> {
    const ids = await this.getDirectReportIds(managerId);
    if (!ids.length) return [];
    const users = await this.userRepo.find({
      where: { id: In(ids) },
      relations: ['customRole'],
      order: { fullName: 'ASC' },
    });
    return users.map((u) => this.toSummary(u));
  }

  private async syncFieldAgentReportingDisplay(
    userId: string,
    reportingPersonIds: string[],
  ): Promise<void> {
    const fa = await this.faRepo.findOne({ where: { userId } });
    if (!fa) return;
    if (!reportingPersonIds.length) {
      fa.reportingManager = null;
      await this.faRepo.save(fa);
      return;
    }
    const managers = await this.userRepo.find({
      where: { id: In(reportingPersonIds) },
      select: ['id', 'fullName'],
    });
    // Prefer storing first manager UUID for legacy single-field consumers;
    // offer-letter text uses names via hierarchy when available.
    fa.reportingManager = managers[0]?.id ?? reportingPersonIds[0] ?? null;
    await this.faRepo.save(fa);
  }

  private async getAssignedClientsMap(
    users: User[],
  ): Promise<Map<string, { id: string; name: string }[]>> {
    const map = new Map<string, { id: string; name: string }[]>();
    for (const u of users) {
      if (u.client?.id) {
        map.set(u.id, [
          { id: u.client.id, name: u.client.companyName ?? u.client.id },
        ]);
      } else {
        map.set(u.id, []);
      }
    }

    if (users.length) {
      const assignedRows = await this.assignedClientRepo.find({
        where: { userId: In(users.map((u) => u.id)) },
        relations: ['client'],
      });
      for (const row of assignedRows) {
        if (!row.client || row.client.deletedAt) continue;
        const list = map.get(row.userId) ?? [];
        if (!list.some((c) => c.id === row.client.id)) {
          list.push({
            id: row.client.id,
            name:
              row.client.bankVendorName ||
              row.client.companyName ||
              row.client.id,
          });
        }
        map.set(row.userId, list);
      }
    }

    const faUsers = users.filter((u) => u.role === Role.FIELD_AGENT);
    if (!faUsers.length) return map;

    const agents = await this.faRepo.find({
      where: { userId: In(faUsers.map((u) => u.id)) },
      select: ['id', 'userId', 'assignCompanyClient'],
    });
    const refs = [
      ...new Set(
        agents
          .map((a) => a.assignCompanyClient?.trim())
          .filter((v): v is string => !!v),
      ),
    ];
    if (!refs.length) return map;

    const clients = await this.clientRepo
      .createQueryBuilder('c')
      .select(['c.id', 'c.companyName'])
      .where('c.deleted_at IS NULL')
      .andWhere('(c.id IN (:...refs) OR c.company_name IN (:...refs))', {
        refs,
      })
      .getMany();

    const byId = new Map(clients.map((c) => [c.id, c]));
    const byName = new Map(
      clients.map((c) => [c.companyName?.trim() ?? '', c]),
    );

    for (const a of agents) {
      if (!a.userId || !a.assignCompanyClient) continue;
      const ref = a.assignCompanyClient.trim();
      const client = byId.get(ref) ?? byName.get(ref);
      if (!client) continue;
      map.set(a.userId, [
        { id: client.id, name: client.companyName ?? client.id },
      ]);
    }
    return map;
  }

  toSummary(user: User): HierarchyUserSummary {
    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      customRoleId: user.customRoleId ?? null,
      customRoleName: user.customRole?.name ?? null,
      employeeType: user.employeeType ?? null,
      isActive: user.isActive !== false,
      userType: this.resolveUserType(user),
    };
  }

  resolveUserType(
    user: Pick<User, 'role'>,
  ): HierarchyUserSummary['userType'] {
    switch (user.role) {
      case Role.SUPER_ADMIN:
        return 'SUPER_ADMIN';
      case Role.INTERNAL_USER:
        return 'INTERNAL_EMPLOYEE';
      case Role.FIELD_AGENT:
        return 'FIELD_AGENT';
      case Role.CLIENT_ADMIN:
        return 'CLIENT_MANAGER';
      case Role.CLIENT_USER:
        return 'CLIENT_USER';
      default:
        return 'OTHER';
    }
  }
}
