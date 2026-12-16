import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InternalUserAttendance } from './entities/internal-user-attendance.entity';
import { User } from '../user/entities/user.entity';
import { InternalUserAttendanceService } from './services/internal-user-attendance.service';
import { InternalUserAttendanceSchedulerService } from './services/internal-user-attendance-scheduler.service';
import { InternalUserAttendanceController } from './controllers/internal-user-attendance.controller';
import { IuActivityInterceptor } from './interceptors/iu-activity.interceptor';

@Module({
  imports: [TypeOrmModule.forFeature([InternalUserAttendance, User])],
  providers: [
    InternalUserAttendanceService,
    InternalUserAttendanceSchedulerService,
    { provide: APP_INTERCEPTOR, useClass: IuActivityInterceptor },
  ],
  controllers: [InternalUserAttendanceController],
  exports: [InternalUserAttendanceService],
})
export class InternalUserAttendanceModule {}
