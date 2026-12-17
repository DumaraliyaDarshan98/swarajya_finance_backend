import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ANY_MODULE_PERMISSIONS_KEY,
  PERMISSIONS_KEY,
  type RequiredPermission,
} from '../decorators/permissions.decorator';
import { PermissionsService } from '../services/permissions.service';
import { Role } from '../enums/role.enum';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissionsService: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<RequiredPermission>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    const anyModules = this.reflector.getAllAndOverride<RequiredPermission[]>(
      ANY_MODULE_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!required?.moduleCode && !anyModules?.length) {
      return true;
    }

    const { user } = context.switchToHttp().getRequest();
    if (!user?.sub || !user?.role) {
      throw new ForbiddenException('Authentication required');
    }

    if (user.role === Role.SUPER_ADMIN) {
      return true;
    }

    if (anyModules?.length) {
      for (const opt of anyModules) {
        const ok = await this.permissionsService.userHasPermission(
          user.sub,
          String(user.role),
          opt.moduleCode,
          opt.anyOf,
        );
        if (ok) return true;
      }
      throw new ForbiddenException(
        `Missing permission on any of: ${anyModules
          .map((m) => `${m.moduleCode}(${m.anyOf.join('|')})`)
          .join(', ')}`,
      );
    }

    const ok = await this.permissionsService.userHasPermission(
      user.sub,
      String(user.role),
      required.moduleCode,
      required.anyOf,
    );

    if (!ok) {
      if (required.moduleCode === 'AUDIT_LOG') {
        throw new ForbiddenException(
          "You don't have permission to view Audit Logs.",
        );
      }
      throw new ForbiddenException(
        `Missing permission ${required.anyOf.join('|')} on ${required.moduleCode}`,
      );
    }
    return true;
  }
}
