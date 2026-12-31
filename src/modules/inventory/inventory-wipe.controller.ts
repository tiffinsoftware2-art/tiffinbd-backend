import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { Audit } from '../audit/audit.decorator';
import { InventoryWipeDto } from './dto/inventory-wipe.dto';
import { InventoryWipeService } from './inventory-wipe.service';

// Delete all inventory data. Super Admin only: this is a fixed job title rule,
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
}
