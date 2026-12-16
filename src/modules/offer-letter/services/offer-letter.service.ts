import {
  BadRequestException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { OfferLetterPack } from '../entities/offer-letter-pack.entity';
import { OfferLetterStep } from '../entities/offer-letter-step.entity';
import { Role } from '../../role/entities/role.entity';
import { User } from '../../user/entities/user.entity';
import { Role as RoleEnum } from '../../../common/enums/role.enum';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { DEFAULT_OFFER_LETTER_STEPS } from '../defaults/default-steps';
import {
  UpdateOfferLetterPackDto,
  UpsertOfferLetterPackDto,
  UpsertOfferLetterStepDto,
} from '../dto/offer-letter.dto';

type SalaryStructure = {
  annualCtc?: number;
  monthlyCtc?: number;
  currency?: string;
  effectiveFrom?: string;
  earnings?: { name: string; amount: number }[];
  deductions?: { name: string; amount: number }[];
  grossSalary?: number;
  totalDeductions?: number;
  netSalary?: number;
  notes?: string;
};

@Injectable()
export class OfferLetterService {
  constructor(
    @InjectRepository(OfferLetterPack)
    private readonly packRepo: Repository<OfferLetterPack>,
    @InjectRepository(OfferLetterStep)
    private readonly stepRepo: Repository<OfferLetterStep>,
    @InjectRepository(Role)
    private readonly roleRepo: Repository<Role>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  private sortSteps(steps: OfferLetterStep[] | undefined): OfferLetterStep[] {
    return [...(steps ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  }

  private formatMoney(value: unknown, currency = 'INR'): string {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    try {
      return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: currency || 'INR',
        maximumFractionDigits: 2,
      }).format(n);
    } catch {
      return String(n);
    }
  }

  private formatLineList(
    items: { name: string; amount: number }[] | undefined,
    currency: string,
  ): string {
    if (!items?.length) return '—';
    return items
      .map((i) => `• ${i.name}: ${this.formatMoney(i.amount, currency)}`)
      .join('\n');
  }

  buildPlaceholderMap(user: User, pack?: OfferLetterPack | null): Record<string, string> {
    const salary = (user.salaryStructure ?? {}) as SalaryStructure;
    const currency = salary.currency || 'INR';
    const roleName = user.customRole?.name || 'Employee';
    const issueDate = new Date().toISOString().slice(0, 10);
    const referenceNo = `OL/${(user.id || '').slice(0, 8).toUpperCase()}`;

    return {
      fullName: user.fullName || '',
      email: user.email || '',
      mobileNumber: user.mobileNumber || '—',
      alternateNumber: user.alternateNumber || '—',
      employeeType: user.employeeType || '—',
      customRoleName: roleName,
      customRoleId: user.customRoleId || '',
      addressLine1: user.addressLine1 || '',
      addressLine2: user.addressLine2 || '',
      city: user.city || '',
      state: user.state || '',
      pincode: user.pincode || '',
      offerLetterUrl: user.offerLetterUrl || '',
      annualCtc: this.formatMoney(salary.annualCtc, currency),
      monthlyCtc: this.formatMoney(salary.monthlyCtc, currency),
      grossSalary: this.formatMoney(salary.grossSalary, currency),
      totalDeductions: this.formatMoney(salary.totalDeductions, currency),
      netSalary: this.formatMoney(salary.netSalary, currency),
      currency,
      effectiveFrom: salary.effectiveFrom || '—',
      salaryNotes: salary.notes || '',
      earningsList: this.formatLineList(salary.earnings, currency),
      deductionsList: this.formatLineList(salary.deductions, currency),
      referenceNo,
      issueDate,
      packVersion: pack?.version || '1.0',
      packName: pack?.name || 'Offer Letter',
    };
  }

  renderTemplate(template: string, map: Record<string, string>): string {
    return String(template || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => {
      return map[key] ?? '';
    });
  }

  private toAdminPackView(pack: OfferLetterPack) {
    return {
      id: pack.id,
      customRoleId: pack.customRoleId,
      customRoleName: pack.customRole?.name ?? null,
      name: pack.name,
      version: pack.version,
      isActive: pack.isActive,
      steps: this.sortSteps(pack.steps).map((s) => ({
        id: s.id,
        stepKey: s.stepKey,
        title: s.title,
        icon: s.icon,
        sortOrder: s.sortOrder,
        contentTemplate: s.contentTemplate,
        isRequired: s.isRequired,
        metaJson: s.metaJson,
      })),
      createdAt: pack.createdAt,
      updatedAt: pack.updatedAt,
    };
  }

  async listPacks(): Promise<APIResponseInterface<ReturnType<OfferLetterService['toAdminPackView']>[]>> {
    const packs = await this.packRepo.find({
      relations: ['customRole', 'steps'],
      order: { updatedAt: 'DESC' },
    });
    return {
      code: HttpStatus.OK,
      message: 'Offer letter packs fetched successfully',
      data: packs.map((p) => this.toAdminPackView(p)),
    };
  }

  async getPack(id: string): Promise<APIResponseInterface<ReturnType<OfferLetterService['toAdminPackView']>>> {
    const pack = await this.packRepo.findOne({
      where: { id },
      relations: ['customRole', 'steps'],
    });
    if (!pack) throw new NotFoundException('Offer letter pack not found');
    return {
      code: HttpStatus.OK,
      message: 'Offer letter pack fetched successfully',
      data: this.toAdminPackView(pack),
    };
  }

  async getPackByRole(
    customRoleId: string,
  ): Promise<APIResponseInterface<ReturnType<OfferLetterService['toAdminPackView']> | null>> {
    const pack = await this.packRepo.findOne({
      where: { customRoleId },
      relations: ['customRole', 'steps'],
    });
    return {
      code: HttpStatus.OK,
      message: pack ? 'Offer letter pack fetched successfully' : 'No pack configured for role',
      data: pack ? this.toAdminPackView(pack) : null,
    };
  }

  private async assertPlatformRole(customRoleId: string): Promise<Role> {
    const role = await this.roleRepo.findOne({
      where: { id: customRoleId },
      relations: ['client'],
    });
    if (!role) throw new NotFoundException('Role not found');
    if (role.client) {
      throw new BadRequestException(
        'Offer letter packs can only be configured for platform (internal) roles',
      );
    }
    return role;
  }

  private async replaceSteps(
    pack: OfferLetterPack,
    steps: UpsertOfferLetterStepDto[],
  ): Promise<void> {
    const existing = await this.stepRepo.find({ where: { packId: pack.id } });
    if (existing.length) {
      await this.stepRepo.remove(existing);
    }
    const keys = new Set<string>();
    for (const s of steps) {
      const key = String(s.stepKey || '').trim();
      if (!key) throw new BadRequestException('stepKey is required');
      if (keys.has(key)) {
        throw new BadRequestException(`Duplicate stepKey: ${key}`);
      }
      keys.add(key);
    }
    const entities = steps.map((s) =>
      this.stepRepo.create({
        packId: pack.id,
        stepKey: String(s.stepKey).trim(),
        title: String(s.title).trim(),
        icon: (s.icon || 'bi-file-earmark-text').trim(),
        sortOrder: Number(s.sortOrder) || 0,
        contentTemplate: String(s.contentTemplate ?? ''),
        isRequired: s.isRequired !== false,
        metaJson: s.metaJson ?? null,
      }),
    );
    await this.stepRepo.save(entities);
  }

  async createPack(
    dto: UpsertOfferLetterPackDto,
  ): Promise<APIResponseInterface<ReturnType<OfferLetterService['toAdminPackView']>>> {
    const role = await this.assertPlatformRole(dto.customRoleId);
    const existing = await this.packRepo.findOne({
      where: { customRoleId: dto.customRoleId },
    });
    if (existing) {
      throw new BadRequestException(
        'An offer letter pack already exists for this role. Update the existing pack instead.',
      );
    }

    const pack = this.packRepo.create({
      customRoleId: dto.customRoleId,
      name: (dto.name || `${role.name} Offer Letter`).trim(),
      version: (dto.version || '1.0').trim(),
      isActive: dto.isActive !== false,
    });
    const saved = await this.packRepo.save(pack);

    const steps =
      dto.steps?.length
        ? dto.steps
        : DEFAULT_OFFER_LETTER_STEPS.map((s) => ({
            stepKey: s.stepKey,
            title: s.title,
            icon: s.icon,
            sortOrder: s.sortOrder,
            contentTemplate: s.contentTemplate,
            isRequired: true,
            metaJson: s.metaJson ?? null,
          }));

    await this.replaceSteps(saved, steps);
    return this.getPack(saved.id);
  }

  async updatePack(
    id: string,
    dto: UpdateOfferLetterPackDto,
  ): Promise<APIResponseInterface<ReturnType<OfferLetterService['toAdminPackView']>>> {
    const pack = await this.packRepo.findOne({ where: { id } });
    if (!pack) throw new NotFoundException('Offer letter pack not found');

    if (dto.name !== undefined) pack.name = dto.name.trim();
    if (dto.version !== undefined) pack.version = dto.version.trim();
    if (dto.isActive !== undefined) pack.isActive = dto.isActive;
    await this.packRepo.save(pack);

    if (dto.steps) {
      await this.replaceSteps(pack, dto.steps);
    }
    return this.getPack(id);
  }

  async deletePack(id: string): Promise<APIResponseInterface<{ id: string }>> {
    const pack = await this.packRepo.findOne({ where: { id } });
    if (!pack) throw new NotFoundException('Offer letter pack not found');
    await this.packRepo.remove(pack);
    return {
      code: HttpStatus.OK,
      message: 'Offer letter pack deleted successfully',
      data: { id },
    };
  }

  async seedDefaultsForRole(
    customRoleId: string,
  ): Promise<APIResponseInterface<ReturnType<OfferLetterService['toAdminPackView']>>> {
    return this.createPack({ customRoleId });
  }

  async listPlatformRolesWithPackStatus(): Promise<
    APIResponseInterface<
      {
        id: string;
        name: string;
        description: string | null;
        isActive: boolean;
        packId: string | null;
        packVersion: string | null;
        packActive: boolean | null;
        stepCount: number;
      }[]
    >
  > {
    const roles = await this.roleRepo
      .createQueryBuilder('r')
      .where('r.client_id IS NULL')
      .orderBy('r.name', 'ASC')
      .getMany();

    const roleIds = roles.map((r) => r.id);
    const packs =
      roleIds.length === 0
        ? []
        : await this.packRepo.find({
            relations: ['steps'],
            where: { customRoleId: In(roleIds) },
          });
    const byRole = new Map(packs.map((p) => [p.customRoleId, p]));

    return {
      code: HttpStatus.OK,
      message: 'Platform roles with offer letter status',
      data: roles.map((r) => {
        const p = byRole.get(r.id);
        return {
          id: r.id,
          name: r.name,
          description: r.description,
          isActive: r.isActive,
          packId: p?.id ?? null,
          packVersion: p?.version ?? null,
          packActive: p ? p.isActive : null,
          stepCount: p ? this.sortSteps(p.steps).length : 0,
        };
      }),
    };
  }

  private async loadActivePackForUser(user: User): Promise<OfferLetterPack | null> {
    if (!user.customRoleId) return null;
    const pack = await this.packRepo.findOne({
      where: { customRoleId: user.customRoleId, isActive: true },
      relations: ['customRole', 'steps'],
    });
    if (!pack || !this.sortSteps(pack.steps).length) return null;
    return pack;
  }

  private async loadUserWithRole(userId: string): Promise<User> {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: ['customRole'],
    });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  buildRenderedOnboarding(user: User, pack: OfferLetterPack) {
    const map = this.buildPlaceholderMap(user, pack);
    const salary = (user.salaryStructure ?? {}) as SalaryStructure;
    const steps = this.sortSteps(pack.steps).map((s) => ({
      id: s.id,
      stepKey: s.stepKey,
      title: s.title,
      icon: s.icon,
      sortOrder: s.sortOrder,
      content: this.renderTemplate(s.contentTemplate, map),
      isRequired: s.isRequired,
      metaJson: s.metaJson,
    }));

    return {
      needsAcceptance: !user.isAcceptOfferLetter,
      isAcceptOfferLetter: !!user.isAcceptOfferLetter,
      offerAcceptedAt: user.offerAcceptedAt
        ? user.offerAcceptedAt.toISOString()
        : null,
      pack: {
        id: pack.id,
        name: pack.name,
        version: pack.version,
        customRoleId: pack.customRoleId,
        customRoleName: pack.customRole?.name ?? user.customRole?.name ?? null,
      },
      profile: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        mobileNumber: user.mobileNumber,
        employeeType: user.employeeType,
        customRoleName: user.customRole?.name ?? null,
        offerLetterUrl: user.offerLetterUrl,
      },
      salaryStructure: salary,
      placeholders: map,
      steps,
    };
  }

  async getMyOnboarding(
    userId: string,
  ): Promise<APIResponseInterface<Record<string, unknown>>> {
    const user = await this.loadUserWithRole(userId);
    if (user.role !== RoleEnum.INTERNAL_USER) {
      return {
        code: HttpStatus.OK,
        message: 'Offer letter onboarding not applicable for this role',
        data: {
          needsAcceptance: false,
          isAcceptOfferLetter: true,
          applicable: false,
          steps: [],
        },
      };
    }

    const pack = await this.loadActivePackForUser(user);
    if (!pack) {
      return {
        code: HttpStatus.OK,
        message: 'No active offer letter configured for this role',
        data: {
          needsAcceptance: false,
          isAcceptOfferLetter: !!user.isAcceptOfferLetter,
          applicable: false,
          steps: [],
          profile: {
            id: user.id,
            fullName: user.fullName,
            customRoleName: user.customRole?.name ?? null,
          },
        },
      };
    }

    return {
      code: HttpStatus.OK,
      message: 'Offer letter onboarding fetched successfully',
      data: {
        applicable: true,
        ...this.buildRenderedOnboarding(user, pack),
      },
    };
  }

  async acceptMyOffer(
    userId: string,
  ): Promise<
    APIResponseInterface<{
      isAcceptOfferLetter: boolean;
      offerAcceptedAt: string;
      packId: string;
      packVersion: string;
    }>
  > {
    const user = await this.loadUserWithRole(userId);
    if (user.role !== RoleEnum.INTERNAL_USER) {
      throw new BadRequestException('Only internal users can accept an offer letter');
    }
    const pack = await this.loadActivePackForUser(user);
    if (!pack) {
      throw new BadRequestException(
        'No active offer letter is configured for your role. Contact Super Admin.',
      );
    }

    user.isAcceptOfferLetter = true;
    user.offerAcceptedAt = new Date();
    user.offerAcceptedPackId = pack.id;
    user.offerAcceptedPackVersion = pack.version;
    await this.userRepo.save(user);

    return {
      code: HttpStatus.OK,
      message: 'Offer letter accepted successfully',
      data: {
        isAcceptOfferLetter: true,
        offerAcceptedAt: user.offerAcceptedAt.toISOString(),
        packId: pack.id,
        packVersion: pack.version,
      },
    };
  }

  /** Full rendered letter for profile page (works even after acceptance). */
  async getMyOfferLetter(
    userId: string,
  ): Promise<APIResponseInterface<Record<string, unknown>>> {
    const user = await this.loadUserWithRole(userId);
    if (user.role !== RoleEnum.INTERNAL_USER) {
      throw new BadRequestException('Offer letter is only available for internal users');
    }

    let pack: OfferLetterPack | null = null;
    if (user.offerAcceptedPackId) {
      pack = await this.packRepo.findOne({
        where: { id: user.offerAcceptedPackId },
        relations: ['customRole', 'steps'],
      });
    }
    if (!pack) {
      pack = await this.loadActivePackForUser(user);
    }
    if (!pack) {
      throw new NotFoundException(
        'No offer letter configuration found for your role. Contact Super Admin.',
      );
    }

    return {
      code: HttpStatus.OK,
      message: 'Offer letter fetched successfully',
      data: {
        applicable: true,
        ...this.buildRenderedOnboarding(user, pack),
      },
    };
  }
}
