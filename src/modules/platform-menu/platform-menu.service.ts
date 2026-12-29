import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MenuItemComponent } from '../core-items/entities/menu-item-component.entity';
import { PlatformMenuItemComponent } from '../core-items/entities/platform-menu-item-component.entity';
import { normName, partsByName } from '../core-items/menu-name.util';
import { detectImageMime, MAX_MENU_IMAGE_BYTES } from '../menu/menu-image.util';
import { MenuService } from '../menu/menu.service';
import {
  CreatePlatformMenuItemDto,
  UpdatePlatformMenuItemDto,
} from './dto/platform-menu-item.dto';
import { PlatformMenuItemImage } from './entities/platform-menu-item-image.entity';
import { PlatformMenuItem } from './entities/platform-menu-item.entity';
import {
  PLATFORM_MENU_SOURCES,
  PlatformMenuSource,
} from './platform-menu.constants';

@Injectable()
export class PlatformMenuService {
  constructor(
    @InjectRepository(PlatformMenuItem)
    private readonly repo: Repository<PlatformMenuItem>,
    @InjectRepository(PlatformMenuItemImage)
    private readonly imageRepo: Repository<PlatformMenuItemImage>,
    @InjectRepository(MenuItemComponent)
    private readonly websitePartRepo: Repository<MenuItemComponent>,
    private readonly menuService: MenuService,
  ) {}

  // Without a platform, returns every platform's items (for the dashboard
  // overview); with one, only that platform's menu.
  async findAll(platform?: string): Promise<PlatformMenuItem[]> {
    if (platform !== undefined && !this.isPlatform(platform)) {
      throw new BadRequestException(
        `platform must be one of: ${PLATFORM_MENU_SOURCES.join(', ')}`,
      );
    }
    const [items, images] = await Promise.all([
      this.repo.find({
        where: platform ? { platform } : {},
        order: {
          platform: 'ASC',
          category: 'ASC',
          serial: 'DESC',
          name: 'ASC',
        },
      }),
      // Only which items have a photo, and when it changed: never the bytes.
      this.imageRepo.find({
        select: { platform_menu_item_id: true, updated_at: true },
      }),
    ]);
    const versionById = new Map(
      images.map((i) => [i.platform_menu_item_id, i.updated_at.getTime()]),
    );
    for (const item of items)
      item.uploaded_image_version = versionById.get(item.id) ?? null;
    return items;
  }

  async create(dto: CreatePlatformMenuItemDto): Promise<PlatformMenuItem> {
    await this.assertNameFree(dto.platform, dto.name.trim());
    return this.repo.save(
      this.repo.create({
        platform: dto.platform,
        name: dto.name.trim(),
        category: dto.category?.trim() || null,
        price: dto.price,
        is_active: dto.is_active ?? true,
        serial: dto.serial ?? null,
      }),
    );
  }

  async update(
    id: string,
    dto: UpdatePlatformMenuItemDto,
  ): Promise<PlatformMenuItem> {
    const item = await this.get(id);
    if (dto.name !== undefined && dto.name.trim() !== item.name) {
      await this.assertNameFree(item.platform, dto.name.trim(), item.id);
      item.name = dto.name.trim();
    }
    if (dto.category !== undefined)
      item.category = dto.category?.trim() || null;
    if (dto.price !== undefined) item.price = dto.price;
    if (dto.is_active !== undefined) item.is_active = dto.is_active;
    if (dto.serial !== undefined) item.serial = dto.serial ?? null;
    return this.repo.save(item);
  }

  // Orders keep their own copy of each line's name and price, so removing a
  // platform item never changes past orders.
  async remove(id: string): Promise<{ deleted: true }> {
    const item = await this.get(id);
    await this.imageRepo.delete({ platform_menu_item_id: item.id });
    await this.repo.remove(item);
    return { deleted: true };
  }

  // ── Uploaded photo ────────────────────────────────────────────────────────

  async getImage(id: string): Promise<PlatformMenuItemImage | null> {
    return this.imageRepo.findOneBy({ platform_menu_item_id: id });
  }

