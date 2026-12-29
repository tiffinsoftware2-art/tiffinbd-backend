import { computeNeeds, NeedInput } from './stock-needs.util';

const line = (
  item_id: string,
  quantity: number,
  portions = 10,
  core_item_name = 'Burger',
) => ({ item_id, quantity, portions, core_item_name });

const needs = (d: Partial<NeedInput> & { have?: [string, number][] }) =>
  computeNeeds({
    lines: d.lines ?? [],
    minimums: d.minimums ?? [],
    onHand: new Map(d.have ?? []),
  });

describe('computeNeeds', () => {
  it('lists a missing ingredient as OUT and suggests twice what is needed', () => {
    expect(needs({ lines: [line('bun', 1)] })).toEqual([
      {
        item_id: 'bun',
        on_hand: 0,
        needed: 10,
        status: 'OUT',
        used_in: ['Burger'],
        suggested: 20,
      },
    ]);
  });

  it('is LOW with at least one portion but less than the target', () => {
    const [n] = needs({ lines: [line('bun', 1)], have: [['bun', 4]] });
    expect(n.status).toBe('LOW');
    expect(n.suggested).toBe(16);
  });

  it('leaves out an ingredient there is enough of, despite float noise', () => {
    expect(
      needs({ lines: [line('oil', 0.1, 3)], have: [['oil', 0.3]] }),
    ).toEqual([]);
  });

  it('takes the biggest need over core items, not the sum', () => {
    const [n] = needs({
      lines: [line('onion', 20, 10, 'Burger'), line('onion', 50, 2, 'Kebab')],
      have: [['onion', 30]],
    });
    expect(n.needed).toBe(200);
    expect(n.used_in).toEqual(['Burger', 'Kebab']);
    // Not enough for one Kebab.
    expect(n.status).toBe('OUT');
  });

  it('lists an item at its minimum, and uses the reorder quantity', () => {
    const [n] = needs({
      minimums: [{ item_id: 'salt', min: 5, reorder_quantity: 50 }],
      have: [['salt', 5]],
    });
    expect(n).toMatchObject({ needed: 5, status: 'LOW', suggested: 50 });
  });

  it('never suggests zero or less', () => {
    const [n] = needs({
      minimums: [{ item_id: 'salt', min: 0, reorder_quantity: null }],
    });
    expect(n.suggested).toBeGreaterThan(0);
  });

  it('covers an oversold (negative) stock', () => {
    const [n] = needs({ lines: [line('bun', 1)], have: [['bun', -3]] });
    expect(n).toMatchObject({ status: 'OUT', suggested: 23 });
  });
});
