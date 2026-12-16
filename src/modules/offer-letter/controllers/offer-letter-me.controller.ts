import { Controller, Get, Post, Request, UseGuards } from '@nestjs/common';
import { OfferLetterService } from '../services/offer-letter.service';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';

@Controller('offer-letter')
@UseGuards(JwtAuthGuard, RolesGuard)
export class OfferLetterMeController {
  constructor(private readonly service: OfferLetterService) {}

  /** First-login popup + profile share the same rendered payload. */
  @Get('me/onboarding')
  @Roles(Role.INTERNAL_USER, Role.SUPER_ADMIN)
  getOnboarding(@Request() req: { user: { sub: string } }) {
    return this.service.getMyOnboarding(req.user.sub);
  }

  @Post('me/accept')
  @Roles(Role.INTERNAL_USER)
  accept(@Request() req: { user: { sub: string } }) {
    return this.service.acceptMyOffer(req.user.sub);
  }

  @Get('me')
  @Roles(Role.INTERNAL_USER)
  getMyLetter(@Request() req: { user: { sub: string } }) {
    return this.service.getMyOfferLetter(req.user.sub);
  }
}
