import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { JwtPayload } from '../../modules/auth/auth.service';
import { PermissionsService } from '../../modules/permissions/permissions.service';
import {
  PERMISSION_KEY,
  PermissionRule,
} from '../decorators/permission.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { ROLE_LEVEL, UserRole } from '../enums/user-role.enum';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissions: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(
      IS_PUBLIC_KEY,
      targets,
    );
    if (isPublic) return true;

    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(
      ROLES_KEY,
      targets,
    );
    const rule = this.reflector.getAllAndOverride<PermissionRule | undefined>(
      PERMISSION_KEY,
      targets,
    );

    const user = context.switchToHttp().getRequest<{ user: JwtPayload }>().user;

    const rolesPass = (): boolean =>
      !requiredRoles ||
      requiredRoles.length === 0 ||
      requiredRoles.some(
        (required) => ROLE_LEVEL[user.role] <= ROLE_LEVEL[required],
      );

    // No permission toggle on this endpoint: the job title rule decides.
    if (!rule) {
      if (!requiredRoles || requiredRoles.length === 0) return true;
      if (!user || !rolesPass())
        throw new ForbiddenException('INSUFFICIENT_ROLE');
      return true;
    }

    if (!user) throw new ForbiddenException('INSUFFICIENT_ROLE');
    if (user.role === UserRole.SUPER_ADMIN) return true;

    if (rule.orMinRole && ROLE_LEVEL[user.role] <= ROLE_LEVEL[rule.orMinRole])
      return true;

    let allowed = false;
    for (const [area, level] of rule.anyOf) {
      if (await this.permissions.has(user.role, area, level)) {
        allowed = true;
        break;
      }
    }
    if (!allowed) throw new ForbiddenException('NO_PERMISSION');
    if (rule.withRoles && !rolesPass())
      throw new ForbiddenException('INSUFFICIENT_ROLE');
    return true;
  }
}
