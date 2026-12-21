import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { dhakaShiftExpr, toDhakaDateStr } from '../../common/utils/dhaka-time';
import { ProfitService } from '../profit/profit.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 24 * 3600 * 1000;
const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const r2 = (v: number) => Math.round(v * 100) / 100;
const MAX_DAYS = 400;

// What investors can see: business totals only. Never customers, individual
// orders, staff, or logs.
@Injectable()
export class InvestorPortalService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly profit: ProfitService,
  ) {}

  range(from?: string, to?: string) {
    const today = toDhakaDateStr();
    const start = toDhakaDateStr(new Date(Date.now() - 29 * DAY));
    const f = from && DATE.test(from) ? from : start;
    const t = to && DATE.test(to) ? to : today;
    const days = Math.round(
      (Date.parse(`${t}T00:00:00Z`) - Date.parse(`${f}T00:00:00Z`)) / DAY,
    );
    if (days < 0) throw new BadRequestException('Start date is after end date.');
    if (days > MAX_DAYS)
      throw new BadRequestException('Please choose a range under 13 months.');
    return { from: f, to: t, days: days + 1 };
  }

  private shiftDate(d: string, by: number) {
    return new Date(Date.parse(`${d}T00:00:00Z`) + by * DAY)
      .toISOString()
      .slice(0, 10);
  }

  async overview(branchIds: string[], from?: string, to?: string) {
    const { from: f, to: t, days } = this.range(from, to);
    const prevTo = this.shiftDate(f, -1);
    const prevFrom = this.shiftDate(f, -days);
    const [cur, prev, daily] = await Promise.all([
      this.profit.report({ from: f, to: t, branchId: null, branchIds }),
      this.profit.report({ from: prevFrom, to: prevTo, branchId: null, branchIds }),
      this.daily(f, t, branchIds),
    ]);
    // Sales only: cost, commission and profit are deliberately not returned.
    const lean = (x: { orders: number; sales: number }) => ({
      orders: x.orders,
      sales: x.sales,
    });
    return {
      from: f,
      to: t,
      previous: { from: prevFrom, to: prevTo, total: lean(prev.total) },
      total: lean(cur.total),
      channels: cur.groups.map((g) => ({
        key: g.key,
        label: g.key === 'MENU' ? 'Website menu' : g.label,
        orders: g.orders,
        sales: g.sales,
      })),
      daily,
    };
  }

  private emptyDays(from: string, to: string) {
    const out: { date: string; orders: number; sales: number }[] = [];
    for (let d = from; d <= to; d = this.shiftDate(d, 1))
      out.push({ date: d, orders: 0, sales: 0 });
    return out;
  }

  private async daily(from: string, to: string, branchIds: string[]) {
    if (branchIds.length === 0) return this.emptyDays(from, to);
    const done = dhakaShiftExpr('c.completedAt');
    const rows: { d: string; orders: string; sales: string }[] =
      await this.ds.query(
        `SELECT DATE_FORMAT(${done}, '%Y-%m-%d') AS d, COUNT(*) AS orders,
                SUM(o.totalAmount) AS sales
         FROM orders o JOIN order_completions c ON c.orderId = o.id
         WHERE ${done} BETWEEN ? AND ? AND o.archivedAt IS NULL
           AND o.branchId IN (?)
         GROUP BY d ORDER BY d`,
        [`${from} 00:00:00`, `${to} 23:59:59`, branchIds],
      );
    const byDay = new Map(rows.map((x) => [x.d, x]));
    const out: { date: string; orders: number; sales: number }[] = [];
    for (let d = from; d <= to; d = this.shiftDate(d, 1)) {
      const x = byDay.get(d);
      out.push({ date: d, orders: n(x?.orders), sales: r2(n(x?.sales)) });
    }
    return out;
  }

  // Outlet-wise sales: per outlet (with channel split) and per day.
  async sales(branchIds: string[], from?: string, to?: string) {
    const { from: f, to: t } = this.range(from, to);
    const empty = {
      from: f,
      to: t,
      total: { orders: 0, sales: 0, avg_order: 0 },
      outlets: [] as unknown[],
      outlet_names: [] as string[],
      days: this.emptyDays(f, t).map((d) => ({ ...d, by_outlet: {} })),
    };
    if (branchIds.length === 0) return empty;

    const done = dhakaShiftExpr('c.completedAt');
    const rows: {
      d: string;
      branch: string | null;
      source: string;
      orders: string;
      sales: string;
    }[] = await this.ds.query(
      `SELECT DATE_FORMAT(${done}, '%Y-%m-%d') AS d, b.name AS branch,
              o.source, COUNT(*) AS orders, SUM(o.totalAmount) AS sales
       FROM orders o
       JOIN order_completions c ON c.orderId = o.id
       LEFT JOIN branches b ON b.id = o.branchId
       WHERE ${done} BETWEEN ? AND ? AND o.archivedAt IS NULL
         AND o.branchId IN (?)
       GROUP BY d, b.name, o.source`,
      [`${f} 00:00:00`, `${t} 23:59:59`, branchIds],
    );

    const channelOf = (src: string) =>
      ['FOODPANDA', 'PATHAO', 'FOODIE'].includes(src) ? src : 'MENU';
    type Out = {
      outlet: string;
      orders: number;
      sales: number;
      channels: Record<string, number>;
    };
    const outlets = new Map<string, Out>();
    const days = new Map<string, Record<string, number>>();
    let totalOrders = 0;
    let totalSales = 0;
    for (const x of rows) {
      const name = x.branch ?? 'Unassigned';
      const sales = n(x.sales);
      const o = outlets.get(name) ?? {
        outlet: name,
        orders: 0,
        sales: 0,
        channels: { MENU: 0, FOODPANDA: 0, PATHAO: 0, FOODIE: 0 },
      };
      o.orders += n(x.orders);
      o.sales += sales;
      o.channels[channelOf(x.source)] += sales;
      outlets.set(name, o);
      const day = days.get(x.d) ?? {};
      day[name] = (day[name] ?? 0) + sales;
      days.set(x.d, day);
      totalOrders += n(x.orders);
      totalSales += sales;
    }

    const list = [...outlets.values()]
      .sort((a, b) => b.sales - a.sales)
      .map((o) => ({
        outlet: o.outlet,
        orders: o.orders,
        sales: r2(o.sales),
        avg_order: o.orders ? r2(o.sales / o.orders) : 0,
        share: totalSales > 0 ? r2((o.sales / totalSales) * 100) : 0,
        channels: Object.fromEntries(
          Object.entries(o.channels).map(([k, v]) => [k, r2(v)]),
        ),
      }));
    const names = list.map((o) => o.outlet);
    return {
      from: f,
      to: t,
      total: {
        orders: totalOrders,
        sales: r2(totalSales),
        avg_order: totalOrders ? r2(totalSales / totalOrders) : 0,
      },
      outlets: list,
      outlet_names: names,
      days: this.emptyDays(f, t).map((d) => {
        const by = days.get(d.date) ?? {};
        const by_outlet = Object.fromEntries(
          names.map((nm) => [nm, r2(by[nm] ?? 0)]),
        );
        return {
          date: d.date,
          orders: 0,
          sales: r2(Object.values(by).reduce((a, v) => a + v, 0)),
          by_outlet,
        };
      }),
    };
  }

  // Order history of the investor's outlets: only when, where and what was
  // sold. No order numbers, amounts, payment or customer details.
  async orders(
    branchIds: string[],
    opts: { from?: string; to?: string; page?: number },
  ) {
    const { from: f, to: t } = this.range(opts.from, opts.to);
    const limit = 25;
    const page = Math.max(1, Math.floor(opts.page ?? 1));
    if (branchIds.length === 0)
      return { from: f, to: t, page, limit, total: 0, rows: [] };

    const done = dhakaShiftExpr('c.completedAt');
    const params: unknown[] = [`${f} 00:00:00`, `${t} 23:59:59`, branchIds];
    const where = `WHERE ${done} BETWEEN ? AND ? AND o.archivedAt IS NULL
         AND o.branchId IN (?)`;
    const [{ n: total }] = await this.ds.query(
      `SELECT COUNT(*) AS n FROM orders o
       JOIN order_completions c ON c.orderId = o.id ${where}`,
      params,
    );
    const rows: {
      completedAt: Date;
      branch: string | null;
      items: unknown;
    }[] = await this.ds.query(
      `SELECT c.completedAt, b.name AS branch, o.items
       FROM orders o
       JOIN order_completions c ON c.orderId = o.id
       LEFT JOIN branches b ON b.id = o.branchId
       ${where}
       ORDER BY c.completedAt DESC
       LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      params,
    );
    return {
      from: f,
      to: t,
      page,
      limit,
      total: n(total),
      rows: rows.map((r) => {
        let items: { name?: string; quantity?: number; price?: number }[] = [];
        try {
          const raw = typeof r.items === 'string' ? JSON.parse(r.items) : r.items;
          if (Array.isArray(raw)) items = raw;
        } catch {
          /* ignore malformed items */
        }
        return {
          completed_at: new Date(r.completedAt).toISOString(),
          outlet: r.branch ?? 'Unassigned',
          items: items.map((i) => ({
            name: i.name ?? 'Item',
            quantity: n(i.quantity) || 1,
            price: r2(n(i.price)),
          })),
        };
      }),
    };
  }
}
