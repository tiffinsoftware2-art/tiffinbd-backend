import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { InventoryItem } from '../inventory/entities/inventory-item.entity';
import {
  CreateCoreItemDto,
  IngredientDto,
  UpdateCoreItemDto,
} from './dto/core-item.dto';
import { CoreItemIngredient } from './entities/core-item-ingredient.entity';
import { CoreItem } from './entities/core-item.entity';
import { BranchCoreItem } from './entities/branch-core-item.entity';
import { MenuItemComponent } from './entities/menu-item-component.entity';
import { PlatformMenuItemComponent } from './entities/platform-menu-item-component.entity';
import { Branch } from '../branches/entities/branch.entity';
import { arrivedItemIds, outletStock, shortItemIds } from './recipe-ready.util';

export interface CoreItemIngredientView {
  item_id: string;
  item_name: string;
  unit: string;
  quantity: number;
  item_active: boolean;
  // Outlets that don't have enough of it for even one.
  short_at: string[];
}

export interface CoreItemView {
  id: string;
  name: string;
  description: string | null;
  is_active: boolean;
  // Active outlets where the recipe is paused: an ingredient isn't in stock
  // there, so orders take no stock for it until it is back.
  paused_at: string[];
  // How many active outlets there are.
  outlet_count: number;
  ingredients: CoreItemIngredientView[];
  created_at: Date;
  updated_at: Date;
}

interface OutletStock {
  name: string;
  // Stock by item id.
  have: Map<string, number>;
}

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);

