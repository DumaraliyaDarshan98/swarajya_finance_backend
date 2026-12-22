import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MANUAL_CALL_TYPES, TELEPHONY_PROVIDERS } from '../interfaces/telephony.interface';
import { CALL_LANGUAGES } from '../calling/calling.types';

export class ManualCallDto {
  @IsIn(MANUAL_CALL_TYPES as unknown as string[])
  callType: string;

  @IsOptional()
  @IsUUID()
  questionnaireId?: string | null;

  @IsOptional()
  @IsIn(CALL_LANGUAGES as unknown as string[])
  language?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string | null;

  @IsOptional()
  @IsUUID()
  visitId?: string | null;
}

export class RecallDto {
  @IsOptional()
  @IsUUID()
  questionnaireId?: string | null;

  @IsOptional()
  @IsIn(CALL_LANGUAGES as unknown as string[])
  language?: string | null;

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  remarks: string;

  @IsOptional()
  @IsUUID()
  visitId?: string | null;
}

export class RetryCallDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}

export class LegalHoldDto {
  @IsBoolean()
  legalHold: boolean;
}

export class ProviderTestDto {
  @IsIn(TELEPHONY_PROVIDERS as unknown as string[])
  provider: string;
}

export class ConsentDto {
  @Matches(/^\+?[\d\s-]{10,16}$/, { message: 'mobile must be a valid phone number' })
  mobile: string;

  @IsIn(['OPTED_IN', 'OPTED_OUT', 'DNC'])
  status: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string | null;
}

export class SimulateCallDto {
  @IsIn(['completed', 'busy', 'no-answer', 'failed'])
  outcome: 'completed' | 'busy' | 'no-answer' | 'failed';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  digits?: string[];
}

export class CallHistoryQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional() @IsString() provider?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() callType?: string;
  @IsOptional() @IsString() triggerStatus?: string;
  @IsOptional() @IsString() verificationTypeId?: string;
  @IsOptional() @IsString() verificationSubtypeId?: string;
  @IsOptional() @IsString() language?: string;
  @IsOptional() @IsString() origin?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsUUID() physicalVerificationId?: string;
}

export class DashboardQueryDto {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}
