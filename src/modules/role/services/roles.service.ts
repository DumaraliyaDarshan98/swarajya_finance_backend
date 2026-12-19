import {
  Injectable,
  HttpStatus,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Role } from '../entities/role.entity';
import { RolePermission } from '../entities/role-permission.entity';
import { AppModule } from '../../module/entities/app-module.entity';
import { Client } from '../../client/entities/client.entity';
import { User } from '../../user/entities/user.entity';
import { Permission } from '../../../common/enums/permission.enum';
import { CreateRoleDto } from '../dto/create-role.dto';
import { UpdateRoleDto } from '../dto/update-role.dto';
import { ListRolesQueryDto } from '../dto/list-roles-query.dto';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { Role as RoleEnum } from '../../../common/enums/role.enum';
import {
  APP_MODULE_CATALOG,
  PLATFORM_ONLY_MODULE_CODES,
  PV_WORKFLOW_MODULE_CODES,
} from '../../../common/constants/app-module-catalog';
import { randomUUID } from 'crypto';

type RequestUser = { role: string; clientId?: string };

/** Synthetic row shown in platform role listing (not stored in DB). */
export const DEFAULT_INTERNAL_ROLE_ID = '00000000-0000-4000-8000-000000000001';

@Injectable()
export class RolesService {
  constructor(
    @InjectRepository(Role) private roleRepo: Repository<Role>,
    @InjectRepository(RolePermission)
    private rolePermissionRepo: Repository<RolePermission>,
    @InjectRepository(AppModule) private moduleRepo: Repository<AppModule>,
    @InjectRepository(Client) private clientRepo: Repository<Client>,
    @InjectRepository(User) private userRepo: Repository<User>,
  ) {}

  private isPlatformAdmin(role: string): boolean {
    return role === RoleEnum.SUPER_ADMIN || role === RoleEnum.INTERNAL_USER;
  }

  private isClientTenantMember(user: RequestUser): boolean {
    return (
      user.role === RoleEnum.CLIENT_ADMIN ||
      user.role === RoleEnum.CLIENT_USER
    );
  }

  private requireClientId(user: RequestUser): string {
    if (!user.clientId) {
      throw new ForbiddenException('Client context is missing');
    }
    return user.clientId;
  }

  private assertRoleClientAccess(
    user: RequestUser,
    role: { client?: { id: string } | null },
  ): void {
    if (this.isPlatformAdmin(user.role)) {
      return;
    }
    if (this.isClientTenantMember(user)) {
      const clientId = this.requireClientId(user);
      if (role.client?.id !== clientId) {
        throw new ForbiddenException(
          'You can only access roles of your organization',
        );
      }
      return;
    }
    throw new ForbiddenException('Access denied');
  }

  async create(
    dto: CreateRoleDto,
    user: RequestUser,
  ): Promise<APIResponseInterface<Role>> {
    if (this.isClientTenantMember(user) && user.clientId && !dto.clientId) {
      dto.clientId = user.clientId;
    }

    if (dto.clientId) {
      if (
        !this.isPlatformAdmin(user.role) &&
        user.clientId !== dto.clientId
      ) {
        throw new ForbiddenException(
          'You can only create roles for your own client',
        );
      }
      await this.validateClientRoleCreationLimit(dto.clientId);
    } else {
      if (!this.isPlatformAdmin(user.role)) {
        throw new ForbiddenException(
          'Only platform admins can create internal roles',
        );
      }
    }

    await this.assertUniqueRoleName(dto.name, dto.clientId ?? null);

    const role = this.roleRepo.create({
      name: dto.name,
      description: dto.description,
      isActive: dto.isActive ?? true,
    });
    if (dto.clientId) {
      role.client = { id: dto.clientId } as any;
    }
    await this.roleRepo.save(role);

    await this.savePermissions(role.id, dto.permissions);
    const saved = await this.roleRepo.findOne({
      where: { id: role.id },
      relations: ['rolePermissions', 'rolePermissions.module'],
    });
    return {
      code: HttpStatus.CREATED,
      message: 'Role created successfully',
      data: saved!,
    };
  }

