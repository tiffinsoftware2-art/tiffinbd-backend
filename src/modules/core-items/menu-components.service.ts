import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { MenuItem } from '../menu/entities/menu-item.entity';
import { PlatformMenuItem } from '../platform-menu/entities/platform-menu-item.entity';
import { MenuComponentDto } from './dto/menu-component.dto';
import { CoreItem } from './entities/core-item.entity';
import { MenuItemComponent } from './entities/menu-item-component.entity';
import { PlatformMenuItemComponent } from './entities/platform-menu-item-component.entity';
import { normName, partsByName } from './menu-name.util';

// Which menu a combination belongs to:
//   menu     - website menu (Menu Management, menu_items)
//   platform - platform menus (Foodpanda, Pathao, …; platform_menu_items)
export type MenuKind = 'menu' | 'platform';

export interface MenuComponentView {
  core_item_id: string;
  core_item_name: string;
  core_item_active: boolean;
  quantity: number;
}

export interface FillResult {
  // Platform items that got core items now.
  filled: number;
  // Platform items that already had their own.
  already: number;
  // Names with no website item of the same name that has core items.
  no_match: string[];
  // Names used by several website items with different core items.
  differs: string[];
}

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);

// A menu item is made from core items: e.g. "Fried rice with chicken fry" =
// 1 × Fried rice + 2 × Chicken fry. This keeps that list for website and
// platform menu items. Optional: menu items without one work as before.
@Injectable()
export class MenuComponentsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  // Core items that can be put into a menu (active ones).
  async listCoreItems(): Promise<{ id: string; name: string }[]> {
    const rows = await this.dataSource.getRepository(CoreItem).find({
      where: { is_active: true },
      order: { name: 'ASC' },
    });
    return rows.map((c) => ({ id: c.id, name: c.name }));
  }

  // Every menu item's parts, keyed by menu item id (for showing them in lists).
  async listAll(kind: MenuKind): Promise<Record<string, MenuComponentView[]>> {
    const rows =
      kind === 'menu'
        ? await this.dataSource.getRepository(MenuItemComponent).find({
            relations: { core_item: true },
          })
        : await this.dataSource.getRepository(PlatformMenuItemComponent).find({
            relations: { core_item: true },
          });
    const out: Record<string, MenuComponentView[]> = {};
    for (const r of rows) {
      const key =
        kind === 'menu'
          ? (r as MenuItemComponent).menu_item_id
          : (r as PlatformMenuItemComponent).platform_menu_item_id;
      (out[key] ??= []).push(this.view(r));
    }
    for (const list of Object.values(out))
      list.sort((a, b) => a.core_item_name.localeCompare(b.core_item_name));
    return out;
  }

  async get(kind: MenuKind, menuItemId: string): Promise<MenuComponentView[]> {
    await this.assertMenuItem(this.dataSource.manager, kind, menuItemId);
    const rows = await this.componentsOf(
      this.dataSource.manager,
      kind,
      menuItemId,
    );
    return rows
      .map((r) => this.view(r))
      .sort((a, b) => a.core_item_name.localeCompare(b.core_item_name));
  }

  // Replaces the menu item's whole list of parts.
  async set(
    kind: MenuKind,
    menuItemId: string,
    lines: MenuComponentDto[],
  ): Promise<MenuComponentView[]> {
    const ids = lines.map((l) => l.core_item_id);
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException(
        'The same core item is listed twice. Put its full quantity on one line.',
      );
    await this.dataSource.transaction(async (m) => {
      // Waits for a running fill of the platform menus.
      if (kind === 'platform')
        await m.getRepository(PlatformMenuItem).findOne({
          where: { id: menuItemId },
          lock: { mode: 'pessimistic_write' },
        });
      await this.assertMenuItem(m, kind, menuItemId);
      const current = new Set(
        (await this.componentsOf(m, kind, menuItemId)).map(
          (r) => r.core_item_id,
        ),
      );
      const found = ids.length
        ? await m.getRepository(CoreItem).findBy({ id: In(ids) })
        : [];
      const byId = new Map(found.map((c) => [c.id, c]));
      for (const id of ids) {
        const c = byId.get(id);
        if (!c) throw new BadRequestException(`Core item ${id} not found`);
        // Inactive core items already in this menu item may stay.
        if (!c.is_active && !current.has(id))
          throw new BadRequestException(
            `"${c.name}" is inactive and can't be added to a menu.`,
          );
      }
      if (kind === 'menu') {
        const repo = m.getRepository(MenuItemComponent);
        await repo.delete({ menu_item_id: menuItemId });
        if (lines.length)
          await repo.save(
            lines.map((l) =>
              repo.create({
                menu_item_id: menuItemId,
                core_item_id: l.core_item_id,
                quantity: l.quantity,
              }),
            ),
          );
      } else {
        const repo = m.getRepository(PlatformMenuItemComponent);
        await repo.delete({ platform_menu_item_id: menuItemId });
        if (lines.length)
          await repo.save(
            lines.map((l) =>
              repo.create({
                platform_menu_item_id: menuItemId,
                core_item_id: l.core_item_id,
                quantity: l.quantity,
              }),
            ),
          );
      }
    });
    return this.get(kind, menuItemId);
  }

  // Gives every platform menu item that has no core items the ones of the
  // website menu item with the same name, on all platforms. Items that already
  // have their own are never changed.
  async fillPlatformsFromWebsite(): Promise<FillResult> {
    return this.dataSource.transaction(async (m) => {
      // Locked first, so a save of one item's core items (see set) and another
      // fill wait for this one, and what is read below is current.
      const platformItems = await m
        .getRepository(PlatformMenuItem)
        .find({ lock: { mode: 'pessimistic_write' } });
      const website = await m.getRepository(MenuItem).find();
      const byName = partsByName(
        website,
        await m.getRepository(MenuItemComponent).find(),
      );
      const platformParts = await m
        .getRepository(PlatformMenuItemComponent)
        .find();

      const have = new Set(platformParts.map((c) => c.platform_menu_item_id));
      const repo = m.getRepository(PlatformMenuItemComponent);
      const rows: PlatformMenuItemComponent[] = [];
      const noMatch = new Set<string>();
      const differs = new Set<string>();
      let filled = 0;
      let already = 0;
      for (const item of platformItems) {
        if (have.has(item.id)) {
          already++;
          continue;
        }
        const parts = byName.get(normName(item.name));
        if (parts === undefined) noMatch.add(item.name);
        else if (parts === null) differs.add(item.name);
        else {
          filled++;
          for (const p of parts)
            rows.push(
              repo.create({
                platform_menu_item_id: item.id,
                core_item_id: p.core_item_id,
                quantity: num(p.quantity),
              }),
            );
        }
      }
      if (rows.length) await repo.save(rows);
      return {
        filled,
        already,
        no_match: [...noMatch].sort(),
        differs: [...differs].sort(),
      };
    });
  }

  // How many menu items (website + platform) use this core item.
  async countUses(coreItemId: string): Promise<number> {
    const [a, b] = await Promise.all([
      this.dataSource
        .getRepository(MenuItemComponent)
        .countBy({ core_item_id: coreItemId }),
      this.dataSource
        .getRepository(PlatformMenuItemComponent)
        .countBy({ core_item_id: coreItemId }),
    ]);
    return a + b;
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private async assertMenuItem(
    m: EntityManager,
    kind: MenuKind,
    id: string,
  ): Promise<void> {
    const exists =
      kind === 'menu'
        ? await m.getRepository(MenuItem).existsBy({ id })
        : await m.getRepository(PlatformMenuItem).existsBy({ id });
    if (!exists) throw new NotFoundException(`Menu item ${id} not found`);
  }

  private componentsOf(
    m: EntityManager,
    kind: MenuKind,
    id: string,
  ): Promise<(MenuItemComponent | PlatformMenuItemComponent)[]> {
    return kind === 'menu'
      ? m.getRepository(MenuItemComponent).find({
          where: { menu_item_id: id },
          relations: { core_item: true },
        })
      : m.getRepository(PlatformMenuItemComponent).find({
          where: { platform_menu_item_id: id },
          relations: { core_item: true },
        });
  }

  private view(
    r: MenuItemComponent | PlatformMenuItemComponent,
  ): MenuComponentView {
    return {
      core_item_id: r.core_item_id,
      core_item_name: r.core_item?.name ?? '',
      core_item_active: r.core_item?.is_active ?? false,
      quantity: num(r.quantity),
    };
  }
}
