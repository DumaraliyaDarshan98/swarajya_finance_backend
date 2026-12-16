import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OfferLetterPack } from './entities/offer-letter-pack.entity';
import { OfferLetterStep } from './entities/offer-letter-step.entity';
import { Role } from '../role/entities/role.entity';
import { User } from '../user/entities/user.entity';
import { OfferLetterService } from './services/offer-letter.service';
import { OfferLetterAdminController } from './controllers/offer-letter-admin.controller';
import { OfferLetterMeController } from './controllers/offer-letter-me.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([OfferLetterPack, OfferLetterStep, Role, User]),
  ],
  providers: [OfferLetterService],
  controllers: [OfferLetterAdminController, OfferLetterMeController],
  exports: [OfferLetterService],
})
export class OfferLetterModule {}
