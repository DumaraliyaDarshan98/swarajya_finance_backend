import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class UpdatePayrollConfigDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([4, 5])
  workWeekDays?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(366)
  annualPaidLeaveDays?: number;
}

export class CreateCompanyHolidayDto {
  @IsDateString()
  holidayDate: string;

  @IsString()
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCompanyHolidayDto {
  @IsOptional()
  @IsDateString()
  holidayDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCompanyHolidayFlagsDto {
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class HolidayListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;

  @IsOptional()
  activeOnly?: string;
}

export class LeaveBalanceQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;

  @IsOptional()
  @IsUUID()
  userId?: string;
}

export class AdjustLeaveBalanceDto {
  @IsUUID()
  userId: string;

  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  leaveYear: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  days: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
