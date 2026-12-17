import {
  Injectable,
  HttpStatus,
  ConflictException,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { Client } from '../entities/client.entity';
import { User } from '../../user/entities/user.entity';
import { Role } from '../../../common/enums/role.enum';
import { CreateClientDto } from '../dto/create-client.dto';
import { UpdateClientDto } from '../dto/update-client.dto';
import { RegisterClientDto } from '../dto/register-client.dto';
import { ListClientsQueryDto } from '../dto/list-clients-query.dto';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { MailService } from '../../mail/services/mail.service';
import { ClientSettings } from '../interfaces/client-settings.interface';
import { ReportingHierarchyService } from '../../../common/services/reporting-hierarchy.service';

const DEFAULT_CLIENT_SETTINGS: ClientSettings = {
  digitalFlow: false,
  physical: false,
  ocr: false,
  triangulation: false,
  maxUsers: null,
  maxRoles: null,
};

@Injectable()
export class ClientsService {
  constructor(
    @InjectRepository(Client) private clientRepo: Repository<Client>,
    @InjectRepository(User) private userRepo: Repository<User>,
    private mailService: MailService,
    private readonly hierarchy: ReportingHierarchyService,
  ) {}

  private normalizeOptionalString(value?: string | null): string | undefined {
    if (value == null) return undefined;
    const normalized = value.trim();
    return normalized.length ? normalized : undefined;
  }

  private normalizeNullableForUpdate(value?: string | null): string | null {
    if (value == null) return null;
    const normalized = value.trim();
    return normalized.length ? normalized : null;
  }

  async createClient(dto: CreateClientDto): Promise<APIResponseInterface<any>> {
    const existing = await this.clientRepo.findOne({
      where: { email: dto.email },
    });
    if (existing) {
      throw new ConflictException('A client with this email already exists');
    }

    const setting = dto.setting ?? { ...DEFAULT_CLIENT_SETTINGS };

    const clientEntity = this.clientRepo.create({
      companyName: dto.bankVendorName,
      email: dto.email,
      contactPerson: dto.bankVendorName,
      phone: dto.mobileNumber,
      bankVendorType: dto.bankVendorType,
      bankVendorName: dto.bankVendorName,
      mobileNumber: dto.mobileNumber,
      natureOfServices: dto.natureOfServices,
      address: dto.address,
      pinCode: dto.pinCode,
      country: dto.country ?? 'India',
      state: dto.state,
      city: dto.city,
      bankName: dto.bankName,
      accountHolderName: dto.accountHolderName,
      accountNumber: dto.accountNumber,
      ifscCode: dto.ifscCode,
      branchName: dto.branchName,
      panNumber: dto.panNumber,
      panDocumentUrl: this.normalizeOptionalString(dto.panDocumentUrl),
      gstNumber: dto.gstNumber,
      gstDocumentUrl: this.normalizeOptionalString(dto.gstDocumentUrl),
      addressProofUrl: this.normalizeOptionalString(dto.addressProofUrl),
      cancelledChequeUrl: this.normalizeOptionalString(dto.cancelledChequeUrl),
      taxApprovalUrl: this.normalizeOptionalString(dto.taxApprovalUrl),
      agreementDocumentUrl: this.normalizeOptionalString(dto.agreementDocumentUrl),
      attachment1Url: this.normalizeOptionalString(dto.attachment1Url),
      attachment2Url: this.normalizeOptionalString(dto.attachment2Url),
      dsaTrainingAcknowledgeUrl: this.normalizeOptionalString(
        dto.dsaTrainingAcknowledgeUrl,
      ),
      approvedAttachmentUrl: this.normalizeOptionalString(
        dto.approvedAttachmentUrl,
      ),
      dueDiligenceDocumentUrl: this.normalizeOptionalString(
        dto.dueDiligenceDocumentUrl,
      ),
      setting,
    });
    const client = await this.clientRepo.save(clientEntity);

    const password = Math.random().toString(36).slice(-8);
    const hashed = await bcrypt.hash(password, 10);

    const userEntity = this.userRepo.create({
      fullName: dto.bankVendorName,
      email: dto.email,
      password: hashed,
      role: Role.CLIENT_ADMIN,
      client,
    });
    await this.userRepo.save(userEntity);

    await this.mailService.sendClientCredentials(
      dto.email,
      dto.bankVendorName,
      password,
    );

    return {
      code: HttpStatus.CREATED,
      message: 'Client created successfully',
      data: client,
    };
  }

  async findAll(
    query: ListClientsQueryDto,
    user: { role: string; clientId?: string; sub?: string },
  ): Promise<APIResponseInterface<Client[]>> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));
    const skip = (page - 1) * limit;

    const qb = this.clientRepo
      .createQueryBuilder('client')
      .where('client.deleted_at IS NULL')
      .orderBy('client.createdAt', 'DESC');

    if (query.search?.trim()) {
      const term = `%${query.search.trim()}%`;
      qb.andWhere(
        '(client.company_name LIKE :term OR client.bank_vendor_name LIKE :term OR client.email LIKE :term OR client.mobile_number LIKE :term)',
        { term },
      );
    }

    // Hierarchy scope for platform managers (non–Super Admin).
    if (
      (user.role === Role.INTERNAL_USER || user.role === Role.SUPER_ADMIN) &&
      !this.hierarchy.isSuperAdmin(user)
    ) {
      const accessibleClientIds =
        await this.hierarchy.getAccessibleClientIds(user);
      if (!accessibleClientIds?.length) {
        return {
          code: HttpStatus.OK,
          message: 'Clients fetched successfully',
          data: [],
          pagination: { total: 0, page, pagePerRecord: limit },
        };
      }
      qb.andWhere('client.id IN (:...accessibleClientIds)', {
        accessibleClientIds,
      });
    }

    const [list, total] = await qb.skip(skip).take(limit).getManyAndCount();

    return {
      code: HttpStatus.OK,
      message: 'Clients fetched successfully',
      data: list,
      pagination: {
        total,
        page,
        pagePerRecord: limit,
      },
    };
  }

  async findMyClient(user: {
    role: string;
    clientId?: string;
  }): Promise<APIResponseInterface<Client>> {
    if (!user.clientId) {
      throw new ForbiddenException('No client organization linked to this user');
    }
    return this.findOne(user.clientId, user);
  }

  async findOne(
    id: string,
    user: { role: string; clientId?: string; sub?: string },
  ): Promise<APIResponseInterface<Client>> {
    const client = await this.clientRepo.findOne({
      where: { id },
    });
    if (!client || client.deletedAt) {
      throw new NotFoundException('Client not found');
    }

    if (
      (user.role === Role.CLIENT_ADMIN || user.role === Role.CLIENT_USER) &&
      user.clientId !== id
    ) {
      throw new ForbiddenException('You can only view your own client details');
    }

    if (
      user.role === Role.INTERNAL_USER &&
      !this.hierarchy.isSuperAdmin(user)
    ) {
      const accessible = await this.hierarchy.getAccessibleClientIds(user);
      if (accessible && !accessible.includes(id)) {
        throw new ForbiddenException(
          'You can only view clients within your reporting hierarchy',
        );
      }
    }

    return {
      code: HttpStatus.OK,
      message: 'Client details fetched successfully',
      data: client,
    };
  }

  async update(
    id: string,
    dto: UpdateClientDto,
    user: { role: string; clientId?: string },
  ): Promise<APIResponseInterface<Client>> {
    const client = await this.clientRepo.findOne({ where: { id } });
    if (!client || client.deletedAt) {
      throw new NotFoundException('Client not found');
    }

    if (user.role === Role.CLIENT_ADMIN && user.clientId !== id) {
      throw new ForbiddenException(
        'You can only update your own client details',
      );
    }

    if (dto.email && dto.email !== client.email) {
      const existing = await this.clientRepo.findOne({
        where: { email: dto.email },
      });
      if (existing) {
        throw new ConflictException('A client with this email already exists');
      }
    }

    const updatePayload: Record<string, any> = { ...dto };
    if (dto.bankVendorName != null) {
      updatePayload.companyName = dto.bankVendorName;
      updatePayload.contactPerson = dto.bankVendorName;
    }
    if (dto.mobileNumber != null) {
      updatePayload.phone = dto.mobileNumber;
    }
    if (dto.panDocumentUrl !== undefined) {
      updatePayload.panDocumentUrl = this.normalizeNullableForUpdate(
        dto.panDocumentUrl,
      );
    }
    if (dto.gstDocumentUrl !== undefined) {
      updatePayload.gstDocumentUrl = this.normalizeNullableForUpdate(
        dto.gstDocumentUrl,
      );
    }
    if (dto.addressProofUrl !== undefined) {
      updatePayload.addressProofUrl = this.normalizeNullableForUpdate(
        dto.addressProofUrl,
      );
    }
    if (dto.cancelledChequeUrl !== undefined) {
      updatePayload.cancelledChequeUrl = this.normalizeNullableForUpdate(
        dto.cancelledChequeUrl,
      );
    }
    if (dto.taxApprovalUrl !== undefined) {
      updatePayload.taxApprovalUrl = this.normalizeNullableForUpdate(
        dto.taxApprovalUrl,
      );
    }
    if (dto.agreementDocumentUrl !== undefined) {
      updatePayload.agreementDocumentUrl = this.normalizeNullableForUpdate(
        dto.agreementDocumentUrl,
      );
    }
    if (dto.attachment1Url !== undefined) {
      updatePayload.attachment1Url = this.normalizeNullableForUpdate(
        dto.attachment1Url,
      );
    }
    if (dto.attachment2Url !== undefined) {
      updatePayload.attachment2Url = this.normalizeNullableForUpdate(
        dto.attachment2Url,
      );
    }
    if (dto.dsaTrainingAcknowledgeUrl !== undefined) {
      updatePayload.dsaTrainingAcknowledgeUrl = this.normalizeNullableForUpdate(
        dto.dsaTrainingAcknowledgeUrl,
      );
    }
    if (dto.approvedAttachmentUrl !== undefined) {
      updatePayload.approvedAttachmentUrl = this.normalizeNullableForUpdate(
        dto.approvedAttachmentUrl,
      );
    }
    if (dto.dueDiligenceDocumentUrl !== undefined) {
      updatePayload.dueDiligenceDocumentUrl = this.normalizeNullableForUpdate(
        dto.dueDiligenceDocumentUrl,
      );
    }

    const filtered = Object.fromEntries(
      Object.entries(updatePayload).filter(([, v]) => v !== undefined),
    );

    await this.clientRepo.update(id, filtered);
    const updated = await this.clientRepo.findOne({
      where: { id },
    });

    return {
      code: HttpStatus.OK,
      message: 'Client updated successfully',
      data: updated!,
    };
  }

  async softDelete(
    id: string,
    user: { role: string },
  ): Promise<APIResponseInterface<null>> {
    if (user.role !== Role.SUPER_ADMIN && user.role !== Role.INTERNAL_USER) {
      throw new ForbiddenException('Only platform admins can delete clients');
    }
    const client = await this.clientRepo.findOne({ where: { id } });
    if (!client || client.deletedAt) {
      throw new NotFoundException('Client not found');
    }

    client.deletedAt = new Date();
    try {
      await this.clientRepo.save(client);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/deleted_at|Unknown column/i.test(msg)) {
        throw new BadRequestException(
          'Client delete is not available: run DB patch for clients.deleted_at',
        );
      }
      throw err;
    }

    await this.userRepo
      .createQueryBuilder()
      .update(User)
      .set({ isActive: false })
      .where('client_id = :clientId', { clientId: id })
      .execute();

    return {
      code: HttpStatus.OK,
      message: 'Client deleted successfully',
      data: null,
    };
  }

  async registerClient(
    dto: RegisterClientDto,
  ): Promise<APIResponseInterface<any>> {
    if (dto.password !== dto.confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }

    const normalizedEmail = dto.email.trim().toLowerCase();
    const mobile = dto.mobileNumber.trim();

    const existingByMobile = await this.clientRepo
      .createQueryBuilder('client')
      .where('client.phone = :mobile OR client.mobile_number = :mobile', { mobile })
      .getOne();
    if (existingByMobile) {
      throw new ConflictException('Mobile number already registered');
    }

    const existingUser = await this.userRepo.findOne({
      where: { email: normalizedEmail },
    });
    if (existingUser) {
      throw new ConflictException('Email already registered');
    }

    const existingClient = await this.clientRepo.findOne({
      where: { email: normalizedEmail },
    });
    if (existingClient) {
      throw new ConflictException('Email already registered');
    }

    const fullName = `${dto.firstName} ${dto.lastName}`;
    const client = await this.clientRepo.save({
      companyName: `${dto.firstName} ${dto.lastName}'s Company`,
      email: normalizedEmail,
      contactPerson: fullName,
      phone: mobile,
      mobileNumber: mobile,
    });

    const hashedPassword = await bcrypt.hash(dto.password, 10);

    const user = await this.userRepo.save({
      fullName: fullName,
      email: normalizedEmail,
      password: hashedPassword,
      role: Role.CLIENT_ADMIN,
      client: client,
    });

    const { password, ...userWithoutPassword } = user;

    return {
      code: HttpStatus.CREATED,
      message: 'Client registered successfully',
      data: {
        user: userWithoutPassword,
        client: client,
      },
    };
  }
}