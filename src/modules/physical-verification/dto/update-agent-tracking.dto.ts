import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

class RoutePointDto {
  @IsString()
  latitude!: string;

  @IsString()
  longitude!: string;

  @IsOptional()
  @IsString()
  capturedAt?: string;
}

export class UpdateAgentTrackingDto {
  @IsNumber()
  latitude!: number;

  @IsNumber()
  longitude!: number;

  @IsOptional()
  @IsBoolean()
  isDriving?: boolean;

  @IsOptional()
  @IsIn(['residential', 'office'])
  destination?: 'residential' | 'office';

  @IsOptional()
  @IsString()
  capturedAt?: string;

  /** Optional full client-side route so trip end can compute km even if mid-pings were missed. */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RoutePointDto)
  routeHistory?: RoutePointDto[];

  @IsOptional()
  @IsNumber()
  distanceKm?: number;
}
