import { kitchenStockReport } from './kitchen-stock-report';

const row = (
  kind: string,
  item_name: string,
  quantity: number,
  value: number,
) => ({
  code: 'T-1',
  unit: 'gm',
  kind,
  item_name,
  quantity,
  value,
});

describe('kitchenStockReport', () => {
  it('splits raw and final, totals the worth and counts missing prices', () => {
    const doc = kitchenStockReport([
      row('RAW', 'Rice', 10, 0.1),
      row('RAW', 'Oil', 5, 0.2),
      row('RAW', 'Salt', 5, 0),
      row('RAW', 'Gone', 0, 0),
      row('FINAL', 'Bun', 2, 1200),
    ]);
    const [raw, final] = doc.tables;
    expect(raw.rows.map((r) => r[1])).toEqual(['Rice', 'Oil', 'Salt', 'Gone']);
    expect(raw.footer?.[4]).toBe(0.3);
    expect(final.rows).toEqual([['T-1', 'Bun', 2, 'gm', 1200]]);
    expect(doc.lines[1]).toBe('Total worth: Tk 1,200.30');
    expect(doc.lines[2]).toMatch(/^1 item/);
  });

  it('works with an empty kitchen', () => {
    const doc = kitchenStockReport([]);
    expect(doc.lines).toHaveLength(2);
    expect(doc.tables[0].note).toBe('None in the kitchen.');
  });
});
