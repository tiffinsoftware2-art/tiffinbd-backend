import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { IsEnum, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { PermissionLevel } from '../../common/permissions/permission-catalog';
import type { JwtPayload } from '../auth/auth.service';
import { Audit } from '../audit/audit.decorator';
import { PermissionsService } from './permissions.service';

class SetPermissionDto {
  @IsString()
  @MaxLength(20)
  role: string;

  @IsString()
  @MaxLength(40)
  area: string;

  @IsEnum(PermissionLevel)
  level: PermissionLevel;
}

@Controller('api/v1/permissions')
export class PermissionsController {
  constructor(private readonly permissions: PermissionsService) {}

  // What the logged-in user may do on each page. Any logged-in user.
  @Get('me')
  async me(@CurrentUser() user: JwtPayload) {
    return {
      role: user.role,
      permissions: await this.permissions.forRole(user.role),
    };
  }

  // The full grid. Super Admin only.
  @Get()
  @Roles(UserRole.SUPER_ADMIN)
  matrix() {
    return this.permissions.matrix();
  }

  @Audit('PERMISSION_CHANGE', 'role_permission')
  @Put()
  @Roles(UserRole.SUPER_ADMIN)
  set(@Body() dto: SetPermissionDto, @CurrentUser() user: JwtPayload) {
    return this.permissions.set(dto.role, dto.area, dto.level, user.sub);
  }

  @Audit('PERMISSION_RESET', 'role_permission')
  @Post('reset')
  @Roles(UserRole.SUPER_ADMIN)
  reset() {
    return this.permissions.resetAll();
  }
}
