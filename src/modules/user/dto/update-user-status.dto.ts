import { IsBoolean, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';

export class UpdateUserStatusDto {
  @IsBoolean()
  isActive: boolean;

  /** Required when deactivating; optional when activating. */
  @ValidateIf((o: UpdateUserStatusDto) => o.isActive === false)
  @IsString()
  @MinLength(3, { message: 'Reason is required when deactivating an account' })
  @MaxLength(1000)
  reason?: string;
}
