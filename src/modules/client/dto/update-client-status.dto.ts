import { IsBoolean, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';

export class UpdateClientStatusDto {
  @IsBoolean()
  isActive: boolean;

  /** Required when deactivating; optional when activating. */
  @ValidateIf((o: UpdateClientStatusDto) => o.isActive === false)
  @IsString()
  @MinLength(3, { message: 'Reason is required when deactivating a client' })
  @MaxLength(1000)
  reason?: string;
}
