import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  PHYSICAL_FINAL_STATUSES,
  type PhysicalFinalStatus,
} from '../entities/physical-verification.entity';

export const MAX_ADDRESSES_PER_PARTY = 10;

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

/** residential / office mirror; older records echo the address-list key and type, which are ignored. */
class LegacyAddressBlockDto extends AddressBlockDto {
  @IsOptional() @IsString() key?: string;
  @IsOptional() @IsString() addressType?: string;
}

class PartyAddressDto extends AddressBlockDto {
  @IsString() key!: string;
  @IsIn(['RESIDENTIAL', 'OFFICE']) addressType!: 'RESIDENTIAL' | 'OFFICE';
  /** Optional pinned location (map pick / GPS); preferred over geocoding for 500 m grouping. */
  @IsOptional() @Type(() => Number) @IsLatitude() latitude?: number;
  @IsOptional() @Type(() => Number) @IsLongitude() longitude?: number;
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
  @IsOptional() @ValidateNested() @Type(() => LegacyAddressBlockDto) residential?: LegacyAddressBlockDto;
  @IsOptional() @ValidateNested() @Type(() => LegacyAddressBlockDto) office?: LegacyAddressBlockDto;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ADDRESSES_PER_PARTY, {
    message: `A maximum of ${MAX_ADDRESSES_PER_PARTY} addresses is allowed per applicant / co-applicant`,
  })
  @ValidateNested({ each: true })
  @Type(() => PartyAddressDto)
  addresses?: PartyAddressDto[];
}

class DocumentTypeVerificationDto {
  @IsOptional() @IsString() documentType?: string;
  @IsOptional() @IsString() documentPrimaryKey?: string;
  @IsOptional() @IsString() remark?: string;
  @IsOptional() @IsString() fileName?: string;
  @IsOptional() @IsString() fileUrl?: string;
  @IsOptional() @IsString() addressKey?: string | null;
}

class CompleteRemarkItemDto {
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() remark?: string;
  @IsOptional() @IsString() addressKey?: string | null;
}

class VerificationSelectionDto {
  @IsString()
  verificationTypeId!: string;

  @IsString()
  verificationSubCategoryId!: string;

  /** Document count billed for this pair (amount = rate × quantity). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  quantity?: number;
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

  @IsOptional()
  @IsIn(['DOCUMENT', 'FIELD', 'FIELD_AND_DOCUMENT'])
  verificationMode?: 'DOCUMENT' | 'FIELD' | 'FIELD_AND_DOCUMENT';

  /** Platform staff only, on create: target client. Ignored for client users and on update. */
  @IsOptional()
  @IsUUID('all')
  clientId?: string;
}

export class CheckPhysicalDuplicateDto extends UpsertPhysicalVerificationDto {
  /** Case being edited; it is never reported as its own duplicate. */
  @IsOptional()
  @IsUUID('all')
  excludeId?: string;
}

export class SubmitPhysicalVerificationDto {
  @IsOptional()
  @IsIn(['IN_PROGRESS'])
  status?: 'IN_PROGRESS';
}

export const CASE_STATUS_OPTIONS = [
  'DRAFT',
  'IN_PROGRESS',
  'AGENT_ASSIGNED',
  'AGENT_SUBMITTED',
  'REPORT_GENERATED',
  'REJECTED',
  'ON_HOLD',
  'CANCEL',
] as const;

export class UpdatePhysicalCaseStatusDto {
  @IsIn(CASE_STATUS_OPTIONS as unknown as string[])
  status!: (typeof CASE_STATUS_OPTIONS)[number];

  @IsOptional()
  @IsString()
  note?: string;
}

export class ReviewPhysicalDocumentDto {
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @IsString({ message: 'Review remark is required' })
  @IsNotEmpty({ message: 'Review remark is required' })
  @MaxLength(2000)
  note!: string;
}

export class SetPhysicalFinalStatusDto {
  @IsIn(PHYSICAL_FINAL_STATUSES as unknown as string[], {
    message: 'Final status must be POSITIVE, NEGATIVE or REFER',
  })
  finalStatus!: PhysicalFinalStatus;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  remark?: string;
}

export class CompletePhysicalVerificationDto {
  @IsOptional()
  @IsIn(PHYSICAL_FINAL_STATUSES as unknown as string[], {
    message: 'Final status must be POSITIVE, NEGATIVE or REFER',
  })
  finalStatus?: PhysicalFinalStatus;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  remark?: string;
}

export class UpdatePhysicalPriorityDto {
  @IsIn(['HIGH', 'MEDIUM', 'LOW'])
  priority!: 'HIGH' | 'MEDIUM' | 'LOW';
}
