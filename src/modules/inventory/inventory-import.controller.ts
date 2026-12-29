import {
  Body,
  Controller,
  Get,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';
import { Audit } from '../audit/audit.decorator';
import { MAX_IMPORT_BYTES } from '../menu-import/menu-import.parser';
import {
  InventoryImportService,
  type ImportUpload,
} from './inventory-import.service';

type Upload = ImportUpload | undefined;
const uploadOptions = { limits: { fileSize: MAX_IMPORT_BYTES } };

// Excel import of the inventory item list. Follows the Inventory permission.
@Controller('api/v1/inventory-import')
export class InventoryImportController {
  constructor(private readonly importer: InventoryImportService) {}

  @Get('template')
  @Permission('inventory', PermissionLevel.VIEW)
  async template(@Res() res: Response) {
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="inventory-items.xlsx"',
    );
    res.end(await this.importer.template());
  }

  @Post('preview')
  @Permission('inventory', PermissionLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  preview(@UploadedFile() file: Upload) {
    return this.importer.run(file, false);
  }

  @Audit('INVENTORY_ITEM_IMPORT', 'inventory_item')
  @Post('apply')
  @Permission('inventory', PermissionLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  apply(@UploadedFile() file: Upload, @Body('version') version?: string) {
    return this.importer.run(file, true, version);
  }
}
