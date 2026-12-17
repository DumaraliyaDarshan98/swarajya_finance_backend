import {
  IsOptional,
  IsString,
  IsInt,
  Min,
  Max,
  IsEnum,
  IsUUID,
  IsBoolean,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { Role } from '../../../common/enums/role.enum';

export class ListUsersQueryDto {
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

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @IsOptional()
  @IsUUID()
  customRoleId?: string;

  /** Platform internal users with no custom role assigned (default Internal User). */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  onlyDefaultInternalRole?: boolean;

  /** Super admin: list users belonging to a specific client organization. */
  @IsOptional()
  @IsUUID()
  clientId?: string;

  /** Filter users who directly report to this manager. */
  @IsOptional()
  @IsUUID()
  reportingPersonId?: string;
}
