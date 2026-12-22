import { Type } from 'class-transformer';
import {
  ArrayUnique,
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
  ValidateIf,
} from 'class-validator';
import { PHYSICAL_VERIFICATION_MODES } from '../../physical-verification/entities/physical-verification.entity';
import { TELEPHONY_CALL_TYPES, TELEPHONY_PROVIDERS } from '../interfaces/telephony.interface';
import { CALL_LANGUAGES, CALL_TRIGGER_STATUSES } from '../calling/calling.types';

const PV_STATUSES = [
  'DRAFT',
  'IN_PROGRESS',
  'PARTIAL_ASSIGNED',
  'ASSIGNED',
  'AGENT_ASSIGNED',
  'AGENT_DRAFT',
  'AGENT_SUBMITTED',
  'APPROVED',
  'REJECTED',
  'REPORT_GENERATED',
  'FAILED',
  'ON_HOLD',
  'CANCEL',
] as const;

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class UpsertCallingConfigurationDto {
  @IsString()
  @MinLength(3)
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsBoolean()
  isGlobalFallback?: boolean;

  @ValidateIf((o: UpsertCallingConfigurationDto) => !o.isGlobalFallback)
  @IsUUID()
  verificationTypeId?: string | null;

  @IsOptional()
  @IsUUID()
  verificationSubtypeId?: string | null;

  @IsIn(CALL_TRIGGER_STATUSES as unknown as string[], {
    message: `triggerStatus must be one of ${CALL_TRIGGER_STATUSES.join(', ')} (DRAFT, CANCEL and FAILED never trigger calls)`,
  })
  triggerStatus: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(PV_STATUSES as unknown as string[], { each: true })
  fromStatuses?: string[] | null;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(PHYSICAL_VERIFICATION_MODES as unknown as string[], { each: true })
  verificationModes?: string[] | null;

  @IsIn(TELEPHONY_CALL_TYPES as unknown as string[])
  callType: string;

  @IsOptional()
  @IsUUID()
  questionnaireId?: string | null;

  @IsIn(CALL_LANGUAGES as unknown as string[])
  defaultLanguage: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(CALL_LANGUAGES as unknown as string[], { each: true })
  allowedLanguages?: string[] | null;

  @IsOptional()
  @IsIn([...TELEPHONY_PROVIDERS, null])
  provider?: string | null;

  @IsOptional()
  @ValidateIf((_o, v) => v != null && v !== '')
  @Matches(/^\+?\d{8,15}$/, { message: 'callerId must be a phone number (8-15 digits)' })
  callerId?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10000)
  priority?: number;

  @IsOptional()
  @IsIn(['ONCE_PER_CASE', 'EVERY_TRANSITION'])
  repeatPolicy?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  maxAttempts: number;

  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(1440)
  retryIntervalMinutes: number;

  @IsOptional()
  @ValidateIf((_o, v) => v != null && v !== '')
  @Matches(HH_MM, { message: 'callingHoursStart must be HH:mm' })
  callingHoursStart?: string | null;

  @IsOptional()
  @ValidateIf((_o, v) => v != null && v !== '')
  @Matches(HH_MM, { message: 'callingHoursEnd must be HH:mm' })
  callingHoursEnd?: string | null;

  @IsOptional()
  @ValidateIf((_o, v) => v != null && v !== '')
  @IsDateString()
  effectiveFrom?: string | null;

  @IsOptional()
  @ValidateIf((_o, v) => v != null && v !== '')
  @IsDateString()
  effectiveTo?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class SetActiveDto {
  @IsBoolean()
  isActive: boolean;
}

export class ListCallingConfigurationsQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  triggerStatus?: string;

  @IsOptional()
  @IsString()
  verificationTypeId?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  isActive?: string;
}
