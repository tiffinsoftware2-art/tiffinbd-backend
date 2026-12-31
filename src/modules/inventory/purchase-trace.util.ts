// Follows one purchase's units through every place they went, so the purchase
// can be deleted together with them.
//
// Every place is first in, first out (see fifo.util.ts): laid end to end, the
// 1st unit out is the 1st unit in. So what left a place came from whatever
// layers it overlaps, and a unit that moved on is the same unit in the next
// place's layer. All quantities here are whole thousandths.

export interface TraceIn {
  key: string;
  qty: number;
  // Price per unit, if known.
  unit: number | null;
}

export interface TraceOut {
  key: string;
  qty: number;
  // moved: went on to another place (`to`; missing if that wasn't recorded).
  // used:  sold, cooked or counted away.
  // reset: set to zero by a Stock Reset.
  kind: 'moved' | 'used' | 'reset';
  // How much of it wasn't in stock at that moment (oversold). That part was
  // worth the item's average price, not a layer's.
  short?: number;
  // The layer it became there, and where in that layer it starts.
  to?: { place: string; key: string; offset: number };
}

// Oldest first. `onHand` may be below zero (outlets can be oversold).
export interface TracePlace {
  ins: TraceIn[];
  outs: TraceOut[];
  onHand: number;
}

export interface TraceResult {
  // By layer: how much of it goes, and how much of that was already used.
  ins: Map<string, { cut: number; used: number }>;
  // By record of what left: how much of it goes, and which part of its value.
  outs: Map<string, { cut: number; share: number }>;
  // By place: how much is still there and goes.
  onHand: Map<string, number>;
}

// Makes a place add up (in - out = on hand) when its records don't, which
// older data can have.
function settle(p: TracePlace): { ins: TraceIn[]; outs: TraceOut[] } {
  const ins = p.ins.filter((i) => i.qty > 0);
  const outs = p.outs.filter((o) => o.qty > 0).map((o) => ({ ...o }));
  const sum = (l: { qty: number }[]) => l.reduce((s, x) => s + x.qty, 0);
  let gap = sum(ins) - sum(outs) - p.onHand;
  // Less there than the records say: the oldest was used without a record.
  if (gap > 0) outs.unshift({ key: '', qty: gap, kind: 'used' });
  // More there than the records say: older stock without a record.
  if (gap < 0) {
    for (const o of outs) {
      if (o.kind !== 'used' || gap === 0) continue;
      const less = Math.min(o.qty, -gap);
      o.qty -= less;
      gap += less;
    }
    if (gap < 0) ins.unshift({ key: '', qty: -gap, unit: null });
  }
  return { ins, outs };
}

export function tracePurchase(
  places: Map<string, TracePlace>,
  startPlace: string,
  purchaseKey: string,
): TraceResult {
  const result: TraceResult = {
    ins: new Map(),
    outs: new Map(),
    onHand: new Map(),
  };
  const settled = new Map([...places].map(([id, p]) => [id, settle(p)]));
  const cost = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, v: number) =>
    m.set(k, (m.get(k) ?? 0) + v);

  const start = settled.get(startPlace)?.ins.find((i) => i.key === purchaseKey);
  // Parts of layers still to follow. Each unit is in one part only, and never
  // comes back to a part it was already in, so this ends.
  const todo = start
    ? [{ place: startPlace, key: purchaseKey, from: 0, to: start.qty }]
    : [];
  while (todo.length) {
    const part = todo.pop()!;
    const place = settled.get(part.place);
    const at = place?.ins.findIndex((i) => i.key === part.key) ?? -1;
    if (!place || at < 0) continue;
    const layer = place.ins[at];
    const to = Math.min(part.to, layer.qty);
    if (to <= part.from) continue;
    const base = place.ins.slice(0, at).reduce((s, i) => s + i.qty, 0);
    const a = base + part.from;
    const b = base + to;

    const mine = result.ins.get(layer.key) ?? { cut: 0, used: 0 };
    result.ins.set(layer.key, mine);
    mine.cut += b - a;

    let pos = 0;
    for (const o of place.outs) {
      const s = Math.max(a, pos);
      const e = Math.min(b, pos + o.qty);
      if (e > s) {
        if (o.kind === 'used') mine.used += e - s;
        if (o.key) {
          const out = result.outs.get(o.key) ?? { cut: 0, share: 0 };
          result.outs.set(o.key, out);
          out.cut += e - s;
          if (layer.unit !== null) add(cost, o.key, (e - s) * layer.unit);
        }
        if (o.to)
          todo.push({
            place: o.to.place,
            key: o.to.key,
            from: o.to.offset + s - pos,
            to: o.to.offset + e - pos,
          });
      }
      pos += o.qty;
    }
    // Past everything that left: still there.
    if (b > Math.max(a, pos))
      add(result.onHand, part.place, b - Math.max(a, pos));
  }

  // Part of each record's value: by the prices of the layers it came from, or
  // by quantity when a price isn't known.
  for (const { ins, outs } of settled.values()) {
    let pos = 0;
    for (const o of outs) {
      const out = result.outs.get(o.key);
      if (out) {
        let whole = 0;
        let known = 0;
        let base = 0;
        for (const i of ins) {
          const n = Math.min(pos + o.qty, base + i.qty) - Math.max(pos, base);
          if (n > 0 && i.unit !== null) {
            whole += n * i.unit;
            known += n;
          }
          base += i.qty;
        }
        out.share =
          out.cut >= o.qty
            ? 1
            : known === o.qty && whole > 0
              ? Math.min((cost.get(o.key) ?? 0) / whole, 1)
              : out.cut / o.qty;
      }
      pos += o.qty;
    }
  }
  return result;
}

