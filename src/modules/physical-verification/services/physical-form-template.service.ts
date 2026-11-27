import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PhysicalFormTemplate } from '../entities/physical-form-template.entity';
import {
  ListPhysicalFormTemplateQueryDto,
  UpsertPhysicalFormTemplateDto,
} from '../dto/physical-form-template.dto';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import {
  PHYSICAL_FORM_AUTO_APPROVE_THRESHOLD,
  type PhysicalFormSection,
} from '../interfaces/physical-form-template.interface';
import { sanitizeTemplateForAgent } from '../helpers/physical-form-score.helper';

@Injectable()
export class PhysicalFormTemplateService {
  constructor(
    @InjectRepository(PhysicalFormTemplate)
    private repo: Repository<PhysicalFormTemplate>,
  ) {}

  private normalizeSections(sections: PhysicalFormSection[]): PhysicalFormSection[] {
    return (sections ?? []).map((section, sIdx) => ({
      ...section,
      id: section.id?.trim() || `section-${sIdx + 1}`,
      title: section.title?.trim() || `Section ${sIdx + 1}`,
      order: section.order ?? sIdx + 1,
      fields: (section.fields ?? []).map((field, fIdx) => ({
        ...field,
        id: field.id?.trim() || `field-${sIdx + 1}-${fIdx + 1}`,
        label: field.label?.trim() || `Field ${fIdx + 1}`,
        order: field.order ?? fIdx + 1,
        required: !!field.required,
        options: (field.options ?? []).map((opt) => ({
          label: opt.label?.trim() || opt.value,
          value: opt.value?.trim() || opt.label?.trim() || '',
          isCorrect: !!opt.isCorrect,
        })),
      })),
    }));
  }

  async list(
    query: ListPhysicalFormTemplateQueryDto,
  ): Promise<APIResponseInterface<PhysicalFormTemplate[]>> {
    const qb = this.repo.createQueryBuilder('t').orderBy('t.updated_at', 'DESC');
    if (query.physicalVerificationType?.trim()) {
      qb.andWhere('t.physical_verification_type = :type', {
        type: query.physicalVerificationType.trim(),
      });
    }
    if (query.verificationSubCategory?.trim()) {
      qb.andWhere('t.verification_sub_category = :sub', {
        sub: query.verificationSubCategory.trim(),
      });
    }
    if (query.search?.trim()) {
      qb.andWhere('(t.name LIKE :q OR t.verification_sub_category LIKE :q)', {
        q: `%${query.search.trim()}%`,
      });
    }
    const data = await qb.getMany();
    return { code: HttpStatus.OK, message: 'Form templates fetched', data };
  }

  async getById(id: string): Promise<APIResponseInterface<PhysicalFormTemplate>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Form template not found');
    return { code: HttpStatus.OK, message: 'Form template fetched', data: row };
  }

  async resolve(
    physicalVerificationType: string,
    verificationSubCategory: string,
    forAgent = false,
  ): Promise<APIResponseInterface<PhysicalFormTemplate | null>> {
    const type = physicalVerificationType?.trim();
    const sub = verificationSubCategory?.trim();
    if (!type || !sub) {
      throw new BadRequestException('Verification type and sub category are required');
    }
    const row = await this.repo.findOne({
      where: {
        physicalVerificationType: type,
        verificationSubCategory: sub,
        isActive: true,
      },
    });
    if (!row) {
      return { code: HttpStatus.OK, message: 'No active form template', data: null };
    }
    if (forAgent) {
      return {
        code: HttpStatus.OK,
        message: 'Form template resolved',
        data: {
          ...row,
          sections: sanitizeTemplateForAgent(row.sections),
        },
      };
    }
    return { code: HttpStatus.OK, message: 'Form template resolved', data: row };
  }

  async create(
    dto: UpsertPhysicalFormTemplateDto,
  ): Promise<APIResponseInterface<PhysicalFormTemplate>> {
    const type = dto.physicalVerificationType.trim();
    const sub = dto.verificationSubCategory.trim();
    const existing = await this.repo.findOne({
      where: { physicalVerificationType: type, verificationSubCategory: sub },
    });
    if (existing) {
      throw new ConflictException(
        'A form template already exists for this verification type and sub category',
      );
    }
    const entity = this.repo.create({
      name: dto.name.trim(),
      physicalVerificationType: type,
      verificationSubCategory: sub,
      sections: this.normalizeSections(dto.sections as PhysicalFormSection[]),
      isActive: dto.isActive ?? true,
      autoApproveThreshold:
        dto.autoApproveThreshold ?? PHYSICAL_FORM_AUTO_APPROVE_THRESHOLD,
    });
    const saved = await this.repo.save(entity);
    return { code: HttpStatus.CREATED, message: 'Form template created', data: saved };
  }

  async update(
    id: string,
    dto: UpsertPhysicalFormTemplateDto,
  ): Promise<APIResponseInterface<PhysicalFormTemplate>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Form template not found');

    const type = dto.physicalVerificationType.trim();
    const sub = dto.verificationSubCategory.trim();
    const clash = await this.repo.findOne({
      where: { physicalVerificationType: type, verificationSubCategory: sub },
    });
    if (clash && clash.id !== id) {
      throw new ConflictException(
        'Another form template already uses this verification type and sub category',
      );
    }

    row.name = dto.name.trim();
    row.physicalVerificationType = type;
    row.verificationSubCategory = sub;
    row.sections = this.normalizeSections(dto.sections as PhysicalFormSection[]);
    row.isActive = dto.isActive ?? row.isActive;
    if (dto.autoApproveThreshold != null) {
      row.autoApproveThreshold = dto.autoApproveThreshold;
    }
    const saved = await this.repo.save(row);
    return { code: HttpStatus.OK, message: 'Form template updated', data: saved };
  }

  async remove(id: string): Promise<APIResponseInterface<null>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Form template not found');
    await this.repo.remove(row);
    return { code: HttpStatus.OK, message: 'Form template deleted', data: null };
  }

  async findActiveForCase(
    physicalVerificationType?: string | null,
    verificationSubCategory?: string | null,
  ): Promise<PhysicalFormTemplate | null> {
    const type = physicalVerificationType?.trim();
    const sub = verificationSubCategory?.trim();
    if (!type || !sub) return null;
    return this.repo.findOne({
      where: {
        physicalVerificationType: type,
        verificationSubCategory: sub,
        isActive: true,
      },
    });
  }
}
