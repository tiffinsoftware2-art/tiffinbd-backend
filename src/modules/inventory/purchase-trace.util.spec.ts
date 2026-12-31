import { TraceOut, TracePlace, tracePurchase } from './purchase-trace.util';

const layer = (key: string, qty: number, unit: number | null = 1) => ({
  key,
  qty,
  unit,
});
const move = (
  key: string,
  qty: number,
  place: string,
  toKey = `${key}-in`,
  offset = 0,
): TraceOut => ({ key, qty, kind: 'moved', to: { place, key: toKey, offset } });
const used = (key: string, qty: number): TraceOut => ({
  key,
  qty,
  kind: 'used',
});
const run = (places: Record<string, TracePlace>, p = 'P') => {
  const r = tracePurchase(new Map(Object.entries(places)), 'C', p);
  return {
    ins: Object.fromEntries(r.ins),
    outs: Object.fromEntries(r.outs),
    onHand: Object.fromEntries(r.onHand),
  };
};

describe('tracePurchase', () => {
  it('takes what is left in central', () => {
    const r = run({ C: { ins: [layer('P', 10)], outs: [], onHand: 10 } });
    expect(r.onHand).toEqual({ C: 10 });
    expect(r.outs).toEqual({});
  });

  it('follows it to an outlet and leaves the other purchase there', () => {
    const r = run({
      C: {
        ins: [layer('P', 10), layer('Q', 10)],
        outs: [move('t', 15, 'A')],
        onHand: 5,
      },
      A: { ins: [layer('t-in', 15)], outs: [], onHand: 15 },
    });
    expect(r.outs.t.cut).toBe(10);
    expect(r.onHand).toEqual({ A: 10 });
  });

  it('separates what the outlet already used from what is still there', () => {
    const r = run({
      C: { ins: [layer('P', 10)], outs: [move('t', 10, 'A')], onHand: 0 },
      A: { ins: [layer('t-in', 10)], outs: [used('s', 4)], onHand: 6 },
    });
    expect(r.ins['t-in']).toEqual({ cut: 10, used: 4 });
    expect(r.onHand).toEqual({ A: 6 });
  });

  it('takes nothing extra from an oversold outlet', () => {
    const r = run({
      C: { ins: [layer('P', 10)], outs: [move('t', 10, 'A')], onHand: 0 },
      A: { ins: [layer('t-in', 10)], outs: [used('s', 13)], onHand: -3 },
    });
    expect(r.ins['t-in']).toEqual({ cut: 10, used: 10 });
    expect(r.onHand).toEqual({});
  });

  it('follows outlet to outlet and back to central', () => {
    const r = run({
      C: {
        ins: [layer('P', 10), layer('back', 3)],
        outs: [move('t', 10, 'A')],
        onHand: 3,
      },
      A: {
        ins: [layer('t-in', 10)],
        outs: [move('o', 4, 'B'), move('ret', 3, 'C', 'back')],
        onHand: 3,
      },
      B: { ins: [layer('own', 5), layer('o-in', 4)], outs: [], onHand: 9 },
    });
    expect(r.onHand).toEqual({ A: 3, B: 4, C: 3 });
    expect(r.outs.o.cut).toBe(4);
    expect(r.outs.ret.cut).toBe(3);
  });

  it('shares the value by the price of each purchase', () => {
    const r = run({
      C: {
        ins: [layer('P', 5, 5), layer('Q', 5, 10)],
        outs: [move('t', 10, 'A')],
        onHand: 0,
      },
      A: { ins: [layer('t-in', 10)], outs: [], onHand: 10 },
    });
    expect(r.outs.t.share).toBeCloseTo(25 / 75);
  });

  it('copes with records that do not add up', () => {
    const less = run({
      C: { ins: [layer('P', 10)], outs: [move('t', 10, 'A')], onHand: 0 },
      A: { ins: [layer('t-in', 10)], outs: [], onHand: 7 },
    });
    expect(less.ins['t-in']).toEqual({ cut: 10, used: 3 });
    expect(less.onHand).toEqual({ A: 7 });
    const more = run({
      C: { ins: [layer('P', 10)], outs: [move('t', 10, 'A')], onHand: 0 },
      A: { ins: [layer('t-in', 10)], outs: [], onHand: 12 },
    });
    expect(more.onHand).toEqual({ A: 10 });
  });
});
