import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, LessThan } from 'typeorm';
import { dhakaShiftExpr, toDhakaDateStr } from '../../common/utils/dhaka-time';
import { Branch } from '../branches/entities/branch.entity';
import { BranchStockService } from './branch-stock.service';
import {
  CreateFinalProductDto,
  KitchenReceiveDto,
  KitchenProduceDto,
  KitchenSendDto,
  UpdateFinalProductDto,
} from './dto/kitchen.dto';
import { InventoryItem } from './entities/inventory-item.entity';
import { InventoryUnit } from './entities/inventory-unit.entity';
import {
  KitchenProduction,
  KitchenProductionInput,
  KitchenReceipt,
  KitchenRecipeLine,
  KitchenStock,
  KitchenTransfer,
} from './entities/kitchen.entities';
import { CoreItemIngredient } from '../core-items/entities/core-item-ingredient.entity';
import { BranchStock } from './entities/branch-stock.entity';
import { BranchStockMovement } from './entities/branch-stock-movement.entity';
import { BranchTransfer } from './entities/branch-transfer.entity';
import { RefillRequest } from './entities/stock-levels.entities';
import {
  StockPlace,
  StockResetAction,
  StockResetLine,
} from './entities/stock-reset.entities';
import { InventoryService } from './inventory.service';
import { unitCosts } from './unit-cost.util';
import {
  centralQueue,
  noResetSince,
  fifoCost,
  fifoWorth,
  kitchenOnHand,
  kitchenQueue,
  kitchenTakeCost,
} from './fifo.util';

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const milli = (v: number): number => Math.round(v * 1000);
const money = (v: number): number => Math.round(v * 100) / 100;
const qtyText = (v: number): string =>
  Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 });
const cleanName = (v: string): string => v.trim().replace(/\s+/g, ' ');

export interface KitchenHistoryRow {
  id: string;
  // RETURNED: raw materials sent back to central.
  kind: 'RECEIVED' | 'MADE' | 'SENT' | 'RETURNED';
  at: Date;
  item_id: string;
  item_name: string;
  unit: string;
  quantity: number;
  // SENT: which outlet.
  branch_name: string | null;
  // MADE: batches and what the raw materials cost; inputs used.
  batches: number | null;
  cost: number | null;
  inputs: { item_name: string; unit: string; quantity: number }[];
  note: string | null;
}

// Deleting a final product's kitchen stock: what goes, and the raw materials
// that come back.
export interface UnmakePlan {
  item_id: string;
  item_name: string;
  unit: string;
  quantity: number;
  ingredients: {
    item_id: string;
    item_name: string;
    unit: string;
    quantity: number;
  }[];
}

