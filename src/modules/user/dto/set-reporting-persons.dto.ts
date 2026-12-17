import { IsArray, IsOptional, IsUUID } from 'class-validator';

export class SetReportingPersonsDto {
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  reportingPersonIds?: string[];
}
