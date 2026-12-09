import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';
import { PhysicalVerificationSubCategoriesService } from '../services/physical-verification-sub-categories.service';
import {
  CreatePhysicalVerificationSubCategoryDto,
  UpdatePhysicalVerificationSubCategoryDto,
  UpdatePhysicalVerificationSubCategoryFlagsDto,
} from '../dto/physical-verification-sub-category.dto';

@Controller('admin/physical-verification-sub-categories')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN)
export class PhysicalVerificationSubCategoriesAdminController {
  constructor(
    private readonly service: PhysicalVerificationSubCategoriesService,
  ) {}

  @Get()
  list(
    @Query('activeOnly') activeOnly?: string,
    @Query('verificationTypeId') verificationTypeId?: string,
  ) {
    return this.service.list({
      activeOnly: activeOnly === 'true' || activeOnly === '1',
      verificationTypeId: verificationTypeId?.trim() || undefined,
    });
  }

  @Get(':id')
  getOne(@Param('id') id: string) {
    return this.service.getOne(id);
  }

  @Post()
  create(@Body() dto: CreatePhysicalVerificationSubCategoryDto) {
    return this.service.create(dto);
  }

  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdatePhysicalVerificationSubCategoryDto,
  ) {
    return this.service.update(id, dto);
  }

  @Patch(':id/flags')
  updateFlags(
    @Param('id') id: string,
    @Body() dto: UpdatePhysicalVerificationSubCategoryFlagsDto,
  ) {
    return this.service.updateFlags(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}