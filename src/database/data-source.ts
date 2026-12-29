import * as dotenv from 'dotenv';
dotenv.config();

import { DataSource } from 'typeorm';
import { LoginAudit } from '../modules/auth/entities/login-audit.entity';
import { RefreshToken } from '../modules/auth/entities/refresh-token.entity';
import { User } from '../modules/auth/entities/user.entity';
import { Branch } from '../modules/branches/entities/branch.entity';
import { MenuCategory } from '../modules/menu/entities/menu-category.entity';
import { MenuItem } from '../modules/menu/entities/menu-item.entity';
import { IngestionRecord } from '../modules/ingest/entities/ingestion-record.entity';
import { Order } from '../modules/orders/entities/order.entity';
import { OrderHistory } from '../modules/orders/entities/order-history.entity';
import { OrderEditHistory } from '../modules/orders/entities/order-edit-history.entity';
import { OrderDeleteRequest } from '../modules/orders/entities/order-delete-request.entity';
import { PaymentChangeRequest } from '../modules/orders/entities/payment-change-request.entity';
import { Customer } from '../modules/customers/entities/customer.entity';
import { PlatformCommission } from '../modules/profit/platform-commission.entity';
import { OrderCompletion } from '../modules/orders/entities/order-completion.entity';
import { Device } from '../modules/devices/entities/device.entity';
import { EscalationConfig } from '../modules/settings/entities/escalation-config.entity';
import { ManualOrderConfig } from '../modules/settings/entities/manual-order-config.entity';
import { AlertStep } from '../modules/settings/entities/alert-step.entity';
import { AuditLog } from '../modules/audit/entities/audit-log.entity';
import { Addon } from '../modules/addons/entities/addon.entity';
import { PlatformMenuItem } from '../modules/platform-menu/entities/platform-menu-item.entity';
import { MenuItemImage } from '../modules/menu/entities/menu-item-image.entity';
import { HeroSlide } from '../modules/cms/entities/hero-slide.entity';
import { SiteVideo } from '../modules/cms/entities/site-video.entity';
import { SalesImportBatch } from '../modules/sales-import/entities/sales-import-batch.entity';
import { RolePermission } from '../modules/permissions/entities/role-permission.entity';
import { PlatformMenuItemImage } from '../modules/platform-menu/entities/platform-menu-item-image.entity';
import { InventoryUnit } from '../modules/inventory/entities/inventory-unit.entity';
import { InventoryCategory } from '../modules/inventory/entities/inventory-category.entity';
import { Investor } from '../modules/investors/entities/investor.entity';
import { InvestorOutlet } from '../modules/investors/entities/investor-outlet.entity';
import {
  KitchenProduction,
  KitchenProductionInput,
  KitchenReceipt,
  KitchenRecipeLine,
  KitchenStock,
  KitchenTransfer,
} from '../modules/inventory/entities/kitchen.entities';
import { InventoryItem } from '../modules/inventory/entities/inventory-item.entity';
import { InventoryPurchase } from '../modules/inventory/entities/inventory-purchase.entity';
import { InventoryTransfer } from '../modules/inventory/entities/inventory-transfer.entity';
import { BranchStock } from '../modules/inventory/entities/branch-stock.entity';
import { BranchTransfer } from '../modules/inventory/entities/branch-transfer.entity';
import {
  BranchItemLevel,
  RefillRequest,
} from '../modules/inventory/entities/stock-levels.entities';
import {
  StockReset,
  StockResetLine,
} from '../modules/inventory/entities/stock-reset.entities';
import { BranchStockMovement } from '../modules/inventory/entities/branch-stock-movement.entity';
import { CoreItem } from '../modules/core-items/entities/core-item.entity';
import { CoreItemIngredient } from '../modules/core-items/entities/core-item-ingredient.entity';
import { MenuItemComponent } from '../modules/core-items/entities/menu-item-component.entity';
import { BranchCoreItem } from '../modules/core-items/entities/branch-core-item.entity';
import { OrderCoreItem } from '../modules/core-items/entities/order-core-item.entity';
import { PlatformMenuItemComponent } from '../modules/core-items/entities/platform-menu-item-component.entity';

// Standalone DataSource for the TypeORM CLI (migration:generate/run/revert —
// see ADR-008). NOT used by the running app — app.module.ts's
// TypeOrmModule.forRootAsync opens its own connection with synchronize
// enabled outside production. This file exists purely so the CLI (`-d` flag)
// has something to point at for schema introspection and migration history.
//
// Keep `entities` in sync with app.module.ts's list by hand — there is no
// shared constant today, so a new entity must be added in both places.
export const AppDataSource = new DataSource({
  type: 'mysql',
  host: process.env.DB_HOST ?? 'localhost',
  port: parseInt(process.env.DB_PORT ?? '3306', 10),
  username: process.env.DB_USER ?? process.env.DB_USERNAME ?? 'root',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME ?? 'tiffinbd',
  entities: [
    User,
    RefreshToken,
    LoginAudit,
    Branch,
    MenuCategory,
    MenuItem,
    IngestionRecord,
    Order,
    OrderHistory,
    OrderEditHistory,
    OrderDeleteRequest,
    PaymentChangeRequest,
    Customer,
    OrderCompletion,
    PlatformCommission,
    Device,
    EscalationConfig,
    ManualOrderConfig,
    AlertStep,
    AuditLog,
    PlatformMenuItem,
    MenuItemImage,
    HeroSlide,
    SiteVideo,
    Addon,
    SalesImportBatch,
    RolePermission,
    PlatformMenuItemImage,
    InventoryUnit,
    InventoryCategory,
    Investor,
    InvestorOutlet,
    KitchenRecipeLine,
    KitchenStock,
    KitchenReceipt,
    KitchenProduction,
    KitchenProductionInput,
    KitchenTransfer,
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
    CoreItem,
    CoreItemIngredient,
    MenuItemComponent,
    BranchCoreItem,
    OrderCoreItem,
    PlatformMenuItemComponent,
  ],
  migrations: [__dirname + '/migrations/*.{ts,js}'],
  // Always false, even in development — this DataSource is only ever used
  // by the CLI, and the CLI must never auto-sync. The app's own dev/test
  // connection (app.module.ts) is where synchronize:true still applies.
  synchronize: false,
  logging: process.env.NODE_ENV === 'development',
});
