import {
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permission } from '../../common/decorators/permission.decorator';
import {
  BRANCH_BOUND_ROLES,
  PermissionLevel,
} from '../../common/permissions/permission-catalog';
import type { JwtPayload } from '../auth/auth.service';
import { Order } from '../orders/entities/order.entity';
import { OrderStockService } from './order-stock.service';
import { BranchStockService } from '../inventory/branch-stock.service';

// What a completed order took from its branch's stock: core items,
// ingredients and cost. Read-only; it changes with the order.
@Controller('api/v1/order-stock')
export class OrderStockController {
  constructor(
    private readonly orderStock: OrderStockService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly branchStock: BranchStockService,
  ) {}

  // What went out of which outlet in which order. Part of Branch Stock: same
  // permission, and Branch Manager / Staff only see their own branch.
  @Get()
  @Permission('branch_stock', PermissionLevel.VIEW)
  list(
    @CurrentUser() user: JwtPayload,
    @Query('branch_id') branchId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    const scoped = this.branchStock.resolveBranch(user, branchId || undefined);
    const date = (v?: string) => {
      if (!v) return undefined;
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? undefined : d;
    };
    const n = limit ? parseInt(limit, 10) : undefined;
    return this.orderStock.list({
      branchIds: scoped ? [scoped] : null,
      from: date(from),
      to: date(to),
      limit: Number.isFinite(n) ? n : undefined,
    });
  }

  @Get(':orderId')
  @Permission('orders', PermissionLevel.VIEW)
  async get(
    @CurrentUser() user: JwtPayload,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    const order = await this.dataSource.getRepository(Order).findOne({
      where: { id: orderId },
      select: { id: true, branchId: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (
      BRANCH_BOUND_ROLES.includes(user.role) &&
      order.branchId &&
      order.branchId !== user.branchId
    )
      throw new ForbiddenException('Order belongs to a different branch');
    return this.orderStock.forOrder(orderId);
  }
}
