import { RecipeExportService } from './recipe-export.service';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Branch } from '../branches/entities/branch.entity';
import { BranchStockController } from './branch-stock.controller';
import { BranchStockService } from './branch-stock.service';
import { BranchStock } from './entities/branch-stock.entity';
import { BranchTransfer } from './entities/branch-transfer.entity';
import { BranchStockMovement } from './entities/branch-stock-movement.entity';
import { InventoryItem } from './entities/inventory-item.entity';
import { InventoryPurchase } from './entities/inventory-purchase.entity';
import { InventoryTransfer } from './entities/inventory-transfer.entity';
import { InventoryUnit } from './entities/inventory-unit.entity';
import { InventoryCategory } from './entities/inventory-category.entity';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { StockReportController } from './stock-report.controller';
import { KitchenController } from './kitchen.controller';
import { KitchenService } from './kitchen.service';
import { StockLevelsController } from './stock-levels.controller';
import { StockLevelsService } from './stock-levels.service';
import {
  BranchItemLevel,
  RefillRequest,
} from './entities/stock-levels.entities';
import {
  KitchenProduction,
  KitchenProductionInput,
  KitchenReceipt,
  KitchenRecipeLine,
  KitchenStock,
  KitchenTransfer,
} from './entities/kitchen.entities';
import { StockReset, StockResetLine } from './entities/stock-reset.entities';
import { StockResetController } from './stock-reset.controller';
import { StockResetService } from './stock-reset.service';
import { InventoryWipeController } from './inventory-wipe.controller';
import { InventoryWipeService } from './inventory-wipe.service';
import { PurchaseDeleteService } from './purchase-delete.service';
import { PurchasePriceService } from './purchase-price.service';
import { KitchenReceiveImportService } from './kitchen-receive-import.service';
import { StockReportService } from './stock-report.service';
import { InventoryExportService } from './inventory-export.service';
import { InventoryImportController } from './inventory-import.controller';
import { InventoryImportService } from './inventory-import.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      InventoryUnit,
      InventoryCategory,
      InventoryItem,
      InventoryPurchase,
      InventoryTransfer,
      BranchStock,
      BranchStockMovement,
      BranchTransfer,
      BranchItemLevel,
      RefillRequest,
      StockReset,
      StockResetLine,
      KitchenRecipeLine,
      KitchenStock,
      KitchenReceipt,
      KitchenProduction,
      KitchenProductionInput,
      KitchenTransfer,
      Branch,
    ]),
  ],
  controllers: [
    InventoryController,
    BranchStockController,
    StockReportController,
    KitchenController,
    StockLevelsController,
    StockResetController,
    InventoryWipeController,
    InventoryImportController,
  ],
  providers: [
    InventoryService,
    BranchStockService,
    StockReportService,
    InventoryExportService,
    KitchenService,
    StockLevelsService,
    StockResetService,
    InventoryWipeService,
    PurchaseDeleteService,
    PurchasePriceService,
    RecipeExportService,
    InventoryImportService,
    KitchenReceiveImportService,
  ],
  exports: [
    InventoryService,
    BranchStockService,
    StockReportService,
    RecipeExportService,
    KitchenService,
    PurchasePriceService,
  ],
})
export class InventoryModule {}
