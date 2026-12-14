import { fifoCost, nextUnitPrice, remainingLayers, layersValue } from './fifo.util';

// Eggs: 100 bought at 10 tk, then 100 at 12.5 tk.
const eggs = [
  { qty: 100, unit: 10 },
  { qty: 100, unit: 12.5 },
];

describe('FIFO costing', () => {
  it('uses the old price until the old stock is gone', () => {
    expect(fifoCost(eggs, 0, 60, 0)).toBe(600);
    expect(fifoCost(eggs, 60, 40, 0)).toBe(400);
  });

  it('spans two layers when the old one runs out', () => {
    // 80 used already; next 50 = 20 old (10) + 30 new (12.5)
    expect(fifoCost(eggs, 80, 50, 0)).toBe(20 * 10 + 30 * 12.5);
  });

  it('moves to the new price after the old stock is used', () => {
    expect(fifoCost(eggs, 100, 10, 0)).toBe(125);
    expect(nextUnitPrice(eggs, 100)).toBe(12.5);
    expect(nextUnitPrice(eggs, 99)).toBe(10);
  });

  it('values what is left layer by layer', () => {
    expect(layersValue(remainingLayers(eggs, 150))).toBe(50 * 12.5);
    expect(layersValue(remainingLayers(eggs, 0))).toBe(1000 + 1250);
  });

  it('prices units beyond the queue at the fallback', () => {
    expect(fifoCost(eggs, 190, 20, 11)).toBe(10 * 12.5 + 10 * 11);
  });
});
