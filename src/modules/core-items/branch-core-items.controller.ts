import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';
import { Audit } from '../audit/audit.decorator';
import type { JwtPayload } from '../auth/auth.service';
import { BranchCoreItemsService } from './branch-core-items.service';
import {
  AssignBranchCoreItemsDto,
  UpdateBranchCoreItemDto,
} from './dto/branch-core-item.dto';

// Which core items each branch makes and whether its stock covers them.
// Part of Branch Stock: same permission ('branch_stock'), and Branch Manager /
// Staff only see their own branch.
@Controller('api/v1/branch-core-items')
export class BranchCoreItemsController {
  constructor(private readonly service: BranchCoreItemsService) {}

  @Get()
  @Permission('branch_stock', PermissionLevel.VIEW)
  list(@CurrentUser() user: JwtPayload, @Query('branch_id') branchId?: string) {
    return this.service.list(user, branchId || undefined);
  }

  @Get('overview')
  @Permission('branch_stock', PermissionLevel.VIEW)
  overview(@CurrentUser() user: JwtPayload) {
    return this.service.overview(user);
  }

  @Get('options')
  @Permission('branch_stock', PermissionLevel.VIEW)
  options() {
    return this.service.coreItemOptions();
  }

  @Audit('BRANCH_CORE_ITEMS_ASSIGN', 'branch_core_item')
  @Post()
  @Permission('branch_stock', PermissionLevel.EDIT)
  assign(
    @CurrentUser() user: JwtPayload,
    @Body() dto: AssignBranchCoreItemsDto,
  ) {
    return this.service.assign(user, dto);
  }

  @Audit('BRANCH_CORE_ITEM_UPDATE', 'branch_core_item')
  @Patch(':id')
  @Permission('branch_stock', PermissionLevel.EDIT)
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBranchCoreItemDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Audit('BRANCH_CORE_ITEM_REMOVE', 'branch_core_item')
  @Delete(':id')
  @Permission('branch_stock', PermissionLevel.EDIT)
  remove(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(user, id);
  }
}
