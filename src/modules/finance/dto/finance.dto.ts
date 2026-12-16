import { Type } from 'class-transformer';
import {
  IsArray,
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

export class GenerateInvoiceDto {
  @IsUUID()
  clientId: string;

  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  dueInDays?: number;
}

export class RecordInvoicePaymentDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @IsDateString()
  paymentDate: string;

  @IsIn(['CHEQUE', 'RTGS', 'NEFT', 'UPI', 'BANK_TRANSFER', 'OTHER'])
  paymentMethod: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  transactionReference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  chequeNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  chequeBank?: string;

  @IsOptional()
  @IsDateString()
  chequeDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

export class GenerateSalaryPayablesDto {
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month: number;

  @IsOptional()
  @IsIn(['INTERNAL_USER', 'FIELD_AGENT'])
  payeeType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  /** When true, auto LOP salary cuts are not applied (admin override). */
  @IsOptional()
  @IsBoolean()
  waiveLeaveDeductions?: boolean;

  /** Selective waive for specific internal user IDs. */
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  waiveLeaveDeductionUserIds?: string[];
}

export class RecordSalaryPaymentDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @IsDateString()
  paymentDate: string;

  @IsIn(['CASH', 'CHEQUE', 'RTGS', 'NEFT', 'UPI', 'BANK_TRANSFER'])
  paymentMethod: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  transactionReference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  chequeNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  chequeBank?: string;

  @IsOptional()
  @IsDateString()
  chequeDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

export class UpdateSalaryPayableStatusDto {
  @IsIn(['ON_HOLD', 'PENDING'])
  status: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class SalaryPayableQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  year?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;

  @IsOptional()
  @IsIn(['INTERNAL_USER', 'FIELD_AGENT'])
  payeeType?: string;

  @IsOptional()
  @IsIn(['PENDING', 'PARTIALLY_PAID', 'PAID', 'ON_HOLD'])
  status?: string;

  @IsOptional()
  @IsUUID()
  payeeUserId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

export class CreateExpenseDto {
  @IsIn([
    'INTERNAL_SALARY',
    'FIELD_AGENT_SALARY',
    'FIELD_AGENT_WALLET',
    'FIELD_AGENT_WITHDRAWAL',
    'OPS',
    'MANUAL',
    'OTHER',
  ])
  category: string;

  @IsString()
  @MaxLength(255)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount: number;

  @IsDateString()
  expenseDate: string;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  userName?: string;
}

export class FinancePeriodQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  year?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;

  @IsOptional()
  @IsUUID()
  clientId?: string;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}