// The core food items list (its own Core Items section). Every core item has
// a recipe of at least one inventory item; it is created and changed together
// with it, in one transaction, so a core item never exists without one.
@Injectable()
export class CoreItemsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(CoreItem) private readonly repo: Repository<CoreItem>,
    @InjectRepository(InventoryItem)
    private readonly inventoryItems: Repository<InventoryItem>,
  ) {}

  async findAll(): Promise<CoreItemView[]> {
    const rows = await this.repo
      .createQueryBuilder('c')
      .leftJoinAndSelect('c.ingredients', 'ing')
      .leftJoinAndSelect('ing.item', 'item')
      .leftJoinAndSelect('item.unit', 'unit')
      .orderBy('c.name', 'ASC')
      .addOrderBy('item.name', 'ASC')
      .getMany();
    const outlets = await this.outletsFor(rows);
    return rows.map((c) => this.view(c, outlets));
  }

  // Inventory items that can go into a recipe: every active one, bought or not
  // (a recipe is paused until they are in stock). Inactive items already in a
  // recipe are also listed so existing recipes can still be shown and edited.
  async listIngredients(): Promise<
    {
      id: string;
      code: string;
      name: string;
      unit: string;
      alt_unit: string | null;
      alt_per_base: number | null;
      is_active: boolean;
      purchased: boolean;
    }[]
  > {
    const rows = await this.inventoryItems
      .createQueryBuilder('i')
      .leftJoinAndSelect('i.unit', 'u')
      .leftJoinAndSelect('i.alt_unit', 'au')
      .where(
        '(i.is_active = 1 OR EXISTS (SELECT 1 FROM core_item_ingredients ci WHERE ci.item_id = i.id))',
      )
      .orderBy('i.name', 'ASC')
      .getMany();
    const bought = await arrivedItemIds(
      this.dataSource.manager,
      rows.map((i) => i.id),
    );
    return rows.map((i) => ({
      id: i.id,
      code: i.code,
      name: i.name,
      unit: i.unit?.name ?? '',
      alt_unit: i.alt_unit?.name ?? null,
      alt_per_base: i.alt_per_base === null ? null : Number(i.alt_per_base),
      is_active: i.is_active,
      // false: never bought yet.
      purchased: bought.has(i.id),
    }));
  }

  async create(dto: CreateCoreItemDto): Promise<CoreItemView> {
    const name = dto.name.trim().replace(/\s+/g, ' ');
    await this.assertNameFree(name);
    const id = await this.dataSource.transaction(async (m) => {
      await this.checkIngredients(m, dto.ingredients, true);
      const saved = await m.getRepository(CoreItem).save(
        m.getRepository(CoreItem).create({
          name,
          description: dto.description?.trim() || null,
          is_active: dto.is_active ?? true,
        }),
      );
      await this.writeRecipe(m, saved.id, dto.ingredients);
      return saved.id;
    });
    return this.getView(id);
  }

  async update(id: string, dto: UpdateCoreItemDto): Promise<CoreItemView> {
    await this.dataSource.transaction(async (m) => {
      const repo = m.getRepository(CoreItem);
      const c = await repo.findOneBy({ id });
      if (!c) throw new NotFoundException(`Core item ${id} not found`);
      if (dto.name !== undefined) {
        const name = dto.name.trim().replace(/\s+/g, ' ');
        if (name.toLowerCase() !== c.name.toLowerCase())
          await this.assertNameFree(name);
        c.name = name;
      }
      if (dto.description !== undefined)
        c.description = dto.description.trim() || null;
      if (dto.is_active !== undefined) c.is_active = dto.is_active;
      await repo.save(c);
      if (dto.ingredients !== undefined) {
        // Items already in the recipe may stay even if since deactivated.
        await this.checkIngredients(m, dto.ingredients, false, id);
        await m.getRepository(CoreItemIngredient).delete({ core_item_id: id });
        await this.writeRecipe(m, id, dto.ingredients);
      }
    });
    return this.getView(id);
  }

  // Deletes the core item and its recipe.
  async remove(id: string): Promise<{ deleted: true }> {
    const c = await this.repo.findOneBy({ id });
    if (!c) throw new NotFoundException(`Core item ${id} not found`);
    const inMenus =
      (await this.dataSource
        .getRepository(MenuItemComponent)
        .countBy({ core_item_id: id })) +
      (await this.dataSource
        .getRepository(PlatformMenuItemComponent)
        .countBy({ core_item_id: id }));
    const inBranches = await this.dataSource
      .getRepository(BranchCoreItem)
      .countBy({ core_item_id: id });
    if (inBranches > 0)
      throw new ConflictException(
        `"${c.name}" is assigned to ${inBranches} branch(es) and cannot be deleted. Remove it from those branches first, or deactivate it.`,
      );
    if (inMenus > 0)
      throw new ConflictException(
        `"${c.name}" is used in ${inMenus} menu item(s) and cannot be deleted. Remove it from those menus first, or deactivate it.`,
      );
    await this.repo.remove(c);
    return { deleted: true };
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  // Active outlets with their stock of these core items' ingredients.
  private async outletsFor(cores: CoreItem[]): Promise<OutletStock[]> {
    const branches = await this.dataSource
      .getRepository(Branch)
      .find({ where: { is_active: true }, order: { name: 'ASC' } });
    const stock = await outletStock(
      this.dataSource.manager,
      branches.map((b) => b.id),
      [...new Set(cores.flatMap((c) => c.ingredients.map((i) => i.item_id)))],
    );
    return branches.map((b) => ({
      name: b.name,
      have: stock.get(b.id) ?? new Map<string, number>(),
    }));
  }

  private async checkIngredients(
    m: EntityManager,
    lines: IngredientDto[],
    isNew: boolean,
    coreItemId?: string,
  ): Promise<void> {
    if (lines.length === 0)
      throw new BadRequestException(
        'A core item needs a recipe with at least one ingredient',
      );
    const ids = lines.map((l) => l.item_id);
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException(
        'The same ingredient is listed twice. Put its full quantity on one line.',
      );
    const found = await m.getRepository(InventoryItem).findBy({ id: In(ids) });
    const byId = new Map(found.map((i) => [i.id, i]));
    let current = new Set<string>();
    if (!isNew && coreItemId) {
      const existing = await m
        .getRepository(CoreItemIngredient)
        .findBy({ core_item_id: coreItemId });
      current = new Set(existing.map((e) => e.item_id));
    }
    for (const itemId of ids) {
      const it = byId.get(itemId);
      if (!it)
        throw new BadRequestException(`Inventory item ${itemId} not found`);
      // Lines already in this recipe are kept as they are.
      if (current.has(itemId)) continue;
      if (!it.is_active)
        throw new BadRequestException(
          `"${it.name}" is inactive and can't be added to a recipe.`,
        );
    }
  }

  private async writeRecipe(
    m: EntityManager,
    coreItemId: string,
    lines: IngredientDto[],
  ): Promise<void> {
    const repo = m.getRepository(CoreItemIngredient);
    await repo.save(
      lines.map((l) =>
        repo.create({
          core_item_id: coreItemId,
          item_id: l.item_id,
          quantity: l.quantity,
        }),
      ),
    );
  }

  private async getView(id: string): Promise<CoreItemView> {
    const c = await this.repo
      .createQueryBuilder('c')
      .leftJoinAndSelect('c.ingredients', 'ing')
      .leftJoinAndSelect('ing.item', 'item')
      .leftJoinAndSelect('item.unit', 'unit')
      .where('c.id = :id', { id })
      .orderBy('item.name', 'ASC')
      .getOneOrFail();
    return this.view(c, await this.outletsFor([c]));
  }

  private async assertNameFree(name: string): Promise<void> {
    const clash = await this.repo
      .createQueryBuilder('c')
      .where('LOWER(c.name) = LOWER(:name)', { name })
      .getOne();
    if (clash)
      throw new ConflictException(
        `A core item named "${clash.name}" already exists`,
      );
  }

  private view(c: CoreItem, outlets: OutletStock[]): CoreItemView {
    const short = outlets.map((o) => ({
      name: o.name,
      items: new Set(shortItemIds(c.ingredients ?? [], o.have)),
    }));
    return {
      id: c.id,
      name: c.name,
      description: c.description,
      is_active: c.is_active,
      paused_at: short.filter((o) => o.items.size > 0).map((o) => o.name),
      outlet_count: outlets.length,
      ingredients: (c.ingredients ?? []).map((i) => ({
        item_id: i.item_id,
        item_name: i.item?.name ?? '',
        unit: i.item?.unit?.name ?? '',
        quantity: num(i.quantity),
        item_active: i.item?.is_active ?? false,
        short_at: short
          .filter((o) => o.items.has(i.item_id))
          .map((o) => o.name),
      })),
      created_at: c.created_at,
      updated_at: c.updated_at,
    };
  }
}
