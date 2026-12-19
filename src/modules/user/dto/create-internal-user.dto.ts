import {
  IsString,
  IsEmail,
  IsOptional,
  MinLength,
  MaxLength,
  IsEnum,
  IsUUID,
  Matches,
  ValidateNested,
  IsDateString,
  IsArray,
} from 'class-validator';
import { Type } from 'class-transformer';
import { Role } from '../../../common/enums/role.enum';
import { SalaryStructureDto } from './salary-structure.dto';

export class CreateInternalUserDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  @Matches(/^[A-Za-z ]+$/, {
    message: 'Full name must contain only letters and spaces',
  })
  fullName: string;

  @IsEmail()
  email: string;

  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @IsOptional()
  @IsUUID()
  customRoleId?: string;

  @IsOptional()
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters' })
  password?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  employeeType?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{10}$/, { message: 'Mobile number must be 10 digits' })
  mobileNumber?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{10}$/, { message: 'Alternate number must be 10 digits' })
  alternateNumber?: string;

  @IsOptional()
  @IsString()
  educationDetails?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  flatPlotNo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  addressLine1?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  addressLine2?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  landmark?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  state?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  pincode?: string;

  @IsOptional()
  @IsString()
  resumeUrl?: string;

  @IsOptional()
  @IsString()
  panUrl?: string;

  @IsOptional()
  @IsString()
  addressProofUrl?: string;

  @IsOptional()
  @IsString()
  cancelledChequeUrl?: string;

  @IsOptional()
  @IsString()
  cancelledChequeUrl2?: string;

  @IsOptional()
  @IsString()
  offerLetterUrl?: string;

  @IsOptional()
  @IsString()
  marksheet12Url?: string;

  @IsOptional()
  @IsString()
  graduationMarksheetUrl?: string;

  @IsOptional()
  @IsString()
  postGraduateCertUrl?: string;

  @IsOptional()
  @IsString()
  additionalCertUrl?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => SalaryStructureDto)
  salaryStructure?: SalaryStructureDto;

  @IsOptional()
  @IsDateString()
  joiningDate?: string;

  /** Multiple reporting persons (manager user IDs). */
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  reportingPersonIds?: string[];

  /** Clients whose physical verification cases this user can see. */
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  assignedClientIds?: string[];
}
