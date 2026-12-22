import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionsService } from '../../../common/services/permissions.service';
import { Role } from '../../../common/enums/role.enum';

/**
 * Customer-calling permissions mapped onto Role Management modules (which
 * only support VIEW / LIST / ADD / EDIT / DELETE). Super Admin always has
 * all of them; internal users need an explicit grant; client users and field
 * agents never get calling management access.
 */
export const CALLING_PERMISSION_MAP = {
  VIEW_CALLING: { moduleCode: 'CALL_DASHBOARD', anyOf: ['VIEW', 'LIST'] },
  VIEW_CALL_REPORTS: { moduleCode: 'CALL_DASHBOARD', anyOf: ['VIEW', 'LIST'] },
  EXPORT_CALL_REPORTS: { moduleCode: 'CALL_DASHBOARD', anyOf: ['EDIT'] },
  MANAGE_CALLING_CONFIGURATIONS: { moduleCode: 'CALLING_CONFIGURATION', anyOf: ['VIEW', 'LIST'] },
  CREATE_CALLING_CONFIGURATION: { moduleCode: 'CALLING_CONFIGURATION', anyOf: ['ADD'] },
  UPDATE_CALLING_CONFIGURATION: { moduleCode: 'CALLING_CONFIGURATION', anyOf: ['EDIT'] },
  DELETE_CALLING_CONFIGURATION: { moduleCode: 'CALLING_CONFIGURATION', anyOf: ['DELETE'] },
  VIEW_QUESTIONNAIRES: { moduleCode: 'CALLING_QUESTIONNAIRE', anyOf: ['VIEW', 'LIST'] },
  MANAGE_QUESTIONNAIRES: { moduleCode: 'CALLING_QUESTIONNAIRE', anyOf: ['ADD', 'EDIT'] },
  DELETE_QUESTIONNAIRES: { moduleCode: 'CALLING_QUESTIONNAIRE', anyOf: ['DELETE'] },
  PUBLISH_QUESTIONNAIRES: { moduleCode: 'CALLING_QUESTIONNAIRE_PUBLISH', anyOf: ['EDIT'] },
  INITIATE_MANUAL_CALL: { moduleCode: 'CUSTOMER_CALL_OPERATIONS', anyOf: ['ADD'] },
  RECALL_CUSTOMER: { moduleCode: 'CUSTOMER_CALL_OPERATIONS', anyOf: ['ADD'] },
  RETRY_CALL: { moduleCode: 'CUSTOMER_CALL_OPERATIONS', anyOf: ['EDIT'] },
  VIEW_CALL_HISTORY: { moduleCode: 'CALL_HISTORY', anyOf: ['VIEW', 'LIST'] },
  VIEW_CALL_RESPONSES: { moduleCode: 'CALL_HISTORY', anyOf: ['VIEW', 'LIST'] },
  PLAY_CALL_RECORDING: { moduleCode: 'CALL_HISTORY', anyOf: ['VIEW', 'LIST'] },
  DOWNLOAD_CALL_RECORDING: { moduleCode: 'CALL_HISTORY', anyOf: ['EDIT'] },
  VIEW_TELEPHONY_PROVIDER: { moduleCode: 'TELEPHONY_PROVIDER', anyOf: ['VIEW', 'LIST'] },
  MANAGE_TELEPHONY_PROVIDER: { moduleCode: 'TELEPHONY_PROVIDER', anyOf: ['EDIT'] },
} as const satisfies Record<string, { moduleCode: string; anyOf: readonly string[] }>;

export type CallingPermissionKey = keyof typeof CALLING_PERMISSION_MAP;

export const CALLING_PERMISSIONS_KEY = 'calling_permissions';

/** Any one of the listed calling permissions grants access. */
export const CallingPermission = (...keys: CallingPermissionKey[]) =>
  SetMetadata(CALLING_PERMISSIONS_KEY, keys);

export type CallingUser = { role: Role | string; sub?: string; clientId?: string | null };

export async function userHasCallingPermission(
  permissions: PermissionsService,
  user: CallingUser | null | undefined,
  key: CallingPermissionKey,
): Promise<boolean> {
  if (!user?.role) return false;
  if (user.role === Role.SUPER_ADMIN) return true;
  if (user.role !== Role.INTERNAL_USER || !user.sub) return false;
  const p = CALLING_PERMISSION_MAP[key];
  return permissions.userHasPermission(user.sub, String(user.role), p.moduleCode, [...p.anyOf]);
}

@Injectable()
export class CallingPermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissions: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const keys = this.reflector.getAllAndOverride<CallingPermissionKey[]>(CALLING_PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!keys?.length) return true;
    const { user } = context.switchToHttp().getRequest<{ user?: CallingUser }>();
    if (!user?.role) throw new ForbiddenException('Authentication required');
    for (const key of keys) {
      if (await userHasCallingPermission(this.permissions, user, key)) return true;
    }
    throw new ForbiddenException(`Missing customer calling permission: ${keys.join(' | ')}`);
  }
}
