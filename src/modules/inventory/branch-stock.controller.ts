import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';
import { Audit } from '../audit/audit.decorator';
import type { JwtPayload } from '../auth/auth.service';
import { BranchStockService } from './branch-stock.service';
import {
  BranchCountDto,
  BranchPurchaseDto,
  BranchUsageDto,
  OutletTransferDto,
} from './dto/branch-stock.dto';

// Each branch's own stock: what it has, what it bought itself, what it used,
// and stock counts. Branch Manager / Staff only ever see and change their own
// branch (enforced in BranchStockService). Access per job title is set on the
// Permissions page ('branch_stock' area).
@Controller('api/v1/branch-stock')
export class BranchStockController {
  constructor(private readonly stock: BranchStockService) {}

  @Get()
  @Permission('branch_stock', PermissionLevel.VIEW)
  list(@CurrentUser() user: JwtPayload, @Query('branch_id') branchId?: string) {
    return this.stock.listStock(user, branchId || undefined);
  }

  @Get('branches')
  @Permission('branch_stock', PermissionLevel.VIEW)
  branches(@CurrentUser() user: JwtPayload) {
    return this.stock.listBranches(user);
  }

  @Get('items')
  @Permission('branch_stock', PermissionLevel.VIEW)
  items() {
    return this.stock.listItems();
  }

  @Get('movements')
  @Permission('branch_stock', PermissionLevel.VIEW)
  movements(
    @CurrentUser() user: JwtPayload,
    @Query('branch_id') branchId?: string,
    @Query('item_id') itemId?: string,
    @Query('type') type?: string,
    @Query('limit') limit?: string,
  ) {
    const n = limit ? parseInt(limit, 10) : undefined;
    return this.stock.listMovements(user, {
      branchId: branchId || undefined,
      itemId: itemId || undefined,
      type: type || undefined,
      limit: Number.isFinite(n) ? n : undefined,
    });
  }

  @Audit('BRANCH_STOCK_PURCHASE', 'branch_stock')
  @Post('purchases')
  @Permission('branch_stock', PermissionLevel.EDIT)
  purchase(@CurrentUser() user: JwtPayload, @Body() dto: BranchPurchaseDto) {
    return this.stock.recordPurchase(user, dto);
  }

  @Audit('BRANCH_STOCK_USAGE', 'branch_stock')
  @Post('usage')
  @Permission('branch_stock', PermissionLevel.EDIT)
  usage(@CurrentUser() user: JwtPayload, @Body() dto: BranchUsageDto) {
    return this.stock.recordUsage(user, dto);
  }

  @Audit('BRANCH_STOCK_COUNT', 'branch_stock')
  @Post('count')
  @Permission('branch_stock', PermissionLevel.EDIT)
  count(@CurrentUser() user: JwtPayload, @Body() dto: BranchCountDto) {
    return this.stock.recordCount(user, dto);
  }

  // ── Outlet → outlet ──
  @Get('outlets')
  @Permission('branch_stock', PermissionLevel.VIEW)
  outlets() {
    return this.stock.outlets();
  }

  @Get('outlet-transfers')
  @Permission('branch_stock', PermissionLevel.VIEW)
  outletTransfers(
    @CurrentUser() user: JwtPayload,
    @Query('branch_id') branchId?: string,
    @Query('limit') limit?: string,
  ) {
    const n = limit ? parseInt(limit, 10) : undefined;
    return this.stock.listOutletTransfers(user, {
      branchId: branchId || undefined,
      limit: Number.isFinite(n) ? n : undefined,
    });
  }

  @Audit('OUTLET_TRANSFER_CREATE', 'branch_transfer')
  @Post('outlet-transfers')
  @Permission('branch_stock', PermissionLevel.EDIT)
  sendToOutlet(
    @CurrentUser() user: JwtPayload,
    @Body() dto: OutletTransferDto,
  ) {
    return this.stock.sendToOutlet(user, dto);
  }

  @Audit('OUTLET_TRANSFER_DELETE', 'branch_transfer')
  @Delete('outlet-transfers/:id')
  @Permission('branch_stock', PermissionLevel.EDIT)
  removeOutletTransfer(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.stock.removeOutletTransfer(user, id);
  }

  @Audit('BRANCH_STOCK_UNDO', 'branch_stock')
  @Delete('movements/:id')
  @Permission('branch_stock', PermissionLevel.EDIT)
  remove(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.stock.removeMovement(user, id);
  }
}
