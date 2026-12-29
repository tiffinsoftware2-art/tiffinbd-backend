import { itemDefaultQty } from './unit-cost.util';
import { branchTakeCost, noResetSince } from './fifo.util';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { BRANCH_BOUND_ROLES } from '../../common/permissions/permission-catalog';
import {
  defaultInvoiceNo,
  dhakaShiftExpr,
  toDhakaDateStr,
} from '../../common/utils/dhaka-time';
import type { JwtPayload } from '../auth/auth.service';
import { Branch } from '../branches/entities/branch.entity';
import {
  BranchCountDto,
  BranchPurchaseDto,
  BranchUsageDto,
  OutletTransferDto,
} from './dto/branch-stock.dto';
import { BranchTransfer } from './entities/branch-transfer.entity';
import { BranchStock } from './entities/branch-stock.entity';
import {
  BranchStockMovement,
  BranchStockMovementType,
} from './entities/branch-stock-movement.entity';
import { InventoryItem } from './entities/inventory-item.entity';
import { InventoryUnit } from './entities/inventory-unit.entity';

export interface BranchStockView {
  id: string;
  branch_id: string;
  branch_name: string;
  item_id: string;
  item_name: string;
  unit: string;
  quantity: number;
  updated_at: Date;
}

export interface BranchMovementView {
  id: string;
  branch_id: string;
  branch_name: string;
  item_id: string;
  item_name: string;
  type: BranchStockMovementType;
  quantity: number;
  unit: string;
  total_price: number | null;
  invoice_no: string | null;
  note: string | null;
  transfer_id: string | null;
  // SALE only: the order that used it, and what the stock used was worth.
  order_id: string | null;
  cost: number | null;
  occurred_at: Date;
  created_by: string | null;
  created_at: Date;
}

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const money = (v: number): number => Math.round(v * 100) / 100;
const milli = (v: number): number => Math.round(v * 1000);
const qtyText = (v: number): string =>
  Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 });

