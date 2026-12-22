import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { TELEPHONY_CALL_TYPES } from '../interfaces/telephony.interface';
import { CALL_LANGUAGES } from '../calling/calling.types';

const AUDIO_FILE = /^prompt-[a-f0-9-]{36}\.(mp3|wav)$/;

export class QuestionTranslationDto {
  @IsIn(CALL_LANGUAGES as unknown as string[])
  languageCode: string;

  @IsString()
  @MaxLength(1500)
  spokenText: string;

  @IsOptional()
  @Matches(AUDIO_FILE, { message: 'audioFilePath must be an uploaded prompt file name' })
  audioFilePath?: string | null;
}

export class QuestionOptionDto {
  @Matches(/^[0-9]{1,10}$/, { message: 'Option digit must be 0-9 (multi-digit allowed for multi-digit questions)' })
  digit: string;

  @IsString()
  @MinLength(1)
  @MaxLength(150)
  label: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  value: string;

  @IsOptional()
  @Matches(/^[A-Za-z0-9_]{1,50}$/)
  nextQuestionKey?: string | null;

  @IsOptional()
  @IsBoolean()
  isTerminal?: boolean;

  @IsOptional()
  @IsBoolean()
  marksOptOut?: boolean;
}

export class QuestionDto {
  @Matches(/^[A-Za-z0-9_]{1,50}$/, { message: 'Question key may contain letters, digits and _ (max 50)' })
  key: string;

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  order?: number;

  @IsIn(['DTMF_SINGLE', 'DTMF_MULTI'])
  inputType: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  numDigits: number;

  @IsBoolean()
  isRequired: boolean;

  @Type(() => Number)
  @IsInt()
  @Min(3)
  @Max(30)
  timeoutSeconds: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  maxAttempts: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => QuestionTranslationDto)
  translations: QuestionTranslationDto[];

  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => QuestionOptionDto)
  options: QuestionOptionDto[];
}

export class UpsertQuestionnaireDto {
  @IsString()
  @MinLength(3)
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsUUID()
  verificationTypeId?: string | null;

  @IsOptional()
  @IsUUID()
  verificationSubtypeId?: string | null;

  @IsIn(TELEPHONY_CALL_TYPES as unknown as string[])
  callType: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @IsIn(CALL_LANGUAGES as unknown as string[])
  defaultLanguage: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(CALL_LANGUAGES as unknown as string[], { each: true })
  languages: string[];

  /** { disclosure: { en, hi, gu }, intro, closing, invalidInput, noInput, incomplete, audio: { key: { lang: file } } } */
  @IsOptional()
  @IsObject()
  messages?: Record<string, unknown> | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => QuestionDto)
  questions: QuestionDto[];
}

export class PreviewQuestionnaireDto {
  @IsIn(CALL_LANGUAGES as unknown as string[])
  language: string;

  /** Simulated key presses, in order, e.g. ["1", "", "2"] ("" = no input). */
  @IsArray()
  @ArrayMaxSize(60)
  @IsString({ each: true })
  inputs: string[];
}

export class ListQuestionnairesQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED'])
  status?: string;

  @IsOptional()
  @IsString()
  callType?: string;
}
