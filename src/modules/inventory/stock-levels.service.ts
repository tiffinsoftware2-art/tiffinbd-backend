import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { BRANCH_BOUND_ROLES } from '../../common/permissions/permission-catalog';
import type { JwtPayload } from '../auth/auth.service';
import { Branch } from '../branches/entities/branch.entity';
import { BranchCoreItem } from '../core-items/entities/branch-core-item.entity';
import { CoreItemIngredient } from '../core-items/entities/core-item-ingredient.entity';
import { MenuItemComponent } from '../core-items/entities/menu-item-component.entity';
import { PlatformMenuItemComponent } from '../core-items/entities/platform-menu-item-component.entity';
import { BranchStockService } from './branch-stock.service';
import {
  CreateRefillDto,
  HandleRefillDto,
  SetOutletLevelDto,
} from './dto/stock-levels.dto';
import { BranchStock } from './entities/branch-stock.entity';
import { InventoryItem } from './entities/inventory-item.entity';
import { KitchenStock } from './entities/kitchen.entities';
import {
  BranchItemLevel,
  RefillRequest,
  RefillSource,
} from './entities/stock-levels.entities';
import { InventoryService } from './inventory.service';
import { KitchenService } from './kitchen.service';
import { computeNeeds, DEFAULT_PORTIONS, NeedStatus } from './stock-needs.util';
import { unitCosts } from './unit-cost.util';

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const money = (v: number): number => Math.round(v * 100) / 100;

export interface OutletLevelRow {
  id: string | null;
  branch_id: string;
  branch_name: string;
  item_id: string;
  item_name: string;
  unit: string;
  kind: 'RAW' | 'FINAL';
  on_hand: number;
  min_quantity: number;
  reorder_quantity: number | null;
  low: boolean;
  // How much to ask for: ROQ, else enough to get back to the minimum.
  suggested: number;
  // Raw items come from central, final products from the Central Kitchen.
  source: RefillSource;
  pending_request_id: string | null;
}

// One item an outlet is short of.
export interface NeedRow {
  item_id: string;
  item_name: string;
  unit: string;
  kind: 'RAW' | 'FINAL';
  on_hand: number;
  needed: number;
  status: NeedStatus;
  // Core items made with it.
  used_in: string[];
  suggested: number;
  // Who can be asked, and whether they have any now (not how much).
  central: { allowed: boolean; has_stock: boolean };
  kitchen: { allowed: boolean; has_stock: boolean };
  pending: { id: string; source: RefillSource; quantity: number } | null;
}

