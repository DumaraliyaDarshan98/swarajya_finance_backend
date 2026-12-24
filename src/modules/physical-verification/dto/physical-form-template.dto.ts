import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  PHYSICAL_FORM_FIELD_TYPES,
  PHYSICAL_FORM_SCOPES,
  type PhysicalFormScope,
} from '../interfaces/physical-form-template.interface';

class FieldOptionDto {
  @IsString() label!: string;
  @IsString() value!: string;
  @IsOptional() @IsBoolean() isCorrect?: boolean;
}

class FormFieldDto {
  @IsString() id!: string;
  @IsString() label!: string;
  @IsIn(PHYSICAL_FORM_FIELD_TYPES) type!: string;
  @IsBoolean() required!: boolean;
  @IsOptional() @IsString() placeholder?: string;
  @IsNumber() order!: number;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FieldOptionDto)
  options?: FieldOptionDto[];
}

class FormSectionDto {
  @IsString() id!: string;
  @IsString() title!: string;
  @IsOptional() @IsString() description?: string;
  @IsNumber() order!: number;
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FormFieldDto)
  fields!: FormFieldDto[];
}

export class UpsertPhysicalFormTemplateDto {
  @IsString()
  name!: string;

  @IsString()
  physicalVerificationType!: string;

  @IsString()
  verificationSubCategory!: string;

  @IsOptional()
  @IsIn(PHYSICAL_FORM_SCOPES)
  formScope?: PhysicalFormScope;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  documentType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  statementTemplate?: string | null;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FormSectionDto)
  sections!: FormSectionDto[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  autoApproveThreshold?: number;
}

export class ListPhysicalFormTemplateQueryDto {
  @IsOptional() @IsString() physicalVerificationType?: string;
  @IsOptional() @IsString() verificationSubCategory?: string;
  @IsOptional() @IsIn(PHYSICAL_FORM_SCOPES) formScope?: PhysicalFormScope;
  @IsOptional() @IsString() search?: string;
}

export class ResolvePhysicalFormTemplateQueryDto {
  @IsString()
  physicalVerificationType!: string;

  @IsString()
  verificationSubCategory!: string;

  @IsOptional()
  @IsIn(PHYSICAL_FORM_SCOPES)
  formScope?: PhysicalFormScope;

  @IsOptional()
  @IsString()
  documentType?: string;
}

export class SubmitCustomFormAnswersDto {
  @IsOptional()
  answers?: Record<string, string | string[] | number | boolean | null>;
}

export class SaveDocumentFormDto {
  @IsObject()
  answers!: Record<string, string | string[] | number | boolean | null>;
}

export class GenerateStatementDto {
  /** Document forms: answers to save before generating; visits use the agent's saved answers. */
  @IsOptional()
  @IsObject()
  answers?: Record<string, string | string[] | number | boolean | null>;
}

export class SaveStatementDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(10000)
  text!: string;
}
