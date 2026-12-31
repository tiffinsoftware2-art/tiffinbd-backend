import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { Audit } from '../audit/audit.decorator';
import {
  DeletePurchasesDto,
  InventoryWipeDto,
  WipePurchaseListDto,
} from './dto/inventory-wipe.dto';
import { InventoryWipeService } from './inventory-wipe.service';

// Delete inventory data: chosen purchases, or everything. Super Admin only: this is a fixed job title rule,
// not a Permissions page toggle.
@Controller('api/v1/inventory-wipe')
@Roles(UserRole.SUPER_ADMIN)
export class InventoryWipeController {
  constructor(private readonly wipes: InventoryWipeService) {}

  // How much there is to delete.
  @Get()
  counts() {
    return this.wipes.counts();
  }

  @Audit('INVENTORY_WIPE', 'inventory')
  @Post()
  @HttpCode(200)
  wipe(@Body() dto: InventoryWipeDto) {
    return this.wipes.wipe(dto);
  }

  @Get('purchases')
  purchases(@Query() dto: WipePurchaseListDto) {
    return this.wipes.purchases(dto);
  }

  @Audit('INVENTORY_PURCHASE_BULK_DELETE', 'inventory_purchase')
  @Post('purchases')
  @HttpCode(200)
  deletePurchases(@Body() dto: DeletePurchasesDto) {
    return this.wipes.deletePurchases(dto.ids);
  }
}
