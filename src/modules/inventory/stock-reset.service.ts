import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { Branch } from '../branches/entities/branch.entity';
import { KitchenReturnDto } from './dto/kitchen.dto';
import { ApplyStockResetDto, StockResetPlanDto } from './dto/stock-reset.dto';
import {
  BranchStockMovement,
  BranchStockMovementType,
} from './entities/branch-stock-movement.entity';
import { InventoryItem } from './entities/inventory-item.entity';
import {
  StockPlace,
  StockReset,
  StockResetAction,
  StockResetLine,
} from './entities/stock-reset.entities';
import { branchTakeCost, fifoWorth, kitchenTakeCost } from './fifo.util';
import { unitCosts } from './unit-cost.util';

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const money = (v: number): number => Math.round(v * 100) / 100;
const qtyText = (v: number): string =>
  v.toLocaleString('en-US', { maximumFractionDigits: 3 });

// One item in one place, and how a reset changes it.
export interface StockResetRow {
  item_id: string;
  item_code: string;
  item_name: string;
  unit: string;
  place: StockPlace;
  branch_id: string | null;
  place_name: string;
  before: number;
  // Signed.
  change: number;
  after: number;
  value: number;
}

export interface StockResetPreview {
  rows: StockResetRow[];
  item_count: number;
  total_value: number;
}

type Scope = { itemIds: string[]; branchIds: Set<string> };
type OnHand = {
  central: Map<string, number>;
  kitchen: Map<string, number>;
  outlets: Map<string, number>; // `${branch}:${item}`
};

