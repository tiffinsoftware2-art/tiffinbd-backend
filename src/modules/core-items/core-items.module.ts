import { RecipeImportController } from './recipe-import.controller';
import { RecipeImportService } from './recipe-import.service';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InventoryItem } from '../inventory/entities/inventory-item.entity';
import { MenuItem } from '../menu/entities/menu-item.entity';
import { PlatformMenuItem } from '../platform-menu/entities/platform-menu-item.entity';
import { InventoryModule } from '../inventory/inventory.module';
import { BranchCoreItemsController } from './branch-core-items.controller';
import { BranchCoreItemsService } from './branch-core-items.service';
import { BranchCoreItem } from './entities/branch-core-item.entity';
import { CoreItemsController } from './core-items.controller';
import { CoreItemsService } from './core-items.service';
import { CoreItemIngredient } from './entities/core-item-ingredient.entity';
import { CoreItem } from './entities/core-item.entity';
import { MenuItemComponent } from './entities/menu-item-component.entity';
import { PlatformMenuItemComponent } from './entities/platform-menu-item-component.entity';
import { MenuComponentsController } from './menu-components.controller';
import { MenuComponentsService } from './menu-components.service';
import { OrderCoreItem } from './entities/order-core-item.entity';
import { OrderStockController } from './order-stock.controller';
import { OrderStockService } from './order-stock.service';
import { Order } from '../orders/entities/order.entity';

@Module({
  imports: [
    InventoryModule,
    TypeOrmModule.forFeature([
      BranchCoreItem,
      OrderCoreItem,
      Order,
      CoreItem,
      CoreItemIngredient,
      InventoryItem,
      MenuItemComponent,
      PlatformMenuItemComponent,
      MenuItem,
      PlatformMenuItem,
    ]),
  ],
  controllers: [
    CoreItemsController,
    MenuComponentsController,
    BranchCoreItemsController,
    OrderStockController,
    RecipeImportController,
  ],
  providers: [
    CoreItemsService,
    MenuComponentsService,
    BranchCoreItemsService,
    OrderStockService,
    RecipeImportService,
  ],
  exports: [CoreItemsService, MenuComponentsService, OrderStockService],
})
export class CoreItemsModule {}
