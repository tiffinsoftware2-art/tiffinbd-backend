import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseFloatPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';
import { toDhakaDateStr } from '../../common/utils/dhaka-time';
import { Audit } from '../audit/audit.decorator';
import type { JwtPayload } from '../auth/auth.service';
import { MAX_IMPORT_BYTES } from '../menu-import/menu-import.parser';
import {
  CreateFinalProductDto,
  KitchenProduceDto,
  KitchenReceiveDto,
  KitchenReturnDto,
  KitchenSendDto,
  UpdateFinalProductDto,
} from './dto/kitchen.dto';
import type { ImportUpload } from './inventory-import.service';
import { KitchenReceiveImportService } from './kitchen-receive-import.service';
import { kitchenStockReport } from './kitchen-stock-report';
import { KitchenService } from './kitchen.service';
import { RecipeExportService } from './recipe-export.service';
import { buildPdf, buildXlsx } from './report-export';
import { StockResetService } from './stock-reset.service';

type Upload = ImportUpload | undefined;
const uploadOptions = { limits: { fileSize: MAX_IMPORT_BYTES } };

// Central Kitchen (D). Access per job title on the Permissions page
// ('kitchen' area).
@Controller('api/v1/kitchen')
export class KitchenController {
  constructor(
    private readonly kitchen: KitchenService,
    private readonly recipes: RecipeExportService,
    private readonly returns: StockResetService,
    private readonly receiveImport: KitchenReceiveImportService,
  ) {}

  // Download of these recipes as Excel (default) or PDF.
  @Get('recipes/export')
  @Permission('kitchen', PermissionLevel.VIEW)
  async exportRecipes(@Res() res: Response, @Query('format') format?: string) {
    const file = await this.recipes.export(
      'kitchen',
      format === 'pdf' ? 'pdf' : 'xlsx',
    );
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.end(file.buffer);
  }

  @Get('stock')
  @Permission('kitchen', PermissionLevel.VIEW)
  stock() {
    return this.kitchen.stock();
  }

  // The same list as an Excel file (default) or PDF.
  @Get('stock-report')
  @Permission('kitchen', PermissionLevel.VIEW)
  async stockReport(@Res() res: Response, @Query('format') format?: string) {
    const pdf = format === 'pdf';
    const doc = kitchenStockReport(await this.kitchen.stock());
    const buffer = pdf ? await buildPdf(doc, false) : await buildXlsx(doc);
    res.setHeader(
      'Content-Type',
      pdf
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="kitchen_stock_${toDhakaDateStr()}.${pdf ? 'pdf' : 'xlsx'}"`,
    );
    res.end(buffer);
  }

  // Final products only: what deleting this stock would put back.
  @Get('stock/:id')
  @Permission('kitchen', PermissionLevel.VIEW)
  unmakePreview(@Param('id', ParseUUIDPipe) id: string) {
    return this.kitchen.unmakePreview(id);
  }

  // Delete a final product's kitchen stock; its ingredients go back.
  @Audit('KITCHEN_STOCK_DELETE', 'inventory_item')
  @Delete('stock/:id')
  @Permission('kitchen_production', PermissionLevel.EDIT)
  unmake(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('quantity', ParseFloatPipe) quantity: number,
  ) {
    return this.kitchen.unmake(id, quantity);
  }

  // Units (for a new final product) and active outlets (to send to).
  @Get('units')
  @Permission('kitchen', PermissionLevel.VIEW)
  units() {
    return this.kitchen.units();
  }

  @Get('outlets')
  @Permission('kitchen', PermissionLevel.VIEW)
  outlets() {
    return this.kitchen.outlets();
  }

  @Get('raw-options')
  @Permission('kitchen', PermissionLevel.VIEW)
  rawOptions() {
    return this.kitchen.rawOptions();
  }

  @Get('history')
  @Permission('kitchen', PermissionLevel.VIEW)
  history(@Query('limit') limit?: string) {
    const n = limit ? parseInt(limit, 10) : undefined;
    return this.kitchen.history({ limit: Number.isFinite(n) ? n : undefined });
  }

  // ── Final products ──
  @Get('products')
  @Permission('kitchen', PermissionLevel.VIEW)
  products() {
    return this.kitchen.listFinalProducts();
  }

  @Audit('KITCHEN_PRODUCT_CREATE', 'inventory_item')
  @Post('products')
  @Permission('kitchen_recipes', PermissionLevel.EDIT)
  createProduct(@Body() dto: CreateFinalProductDto) {
    return this.kitchen.createFinalProduct(dto);
  }

  @Audit('KITCHEN_PRODUCT_UPDATE', 'inventory_item')
  @Patch('products/:id')
  @Permission('kitchen_recipes', PermissionLevel.EDIT)
  updateProduct(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFinalProductDto,
  ) {
    return this.kitchen.updateFinalProduct(id, dto);
  }

  // Deletes the kitchen recipe, and the product too if it was never made.
  @Audit('KITCHEN_PRODUCT_DELETE', 'inventory_item')
  @Delete('products/:id')
  @Permission('kitchen_recipes', PermissionLevel.EDIT)
  removeProduct(@Param('id', ParseUUIDPipe) id: string) {
    return this.kitchen.removeFinalProduct(id);
  }

  // ── Central → kitchen ──
  @Audit('KITCHEN_RECEIVE', 'kitchen_receipt')
  @Post('receipts')
  @Permission('kitchen', PermissionLevel.EDIT)
  receive(@Body() dto: KitchenReceiveDto, @CurrentUser() user: JwtPayload) {
    return this.kitchen.receive(dto, user?.sub ?? null);
  }

  @Audit('KITCHEN_RECEIVE_DELETE', 'kitchen_receipt')
  @Delete('receipts/:id')
  @Permission('kitchen', PermissionLevel.EDIT)
  removeReceipt(@Param('id', ParseUUIDPipe) id: string) {
    return this.kitchen.removeReceipt(id);
  }

  // The same from an Excel file: the template lists every raw material.
  @Get('receive-import/export')
  @Permission('kitchen', PermissionLevel.VIEW)
  async receiveTemplate(@Res() res: Response) {
    const buffer = await this.receiveImport.template();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="receive_from_central_${toDhakaDateStr()}.xlsx"`,
    );
    res.end(buffer);
  }

