import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';
import type { AuthedUser } from '../../../common/interfaces/authed-user.interface';
import { InvoiceService } from '../services/invoice.service';
import { FinancePeriodQueryDto } from '../dto/finance.dto';

@Controller('finance')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CLIENT_ADMIN, Role.CLIENT_USER)
export class FinanceClientController {
  constructor(private readonly invoices: InvoiceService) {}

  private scopeClientId(user?: AuthedUser): string {
    if (!user?.clientId) {
      throw new ForbiddenException('Client context required');
    }
    return user.clientId;
  }

  @Get('invoices')
  list(
    @Query() query: FinancePeriodQueryDto,
    @Req() req: { user?: AuthedUser },
  ) {
    return this.invoices.list(query, this.scopeClientId(req.user));
  }

  @Get('invoices/:id')
  getOne(@Param('id') id: string, @Req() req: { user?: AuthedUser }) {
    return this.invoices.getOne(id, this.scopeClientId(req.user));
  }

  @Get('invoices/:id/pdf')
  async pdf(
    @Param('id') id: string,
    @Req() req: { user?: AuthedUser },
    @Res() res: Response,
  ) {
    const file = await this.invoices.getPdfBuffer(
      id,
      this.scopeClientId(req.user),
    );
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.send(file.buffer);
  }
}
