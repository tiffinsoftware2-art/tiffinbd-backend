import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';
import { Audit } from '../audit/audit.decorator';
import type { JwtPayload } from '../auth/auth.service';
import {
  CreateInventoryCategoryDto,
  CreateInventoryItemDto,
  CreateInventoryPurchaseDto,
  CreateInventoryTransferDto,
  CreateInventoryUnitDto,
  UpdateInventoryCategoryDto,
  UpdateInventoryItemDto,
  UpdateInventoryPurchaseDto,
  UpdateInventoryTransferDto,
  UpdateInventoryUnitDto,
} from './dto/inventory.dto';
import { InventoryService } from './inventory.service';
import { InventoryExportService } from './inventory-export.service';

// Central inventory: units, the item list and the purchases that add stock.
// Access is set per job title on the Permissions page ('inventory' area).
@Controller('api/v1/inventory')
export class InventoryController {
  constructor(
    private readonly inventory: InventoryService,
    private readonly exporter: InventoryExportService,
  ) {}

  // ── Units ────────────────────────────────────────────────────────────────

  @Get('units')
  @Permission('inventory', PermissionLevel.VIEW)
  findAllUnits() {
    return this.inventory.findAllUnits();
  }

  @Audit('INVENTORY_UNIT_CREATE', 'inventory_unit')
  @Post('units')
  @Permission('inventory', PermissionLevel.EDIT)
  createUnit(@Body() dto: CreateInventoryUnitDto) {
    return this.inventory.createUnit(dto);
  }

  @Audit('INVENTORY_UNIT_UPDATE', 'inventory_unit')
  @Patch('units/:id')
  @Permission('inventory', PermissionLevel.EDIT)
  updateUnit(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInventoryUnitDto,
  ) {
    return this.inventory.updateUnit(id, dto);
  }

  @Audit('INVENTORY_UNIT_DELETE', 'inventory_unit')
  @Delete('units/:id')
  @Permission('inventory', PermissionLevel.EDIT)
  removeUnit(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.removeUnit(id);
  }

  // ── Categories ───────────────────────────────────────────────────────────

  @Get('categories')
  @Permission('inventory', PermissionLevel.VIEW)
  findAllCategories() {
    return this.inventory.findAllCategories();
  }

  @Audit('INVENTORY_CATEGORY_CREATE', 'inventory_category')
  @Post('categories')
  @Permission('inventory', PermissionLevel.EDIT)
  createCategory(@Body() dto: CreateInventoryCategoryDto) {
    return this.inventory.createCategory(dto);
  }

