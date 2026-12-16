import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class UpsertOfferLetterStepDto {
  @IsOptional()
  @IsUUID()
  id?: string;

  @IsString()
  @MaxLength(64)
  stepKey: string;

  @IsString()
  @MaxLength(200)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  icon?: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  sortOrder: number;

  @IsString()
  contentTemplate: string;

  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @IsOptional()
  @IsObject()
  metaJson?: Record<string, unknown> | null;
}

export class UpsertOfferLetterPackDto {
  @IsUUID()
  customRoleId: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  version?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => UpsertOfferLetterStepDto)
  steps?: UpsertOfferLetterStepDto[];
}

export class UpdateOfferLetterPackDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  version?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => UpsertOfferLetterStepDto)
  steps?: UpsertOfferLetterStepDto[];
}
