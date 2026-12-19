import { BadRequestException, Controller, Get, HttpStatus, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { GeoService } from './geo.service';

@Controller('geo')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER, Role.FIELD_AGENT)
export class GeoController {
  constructor(private readonly geoService: GeoService) {}

  /**
   * GET /geo/route?fromLat=&fromLng=&toLat=&toLng=
   * Road distance + travel time between two points (see GeoService.route).
   */
  @Get('route')
  async route(
    @Query('fromLat') fromLat?: string,
    @Query('fromLng') fromLng?: string,
    @Query('toLat') toLat?: string,
    @Query('toLng') toLng?: string,
  ) {
    const nums = [fromLat, fromLng, toLat, toLng].map((v) => Number(v));
    const valid =
      nums.every((n) => Number.isFinite(n)) &&
      Math.abs(nums[0]) <= 90 && Math.abs(nums[2]) <= 90 &&
      Math.abs(nums[1]) <= 180 && Math.abs(nums[3]) <= 180;
    if (!valid) throw new BadRequestException('fromLat, fromLng, toLat and toLng must be valid coordinates');
    const result = await this.geoService.route(
      { lat: nums[0], lng: nums[1] },
      { lat: nums[2], lng: nums[3] },
    );
    return { code: HttpStatus.OK, message: 'Route resolved', data: result };
  }

  /**
   * GET /geo/geocode?q=address
   * Resolves an address/pincode to lat/lng for distance calculations.
   */
  @Get('geocode')
  async geocode(@Query('q') q?: string) {
    const result = await this.geoService.geocode(q ?? '');
    return {
      code: HttpStatus.OK,
      message: result ? 'Geocode resolved' : 'No geocode match',
      data: result,
    };
  }
}
