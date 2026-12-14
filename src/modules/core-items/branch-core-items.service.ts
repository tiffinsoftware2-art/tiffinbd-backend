import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { BRANCH_BOUND_ROLES } from '../../common/permissions/permission-catalog';
import type { JwtPayload } from '../auth/auth.service';
import { Branch } from '../branches/entities/branch.entity';
import { BranchStockService } from '../inventory/branch-stock.service';
import { BranchStock } from '../inventory/entities/branch-stock.entity';
import {
  AssignBranchCoreItemsDto,
  UpdateBranchCoreItemDto,
} from './dto/branch-core-item.dto';
import { BranchCoreItem } from './entities/branch-core-item.entity';
import { CoreItemIngredient } from './entities/core-item-ingredient.entity';
import { CoreItem } from './entities/core-item.entity';

// OK: can make at least the minimum. LOW: can make some, but fewer than the
// minimum. OUT: can't make even one (an ingredient is missing or short).
export type CoreStatus = 'OK' | 'LOW' | 'OUT';

export interface IngredientStatus {
  item_id: string;
  item_name: string;
  unit: string;
  // Needed for one core item (from its recipe).
  need: number;
  // The branch's stock of it now.
  have: number;
  // How many core items this ingredient alone is enough for.
  enough_for: number;
  // Not enough for even one.
  missing: boolean;
  // Enough for fewer than the minimum.
  low: boolean;
}

export interface BranchCoreItemStatus {
  id: string;
  branch_id: string;
  core_item_id: string;
  core_item_name: string;
  core_item_active: boolean;
  min_quantity: number;
  // How many the branch can make now (limited by its scarcest ingredient).
  can_make: number;
  status: CoreStatus;
  ingredients: IngredientStatus[];
}

export interface BranchCoreSummary {
  branch_id: string;
  branch_name: string;
  total: number;
  ok: number;
  low: number;
  out: number;
}

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const milli = (v: number): number => Math.round(v * 1000);

