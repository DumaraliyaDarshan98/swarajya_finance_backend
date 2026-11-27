import { Type } from 'class-transformer';
import { IsNumber, Min } from 'class-validator';

export class UpdatePayoutSettingsDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  casePrice: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  petrolRatePerKm: number;
}
