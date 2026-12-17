import { SetMetadata } from '@nestjs/common';

export const PERMISSIONS_KEY = 'required_permissions';
export const ANY_MODULE_PERMISSIONS_KEY = 'required_any_module_permissions';

export type RequiredPermission = {
  moduleCode: string;
  /** Any of these permissions grants access (e.g. VIEW or LIST). */
  anyOf: string[];
};

/**
 * Require module-level RBAC on the server.
 * Example: `@RequirePermissions('VERIFICATION', 'VIEW', 'LIST')`
 */
export const RequirePermissions = (
  moduleCode: string,
  ...anyOf: string[]
) =>
  SetMetadata(PERMISSIONS_KEY, {
    moduleCode,
    anyOf: anyOf.length ? anyOf : ['VIEW', 'LIST'],
  } satisfies RequiredPermission);

/**
 * Allow access when the user has any of the listed module permission sets.
 * Example: platform IU list OR client user list.
 */
export const RequireAnyModulePermissions = (
  ...modules: Array<{ moduleCode: string; anyOf?: string[] }>
) =>
  SetMetadata(
    ANY_MODULE_PERMISSIONS_KEY,
    modules.map((m) => ({
      moduleCode: m.moduleCode,
      anyOf: m.anyOf?.length ? m.anyOf : ['VIEW', 'LIST'],
    })) satisfies RequiredPermission[],
  );
