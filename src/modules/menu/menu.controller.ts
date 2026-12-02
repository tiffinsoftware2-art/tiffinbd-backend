import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { Audit } from '../audit/audit.decorator';
import { CreateMenuCategoryDto, UpdateMenuCategoryDto } from './dto/menu-category.dto';
import { CreateMenuItemDto, UpdateMenuItemDto } from './dto/menu-item.dto';
import { MAX_MENU_IMAGE_BYTES } from './menu-image.util';
import { MenuService } from './menu.service';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';

@Controller('api/v1/menu')
export class MenuController {
  constructor(private readonly menuService: MenuService) {}

  @Get('categories')
  @Roles(UserRole.STAFF)
  findAllCategories() {
    return this.menuService.findAllCategories();
  }

  @Audit('MENU_CATEGORY_CREATE', 'menu_category')
  @Post('categories')
  @Permission('menu', PermissionLevel.EDIT)
  createCategory(@Body() dto: CreateMenuCategoryDto) {
    return this.menuService.createCategory(dto);
  }

  @Audit('MENU_CATEGORY_UPDATE', 'menu_category')
  @Patch('categories/:id')
  @Permission('menu', PermissionLevel.EDIT)
  updateCategory(@Param('id') id: string, @Body() dto: UpdateMenuCategoryDto) {
    return this.menuService.updateCategory(id, dto);
  }

  @Audit('MENU_CATEGORY_DELETE', 'menu_category')
  @Delete('categories/:id')
  @Permission('menu', PermissionLevel.EDIT)
  deleteCategory(@Param('id') id: string) {
    return this.menuService.deleteCategory(id);
  }

  @Get('items')
  @Roles(UserRole.STAFF)
  findAllItems() {
    return this.menuService.findAllItems();
  }

  @Audit('MENU_ITEM_CREATE', 'menu_item')
  @Post('items')
  @Permission('menu', PermissionLevel.EDIT)
  createItem(@Body() dto: CreateMenuItemDto) {
    return this.menuService.createItem(dto);
  }

  @Audit('MENU_ITEM_UPDATE', 'menu_item')
  @Patch('items/:id')
  @Permission('menu', PermissionLevel.EDIT)
  updateItem(@Param('id') id: string, @Body() dto: UpdateMenuItemDto) {
    return this.menuService.updateItem(id, dto);
  }

  // Upload a photo for the item (multipart field "file"). It replaces the
  // item's image links on the website until it is removed.
  @Audit('MENU_ITEM_IMAGE_UPLOAD', 'menu_item')
  @Post('items/:id/image')
  @Permission('menu', PermissionLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_MENU_IMAGE_BYTES } }))
  uploadImage(
    @Param('id') id: string,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
  ) {
    return this.menuService.setImage(id, file);
  }

  @Audit('MENU_ITEM_IMAGE_DELETE', 'menu_item')
  @Delete('items/:id/image')
  @Permission('menu', PermissionLevel.EDIT)
  deleteImage(@Param('id') id: string) {
    return this.menuService.removeImage(id);
  }

  @Audit('MENU_ITEM_DELETE', 'menu_item')
  @Delete('items/:id')
  @Permission('menu', PermissionLevel.EDIT)
  deleteItem(@Param('id') id: string) {
    return this.menuService.deleteItem(id);
  }
}
