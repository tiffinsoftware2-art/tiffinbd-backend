import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';
import { Audit } from '../audit/audit.decorator';
import { CoreItemsService } from './core-items.service';
import { RecipeExportService } from '../inventory/recipe-export.service';
import { CreateCoreItemDto, UpdateCoreItemDto } from './dto/core-item.dto';

// Core food items and their recipes: their own section of the dashboard. Access per job title
// is set on the Permissions page ('core_items' area).
@Controller('api/v1/core-items')
export class CoreItemsController {
  constructor(
    private readonly coreItems: CoreItemsService,
    private readonly recipes: RecipeExportService,
  ) {}

  // Download of these recipes as Excel (default) or PDF.
  @Get('export')
  @Permission('core_items', PermissionLevel.VIEW)
  async exportRecipes(@Res() res: Response, @Query('format') format?: string) {
    const file = await this.recipes.export(
      'core-items',
      format === 'pdf' ? 'pdf' : 'xlsx',
    );
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.end(file.buffer);
  }


  @Get()
  @Permission('core_items', PermissionLevel.VIEW)
  findAll() {
    return this.coreItems.findAll();
  }

  // Inventory items that can go into a recipe.
  @Get('ingredients')
  @Permission('core_items', PermissionLevel.VIEW)
  ingredients() {
    return this.coreItems.listIngredients();
  }

  @Audit('CORE_ITEM_CREATE', 'core_item')
  @Post()
  @Permission('core_items', PermissionLevel.EDIT)
  create(@Body() dto: CreateCoreItemDto) {
    return this.coreItems.create(dto);
  }

  @Audit('CORE_ITEM_UPDATE', 'core_item')
  @Patch(':id')
  @Permission('core_items', PermissionLevel.EDIT)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCoreItemDto,
  ) {
    return this.coreItems.update(id, dto);
  }

  @Audit('CORE_ITEM_DELETE', 'core_item')
  @Delete(':id')
  @Permission('core_items', PermissionLevel.EDIT)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.coreItems.remove(id);
  }
}
