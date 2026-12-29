import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';
import { Audit } from '../audit/audit.decorator';
import type { JwtPayload } from '../auth/auth.service';
import {
  CreateRefillDto,
  HandleRefillDto,
  SetOutletLevelDto,
} from './dto/stock-levels.dto';
import { StockLevelsService } from './stock-levels.service';

const { VIEW, EDIT } = PermissionLevel;

// Outlet minimums, low stock, refill requests and the Reorder report.
// Branch Manager / Staff only see and act for their own outlet.
@Controller('api/v1/stock-levels')
export class StockLevelsController {
  constructor(private readonly levels: StockLevelsService) {}

  @Get('outlet')
  @Permission('branch_stock', VIEW)
  outletLevels(
    @CurrentUser() user: JwtPayload,
    @Query('branch_id') branchId?: string,
    @Query('low') low?: string,
  ) {
    return this.levels.outletLevels(user, {
      branchId: branchId || undefined,
      lowOnly: low === '1' || low === 'true',
    });
  }

  @Get('needs')
  @Permission('branch_stock', VIEW)
  needs(
    @CurrentUser() user: JwtPayload,
    @Query('branch_id') branchId?: string,
  ) {
    return this.levels.needs(user, branchId || undefined);
  }

  @Audit('OUTLET_MIN_SET', 'branch_item_level')
  @Put('outlet')
  @Permission('branch_stock', EDIT)
  setOutletLevel(
    @CurrentUser() user: JwtPayload,
    @Body() dto: SetOutletLevelDto,
  ) {
    return this.levels.setOutletLevel(user, dto);
  }

  @Audit('OUTLET_MIN_REMOVE', 'branch_item_level')
  @Delete('outlet/:id')
  @Permission('branch_stock', EDIT)
  removeOutletLevel(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.levels.removeOutletLevel(user, id);
  }

  @Get('reorder-report')
  @Permission('inventory_reorder', VIEW)
  reorderReport(@CurrentUser() user: JwtPayload) {
    return this.levels.reorderReport(user);
  }

  // ── Refill requests ──
  @Get('refills')
  @Permission([
    ['branch_stock', VIEW],
    ['inventory_refills', VIEW],
    ['kitchen', VIEW],
  ])
  refills(
    @CurrentUser() user: JwtPayload,
    @Query('status') status?: string,
    @Query('branch_id') branchId?: string,
    @Query('source') source?: string,
  ) {
    return this.levels.listRefills(user, {
      status: status || undefined,
      branchId: branchId || undefined,
      source: source || undefined,
    });
  }

  @Audit('REFILL_REQUEST', 'refill_request')
  @Post('refills')
  @Permission('branch_stock', EDIT)
  createRefill(@CurrentUser() user: JwtPayload, @Body() dto: CreateRefillDto) {
    return this.levels.createRefill(user, dto);
  }

  @Audit('REFILL_CANCEL', 'refill_request')
  @Post('refills/:id/cancel')
  @Permission('branch_stock', EDIT)
  cancelRefill(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.levels.cancelRefill(user, id);
  }

  @Audit('REFILL_FULFIL', 'refill_request')
  @Post('refills/:id/fulfil-central')
  @Permission('inventory_refills', EDIT)
  fulfilCentral(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HandleRefillDto,
  ) {
    return this.levels.fulfilRefill(user, id, 'CENTRAL', dto);
  }

  @Audit('REFILL_FULFIL', 'refill_request')
  @Post('refills/:id/fulfil-kitchen')
  @Permission('kitchen', EDIT)
  fulfilKitchen(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HandleRefillDto,
  ) {
    return this.levels.fulfilRefill(user, id, 'KITCHEN', dto);
  }

  @Audit('REFILL_REJECT', 'refill_request')
  @Post('refills/:id/reject')
  @Permission([
    ['inventory_refills', EDIT],
    ['kitchen', EDIT],
  ])
  rejectRefill(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HandleRefillDto,
  ) {
    return this.levels.rejectRefill(user, id, dto);
  }
}
