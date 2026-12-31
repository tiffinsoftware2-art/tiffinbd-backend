import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { Branch } from '../branches/entities/branch.entity';
import {
  defaultInvoiceNo,
  dhakaShiftExpr,
  toDhakaDateStr,
} from '../../common/utils/dhaka-time';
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
import { InventoryItem } from './entities/inventory-item.entity';
import { InventoryPurchase } from './entities/inventory-purchase.entity';
import { InventoryTransfer } from './entities/inventory-transfer.entity';
import { InventoryUnit } from './entities/inventory-unit.entity';
import { InventoryCategory } from './entities/inventory-category.entity';
import { BranchStockService } from './branch-stock.service';
import { PurchaseDeleteService } from './purchase-delete.service';
import { PurchasePriceService } from './purchase-price.service';
import { BranchStock } from './entities/branch-stock.entity';
import { itemDefaultQty, unitCosts } from './unit-cost.util';
import { StockPlace, StockResetLine } from './entities/stock-reset.entities';
import { centralQueue, fifoBreakdown, fifoCost, fifoWorth, noResetSince } from './fifo.util';
import { resetShare, type StockIn, type StockOut } from './purchase-reset.util';
import { BranchTransfer } from './entities/branch-transfer.entity';
import { CoreItemIngredient } from '../core-items/entities/core-item-ingredient.entity';
import {
  KitchenReceipt,
  KitchenRecipeLine,
  KitchenStock,
} from './entities/kitchen.entities';
import {
  BranchStockMovement,
  BranchStockMovementType,
} from './entities/branch-stock-movement.entity';

export interface InventoryUnitView {
  id: string;
  name: string;
  default_quantity: number;
  item_count: number;
  created_at: Date;
  updated_at: Date;
}

export interface InventoryCategoryView {
  id: string;
  name: string;
  item_count: number;
  created_at: Date;
  updated_at: Date;
}

export interface InventoryItemView {
  id: string;
  code: string;
  name: string;
  unit_id: string;
  unit: string;
  // null = an item from before categories existed.
  category_id: string | null;
  category: string | null;
  // The item's own default quantity, else the unit's.
  default_quantity: number;
  // true = typed for this item; false = follows the unit.
  default_quantity_custom: boolean;
  // Optional second unit: 1 `unit` = alt_per_base `alt_unit`.
  alt_unit_id: string | null;
  alt_unit: string | null;
  alt_per_base: number | null;
  // Price for default_quantity.
  default_price: number;
  is_active: boolean;
  // Central stock: purchased − sent to outlets.
  stock: number;
  purchased: number;
  sent: number;
  // What all branches have on hand now (their own branch_stock).
  in_branches: number;
  // What the Central Kitchen has on hand now.
  in_kitchen: number;
  // RAW (bought) or FINAL (made in the Central Kitchen).
  kind: 'RAW' | 'FINAL';
  yield_quantity: number | null;
  // Central store reorder level / quantity (ROL / ROQ).
  reorder_level: number | null;
  reorder_quantity: number | null;
  unit_cost: number;
  worth_central: number;
  worth_kitchen: number;
  worth_branches: number;
  // What the total available is worth.
  worth: number;
  // Central + Central Kitchen + all branches: stock the business still has.
  // Only goes down when a branch uses it.
  total_available: number;
  // Each branch's stock of this item (branches that have some or had some).
  branches: { branch_id: string; branch_name: string; quantity: number }[];
  // Sum of all central purchase totals.
  total_spent: number;
  // Sum of what outlets paid for their own purchases.
  outlet_spent: number;
  purchase_count: number;
  transfer_count: number;
  last_purchased_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface InventoryPurchaseView {
  id: string;
  item_id: string;
  item_name: string;
  unit: string;
  quantity: number;
  total_price: number;
  invoice_no: string;
  note: string | null;
  purchased_at: Date;
  created_by: string | null;
  created_at: Date;
  // Who bought it: null = the central store, else the outlet (read-only here;
  // outlet purchases are managed on Branch Stock).
  bought_by_branch_id: string | null;
  bought_by: string;
}

export interface InventoryTransferView {
  id: string;
  item_id: string;
  item_name: string;
  branch_id: string;
  branch_name: string;
  unit: string;
  quantity: number;
  // What it was worth when sent (quantity × price per unit). null = before
  // prices were recorded.
  total_value: number | null;
  note: string | null;
  transferred_at: Date;
  created_by: string | null;
  created_at: Date;
}

export interface BranchStockRow {
  branch_id: string;
  branch_name: string;
  item_id: string;
  item_name: string;
  unit: string;
  // What the outlet has on hand now (its own branch_stock).
  quantity: number;
  // Everything received from central.
  received: number;
  transfer_count: number;
  last_received_at: Date | null;
  updated_at: Date;
}

// mysql2 returns DECIMAL columns as strings.
const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const money = (v: number): number => Math.round(v * 100) / 100;
// Quantities have 3 decimals; compare them as whole thousandths so float
// noise can never let 0.1 + 0.2 slip past a stock check.
const milli = (v: number): number => Math.round(v * 1000);
// Names are compared and stored trimmed, with runs of spaces collapsed, so
// "Boiled  egg " and "boiled egg" count as the same name.
const cleanName = (v: string): string => v.trim().replace(/\s+/g, ' ');
// MySQL duplicate-key error (the unique name index caught a clash that slipped
// past the check, e.g. two people adding the same name at once).
const isDuplicate = (e: unknown): boolean =>
  (e as { code?: string } | null)?.code === 'ER_DUP_ENTRY';
const qtyText = (v: number): string =>
  Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 });

