import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PlatformCommission } from './platform-commission.entity';
import { dhakaShiftExpr } from '../../common/utils/dhaka-time';
import { PurchasePriceService } from '../inventory/purchase-price.service';

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const money = (v: number): number => Math.round(v * 100) / 100;

// Orders from these sources each get their own place on the Profit page.
// Everything else is the "normal menu" and is shown together.
const PLATFORMS: { key: string; label: string }[] = [
  { key: 'FOODPANDA', label: 'Foodpanda' },
  { key: 'PATHAO', label: 'Pathao' },
  { key: 'FOODIE', label: 'Foodi' },
];
const MENU_KEY = 'MENU';
const MAX_ROWS = 1000;

export interface ProfitRow {
  order_id: string;
  order_ref: string;
  source: string;
  branch_name: string;
  completed_at: string;
  sales: number;
  // The platform's share of the sale (0 for the normal menu).
  commission: number;
  cost: number;
  profit: number;
  // false when no ingredient cost was recorded (takeaway, or not linked).
  costed: boolean;
}

export interface ProfitGroup {
  key: string;
  label: string;
  orders: number;
  sales: number;
  commission_percent: number;
  commission: number;
  cost: number;
  profit: number;
  // profit / sales, as a percentage. null when there are no sales.
  margin: number | null;
  no_cost_orders: number;
  rows: ProfitRow[];
  rows_truncated: boolean;
}

@Injectable()
export class ProfitService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly prices: PurchasePriceService,
  ) {}

  async commissions(): Promise<Record<string, number>> {
    const rows = await this.ds.getRepository(PlatformCommission).find();
    const out: Record<string, number> = {};
    for (const p of PLATFORMS) out[p.key] = 0;
    for (const r of rows) out[r.platform] = num(r.percent);
    return out;
  }

  async setCommission(platform: string, percent: number) {
    if (!PLATFORMS.some((p) => p.key === platform))
      throw new BadRequestException('Unknown platform.');
    if (!Number.isFinite(percent) || percent < 0 || percent > 100)
      throw new BadRequestException('Commission must be between 0 and 100.');
    await this.ds
      .getRepository(PlatformCommission)
      .save({ platform, percent: money(percent) });
    return this.commissions();
  }

  // Profit of COMPLETED orders in a Dhaka date range: what the customer paid
  // minus the ingredients the order used (the stock cost recorded when the
  // order was completed, oldest stock first at its purchase price).
  // While any purchase has no price, cost and profit would be wrong, so they
  // are null and `missing_prices` says which purchases need one.
  async report(opts: {
    from: string;
    to: string;
    branchId: string | null;
    // Only these outlets (Investor Portal). Overrides branchId when given.
    branchIds?: string[];
  }) {
    const done = dhakaShiftExpr('c.completedAt');
    const params: unknown[] = [`${opts.from} 00:00:00`, `${opts.to} 23:59:59`];
    let branch = '';
    if (opts.branchIds) {
      if (opts.branchIds.length === 0) branch = 'AND 1 = 0';
      else {
        branch = 'AND o.branchId IN (?)';
        params.push(opts.branchIds);
      }
    } else if (opts.branchId) {
      branch = 'AND o.branchId = ?';
      params.push(opts.branchId);
    }
    const rows: {
      id: string;
      externalId: string;
      source: string;
      branchName: string | null;
      completedAt: Date;
      totalAmount: string;
      cost: string | null;
      moves: string;
    }[] = await this.ds.query(
      `
      SELECT o.id, o.externalId, o.source, b.name AS branchName,
             c.completedAt, o.totalAmount,
             m.cost, COALESCE(m.moves, 0) AS moves
      FROM orders o
      JOIN order_completions c ON c.orderId = o.id
      LEFT JOIN branches b ON b.id = o.branchId
      LEFT JOIN (
        SELECT order_id, SUM(cost) AS cost, COUNT(*) AS moves
        FROM branch_stock_movements
        WHERE type = 'SALE' AND order_id IS NOT NULL
        GROUP BY order_id
      ) m ON m.order_id = o.id
      WHERE ${done} BETWEEN ? AND ? AND o.archivedAt IS NULL ${branch}
      ORDER BY c.completedAt DESC
      `,
      params,
    );

    const pct = await this.commissions();
    const groups = new Map<string, ProfitGroup>();
    const make = (key: string, label: string): ProfitGroup => ({
      key,
      label,
      orders: 0,
      sales: 0,
      commission_percent: pct[key] ?? 0,
      commission: 0,
      cost: 0,
      profit: 0,
      margin: null,
      no_cost_orders: 0,
      rows: [],
      rows_truncated: false,
    });
    groups.set(MENU_KEY, make(MENU_KEY, 'Normal menu'));
    for (const p of PLATFORMS) groups.set(p.key, make(p.key, p.label));

    for (const r of rows) {
      const g = groups.get(r.source) ?? groups.get(MENU_KEY)!;
      const sales = num(r.totalAmount);
      const cost = num(r.cost);
      const commission = (sales * (pct[r.source] ?? 0)) / 100;
      const costed = num(r.moves) > 0;
      g.orders += 1;
      g.sales += sales;
      g.commission += commission;
      g.cost += cost;
      if (!costed) g.no_cost_orders += 1;
      if (g.rows.length < MAX_ROWS) {
        g.rows.push({
          order_id: r.id,
          order_ref: r.externalId,
          source: r.source,
          branch_name: r.branchName ?? '',
          completed_at: new Date(r.completedAt).toISOString(),
          sales: money(sales),
          commission: money(commission),
          cost: money(cost),
          profit: money(sales - commission - cost),
          costed,
        });
      } else g.rows_truncated = true;
    }

    const out = [...groups.values()].map((g) => ({
      ...g,
      sales: money(g.sales),
      commission: money(g.commission),
      cost: money(g.cost),
      profit: money(g.sales - g.commission - g.cost),
      margin:
        g.sales > 0
          ? money(((g.sales - g.commission - g.cost) / g.sales) * 100)
          : null,
    }));
    const sales = out.reduce((s, g) => s + g.sales, 0);
    const cost = out.reduce((s, g) => s + g.cost, 0);
    const commission = out.reduce((s, g) => s + g.commission, 0);
    const missing = await this.prices.missing();
    const hidden = { cost: null, profit: null, margin: null };
    const report = {
      from: opts.from,
      to: opts.to,
      missing_prices: missing,
      groups: out,
      total: {
        orders: out.reduce((s, g) => s + g.orders, 0),
        sales: money(sales),
        commission: money(commission),
        cost: money(cost),
        profit: money(sales - commission - cost),
        margin:
          sales > 0 ? money(((sales - commission - cost) / sales) * 100) : null,
        no_cost_orders: out.reduce((s, g) => s + g.no_cost_orders, 0),
      },
    };
    if (!missing.length) return report;
    return {
      ...report,
      groups: out.map((g) => ({
        ...g,
        ...hidden,
        rows: g.rows.map((r) => ({ ...r, cost: null, profit: null })),
      })),
      total: { ...report.total, ...hidden },
    };
  }
}
