import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReopenPhysicalVerificationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  comment: string;
}

export class AdminReviewNoteDto {
  @IsOptional()
  @IsString()
  note?: string;
}

export class RejectPhysicalVerificationDto {
  @IsString()
  @IsNotEmpty()
  reason: string;

  @IsOptional()
  @IsString()
  note?: string;
}