  async findAll(
    query: ListRolesQueryDto,
    user: RequestUser,
  ): Promise<APIResponseInterface<Role[]>> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));
    const skip = (page - 1) * limit;

    const qb = this.roleRepo
      .createQueryBuilder('role')
      .leftJoinAndSelect('role.rolePermissions', 'rp')
      .leftJoinAndSelect('rp.module', 'm')
      .leftJoinAndSelect('role.client', 'client')
      .orderBy('role.createdAt', 'DESC');

    const isPlatformAdmin = this.isPlatformAdmin(user.role);

    if (this.isClientTenantMember(user)) {
      const clientId = this.requireClientId(user);
      qb.andWhere('role.client_id = :clientId', { clientId });
    } else if (isPlatformAdmin) {
      if (query.clientId) {
        qb.andWhere('role.client_id = :clientId', {
          clientId: query.clientId,
        });
      } else {
        // Platform role management — internal roles only (not client tenant roles).
        qb.andWhere('role.client_id IS NULL');
      }
    } else {
      throw new ForbiddenException('Access denied');
    }

    let [list, total] = await qb.skip(skip).take(limit).getManyAndCount();

    if (isPlatformAdmin && !query.clientId && page === 1) {
      const hasDefault = list.some((r) => r.id === DEFAULT_INTERNAL_ROLE_ID);
      if (!hasDefault) {
        const defaultRole = {
          id: DEFAULT_INTERNAL_ROLE_ID,
          name: 'Internal User (Default)',
          description:
            'Default access for platform internal users without a custom role',
          isActive: true,
          client: null,
          rolePermissions: [
            {
              permission: Permission.VIEW,
              module: { name: 'Dashboard', code: 'DASHBOARD' },
            },
            {
              permission: Permission.LIST,
              module: { name: 'Dashboard', code: 'DASHBOARD' },
            },
            {
              permission: Permission.VIEW,
              module: { name: 'Client Management', code: 'CLIENT_MANAGEMENT' },
            },
            {
              permission: Permission.LIST,
              module: { name: 'Client Management', code: 'CLIENT_MANAGEMENT' },
            },
          ],
        } as Role;
        list = [defaultRole, ...list];
        total += 1;
      }
    }

    return {
      code: HttpStatus.OK,
      message: 'Roles fetched successfully',
      data: list,
      pagination: { total, page, pagePerRecord: limit },
    };
  }

  async findOne(
    id: string,
    user: RequestUser,
  ): Promise<APIResponseInterface<Role>> {
    const role = await this.roleRepo.findOne({
      where: { id },
      relations: ['rolePermissions', 'rolePermissions.module', 'client'],
    });
    if (!role) throw new NotFoundException('Role not found');
    this.assertRoleClientAccess(user, role);
    return {
      code: HttpStatus.OK,
      message: 'Role fetched successfully',
      data: role,
    };
  }

  async update(
    id: string,
    dto: UpdateRoleDto,
    user: RequestUser,
  ): Promise<APIResponseInterface<Role>> {
    const role = await this.roleRepo.findOne({
      where: { id },
      relations: ['client'],
    });
    if (!role) throw new NotFoundException('Role not found');
    this.assertRoleClientAccess(user, role);

    if (dto.name != null && dto.name.trim() !== role.name) {
      await this.assertUniqueRoleName(
        dto.name,
        role.client?.id ?? null,
        id,
      );
      role.name = dto.name;
    }
    if (dto.description != null) role.description = dto.description;
    if (dto.isActive != null) role.isActive = dto.isActive;
    await this.roleRepo.save(role);

    if (dto.permissions != null) {
      await this.rolePermissionRepo.delete({ roleId: id });
      await this.savePermissions(id, dto.permissions);
    }

    const updated = await this.roleRepo.findOne({
      where: { id },
      relations: ['rolePermissions', 'rolePermissions.module'],
    });
    return {
      code: HttpStatus.OK,
      message: 'Role updated successfully',
      data: updated!,
    };
  }

  async remove(
    id: string,
    user: RequestUser,
  ): Promise<APIResponseInterface<null>> {
    const role = await this.roleRepo.findOne({
      where: { id },
      relations: ['client'],
    });
    if (!role) throw new NotFoundException('Role not found');
    this.assertRoleClientAccess(user, role);

    const assignedUsers = await this.userRepo.count({
      where: { customRoleId: id },
    });
    if (assignedUsers > 0) {
      throw new ConflictException(
        assignedUsers === 1
          ? 'This role is assigned to a user, so it cannot be deleted. Please reassign the user first.'
          : `This role is assigned to ${assignedUsers} users, so it cannot be deleted. Please reassign those users first.`,
      );
    }

    await this.roleRepo.remove(role);
    return {
      code: HttpStatus.OK,
      message: 'Role deleted successfully',
      data: null,
    };
  }

  /**
   * Role names must be unique within the same tenant scope
   * (platform roles: client_id IS NULL; client roles: same client).
   */
  private async assertUniqueRoleName(
    name: string,
    clientId: string | null,
    excludeRoleId?: string,
  ): Promise<void> {
    const trimmed = (name ?? '').trim();
    if (!trimmed) {
      throw new ConflictException('Role name is required');
    }
    const qb = this.roleRepo
      .createQueryBuilder('role')
      .where('LOWER(role.name) = LOWER(:name)', { name: trimmed });
    if (clientId) {
      qb.andWhere('role.client_id = :clientId', { clientId });
    } else {
      qb.andWhere('role.client_id IS NULL');
    }
    if (excludeRoleId) {
      qb.andWhere('role.id != :excludeRoleId', { excludeRoleId });
    }
    const existing = await qb.getOne();
    if (existing) {
      throw new ConflictException(
        'A role with this name already exists in this organization',
      );
    }
  }

  private async savePermissions(
    roleId: string,
    permissions: { moduleId: string; permissions: string[] }[],
  ) {
    const modules = await this.moduleRepo.find();
    const byId = new Map(modules.map((m) => [m.id, m]));
    const auditAllowed = new Set([Permission.VIEW, Permission.LIST]);

    const toInsert: Partial<RolePermission>[] = [];
    for (const p of permissions) {
      const mod = byId.get(p.moduleId);
      if (!mod || mod.isGroup) continue; // groups are UI-only
      const moduleCode = mod.code;
      for (const perm of p.permissions) {
        if (!Object.values(Permission).includes(perm as Permission)) continue;
        // Audit logs are read-only — ignore ADD/EDIT/DELETE even if sent by older clients.
        if (
          moduleCode === 'AUDIT_LOG' &&
          !auditAllowed.has(perm as Permission)
        ) {
          continue;
        }
        toInsert.push({
          roleId,
          moduleId: p.moduleId,
          permission: perm as Permission,
        });
      }
    }
    if (toInsert.length) {
      await this.rolePermissionRepo.insert(
        toInsert as Parameters<typeof this.rolePermissionRepo.insert>[0],
      );
    }
  }

  async getModules(user?: {
    role: string;
  }): Promise<APIResponseInterface<AppModule[]>> {
    const list = await this.moduleRepo.find({ order: { sortOrder: 'ASC' } });
    const role = user?.role;
    let filtered = list;

    if (role === RoleEnum.CLIENT_ADMIN || role === RoleEnum.CLIENT_USER) {
      // Client role UI: only modules that appear in client-admin nav / features
      filtered = list.filter((m) => !PLATFORM_ONLY_MODULE_CODES.has(m.code));
    }

    return {
      code: HttpStatus.OK,
      message: 'Modules fetched successfully',
      data: filtered,
    };
  }

  async validateClientRoleCreationLimit(clientId: string): Promise<void> {
    const client = await this.clientRepo.findOne({ where: { id: clientId } });
    const maxRoles = client?.setting?.maxRoles;
    if (maxRoles == null || maxRoles <= 0) {
      return;
    }
    const currentCount = await this.roleRepo.count({
      where: { client: { id: clientId } as any },
    });
    if (currentCount >= maxRoles) {
      throw new ForbiddenException(
        'Role creation limit reached for this organization. Contact your administrator.',
      );
    }
  }

  /**
   * Idempotent catalog sync: insert missing modules, update name/parent/sort/group.
   * Also backfills ATTENDANCE / LEAVE_MANAGEMENT for roles that already had IUM.
   */
  async seedModulesIfEmpty(): Promise<void> {
    await this.ensureModuleCatalogSynced();
  }

  async ensureModuleCatalogSynced(): Promise<void> {
    const existing = await this.moduleRepo.find();
    const byCode = new Map(existing.map((m) => [m.code, m]));

    // Pass 1: update existing rows first (avoids unique-name clashes when renaming).
    for (const entry of APP_MODULE_CATALOG) {
      const row = byCode.get(entry.code);
      if (!row) continue;
      let dirty = false;
      if (row.name !== entry.name) {
        row.name = entry.name;
        dirty = true;
      }
      if ((row.description || '') !== entry.description) {
        row.description = entry.description;
        dirty = true;
      }
      if (row.sortOrder !== entry.sortOrder) {
        row.sortOrder = entry.sortOrder;
        dirty = true;
      }
      const nextParent = entry.parentCode ?? null;
      if ((row.parentCode ?? null) !== nextParent) {
        row.parentCode = nextParent;
        dirty = true;
      }
      const nextGroup = !!entry.isGroup;
      if (!!row.isGroup !== nextGroup) {
        row.isGroup = nextGroup;
        dirty = true;
      }
      if (dirty) await this.moduleRepo.save(row);
    }

    // Pass 2: insert missing codes.
    const inserted: string[] = [];
    for (const entry of APP_MODULE_CATALOG) {
      if (byCode.has(entry.code)) continue;
      inserted.push(entry.code);
      const created = this.moduleRepo.create({
        id: randomUUID(),
        name: entry.name,
        code: entry.code,
        description: entry.description,
        sortOrder: entry.sortOrder,
        parentCode: entry.parentCode ?? null,
        isGroup: !!entry.isGroup,
      });
      await this.moduleRepo.save(created);
      byCode.set(entry.code, created);
    }

    await this.backfillAttendanceLeaveFromInternalUserMgmt(byCode);
    const newPvModules = PV_WORKFLOW_MODULE_CODES.filter((c) => inserted.includes(c));
    if (newPvModules.length) {
      await this.backfillPvWorkflowFromVerification(byCode, newPvModules);
    }
  }

  /**
   * Runs only when PV workflow modules are first created: roles that could already
   * edit VERIFICATION (and so assign / review / complete) keep that ability.
   */
  private async backfillPvWorkflowFromVerification(
    byCode: Map<string, AppModule>,
    codes: readonly string[],
  ): Promise<void> {
    const verification = byCode.get('VERIFICATION');
    if (!verification) return;
    const editRows = await this.rolePermissionRepo.find({
      where: { moduleId: verification.id, permission: Permission.EDIT },
    });
    const roleIds = [...new Set(editRows.map((r) => r.roleId))];
    for (const roleId of roleIds) {
      for (const code of codes) {
        const target = byCode.get(code);
        if (!target) continue;
        const existing = await this.rolePermissionRepo.find({
          where: { roleId, moduleId: target.id },
        });
        const have = new Set(existing.map((e) => e.permission));
        const missing = [Permission.VIEW, Permission.LIST, Permission.EDIT].filter(
          (p) => !have.has(p),
        );
        if (!missing.length) continue;
        await this.rolePermissionRepo.insert(
          missing.map((permission) => ({
            id: randomUUID(),
            roleId,
            moduleId: target.id,
            permission,
          })) as Parameters<typeof this.rolePermissionRepo.insert>[0],
        );
      }
    }
  }

  /**
   * Preserve existing access: roles with INTERNAL_USER_MANAGEMENT also receive
   * ATTENDANCE + LEAVE_MANAGEMENT with the same action set (idempotent).
   */
  private async backfillAttendanceLeaveFromInternalUserMgmt(
    byCode: Map<string, AppModule>,
  ): Promise<void> {
    const ium = byCode.get('INTERNAL_USER_MANAGEMENT');
    const attendance = byCode.get('ATTENDANCE');
    const leave = byCode.get('LEAVE_MANAGEMENT');
    if (!ium || !attendance || !leave) return;

    const iumPerms = await this.rolePermissionRepo.find({
      where: { moduleId: ium.id },
    });
    if (!iumPerms.length) return;

    const byRole = new Map<string, string[]>();
    for (const rp of iumPerms) {
      const list = byRole.get(rp.roleId) || [];
      if (!list.includes(rp.permission)) list.push(rp.permission);
      byRole.set(rp.roleId, list);
    }

    for (const [roleId, perms] of byRole) {
      for (const target of [attendance, leave]) {
        const existing = await this.rolePermissionRepo.find({
          where: { roleId, moduleId: target.id },
        });
        const have = new Set(existing.map((e) => e.permission));
        const missing = perms.filter((p) => !have.has(p as Permission));
        if (!missing.length) continue;
        await this.rolePermissionRepo.insert(
          missing.map((permission) => ({
            id: randomUUID(),
            roleId,
            moduleId: target.id,
            permission: permission as Permission,
          })) as Parameters<typeof this.rolePermissionRepo.insert>[0],
        );
      }
    }
  }
}
