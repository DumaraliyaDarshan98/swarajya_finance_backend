import { IsOptional, IsString, IsUUID, Matches } from 'class-validator';

export class FieldAgentWorkMapQueryDto {
  @IsUUID()
  fieldAgentUserId: string;

  /** Calendar day YYYY-MM-DD (defaults to today in Asia/Kolkata). */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date?: string;
}
