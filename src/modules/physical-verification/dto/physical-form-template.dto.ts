import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PHYSICAL_FORM_FIELD_TYPES } from '../interfaces/physical-form-template.interface';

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
  @IsOptional() @IsString() search?: string;
}

export class ResolvePhysicalFormTemplateQueryDto {
  @IsString()
  physicalVerificationType!: string;

  @IsString()
  verificationSubCategory!: string;
}

export class SubmitCustomFormAnswersDto {
  @IsOptional()
  answers?: Record<string, string | string[] | number | boolean | null>;
}
