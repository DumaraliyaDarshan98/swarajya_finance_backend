import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';
import { PhysicalVerificationTypesService } from '../services/physical-verification-types.service';
import { PhysicalVerificationSubCategoriesService } from '../services/physical-verification-sub-categories.service';
import { PhysicalProductsService } from '../services/physical-products.service';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(
  Role.SUPER_ADMIN,
  Role.CLIENT_ADMIN,
  Role.CLIENT_USER,
  Role.FIELD_AGENT,
  Role.INTERNAL_USER,
)
export class PhysicalMastersOptionsController {
  constructor(
    private readonly typesService: PhysicalVerificationTypesService,
    private readonly subCategoriesService: PhysicalVerificationSubCategoriesService,
    private readonly productsService: PhysicalProductsService,
  ) {}

  @Get('physical-verification-types')
  listVerificationTypes() {
    return this.typesService.listActiveOptions();
  }

  @Get('physical-verification-sub-categories')
  listSubCategories(@Query('verificationTypeId') verificationTypeId?: string) {
    return this.subCategoriesService.listActiveOptions({
      verificationTypeId: verificationTypeId?.trim() || undefined,
    });
  }

  @Get('physical-products')
  listProducts() {
    return this.productsService.listActiveOptions();
  }
}