  @Audit('INVENTORY_CATEGORY_UPDATE', 'inventory_category')
  @Patch('categories/:id')
  @Permission('inventory', PermissionLevel.EDIT)
  updateCategory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInventoryCategoryDto,
  ) {
    return this.inventory.updateCategory(id, dto);
  }

  @Audit('INVENTORY_CATEGORY_DELETE', 'inventory_category')
  @Delete('categories/:id')
  @Permission('inventory', PermissionLevel.EDIT)
  removeCategory(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.removeCategory(id);
  }

  // ── Items ────────────────────────────────────────────────────────────────

  @Get('items')
  @Permission('inventory', PermissionLevel.VIEW)
  findAllItems() {
    return this.inventory.findAllItems();
  }

  @Audit('INVENTORY_ITEM_CREATE', 'inventory_item')
  @Post('items')
  @Permission('inventory', PermissionLevel.EDIT)
  createItem(@Body() dto: CreateInventoryItemDto) {
    return this.inventory.createItem(dto);
  }

  // Which batches a transfer would take from, and what they cost (FIFO).
  @Get('items/:id/fifo-preview')
  @Permission('inventory', PermissionLevel.VIEW)
  previewTransfer(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('quantities') quantities?: string,
  ) {
    const qs = (quantities ?? '')
      .split(',')
      .map((v) => Number(v))
      .filter((v) => Number.isFinite(v) && v > 0)
      .slice(0, 100);
    return this.inventory.previewTransfer(id, qs);
  }

  @Audit('INVENTORY_ITEM_UPDATE', 'inventory_item')
  @Patch('items/:id')
  @Permission('inventory', PermissionLevel.EDIT)
  updateItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInventoryItemDto,
  ) {
    return this.inventory.updateItem(id, dto);
  }

  @Audit('INVENTORY_ITEM_DELETE', 'inventory_item')
  @Delete('items/:id')
  @Permission('inventory', PermissionLevel.EDIT)
  removeItem(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.removeItem(id);
  }

  // ── Purchases ────────────────────────────────────────────────────────────

  // The purchases list as an Excel (xlsx) or PDF download. Dates are Dhaka
  // calendar days (YYYY-MM-DD).
  @Get('purchases/export')
  @Permission('inventory', PermissionLevel.VIEW)
  async exportPurchases(
    @Res() res: Response,
    @Query('format') format?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('item_id') itemId?: string,
    @Query('category_id') categoryId?: string,
    @Query('bought_by') boughtBy?: string,
    @Query('invoice') invoice?: string,
  ) {
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if ((from && !day.test(from)) || (to && !day.test(to)))
      throw new BadRequestException('Dates must look like 2026-12-14.');
    const file = await this.exporter.purchases({
      format: format === 'pdf' ? 'pdf' : 'xlsx',
      from: from ? new Date(`${from}T00:00:00+06:00`) : undefined,
      to: to ? new Date(`${to}T23:59:59.999+06:00`) : undefined,
      itemId: itemId || undefined,
      categoryId: categoryId || undefined,
      boughtBy: boughtBy || undefined,
      invoice: invoice || undefined,
    });
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.end(file.buffer);
  }

  @Get('purchases')
  @Permission('inventory', PermissionLevel.VIEW)
  findPurchases(
    @Query('item_id') itemId?: string,
    @Query('limit') limit?: string,
    @Query('include_outlets') includeOutlets?: string,
    @Query('invoice') invoice?: string,
  ) {
    const n = limit ? parseInt(limit, 10) : undefined;
    return this.inventory.findPurchases({
      itemId: itemId || undefined,
      limit: Number.isFinite(n) ? n : undefined,
      includeOutlets: includeOutlets === '1' || includeOutlets === 'true',
      invoice: invoice || undefined,
    });
  }

  @Audit('INVENTORY_PURCHASE_CREATE', 'inventory_purchase')
  @Post('purchases')
  @Permission('inventory', PermissionLevel.EDIT)
  createPurchase(
    @Body() dto: CreateInventoryPurchaseDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.inventory.createPurchase(dto, user?.sub ?? null);
  }

  @Audit('INVENTORY_PURCHASE_UPDATE', 'inventory_purchase')
  @Patch('purchases/:id')
  @Permission('inventory', PermissionLevel.EDIT)
  updatePurchase(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInventoryPurchaseDto,
  ) {
    return this.inventory.updatePurchase(id, dto);
  }

  @Audit('INVENTORY_PURCHASE_DELETE', 'inventory_purchase')
  @Delete('purchases/:id')
  @Permission('inventory', PermissionLevel.EDIT)
  removePurchase(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.removePurchase(id);
  }

  // ── Transfers (central → outlet) ─────────────────────────────────────────

  // Active branches, for the "send to outlet" picker.
  @Get('branches')
  @Permission('inventory_transfers', PermissionLevel.VIEW)
  listBranches() {
    return this.inventory.listBranches();
  }

  @Get('transfers')
  @Permission('inventory_transfers', PermissionLevel.VIEW)
  findTransfers(
    @Query('item_id') itemId?: string,
    @Query('branch_id') branchId?: string,
    @Query('limit') limit?: string,
  ) {
    const n = limit ? parseInt(limit, 10) : undefined;
    return this.inventory.findTransfers({
      itemId: itemId || undefined,
      branchId: branchId || undefined,
      limit: Number.isFinite(n) ? n : undefined,
    });
  }

  @Audit('INVENTORY_TRANSFER_CREATE', 'inventory_transfer')
  @Post('transfers')
  @Permission('inventory_transfers', PermissionLevel.EDIT)
  createTransfers(
    @Body() dto: CreateInventoryTransferDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.inventory.createTransfers(dto, user?.sub ?? null);
  }

  @Audit('INVENTORY_TRANSFER_UPDATE', 'inventory_transfer')
  @Patch('transfers/:id')
  @Permission('inventory_transfers', PermissionLevel.EDIT)
  updateTransfer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInventoryTransferDto,
  ) {
    return this.inventory.updateTransfer(id, dto);
  }

  @Audit('INVENTORY_TRANSFER_DELETE', 'inventory_transfer')
  @Delete('transfers/:id')
  @Permission('inventory_transfers', PermissionLevel.EDIT)
  removeTransfer(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.removeTransfer(id);
  }

  // What each outlet has received, per item.
  @Get('branch-stock')
  @Permission('inventory_transfers', PermissionLevel.VIEW)
  branchStock(@Query('branch_id') branchId?: string) {
    return this.inventory.branchStock({ branchId: branchId || undefined });
  }
}
