import {
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

class AddressBlockDto {
  @IsOptional() @IsString() flatPlotNo?: string;
  @IsOptional() @IsString() buildingName?: string;
  @IsOptional() @IsString() landmark?: string;
  @IsOptional() @IsString() state?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() pincode?: string;
  @IsOptional() @IsString() businessName?: string;
  @IsOptional() @IsString() address?: string;
}

class PartyDetailsDto {
  @IsOptional() @IsString() customerName?: string;
  @IsOptional() @IsString() agreementNumber?: string;
  @IsOptional() @IsString() product?: string;
  @IsOptional() @IsString() primaryMobile?: string;
  @IsOptional() @IsString() secondaryMobile?: string;
  @IsOptional() @IsString() mobile?: string;
  @IsOptional() @IsString() alternateNumber?: string;
  @IsOptional() @IsString() email?: string;
  @IsOptional() @IsString() secondaryEmail?: string;
  @IsOptional() @IsBoolean() hasResidentialAddress?: boolean;
  @IsOptional() @IsBoolean() hasOfficeAddress?: boolean;
  @IsOptional() @ValidateNested() @Type(() => AddressBlockDto) residential?: AddressBlockDto;
  @IsOptional() @ValidateNested() @Type(() => AddressBlockDto) office?: AddressBlockDto;
}

class DocumentTypeVerificationDto {
  @IsOptional() @IsString() documentType?: string;
  @IsOptional() @IsString() documentPrimaryKey?: string;
  @IsOptional() @IsString() remark?: string;
  @IsOptional() @IsString() fileName?: string;
  @IsOptional() @IsString() fileUrl?: string;
}

class CompleteRemarkItemDto {
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() remark?: string;
}

class VerificationSelectionDto {
  @IsString()
  verificationTypeId!: string;

  @IsString()
  verificationSubCategoryId!: string;
}

export class UpsertPhysicalVerificationDto {
  @IsOptional()
  @IsString()
  physicalVerificationType?: string;

  @IsOptional()
  @IsString()
  verificationSubCategory?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VerificationSelectionDto)
  verificationSelections?: VerificationSelectionDto[];

  @IsOptional()
  @IsString()
  fiType?: string;

  /** Request Number (Loan no / Agreement No / Service Req. No. / Serial No.) */
  @IsOptional()
  @IsString()
  requestNumber?: string;

  @IsOptional()
  @IsString()
  product?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => PartyDetailsDto)
  applicant?: PartyDetailsDto;

  @IsOptional()
  @IsBoolean()
  hasCoApplicant?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => PartyDetailsDto)
  coApplicant?: PartyDetailsDto;

  /** Legacy single remark text (optional; derived from completeRemarks when provided). */
  @IsOptional()
  @IsString()
  completeRemark?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CompleteRemarkItemDto)
  completeRemarks?: CompleteRemarkItemDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DocumentTypeVerificationDto)
  documentTypeVerifications?: DocumentTypeVerificationDto[];

  @IsOptional()
  @IsIn(['HIGH', 'MEDIUM', 'LOW'])
  priority?: 'HIGH' | 'MEDIUM' | 'LOW';
}

export class SubmitPhysicalVerificationDto {
  @IsOptional()
  @IsIn(['IN_PROGRESS'])
  status?: 'IN_PROGRESS';
}

export class UpdatePhysicalCaseStatusDto {
  @IsIn(['IN_PROGRESS', 'ON_HOLD', 'CANCEL', 'REJECTED'])
  status!: 'IN_PROGRESS' | 'ON_HOLD' | 'CANCEL' | 'REJECTED';

  @IsOptional()
  @IsString()
  note?: string;
}

export class UpdatePhysicalPriorityDto {
  @IsIn(['HIGH', 'MEDIUM', 'LOW'])
  priority!: 'HIGH' | 'MEDIUM' | 'LOW';
}
