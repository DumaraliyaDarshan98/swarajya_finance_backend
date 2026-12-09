import { Type } from 'class-transformer';
import {
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class ClientBillingTaxSelectionDto {
  @IsUUID()
  taxId: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100)
  ratePercent: number;
}

export class ClientVerificationPriceDto {
  @IsUUID()
  verificationTypeId: string;

  @IsUUID()
  verificationSubCategoryId: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount: number;
}

export class UpsertClientBillingPricingDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  monthlyServerCost: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  monthlySmsCost: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  petrolCostPerKm: number;

  @IsOptional()
  @IsString()
  @MaxLength(8)
  currency?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ClientBillingTaxSelectionDto)
  taxes: ClientBillingTaxSelectionDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ClientVerificationPriceDto)
  verificationPrices: ClientVerificationPriceDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}
