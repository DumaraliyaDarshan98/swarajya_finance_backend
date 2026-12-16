import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { Role } from '../../../common/enums/role.enum';
import { InternalUserAttendanceService } from '../services/internal-user-attendance.service';

/**
 * Records last activity for Internal Users on successful authenticated requests.
 * Skips heartbeat endpoint (handled explicitly) and pure auth/session noise is still OK —
 * throttle inside the service prevents write storms.
 */
@Injectable()
export class IuActivityInterceptor implements NestInterceptor {
  constructor(private readonly attendance: InternalUserAttendanceService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest();
    const user = req?.user;
    const path = String(req?.url || req?.path || '');

    return next.handle().pipe(
      tap({
        next: () => {
          if (!user?.sub || user.role !== Role.INTERNAL_USER) return;
          if (path.includes('internal-user-attendance/me/heartbeat')) return;
          void this.attendance.touchActivity(user.sub).catch(() => undefined);
        },
      }),
    );
  }
}