// Outlet minimums (reorder levels), low stock, refill requests, and the
// central Reorder report (ROL / ROQ).
@Injectable()
export class StockLevelsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly branchStock: BranchStockService,
    private readonly inventory: InventoryService,
    private readonly kitchen: KitchenService,
  ) {}

  // ── Outlet minimums ──────────────────────────────────────────────────────

  // Every outlet minimum in scope with what the outlet has now. `lowOnly`:
  // only the items at or below their minimum.
  async outletLevels(
    user: JwtPayload,
    opts: { branchId?: string; lowOnly?: boolean },
  ): Promise<OutletLevelRow[]> {
    const branchId = this.branchStock.resolveBranch(user, opts.branchId);
    const levels = await this.dataSource.getRepository(BranchItemLevel).find({
      where: branchId ? { branch_id: branchId } : {},
      relations: { branch: true, item: { unit: true } },
    });
    if (levels.length === 0) return [];
    const branchIds = [...new Set(levels.map((l) => l.branch_id))];
    const [stock, pending] = await Promise.all([
      this.dataSource
        .getRepository(BranchStock)
        .findBy({ branch_id: In(branchIds) }),
      this.dataSource
        .getRepository(RefillRequest)
        .findBy({ branch_id: In(branchIds), status: 'PENDING' }),
    ]);
    const have = new Map(
      stock.map((s) => [`${s.branch_id}:${s.item_id}`, num(s.quantity)]),
    );
    const pend = new Map(
      pending.map((p) => [`${p.branch_id}:${p.item_id}`, p.id]),
    );
    const rows = levels
      .filter((l) => l.branch?.is_active !== false)
      .map((l): OutletLevelRow => {
        const key = `${l.branch_id}:${l.item_id}`;
        const onHand = have.get(key) ?? 0;
        const min = num(l.min_quantity);
        const roq =
          l.reorder_quantity === null ? null : num(l.reorder_quantity);
        const low = onHand <= min;
        return {
          id: l.id,
          branch_id: l.branch_id,
          branch_name: l.branch?.name ?? '',
          item_id: l.item_id,
          item_name: l.item?.name ?? '',
          unit: l.item?.unit?.name ?? '',
          kind: l.item?.kind ?? 'RAW',
          on_hand: onHand,
          min_quantity: min,
          reorder_quantity: roq,
          low,
          suggested: r3(roq ?? (Math.max(min - onHand, 0) || min)),
          source: l.item?.kind === 'FINAL' ? 'KITCHEN' : 'CENTRAL',
          pending_request_id: pend.get(key) ?? null,
        };
      })
      .filter((r) => !opts.lowOnly || r.low);
    return rows.sort(
      (a, b) =>
        Number(b.low) - Number(a.low) ||
        a.branch_name.localeCompare(b.branch_name) ||
        a.item_name.localeCompare(b.item_name),
    );
  }

  // Set (or change) an outlet's minimum for an item.
  async setOutletLevel(user: JwtPayload, dto: SetOutletLevelDto) {
    const branchId = this.requireBranch(user, dto.branch_id);
    const item = await this.dataSource
      .getRepository(InventoryItem)
      .findOneBy({ id: dto.item_id });
    if (!item) throw new NotFoundException(`Item ${dto.item_id} not found`);
    const repo = this.dataSource.getRepository(BranchItemLevel);
    const existing = await repo.findOneBy({
      branch_id: branchId,
      item_id: item.id,
    });
    const row =
      existing ?? repo.create({ branch_id: branchId, item_id: item.id });
    row.min_quantity = dto.min_quantity;
    row.reorder_quantity = dto.reorder_quantity ?? null;
    await repo.save(row);
    return { ok: true };
  }

  async removeOutletLevel(user: JwtPayload, id: string) {
    const repo = this.dataSource.getRepository(BranchItemLevel);
    const row = await repo.findOneBy({ id });
    if (!row) throw new NotFoundException(`Minimum ${id} not found`);
    this.branchStock.resolveBranch(user, row.branch_id);
    await repo.remove(row);
    return { deleted: true };
  }

  // ── What the outlet is short of ──────────────────────────────────────────

  // Every ingredient of the core items the outlet makes (assigned to it, or
  // part of any menu item), and every item at or below its minimum, that the
  // outlet doesn't have enough of.
  async needs(user: JwtPayload, requested?: string): Promise<NeedRow[]> {
    const branchId = this.requireBranch(user, requested);
    const ds = this.dataSource;
    const branch = await ds.getRepository(Branch).findOneBy({ id: branchId });
    if (!branch) throw new NotFoundException(`Outlet ${branchId} not found`);
    if (!branch.is_active) return [];

    const [assigned, menuParts, platformParts, levels, stock, pending] =
      await Promise.all([
        ds.getRepository(BranchCoreItem).findBy({ branch_id: branchId }),
        ds.getRepository(MenuItemComponent).find(),
        ds.getRepository(PlatformMenuItemComponent).find(),
        ds.getRepository(BranchItemLevel).find({
          where: { branch_id: branchId },
          relations: { item: { unit: true } },
        }),
        ds.getRepository(BranchStock).findBy({ branch_id: branchId }),
        ds
          .getRepository(RefillRequest)
          .findBy({ branch_id: branchId, status: 'PENDING' }),
      ]);
    const portions = new Map(
      assigned.map((a) => [a.core_item_id, num(a.min_quantity)]),
    );
    const coreIds = [
      ...new Set(
        [...assigned, ...menuParts, ...platformParts].map(
          (x) => x.core_item_id,
        ),
      ),
    ];
    const recipe = coreIds.length
      ? await ds.getRepository(CoreItemIngredient).find({
          where: { core_item_id: In(coreIds) },
          relations: { core_item: true, item: { unit: true } },
        })
      : [];
    const lines = recipe.filter((r) => r.core_item?.is_active);

    const items = new Map<string, InventoryItem>(
      [...lines, ...levels].map((x) => [x.item_id, x.item]),
    );
    const needs = computeNeeds({
      lines: lines.map((r) => ({
        item_id: r.item_id,
        core_item_name: r.core_item.name,
        quantity: num(r.quantity),
        portions: portions.get(r.core_item_id) ?? DEFAULT_PORTIONS,
      })),
      minimums: levels.map((l) => ({
        item_id: l.item_id,
        min: num(l.min_quantity),
        reorder_quantity:
          l.reorder_quantity === null ? null : num(l.reorder_quantity),
      })),
      onHand: new Map(stock.map((x) => [x.item_id, num(x.quantity)])),
    }).filter((n) => items.get(n.item_id)?.is_active);
    if (needs.length === 0) return [];

    const ids = needs.map((n) => n.item_id);
    const [central, kitchen] = await Promise.all([
      this.centralHas(ids),
      this.kitchenHas(ids),
    ]);
    const pend = new Map(pending.map((p) => [p.item_id, p]));
    return needs
      .map((n): NeedRow => {
        const item = items.get(n.item_id)!;
        const p = pend.get(n.item_id);
        const raw = item.kind === 'RAW';
        return {
          item_id: n.item_id,
          item_name: item.name,
          unit: item.unit?.name ?? '',
          kind: item.kind,
          on_hand: n.on_hand,
          needed: n.needed,
          status: n.status,
          used_in: n.used_in,
          suggested: n.suggested,
          central: { allowed: raw, has_stock: raw && central.has(n.item_id) },
          kitchen: { allowed: true, has_stock: kitchen.has(n.item_id) },
          pending: p
            ? { id: p.id, source: p.source, quantity: num(p.quantity) }
            : null,
        };
      })
      .sort(
        (a, b) =>
          Number(b.status === 'OUT') - Number(a.status === 'OUT') ||
          a.item_name.localeCompare(b.item_name),
      );
  }

  // Which of these items the central store has (its own stock: not what went
  // to the kitchen).
  private async centralHas(ids: string[]): Promise<Set<string>> {
    const rows: { item_id: string; q: string }[] = await this.dataSource.query(
      'SELECT item_id, SUM(q) AS q FROM (' +
        'SELECT item_id, quantity AS q FROM inventory_purchases WHERE item_id IN (?) ' +
        'UNION ALL SELECT item_id, -quantity AS q FROM inventory_transfers WHERE item_id IN (?) ' +
        'UNION ALL SELECT item_id, -quantity AS q FROM kitchen_receipts WHERE item_id IN (?) ' +
        'UNION ALL SELECT item_id, quantity AS q FROM stock_reset_lines ' +
        "WHERE place = 'CENTRAL' AND active = 1 AND item_id IN (?)" +
        ') x GROUP BY item_id',
      [ids, ids, ids, ids],
    );
    return new Set(rows.filter((r) => num(r.q) > 0).map((r) => r.item_id));
  }

  private async kitchenHas(ids: string[]): Promise<Set<string>> {
    const rows = await this.dataSource
      .getRepository(KitchenStock)
      .findBy({ item_id: In(ids) });
    return new Set(
      rows.filter((r) => num(r.quantity) > 0).map((r) => r.item_id),
    );
  }

  // ── Refill requests ──────────────────────────────────────────────────────

  async listRefills(
    user: JwtPayload,
    opts: { status?: string; branchId?: string; source?: string },
  ) {
    const branchId = this.branchStock.resolveBranch(user, opts.branchId);
    const qb = this.dataSource
      .getRepository(RefillRequest)
      .createQueryBuilder('r')
      .leftJoinAndSelect('r.branch', 'b')
      .leftJoinAndSelect('r.item', 'i')
      .orderBy('r.created_at', 'DESC')
      .take(500);
    if (branchId) qb.andWhere('r.branch_id = :b', { b: branchId });
    if (opts.status) qb.andWhere('r.status = :s', { s: opts.status });
    if (opts.source) qb.andWhere('r.source = :src', { src: opts.source });
    const rows = await qb.getMany();
    // Waiting requests first (stable: newest first inside each group).
    rows.sort(
      (a, b) =>
        Number(b.status === 'PENDING') - Number(a.status === 'PENDING'),
    );
    const ids = [...new Set(rows.map((r) => `${r.branch_id}:${r.item_id}`))];
    const stock = ids.length
      ? await this.dataSource.getRepository(BranchStock).findBy({
          branch_id: In([...new Set(rows.map((r) => r.branch_id))]),
        })
      : [];
    const have = new Map(
      stock.map((s) => [`${s.branch_id}:${s.item_id}`, num(s.quantity)]),
    );
    return rows.map((r) => ({
      id: r.id,
      branch_id: r.branch_id,
      branch_name: r.branch?.name ?? '',
      item_id: r.item_id,
      item_name: r.item?.name ?? '',
      unit: r.unit_name,
      quantity: num(r.quantity),
      source: r.source,
      status: r.status,
      note: r.note,
      fulfilled_quantity:
        r.fulfilled_quantity === null ? null : num(r.fulfilled_quantity),
      response_note: r.response_note,
      created_at: r.created_at,
      handled_at: r.handled_at,
      outlet_on_hand: have.get(`${r.branch_id}:${r.item_id}`) ?? 0,
    }));
  }

  // An outlet asks for more. One open request per outlet and item.
  async createRefill(user: JwtPayload, dto: CreateRefillDto) {
    const branchId = this.requireBranch(user, dto.branch_id);
    const branch = await this.dataSource
      .getRepository(Branch)
      .findOneBy({ id: branchId });
    if (!branch) throw new NotFoundException(`Outlet ${branchId} not found`);
    if (!branch.is_active)
      throw new BadRequestException(`Outlet "${branch.name}" is inactive.`);
    const item = await this.dataSource
      .getRepository(InventoryItem)
      .findOne({ where: { id: dto.item_id }, relations: { unit: true } });
    if (!item) throw new NotFoundException(`Item ${dto.item_id} not found`);
    if (!item.is_active)
      throw new BadRequestException(`"${item.name}" is inactive.`);
    const source: RefillSource =
      dto.source ?? (item.kind === 'FINAL' ? 'KITCHEN' : 'CENTRAL');
    if (source === 'CENTRAL' && item.kind === 'FINAL')
      throw new BadRequestException(
        `"${item.name}" is made in the Central Kitchen; ask the kitchen for it.`,
      );
    const repo = this.dataSource.getRepository(RefillRequest);
    const open = await repo.findOneBy({
      branch_id: branchId,
      item_id: item.id,
      status: 'PENDING',
    });
    if (open)
      throw new ConflictException(
        `${branch.name} already has an open request for "${item.name}". Cancel it first to ask again.`,
      );
    await repo.save(
      repo.create({
        branch_id: branchId,
        item_id: item.id,
        quantity: dto.quantity,
        unit_name: item.unit?.name ?? '',
        source,
        status: 'PENDING',
        note: dto.note?.trim() || null,
        requested_by: user.sub,
      }),
    );
    return { ok: true };
  }

  async cancelRefill(user: JwtPayload, id: string) {
    const r = await this.openRequest(id);
    this.branchStock.resolveBranch(user, r.branch_id);
    await this.close(r.id, 'CANCELLED', user.sub, null, null);
    return { ok: true };
  }

  // Central or the Central Kitchen sends the stock: a normal transfer is
  // made (same checks: can't send more than it has), then the request is
  // marked fulfilled.
  async fulfilRefill(
    user: JwtPayload,
    id: string,
    by: RefillSource,
    dto: HandleRefillDto,
  ) {
    const r = await this.openRequest(id);
    if (r.source !== by)
      throw new BadRequestException(
        r.source === 'KITCHEN'
          ? 'This request is for the Central Kitchen.'
          : 'This request is for the central store.',
      );
    if (BRANCH_BOUND_ROLES.includes(user.role))
      throw new ForbiddenException(
        'Only the central store or kitchen can fulfil requests.',
      );
    // Claim it first so two people can't both send it.
    const claimed = await this.dataSource
      .getRepository(RefillRequest)
      .update({ id, status: 'PENDING' }, { status: 'FULFILLED' });
    if (!claimed.affected)
      throw new ConflictException('This request was already handled.');
    const quantity = dto.quantity ?? num(r.quantity);
    const note = `Refill request${dto.note?.trim() ? `: ${dto.note.trim()}` : ''}`;
    try {
      if (by === 'CENTRAL')
        await this.inventory.createTransfers(
          {
            item_id: r.item_id,
            lines: [{ branch_id: r.branch_id, quantity }],
            note,
          },
          user.sub,
        );
      else
        await this.kitchen.send(
          {
            item_id: r.item_id,
            lines: [{ branch_id: r.branch_id, quantity }],
            note,
          },
          user.sub,
          { allowRaw: true },
        );
    } catch (e) {
      // Nothing was sent: reopen the request.
      await this.dataSource
        .getRepository(RefillRequest)
        .update({ id }, { status: 'PENDING' });
      throw e;
    }
    await this.close(
      id,
      'FULFILLED',
      user.sub,
      quantity,
      dto.note?.trim() || null,
    );
    return { ok: true };
  }

  async rejectRefill(user: JwtPayload, id: string, dto: HandleRefillDto) {
    await this.openRequest(id);
    if (BRANCH_BOUND_ROLES.includes(user.role))
      throw new ForbiddenException(
        'Only the central store or kitchen can reject requests.',
      );
    await this.close(id, 'REJECTED', user.sub, null, dto.note?.trim() || null);
    return { ok: true };
  }

  // ── Reorder report (ROL / ROQ) ───────────────────────────────────────────

  async reorderReport(user: JwtPayload) {
    const items = await this.inventory.findAllItems();
    const costs = await unitCosts(this.dataSource.manager);
    const central = items
      .filter(
        (i) => i.kind === 'RAW' && i.is_active && i.reorder_level !== null,
      )
      .map((i) => {
        const rol = num(i.reorder_level);
        const roq = i.reorder_quantity;
        const low = i.stock <= rol;
        const order = low ? r3(roq ?? (Math.max(rol - i.stock, 0) || rol)) : 0;
        return {
          item_id: i.id,
          item_name: i.name,
          unit: i.unit,
          central_stock: i.stock,
          reorder_level: rol,
          reorder_quantity: roq,
          low,
          order_quantity: order,
          estimated_cost: money(order * (costs.get(i.id) ?? 0)),
        };
      })
      .sort(
        (a, b) =>
          Number(b.low) - Number(a.low) ||
          a.item_name.localeCompare(b.item_name),
      );
    const outlets = await this.outletLevels(user, { lowOnly: true });
    return {
      generated_at: new Date(),
      central,
      central_to_order: central.filter((c) => c.low).length,
      central_estimated_cost: money(
        central.reduce((s, c) => s + c.estimated_cost, 0),
      ),
      untracked_items: items.filter(
        (i) => i.kind === 'RAW' && i.is_active && i.reorder_level === null,
      ).length,
      outlets,
    };
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private requireBranch(user: JwtPayload, requested?: string): string {
    const id = this.branchStock.resolveBranch(user, requested);
    if (!id) throw new BadRequestException('Choose an outlet.');
    return id;
  }

  private async openRequest(id: string): Promise<RefillRequest> {
    const r = await this.dataSource
      .getRepository(RefillRequest)
      .findOneBy({ id });
    if (!r) throw new NotFoundException(`Refill request ${id} not found`);
    if (r.status !== 'PENDING')
      throw new ConflictException('This request was already handled.');
    return r;
  }

  private async close(
    id: string,
    status: RefillRequest['status'],
    by: string | null,
    fulfilled: number | null,
    note: string | null,
  ) {
    await this.dataSource.getRepository(RefillRequest).update(
      { id },
      {
        status,
        handled_by: by,
        handled_at: new Date(),
        fulfilled_quantity: fulfilled,
        response_note: note,
      },
    );
  }
}
