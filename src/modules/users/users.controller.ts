import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/auth.service';
import { AdminResetPasswordDto } from './dto/admin-reset-password.dto';
import { CreateUserDto } from './dto/create-user.dto';
import { ListUsersDto } from './dto/list-users.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UsersService } from './users.service';
import { Audit } from '../audit/audit.decorator';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';

@Controller('api/v1/users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @Permission([
    ['users', PermissionLevel.VIEW],
    ['logs', PermissionLevel.VIEW],
  ])
  findAll(@Query() query: ListUsersDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    return this.usersService.findAll(page, limit);
  }

  @Get(':id')
  @Permission([
    ['users', PermissionLevel.VIEW],
    ['logs', PermissionLevel.VIEW],
  ])
  findOne(@Param('id') id: string) {
    return this.usersService.findById(id);
  }

  @Audit('USER_CREATE', 'user')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Permission('users', PermissionLevel.EDIT)
  create(@Body() dto: CreateUserDto, @CurrentUser() requester: JwtPayload) {
    return this.usersService.create(dto, requester);
  }

  @Audit('USER_UPDATE', 'user')
  @Patch(':id')
  @Permission('users', PermissionLevel.EDIT)
  update(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() requester: JwtPayload,
  ) {
    return this.usersService.update(id, dto, requester);
  }

  @Audit('USER_DELETE', 'user')
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @Permission('users', PermissionLevel.EDIT)
  remove(@Param('id') id: string, @CurrentUser() requester: JwtPayload) {
    return this.usersService.remove(id, requester);
  }

  @Audit('USER_PASSWORD_RESET', 'user')
  @Patch(':id/password')
  @HttpCode(HttpStatus.OK)
  @Permission('users', PermissionLevel.EDIT)
  resetPassword(
    @Param('id') id: string,
    @Body() dto: AdminResetPasswordDto,
    @CurrentUser() requester: JwtPayload,
  ) {
    return this.usersService.resetPassword(id, dto, requester);
  }

  @Get(':id/login-activity')
  @Permission('users', PermissionLevel.VIEW)
  getLoginActivity(@Param('id') id: string, @Query('limit') limit?: string) {
    const parsedLimit = Math.min(parseInt(limit ?? '50', 10) || 50, 200);
    return this.usersService.getLoginActivity(id, parsedLimit);
  }
}
