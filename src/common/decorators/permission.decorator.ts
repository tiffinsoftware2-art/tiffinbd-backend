import { SetMetadata } from '@nestjs/common';
import { UserRole } from '../enums/user-role.enum';
import { PermissionLevel } from '../permissions/permission-catalog';

export const PERMISSION_KEY = 'permission';

export interface PermissionRule {
  // Passes when the user's job title has at least this level on ANY of these.
  anyOf: [area: string, level: PermissionLevel][];
  // true: the endpoint's @Roles must ALSO pass. Used where a page toggle may
  // take an action away but must not hand out a senior-only power (e.g.
  // archiving an order).
  withRoles: boolean;
  // Also passes for this job title and above, whatever the toggles say. Keeps
  // an older caller working (GET /users is read by Manager+).
  orMinRole?: UserRole;
}

/**
 * Lets the Super Admin's permission toggles decide access to an endpoint.
 * Without `withRoles`, the endpoint's @Roles (including one on the class) is
 * ignored: the toggles alone decide. Super Admin always passes.
 */
export const Permission = (
  area: string | [string, PermissionLevel][],
  level: PermissionLevel = PermissionLevel.VIEW,
  options: { withRoles?: boolean; orMinRole?: UserRole } = {},
) =>
  SetMetadata<string, PermissionRule>(PERMISSION_KEY, {
    anyOf: typeof area === 'string' ? [[area, level]] : area,
    withRoles: options.withRoles ?? false,
    orMinRole: options.orMinRole,
  });
