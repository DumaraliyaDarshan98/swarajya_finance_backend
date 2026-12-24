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
  type PhysicalFormScope,
  type PhysicalFormSection,
} from '../interfaces/physical-form-template.interface';
import { sanitizeTemplateForAgent } from '../helpers/physical-form-score.helper';

export type DocumentFormOption = {
  documentType: string;
  physicalVerificationType: string;
  verificationSubCategory: string;
  name: string;
};

const normalizeDocType = (v?: string | null) => (v ?? '').trim().replace(/\s+/g, ' ');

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

  /** Scope + document type as stored: field-visit forms never carry a document type. */
  private scopeKey(dto: { formScope?: PhysicalFormScope; documentType?: string | null }): {
    formScope: PhysicalFormScope;
    documentType: string;
  } {
    const formScope: PhysicalFormScope = dto.formScope === 'DOCUMENT' ? 'DOCUMENT' : 'FIELD_VISIT';
    return {
      formScope,
      documentType: formScope === 'DOCUMENT' ? normalizeDocType(dto.documentType) : '',
    };
  }

  private duplicateMessage(formScope: PhysicalFormScope, documentType: string): string {
    if (formScope === 'FIELD_VISIT') {
      return 'A field visit form already exists for this verification type and sub category';
    }
    return documentType
      ? `A document form for "${documentType}" already exists for this verification type and sub category`
      : 'A document form for all document types already exists for this verification type and sub category';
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
    if (query.formScope) {
      qb.andWhere('t.form_scope = :scope', { scope: query.formScope });
    }
    if (query.search?.trim()) {
      qb.andWhere(
        '(t.name LIKE :q OR t.verification_sub_category LIKE :q OR t.document_type LIKE :q)',
        { q: `%${query.search.trim()}%` },
      );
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
    formScope: PhysicalFormScope = 'FIELD_VISIT',
    documentType?: string | null,
  ): Promise<APIResponseInterface<PhysicalFormTemplate | null>> {
    const type = physicalVerificationType?.trim();
    const sub = verificationSubCategory?.trim();
    if (!type || !sub) {
      throw new BadRequestException('Verification type and sub category are required');
    }
    const row =
      formScope === 'DOCUMENT'
        ? await this.findDocumentTemplate([{ type, sub }], documentType)
        : await this.findActiveForCase(type, sub);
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

  /** Active document forms, used by the request form to suggest document types. */
  async listDocumentForms(): Promise<APIResponseInterface<DocumentFormOption[]>> {
    const rows = await this.repo.find({
      where: { formScope: 'DOCUMENT', isActive: true },
      order: { documentType: 'ASC' },
    });
    return {
      code: HttpStatus.OK,
      message: 'Document forms fetched',
      data: rows.map((r) => ({
        documentType: r.documentType,
        physicalVerificationType: r.physicalVerificationType,
        verificationSubCategory: r.verificationSubCategory,
        name: r.name,
      })),
    };
  }

  async create(
    dto: UpsertPhysicalFormTemplateDto,
  ): Promise<APIResponseInterface<PhysicalFormTemplate>> {
    const type = dto.physicalVerificationType.trim();
    const sub = dto.verificationSubCategory.trim();
    const { formScope, documentType } = this.scopeKey(dto);
    const existing = await this.repo.findOne({
      where: { physicalVerificationType: type, verificationSubCategory: sub, formScope, documentType },
    });
    if (existing) {
      throw new ConflictException(this.duplicateMessage(formScope, documentType));
    }
    const entity = this.repo.create({
      name: dto.name.trim(),
      physicalVerificationType: type,
      verificationSubCategory: sub,
      formScope,
      documentType,
      statementTemplate: dto.statementTemplate?.trim() || null,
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
    const { formScope, documentType } = this.scopeKey({
      formScope: dto.formScope ?? row.formScope,
      documentType: dto.documentType ?? row.documentType,
    });
    const clash = await this.repo.findOne({
      where: { physicalVerificationType: type, verificationSubCategory: sub, formScope, documentType },
    });
    if (clash && clash.id !== id) {
      throw new ConflictException(this.duplicateMessage(formScope, documentType));
    }

    row.name = dto.name.trim();
    row.physicalVerificationType = type;
    row.verificationSubCategory = sub;
    row.formScope = formScope;
    row.documentType = documentType;
    if (dto.statementTemplate !== undefined) {
      row.statementTemplate = dto.statementTemplate?.trim() || null;
    }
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

  async findById(id?: string | null): Promise<PhysicalFormTemplate | null> {
    if (!id) return null;
    return this.repo.findOne({ where: { id } });
  }

  /** Field-visit form filled by the agent. */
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
        formScope: 'FIELD_VISIT',
        isActive: true,
      },
    });
  }

  /**
   * Document form for one document: the first type/sub pair with a form for exactly this
   * document type wins; otherwise the first "all document types" form.
   */
  async findDocumentTemplate(
    pairs: { type?: string | null; sub?: string | null }[],
    documentType?: string | null,
  ): Promise<PhysicalFormTemplate | null> {
    const clean = pairs
      .map((p) => ({ type: p.type?.trim() ?? '', sub: p.sub?.trim() ?? '' }))
      .filter((p) => p.type && p.sub);
    if (!clean.length) return null;
    const rows = await this.repo.find({
      where: clean.map((p) => ({
        physicalVerificationType: p.type,
        verificationSubCategory: p.sub,
        isActive: true,
      })),
    });
    if (!rows.length) return null;
    const wanted = normalizeDocType(documentType).toLowerCase();
    const pairIndex = (r: PhysicalFormTemplate) =>
      clean.findIndex((p) => p.type === r.physicalVerificationType && p.sub === r.verificationSubCategory);
    const byPair = rows.slice().sort((a, b) => pairIndex(a) - pairIndex(b));
    const docForms = byPair.filter((r) => r.formScope === 'DOCUMENT');
    return (
      (wanted && docForms.find((r) => normalizeDocType(r.documentType).toLowerCase() === wanted)) ||
      docForms.find((r) => !normalizeDocType(r.documentType)) ||
      // The verification type / sub category form built in the form builder.
      byPair.find((r) => r.formScope !== 'DOCUMENT') ||
      null
    );
  }
}
