import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import type { JwtPayload } from '../auth/auth.service';
import { Audit } from '../audit/audit.decorator';
import { MAX_SALES_IMPORT_BYTES } from './sales-import.parser';
import { SalesImportService } from './sales-import.service';

type Upload =
  | { buffer: Buffer; size: number; originalname: string }
  | undefined;
const uploadOptions = { limits: { fileSize: MAX_SALES_IMPORT_BYTES } };

// ADMIN+ only. Imports old sales from a cleaned ChillyPOS order history file.
@Controller('api/v1/sales-import')
@Roles(UserRole.ADMIN)
export class SalesImportController {
  constructor(private readonly importer: SalesImportService) {}

  // Shows what would be imported. Changes nothing.
  @Post('preview')
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  preview(
    @Body('branchId') branchId: string,
    @UploadedFile() file: Upload,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.importer.run(branchId, file, false, actor);
  }

  // Saves every order in the file in one go, or none if any row has a problem.
  @Audit('SALES_IMPORT', 'sales_import_batch')
  @Post('apply')
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  apply(
    @Body('branchId') branchId: string,
    @UploadedFile() file: Upload,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.importer.run(branchId, file, true, actor);
  }

  @Get('batches')
  batches() {
    return this.importer.listBatches();
  }

  // Undo: removes every order that one upload created.
  @Audit('SALES_IMPORT_UNDO', 'sales_import_batch')
  @Delete('batches/:id')
  undo(@Param('id', ParseUUIDPipe) id: string) {
    return this.importer.undoBatch(id);
  }
}
