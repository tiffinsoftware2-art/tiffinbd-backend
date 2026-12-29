import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';
import { Audit } from '../audit/audit.decorator';
import { SetMenuComponentsDto } from './dto/menu-component.dto';
import { MenuComponentsService } from './menu-components.service';
import { RecipeExportService } from '../inventory/recipe-export.service';

// Which core items (and how many of each) a menu item is made from.
//   /menu/...     - website menu items; access follows Menu Management
//   /platform/... - platform menu items; access follows Platform Menus
@Controller('api/v1/menu-components')
export class MenuComponentsController {
  constructor(
    private readonly components: MenuComponentsService,
    private readonly recipes: RecipeExportService,
  ) {}

  // Download of these recipes as Excel (default) or PDF.
  @Get('menu/export')
  @Permission('menu', PermissionLevel.VIEW)
  async exportRecipes(@Res() res: Response, @Query('format') format?: string) {
    const file = await this.recipes.export(
      'menu',
      format === 'pdf' ? 'pdf' : 'xlsx',
    );
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.end(file.buffer);
  }

  // Download of these recipes as Excel (default) or PDF.
  @Get('platform/export')
  @Permission('platform_menus', PermissionLevel.VIEW)
  async exportPlatformRecipes(@Res() res: Response, @Query('format') format?: string) {
    const file = await this.recipes.export(
      'platform',
      format === 'pdf' ? 'pdf' : 'xlsx',
    );
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.end(file.buffer);
  }


  // Active core items for the picker.
  @Get('core-items')
  @Permission([
    ['menu', PermissionLevel.VIEW],
    ['platform_menus', PermissionLevel.VIEW],
  ])
  coreItems() {
    return this.components.listCoreItems();
  }

  @Get('menu')
  @Permission('menu', PermissionLevel.VIEW)
  allMenu() {
    return this.components.listAll('menu');
  }

  @Get('menu/:id')
  @Permission('menu', PermissionLevel.VIEW)
  getMenu(@Param('id', ParseUUIDPipe) id: string) {
    return this.components.get('menu', id);
  }

  @Audit('MENU_ITEM_COMPONENTS_SET', 'menu_item')
  @Put('menu/:id')
  @Permission('menu', PermissionLevel.EDIT)
  setMenu(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetMenuComponentsDto,
  ) {
    return this.components.set('menu', id, dto.components);
  }

  @Get('platform')
  @Permission('platform_menus', PermissionLevel.VIEW)
  allPlatform() {
    return this.components.listAll('platform');
  }

  @Get('platform/:id')
  @Permission('platform_menus', PermissionLevel.VIEW)
  getPlatform(@Param('id', ParseUUIDPipe) id: string) {
    return this.components.get('platform', id);
  }

  // Fills platform items that have no core items from the website menu.
  @Audit('PLATFORM_MENU_COMPONENTS_FILL', 'platform_menu_item')
  @Post('platform/copy-from-website')
  @Permission('platform_menus', PermissionLevel.EDIT)
  fillPlatforms() {
    return this.components.fillPlatformsFromWebsite();
  }

  @Audit('PLATFORM_MENU_ITEM_COMPONENTS_SET', 'platform_menu_item')
  @Put('platform/:id')
  @Permission('platform_menus', PermissionLevel.EDIT)
  setPlatform(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetMenuComponentsDto,
  ) {
    return this.components.set('platform', id, dto.components);
  }
}