  async setImage(
    id: string,
    file: { buffer: Buffer; size: number } | undefined,
  ): Promise<{ uploaded_image_version: number }> {
    const item = await this.get(id);
    if (!file || !file.buffer?.length)
      throw new BadRequestException('No image file was sent');
    if (file.size > MAX_MENU_IMAGE_BYTES)
      throw new BadRequestException('Image is too large (max 2 MB)');
    // The real format comes from the file's first bytes, never its name.
    const mime = detectImageMime(file.buffer);
    if (!mime)
      throw new BadRequestException(
        'Only JPEG, PNG or WebP images are allowed',
      );
    await this.imageRepo.save(
      this.imageRepo.create({
        platform_menu_item_id: item.id,
        data: file.buffer,
        mime_type: mime,
      }),
    );
    const saved = await this.imageRepo.findOneByOrFail({
      platform_menu_item_id: item.id,
    });
    return { uploaded_image_version: saved.updated_at.getTime() };
  }

  async removeImage(id: string): Promise<{ deleted: true }> {
    await this.get(id);
    await this.imageRepo.delete({ platform_menu_item_id: id });
    return { deleted: true };
  }

  // One-time starter: copies the website menu onto a platform, to be edited
  // afterwards. Never overwrites: an item whose name already exists on that
  // platform is skipped, so it is safe to run again. The website menu itself
  // can hold several items with the same name; a platform menu keeps one per
  // name (the first), since (platform, name) is unique. A photo uploaded for
  // the website item is copied too, one item at a time, and so is what it is
  // "Made from", so the platform item takes the same stock. Where items sharing
  // a name are made from different things, none is copied and the name is
  // returned in `unclear`.
  async copyFromWebsite(
    platform: PlatformMenuSource,
  ): Promise<{ created: number; skipped: number; unclear: string[] }> {
    const [websiteItems, existing] = await Promise.all([
      this.menuService.findAllItems(),
      this.repo.find({ where: { platform }, select: ['name'] }),
    ]);
    const taken = new Set(existing.map((e) => e.name));

    const fresh: PlatformMenuItem[] = [];
    const photoFrom = new Map<PlatformMenuItem, string>(); // -> website item id
    for (const i of websiteItems) {
      const name = i.name.trim();
      if (taken.has(name)) continue;
      taken.add(name);
      const row = this.repo.create({
        platform,
        name,
        category: i.category?.name ?? null,
        price: Number(i.price),
        is_active: true,
        serial: i.serial ?? null,
      });
      fresh.push(row);
      if (i.uploaded_image_version) photoFrom.set(row, i.id);
    }
    const unclear: string[] = [];
    if (fresh.length > 0) {
      const byName = partsByName(
        websiteItems,
        await this.websitePartRepo.find(),
      );
      // Together, so items are never left behind without their core items.
      await this.repo.manager.transaction(async (m) => {
        await m.getRepository(PlatformMenuItem).save(fresh);
        const rows: Partial<PlatformMenuItemComponent>[] = [];
        for (const row of fresh) {
          const parts = byName.get(normName(row.name));
          if (parts === null) unclear.push(row.name);
          for (const p of parts ?? [])
            rows.push({
              platform_menu_item_id: row.id,
              core_item_id: p.core_item_id,
              quantity: Number(p.quantity),
            });
        }
        if (rows.length)
          await m.getRepository(PlatformMenuItemComponent).save(rows);
      });
    }
    for (const [row, websiteId] of photoFrom) {
      const photo = await this.menuService.getImage(websiteId);
      if (!photo) continue;
      await this.imageRepo.save(
        this.imageRepo.create({
          platform_menu_item_id: row.id,
          data: photo.data,
          mime_type: photo.mime_type,
        }),
      );
    }
    return {
      created: fresh.length,
      skipped: websiteItems.length - fresh.length,
      unclear,
    };
  }

  private isPlatform(value: string): value is PlatformMenuSource {
    return (PLATFORM_MENU_SOURCES as readonly string[]).includes(value);
  }

  private async get(id: string): Promise<PlatformMenuItem> {
    const item = await this.repo.findOneBy({ id });
    if (!item)
      throw new NotFoundException(`Platform menu item ${id} not found`);
    return item;
  }

  private async assertNameFree(
    platform: PlatformMenuSource,
    name: string,
    exceptId?: string,
  ): Promise<void> {
    const clash = await this.repo.findOneBy({ platform, name });
    if (clash && clash.id !== exceptId) {
      throw new ConflictException(
        `"${name}" already exists on the ${platform} menu`,
      );
    }
  }
}