// Which core items each branch makes, and whether its own stock covers them.
// Worked out live from each core item's recipe and the branch's stock.
@Injectable()
export class BranchCoreItemsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly stock: BranchStockService,
  ) {}

  // One branch's core items with their stock status.
  async list(
    user: JwtPayload,
    requestedBranch?: string,
  ): Promise<BranchCoreItemStatus[]> {
    const branchId = this.requireBranch(user, requestedBranch);
    const map = await this.compute([branchId]);
    return map.get(branchId) ?? [];
  }

  // Every branch (Branch Manager / Staff: their own): how many core items are
  // OK, low and out.
  async overview(user: JwtPayload): Promise<BranchCoreSummary[]> {
    const own = this.stock.resolveBranch(user);
    const qb = this.dataSource
      .getRepository(Branch)
      .createQueryBuilder('b')
      .orderBy('b.name', 'ASC');
    if (BRANCH_BOUND_ROLES.includes(user.role))
      qb.where('b.id = :own', { own });
    else qb.where('b.is_active = 1');
    const branches = await qb.getMany();
    const map = await this.compute(branches.map((b) => b.id));
    return branches.map((b) => {
      const list = map.get(b.id) ?? [];
      return {
        branch_id: b.id,
        branch_name: b.name,
        total: list.length,
        ok: list.filter((x) => x.status === 'OK').length,
        low: list.filter((x) => x.status === 'LOW').length,
        out: list.filter((x) => x.status === 'OUT').length,
      };
    });
  }

  // Active core items, for the "add to this branch" picker.
  async coreItemOptions(): Promise<{ id: string; name: string }[]> {
    const rows = await this.dataSource
      .getRepository(CoreItem)
      .find({ where: { is_active: true }, order: { name: 'ASC' } });
    return rows.map((c) => ({ id: c.id, name: c.name }));
  }

  // Adds core items to a branch (already-added ones are skipped).
  async assign(
    user: JwtPayload,
    dto: AssignBranchCoreItemsDto,
  ): Promise<BranchCoreItemStatus[]> {
    const branchId = this.requireBranch(user, dto.branch_id);
    await this.dataSource.transaction(async (m) => {
      const branch = await m.getRepository(Branch).findOneBy({ id: branchId });
      if (!branch) throw new NotFoundException(`Branch ${branchId} not found`);
      if (!branch.is_active)
        throw new BadRequestException(`Branch "${branch.name}" is inactive.`);
      const ids = [...new Set(dto.core_item_ids)];
      const found = await m.getRepository(CoreItem).findBy({ id: In(ids) });
      const byId = new Map(found.map((c) => [c.id, c]));
      for (const id of ids) {
        const c = byId.get(id);
        if (!c) throw new BadRequestException(`Core item ${id} not found`);
        if (!c.is_active)
          throw new BadRequestException(`"${c.name}" is inactive.`);
      }
      const repo = m.getRepository(BranchCoreItem);
      const existing = new Set(
        (await repo.findBy({ branch_id: branchId, core_item_id: In(ids) })).map(
          (r) => r.core_item_id,
        ),
      );
      const toAdd = ids.filter((id) => !existing.has(id));
      if (toAdd.length)
        await repo.save(
          toAdd.map((core_item_id) =>
            repo.create({
              branch_id: branchId,
              core_item_id,
              min_quantity: dto.min_quantity ?? 10,
            }),
          ),
        );
    });
    return this.list(user, branchId);
  }

  async update(
    user: JwtPayload,
    id: string,
    dto: UpdateBranchCoreItemDto,
  ): Promise<{ updated: true }> {
    const repo = this.dataSource.getRepository(BranchCoreItem);
    const row = await repo.findOneBy({ id });
    if (!row) throw new NotFoundException(`Branch core item ${id} not found`);
    this.stock.resolveBranch(user, row.branch_id);
    row.min_quantity = dto.min_quantity;
    await repo.save(row);
    return { updated: true };
  }

  async remove(user: JwtPayload, id: string): Promise<{ deleted: true }> {
    const repo = this.dataSource.getRepository(BranchCoreItem);
    const row = await repo.findOneBy({ id });
    if (!row) throw new NotFoundException(`Branch core item ${id} not found`);
    this.stock.resolveBranch(user, row.branch_id);
    await repo.remove(row);
    return { deleted: true };
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private requireBranch(user: JwtPayload, requested?: string): string {
    const id = this.stock.resolveBranch(user, requested);
    if (!id) throw new BadRequestException('Choose a branch.');
    return id;
  }

  // Status of every assigned core item, for the given branches.
  private async compute(
    branchIds: string[],
  ): Promise<Map<string, BranchCoreItemStatus[]>> {
    const out = new Map<string, BranchCoreItemStatus[]>();
    if (branchIds.length === 0) return out;

    const assigned = await this.dataSource.getRepository(BranchCoreItem).find({
      where: { branch_id: In(branchIds) },
      relations: { core_item: true },
    });
    if (assigned.length === 0) return out;

    const coreIds = [...new Set(assigned.map((a) => a.core_item_id))];
    const recipeLines = await this.dataSource
      .getRepository(CoreItemIngredient)
      .find({
        where: { core_item_id: In(coreIds) },
        relations: { item: { unit: true } },
      });
    const recipeBy = new Map<string, CoreItemIngredient[]>();
    for (const r of recipeLines) {
      const list = recipeBy.get(r.core_item_id) ?? [];
      list.push(r);
      recipeBy.set(r.core_item_id, list);
    }

    const stockRows = await this.dataSource
      .getRepository(BranchStock)
      .findBy({ branch_id: In(branchIds) });
    const have = new Map<string, number>();
    for (const s of stockRows)
      have.set(`${s.branch_id}:${s.item_id}`, num(s.quantity));

    for (const a of assigned) {
      const min = num(a.min_quantity);
      const recipe = recipeBy.get(a.core_item_id) ?? [];
      const ingredients: IngredientStatus[] = recipe
        .map((r) => {
          const need = num(r.quantity);
          const h = have.get(`${a.branch_id}:${r.item_id}`) ?? 0;
          // Whole core items this ingredient covers (thousandths avoid float
          // noise, e.g. 0.3 / 0.1 must be 3).
          const enough =
            need > 0 ? Math.floor(milli(h) / milli(need)) : Infinity;
          return {
            item_id: r.item_id,
            item_name: r.item?.name ?? '',
            unit: r.item?.unit?.name ?? '',
            need,
            have: h,
            enough_for: enough,
            missing: enough < 1,
            low: enough >= 1 && enough < min,
          };
        })
        .sort((x, y) => x.enough_for - y.enough_for);
      const canMake = ingredients.length
        ? Math.min(...ingredients.map((i) => i.enough_for))
        : 0;
      const status: CoreStatus =
        canMake < 1 ? 'OUT' : canMake < min ? 'LOW' : 'OK';
      const list = out.get(a.branch_id) ?? [];
      list.push({
        id: a.id,
        branch_id: a.branch_id,
        core_item_id: a.core_item_id,
        core_item_name: a.core_item?.name ?? '',
        core_item_active: a.core_item?.is_active ?? false,
        min_quantity: min,
        can_make: Number.isFinite(canMake) ? canMake : 0,
        status,
        ingredients,
      });
      out.set(a.branch_id, list);
    }
    // Worst first: out, then low, then OK; then by name.
    const rank: Record<CoreStatus, number> = { OUT: 0, LOW: 1, OK: 2 };
    for (const list of out.values())
      list.sort(
        (x, y) =>
          rank[x.status] - rank[y.status] ||
          x.core_item_name.localeCompare(y.core_item_name),
      );
    return out;
  }
}
