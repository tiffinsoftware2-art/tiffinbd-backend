import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
} from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { toDhakaDateStr } from '../../common/utils/dhaka-time';
import { Audit } from '../audit/audit.decorator';
import { PurchasePriceService } from '../inventory/purchase-price.service';
import { SetPurchasePriceDto } from './dto';
import { ProfitService } from './profit.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Super Admin only: a fixed job title rule, not a Permissions page toggle.
@Controller('api/v1/profit')
@Roles(UserRole.SUPER_ADMIN)
export class ProfitController {
  constructor(
    private readonly profit: ProfitService,
    private readonly prices: PurchasePriceService,
  ) {}

  @Get()
  get(
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('branchId') branchId?: string,
  ) {
    const today = toDhakaDateStr();
    return this.profit.report({
      from: dateFrom && DATE.test(dateFrom) ? dateFrom : today,
      to: dateTo && DATE.test(dateTo) ? dateTo : today,
      branchId: branchId || null,
    });
  }

  // Set one platform's commission %.
  @Audit('PROFIT_COMMISSION_UPDATE', 'profit')
  @Put('commissions')
  setCommission(@Body() body: { platform?: string; percent?: number }) {
    return this.profit.setCommission(
      String(body?.platform ?? ''),
      Number(body?.percent),
    );
  }

  // Give a purchase that has no price its price.
  @Audit('INVENTORY_PURCHASE_PRICE', 'inventory_purchase')
  @Put('prices/:id')
  setPrice(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetPurchasePriceDto,
  ) {
    return this.prices.setPrice(id, dto.total_price);
  }
}
