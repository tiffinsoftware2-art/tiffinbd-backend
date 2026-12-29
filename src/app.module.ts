import { Module, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { appConfig, dbConfig, ingestConfig } from './config/app.config';
import { RolesGuard } from './common/guards/roles.guard';
import { DatabaseSeederService } from './database/seeds/database-seeder.service';
import { LoginAudit } from './modules/auth/entities/login-audit.entity';
import { RefreshToken } from './modules/auth/entities/refresh-token.entity';
import { User } from './modules/auth/entities/user.entity';
import { Branch } from './modules/branches/entities/branch.entity';
import { MenuCategory } from './modules/menu/entities/menu-category.entity';
import { MenuItem } from './modules/menu/entities/menu-item.entity';
import { IngestionRecord } from './modules/ingest/entities/ingestion-record.entity';
import { Order } from './modules/orders/entities/order.entity';
import { OrderHistory } from './modules/orders/entities/order-history.entity';
import { OrderEditHistory } from './modules/orders/entities/order-edit-history.entity';
import { OrderDeleteRequest } from './modules/orders/entities/order-delete-request.entity';
import { PaymentChangeRequest } from './modules/orders/entities/payment-change-request.entity';
import { Customer } from './modules/customers/entities/customer.entity';
import { PlatformCommission } from './modules/profit/platform-commission.entity';
import { OrderCompletion } from './modules/orders/entities/order-completion.entity';
import { Device } from './modules/devices/entities/device.entity';
import { EscalationConfig } from './modules/settings/entities/escalation-config.entity';
import { ManualOrderConfig } from './modules/settings/entities/manual-order-config.entity';
import { AlertStep } from './modules/settings/entities/alert-step.entity';
import { AuditLog } from './modules/audit/entities/audit-log.entity';
import { AuditModule } from './modules/audit/audit.module';
import { AuditInterceptor } from './modules/audit/audit.interceptor';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { AuthModule } from './modules/auth/auth.module';
import { DevicesModule } from './modules/devices/devices.module';
import { BranchesModule } from './modules/branches/branches.module';
import { SettingsModule } from './modules/settings/settings.module';
import { EventsModule } from './modules/events/events.module';
import { IngestModule } from './modules/ingest/ingest.module';
import { MenuModule } from './modules/menu/menu.module';
import { Addon } from './modules/addons/entities/addon.entity';
import { AddonsModule } from './modules/addons/addons.module';
import { PlatformMenuItem } from './modules/platform-menu/entities/platform-menu-item.entity';
import { MenuItemImage } from './modules/menu/entities/menu-item-image.entity';
import { HeroSlide } from './modules/cms/entities/hero-slide.entity';
import { SiteVideo } from './modules/cms/entities/site-video.entity';
import { PlatformMenuModule } from './modules/platform-menu/platform-menu.module';
import { CustomersModule } from './modules/customers/customers.module';
import { MenuImportModule } from './modules/menu-import/menu-import.module';
import { CmsModule } from './modules/cms/cms.module';
import { OrdersModule } from './modules/orders/orders.module';
import { UsersModule } from './modules/users/users.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { ProfitModule } from './modules/profit/profit.module';
import { InvestorsModule } from './modules/investors/investors.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SalesImportBatch } from './modules/sales-import/entities/sales-import-batch.entity';
import { SalesImportModule } from './modules/sales-import/sales-import.module';
import { RolePermission } from './modules/permissions/entities/role-permission.entity';
import { PlatformMenuItemImage } from './modules/platform-menu/entities/platform-menu-item-image.entity';
import { PermissionsModule } from './modules/permissions/permissions.module';
import { InventoryUnit } from './modules/inventory/entities/inventory-unit.entity';
import { InventoryCategory } from './modules/inventory/entities/inventory-category.entity';
import { Investor } from './modules/investors/entities/investor.entity';
import { InvestorOutlet } from './modules/investors/entities/investor-outlet.entity';
import {
  KitchenProduction,
  KitchenProductionInput,
  KitchenReceipt,
  KitchenRecipeLine,
  KitchenStock,
  KitchenTransfer,
} from './modules/inventory/entities/kitchen.entities';
import { InventoryItem } from './modules/inventory/entities/inventory-item.entity';
import { InventoryPurchase } from './modules/inventory/entities/inventory-purchase.entity';
import { InventoryTransfer } from './modules/inventory/entities/inventory-transfer.entity';
import { BranchStock } from './modules/inventory/entities/branch-stock.entity';
import { BranchTransfer } from './modules/inventory/entities/branch-transfer.entity';
import {
  BranchItemLevel,
  RefillRequest,
} from './modules/inventory/entities/stock-levels.entities';
import {
  StockReset,
  StockResetLine,
} from './modules/inventory/entities/stock-reset.entities';
import { BranchStockMovement } from './modules/inventory/entities/branch-stock-movement.entity';
import { CoreItem } from './modules/core-items/entities/core-item.entity';
import { CoreItemIngredient } from './modules/core-items/entities/core-item-ingredient.entity';
import { MenuItemComponent } from './modules/core-items/entities/menu-item-component.entity';
import { BranchCoreItem } from './modules/core-items/entities/branch-core-item.entity';
import { OrderCoreItem } from './modules/core-items/entities/order-core-item.entity';
import { PlatformMenuItemComponent } from './modules/core-items/entities/platform-menu-item-component.entity';
import { InventoryModule } from './modules/inventory/inventory.module';
import { CoreItemsModule } from './modules/core-items/core-items.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, dbConfig, ingestConfig],
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'mysql',
        host: config.getOrThrow<string>('db.host'),
        port: config.getOrThrow<number>('db.port'),
        username: config.getOrThrow<string>('db.username'),
        password: config.getOrThrow<string>('db.password'),
        database: config.getOrThrow<string>('db.database'),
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
        // Always off — including local/test. Schema changes must go through
        // committed migrations (see ADR-008) so drift shows up in dev, not
        // for the first time in production.
        synchronize: false,
        logging: process.env.NODE_ENV === 'development',
      }),
    }),
    TypeOrmModule.forFeature([User]),
    EventsModule,
    AuthModule,
    BranchesModule,
    IngestModule,
    MenuModule,
    AddonsModule,
    PlatformMenuModule,
    CustomersModule,
    MenuImportModule,
    CmsModule,
    OrdersModule,
    UsersModule,
    DevicesModule,
    SettingsModule,
    AnalyticsModule,
    ProfitModule,
    InvestorsModule,
    ReportsModule,
    SalesImportModule,
    PermissionsModule,
    InventoryModule,
    CoreItemsModule,
    AuditModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    // Records every mutating request to audit_log (ADR-019). Registered
    // globally for the same reason the guards above are: a route that is
    // added later is covered on the day it ships, not when someone
    // remembers to instrument it.
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
    DatabaseSeederService,
  ],
})
export class AppModule implements OnApplicationBootstrap {
  constructor(private readonly seeder: DatabaseSeederService) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.seeder.run();
  }
}