// Central Kitchen (D): a sub-store of central. Receives raw materials from
// central, makes final products with kitchen recipes, sends them to outlets
// (and raw materials too, when an outlet asks the kitchen for them).
// Its stock (kitchen_stock) never goes below zero.
@Injectable()
export class KitchenService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly inventory: InventoryService,
    private readonly branchStock: BranchStockService,
  ) {}

  // ── Final products (made in the kitchen) ─────────────────────────────────

  async listFinalProducts() {
    const items = await this.dataSource.getRepository(InventoryItem).find({
      where: { kind: 'FINAL' },
      relations: { unit: true, alt_unit: true },
      order: { name: 'ASC' },
    });
    const ids = items.map((i) => i.id);
    const [lines, stock, costs] = await Promise.all([
      ids.length
        ? this.dataSource.getRepository(KitchenRecipeLine).find({
            where: { final_item_id: In(ids) },
            relations: { raw_item: { unit: true } },
          })
        : Promise.resolve([] as KitchenRecipeLine[]),
      ids.length
        ? this.dataSource
            .getRepository(KitchenStock)
            .findBy({ item_id: In(ids) })
        : Promise.resolve([] as KitchenStock[]),
      unitCosts(this.dataSource.manager, ids),
    ]);
    const stockBy = new Map(stock.map((s) => [s.item_id, num(s.quantity)]));
    return items.map((i) => ({
      id: i.id,
      code: i.code,
      name: i.name,
      unit_id: i.unit_id,
      unit: i.unit?.name ?? '',
      alt_unit: i.alt_unit?.name ?? null,
      alt_per_base: i.alt_per_base === null ? null : num(i.alt_per_base),
      yield_quantity: num(i.yield_quantity),
      is_active: i.is_active,
      in_kitchen: stockBy.get(i.id) ?? 0,
      unit_cost: money(costs.get(i.id) ?? 0),
      recipe: lines
        .filter((l) => l.final_item_id === i.id)
        .map((l) => ({
          raw_item_id: l.raw_item_id,
          raw_item_name: l.raw_item?.name ?? '',
          unit: l.raw_item?.unit?.name ?? '',
          quantity: num(l.quantity),
        }))
        .sort((a, b) => a.raw_item_name.localeCompare(b.raw_item_name)),
    }));
  }

  async createFinalProduct(dto: CreateFinalProductDto) {
    const name = cleanName(dto.name);
    await this.dataSource.transaction(async (m) => {
      await this.assertNameFree(m, name);
      const unit = await m
        .getRepository(InventoryUnit)
        .findOneBy({ id: dto.unit_id });
      if (!unit) throw new NotFoundException(`Unit ${dto.unit_id} not found`);
      await this.checkRecipe(m, dto.recipe);
      const repo = m.getRepository(InventoryItem);
      const saved = await repo.save(
        repo.create({
          code: await this.inventory.nextItemCode(m),
          name,
          unit_id: unit.id,
          default_price: 0,
          is_active: true,
          kind: 'FINAL',
          yield_quantity: dto.yield_quantity,
        }),
      );
      await this.writeRecipe(m, saved.id, dto.recipe);
    });
    return this.listFinalProducts();
  }

  async updateFinalProduct(id: string, dto: UpdateFinalProductDto) {
    await this.dataSource.transaction(async (m) => {
      const repo = m.getRepository(InventoryItem);
      const item = await repo.findOneBy({ id });
      if (!item || item.kind !== 'FINAL')
        throw new NotFoundException(`Final product ${id} not found`);
      if (dto.name !== undefined) {
        const name = cleanName(dto.name);
        if (name.toLowerCase() !== item.name.toLowerCase())
          await this.assertNameFree(m, name);
        item.name = name;
      }
      if (dto.unit_id !== undefined) {
        const unit = await m
          .getRepository(InventoryUnit)
          .findOneBy({ id: dto.unit_id });
        if (!unit) throw new NotFoundException(`Unit ${dto.unit_id} not found`);
        item.unit_id = unit.id;
      }
      if (dto.yield_quantity !== undefined)
        item.yield_quantity = dto.yield_quantity;
      if (dto.is_active !== undefined) item.is_active = dto.is_active;
      await repo.save(item);
      if (dto.recipe !== undefined) {
        await this.checkRecipe(m, dto.recipe);
        await m.getRepository(KitchenRecipeLine).delete({ final_item_id: id });
        await this.writeRecipe(m, id, dto.recipe);
      }
    });
    return this.listFinalProducts();
  }

  // Deletes a final product and its recipe. A product that was already made or
  // sent stays, without its recipe, so its stock and history still read right.
  async removeFinalProduct(
    id: string,
  ): Promise<{ deleted: true; product_kept: boolean }> {
    return this.dataSource.transaction(async (m) => {
      const item = await this.inventory.lockItem(m, id);
      if (item.kind !== 'FINAL')
        throw new NotFoundException(`Final product ${id} not found`);
      const inCore = await m
        .getRepository(CoreItemIngredient)
        .countBy({ item_id: id });
      if (inCore > 0)
        throw new ConflictException(
          `"${item.name}" is used in ${inCore} core item recipe(s) and cannot be deleted. Remove it from those recipes first, or deactivate it.`,
        );
      let used = false;
      for (const entity of [
        KitchenProduction,
        KitchenTransfer,
        BranchStock,
        BranchStockMovement,
        BranchTransfer,
        RefillRequest,
        StockResetLine,
      ])
        used ||= await m.getRepository(entity).existsBy({ item_id: id });
      const { affected } = await m
        .getRepository(KitchenRecipeLine)
        .delete({ final_item_id: id });
      if (used && !affected)
        throw new ConflictException(
          `"${item.name}" has no recipe left to delete. The product itself has been made or sent before, so it stays for its history. Deactivate it instead.`,
        );
      if (!used) {
        // Left at zero when every batch was undone.
        await m.getRepository(KitchenStock).delete({ item_id: id });
        await m.getRepository(InventoryItem).delete({ id });
      }
      return { deleted: true as const, product_kept: used };
    });
  }

  // ── Kitchen stock ────────────────────────────────────────────────────────

  async stock() {
    const rows = await this.dataSource
      .getRepository(KitchenStock)
      .find({ relations: { item: { unit: true } } });
    const costs = await unitCosts(
      this.dataSource.manager,
      rows.map((r) => r.item_id),
    );
    // FIFO: what is left is worth what it was bought / made for.
    const fifo = await fifoWorth(this.dataSource.manager);
    return rows
      .map((r) => ({
        item_id: r.item_id,
        code: r.item?.code ?? '',
        item_name: r.item?.name ?? '',
        unit: r.item?.unit?.name ?? '',
        kind: r.item?.kind ?? 'RAW',
        quantity: num(r.quantity),
        value: fifo.kitchen.has(r.item_id)
          ? money(fifo.kitchen.get(r.item_id)!)
          : money(num(r.quantity) * (costs.get(r.item_id) ?? 0)),
        updated_at: r.updated_at,
      }))
      .sort(
        (a, b) =>
          a.kind.localeCompare(b.kind) ||
          a.item_name.localeCompare(b.item_name),
      );
  }

  async units() {
    const rows = await this.dataSource
      .getRepository(InventoryUnit)
      .find({ order: { name: 'ASC' } });
    return rows.map((u) => ({
      id: u.id,
      name: u.name,
      default_quantity: num(u.default_quantity),
    }));
  }

  async outlets() {
    const rows = await this.dataSource
      .getRepository(Branch)
      .find({ where: { is_active: true }, order: { name: 'ASC' } });
    return rows.map((b) => ({ id: b.id, name: b.name }));
  }

  // Raw items central can send to the kitchen, with central's stock.
  async rawOptions() {
    const items = await this.inventory.findAllItems();
    return items
      .filter((i) => i.kind === 'RAW' && i.is_active)
      .map((i) => ({
        id: i.id,
        code: i.code,
        name: i.name,
        unit: i.unit,
        alt_unit: i.alt_unit,
        alt_per_base: i.alt_per_base,
        central: i.stock,
        default_quantity: i.default_quantity,
      }));
  }

  // ── Central → kitchen ────────────────────────────────────────────────────

  async receive(dto: KitchenReceiveDto, userId: string | null) {
    return this.receiveMany([dto], userId);
  }

  // Everything or nothing. Reads are up to date after each item's lock
  // (READ COMMITTED), and items are locked in one order so two imports can't
  // block each other.
  async receiveMany(list: KitchenReceiveDto[], userId: string | null) {
    const sorted = [...list].sort((a, b) => (a.item_id < b.item_id ? -1 : 1));
    await this.dataSource.transaction('READ COMMITTED', async (m) => {
      for (const dto of sorted) await this.receiveOne(m, dto, userId);
    });
    return { ok: true };
  }

  private async receiveOne(
    m: EntityManager,
    dto: KitchenReceiveDto,
    userId: string | null,
  ): Promise<void> {
    const item = await this.inventory.lockItem(m, dto.item_id);
    if (item.kind !== 'RAW')
      throw new BadRequestException(
        `"${item.name}" is made in the kitchen; only raw materials come from central.`,
      );
    if (!item.is_active)
      throw new BadRequestException(`"${item.name}" is inactive.`);
    const { purchased, sent } = await this.inventory.stockParts(m, item.id);
    const available = purchased - sent;
    if (milli(dto.quantity) > milli(available))
      throw new BadRequestException(
        `Only ${qtyText(Math.max(available, 0))} ${item.unit.name} of "${item.name}" is left in central stock; ` +
          `you tried to send ${qtyText(dto.quantity)} ${item.unit.name}.`,
      );
    const when = dto.received_at ? new Date(dto.received_at) : new Date();
    const note = dto.note?.trim() || null;
    const repo = m.getRepository(KitchenReceipt);
    // FIFO: what leaves central is costed at the oldest central stock.
    const cq = await centralQueue(m, item.id);
    const value = fifoCost(cq.layers, cq.consumed, dto.quantity, cq.fallback);
    // Same item on the same (Dhaka) day adds to that day's receipt - only
    // at the same price (a different price is a different layer).
    const existing = await repo
      .createQueryBuilder('r')
      .setLock('pessimistic_write')
      .where('r.item_id = :itemId', { itemId: item.id })
      .andWhere(`DATE(${dhakaShiftExpr('r.received_at')}) = :day`, {
        day: toDhakaDateStr(when),
      })
      .andWhere(
        'r.total_value IS NOT NULL AND ABS(r.total_value / r.quantity - :pu) < 0.005',
        { pu: value / dto.quantity },
      )
      .andWhere(noResetSince('r'))
      .getOne();
    if (existing) {
      existing.quantity = milli(num(existing.quantity) + dto.quantity) / 1000;
      existing.total_value = money(num(existing.total_value) + value);
      if (note && note !== existing.note)
        existing.note = (
          existing.note ? `${existing.note}; ${note}` : note
        ).slice(0, 500);
      await repo.save(existing);
    } else {
      await repo.save(
        repo.create({
          item_id: item.id,
          quantity: dto.quantity,
          unit_name: item.unit.name,
          total_value: value,
          note,
          received_at: when,
          created_by: userId,
        }),
      );
    }
    await this.changeKitchen(m, item, dto.quantity);
  }

  async removeReceipt(id: string) {
    await this.dataSource.transaction(async (m) => {
      const repo = m.getRepository(KitchenReceipt);
      const r = await repo.findOneBy({ id });
      if (!r) throw new NotFoundException(`Receipt ${id} not found`);
      const item = await this.inventory.lockItem(m, r.item_id);
      await this.changeKitchen(
        m,
        item,
        -num(r.quantity),
        (have) =>
          `The kitchen has only ${qtyText(have)} ${item.unit.name} of "${item.name}" left (some was already used), ` +
          `so this delivery of ${qtyText(num(r.quantity))} can't be deleted.`,
      );
      await repo.remove(r);
    });
    return { deleted: true };
  }

  // ── Make final products ──────────────────────────────────────────────────

  async produce(dto: KitchenProduceDto, userId: string | null) {
    await this.dataSource.transaction(async (m) => {
      const product = await this.inventory.lockItem(m, dto.item_id);
      if (product.kind !== 'FINAL')
        throw new BadRequestException(
          `"${product.name}" is not a final product.`,
        );
      if (!product.is_active)
        throw new BadRequestException(`"${product.name}" is inactive.`);
      const yieldQty = num(product.yield_quantity);
      if (yieldQty <= 0)
        throw new BadRequestException(`"${product.name}" has no yield set.`);
      const recipe = await m.getRepository(KitchenRecipeLine).find({
        where: { final_item_id: product.id },
        relations: { raw_item: { unit: true } },
      });
      if (recipe.length === 0)
        throw new BadRequestException(
          `"${product.name}" has no kitchen recipe.`,
        );

      // Lock every raw material's kitchen row and check there's enough.
      const short: string[] = [];
      const rows = new Map<string, KitchenStock>();
      for (const l of recipe) {
        const row = await this.lockKitchenRow(m, l.raw_item_id);
        rows.set(l.raw_item_id, row);
        const need = num(l.quantity) * dto.batches;
        if (milli(num(row.quantity)) < milli(need))
          short.push(
            `${l.raw_item?.name}: needs ${qtyText(need)} ${l.raw_item?.unit?.name ?? ''}, kitchen has ${qtyText(num(row.quantity))}`,
          );
      }
      if (short.length)
        throw new BadRequestException(
          `Not enough raw materials in the kitchen — ${short.join('; ')}.`,
        );

      const stockRepo = m.getRepository(KitchenStock);
      const inputs: Partial<KitchenProductionInput>[] = [];
      let total = 0;
      for (const l of recipe) {
        const need = milli(num(l.quantity) * dto.batches) / 1000;
        const row = rows.get(l.raw_item_id)!;
        // FIFO: the oldest raw stock in the kitchen is used first, at its
        // own price. Costed before the kitchen row changes.
        const cost = await kitchenTakeCost(m, l.raw_item_id, 'RAW', need);
        row.quantity = milli(num(row.quantity) - need) / 1000;
        await stockRepo.save(row);
        total += cost;
        inputs.push({
          item_id: l.raw_item_id,
          quantity: need,
          unit_name: l.raw_item?.unit?.name ?? '',
          cost,
        });
      }
      const made = milli(yieldQty * dto.batches) / 1000;
      const prodRepo = m.getRepository(KitchenProduction);
      const prod = await prodRepo.save(
        prodRepo.create({
          item_id: product.id,
          batches: dto.batches,
          quantity: made,
          unit_name: product.unit.name,
          cost: money(total),
          note: dto.note?.trim() || null,
          produced_at: dto.produced_at ? new Date(dto.produced_at) : new Date(),
          created_by: userId,
        }),
      );
      const inRepo = m.getRepository(KitchenProductionInput);
      await inRepo.save(
        inputs.map((i) => inRepo.create({ ...i, production_id: prod.id })),
      );
      await this.changeKitchen(m, product, made);
    });
    return { ok: true };
  }

  // Undo a production: the final product goes back into its raw materials.
  async removeProduction(id: string) {
    await this.dataSource.transaction(async (m) => {
      const repo = m.getRepository(KitchenProduction);
      const p = await repo.findOne({
        where: { id },
        relations: { inputs: true },
      });
      if (!p) throw new NotFoundException(`Production ${id} not found`);
      const product = await this.inventory.lockItem(m, p.item_id);
      await this.changeKitchen(
        m,
        product,
        -num(p.quantity),
        (have) =>
          `The kitchen has only ${qtyText(have)} ${product.unit.name} of "${product.name}" left (some was already sent), ` +
          `so this batch of ${qtyText(num(p.quantity))} can't be undone.`,
      );
      for (const i of p.inputs ?? []) {
        const row = await this.lockKitchenRow(m, i.item_id);
        row.quantity = milli(num(row.quantity) + num(i.quantity)) / 1000;
        await m.getRepository(KitchenStock).save(row);
      }
      await repo.remove(p);
    });
    return { deleted: true };
  }

  // What deleting a final product's kitchen stock would put back.
  async unmakePreview(itemId: string): Promise<UnmakePlan> {
    const m = this.dataSource.manager;
    return (await this.unmakePlan(m, itemId, await kitchenOnHand(m, itemId)))
      .plan;
  }

  // Deletes what the kitchen has of a final product: it goes back into the raw
  // materials it was made from, in the kitchen. What was already sent to
  // outlets stays. `expected` = the stock the user was shown.
  async unmake(itemId: string, expected: number): Promise<UnmakePlan> {
    return this.dataSource.transaction(async (m) => {
      await this.inventory.lockItem(m, itemId);
      const row = await this.lockKitchenRow(m, itemId);
      const have = num(row.quantity);
      if (milli(have) !== milli(expected))
        throw new ConflictException(
          'The kitchen stock of this product just changed. Check the new amount and try again.',
        );
      const { plan, parts } = await this.unmakePlan(m, itemId, have);
      const back = new Map<string, number>();
      for (const { made, take, inputs } of parts) {
        for (const { input, quantity } of inputs)
          back.set(
            input.item_id,
            (back.get(input.item_id) ?? 0) + milli(quantity),
          );
        if (take === milli(num(made.quantity))) {
          await m.getRepository(KitchenProduction).remove(made);
          continue;
        }
        // Part of this batch was already sent: that part stays as it was.
        const left = 1 - take / milli(num(made.quantity));
        for (const { input, quantity } of inputs)
          await m.getRepository(KitchenProductionInput).update(input.id, {
            quantity: (milli(num(input.quantity)) - milli(quantity)) / 1000,
            cost: money(num(input.cost) * left),
          });
        await m.getRepository(KitchenProduction).update(made.id, {
          quantity: (milli(num(made.quantity)) - take) / 1000,
          batches: Math.max(milli(num(made.batches) * left), 1) / 1000,
          cost: money(num(made.cost) * left),
        });
      }
      for (const id of [...back.keys()].sort()) {
        const raw = await this.lockKitchenRow(m, id);
        raw.quantity = (milli(num(raw.quantity)) + back.get(id)!) / 1000;
        await m.getRepository(KitchenStock).save(raw);
      }
      // Off the kitchen's list until it is made again.
      await m.getRepository(KitchenStock).remove(row);
      return plan;
    });
  }

  // The kitchen sends its oldest stock first, so what is left came from the
  // newest batches.
  private async unmakePlan(m: EntityManager, itemId: string, have: number) {
    const item = await m.getRepository(InventoryItem).findOne({
      where: { id: itemId, kind: 'FINAL' },
      relations: { unit: true },
    });
    if (!item) throw new NotFoundException('Final product not found.');
    const batches = await m.getRepository(KitchenProduction).find({
      where: { item_id: itemId },
      relations: { inputs: { item: true } },
      order: { created_at: 'DESC', id: 'DESC' },
    });
    let left = milli(have);
    const parts: {
      made: KitchenProduction;
      take: number; // thousandths
      inputs: { input: KitchenProductionInput; quantity: number }[];
    }[] = [];
    const sum = new Map<string, UnmakePlan['ingredients'][number]>();
    for (const made of batches) {
      if (left <= 0) break;
      const all = milli(num(made.quantity));
      const take = Math.min(left, all);
      if (take <= 0) continue;
      left -= take;
      const inputs = (made.inputs ?? []).map((input) => ({
        input,
        quantity: milli((num(input.quantity) * take) / all) / 1000,
      }));
      parts.push({ made, take, inputs });
      for (const { input, quantity } of inputs) {
        const s = sum.get(input.item_id) ?? {
          item_id: input.item_id,
          item_name: input.item?.name ?? '',
          unit: input.unit_name,
          quantity: 0,
        };
        s.quantity = milli(s.quantity + quantity) / 1000;
        sum.set(input.item_id, s);
      }
    }
    const plan: UnmakePlan = {
      item_id: itemId,
      item_name: item.name,
      unit: item.unit?.name ?? '',
      quantity: have,
      ingredients: [...sum.values()]
        .filter((s) => s.quantity > 0)
        .sort((a, b) => a.item_name.localeCompare(b.item_name)),
    };
    return { plan, parts };
  }

  // ── Kitchen → outlets ────────────────────────────────────────────────────

  // `allowRaw`: only for a branch's refill request - the direct "send to
  // outlets" screen sends final products only.
  async send(
    dto: KitchenSendDto,
    userId: string | null,
    opts: { allowRaw?: boolean } = {},
  ) {
    const branchIds = dto.lines.map((l) => l.branch_id);
    if (new Set(branchIds).size !== branchIds.length)
      throw new BadRequestException(
        'The same outlet is listed more than once. Put its full quantity on one line.',
      );
    await this.dataSource.transaction(async (m) => {
      const item = await this.inventory.lockItem(m, dto.item_id);
      if (item.kind !== 'FINAL' && !opts.allowRaw)
        throw new BadRequestException(
          `"${item.name}" is a raw material; the kitchen sends final products to outlets.`,
        );
      const branches = await m
        .getRepository(Branch)
        .findBy({ id: In(branchIds) });
      const byId = new Map(branches.map((b) => [b.id, b]));
      for (const id of branchIds) {
        const b = byId.get(id);
        if (!b) throw new BadRequestException(`Outlet ${id} not found`);
        if (!b.is_active)
          throw new BadRequestException(`Outlet "${b.name}" is inactive.`);
      }
      const total = dto.lines.reduce((s, l) => s + l.quantity, 0);
      // FIFO: the oldest batch made (raw materials: the oldest received) is
      // sent first, at what it cost. A raw material's row is locked first:
      // production uses it too.
      const locked =
        item.kind === 'RAW' ? await this.lockKitchenRow(m, item.id) : null;
      const kq = await kitchenQueue(
        m,
        item.id,
        item.kind,
        locked ? num(locked.quantity) : undefined,
      );
      let usedSoFar = kq.consumed;
      await this.changeKitchen(
        m,
        item,
        -total,
        (have) =>
          `The kitchen has only ${qtyText(have)} ${item.unit.name} of "${item.name}"; you tried to send ${qtyText(total)}.`,
      );
      const when = dto.transferred_at
        ? new Date(dto.transferred_at)
        : new Date();
      const note = dto.note?.trim() || null;
      const repo = m.getRepository(KitchenTransfer);
      for (const l of dto.lines) {
        const lineValue = fifoCost(
          kq.layers,
          usedSoFar,
          l.quantity,
          kq.fallback,
        );
        usedSoFar += l.quantity;
        // Same item to the same outlet on the same (Dhaka) day adds up - only
        // at the same price (a different price is a different layer).
        const existing = await repo
          .createQueryBuilder('t')
          .setLock('pessimistic_write')
          .where('t.item_id = :itemId AND t.branch_id = :branchId', {
            itemId: item.id,
            branchId: l.branch_id,
          })
          .andWhere(`DATE(${dhakaShiftExpr('t.transferred_at')}) = :day`, {
            day: toDhakaDateStr(when),
          })
          .andWhere(
            't.total_value IS NOT NULL AND ABS(t.total_value / t.quantity - :pu) < 0.005',
            { pu: lineValue / l.quantity },
          )
          .andWhere(noResetSince('t'))
          .getOne();
        if (existing) {
          existing.quantity = milli(num(existing.quantity) + l.quantity) / 1000;
          existing.total_value = money(num(existing.total_value) + lineValue);
          if (note && note !== existing.note)
            existing.note = (
              existing.note ? `${existing.note}; ${note}` : note
            ).slice(0, 500);
          const merged = await repo.save(existing);
          await this.branchStock.changeKitchenTransfer(
            m,
            merged.id,
            item,
            num(merged.quantity),
            merged.note,
            num(merged.total_value),
          );
        } else {
          const created = await repo.save(
            repo.create({
              item_id: item.id,
              branch_id: l.branch_id,
              quantity: l.quantity,
              unit_name: item.unit.name,
              total_value: lineValue,
              note,
              transferred_at: when,
              created_by: userId,
            }),
          );
          await this.branchStock.receiveKitchenTransfer(m, created, item);
        }
      }
    });
    return { ok: true };
  }

  // Undo a delivery to an outlet (refused if the outlet already used it).
  async removeTransfer(id: string) {
    await this.dataSource.transaction(async (m) => {
      const repo = m.getRepository(KitchenTransfer);
      const t = await repo.findOneBy({ id });
      if (!t) throw new NotFoundException(`Delivery ${id} not found`);
      const item = await this.inventory.lockItem(m, t.item_id);
      await this.branchStock.removeKitchenTransfer(m, t.id, item);
      await this.changeKitchen(m, item, num(t.quantity));
      await repo.remove(t);
    });
    return { deleted: true };
  }

  // ── History ──────────────────────────────────────────────────────────────

  async history(opts: { limit?: number }): Promise<KitchenHistoryRow[]> {
    const limit = Math.min(Math.max(opts.limit ?? 300, 1), 1000);
    const [receipts, productions, transfers, returns] = await Promise.all([
      this.dataSource.getRepository(KitchenReceipt).find({
        relations: { item: true },
        order: { received_at: 'DESC' },
        take: limit,
      }),
      this.dataSource.getRepository(KitchenProduction).find({
        relations: { item: true, inputs: { item: true } },
        order: { produced_at: 'DESC' },
        take: limit,
      }),
      this.dataSource.getRepository(KitchenTransfer).find({
        relations: { item: true, branch: true },
        order: { transferred_at: 'DESC' },
        take: limit,
      }),
      this.dataSource.getRepository(StockResetLine).find({
        where: {
          place: StockPlace.KITCHEN,
          active: true,
          quantity: LessThan(0),
          reset: { action: StockResetAction.RETURN },
        },
        relations: { item: true, reset: true },
        order: { created_at: 'DESC' },
        take: limit,
      }),
    ]);
    const rows: KitchenHistoryRow[] = [
      ...receipts.map((r) => ({
        id: r.id,
        kind: 'RECEIVED' as const,
        at: r.received_at,
        item_id: r.item_id,
        item_name: r.item?.name ?? '',
        unit: r.unit_name,
        quantity: num(r.quantity),
        branch_name: null,
        batches: null,
        cost: null,
        inputs: [],
        note: r.note,
      })),
      ...productions.map((p) => ({
        id: p.id,
        kind: 'MADE' as const,
        at: p.produced_at,
        item_id: p.item_id,
        item_name: p.item?.name ?? '',
        unit: p.unit_name,
        quantity: num(p.quantity),
        branch_name: null,
        batches: num(p.batches),
        cost: num(p.cost),
        inputs: (p.inputs ?? []).map((i) => ({
          item_name: i.item?.name ?? '',
          unit: i.unit_name,
          quantity: num(i.quantity),
        })),
        note: p.note,
      })),
      ...transfers.map((t) => ({
        id: t.id,
        kind: 'SENT' as const,
        at: t.transferred_at,
        item_id: t.item_id,
        item_name: t.item?.name ?? '',
        unit: t.unit_name,
        quantity: num(t.quantity),
        branch_name: t.branch?.name ?? '',
        batches: null,
        cost: null,
        inputs: [],
        note: t.note,
      })),
      ...returns.map((l) => ({
        id: l.reset_id,
        kind: 'RETURNED' as const,
        at: l.reset.created_at,
        item_id: l.item_id,
        item_name: l.item?.name ?? '',
        unit: l.unit_name,
        quantity: -num(l.quantity),
        branch_name: null,
        batches: null,
        cost: null,
        inputs: [],
        note: l.reset.note,
      })),
    ];
    return rows
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
      .slice(0, limit);
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private async lockKitchenRow(
    m: EntityManager,
    itemId: string,
  ): Promise<KitchenStock> {
    await m.query(
      'INSERT IGNORE INTO `kitchen_stock` (`id`, `item_id`, `quantity`) VALUES (UUID(), ?, 0)',
      [itemId],
    );
    return m
      .getRepository(KitchenStock)
      .createQueryBuilder('k')
      .setLock('pessimistic_write')
      .where('k.item_id = :itemId', { itemId })
      .getOneOrFail();
  }

  // Adds `delta` to the kitchen's stock of an item; never below zero.
  private async changeKitchen(
    m: EntityManager,
    item: InventoryItem,
    delta: number,
    whyNegative?: (have: number) => string,
  ): Promise<void> {
    const row = await this.lockKitchenRow(m, item.id);
    const next = milli(num(row.quantity) + delta) / 1000;
    if (next < 0)
      throw new BadRequestException(
        whyNegative
          ? whyNegative(num(row.quantity))
          : `The kitchen doesn't have enough "${item.name}".`,
      );
    row.quantity = next;
    await m.getRepository(KitchenStock).save(row);
  }

  private async assertNameFree(m: EntityManager, name: string) {
    const clash = await m
      .getRepository(InventoryItem)
      .createQueryBuilder('i')
      .where('LOWER(i.name) = LOWER(:name)', { name })
      .getOne();
    if (clash)
      throw new ConflictException(
        `An item named "${clash.name}" already exists`,
      );
  }

  private async checkRecipe(
    m: EntityManager,
    lines: { item_id: string; quantity: number }[],
  ) {
    if (lines.length === 0)
      throw new BadRequestException(
        'A final product needs a recipe with at least one raw material.',
      );
    const ids = lines.map((l) => l.item_id);
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException('The same raw material is listed twice.');
    const found = await m.getRepository(InventoryItem).findBy({ id: In(ids) });
    const byId = new Map(found.map((i) => [i.id, i]));
    for (const id of ids) {
      const it = byId.get(id);
      if (!it) throw new BadRequestException(`Item ${id} not found`);
      if (it.kind !== 'RAW')
        throw new BadRequestException(
          `"${it.name}" is a final product; recipes use raw materials.`,
        );
    }
  }

  private async writeRecipe(
    m: EntityManager,
    finalId: string,
    lines: { item_id: string; quantity: number }[],
  ) {
    const repo = m.getRepository(KitchenRecipeLine);
    await repo.save(
      lines.map((l) =>
        repo.create({
          final_item_id: finalId,
          raw_item_id: l.item_id,
          quantity: l.quantity,
        }),
      ),
    );
  }
}
