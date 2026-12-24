import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class RescheduleVisitDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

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
