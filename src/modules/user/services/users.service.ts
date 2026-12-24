import {
  Injectable,
  HttpStatus,
  ForbiddenException,
  ConflictException,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User } from '../entities/user.entity';
import { Role as RoleEntity } from '../../role/entities/role.entity';
import { Client } from '../../client/entities/client.entity';
import { Role } from '../../../common/enums/role.enum';
import { ListUsersQueryDto } from '../dto/list-users-query.dto';
import { CreateInternalUserDto } from '../dto/create-internal-user.dto';
import { CreateClientUserDto } from '../dto/create-client-user.dto';
import { UpdateInternalUserDto } from '../dto/update-internal-user.dto';
import { UpdateUserStatusDto } from '../dto/update-user-status.dto';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { SuperAdminSettingsService } from '../../super-admin-settings/services/super-admin-settings.service';
import { UserRepository } from '../repositories/user.repository';
import { MailService } from '../../mail/services/mail.service';
import {
  HierarchyUserSummary,
  ReportingHierarchyService,
} from '../../../common/services/reporting-hierarchy.service';
import { PermissionsService } from '../../../common/services/permissions.service';

const DEFAULT_INTERNAL_USER_PASSWORD = 'Internal@123';

type RequestUser = { role: string; clientId?: string; sub?: string };

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User) private repo: Repository<User>,
    @InjectRepository(RoleEntity) private roleRepo: Repository<RoleEntity>,
    @InjectRepository(Client) private clientRepo: Repository<Client>,
    private readonly superAdminSettingsService: SuperAdminSettingsService,
    private readonly userRepository: UserRepository,
    private readonly mailService: MailService,
    private readonly hierarchy: ReportingHierarchyService,
    private readonly permissions: PermissionsService,
  ) {}

  findByEmail(email: string) {
    return this.userRepository.findByEmail(email);
  }

  findById(id: string) {
    return this.repo.findOne({
      where: { id },
      relations: ['client', 'customRole'],
    });
  }

  save(user: Partial<User>) {
    return this.userRepository.save(user);
  }

  private normalizeNullableString(value?: string | null): string | null {
    if (value == null) return null;
    const normalized = value.trim();
    return normalized.length ? normalized : null;
  }

  private isPlatformAdmin(role: string): boolean {
    return role === Role.SUPER_ADMIN || role === Role.INTERNAL_USER;
  }

  private isClientTenantMember(user: RequestUser): boolean {
    return user.role === Role.CLIENT_ADMIN || user.role === Role.CLIENT_USER;
  }

  private requireClientId(user: RequestUser): string {
    if (!user.clientId) {
      throw new ForbiddenException('Client context is missing');
    }
    return user.clientId;
  }

  async findAll(
    query: ListUsersQueryDto,
    user: RequestUser,
  ): Promise<APIResponseInterface<Partial<User>[]>> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    const qb = this.repo
      .createQueryBuilder('user')
      .select([
        'user.id',
        'user.fullName',
        'user.email',
        'user.role',
        'user.createdAt',
        'user.customRoleId',
        'user.isActive',
      ])
      .leftJoin('user.client', 'client')
      .leftJoin('user.customRole', 'customRole')
      .addSelect(['client.id', 'client.companyName'])
      .addSelect(['customRole.id', 'customRole.name'])
      .orderBy('user.createdAt', 'DESC');

    const isPlatformAdmin = this.isPlatformAdmin(user.role);
    const isClientTenant = this.isClientTenantMember(user);

    if (query.clientId) {
      if (isPlatformAdmin) {
        qb.andWhere('client.id = :clientId', { clientId: query.clientId });
      } else if (isClientTenant) {
        const clientId = this.requireClientId(user);
        if (clientId !== query.clientId) {
          throw new ForbiddenException(
            'You can only view users of your organization',
          );
        }
        qb.andWhere('client.id = :clientId', { clientId });
      } else {
        throw new ForbiddenException('Access denied');
      }
      if (!query.role) {
        qb.andWhere('user.role IN (:...clientOrgRoles)', {
          clientOrgRoles: [Role.CLIENT_ADMIN, Role.CLIENT_USER],
        });
      }
    } else if (isClientTenant) {
      const clientId = this.requireClientId(user);
      qb.andWhere('client.id = :clientId', { clientId });
      if (!query.role) {
        qb.andWhere('user.role IN (:...clientOrgRoles)', {
          clientOrgRoles: [Role.CLIENT_ADMIN, Role.CLIENT_USER],
        });
      }
    } else if (isPlatformAdmin) {
      if (!query.role) {
        qb.andWhere('user.role IN (:...platformRoles)', {
          platformRoles: [Role.SUPER_ADMIN, Role.INTERNAL_USER],
        });
      }
    } else {
      throw new ForbiddenException('Access denied');
    }

    if (query.search?.trim()) {
      const term = `%${query.search.trim()}%`;
      qb.andWhere('(user.fullName LIKE :term OR user.email LIKE :term)', {
        term,
      });
    }

    if (query.role) {
      qb.andWhere('user.role = :role', { role: query.role });
    }

    if (query.onlyDefaultInternalRole) {
      qb.andWhere('user.customRoleId IS NULL');
    } else if (query.customRoleId) {
      qb.andWhere('user.customRoleId = :customRoleId', {
        customRoleId: query.customRoleId,
      });
    }

    // Hierarchy-based visibility for non–Super Admin platform users.
    if (isPlatformAdmin && !this.hierarchy.isSuperAdmin(user)) {
      const accessible = await this.hierarchy.getAccessibleUserIds(user);
      if (!accessible?.length) {
        return {
          code: HttpStatus.OK,
          message: 'Users fetched successfully',
          data: [],
          pagination: { total: 0, page, pagePerRecord: limit },
        };
      }
      qb.andWhere('user.id IN (:...accessibleIds)', {
        accessibleIds: accessible,
      });
    }

    if (query.reportingPersonId) {
      qb.innerJoin(
        'user_reporting_relationships',
        'urr_filter',
        'urr_filter.user_id = user.id AND urr_filter.reporting_person_id = :filterManagerId',
        { filterManagerId: query.reportingPersonId },
      );
    }

    const [list, total] = await qb.skip(skip).take(limit).getManyAndCount();
    const reportingMap = await this.hierarchy.getReportingPersonsMap(
      list.map((u) => u.id),
    );

    const safeList = list.map((u) => {
      const o = u as any;
      const { password, resetToken, resetTokenExpiry, ...rest } = o;
      return {
        ...rest,
        reportingPersons: reportingMap.get(u.id) ?? [],
        reportingPersonIds: (reportingMap.get(u.id) ?? []).map((p) => p.id),
      };
    });

    return {
      code: HttpStatus.OK,
      message: 'Users fetched successfully',
      data: safeList,
      pagination: { total, page, pagePerRecord: limit },
    };
  }

  async createFieldAgentUser(params: {
    fullName: string;
    email: string;
  }): Promise<{ user: User; plainPassword: string }> {
    const email = params.email.trim().toLowerCase();
    const existing = await this.repo.findOne({ where: { email } });
    if (existing) {
      throw new ConflictException('User with this email already exists');
    }

    const plainPassword = Math.random().toString(36).slice(-8);
    const hashed = await bcrypt.hash(plainPassword, 10);
    const user = this.repo.create({
      fullName: params.fullName.trim(),
      email,
      password: hashed,
      role: Role.FIELD_AGENT,
      customRoleId: null,
    });
    const saved = await this.repo.save(user);
    return { user: saved, plainPassword };
  }

  async deleteById(id: string): Promise<APIResponseInterface<{ id: string }>> {
    const user = await this.repo.findOne({ where: { id } });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    await this.repo.delete(id);
    return {
      code: HttpStatus.OK,
      message: 'User successfully deleted',
      data: { id },
    };
  }

  async updateFieldAgentLogin(
    userId: string,
    params: { fullName?: string; email?: string },
  ): Promise<void> {
    const user = await this.repo.findOne({ where: { id: userId } });
    if (!user || user.role !== Role.FIELD_AGENT) return;

    if (params.fullName?.trim()) {
      user.fullName = params.fullName.trim();
    }
    if (params.email?.trim()) {
      const email = params.email.trim().toLowerCase();
      if (email !== user.email) {
        const existing = await this.repo.findOne({ where: { email } });
        if (existing && existing.id !== userId) {
          throw new ConflictException('User with this email already exists');
        }
        user.email = email;
      }
    }
    await this.repo.save(user);
  }

  async createInternalUser(
    dto: CreateInternalUserDto,
  ): Promise<APIResponseInterface<Partial<User>>> {
    const existing = await this.repo.findOne({ where: { email: dto.email } });
    if (existing) {
      throw new ConflictException('User with this email already exists');
    }
    if (dto.customRoleId) {
      await this.validateInternalCustomRole(dto.customRoleId);
    }
    const password = dto.password?.trim() || DEFAULT_INTERNAL_USER_PASSWORD;
    const hashed = await bcrypt.hash(password, 10);
    const user = this.repo.create({
      fullName: dto.fullName,
      email: dto.email,
      password: hashed,
      role: dto.role ?? Role.INTERNAL_USER,
      customRoleId: dto.customRoleId ?? null,
      employeeType: dto.employeeType ?? null,
      mobileNumber: dto.mobileNumber ?? null,
      alternateNumber: dto.alternateNumber ?? null,
      educationDetails: dto.educationDetails ?? null,
      flatPlotNo: dto.flatPlotNo ?? null,
      addressLine1: dto.addressLine1 ?? null,
      addressLine2: dto.addressLine2 ?? null,
      landmark: dto.landmark ?? null,
      country: dto.country ?? null,
      state: dto.state ?? null,
      city: dto.city ?? null,
      pincode: dto.pincode ?? null,
      resumeUrl: this.normalizeNullableString(dto.resumeUrl),
      panUrl: this.normalizeNullableString(dto.panUrl),
      addressProofUrl: this.normalizeNullableString(dto.addressProofUrl),
      cancelledChequeUrl: this.normalizeNullableString(dto.cancelledChequeUrl),
      cancelledChequeUrl2: this.normalizeNullableString(dto.cancelledChequeUrl2),
      offerLetterUrl: this.normalizeNullableString(dto.offerLetterUrl),
      marksheet12Url: this.normalizeNullableString(dto.marksheet12Url),
      graduationMarksheetUrl: this.normalizeNullableString(
        dto.graduationMarksheetUrl,
      ),
      postGraduateCertUrl: this.normalizeNullableString(dto.postGraduateCertUrl),
      additionalCertUrl: this.normalizeNullableString(dto.additionalCertUrl),
      salaryStructure: dto.salaryStructure
        ? ({ ...dto.salaryStructure } as object)
        : null,
      joiningDate: dto.joiningDate ? dto.joiningDate.slice(0, 10) : null,
      // New internal users must accept role-wise Offer Letter on first login (when pack exists).
      isAcceptOfferLetter: false,
      offerAcceptedAt: null,
      offerAcceptedPackId: null,
      offerAcceptedPackVersion: null,
    });
    const saved = await this.repo.save(user);

    let reportingPersons: HierarchyUserSummary[] = [];
    if (dto.reportingPersonIds) {
      reportingPersons = await this.hierarchy.setReportingPersons(
        saved.id,
        dto.reportingPersonIds,
      );
    }
    const assignedClients = await this.hierarchy.setAssignedClients(
      saved.id,
      dto.assignedClientIds ?? [],
    );

    let roleLabel =
      saved.role === Role.SUPER_ADMIN ? 'Super Admin' : 'Internal User';
    if (dto.customRoleId) {
      const customRole = await this.roleRepo.findOne({
        where: { id: dto.customRoleId },
      });
      if (customRole?.name?.trim()) {
        roleLabel = customRole.name.trim();
      }
    }

    try {
      await this.mailService.sendInternalUserCredentials(
        saved.email,
        saved.fullName,
        password,
        roleLabel,
      );
    } catch (err) {
      this.logger.error(
        `Internal user credentials mail failed userId=${saved.id} to=${saved.email}`,
        err instanceof Error ? err.stack : String(err),
      );
    }

    const { password: _, resetToken, resetTokenExpiry, ...safe } = saved;
    return {
      code: HttpStatus.CREATED,
      message: 'Internal user created successfully. Login credentials emailed to the user.',
      data: {
        ...safe,
        reportingPersons,
        reportingPersonIds: reportingPersons.map((p) => p.id),
        assignedClients,
        assignedClientIds: assignedClients.map((c) => c.id),
      } as any,
    };
  }

  async createClientUser(
    dto: CreateClientUserDto,
    reqUser: RequestUser,
  ): Promise<APIResponseInterface<Partial<User>>> {
    if (!this.isClientTenantMember(reqUser)) {
      throw new ForbiddenException(
        'Only organization users can create client staff accounts',
      );
    }
    const clientId = this.requireClientId(reqUser);

    await this.validateClientUserCreationLimit(clientId);
    await this.validateClientCustomRole(dto.customRoleId, clientId);

    const existing = await this.repo.findOne({
      where: { email: dto.email.trim().toLowerCase() },
    });
    if (existing) {
      throw new ConflictException('User with this email already exists');
    }

    const plainPassword =
      dto.password?.trim() || Math.random().toString(36).slice(-10);
    const hashed = await bcrypt.hash(plainPassword, 10);
    const user = this.repo.create({
      fullName: dto.fullName.trim(),
      email: dto.email.trim().toLowerCase(),
      password: hashed,
      role: Role.CLIENT_USER,
      customRoleId: dto.customRoleId,
      mobileNumber: dto.mobileNumber?.trim() ?? null,
      client: { id: clientId } as Client,
    });
    const saved = await this.repo.save(user);
    let reportingPersons: HierarchyUserSummary[] = [];
    if (dto.reportingPersonIds) {
      reportingPersons = await this.hierarchy.setReportingPersons(
        saved.id,
        dto.reportingPersonIds,
      );
    }
    const { password: _, resetToken, resetTokenExpiry, ...safe } = saved;
    return {
      code: HttpStatus.CREATED,
      message: 'Client user created successfully',
      data: {
        ...safe,
        reportingPersons,
        reportingPersonIds: reportingPersons.map((p) => p.id),
      } as any,
    };
  }

  /**
   * Enforces per-client maxUsers (client.setting) and global maxClientUsers.
   */
  async validateClientUserCreationLimit(clientId: string): Promise<void> {
    const currentCount = await this.repo.count({
      where: { role: Role.CLIENT_USER, client: { id: clientId } as any },
    });

    const client = await this.clientRepo.findOne({ where: { id: clientId } });
    const clientMax = client?.setting?.maxUsers;
    if (clientMax != null && clientMax > 0 && currentCount >= clientMax) {
      throw new ForbiddenException(
        'Client user limit reached for this organization. Contact your administrator.',
      );
    }

    const settings =
      await this.superAdminSettingsService.getEffectiveSettings();
    const globalMax = settings.data?.maxClientUsers;
    if (globalMax != null && globalMax > 0 && currentCount >= globalMax) {
      throw new ForbiddenException(
        'User creation limit reached. Please contact the administrator.',
      );
    }
  }

  private async validateClientCustomRole(
    customRoleId: string,
    clientId: string,
  ): Promise<void> {
    const role = await this.roleRepo.findOne({
      where: { id: customRoleId },
      relations: ['client'],
    });
    if (!role || !role.isActive) {
      throw new ForbiddenException('Selected role is invalid or inactive');
    }
    if (role.client?.id !== clientId) {
      throw new ForbiddenException(
        'Selected role does not belong to your organization',
      );
    }
  }

  private async validateInternalCustomRole(customRoleId: string): Promise<void> {
    const role = await this.roleRepo.findOne({
      where: { id: customRoleId },
      relations: ['client'],
    });
    if (!role || !role.isActive) {
      throw new ForbiddenException('Selected role is invalid or inactive');
    }
    if (role.client != null) {
      throw new ForbiddenException(
        'Internal users must be assigned an internal role',
      );
    }
  }

  async findOne(
    id: string,
    reqUser: RequestUser,
  ): Promise<APIResponseInterface<Partial<User> & {
    reportingPersons?: HierarchyUserSummary[];
    reportingPersonIds?: string[];
    directReports?: HierarchyUserSummary[];
    assignedClients?: { id: string; name: string }[];
    assignedClientIds?: string[];
  }>> {
    const user = await this.repo.findOne({
      where: { id },
      relations: ['client', 'customRole'],
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    if (this.isPlatformAdmin(reqUser.role)) {
      if (!this.hierarchy.isSuperAdmin(reqUser)) {
        // Self-profile is always allowed; other users need employee-management module.
        if (reqUser.sub !== id) {
          const canManage = await this.permissions.userHasPermission(
            reqUser.sub!,
            reqUser.role,
            'INTERNAL_USER_MANAGEMENT',
            ['VIEW', 'LIST'],
          );
          if (!canManage) {
            throw new ForbiddenException(
              'Missing permission VIEW|LIST on INTERNAL_USER_MANAGEMENT',
            );
          }
        }
        const allowed = await this.hierarchy.canAccessUser(reqUser, id);
        if (!allowed) {
          throw new ForbiddenException(
            'You can only view users within your reporting hierarchy',
          );
        }
      }
    } else if (this.isClientTenantMember(reqUser)) {
      const clientId = this.requireClientId(reqUser);
      if (!user.client || user.client.id !== clientId) {
        throw new ForbiddenException('You can only view users of your client');
      }
    } else {
      throw new ForbiddenException('Access denied');
    }
    const reportingPersons = await this.hierarchy.getReportingPersons(id);
    const directReports = await this.hierarchy.getDirectReportsSummaries(id);
    const assignedClients = await this.hierarchy.getAssignedClients(id);
    const { password, resetToken, resetTokenExpiry, ...safe } = user;
    return {
      code: HttpStatus.OK,
      message: 'User fetched successfully',
      data: {
        ...safe,
        reportingPersons,
        reportingPersonIds: reportingPersons.map((p) => p.id),
        directReports,
        assignedClients,
        assignedClientIds: assignedClients.map((c) => c.id),
      },
    };
  }

  /** Logged-in user profile (any role that can access /users). */
  async getMe(userId: string): Promise<APIResponseInterface<Partial<User>>> {
    const user = await this.repo.findOne({
      where: { id: userId },
      relations: ['client', 'customRole'],
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    const reportingPersons = await this.hierarchy.getReportingPersons(userId);
    const { password, resetToken, resetTokenExpiry, ...safe } = user;
    // Self-registered client admins only have contact details on the client record.
    if (safe.role === Role.CLIENT_ADMIN && safe.client) {
      const c = safe.client;
      safe.fullName ||= c.contactPerson ?? safe.fullName;
      safe.mobileNumber ||= c.mobileNumber || c.phone || null;
      safe.country ||= c.country || 'India';
      safe.state ||= c.state ?? null;
      safe.city ||= c.city ?? null;
      safe.pincode ||= c.pinCode ?? null;
      if (!safe.flatPlotNo && !safe.addressLine1 && !safe.addressLine2 && !safe.landmark) {
        safe.addressLine1 = c.address ?? null;
      }
    }
    return {
      code: HttpStatus.OK,
      message: 'Profile fetched successfully',
      data: {
        ...safe,
        reportingPersons,
        reportingPersonIds: reportingPersons.map((p) => p.id),
      } as any,
    };
  }

  /**
   * Self-service profile update. Role / customRole cannot be changed here.
   */
  async updateMe(
    userId: string,
    dto: UpdateInternalUserDto,
  ): Promise<APIResponseInterface<Partial<User>>> {
    const user = await this.repo.findOne({
      where: { id: userId },
      relations: ['client', 'customRole'],
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (dto.fullName != null) user.fullName = dto.fullName;
    if (dto.mobileNumber != null) user.mobileNumber = dto.mobileNumber;
    if (dto.alternateNumber != null) user.alternateNumber = dto.alternateNumber;
    if (dto.flatPlotNo != null) user.flatPlotNo = dto.flatPlotNo;
    if (dto.addressLine1 != null) user.addressLine1 = dto.addressLine1;
    if (dto.addressLine2 != null) user.addressLine2 = dto.addressLine2;
    if (dto.landmark != null) user.landmark = dto.landmark;
    if (dto.country != null) user.country = dto.country;
    if (dto.state != null) user.state = dto.state;
    if (dto.city != null) user.city = dto.city;
    if (dto.pincode != null) user.pincode = dto.pincode;

    const saved = await this.repo.save(user);

    if (saved.role === Role.CLIENT_ADMIN && saved.client?.id) {
      const client = await this.clientRepo.findOne({
        where: { id: saved.client.id },
      });
      if (client) {
        if (dto.mobileNumber != null && saved.mobileNumber) {
          client.mobileNumber = saved.mobileNumber;
          client.phone = saved.mobileNumber;
        }
        if (
          dto.flatPlotNo != null ||
          dto.addressLine1 != null ||
          dto.addressLine2 != null ||
          dto.landmark != null
        ) {
          const addressParts = [
            saved.flatPlotNo,
            saved.addressLine1,
            saved.addressLine2,
            saved.landmark,
          ]
            .map((part) => (part ?? '').trim())
            .filter(Boolean);
          if (addressParts.length) {
            client.address = addressParts.join(', ');
          }
        }
        if (dto.pincode != null) client.pinCode = saved.pincode ?? client.pinCode;
        if (dto.state != null) client.state = saved.state ?? client.state;
        if (dto.city != null) client.city = saved.city ?? client.city;
        if (dto.country != null) client.country = saved.country ?? client.country;
        await this.clientRepo.save(client);
      }
    }

    const { password, resetToken, resetTokenExpiry, ...safe } = saved;
    return {
      code: HttpStatus.OK,
      message: 'Profile updated successfully',
      data: safe,
    };
  }

  async updateInternalUser(
    id: string,
    dto: UpdateInternalUserDto,
    reqUser: RequestUser,
  ): Promise<APIResponseInterface<Partial<User>>> {
    const user = await this.repo.findOne({
      where: { id },
      relations: ['client'],
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    if (this.isPlatformAdmin(reqUser.role)) {
      // Platform admins can update all users.
    } else if (this.isClientTenantMember(reqUser)) {
      const clientId = this.requireClientId(reqUser);
      if (!user.client || user.client.id !== clientId) {
        throw new ForbiddenException(
          'You can only update users of your client',
        );
      }
    } else {
      throw new ForbiddenException('Access denied');
    }

    const allowedRoles = this.isPlatformAdmin(reqUser.role)
      ? [
          Role.SUPER_ADMIN,
          Role.INTERNAL_USER,
          Role.CLIENT_ADMIN,
          Role.CLIENT_USER,
          Role.FIELD_AGENT,
        ]
      : [Role.CLIENT_USER];

    if (dto.role != null) {
      if (!allowedRoles.includes(dto.role)) {
        throw new ForbiddenException('You cannot assign this role');
      }
      user.role = dto.role;
    }

    if (dto.customRoleId != null) {
      if (this.isClientTenantMember(reqUser) && reqUser.clientId) {
        await this.validateClientCustomRole(dto.customRoleId, reqUser.clientId);
      } else if (this.isPlatformAdmin(reqUser.role)) {
        if (dto.customRoleId && user.client?.id) {
          await this.validateClientCustomRole(
            dto.customRoleId,
            user.client.id,
          );
        } else if (dto.customRoleId) {
          await this.validateInternalCustomRole(dto.customRoleId);
        }
      }
      const previousRoleId = user.customRoleId;
      const nextRoleId = dto.customRoleId || null;
      user.customRoleId = nextRoleId;
      // Role change → require re-acceptance of the new role's Offer Letter pack.
      if (
        user.role === Role.INTERNAL_USER &&
        previousRoleId !== nextRoleId
      ) {
        user.isAcceptOfferLetter = false;
        user.offerAcceptedAt = null;
        user.offerAcceptedPackId = null;
        user.offerAcceptedPackVersion = null;
      }
    }

    // Prefer PATCH /users/:id/status for activate/deactivate (sends email + requires reason).
    if (dto.isActive != null && dto.isActive !== user.isActive) {
      user.isActive = dto.isActive;
    }
    if (dto.fullName != null) user.fullName = dto.fullName;
    if (dto.employeeType != null) user.employeeType = dto.employeeType;
    if (dto.mobileNumber != null) user.mobileNumber = dto.mobileNumber;
    if (dto.alternateNumber != null) user.alternateNumber = dto.alternateNumber;
    if (dto.educationDetails != null)
      user.educationDetails = dto.educationDetails;
    if (dto.flatPlotNo != null) user.flatPlotNo = dto.flatPlotNo;
    if (dto.addressLine1 != null) user.addressLine1 = dto.addressLine1;
    if (dto.addressLine2 != null) user.addressLine2 = dto.addressLine2;
    if (dto.landmark != null) user.landmark = dto.landmark;
    if (dto.country != null) user.country = dto.country;
    if (dto.state != null) user.state = dto.state;
    if (dto.city != null) user.city = dto.city;
    if (dto.pincode != null) user.pincode = dto.pincode;
    if (dto.resumeUrl != null)
      user.resumeUrl = this.normalizeNullableString(dto.resumeUrl);
    if (dto.panUrl != null) user.panUrl = this.normalizeNullableString(dto.panUrl);
    if (dto.addressProofUrl != null)
      user.addressProofUrl = this.normalizeNullableString(dto.addressProofUrl);
    if (dto.cancelledChequeUrl != null)
      user.cancelledChequeUrl = this.normalizeNullableString(
        dto.cancelledChequeUrl,
      );
    if (dto.cancelledChequeUrl2 != null)
      user.cancelledChequeUrl2 = this.normalizeNullableString(
        dto.cancelledChequeUrl2,
      );
    if (dto.offerLetterUrl != null)
      user.offerLetterUrl = this.normalizeNullableString(dto.offerLetterUrl);
    if (dto.marksheet12Url != null)
      user.marksheet12Url = this.normalizeNullableString(dto.marksheet12Url);
    if (dto.graduationMarksheetUrl != null)
      user.graduationMarksheetUrl = this.normalizeNullableString(
        dto.graduationMarksheetUrl,
      );
    if (dto.postGraduateCertUrl != null)
      user.postGraduateCertUrl = this.normalizeNullableString(
        dto.postGraduateCertUrl,
      );
    if (dto.additionalCertUrl != null)
      user.additionalCertUrl = this.normalizeNullableString(
        dto.additionalCertUrl,
      );
    if (dto.salaryStructure !== undefined) {
      user.salaryStructure = dto.salaryStructure
        ? ({ ...dto.salaryStructure } as object)
        : null;
    }
    if (dto.joiningDate !== undefined) {
      user.joiningDate = dto.joiningDate
        ? String(dto.joiningDate).slice(0, 10)
        : null;
    }
    const saved = await this.repo.save(user);

    let reportingPersons: HierarchyUserSummary[] | undefined;
    if (dto.reportingPersonIds !== undefined) {
      reportingPersons = await this.hierarchy.setReportingPersons(
        saved.id,
        dto.reportingPersonIds,
      );
    } else {
      reportingPersons = await this.hierarchy.getReportingPersons(saved.id);
    }
    const assignedClients = await this.hierarchy.setAssignedClients(
      saved.id,
      dto.assignedClientIds,
    );

    const { password, resetToken, resetTokenExpiry, ...safe } = saved;
    return {
      code: HttpStatus.OK,
      message: 'User updated successfully',
      data: {
        ...safe,
        reportingPersons,
        reportingPersonIds: reportingPersons.map((p) => p.id),
        assignedClients,
        assignedClientIds: assignedClients.map((c) => c.id),
      } as any,
    };
  }

  /**
   * Activate / deactivate an internal (or platform-managed) user.
   * Deactivation requires a reason and sends a status email.
   */
  async updateUserStatus(
    id: string,
    dto: UpdateUserStatusDto,
    reqUser: RequestUser,
  ): Promise<APIResponseInterface<Partial<User>>> {
    if (!this.isPlatformAdmin(reqUser.role)) {
      throw new ForbiddenException('Only platform admins can change user status');
    }

    const user = await this.repo.findOne({
      where: { id },
      relations: ['client'],
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.role === Role.SUPER_ADMIN && dto.isActive === false) {
      throw new BadRequestException('Super admin accounts cannot be deactivated');
    }

    if (user.id === reqUser.sub && dto.isActive === false) {
      throw new BadRequestException('You cannot deactivate your own account');
    }

    const reason = dto.reason?.trim() || '';
    if (dto.isActive === false && reason.length < 3) {
      throw new BadRequestException(
        'Reason is required when deactivating an account',
      );
    }

    if (user.isActive === dto.isActive) {
      const { password, resetToken, resetTokenExpiry, ...safe } = user;
      return {
        code: HttpStatus.OK,
        message: 'Status unchanged',
        data: safe as any,
      };
    }

    user.isActive = dto.isActive;
    const saved = await this.repo.save(user);

    try {
      await this.mailService.sendAccountStatusChanged({
        email: saved.email,
        name: saved.fullName || saved.email,
        status: dto.isActive ? 'Active' : 'Inactive',
        accountType: 'internal_user',
        accountLabel: 'Email',
        accountValue: saved.email,
        reason: reason || null,
      });
    } catch (err) {
      this.logger.warn(
        `Failed to send status email for user ${saved.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    const { password, resetToken, resetTokenExpiry, ...safe } = saved;
    return {
      code: HttpStatus.OK,
      message: dto.isActive
        ? 'User activated successfully. Notification email has been sent.'
        : 'User deactivated successfully. Notification email has been sent.',
      data: safe as any,
    };
  }

  async getHierarchyTree(
    reqUser: RequestUser,
    filters?: { search?: string; role?: string; userType?: string },
  ) {
    const tree = await this.hierarchy.getHierarchyTree(reqUser, filters);
    return {
      code: HttpStatus.OK,
      message: 'Reporting hierarchy fetched successfully',
      data: { roots: tree },
    };
  }

  async listEligibleReportingPersons(
    reqUser: RequestUser,
    query: { excludeUserId?: string; forUserId?: string; search?: string; limit?: number },
  ) {
    if (
      !this.isPlatformAdmin(reqUser.role) &&
      !this.isClientTenantMember(reqUser)
    ) {
      throw new ForbiddenException('Access denied');
    }
    const data = await this.hierarchy.listEligibleReportingPersons(query);
    return {
      code: HttpStatus.OK,
      message: 'Eligible reporting persons fetched successfully',
      data,
    };
  }

  async setUserReportingPersons(
    id: string,
    reportingPersonIds: string[],
    reqUser: RequestUser,
  ) {
    const user = await this.repo.findOne({
      where: { id },
      relations: ['client'],
    });
    if (!user) throw new NotFoundException('User not found');

    if (this.isPlatformAdmin(reqUser.role)) {
      if (!this.hierarchy.isSuperAdmin(reqUser)) {
        const allowed = await this.hierarchy.canAccessUser(reqUser, id);
        if (!allowed) {
          throw new ForbiddenException(
            'You can only manage reporting for users in your hierarchy',
          );
        }
      }
    } else if (this.isClientTenantMember(reqUser)) {
      const clientId = this.requireClientId(reqUser);
      if (!user.client || user.client.id !== clientId) {
        throw new ForbiddenException(
          'You can only manage users of your organization',
        );
      }
    } else {
      throw new ForbiddenException('Access denied');
    }

    const reportingPersons = await this.hierarchy.setReportingPersons(
      id,
      reportingPersonIds ?? [],
    );
    return {
      code: HttpStatus.OK,
      message: 'Reporting persons updated successfully',
      data: {
        userId: id,
        reportingPersons,
        reportingPersonIds: reportingPersons.map((p) => p.id),
      },
    };
  }
}