  @Post('receive-import/preview')
  @Permission('kitchen', PermissionLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  receivePreview(@UploadedFile() file: Upload) {
    return this.receiveImport.run(file, false);
  }

  @Audit('KITCHEN_RECEIVE_IMPORT', 'kitchen_receipt')
  @Post('receive-import/apply')
  @Permission('kitchen', PermissionLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  receiveApply(
    @UploadedFile() file: Upload,
    @CurrentUser() user: JwtPayload,
    @Body('version') version?: string,
    @Body('date') date?: string,
  ) {
    return this.receiveImport.run(file, true, {
      version,
      date,
      userId: user?.sub ?? null,
    });
  }

  // ── Kitchen → central ──
  @Audit('KITCHEN_RETURN', 'stock_reset')
  @Post('returns')
  @Permission('kitchen', PermissionLevel.EDIT)
  returnToCentral(
    @Body() dto: KitchenReturnDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.returns.returnFromKitchen(dto, user?.sub ?? null);
  }

  @Audit('KITCHEN_RETURN_UNDO', 'stock_reset')
  @Delete('returns/:id')
  @Permission('kitchen', PermissionLevel.EDIT)
  undoReturn(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.returns.undoKitchenReturn(id, user?.sub ?? null);
  }

  // ── Make ──
  @Audit('KITCHEN_PRODUCE', 'kitchen_production')
  @Post('productions')
  @Permission('kitchen_production', PermissionLevel.EDIT)
  produce(@Body() dto: KitchenProduceDto, @CurrentUser() user: JwtPayload) {
    return this.kitchen.produce(dto, user?.sub ?? null);
  }

  @Audit('KITCHEN_PRODUCE_UNDO', 'kitchen_production')
  @Delete('productions/:id')
  @Permission('kitchen_production', PermissionLevel.EDIT)
  removeProduction(@Param('id', ParseUUIDPipe) id: string) {
    return this.kitchen.removeProduction(id);
  }

  // ── Kitchen → outlets ──
  @Audit('KITCHEN_SEND', 'kitchen_transfer')
  @Post('transfers')
  @Permission('kitchen_send', PermissionLevel.EDIT)
  send(@Body() dto: KitchenSendDto, @CurrentUser() user: JwtPayload) {
    return this.kitchen.send(dto, user?.sub ?? null);
  }

  @Audit('KITCHEN_SEND_DELETE', 'kitchen_transfer')
  @Delete('transfers/:id')
  @Permission('kitchen_send', PermissionLevel.EDIT)
  removeTransfer(@Param('id', ParseUUIDPipe) id: string) {
    return this.kitchen.removeTransfer(id);
  }
}
