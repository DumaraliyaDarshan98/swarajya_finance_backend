import { Role } from '../enums/role.enum';

export function isPlatformStaff(role?: string | null): boolean {
  return role === Role.SUPER_ADMIN || role === Role.INTERNAL_USER;
}