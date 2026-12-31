import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { ProfitController } from './profit.controller';
import { ProfitService } from './profit.service';

@Module({
  imports: [InventoryModule],
  controllers: [ProfitController],
  providers: [ProfitService],
  exports: [ProfitService],
})
export class ProfitModule {}
