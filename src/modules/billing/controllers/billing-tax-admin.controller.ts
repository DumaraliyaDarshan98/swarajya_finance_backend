import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';
import { BillingTaxService } from '../services/billing-tax.service';
import {
  CreateBillingTaxDto,
  UpdateBillingTaxDto,
  UpdateBillingTaxFlagsDto,
} from '../dto/billing-tax.dto';

@Controller('admin/billing-taxes')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
export class BillingTaxAdminController {
  constructor(private readonly taxes: BillingTaxService) {}

  @Get()
  list() {
    return this.taxes.list();
  }

  @Post()
  create(@Body() dto: CreateBillingTaxDto) {
    return this.taxes.create(dto);
  }

  @Put(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBillingTaxDto,
  ) {
    return this.taxes.update(id, dto);
  }

  @Patch(':id/flags')
  updateFlags(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBillingTaxFlagsDto,
  ) {
    return this.taxes.updateFlags(id, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.taxes.remove(id);
  }
}