export interface Repriced {
  // By record of what left: what it is worth now, the quantity that is for
  // (thousandths), and how much of it is the price change.
  outs: Map<string, { qty: number; value: number; change: number }>;
  // By layer: what it is worth now.
  ins: Map<string, number>;
}

// What everything that came from a layer is worth once that layer has a new
// price per unit. Only records the price reaches are returned. A delivery made
// of several batches has one average price, so all of it changes.
export function repriceLayer(
  places: Map<string, TracePlace>,
  startKey: string,
  unit: number,
  fallback: number,
): Repriced {
  const settled = [...places.values()].map(settle);
  const before = new Map<string, number>();
  const size = new Map<string, number>();
  for (const { ins } of settled)
    for (const i of ins)
      if (i.key) {
        before.set(i.key, i.unit ?? fallback);
        size.set(i.key, i.qty);
      }
  const now = new Map(before);
  now.set(startKey, unit);
  const reached = new Set([startKey]);
  const result: Repriced = { outs: new Map(), ins: new Map() };

  // Stock can go round (outlet to outlet, back to central), so this repeats
  // until the prices stop moving.
  for (let pass = 0; pass < 200; pass++) {
    let moved = false;
    const into = new Map<
      string,
      { qty: number; value: number; hit: boolean }
    >();
    for (const { ins, outs } of settled) {
      let pos = 0;
      for (const o of outs) {
        let value = 0;
        let change = 0;
        let priced = 0;
        const inStock = o.qty - Math.min(o.short ?? 0, o.qty);
        let hit = false;
        let base = 0;
        for (const i of ins) {
          const n = Math.min(pos + inStock, base + i.qty) - Math.max(pos, base);
          base += i.qty;
          if (n <= 0) continue;
          const u = i.key ? now.get(i.key)! : fallback;
          value += n * u;
          priced += n;
          if (!reached.has(i.key)) continue;
          hit = true;
          change += n * (u - before.get(i.key)!);
        }
        // The average price has changed as well.
        if (priced < o.qty) hit = true;
        value += (o.qty - priced) * fallback;
        pos += o.qty;
        if (hit && o.key)
          result.outs.set(o.key, {
            qty: o.qty,
            value: value / 1000,
            change: change / 1000,
          });
        if (o.to) {
          const g = into.get(o.to.key) ?? { qty: 0, value: 0, hit: false };
          into.set(o.to.key, g);
          g.qty += o.qty;
          g.value += value;
          g.hit ||= hit;
        }
      }
    }
    for (const [key, g] of into) {
      if (!g.hit || !now.has(key) || key === startKey) continue;
      const next = g.value / g.qty;
      if (!reached.has(key) || Math.abs(next - now.get(key)!) > 1e-9)
        moved = true;
      reached.add(key);
      now.set(key, next);
    }
    if (!moved) break;
  }
  for (const key of reached)
    result.ins.set(key, (now.get(key)! * (size.get(key) ?? 0)) / 1000);
  return result;
}
