import {
  Controller,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';
import { Audit } from '../audit/audit.decorator';
import { MAX_IMPORT_BYTES } from '../menu-import/menu-import.parser';
import {
  RecipeImportService,
  type ImportUpload,
} from './recipe-import.service';

type Upload = ImportUpload | undefined;
const uploadOptions = { limits: { fileSize: MAX_IMPORT_BYTES } };

// Recipe import from the "Export recipes" Excel layout. preview changes
// nothing; apply saves only when every row is fine. Needs Edit on the page
// the recipes belong to.
@Controller('api/v1/recipe-import')
export class RecipeImportController {
  constructor(private readonly importer: RecipeImportService) {}

  @Post('core-items/preview')
  @Permission('core_items', PermissionLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  previewCoreItems(@UploadedFile() file: Upload) {
    return this.importer.run('core-items', file, false);
  }

  @Audit('RECIPE_IMPORT', 'recipe')
  @Post('core-items/apply')
  @Permission('core_items', PermissionLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  applyCoreItems(@UploadedFile() file: Upload) {
    return this.importer.run('core-items', file, true);
  }

  @Post('kitchen/preview')
  @Permission('kitchen_recipes', PermissionLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  previewKitchen(@UploadedFile() file: Upload) {
    return this.importer.run('kitchen', file, false);
  }

  @Audit('RECIPE_IMPORT', 'recipe')
  @Post('kitchen/apply')
  @Permission('kitchen_recipes', PermissionLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  applyKitchen(@UploadedFile() file: Upload) {
    return this.importer.run('kitchen', file, true);
  }

  @Post('menu/preview')
  @Permission('menu', PermissionLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  previewMenu(@UploadedFile() file: Upload) {
    return this.importer.run('menu', file, false);
  }

  @Audit('RECIPE_IMPORT', 'recipe')
  @Post('menu/apply')
  @Permission('menu', PermissionLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  applyMenu(@UploadedFile() file: Upload) {
    return this.importer.run('menu', file, true);
  }

  @Post('platform/preview')
  @Permission('platform_menus', PermissionLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  previewPlatform(@UploadedFile() file: Upload) {
    return this.importer.run('platform', file, false);
  }

  @Audit('RECIPE_IMPORT', 'recipe')
  @Post('platform/apply')
  @Permission('platform_menus', PermissionLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  applyPlatform(@UploadedFile() file: Upload) {
    return this.importer.run('platform', file, true);
  }
}
