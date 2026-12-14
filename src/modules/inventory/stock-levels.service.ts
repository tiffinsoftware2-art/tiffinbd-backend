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
import { BranchStockService } from './branch-stock.service';
import {
  CreateRefillDto,
  HandleRefillDto,
  SetOutletLevelDto,
} from './dto/stock-levels.dto';
import { BranchStock } from './entities/branch-stock.entity';
import { InventoryItem } from './entities/inventory-item.entity';
import {
  BranchItemLevel,
  RefillRequest,
  RefillSource,
} from './entities/stock-levels.entities';
import { InventoryService } from './inventory.service';
import { KitchenService } from './kitchen.service';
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
        source: item.kind === 'FINAL' ? 'KITCHEN' : 'CENTRAL',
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