// Every change to a branch's stock goes through here, inside a transaction,
// with the branch_stock row locked, so the number on hand and the movement log
// always agree and two people can't both spend the last egg.
@Injectable()
export class BranchStockService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  // ── Access ───────────────────────────────────────────────────────────────

  // Branch Manager / Staff always act on their own branch. Other job titles
  // pick one (required for writes).
  resolveBranch(user: JwtPayload, requested?: string): string | null {
    if (BRANCH_BOUND_ROLES.includes(user.role)) {
      if (!user.branchId)
        throw new ForbiddenException('Your account is not linked to a branch.');
      if (requested && requested !== user.branchId)
        throw new ForbiddenException('You can only see your own branch.');
      return user.branchId;
    }
    return requested || null;
  }

  private requireBranch(user: JwtPayload, requested?: string): string {
    const id = this.resolveBranch(user, requested);
    if (!id) throw new BadRequestException('Choose a branch.');
    return id;
  }

  // ── Core: change one branch's stock of one item ──────────────────────────

  private async lockRow(
    m: EntityManager,
    branchId: string,
    itemId: string,
  ): Promise<BranchStock> {
    // Make sure the row exists, then lock it.
    await m.query(
      'INSERT IGNORE INTO `branch_stock` (`id`, `branch_id`, `item_id`, `quantity`) VALUES (UUID(), ?, ?, 0)',
      [branchId, itemId],
    );
    return m
      .getRepository(BranchStock)
      .createQueryBuilder('s')
      .setLock('pessimistic_write')
      .where('s.branch_id = :branchId AND s.item_id = :itemId', {
        branchId,
        itemId,
      })
      .getOneOrFail();
  }

  // For sales (OrderStockService): adds `delta` to a branch's stock inside the
  // caller's transaction. Unlike every other change, may go below zero — a
  // real sale is never blocked; a stock count corrects the number later.
  async changeForSale(
    m: EntityManager,
    branchId: string,
    itemId: string,
    delta: number,
  ): Promise<void> {
    const row = await this.lockRow(m, branchId, itemId);
    row.quantity = milli(num(row.quantity) + delta) / 1000;
    await m.getRepository(BranchStock).save(row);
  }

  private async branchName(m: EntityManager, id: string): Promise<string> {
    const b = await m.getRepository(Branch).findOneBy({ id });
    return b?.name ?? 'This branch';
  }

  // Adds `delta` (may be negative) to the branch's stock. Refuses to go below
  // zero.
  private async applyDelta(
    m: EntityManager,
    branchId: string,
    item: InventoryItem,
    delta: number,
    whyNegative: (have: number, branch: string) => string,
  ): Promise<number> {
    const row = await this.lockRow(m, branchId, item.id);
    const next = milli(num(row.quantity) + delta) / 1000;
    if (next < 0) {
      const branch = await this.branchName(m, branchId);
      throw new BadRequestException(whyNegative(num(row.quantity), branch));
    }
    row.quantity = next;
    await m.getRepository(BranchStock).save(row);
    return next;
  }

  private async itemWithUnit(
    m: EntityManager,
    itemId: string,
  ): Promise<InventoryItem> {
    const item = await m.getRepository(InventoryItem).findOneBy({ id: itemId });
    if (!item)
      throw new NotFoundException(`Inventory item ${itemId} not found`);
    item.unit = await m
      .getRepository(InventoryUnit)
      .findOneByOrFail({ id: item.unit_id });
    return item;
  }

  // ── Used by central transfers (InventoryService) ─────────────────────────

  // A transfer from central: stock arrives at the branch.
  async receiveTransfer(
    m: EntityManager,
    t: {
      id: string;
      branch_id: string;
      quantity: number;
      unit_name: string;
      // What it was worth when sent (FIFO cost): the outlet's layer price.
      total_value?: number | null;
      note: string | null;
      transferred_at: Date;
      created_by: string | null;
    },
    item: InventoryItem,
  ): Promise<void> {
    await this.applyDelta(m, t.branch_id, item, t.quantity, () => '');
    await m.getRepository(BranchStockMovement).save(
      m.getRepository(BranchStockMovement).create({
        branch_id: t.branch_id,
        item_id: item.id,
        type: BranchStockMovementType.TRANSFER_IN,
        quantity: t.quantity,
        unit_name: t.unit_name,
        total_price:
          t.total_value === null || t.total_value === undefined
            ? null
            : num(t.total_value),
        note: t.note,
        transfer_id: t.id,
        occurred_at: t.transferred_at,
        created_by: t.created_by,
      }),
    );
  }

  // Final products sent from the Central Kitchen: they arrive at the branch.
  async receiveKitchenTransfer(
    m: EntityManager,
    t: {
      id: string;
      branch_id: string;
      quantity: number;
      unit_name: string;
      // What it was worth when sent (FIFO cost): the outlet's layer price.
      total_value?: number | null;
      note: string | null;
      transferred_at: Date;
      created_by: string | null;
    },
    item: InventoryItem,
  ): Promise<void> {
    await this.applyDelta(m, t.branch_id, item, t.quantity, () => '');
    const repo = m.getRepository(BranchStockMovement);
    await repo.save(
      repo.create({
        branch_id: t.branch_id,
        item_id: item.id,
        type: BranchStockMovementType.KITCHEN_IN,
        quantity: t.quantity,
        unit_name: t.unit_name,
        total_price:
          t.total_value === null || t.total_value === undefined
            ? null
            : num(t.total_value),
        note: t.note,
        transfer_id: null,
        kitchen_transfer_id: t.id,
        occurred_at: t.transferred_at,
        created_by: t.created_by,
      }),
    );
  }

  // A Central Kitchen transfer's quantity changed (same-day top-up).
  async changeKitchenTransfer(
    m: EntityManager,
    kitchenTransferId: string,
    item: InventoryItem,
    newQuantity: number,
    note: string | null,
    totalValue?: number,
  ): Promise<void> {
    const repo = m.getRepository(BranchStockMovement);
    const mv = await repo.findOneBy({ kitchen_transfer_id: kitchenTransferId });
    if (!mv) return;
    const delta = newQuantity - num(mv.quantity);
    if (milli(delta) !== 0) {
      await this.applyDelta(
        m,
        mv.branch_id,
        item,
        delta,
        (have, branch) =>
          `${branch} has only ${qtyText(have)} ${item.unit.name} of "${item.name}" left.`,
      );
      mv.quantity = newQuantity;
    }
    mv.note = note;
    if (totalValue !== undefined) mv.total_price = totalValue;
    await repo.save(mv);
  }

  // A Central Kitchen transfer was deleted: take it back out of the branch.
  async removeKitchenTransfer(
    m: EntityManager,
    kitchenTransferId: string,
    item: InventoryItem,
  ): Promise<void> {
    const repo = m.getRepository(BranchStockMovement);
    const mv = await repo.findOneBy({ kitchen_transfer_id: kitchenTransferId });
    if (!mv) return;
    await this.applyDelta(
      m,
      mv.branch_id,
      item,
      -num(mv.quantity),
      (have, branch) =>
        `${branch} has only ${qtyText(have)} ${item.unit.name} of "${item.name}" left (some was already used), ` +
        `so this transfer of ${qtyText(num(mv.quantity))} can't be deleted.`,
    );
    await repo.remove(mv);
  }

  // A transfer's quantity was changed: change what the branch received.
  async changeTransfer(
    m: EntityManager,
    transferId: string,
    item: InventoryItem,
    newQuantity: number,
    transferredAt?: Date,
    note?: string | null,
    totalValue?: number,
  ): Promise<void> {
    const repo = m.getRepository(BranchStockMovement);
    const mv = await repo.findOneBy({ transfer_id: transferId });
    if (!mv) return;
    const delta = newQuantity - num(mv.quantity);
    if (milli(delta) !== 0) {
      await this.applyDelta(
        m,
        mv.branch_id,
        item,
        delta,
        (have, branch) =>
          `${branch} has only ${qtyText(have)} ${item.unit.name} of "${item.name}" left (some was already used), ` +
          `so this transfer can't be reduced by ${qtyText(-delta)}.`,
      );
      mv.quantity = newQuantity;
    }
    if (transferredAt) mv.occurred_at = transferredAt;
    if (note !== undefined) mv.note = note;
    if (totalValue !== undefined) mv.total_price = totalValue;
    await repo.save(mv);
  }

  // A transfer was deleted: take its quantity back out of the branch.
  async removeTransfer(
    m: EntityManager,
    transferId: string,
    item: InventoryItem,
  ): Promise<void> {
    const repo = m.getRepository(BranchStockMovement);
    const mv = await repo.findOneBy({ transfer_id: transferId });
    if (!mv) return;
    await this.applyDelta(
      m,
      mv.branch_id,
      item,
      -num(mv.quantity),
      (have, branch) =>
        `${branch} has only ${qtyText(have)} ${item.unit.name} of "${item.name}" left (some was already used), ` +
        `so this transfer of ${qtyText(num(mv.quantity))} can't be deleted.`,
    );
    await repo.remove(mv);
  }

  // ── Branch screens ───────────────────────────────────────────────────────

  async listBranches(
    user: JwtPayload,
  ): Promise<{ id: string; name: string }[]> {
    const own = this.resolveBranch(user);
    const qb = this.dataSource
      .getRepository(Branch)
      .createQueryBuilder('b')
      .select(['b.id', 'b.name'])
      .orderBy('b.name', 'ASC');
    if (BRANCH_BOUND_ROLES.includes(user.role))
      qb.where('b.id = :own', { own });
    else qb.where('b.is_active = 1');
    const rows = await qb.getMany();
    return rows.map((b) => ({ id: b.id, name: b.name }));
  }

  // Items a branch can buy, use or count.
  async listItems(): Promise<
    {
      id: string;
      code: string;
      name: string;
      unit: string;
      alt_unit: string | null;
      alt_per_base: number | null;
      default_quantity: number;
      default_price: number;
      kind: 'RAW' | 'FINAL';
    }[]
  > {
    const rows = await this.dataSource.getRepository(InventoryItem).find({
      where: { is_active: true },
      relations: { unit: true, alt_unit: true },
      order: { name: 'ASC' },
    });
    return rows.map((i) => ({
      id: i.id,
      code: i.code,
      name: i.name,
      unit: i.unit?.name ?? '',
      alt_unit: i.alt_unit?.name ?? null,
      alt_per_base: i.alt_per_base === null ? null : num(i.alt_per_base),
      default_quantity: itemDefaultQty(i),
      default_price: num(i.default_price),
      kind: i.kind,
    }));
  }

  async listStock(
    user: JwtPayload,
    requestedBranch?: string,
  ): Promise<BranchStockView[]> {
    const branchId = this.resolveBranch(user, requestedBranch);
    const qb = this.dataSource
      .getRepository(BranchStock)
      .createQueryBuilder('s')
      .innerJoinAndSelect('s.branch', 'b')
      .innerJoinAndSelect('s.item', 'i')
      .innerJoinAndSelect('i.unit', 'u')
      .orderBy('b.name', 'ASC')
      .addOrderBy('i.name', 'ASC');
    if (branchId) qb.where('s.branch_id = :branchId', { branchId });
    const rows = await qb.getMany();
    return rows.map((s) => ({
      id: s.id,
      branch_id: s.branch_id,
      branch_name: s.branch?.name ?? '',
      item_id: s.item_id,
      item_name: s.item?.name ?? '',
      unit: s.item?.unit?.name ?? '',
      quantity: num(s.quantity),
      updated_at: s.updated_at,
    }));
  }

  async listMovements(
    user: JwtPayload,
    opts: { branchId?: string; itemId?: string; type?: string; limit?: number },
  ): Promise<BranchMovementView[]> {
    const branchId = this.resolveBranch(user, opts.branchId);
    const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
    const qb = this.dataSource
      .getRepository(BranchStockMovement)
      .createQueryBuilder('mv')
      .leftJoinAndSelect('mv.branch', 'b')
      .leftJoinAndSelect('mv.item', 'i')
      .orderBy('mv.occurred_at', 'DESC')
      .addOrderBy('mv.created_at', 'DESC')
      .take(limit);
    if (branchId) qb.andWhere('mv.branch_id = :branchId', { branchId });
    if (opts.itemId)
      qb.andWhere('mv.item_id = :itemId', { itemId: opts.itemId });
    if (opts.type) qb.andWhere('mv.type = :type', { type: opts.type });
    const rows = await qb.getMany();
    return rows.map((mv) => this.movementView(mv));
  }

  // The branch bought it itself.
  async recordPurchase(
    user: JwtPayload,
    dto: BranchPurchaseDto,
  ): Promise<BranchMovementView> {
    const branchId = this.requireBranch(user, dto.branch_id);
    return this.dataSource.transaction(async (m) => {
      await this.assertBranchActive(m, branchId);
      const item = await this.itemWithUnit(m, dto.item_id);
      if (!item.is_active)
        throw new BadRequestException(`"${item.name}" is inactive.`);
      if (item.kind === 'FINAL')
        throw new BadRequestException(
          `"${item.name}" is made in the Central Kitchen and can't be bought.`,
        );
      const defQty = itemDefaultQty(item) || 1;
      const total =
        dto.total_price ??
        money((num(item.default_price) * dto.quantity) / defQty);
      await this.applyDelta(m, branchId, item, dto.quantity, () => '');
      // Buying the same item again on the same (Dhaka) day adds to that
      // day's purchase instead of making a second entry.
      const when = dto.occurred_at ? new Date(dto.occurred_at) : new Date();
      const invoiceNo = dto.invoice_no?.trim() || defaultInvoiceNo(when);
      const repo = m.getRepository(BranchStockMovement);
      const existing = await repo
        .createQueryBuilder('mv')
        .setLock('pessimistic_write')
        .where(
          'mv.branch_id = :branchId AND mv.item_id = :itemId AND mv.type = :type AND mv.unit_name = :unit',
          {
            branchId,
            itemId: item.id,
            type: BranchStockMovementType.PURCHASE,
            unit: item.unit.name,
          },
        )
        .andWhere(`DATE(${dhakaShiftExpr('mv.occurred_at')}) = :day`, {
          day: toDhakaDateStr(when),
        })
        .andWhere('mv.invoice_no = :invoiceNo', { invoiceNo })
        // FIFO: a different price is a different layer, never merged.
        .andWhere('ABS(mv.total_price / mv.quantity - :pu) < 0.005', {
          pu: total / dto.quantity,
        })
        .orderBy('mv.created_at', 'ASC')
        .getOne();
      if (existing) {
        existing.quantity = milli(num(existing.quantity) + dto.quantity) / 1000;
        existing.total_price = money(num(existing.total_price) + total);
        const note = dto.note?.trim();
        if (note && note !== existing.note)
          existing.note = (
            existing.note ? `${existing.note}; ${note}` : note
          ).slice(0, 500);
        const merged = await repo.save(existing);
        merged.item = item;
        merged.branch = await m
          .getRepository(Branch)
          .findOneByOrFail({ id: branchId });
        return this.movementView(merged);
      }
      return this.saveMovement(m, {
        branch_id: branchId,
        item,
        type: BranchStockMovementType.PURCHASE,
        quantity: dto.quantity,
        total_price: total,
        invoice_no: invoiceNo,
        note: dto.note,
        occurred_at: dto.occurred_at,
        created_by: user.sub,
      });
    });
  }

  // Used up (recipes / cooking). Can't use more than the branch has.
  async recordUsage(
    user: JwtPayload,
    dto: BranchUsageDto,
  ): Promise<BranchMovementView> {
    const branchId = this.requireBranch(user, dto.branch_id);
    return this.dataSource.transaction(async (m) => {
      const item = await this.itemWithUnit(m, dto.item_id);
      // FIFO: worth what the oldest stock was bought for.
      const cost = await branchTakeCost(m, branchId, item.id, dto.quantity);
      await this.applyDelta(
        m,
        branchId,
        item,
        -dto.quantity,
        (have, branch) =>
          `${branch} has only ${qtyText(have)} ${item.unit.name} of "${item.name}"; ` +
          `you tried to use ${qtyText(dto.quantity)}. If the real number is different, do a stock count first.`,
      );
      return this.saveMovement(m, {
        branch_id: branchId,
        item,
        type: BranchStockMovementType.USAGE,
        quantity: -dto.quantity,
        total_price: null,
        cost,
        note: dto.note,
        occurred_at: dto.occurred_at,
        created_by: user.sub,
      });
    });
  }

  // Stock count: set the stock to what was really counted.
  async recordCount(
    user: JwtPayload,
    dto: BranchCountDto,
  ): Promise<BranchMovementView> {
    const branchId = this.requireBranch(user, dto.branch_id);
    return this.dataSource.transaction(async (m) => {
      const item = await this.itemWithUnit(m, dto.item_id);
      const row = await this.lockRow(m, branchId, item.id);
      const delta = milli(dto.counted_quantity - num(row.quantity)) / 1000;
      row.quantity = dto.counted_quantity;
      await m.getRepository(BranchStock).save(row);
      return this.saveMovement(m, {
        branch_id: branchId,
        item,
        type: BranchStockMovementType.ADJUSTMENT,
        quantity: delta,
        total_price: null,
        note:
          dto.note?.trim() ||
          `Counted ${qtyText(dto.counted_quantity)} ${item.unit.name}`,
        occurred_at: undefined,
        created_by: user.sub,
      });
    });
  }

  // Undo a purchase, usage or stock count. Transfers from central are undone
  // from Inventory → Transfers instead.
  async removeMovement(
    user: JwtPayload,
    id: string,
  ): Promise<{ deleted: true }> {
    return this.dataSource.transaction(async (m) => {
      const repo = m.getRepository(BranchStockMovement);
      const mv = await repo.findOneBy({ id });
      if (!mv) throw new NotFoundException(`Stock entry ${id} not found`);
      this.resolveBranch(user, mv.branch_id);
      if (mv.type === BranchStockMovementType.SALE) {
        throw new BadRequestException(
          'Stock used by an order changes with the order: un-complete or archive the order instead.',
        );
      }
      if (
        mv.type === BranchStockMovementType.OUTLET_IN ||
        mv.type === BranchStockMovementType.OUTLET_OUT
      ) {
        throw new BadRequestException(
          'Stock moved between outlets is changed from Branch Stock → Outlet transfers.',
        );
      }
      if (
        mv.type === BranchStockMovementType.RESET ||
        mv.type === BranchStockMovementType.RETURN_OUT
      ) {
        throw new BadRequestException(
          'This was made by a Stock Reset. The Super Admin can undo it on the Stock Reset page.',
        );
      }
      if (mv.type === BranchStockMovementType.KITCHEN_IN) {
        throw new BadRequestException(
          'Stock received from the Central Kitchen can only be changed from Central Kitchen → Send to outlets.',
        );
      }
      if (mv.type === BranchStockMovementType.TRANSFER_IN) {
        throw new BadRequestException(
          'Stock received from central can only be changed from Inventory → Transfers.',
        );
      }
      const item = await this.itemWithUnit(m, mv.item_id);
      await this.applyDelta(
        m,
        mv.branch_id,
        item,
        -num(mv.quantity),
        (have, branch) =>
          `Can't undo: ${branch} has only ${qtyText(have)} ${item.unit.name} of "${item.name}" now, ` +
          `and undoing this would take away ${qtyText(num(mv.quantity))}.`,
      );
      await repo.remove(mv);
      return { deleted: true as const };
    });
  }

  // ── Outlet → outlet ──────────────────────────────────────────────────────

  // Every active outlet (to send to). Branch Manager / Staff see them all
  // here too, since they need to pick the receiving outlet.
  async outlets(): Promise<{ id: string; name: string }[]> {
    const rows = await this.dataSource
      .getRepository(Branch)
      .find({ where: { is_active: true }, order: { name: 'ASC' } });
    return rows.map((b) => ({ id: b.id, name: b.name }));
  }

  // Send stock from one outlet to another. Refused if the sender doesn't
  // have enough. The same item between the same two outlets on the same
  // (Dhaka) day adds to that day's transfer.
  async sendToOutlet(
    user: JwtPayload,
    dto: OutletTransferDto,
  ): Promise<{ ok: true }> {
    const fromId = this.requireBranch(user, dto.branch_id);
    if (fromId === dto.to_branch_id)
      throw new BadRequestException('Choose a different outlet to send to.');
    await this.dataSource.transaction(async (m) => {
      const branches = await m
        .getRepository(Branch)
        .findBy({ id: In([fromId, dto.to_branch_id]) });
      const from = branches.find((b) => b.id === fromId);
      const to = branches.find((b) => b.id === dto.to_branch_id);
      if (!from) throw new NotFoundException(`Outlet ${fromId} not found`);
      if (!to)
        throw new NotFoundException(`Outlet ${dto.to_branch_id} not found`);
      if (!to.is_active)
        throw new BadRequestException(`Outlet "${to.name}" is inactive.`);
      const item = await this.itemWithUnit(m, dto.item_id);

      // Lock both outlets' rows in a fixed order (no deadlocks).
      for (const b of [fromId, to.id].sort()) await this.lockRow(m, b, item.id);

      // FIFO: what leaves the sender is worth what its oldest stock cost, and
      // arrives at the receiver at that same price.
      const sendCost = await branchTakeCost(m, fromId, item.id, dto.quantity);
      const sendUnit = sendCost / dto.quantity;

      await this.applyDelta(
        m,
        fromId,
        item,
        -dto.quantity,
        (have, branch) =>
          `${branch} has only ${qtyText(have)} ${item.unit.name} of "${item.name}"; ` +
          `you tried to send ${qtyText(dto.quantity)}.`,
      );
      await this.applyDelta(m, to.id, item, dto.quantity, () => '');

      const when = dto.transferred_at
        ? new Date(dto.transferred_at)
        : new Date();
      const note = dto.note?.trim() || null;
      const repo = m.getRepository(BranchTransfer);
      const mvRepo = m.getRepository(BranchStockMovement);
      const existing = await repo
        .createQueryBuilder('t')
        .setLock('pessimistic_write')
        .where(
          't.from_branch_id = :f AND t.to_branch_id = :t AND t.item_id = :i',
          { f: fromId, t: to.id, i: item.id },
        )
        .andWhere(`DATE(${dhakaShiftExpr('t.transferred_at')}) = :day`, {
          day: toDhakaDateStr(when),
        })
        .andWhere(noResetSince('t'))
        .getMany()
        .then(async (rows) => {
          // Merge only into a transfer at the same price (same FIFO layer).
          for (const r of rows) {
            const mv = await mvRepo.findOneBy({
              branch_transfer_id: r.id,
              type: BranchStockMovementType.OUTLET_IN,
            });
            if (
              mv?.total_price !== null &&
              mv?.total_price !== undefined &&
              Math.abs(num(mv.total_price) / num(mv.quantity) - sendUnit) < 0.005
            )
              return r;
          }
          return null;
        });
      if (existing) {
        existing.quantity = milli(num(existing.quantity) + dto.quantity) / 1000;
        if (note && note !== existing.note)
          existing.note = (
            existing.note ? `${existing.note}; ${note}` : note
          ).slice(0, 500);
        await repo.save(existing);
        const moves = await mvRepo.findBy({ branch_transfer_id: existing.id });
        for (const mv of moves) {
          mv.total_price = money(sendUnit * num(existing.quantity));
          mv.quantity =
            mv.type === BranchStockMovementType.OUTLET_OUT
              ? -num(existing.quantity)
              : num(existing.quantity);
          mv.note = this.transferNote(
            mv.type,
            from.name,
            to.name,
            existing.note,
          );
        }
        await mvRepo.save(moves);
        return;
      }
      const t = await repo.save(
        repo.create({
          from_branch_id: fromId,
          to_branch_id: to.id,
          item_id: item.id,
          quantity: dto.quantity,
          unit_name: item.unit.name,
          note,
          transferred_at: when,
          created_by: user.sub,
        }),
      );
      const base = {
        item_id: item.id,
        unit_name: item.unit.name,
        total_price: money(sendCost),
        transfer_id: null,
        kitchen_transfer_id: null,
        branch_transfer_id: t.id,
        occurred_at: when,
        created_by: user.sub,
      };
      await mvRepo.save([
        mvRepo.create({
          ...base,
          branch_id: fromId,
          type: BranchStockMovementType.OUTLET_OUT,
          quantity: -dto.quantity,
          note: this.transferNote(
            BranchStockMovementType.OUTLET_OUT,
            from.name,
            to.name,
            note,
          ),
        }),
        mvRepo.create({
          ...base,
          branch_id: to.id,
          type: BranchStockMovementType.OUTLET_IN,
          quantity: dto.quantity,
          note: this.transferNote(
            BranchStockMovementType.OUTLET_IN,
            from.name,
            to.name,
            note,
          ),
        }),
      ]);
    });
    return { ok: true };
  }

  // Outlet transfers, newest first. Branch Manager / Staff: only transfers
  // to or from their own outlet; others: optionally one outlet.
  async listOutletTransfers(
    user: JwtPayload,
    opts: { branchId?: string; limit?: number },
  ) {
    const branchId = this.resolveBranch(user, opts.branchId);
    const limit = Math.min(Math.max(opts.limit ?? 300, 1), 1000);
    const qb = this.dataSource
      .getRepository(BranchTransfer)
      .createQueryBuilder('t')
      .leftJoinAndSelect('t.from_branch', 'fb')
      .leftJoinAndSelect('t.to_branch', 'tb')
      .leftJoinAndSelect('t.item', 'i')
      .orderBy('t.transferred_at', 'DESC')
      .addOrderBy('t.created_at', 'DESC')
      .take(limit);
    if (branchId)
      qb.where('(t.from_branch_id = :b OR t.to_branch_id = :b)', {
        b: branchId,
      });
    const rows = await qb.getMany();
    return rows.map((t) => ({
      id: t.id,
      from_branch_id: t.from_branch_id,
      from_branch_name: t.from_branch?.name ?? '',
      to_branch_id: t.to_branch_id,
      to_branch_name: t.to_branch?.name ?? '',
      item_id: t.item_id,
      item_name: t.item?.name ?? '',
      unit: t.unit_name,
      quantity: num(t.quantity),
      note: t.note,
      transferred_at: t.transferred_at,
    }));
  }

  // Undo an outlet transfer: the stock goes back to the sender. Refused if
  // the receiver has already used it. Branch Manager / Staff: only the
  // sending outlet can undo.
  async removeOutletTransfer(
    user: JwtPayload,
    id: string,
  ): Promise<{ deleted: true }> {
    await this.dataSource.transaction(async (m) => {
      const repo = m.getRepository(BranchTransfer);
      const t = await repo.findOneBy({ id });
      if (!t) throw new NotFoundException(`Outlet transfer ${id} not found`);
      this.resolveBranch(user, t.from_branch_id);
      const item = await this.itemWithUnit(m, t.item_id);
      for (const b of [t.from_branch_id, t.to_branch_id].sort())
        await this.lockRow(m, b, item.id);
      await this.applyDelta(
        m,
        t.to_branch_id,
        item,
        -num(t.quantity),
        (have, branch) =>
          `${branch} has only ${qtyText(have)} ${item.unit.name} of "${item.name}" left (some was already used), ` +
          `so this transfer of ${qtyText(num(t.quantity))} can't be undone.`,
      );
      await this.applyDelta(
        m,
        t.from_branch_id,
        item,
        num(t.quantity),
        () => '',
      );
      await repo.remove(t); // its two movements go with it (ON DELETE CASCADE)
    });
    return { deleted: true };
  }

  private transferNote(
    type: BranchStockMovementType,
    fromName: string,
    toName: string,
    note: string | null,
  ): string {
    const where =
      type === BranchStockMovementType.OUTLET_OUT
        ? `To ${toName}`
        : `From ${fromName}`;
    return (note ? `${where} — ${note}` : where).slice(0, 500);
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private async assertBranchActive(
    m: EntityManager,
    branchId: string,
  ): Promise<void> {
    const b = await m.getRepository(Branch).findOneBy({ id: branchId });
    if (!b) throw new NotFoundException(`Branch ${branchId} not found`);
    if (!b.is_active)
      throw new BadRequestException(`Branch "${b.name}" is inactive.`);
  }

  private async saveMovement(
    m: EntityManager,
    v: {
      branch_id: string;
      item: InventoryItem;
      type: BranchStockMovementType;
      quantity: number;
      total_price: number | null;
      invoice_no?: string | null;
      cost?: number | null;
      note?: string;
      occurred_at?: string;
      created_by: string | null;
    },
  ): Promise<BranchMovementView> {
    const repo = m.getRepository(BranchStockMovement);
    const saved = await repo.save(
      repo.create({
        branch_id: v.branch_id,
        item_id: v.item.id,
        type: v.type,
        quantity: v.quantity,
        unit_name: v.item.unit.name,
        total_price: v.total_price,
        invoice_no: v.invoice_no ?? null,
        cost: v.cost ?? null,
        note: v.note?.trim() || null,
        transfer_id: null,
        occurred_at: v.occurred_at ? new Date(v.occurred_at) : new Date(),
        created_by: v.created_by,
      }),
    );
    saved.item = v.item;
    saved.branch = await m
      .getRepository(Branch)
      .findOneByOrFail({ id: v.branch_id });
    return this.movementView(saved);
  }

  private movementView(mv: BranchStockMovement): BranchMovementView {
    return {
      id: mv.id,
      branch_id: mv.branch_id,
      branch_name: mv.branch?.name ?? '',
      item_id: mv.item_id,
      item_name: mv.item?.name ?? '',
      type: mv.type,
      quantity: num(mv.quantity),
      unit: mv.unit_name,
      total_price: mv.total_price === null ? null : num(mv.total_price),
      invoice_no: mv.invoice_no ?? null,
      note: mv.note,
      transfer_id: mv.transfer_id,
      order_id: mv.order_id,
      cost: mv.cost === null || mv.cost === undefined ? null : num(mv.cost),
      occurred_at: mv.occurred_at,
      created_by: mv.created_by,
      created_at: mv.created_at,
    };
  }
}