@Injectable()
export class InventoryService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(InventoryUnit)
    private readonly units: Repository<InventoryUnit>,
    @InjectRepository(InventoryCategory)
    private readonly categories: Repository<InventoryCategory>,
    @InjectRepository(InventoryItem)
    private readonly items: Repository<InventoryItem>,
    @InjectRepository(InventoryPurchase)
    private readonly purchases: Repository<InventoryPurchase>,
    @InjectRepository(InventoryTransfer)
    private readonly transfers: Repository<InventoryTransfer>,
    @InjectRepository(Branch)
    private readonly branches: Repository<Branch>,
    private readonly stock: BranchStockService,
    private readonly history: PurchaseDeleteService,
    private readonly prices: PurchasePriceService,
  ) {}

  // ── Units ────────────────────────────────────────────────────────────────

  async findAllUnits(): Promise<InventoryUnitView[]> {
    const rows = await this.units.find({ order: { name: 'ASC' } });
    const counts: { unit_id: string; cnt: string }[] = await this.items
      .createQueryBuilder('i')
      .select('i.unit_id', 'unit_id')
      .addSelect('COUNT(*)', 'cnt')
      .groupBy('i.unit_id')
      .getRawMany();
    const byUnit = new Map(counts.map((c) => [c.unit_id, num(c.cnt)]));
    return rows.map((u) => ({
      id: u.id,
      name: u.name,
      default_quantity: num(u.default_quantity),
      item_count: byUnit.get(u.id) ?? 0,
      created_at: u.created_at,
      updated_at: u.updated_at,
    }));
  }

  async getUnitOrFail(id: string): Promise<InventoryUnit> {
    const unit = await this.units.findOneBy({ id });
    if (!unit) throw new NotFoundException(`Unit ${id} not found`);
    return unit;
  }

  async createUnit(dto: CreateInventoryUnitDto): Promise<InventoryUnit> {
    const name = cleanName(dto.name);
    await this.assertUnitNameFree(name);
    return this.units.save(
      this.units.create({ name, default_quantity: dto.default_quantity }),
    );
  }

  // Changing default_quantity here changes it for every item in this unit.
  async updateUnit(
    id: string,
    dto: UpdateInventoryUnitDto,
  ): Promise<InventoryUnit> {
    const unit = await this.getUnitOrFail(id);
    if (dto.name !== undefined) {
      const name = cleanName(dto.name);
      if (name.toLowerCase() !== unit.name.toLowerCase())
        await this.assertUnitNameFree(name);
      unit.name = name;
    }
    if (dto.default_quantity !== undefined)
      unit.default_quantity = dto.default_quantity;
    return this.units.save(unit);
  }

  async removeUnit(id: string): Promise<{ deleted: true }> {
    const unit = await this.getUnitOrFail(id);
    const used =
      (await this.items.countBy({ unit_id: id })) +
      (await this.items.countBy({ alt_unit_id: id }));
    if (used > 0) {
      throw new ConflictException(
        `"${unit.name}" is used by ${used} item(s) and cannot be deleted. Move those items to another unit first.`,
      );
    }
    await this.units.remove(unit);
    return { deleted: true };
  }

  private async assertUnitNameFree(name: string): Promise<void> {
    const clash = await this.units
      .createQueryBuilder('u')
      .where('LOWER(u.name) = LOWER(:name)', { name })
      .getOne();
    if (clash)
      throw new ConflictException(
        `A unit named "${clash.name}" already exists`,
      );
  }

  // ── Categories ───────────────────────────────────────────────────────────

  async findAllCategories(): Promise<InventoryCategoryView[]> {
    const rows = await this.categories.find({ order: { name: 'ASC' } });
    const counts: { category_id: string; cnt: string }[] = await this.items
      .createQueryBuilder('i')
      .select('i.category_id', 'category_id')
      .addSelect('COUNT(*)', 'cnt')
      .where('i.category_id IS NOT NULL')
      .groupBy('i.category_id')
      .getRawMany();
    const byCat = new Map(counts.map((c) => [c.category_id, num(c.cnt)]));
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      item_count: byCat.get(c.id) ?? 0,
      created_at: c.created_at,
      updated_at: c.updated_at,
    }));
  }

  async getCategoryOrFail(id: string): Promise<InventoryCategory> {
    const cat = await this.categories.findOneBy({ id });
    if (!cat) throw new NotFoundException(`Category ${id} not found`);
    return cat;
  }

  async createCategory(
    dto: CreateInventoryCategoryDto,
  ): Promise<InventoryCategory> {
    const name = cleanName(dto.name);
    await this.assertCategoryNameFree(name);
    return this.saveCategory(this.categories.create({ name }));
  }

  async updateCategory(
    id: string,
    dto: UpdateInventoryCategoryDto,
  ): Promise<InventoryCategory> {
    const cat = await this.getCategoryOrFail(id);
    if (dto.name !== undefined) {
      const name = cleanName(dto.name);
      if (name.toLowerCase() !== cat.name.toLowerCase())
        await this.assertCategoryNameFree(name);
      cat.name = name;
    }
    return this.saveCategory(cat);
  }

  async removeCategory(id: string): Promise<{ deleted: true }> {
    const cat = await this.getCategoryOrFail(id);
    const used = await this.items.countBy({ category_id: id });
    if (used > 0) {
      throw new ConflictException(
        `"${cat.name}" has ${used} item(s) and cannot be deleted. Move those items to another category first.`,
      );
    }
    await this.categories.remove(cat);
    return { deleted: true };
  }

  private async saveCategory(
    cat: InventoryCategory,
  ): Promise<InventoryCategory> {
    try {
      return await this.categories.save(cat);
    } catch (e) {
      if (isDuplicate(e))
        throw new ConflictException(
          `A category named "${cat.name}" already exists`,
        );
      throw e;
    }
  }

  private async assertCategoryNameFree(name: string): Promise<void> {
    const clash = await this.categories
      .createQueryBuilder('c')
      .where('LOWER(c.name) = LOWER(:name)', { name })
      .getOne();
    if (clash)
      throw new ConflictException(
        `A category named "${clash.name}" already exists`,
      );
  }

  // ── Items ────────────────────────────────────────────────────────────────

  async findAllItems(): Promise<InventoryItemView[]> {
    const rows = await this.items.find({
      relations: { unit: true, category: true, alt_unit: true },
      order: { name: 'ASC' },
    });
    const bought: {
      item_id: string;
      qty: string | null;
      spent: string | null;
      cnt: string;
      last: Date | null;
    }[] = await this.purchases
      .createQueryBuilder('p')
      .select('p.item_id', 'item_id')
      .addSelect('SUM(p.quantity)', 'qty')
      .addSelect('SUM(p.total_price)', 'spent')
      .addSelect('COUNT(*)', 'cnt')
      .addSelect('MAX(p.purchased_at)', 'last')
      .groupBy('p.item_id')
      .getRawMany();
    const sentRows: { item_id: string; qty: string | null; cnt: string }[] =
      await this.transfers
        .createQueryBuilder('t')
        .select('t.item_id', 'item_id')
        .addSelect('SUM(t.quantity)', 'qty')
        .addSelect('COUNT(*)', 'cnt')
        .groupBy('t.item_id')
        .getRawMany();
    const kitchenSent: { item_id: string; qty: string | null }[] =
      await this.dataSource
        .getRepository(KitchenReceipt)
        .createQueryBuilder('k')
        .select('k.item_id', 'item_id')
        .addSelect('SUM(k.quantity)', 'qty')
        .groupBy('k.item_id')
        .getRawMany();
    const kitchenSentBy = new Map(
      kitchenSent.map((k) => [k.item_id, num(k.qty)]),
    );
    // Central stock changed by Stock Resets (set to zero / taken back).
    const resetRows: { item_id: string; qty: string }[] = await this.dataSource
      .getRepository(StockResetLine)
      .createQueryBuilder('l')
      .select('l.item_id', 'item_id')
      .addSelect('SUM(l.quantity)', 'qty')
      .where('l.place = :place AND l.active = 1', {
        place: StockPlace.CENTRAL,
      })
      .groupBy('l.item_id')
      .getRawMany();
    const resetBy = new Map(resetRows.map((r) => [r.item_id, num(r.qty)]));
    const kitchenRows = await this.dataSource
      .getRepository(KitchenStock)
      .find();
    const kitchenBy = new Map(
      kitchenRows.map((k) => [k.item_id, num(k.quantity)]),
    );
    const branchRows = await this.dataSource
      .getRepository(BranchStock)
      .createQueryBuilder('s')
      .innerJoinAndSelect('s.branch', 'b')
      .orderBy('b.name', 'ASC')
      .getMany();
    const boughtBy = new Map(bought.map((b) => [b.item_id, b]));
    const sentBy = new Map(sentRows.map((s) => [s.item_id, s]));
    const branchesBy = new Map<
      string,
      { branch_id: string; branch_name: string; quantity: number }[]
    >();
    for (const r of branchRows) {
      const list = branchesBy.get(r.item_id) ?? [];
      list.push({
        branch_id: r.branch_id,
        branch_name: r.branch?.name ?? '',
        quantity: num(r.quantity),
      });
      branchesBy.set(r.item_id, list);
    }
    const costs = await unitCosts(this.dataSource.manager);
    const fifo = await fifoWorth(this.dataSource.manager);
    // What outlets paid for their own purchases, per item.
    const outletSpentRows: { item_id: string; spent: string | null }[] =
      await this.dataSource
        .getRepository(BranchStockMovement)
        .createQueryBuilder('mv')
        .select('mv.item_id', 'item_id')
        .addSelect('SUM(mv.total_price)', 'spent')
        .where('mv.type = :t', { t: BranchStockMovementType.PURCHASE })
        .groupBy('mv.item_id')
        .getRawMany();
    const outletSpent = new Map(
      outletSpentRows.map((r) => [r.item_id, num(r.spent)]),
    );
    return rows.map((i) => {
      const b = boughtBy.get(i.id);
      const s = sentBy.get(i.id);
      const purchased = num(b?.qty);
      // To outlets and to the Central Kitchen.
      const sent = num(s?.qty) + (kitchenSentBy.get(i.id) ?? 0);
      const inKitchen = kitchenBy.get(i.id) ?? 0;
      const central =
        milli(purchased - sent + (resetBy.get(i.id) ?? 0)) / 1000;
      const perBranch = branchesBy.get(i.id) ?? [];
      const inBranches =
        milli(perBranch.reduce((sum, r) => sum + r.quantity, 0)) / 1000;
      const unitAvg = costs.get(i.id) ?? 0;
      const wCentral = this.centralWorth(central, fifo.central.get(i.id), unitAvg);
      const wKitchen = fifo.kitchen.has(i.id)
        ? money(fifo.kitchen.get(i.id)!)
        : money(inKitchen * unitAvg);
      const wBranches = money(
        perBranch.reduce(
          (sum, r) =>
            sum + (fifo.branch.get(`${r.branch_id}:${i.id}`) ?? r.quantity * unitAvg),
          0,
        ),
      );
      return {
        id: i.id,
        code: i.code,
        name: i.name,
        unit_id: i.unit_id,
        unit: i.unit?.name ?? '',
        category_id: i.category_id,
        category: i.category?.name ?? null,
        default_quantity: itemDefaultQty(i),
        default_quantity_custom: i.default_quantity !== null,
        alt_unit_id: i.alt_unit_id,
        alt_unit: i.alt_unit?.name ?? null,
        alt_per_base: i.alt_per_base === null ? null : num(i.alt_per_base),
        default_price: num(i.default_price),
        is_active: i.is_active,
        stock: central,
        purchased,
        sent,
        in_branches: inBranches,
        in_kitchen: inKitchen,
        total_available: milli(central + inKitchen + inBranches) / 1000,
        kind: i.kind,
        yield_quantity:
          i.yield_quantity === null ? null : num(i.yield_quantity),
        reorder_level: i.reorder_level === null ? null : num(i.reorder_level),
        reorder_quantity:
          i.reorder_quantity === null ? null : num(i.reorder_quantity),
        // Money (FIFO): what is left is worth what it was bought for. The
        // unit cost is the price of the next unit to be used.
        unit_cost: money(fifo.nextCentral.get(i.id) ?? unitAvg),
        worth_central: wCentral,
        worth_kitchen: wKitchen,
        worth_branches: wBranches,
        worth: money(wCentral + wKitchen + wBranches),
        branches: perBranch,
        total_spent: num(b?.spent),
        outlet_spent: money(outletSpent.get(i.id) ?? 0),
        purchase_count: num(b?.cnt),
        transfer_count: num(s?.cnt),
        last_purchased_at: b?.last ?? null,
        created_at: i.created_at,
        updated_at: i.updated_at,
      };
    });
  }

  // For the "Send to outlets" form: which batches each outlet line would take
  // from (oldest first) and what it costs. Nothing is saved.
  async previewTransfer(itemId: string, quantities: number[]) {
    const item = await this.getItemOrFail(itemId);
    const q = await centralQueue(this.dataSource.manager, itemId);
    let used = q.consumed;
    const lines = quantities.map((qty) => {
      const batches = fifoBreakdown(q.layers, used, qty, q.fallback);
      used += qty;
      return {
        quantity: qty,
        cost: money(batches.reduce((s, b) => s + b.cost, 0)),
        batches,
      };
    });
    return {
      item_id: item.id,
      unit: item.unit?.name ?? '',
      total_cost: money(lines.reduce((s, l) => s + l.cost, 0)),
      lines,
    };
  }

  // Central stock value: the FIFO value of the layers left; stock the
  // purchases don't explain (older data) is valued at the average price.
  private centralWorth(
    qty: number,
    fifoValue: number | undefined,
    fallback: number,
  ): number {
    if (fifoValue === undefined) return money(Math.max(qty, 0) * fallback);
    return money(fifoValue);
  }

  async getItemOrFail(id: string): Promise<InventoryItem> {
    const item = await this.items.findOne({
      where: { id },
      relations: { unit: true },
    });
    if (!item) throw new NotFoundException(`Inventory item ${id} not found`);
    return item;
  }

  async createItem(dto: CreateInventoryItemDto): Promise<InventoryItem> {
    const name = cleanName(dto.name);
    await this.assertItemNameFree(name);
    await this.getUnitOrFail(dto.unit_id);
    await this.getCategoryOrFail(dto.category_id);
    let code: string;
    if (dto.code?.trim()) {
      code = dto.code.trim().toUpperCase();
      await this.assertItemCodeFree(code);
    } else code = await this.nextItemCode();
    const alt = await this.checkSecondUnit(
      dto.unit_id,
      dto.alt_unit_id ?? null,
      dto.alt_per_base ?? null,
    );
    return this.saveItem(
      this.items.create({
        code,
        alt_unit_id: alt.alt_unit_id,
        alt_per_base: alt.alt_per_base,
        name,
        unit_id: dto.unit_id,
        category_id: dto.category_id,
        default_quantity: dto.default_quantity ?? null,
        default_price: dto.default_price ?? 0,
        is_active: dto.is_active ?? true,
      }),
    );
  }

  async updateItem(
    id: string,
    dto: UpdateInventoryItemDto,
  ): Promise<InventoryItem> {
    const item = await this.getItemOrFail(id);
    if (dto.name !== undefined) {
      const name = cleanName(dto.name);
      if (name.toLowerCase() !== item.name.toLowerCase())
        await this.assertItemNameFree(name);
      item.name = name;
    }
    if (dto.code !== undefined) {
      const code = dto.code.trim().toUpperCase();
      if (code !== item.code) {
        await this.assertItemCodeFree(code);
        item.code = code;
      }
    }
    if (dto.unit_id !== undefined && dto.unit_id !== item.unit_id) {
      // Recorded quantities are plain numbers in the item's unit; switching
      // unit later (gm → kg) would silently change what they mean.
      if (await this.hasHistory(id))
        throw new ConflictException(
          `"${item.name}" already has stock records in ${item.unit.name}, so its unit can't be changed. Add a new item in the other unit instead.`,
        );
      item.unit = await this.getUnitOrFail(dto.unit_id);
      item.unit_id = dto.unit_id;
    }
    if (dto.category_id !== undefined && dto.category_id !== item.category_id) {
      item.category = await this.getCategoryOrFail(dto.category_id);
      item.category_id = dto.category_id;
    }
    if (dto.alt_unit_id !== undefined || dto.alt_per_base !== undefined) {
      const alt = await this.checkSecondUnit(
        item.unit_id,
        dto.alt_unit_id !== undefined ? dto.alt_unit_id : item.alt_unit_id,
        dto.alt_per_base !== undefined
          ? dto.alt_per_base
          : item.alt_per_base === null
            ? null
            : num(item.alt_per_base),
      );
      item.alt_unit_id = alt.alt_unit_id;
      item.alt_per_base = alt.alt_per_base;
    }
    if (dto.default_quantity !== undefined)
      item.default_quantity = dto.default_quantity;
    if (dto.default_price !== undefined) item.default_price = dto.default_price;
    if (dto.is_active !== undefined) item.is_active = dto.is_active;
    if (dto.reorder_level !== undefined) item.reorder_level = dto.reorder_level;
    if (dto.reorder_quantity !== undefined)
      item.reorder_quantity = dto.reorder_quantity;
    return this.saveItem(item);
  }

  // Only an item with no purchases (and so no transfers) can be deleted;
  // otherwise its history would be lost. Such an item should be deactivated.
  async removeItem(id: string): Promise<{ deleted: true }> {
    const item = await this.getItemOrFail(id);
    const used =
      (await this.purchases.countBy({ item_id: id })) +
      (await this.transfers.countBy({ item_id: id })) +
      (await this.dataSource
        .getRepository(BranchStockMovement)
        .countBy({ item_id: id })) +
      (await this.dataSource
        .getRepository(StockResetLine)
        .countBy({ item_id: id }));
    const inRecipes = await this.dataSource
      .getRepository(CoreItemIngredient)
      .countBy({ item_id: id });
    if (inRecipes > 0) {
      throw new ConflictException(
        `"${item.name}" is used in ${inRecipes} core item recipe(s) and cannot be deleted. Remove it from those recipes first, or deactivate it.`,
      );
    }
    const kitchenUses: number[] = await Promise.all([
      this.dataSource.getRepository(KitchenReceipt).countBy({ item_id: id }),
      this.dataSource.getRepository(KitchenStock).countBy({ item_id: id }),
      this.dataSource
        .getRepository(KitchenRecipeLine)
        .countBy({ raw_item_id: id }),
      this.dataSource.getRepository(BranchTransfer).countBy({ item_id: id }),
    ]);
    if (kitchenUses.some((n) => n > 0)) {
      throw new ConflictException(
        `"${item.name}" is used by the Central Kitchen and cannot be deleted. Deactivate it instead.`,
      );
    }
    if (used > 0) {
      throw new ConflictException(
        `"${item.name}" has purchase or transfer history and cannot be deleted. Deactivate it instead.`,
      );
    }
    await this.items.remove(item);
    return { deleted: true };
  }

  // Has the item been bought, sent, moved, made or used anywhere?
  private async hasHistory(itemId: string): Promise<boolean> {
    const counts = await Promise.all([
      this.purchases.countBy({ item_id: itemId }),
      this.transfers.countBy({ item_id: itemId }),
      this.dataSource
        .getRepository(BranchStockMovement)
        .countBy({ item_id: itemId }),
      this.dataSource
        .getRepository(KitchenReceipt)
        .countBy({ item_id: itemId }),
      this.dataSource.getRepository(KitchenStock).countBy({ item_id: itemId }),
      this.dataSource
        .getRepository(BranchTransfer)
        .countBy({ item_id: itemId }),
      this.dataSource
        .getRepository(StockResetLine)
        .countBy({ item_id: itemId }),
    ]);
    return counts.some((n) => n > 0);
  }

  private async saveItem(item: InventoryItem): Promise<InventoryItem> {
    try {
      return await this.items.save(item);
    } catch (e) {
      if (isDuplicate(e))
        throw new ConflictException(
          String((e as { message?: string }).message ?? '').includes('code')
            ? `The code ${item.code} is already used by another item`
            : `An item named "${item.name}" already exists`,
        );
      throw e;
    }
  }

  // A second unit needs a conversion, and must differ from the item's unit.
  // Both null = no second unit.
  private async checkSecondUnit(
    unitId: string,
    altUnitId: string | null,
    perBase: number | null,
  ): Promise<{ alt_unit_id: string | null; alt_per_base: number | null }> {
    if (!altUnitId) return { alt_unit_id: null, alt_per_base: null };
    if (altUnitId === unitId)
      throw new BadRequestException(
        'The second unit must be different from the item’s own unit.',
      );
    await this.getUnitOrFail(altUnitId);
    if (perBase === null || !(perBase > 0))
      throw new BadRequestException(
        'Enter how many of the second unit make one of the item’s unit (e.g. 1 pcs = 57 gm).',
      );
    return { alt_unit_id: altUnitId, alt_per_base: perBase };
  }

  private async assertItemCodeFree(code: string): Promise<void> {
    const clash = await this.items.findOne({ where: { code } });
    if (clash)
      throw new ConflictException(
        `The code ${code} is already used by "${clash.name}"`,
      );
  }

  // Next free T-#### number (after the highest one in use). Also used by the
  // Central Kitchen when it adds a final product.
  async nextItemCode(m?: EntityManager): Promise<string> {
    const [row]: { n: string | null }[] = await (m ?? this.items.manager).query(
      "SELECT MAX(CAST(SUBSTRING(code, 3) AS UNSIGNED)) AS n FROM inventory_items WHERE code REGEXP '^T-[0-9]+$'",
    );
    return `T-${String(Number(row?.n ?? 0) + 1).padStart(4, '0')}`;
  }

  private async assertItemNameFree(name: string): Promise<void> {
    const clash = await this.items
      .createQueryBuilder('i')
      .where('LOWER(i.name) = LOWER(:name)', { name })
      .getOne();
    if (clash)
      throw new ConflictException(
        `An item named "${clash.name}" already exists`,
      );
  }

  // ── Stock helpers ────────────────────────────────────────────────────────

  // Locks the item row for the rest of the transaction, so two people sending
  // or editing the same item at once cannot both pass the stock check.
  async lockItem(m: EntityManager, itemId: string): Promise<InventoryItem> {
    const item = await m
      .getRepository(InventoryItem)
      .createQueryBuilder('i')
      .setLock('pessimistic_write')
      .where('i.id = :itemId', { itemId })
      .getOne();
    if (!item)
      throw new NotFoundException(`Inventory item ${itemId} not found`);
    item.unit = await m
      .getRepository(InventoryUnit)
      .findOneByOrFail({ id: item.unit_id });
    return item;
  }

  // Purchased and sent quantity of one item, optionally leaving one purchase
  // or one transfer out (the one being edited). Stock Resets count too: set to
  // zero is gone from central like stock sent out; taken back came in again.
  async stockParts(
    m: EntityManager,
    itemId: string,
    skip: { purchaseId?: string; transferId?: string; receiptId?: string } = {},
  ): Promise<{ purchased: number; sent: number }> {
    const pq = m
      .getRepository(InventoryPurchase)
      .createQueryBuilder('p')
      .select('COALESCE(SUM(p.quantity), 0)', 'qty')
      .where('p.item_id = :itemId', { itemId });
    if (skip.purchaseId) pq.andWhere('p.id <> :pid', { pid: skip.purchaseId });
    const tq = m
      .getRepository(InventoryTransfer)
      .createQueryBuilder('t')
      .select('COALESCE(SUM(t.quantity), 0)', 'qty')
      .where('t.item_id = :itemId', { itemId });
    if (skip.transferId) tq.andWhere('t.id <> :tid', { tid: skip.transferId });
    // Raw materials sent to the Central Kitchen also leave central's own stock.
    const kq = m
      .getRepository(KitchenReceipt)
      .createQueryBuilder('k')
      .select('COALESCE(SUM(k.quantity), 0)', 'qty')
      .where('k.item_id = :itemId', { itemId });
    if (skip.receiptId) kq.andWhere('k.id <> :kid', { kid: skip.receiptId });
    const rq = m
      .getRepository(StockResetLine)
      .createQueryBuilder('l')
      .select('COALESCE(SUM(GREATEST(l.quantity, 0)), 0)', 'back')
      .addSelect('COALESCE(SUM(GREATEST(-l.quantity, 0)), 0)', 'gone')
      .where('l.item_id = :itemId AND l.place = :place AND l.active = 1', {
        itemId,
        place: StockPlace.CENTRAL,
      });
    const [p, t, k, r] = await Promise.all([
      pq.getRawOne<{ qty: string }>(),
      tq.getRawOne<{ qty: string }>(),
      kq.getRawOne<{ qty: string }>(),
      rq.getRawOne<{ back: string; gone: string }>(),
    ]);
    return {
      purchased: num(p?.qty) + num(r?.back),
      sent: num(t?.qty) + num(k?.qty) + num(r?.gone),
    };
  }

  // ── Purchases ────────────────────────────────────────────────────────────

  async findPurchases(opts: {
    itemId?: string;
    limit?: number;
    // Also list outlets' own purchases (from Branch Stock), read-only.
    includeOutlets?: boolean;
    // Invoice no. search (partial match).
    invoice?: string;
    // Only purchases made in this period (inclusive).
    from?: Date;
    to?: Date;
    // Raises the usual 500-row cap (used by the Excel / PDF export).
    maxLimit?: number;
  }): Promise<InventoryPurchaseView[]> {
    const limit = Math.min(
      Math.max(opts.limit ?? 200, 1),
      opts.maxLimit ?? 500,
    );
    const qb = this.purchases
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.item', 'item')
      .orderBy('p.purchased_at', 'DESC')
      .addOrderBy('p.created_at', 'DESC')
      .take(limit);
    if (opts.itemId) qb.where('p.item_id = :itemId', { itemId: opts.itemId });
    if (opts.from)
      qb.andWhere('p.purchased_at >= :pf', { pf: opts.from });
    if (opts.to) qb.andWhere('p.purchased_at <= :pt', { pt: opts.to });
    const inv = opts.invoice?.trim();
    if (inv)
      qb.andWhere('p.invoice_no LIKE :inv', { inv: `%${inv}%` });
    const rows = (await qb.getMany()).map((p) => this.purchaseView(p));
    if (!opts.includeOutlets) return rows;
    const oq = this.dataSource
      .getRepository(BranchStockMovement)
      .createQueryBuilder('mv')
      .leftJoinAndSelect('mv.item', 'item')
      .leftJoinAndSelect('mv.branch', 'branch')
      .where('mv.type = :t', { t: BranchStockMovementType.PURCHASE })
      .orderBy('mv.occurred_at', 'DESC')
      .take(limit);
    if (opts.itemId)
      oq.andWhere('mv.item_id = :itemId', { itemId: opts.itemId });
    if (opts.from) oq.andWhere('mv.occurred_at >= :pf', { pf: opts.from });
    if (opts.to) oq.andWhere('mv.occurred_at <= :pt', { pt: opts.to });
    if (inv) oq.andWhere('mv.invoice_no LIKE :inv', { inv: `%${inv}%` });
    const outlet = (await oq.getMany()).map(
      (mv): InventoryPurchaseView => ({
        id: mv.id,
        item_id: mv.item_id,
        item_name: mv.item?.name ?? '',
        unit: mv.unit_name,
        quantity: num(mv.quantity),
        total_price: num(mv.total_price),
        invoice_no: mv.invoice_no ?? defaultInvoiceNo(mv.occurred_at),
        note: mv.note,
        purchased_at: mv.occurred_at,
        created_by: mv.created_by,
        created_at: mv.created_at,
        bought_by_branch_id: mv.branch_id,
        bought_by: mv.branch?.name ?? '',
      }),
    );
    return [...rows, ...outlet]
      .sort(
        (a, b) =>
          new Date(b.purchased_at).getTime() -
          new Date(a.purchased_at).getTime(),
      )
      .slice(0, limit);
  }

  async createPurchase(
    dto: CreateInventoryPurchaseDto,
    userId: string | null,
  ): Promise<InventoryPurchaseView> {
    const item = await this.getItemOrFail(dto.item_id);
    if (!item.is_active) {
      throw new BadRequestException(
        `"${item.name}" is inactive. Activate it before buying more.`,
      );
    }
    if (item.kind === 'FINAL') {
      throw new BadRequestException(
        `"${item.name}" is made in the Central Kitchen and can't be bought.`,
      );
    }
    const defaultQty = itemDefaultQty(item);
    const quantity = dto.quantity ?? defaultQty;
    // Default total: the item's price for its default quantity, scaled to the
    // quantity actually bought.
    const total =
      dto.total_price ??
      money((num(item.default_price) * quantity) / (defaultQty || 1));
    const when = dto.purchased_at ? new Date(dto.purchased_at) : new Date();
    const note = dto.note?.trim() || null;
    const invoiceNo = dto.invoice_no?.trim() || defaultInvoiceNo(when);
    // Buying the same item again on the same (Dhaka) day, on the same invoice,
    // adds to that purchase instead of making a second row.
    const saved = await this.dataSource.transaction(async (m) => {
      const repo = m.getRepository(InventoryPurchase);
      await this.lockItem(m, item.id);
      const existing = await repo
        .createQueryBuilder('p')
        .setLock('pessimistic_write')
        .where('p.item_id = :itemId AND p.unit_name = :unit', {
          itemId: item.id,
          unit: item.unit.name,
        })
        .andWhere(`DATE(${dhakaShiftExpr('p.purchased_at')}) = :day`, {
          day: toDhakaDateStr(when),
        })
        .andWhere('p.invoice_no = :invoiceNo', { invoiceNo })
        // FIFO: a different price is a different layer, never merged.
        .andWhere('ABS(p.total_price / p.quantity - :pu) < 0.005', {
          pu: total / quantity,
        })
        .orderBy('p.created_at', 'ASC')
        .getOne();
      if (existing) {
        existing.quantity = milli(num(existing.quantity) + quantity) / 1000;
        existing.total_price = money(num(existing.total_price) + total);
        if (note && note !== existing.note)
          existing.note = (
            existing.note ? `${existing.note}; ${note}` : note
          ).slice(0, 500);
        return repo.save(existing);
      }
      return repo.save(
        repo.create({
          item_id: item.id,
          quantity,
          unit_name: item.unit.name,
          total_price: total,
          invoice_no: invoiceNo,
          note,
          purchased_at: when,
          created_by: userId,
        }),
      );
    });
    saved.item = item;
    return this.purchaseView(saved);
  }

  // Lowering a purchase's quantity must not leave central stock below what
  // has already been sent to outlets. The first price of a purchase that had
  // none also goes to everything its stock was used for.
  async updatePurchase(
    id: string,
    dto: UpdateInventoryPurchaseDto,
  ): Promise<InventoryPurchaseView> {
    return this.history.whenFree(async (m) => {
      const repo = m.getRepository(InventoryPurchase);
      const p = await repo.findOneBy({ id });
      if (!p) throw new NotFoundException(`Purchase ${id} not found`);
      const item = await this.lockItem(m, p.item_id);
      const firstPrice = num(p.total_price) <= 0 && num(dto.total_price) > 0;
      if (firstPrice) await this.history.lock(m, p.item_id);
      if (dto.quantity !== undefined) {
        const { purchased, sent } = await this.stockParts(m, p.item_id, {
          purchaseId: id,
        });
        if (milli(purchased + dto.quantity) < milli(sent)) {
          throw new BadRequestException(
            `${qtyText(sent)} ${item.unit.name} of "${item.name}" has already left central stock (sent out or reset). ` +
              `This purchase must be at least ${qtyText(Math.max(sent - purchased, 0))} ${item.unit.name}.`,
          );
        }
        p.quantity = dto.quantity;
      }
      if (dto.total_price !== undefined) p.total_price = dto.total_price;
      if (dto.note !== undefined) p.note = dto.note.trim() || null;
      if (dto.purchased_at !== undefined)
        p.purchased_at = new Date(dto.purchased_at);
      if (dto.invoice_no !== undefined)
        p.invoice_no =
          dto.invoice_no.trim() || defaultInvoiceNo(p.purchased_at);
      const saved = await repo.save(p);
      if (firstPrice)
        await this.prices.spread(
          m,
          p.item_id,
          id,
          num(p.total_price) / num(p.quantity),
        );
      saved.item = item;
      return this.purchaseView(saved);
    }, 'The change was not saved');
  }

  // Stock of this purchase that a Stock Reset set to zero is taken out of the
  // reset too, so other stock keeps its number and an undo can't bring back
  // stock whose purchase is gone. Refused only if the stock was sent out.
  async removePurchase(id: string): Promise<{ deleted: true }> {
    const found = await this.purchases.findOneBy({ id });
    if (!found) throw new NotFoundException(`Purchase ${id} not found`);
    return this.dataSource.transaction(async (m) => {
      // Locked before any other read, so everything below is up to date.
      const item = await this.lockItem(m, found.item_id);
      const repo = m.getRepository(InventoryPurchase);
      const p = await repo.findOneBy({ id });
      if (!p) throw new NotFoundException(`Purchase ${id} not found`);
      const share = await this.purchaseResetShare(m, p);
      const wiped = [...share.values()].reduce((s, q) => s + q, 0);
      const parts = await this.stockParts(m, p.item_id, { purchaseId: id });
      const { purchased } = parts;
      const sent = parts.sent - wiped;
      if (milli(purchased) < milli(sent)) {
        throw new BadRequestException(
          `Can't delete: ${qtyText(sent)} ${item.unit.name} of "${item.name}" has already left central stock, ` +
            `and without this purchase only ${qtyText(purchased)} ${item.unit.name} was bought. ` +
            `Delete or reduce what was sent to outlets or the kitchen first.`,
        );
      }
      const lines = m.getRepository(StockResetLine);
      const price = num(p.total_price) / num(p.quantity);
      for (const [lineId, qty] of share) {
        const line = await lines.findOneByOrFail({ id: lineId });
        line.before_quantity =
          milli(num(line.before_quantity) - qty) / 1000;
        line.quantity = milli(num(line.quantity) + qty) / 1000;
        line.value =
          line.quantity === 0
            ? 0
            : Math.max(money(num(line.value) - qty * price), 0);
        await lines.save(line);
      }
      await repo.remove(p);
      return { deleted: true as const };
    });
  }

  // How much of this purchase each Stock Reset set to zero, by reset line.
  private async purchaseResetShare(
    m: EntityManager,
    p: InventoryPurchase,
  ): Promise<Map<string, number>> {
    const ins: { id: string; qty: string }[] = await m.query(
      'SELECT id, qty FROM (' +
        'SELECT id, quantity AS qty, created_at FROM inventory_purchases WHERE item_id = ? ' +
        'UNION ALL SELECT id, quantity AS qty, created_at FROM stock_reset_lines ' +
        "WHERE item_id = ? AND place = 'CENTRAL' AND active = 1 AND quantity > 0" +
        ') x ORDER BY created_at ASC, id ASC',
      [p.item_id, p.item_id],
    );
    const outs: { reset_line_id: string | null; qty: string }[] = await m.query(
      'SELECT reset_line_id, qty FROM (' +
        'SELECT id, NULL AS reset_line_id, quantity AS qty, created_at FROM inventory_transfers WHERE item_id = ? ' +
        'UNION ALL SELECT id, NULL, quantity, created_at FROM kitchen_receipts WHERE item_id = ? ' +
        'UNION ALL SELECT id, id, -quantity, created_at FROM stock_reset_lines ' +
        "WHERE item_id = ? AND place = 'CENTRAL' AND active = 1 AND quantity < 0" +
        ') x ORDER BY created_at ASC, id ASC',
      [p.item_id, p.item_id, p.item_id],
    );
    return resetShare(
      ins.map((r): StockIn => ({ id: r.id, qty: num(r.qty) })),
      outs.map((r): StockOut => ({
        reset_line_id: r.reset_line_id,
        qty: num(r.qty),
      })),
      p.id,
    );
  }

  private purchaseView(p: InventoryPurchase): InventoryPurchaseView {
    return {
      id: p.id,
      item_id: p.item_id,
      item_name: p.item?.name ?? '',
      unit: p.unit_name,
      quantity: num(p.quantity),
      total_price: num(p.total_price),
      invoice_no: p.invoice_no,
      note: p.note,
      purchased_at: p.purchased_at,
      created_by: p.created_by,
      created_at: p.created_at,
      bought_by_branch_id: null,
      bought_by: 'Central',
    };
  }

  // ── Transfers (central → outlet) ─────────────────────────────────────────

  // Outlets that can receive stock: the active branches from Branch
  // Management.
  listBranches(): Promise<Pick<Branch, 'id' | 'name'>[]> {
    return this.branches.find({
      select: { id: true, name: true },
      where: { is_active: true },
      order: { name: 'ASC' },
    });
  }

  async findTransfers(opts: {
    itemId?: string;
    branchId?: string;
    limit?: number;
  }): Promise<InventoryTransferView[]> {
    const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
    const qb = this.transfers
      .createQueryBuilder('t')
      .leftJoinAndSelect('t.item', 'item')
      .leftJoinAndSelect('t.branch', 'branch')
      .orderBy('t.transferred_at', 'DESC')
      .addOrderBy('t.created_at', 'DESC')
      .take(limit);
    if (opts.itemId)
      qb.andWhere('t.item_id = :itemId', { itemId: opts.itemId });
    if (opts.branchId)
      qb.andWhere('t.branch_id = :branchId', { branchId: opts.branchId });
    const rows = await qb.getMany();
    return rows.map((t) => this.transferView(t));
  }

  // One item to one or more outlets, all or nothing: if the total is more
  // than central stock, nothing is sent.
  async createTransfers(
    dto: CreateInventoryTransferDto,
    userId: string | null,
  ): Promise<InventoryTransferView[]> {
    const branchIds = dto.lines.map((l) => l.branch_id);
    if (new Set(branchIds).size !== branchIds.length) {
      throw new BadRequestException(
        'The same outlet is listed more than once. Put its full quantity on one line.',
      );
    }
    return this.dataSource.transaction(async (m) => {
      const item = await this.lockItem(m, dto.item_id);
      if (!item.is_active) {
        throw new BadRequestException(
          `"${item.name}" is inactive. Activate it before sending it to outlets.`,
        );
      }
      if (item.kind === 'FINAL') {
        throw new BadRequestException(
          `"${item.name}" is made in the Central Kitchen. Send it from Central Kitchen → Send to outlets.`,
        );
      }

      const found = await m.getRepository(Branch).findBy({ id: In(branchIds) });
      const byId = new Map(found.map((b) => [b.id, b]));
      for (const id of branchIds) {
        const b = byId.get(id);
        if (!b) throw new BadRequestException(`Outlet ${id} not found`);
        if (!b.is_active)
          throw new BadRequestException(`Outlet "${b.name}" is inactive.`);
      }

      const { purchased, sent } = await this.stockParts(m, item.id);
      const available = purchased - sent;
      const total = dto.lines.reduce((s, l) => s + l.quantity, 0);
      if (milli(total) > milli(available)) {
        throw new BadRequestException(
          `Only ${qtyText(Math.max(available, 0))} ${item.unit.name} of "${item.name}" is left in central stock; ` +
            `you tried to send ${qtyText(total)} ${item.unit.name}.`,
        );
      }

      const when = dto.transferred_at
        ? new Date(dto.transferred_at)
        : new Date();
      const note = dto.note?.trim() || null;
      const repo = m.getRepository(InventoryTransfer);
      // Value: quantity × price per unit (the price given for the item's
      // default quantity, else its default price). Optionally saved as the
      // item's new default price.
      // FIFO: what leaves is costed at the price of the oldest stock still
      // in central, so each line is worth what that stock was bought for.
      const defQty = itemDefaultQty(item) || 1;
      const fq = await centralQueue(m, item.id);
      fq.fallback = fq.fallback || num(item.default_price) / defQty;
      let usedSoFar = fq.consumed;
      if (dto.update_default_price && dto.price !== undefined) {
        item.default_price = dto.price;
        await m.getRepository(InventoryItem).save(item);
      }
      // Sending the same item to the same outlet again on the same (Dhaka)
      // day adds to that day's transfer instead of making a second row.
      const day = toDhakaDateStr(when);
      const saved: InventoryTransfer[] = [];
      for (const l of dto.lines) {
        const lineCost = fifoCost(fq.layers, usedSoFar, l.quantity, fq.fallback);
        usedSoFar += l.quantity;
        const perUnit = lineCost / l.quantity;
        const existing = await repo
          .createQueryBuilder('t')
          .setLock('pessimistic_write')
          .where('t.item_id = :itemId AND t.branch_id = :branchId', {
            itemId: item.id,
            branchId: l.branch_id,
          })
          .andWhere(`DATE(${dhakaShiftExpr('t.transferred_at')}) = :day`, {
            day,
          })
          // Same price only: a different price is a different layer.
          .andWhere('ABS(t.total_value / t.quantity - :pu) < 0.005', {
            pu: perUnit,
          })
          .andWhere(noResetSince('t'))
          .orderBy('t.created_at', 'ASC')
          .getOne();
        if (existing) {
          existing.quantity = milli(num(existing.quantity) + l.quantity) / 1000;
          existing.total_value = money(num(existing.total_value) + lineCost);
          if (note && note !== existing.note)
            existing.note = (
              existing.note ? `${existing.note}; ${note}` : note
            ).slice(0, 500);
          const merged = await repo.save(existing);
          await this.stock.changeTransfer(
            m,
            merged.id,
            item,
            num(merged.quantity),
            undefined,
            merged.note,
            num(merged.total_value),
          );
          saved.push(merged);
        } else {
          const created = await repo.save(
            repo.create({
              item_id: item.id,
              branch_id: l.branch_id,
              quantity: l.quantity,
              unit_name: item.unit.name,
              total_value: lineCost,
              note,
              transferred_at: when,
              created_by: userId,
            }),
          );
          // Each new transfer lands in that branch's own stock.
          await this.stock.receiveTransfer(m, created, item);
          saved.push(created);
        }
      }
      return saved.map((t) => {
        t.item = item;
        t.branch = byId.get(t.branch_id)!;
        return this.transferView(t);
      });
    });
  }

  async updateTransfer(
    id: string,
    dto: UpdateInventoryTransferDto,
  ): Promise<InventoryTransferView> {
    return this.dataSource.transaction(async (m) => {
      const repo = m.getRepository(InventoryTransfer);
      const t = await repo.findOne({
        where: { id },
        relations: { branch: true },
      });
      if (!t) throw new NotFoundException(`Transfer ${id} not found`);
      const item = await this.lockItem(m, t.item_id);
      if (dto.quantity !== undefined) {
        const { purchased, sent } = await this.stockParts(m, t.item_id, {
          transferId: id,
        });
        const available = purchased - sent;
        if (milli(dto.quantity) > milli(available)) {
          throw new BadRequestException(
            `Only ${qtyText(Math.max(available, 0))} ${item.unit.name} of "${item.name}" is available for this transfer.`,
          );
        }
        // Keep the value in step with the quantity.
        if (t.total_value !== null && num(t.quantity) > 0)
          t.total_value = money(
            (num(t.total_value) / num(t.quantity)) * dto.quantity,
          );
        t.quantity = dto.quantity;
      }
      if (dto.note !== undefined) t.note = dto.note.trim() || null;
      if (dto.transferred_at !== undefined)
        t.transferred_at = new Date(dto.transferred_at);
      const saved = await repo.save(t);
      // Keep the branch's own stock in step (refuses if the branch has
      // already used more than the new quantity allows).
      await this.stock.changeTransfer(
        m,
        id,
        item,
        num(saved.quantity),
        dto.transferred_at !== undefined ? saved.transferred_at : undefined,
        dto.note !== undefined ? saved.note : undefined,
        saved.total_value === null ? undefined : num(saved.total_value),
      );
      saved.item = item;
      return this.transferView(saved);
    });
  }

  // Deleting a transfer puts its quantity back into central stock and takes
  // it out of the branch's stock (refused if the branch already used it).
  async removeTransfer(id: string): Promise<{ deleted: true }> {
    return this.dataSource.transaction(async (m) => {
      const repo = m.getRepository(InventoryTransfer);
      const t = await repo.findOneBy({ id });
      if (!t) throw new NotFoundException(`Transfer ${id} not found`);
      const item = await this.lockItem(m, t.item_id);
      await this.stock.removeTransfer(m, id, item);
      await repo.remove(t);
      return { deleted: true as const };
    });
  }

  // Each outlet's own stock (branch_stock), with what it received from
  // central.
  async branchStock(opts: { branchId?: string }): Promise<BranchStockRow[]> {
    const qb = this.dataSource
      .getRepository(BranchStock)
      .createQueryBuilder('s')
      .innerJoinAndSelect('s.branch', 'b')
      .innerJoinAndSelect('s.item', 'i')
      .innerJoinAndSelect('i.unit', 'u')
      .orderBy('b.name', 'ASC')
      .addOrderBy('i.name', 'ASC');
    if (opts.branchId)
      qb.where('s.branch_id = :branchId', { branchId: opts.branchId });
    const rows = await qb.getMany();

    const recv: {
      branch_id: string;
      item_id: string;
      qty: string;
      cnt: string;
      last: Date | null;
    }[] = await this.dataSource
      .getRepository(BranchStockMovement)
      .createQueryBuilder('mv')
      .select('mv.branch_id', 'branch_id')
      .addSelect('mv.item_id', 'item_id')
      .addSelect('SUM(mv.quantity)', 'qty')
      .addSelect('COUNT(*)', 'cnt')
      .addSelect('MAX(mv.occurred_at)', 'last')
      .where('mv.type = :t', { t: BranchStockMovementType.TRANSFER_IN })
      .groupBy('mv.branch_id')
      .addGroupBy('mv.item_id')
      .getRawMany();
    const key = (b: string, i: string) => `${b}:${i}`;
    const recvBy = new Map(recv.map((r) => [key(r.branch_id, r.item_id), r]));

    return rows.map((s) => {
      const r = recvBy.get(key(s.branch_id, s.item_id));
      return {
        branch_id: s.branch_id,
        branch_name: s.branch?.name ?? '',
        item_id: s.item_id,
        item_name: s.item?.name ?? '',
        unit: s.item?.unit?.name ?? '',
        quantity: num(s.quantity),
        received: num(r?.qty),
        transfer_count: num(r?.cnt),
        last_received_at: r?.last ?? null,
        updated_at: s.updated_at,
      };
    });
  }

  private transferView(t: InventoryTransfer): InventoryTransferView {
    return {
      id: t.id,
      item_id: t.item_id,
      item_name: t.item?.name ?? '',
      branch_id: t.branch_id,
      branch_name: t.branch?.name ?? '',
      unit: t.unit_name,
      quantity: num(t.quantity),
      note: t.note,
      total_value:
        t.total_value === null || t.total_value === undefined
          ? null
          : num(t.total_value),
      transferred_at: t.transferred_at,
      created_by: t.created_by,
      created_at: t.created_at,
    };
  }
}
