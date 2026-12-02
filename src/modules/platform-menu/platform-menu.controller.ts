import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MAX_MENU_IMAGE_BYTES } from '../menu/menu-image.util';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { Audit } from '../audit/audit.decorator';
import {
  CopyFromWebsiteDto,
  CreatePlatformMenuItemDto,
  UpdatePlatformMenuItemDto,
} from './dto/platform-menu-item.dto';
import { PlatformMenuService } from './platform-menu.service';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';

// Private to the dashboard (every route needs a login). The website's public
// /api/v1/online feed never reads this, so platform menus cannot leak onto it.
@Controller('api/v1/platform-menu')
export class PlatformMenuController {
  constructor(private readonly service: PlatformMenuService) {}

  @Get()
  @Roles(UserRole.STAFF)
  findAll(@Query('platform') platform?: string) {
    return this.service.findAll(platform);
  }

  @Audit('PLATFORM_MENU_ITEM_CREATE', 'platform_menu_item')
  @Post()
  @Permission('platform_menus', PermissionLevel.EDIT)
  create(@Body() dto: CreatePlatformMenuItemDto) {
    return this.service.create(dto);
  }

  @Audit('PLATFORM_MENU_COPY', 'platform_menu_item')
  @Post('copy-from-website')
  @Permission('platform_menus', PermissionLevel.EDIT)
  copyFromWebsite(@Body() dto: CopyFromWebsiteDto) {
    return this.service.copyFromWebsite(dto.platform);
  }

  @Audit('PLATFORM_MENU_ITEM_UPDATE', 'platform_menu_item')
  @Patch(':id')
  @Permission('platform_menus', PermissionLevel.EDIT)
  update(@Param('id') id: string, @Body() dto: UpdatePlatformMenuItemDto) {
    return this.service.update(id, dto);
  }

  @Audit('PLATFORM_MENU_ITEM_DELETE', 'platform_menu_item')
  @Delete(':id')
  @Permission('platform_menus', PermissionLevel.EDIT)
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }

  // The item's photo. Needs a login, like the rest of the platform menu
  // (anyone who can read the menu for order taking can see its photos).
  // The dashboard adds ?v=<time> to the link, so it can be cached for long.
  @Get(':id/image')
  @Roles(UserRole.STAFF)
  @Header('Cache-Control', 'private, max-age=31536000, immutable')
  async getImage(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const image = await this.service.getImage(id);
    if (!image) throw new NotFoundException('No photo for this item');
    return new StreamableFile(image.data, { type: image.mime_type });
  }

  // Upload or replace the photo (multipart field "file").
  @Audit('PLATFORM_MENU_ITEM_IMAGE_UPLOAD', 'platform_menu_item')
  @Post(':id/image')
  @Permission('platform_menus', PermissionLevel.EDIT)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_MENU_IMAGE_BYTES } }),
  )
  uploadImage(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
  ) {
    return this.service.setImage(id, file);
  }

  @Audit('PLATFORM_MENU_ITEM_IMAGE_DELETE', 'platform_menu_item')
  @Delete(':id/image')
  @Permission('platform_menus', PermissionLevel.EDIT)
  deleteImage(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeImage(id);
  }
}