// MySQL: row is locked by someone else (NOWAIT), lock wait timeout, deadlock.
const BUSY = new Set([3572, 1205, 1213]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PLACE_NAME = {
  [StockPlace.CENTRAL]: 'Central store',
  [StockPlace.KITCHEN]: 'Central kitchen',
};

/**
 * Stock Reset (Super Admin). Changes stock only: orders, sales, profit,
 * purchases, items and recipes are never touched.
 *
 *   ZERO   - stock becomes 0 in the chosen places.
 *   RETURN - stock goes from outlets back to central, at what it cost. Final
 *            products go back to the Central Kitchen, where they were made.
 *
 * Undo adds back exactly what was removed (it does not restore old numbers),
 * so anything bought or sold in between still counts.
 */
@Injectable()
export class StockResetService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  // ── Screens ──────────────────────────────────────────────────────────────

  // Inactive items and outlets are listed too: they can still hold stock.
  async options() {
    const [items, branches] = await Promise.all([
      this.dataSource.getRepository(InventoryItem).find({
        relations: { unit: true },
        order: { name: 'ASC' },
      }),
      this.dataSource.getRepository(Branch).find({ order: { name: 'ASC' } }),
    ]);
    return {
      items: items.map((i) => ({
        id: i.id,
        code: i.code,
        name: i.name,
        unit: i.unit?.name ?? '',
        kind: i.kind,
        is_active: i.is_active,
      })),
      outlets: branches.map((b) => ({
        id: b.id,
        name: b.name,
        is_active: b.is_active,
      })),
    };
  }

  async preview(dto: StockResetPlanDto): Promise<StockResetPreview> {
    const m = this.dataSource.manager;
    const scope = await this.scope(dto);
    return this.summary(await this.plan(m, dto, scope, await this.onHand(m)));
  }

  async history() {
    const rows: {
      id: string;
      action: StockResetAction;
      note: string | null;
      created_at: Date;
      created_by_name: string | null;
      undone_at: Date | null;
      undone_by_name: string | null;
    }[] = await this.dataSource
      .getRepository(StockReset)
      .createQueryBuilder('r')
      .leftJoin('users', 'u', 'u.id = r.created_by')
      .leftJoin('users', 'x', 'x.id = r.undone_by')
      .select('r.id', 'id')
      .addSelect('r.action', 'action')
      .addSelect('r.note', 'note')
      .addSelect('r.created_at', 'created_at')
      .addSelect('u.username', 'created_by_name')
      .addSelect('r.undone_at', 'undone_at')
      .addSelect('x.username', 'undone_by_name')
      .orderBy('r.created_at', 'DESC')
      .limit(200)
      .getRawMany();
    // Totals count what left a place, so a return isn't counted twice.
    const totals: { reset_id: string; items: string; value: string }[] =
      await this.dataSource.query(
        'SELECT reset_id, COUNT(DISTINCT item_id) AS items, ' +
          'SUM(CASE WHEN quantity < 0 THEN value ELSE 0 END) AS value ' +
          'FROM stock_reset_lines GROUP BY reset_id',
      );
    const by = new Map(totals.map((t) => [t.reset_id, t]));
    return rows.map((r) => ({
      ...r,
      item_count: num(by.get(r.id)?.items),
      total_value: money(num(by.get(r.id)?.value)),
    }));
  }

  async details(id: string): Promise<StockResetRow[]> {
    const lines = await this.dataSource.getRepository(StockResetLine).find({
      where: { reset_id: id },
      relations: { item: true, branch: true },
    });
    if (!lines.length)
      throw new NotFoundException(`Stock reset ${id} not found`);
    return this.sorted(
      lines.map((l) => ({
        item_id: l.item_id,
        item_code: l.item.code,
        item_name: l.item.name,
        unit: l.unit_name,
        place: l.place,
        branch_id: l.branch_id,
        place_name:
          l.place === StockPlace.OUTLET
            ? (l.branch?.name ?? '')
            : PLACE_NAME[l.place],
        before: num(l.before_quantity),
        change: num(l.quantity),
        after: r3(num(l.before_quantity) + num(l.quantity)),
        value: num(l.value),
      })),
    );
  }

  // ── Changes ──────────────────────────────────────────────────────────────

  async apply(dto: ApplyStockResetDto, userId: string | null) {
    const scope = await this.scope(dto);
    if (dto.action === StockResetAction.RETURN)
      await this.ensureKitchenRows(scope.itemIds);
    return this.exclusive(async (m) => {
      const stock = await this.lockStock(m, scope.itemIds);
      const rows = await this.plan(m, dto, scope, stock);
      if (!rows.length)
        throw new BadRequestException(
          dto.action === StockResetAction.ZERO
            ? 'Nothing to do: this stock is already zero.'
            : 'Nothing to return: these outlets have no stock of these items.',
        );
      const now = new Date();
      const reset = await m.getRepository(StockReset).save(
        m.getRepository(StockReset).create({
          action: dto.action,
          note: dto.note?.trim() || null,
          created_by: userId,
          created_at: now,
        }),
      );
      const lines = m.getRepository(StockResetLine);
      await lines.save(
        rows.map((r) =>
          lines.create({
            reset_id: reset.id,
            item_id: r.item_id,
            place: r.place,
            branch_id: r.branch_id,
            before_quantity: r.before,
            quantity: r.change,
            unit_name: r.unit,
            value: r.value,
          }),
        ),
        { chunk: 200 },
      );
      const moves = m.getRepository(BranchStockMovement);
      await moves.save(
        rows
          .filter((r) => r.place === StockPlace.OUTLET)
          .map((r) =>
            moves.create({
              branch_id: r.branch_id!,
              item_id: r.item_id,
              type:
                dto.action === StockResetAction.ZERO
                  ? BranchStockMovementType.RESET
                  : BranchStockMovementType.RETURN_OUT,
              quantity: r.change,
              unit_name: r.unit,
              total_price: null,
              cost: r.change < 0 ? r.value : null,
              note: reset.note,
              reset_id: reset.id,
              occurred_at: now,
              created_by: userId,
            }),
          ),
        { chunk: 200 },
      );
      for (const r of rows)
        await this.changeStored(m, r.place, r.branch_id, r.item_id, r.change);
      return { id: reset.id, ...this.summary(rows) };
    });
  }

  // Raw materials the kitchen doesn't need go back to central, at what they
  // cost. Saved as a return, one per item so each can be undone by itself.
  async returnFromKitchen(
    dto: KitchenReturnDto,
    userId: string | null,
  ): Promise<{ returned: number }> {
    const ids = dto.lines.map((l) => l.item_id).sort();
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException('The same item is listed twice.');
    return this.exclusive(async (m) => {
      const stock = await this.lockStock(m, ids);
      const items = new Map(
        (
          await m
            .getRepository(InventoryItem)
            .find({ where: { id: In(ids) }, relations: { unit: true } })
        ).map((i) => [i.id, i]),
      );
      const now = new Date();
      for (const { item_id, quantity } of dto.lines) {
        const item = items.get(item_id);
        if (!item)
          throw new NotFoundException('One of these items no longer exists.');
        if (item.kind !== 'RAW')
          throw new BadRequestException(
            `"${item.name}" is made in the kitchen, so it can't go back to central.`,
          );
        const have = stock.kitchen.get(item_id) ?? 0;
        if (r3(quantity) > r3(have))
          throw new BadRequestException(
            `The kitchen has only ${qtyText(Math.max(have, 0))} ${item.unit.name} of "${item.name}"; ` +
              `you tried to send back ${qtyText(quantity)}.`,
          );
        const value = money(await kitchenTakeCost(m, item_id, 'RAW', quantity));
        const reset = await m.getRepository(StockReset).save(
          m.getRepository(StockReset).create({
            action: StockResetAction.RETURN,
            note: dto.note?.trim() || null,
            created_by: userId,
            created_at: now,
          }),
        );
        const lines = m.getRepository(StockResetLine);
        const base = {
          reset_id: reset.id,
          item_id,
          branch_id: null,
          unit_name: item.unit.name,
          value,
        };
        await lines.save([
          lines.create({
            ...base,
            place: StockPlace.KITCHEN,
            before_quantity: have,
            quantity: -quantity,
          }),
          lines.create({
            ...base,
            place: StockPlace.CENTRAL,
            before_quantity: stock.central.get(item_id) ?? 0,
            quantity,
          }),
        ]);
        await this.changeStored(
          m,
          StockPlace.KITCHEN,
          null,
          item_id,
          -quantity,
        );
      }
      return { returned: dto.lines.length };
    });
  }

  // Undo for the kitchen's own returns only: every other reset is the Super
  // Admin's.
  async undoKitchenReturn(id: string, userId: string | null) {
    const lines = await this.dataSource
      .getRepository(StockResetLine)
      .find({ where: { reset_id: id }, relations: { reset: true } });
    if (
      !lines.some((l) => l.place === StockPlace.KITCHEN) ||
      !lines.some((l) => l.place === StockPlace.CENTRAL) ||
      lines[0].reset.action !== StockResetAction.RETURN
    )
      throw new NotFoundException('This return no longer exists.');
    return this.undo(id, userId);
  }

  async undo(id: string, userId: string | null): Promise<{ undone: true }> {
    // Only to know which items to lock: the lines are read again after that,
    // because deleting a purchase can change them.
    const found = await this.dataSource.getRepository(StockResetLine).find({
      where: { reset_id: id },
      relations: { item: true, branch: true },
    });
    if (!found.length)
      throw new NotFoundException(`Stock reset ${id} not found`);
    return this.exclusive(async (m) => {
      const [head]: { action: StockResetAction; undone_at: Date | null }[] =
        await m.query(
          'SELECT action, undone_at FROM stock_resets WHERE id = ? FOR UPDATE NOWAIT',
          [id],
        );
      if (head.undone_at)
        throw new ConflictException('This was already undone.');
      const stock = await this.lockStock(m, [
        ...new Set(found.map((l) => l.item_id)),
      ]);
      const lines = await m.getRepository(StockResetLine).find({
        where: { reset_id: id },
        relations: { item: true, branch: true },
      });
      // Taking a return back out of central needs the stock to still be there.
      if (head.action === StockResetAction.RETURN)
        for (const l of lines) {
          if (l.place === StockPlace.OUTLET) continue;
          const have =
            (l.place === StockPlace.CENTRAL
              ? stock.central
              : stock.kitchen
            ).get(l.item_id) ?? 0;
          if (r3(have - num(l.quantity)) < 0)
            throw new BadRequestException(
              `Can't undo: ${PLACE_NAME[l.place]} has only ${qtyText(have)} ${l.unit_name} of "${l.item.name}" left, ` +
                `and ${qtyText(num(l.quantity))} ${l.unit_name} would have to go back to ${lines.some((x) => x.place === StockPlace.OUTLET) ? 'the outlets' : 'the kitchen'}. ` +
                `If it was reset to zero after this return, undo that reset first.`,
            );
        }
      for (const l of lines)
        await this.changeStored(
          m,
          l.place,
          l.branch_id,
          l.item_id,
          -num(l.quantity),
        );
      await m.getRepository(BranchStockMovement).delete({ reset_id: id });
      await m
        .getRepository(StockResetLine)
        .update({ reset_id: id }, { active: false });
      await m
        .getRepository(StockReset)
        .update({ id }, { undone_at: new Date(), undone_by: userId });
      return { undone: true as const };
    });
  }

  // ── Working out what changes ─────────────────────────────────────────────

  private async scope(dto: StockResetPlanDto): Promise<Scope> {
    const [items, branches] = await Promise.all([
      this.dataSource
        .getRepository(InventoryItem)
        .find({ select: { id: true } }),
      this.dataSource.getRepository(Branch).find({ select: { id: true } }),
    ]);
    const allItems = new Set(items.map((i) => i.id));
    const allBranches = new Set(branches.map((b) => b.id));
    const isReturn = dto.action === StockResetAction.RETURN;
    if (dto.lines && !isReturn)
      throw new BadRequestException('Amounts are only for a return.');
    if (isReturn && (dto.central || dto.kitchen))
      throw new BadRequestException('Only outlets can return stock.');

    const itemIds = dto.lines
      ? dto.lines.map((l) => l.item_id)
      : dto.all_items
        ? [...allItems]
        : (dto.item_ids ?? []);
    const branchIds = dto.lines
      ? dto.lines.map((l) => l.branch_id)
      : dto.all_outlets
        ? [...allBranches]
        : (dto.branch_ids ?? []);
    if (!itemIds.length)
      throw new BadRequestException('Choose at least one item.');
    if (!branchIds.length && !dto.central && !dto.kitchen)
      throw new BadRequestException('Choose at least one place.');
    if (itemIds.some((i) => !allItems.has(i)))
      throw new NotFoundException('One of these items no longer exists.');
    if (branchIds.some((b) => !allBranches.has(b)))
      throw new NotFoundException('One of these outlets no longer exists.');
    return {
      itemIds: [...new Set(itemIds)].sort(),
      branchIds: new Set(branchIds),
    };
  }

  // Current stock everywhere. Outlets and kitchen are stored; central is
  // worked out (see StockResetLine).
  private async onHand(m: EntityManager): Promise<OnHand> {
    const kitchen: { item_id: string; q: string }[] = await m.query(
      'SELECT item_id, quantity AS q FROM kitchen_stock',
    );
    const outlets: { branch_id: string; item_id: string; q: string }[] =
      await m.query(
        'SELECT branch_id, item_id, quantity AS q FROM branch_stock',
      );
    return {
      central: await this.centralOnHand(m),
      kitchen: new Map(kitchen.map((k) => [k.item_id, num(k.q)])),
      outlets: new Map(
        outlets.map((o) => [`${o.branch_id}:${o.item_id}`, num(o.q)]),
      ),
    };
  }

  private async centralOnHand(m: EntityManager): Promise<Map<string, number>> {
    const rows: { item_id: string; q: string }[] = await m.query(
      'SELECT item_id, SUM(q) AS q FROM (' +
        'SELECT item_id, quantity AS q FROM inventory_purchases ' +
        'UNION ALL SELECT item_id, -quantity AS q FROM inventory_transfers ' +
        'UNION ALL SELECT item_id, -quantity AS q FROM kitchen_receipts ' +
        "UNION ALL SELECT item_id, quantity AS q FROM stock_reset_lines WHERE place = 'CENTRAL' AND active = 1" +
        ') x GROUP BY item_id',
    );
    return new Map(rows.map((r) => [r.item_id, num(r.q)]));
  }

  private async plan(
    m: EntityManager,
    dto: StockResetPlanDto,
    scope: Scope,
    stock: OnHand,
  ): Promise<StockResetRow[]> {
    const wanted = new Set(scope.itemIds);
    const items = new Map(
      (
        await m.getRepository(InventoryItem).find({ relations: { unit: true } })
      ).map((i) => [i.id, i]),
    );
    const branches = new Map(
      (await m.getRepository(Branch).find()).map((b) => [b.id, b.name]),
    );
    const worth = await fifoWorth(m);
    const fallback = await unitCosts(m);
    const rows: StockResetRow[] = [];
    const add = (
      itemId: string,
      place: StockPlace,
      branchId: string | null,
      before: number,
      change: number,
      value: number,
    ) => {
      const item = items.get(itemId);
      if (!item || r3(change) === 0) return;
      rows.push({
        item_id: itemId,
        item_code: item.code,
        item_name: item.name,
        unit: item.unit?.name ?? '',
        place,
        branch_id: branchId,
        place_name:
          place === StockPlace.OUTLET
            ? (branches.get(branchId!) ?? '')
            : PLACE_NAME[place],
        before: r3(before),
        change: r3(change),
        after: r3(before + change),
        value: money(value),
      });
    };
    // An oversold place (below zero) goes up to zero; that is worth nothing.
    const all = (itemId: string, have: number, fifo: number | undefined) =>
      have <= 0 ? 0 : (fifo ?? have * (fallback.get(itemId) ?? 0));

    if (dto.action === StockResetAction.ZERO) {
      if (dto.central)
        for (const [id, have] of stock.central)
          if (wanted.has(id))
            add(
              id,
              StockPlace.CENTRAL,
              null,
              have,
              -have,
              all(id, have, worth.central.get(id)),
            );
      if (dto.kitchen)
        for (const [id, have] of stock.kitchen)
          if (wanted.has(id))
            add(
              id,
              StockPlace.KITCHEN,
              null,
              have,
              -have,
              all(id, have, worth.kitchen.get(id)),
            );
      for (const [key, have] of stock.outlets) {
        const [branchId, id] = key.split(':');
        if (wanted.has(id) && scope.branchIds.has(branchId))
          add(
            id,
            StockPlace.OUTLET,
            branchId,
            have,
            -have,
            all(id, have, worth.branch.get(key)),
          );
      }
      return this.sorted(rows);
    }

    // RETURN
    const asked = dto.lines
      ? new Map<string, number>()
      : new Map(
          [...stock.outlets].filter(([key, have]) => {
            const [branchId, id] = key.split(':');
            return have > 0 && wanted.has(id) && scope.branchIds.has(branchId);
          }),
        );
    for (const l of dto.lines ?? []) {
      const key = `${l.branch_id}:${l.item_id}`;
      if (asked.has(key))
        throw new BadRequestException(
          'The same item and outlet is listed twice.',
        );
      asked.set(key, l.quantity);
    }
    const back = new Map<string, { qty: number; value: number }>();
    for (const [key, qty] of asked) {
      const [branchId, id] = key.split(':');
      const have = stock.outlets.get(key) ?? 0;
      if (r3(qty) > r3(have)) {
        const item = items.get(id);
        throw new BadRequestException(
          `${branches.get(branchId)} has only ${qtyText(Math.max(have, 0))} ${item?.unit?.name ?? ''} of "${item?.name}"; ` +
            `you tried to take back ${qtyText(qty)}.`,
        );
      }
      const value =
        r3(qty) === r3(have)
          ? all(id, have, worth.branch.get(key))
          : await branchTakeCost(m, branchId, id, qty);
      add(id, StockPlace.OUTLET, branchId, have, -qty, value);
      const b = back.get(id) ?? { qty: 0, value: 0 };
      back.set(id, { qty: b.qty + qty, value: b.value + money(value) });
    }
    for (const [id, b] of back) {
      const final = items.get(id)?.kind === 'FINAL';
      add(
        id,
        final ? StockPlace.KITCHEN : StockPlace.CENTRAL,
        null,
        (final ? stock.kitchen : stock.central).get(id) ?? 0,
        b.qty,
        b.value,
      );
    }
    return this.sorted(rows);
  }

  private sorted(rows: StockResetRow[]): StockResetRow[] {
    const order = [StockPlace.CENTRAL, StockPlace.KITCHEN, StockPlace.OUTLET];
    return rows.sort(
      (a, b) =>
        a.item_name.localeCompare(b.item_name) ||
        order.indexOf(a.place) - order.indexOf(b.place) ||
        a.place_name.localeCompare(b.place_name),
    );
  }

  // The value counts what leaves a place, so a return isn't counted twice.
  private summary(rows: StockResetRow[]): StockResetPreview {
    return {
      rows,
      item_count: new Set(rows.map((r) => r.item_id)).size,
      total_value: money(
        rows.reduce((s, r) => s + (r.change < 0 ? r.value : 0), 0),
      ),
    };
  }

  // ── Locking and writing ──────────────────────────────────────────────────

  // Runs `work` in one transaction (all or nothing). Locks are taken without
  // waiting: if an order or a transfer is using a row right now, this backs
  // off and tries again, so it can never make an order's own stock update
  // fail with a deadlock.
  private async exclusive<T>(
    work: (m: EntityManager) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.dataSource.transaction(work);
      } catch (e) {
        if (!BUSY.has(num((e as { errno?: number }).errno))) throw e;
        if (attempt >= 10)
          throw new ConflictException(
            'Stock is being changed by someone else right now. Nothing was changed; try again in a moment.',
          );
        await sleep(100 * attempt);
      }
    }
  }

  // Locks the items (which central and kitchen changes also lock) and their
  // stock rows, then reads the stock. Must come before any other read in the
  // transaction, so nothing is read from an old snapshot.
  private async lockStock(
    m: EntityManager,
    itemIds: string[],
  ): Promise<OnHand> {
    await m.query(
      'SELECT id FROM inventory_items WHERE id IN (?) ORDER BY id FOR UPDATE NOWAIT',
      [itemIds],
    );
    await m.query(
      'SELECT id FROM kitchen_stock WHERE item_id IN (?) FOR UPDATE NOWAIT',
      [itemIds],
    );
    await m.query(
      'SELECT id FROM branch_stock WHERE item_id IN (?) FOR UPDATE NOWAIT',
      [itemIds],
    );
    return this.onHand(m);
  }

  // Final products may come back to a kitchen that has no row for them yet.
  private async ensureKitchenRows(itemIds: string[]): Promise<void> {
    await this.dataSource.query(
      'INSERT IGNORE INTO kitchen_stock (id, item_id, quantity) ' +
        "SELECT UUID(), i.id, 0 FROM inventory_items i WHERE i.kind = 'FINAL' AND i.id IN (?) " +
        'AND EXISTS (SELECT 1 FROM branch_stock s WHERE s.item_id = i.id AND s.quantity > 0)',
      [itemIds],
    );
  }

  // Central has no stored number: its line is the change.
  private async changeStored(
    m: EntityManager,
    place: StockPlace,
    branchId: string | null,
    itemId: string,
    delta: number,
  ): Promise<void> {
    if (place === StockPlace.KITCHEN) {
      // A product deleted from the kitchen's list has no row.
      await m.query(
        'INSERT IGNORE INTO kitchen_stock (id, item_id, quantity) VALUES (UUID(), ?, 0)',
        [itemId],
      );
      await m.query(
        'UPDATE kitchen_stock SET quantity = quantity + ? WHERE item_id = ?',
        [r3(delta), itemId],
      );
    }
    if (place === StockPlace.OUTLET)
      await m.query(
        'UPDATE branch_stock SET quantity = quantity + ? WHERE branch_id = ? AND item_id = ?',
        [r3(delta), branchId, itemId],
      );
  }
}
