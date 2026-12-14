import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

// The share of each order's price a delivery platform keeps (Foodpanda,
// Pathao, Foodi). Used only by the Profit page. One row per platform.
@Entity('platform_commissions')
export class PlatformCommission {
  @PrimaryColumn({ type: 'varchar', length: 20 })
  platform: string;

  @Column({ type: 'decimal', precision: 5, scale: 2, default: 0 })
  percent: number;

  @UpdateDateColumn()
  updatedAt: Date;
}
