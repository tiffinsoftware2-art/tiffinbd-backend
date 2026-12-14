import { BadRequestException, Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';
import type { JwtPayload } from '../auth/auth.service';
import { StockReportService } from './stock-report.service';
import { InventoryExportService } from './inventory-export.service';

// The Stock Report page: bought, sent, sold, used, corrections and stock
// value for a period. Same access as Branch Stock; Branch Manager / Staff
// only see their own outlet.
@Controller('api/v1/stock-report')
export class StockReportController {
  constructor(
    private readonly reports: StockReportService,
    private readonly exporter: InventoryExportService,
  ) {}

  // The same report as an Excel (xlsx) or PDF download.
  @Get('export')
  @Permission('stock_report', PermissionLevel.VIEW)
  async export(
    @CurrentUser() user: JwtPayload,
    @Res() res: Response,
    @Query('format') format?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branch_id') branchId?: string,
  ) {
    const f = from ? new Date(from) : null;
    const t = to ? new Date(to) : null;
    if (!f || !t || Number.isNaN(f.getTime()) || Number.isNaN(t.getTime()))
      throw new BadRequestException('Choose a date range.');
    if (f > t)
      throw new BadRequestException('The start date is after the end date.');
    const file = await this.exporter.stockReport(user, {
      from: f,
      to: t,
      branchId: branchId || undefined,
      format: format === 'pdf' ? 'pdf' : 'xlsx',
    });
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.end(file.buffer);
  }

  @Get()
  @Permission('stock_report', PermissionLevel.VIEW)
  get(
    @CurrentUser() user: JwtPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branch_id') branchId?: string,
  ) {
    const f = from ? new Date(from) : null;
    const t = to ? new Date(to) : null;
    if (!f || !t || Number.isNaN(f.getTime()) || Number.isNaN(t.getTime()))
      throw new BadRequestException('Choose a date range.');
    if (f > t)
      throw new BadRequestException('The start date is after the end date.');
    return this.reports.report(user, {
      from: f,
      to: t,
      branchId: branchId || undefined,
    });
  }
}
