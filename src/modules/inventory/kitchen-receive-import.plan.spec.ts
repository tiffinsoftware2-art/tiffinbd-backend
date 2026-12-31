import {
  planReceive,
  ReceiveCells,
  ReceiveItem,
} from './kitchen-receive-import.plan';

const item = (o: Partial<ReceiveItem>): ReceiveItem => ({
  id: 'e',
  code: 'T-0001',
  name: 'Egg',
  kind: 'RAW',
  is_active: true,
  unit: 'pcs',
  alt_unit: 'gm',
  alt_per_base: 50,
  stock: 10,
  ...o,
});
const items = [
  item({}),
  item({ id: 'r', code: 'T-0002', name: 'Rice', unit: 'gm', alt_unit: null }),
  item({ id: 'b', code: 'T-0003', name: 'Bun', kind: 'FINAL' }),
  item({ id: 'o', code: 'T-0004', name: 'Old', is_active: false }),
];
const plan = (...rows: ReceiveCells[]) =>
  planReceive(
    rows.map((cells, i) => ({ row: i + 1, cells, problems: [] })),
    items,
  );

describe('planReceive', () => {
  it('takes filled rows and skips blank ones', () => {
    const p = plan(
      { code: 't-0001', quantity: '4' },
      { name: ' rice ', quantity: '1.5', unit: 'GM' },
      { code: 'T-0003' },
      { code: 'T-0004', quantity: '0' },
    );
    expect(p.rows.map((r) => [r.item_id, r.quantity])).toEqual([
      ['e', 4],
      ['r', 1.5],
    ]);
    expect([p.skipped, p.errors]).toEqual([2, []]);
  });

  it('converts the second unit', () => {
    const [r] = plan({ code: 'T-0001', quantity: '100', unit: 'gm' }).rows;
    expect([r.quantity, r.typed]).toEqual([2, '100 gm']);
  });

  it.each<[string, ReceiveCells, RegExp]>([
    ['more than central has', { name: 'Egg', quantity: '11' }, /Only 10 pcs/],
    ['wrong unit', { name: 'Egg', quantity: '1', unit: 'kg' }, /not kg/],
    ['not a number', { name: 'Egg', quantity: 'two' }, /not a quantity/],
    ['comma as a point', { name: 'Egg', quantity: '1,5' }, /not a quantity/],
    ['thousands', { name: 'Egg', quantity: '1,00,000' }, /asks for 100,000/],
    ['below zero', { name: 'Egg', quantity: '-1' }, /not a quantity/],
    ['unknown', { name: 'Eggs', quantity: '1' }, /not in the item list/],
    ['no item', { quantity: '1' }, /code or name/],
    ['made here', { name: 'Bun', quantity: '1' }, /made in the kitchen/],
    ['inactive', { name: 'Old', quantity: '1' }, /inactive/],
    [
      'code and name differ',
      { code: 'T-0001', name: 'Rice', quantity: '1' },
      /but the name is/,
    ],
  ])('refuses: %s', (_, cells, message) => {
    const p = plan(cells);
    expect(p.rows).toEqual([]);
    expect(p.errors[0].message).toMatch(message);
  });

  it('refuses the same item twice', () => {
    const p = plan(
      { code: 'T-0001', quantity: '1' },
      { name: 'Egg', quantity: '1' },
    );
    expect(p.errors).toEqual([
      { row: 2, message: '"Egg" is already on row 1. Put it on one row.' },
    ]);
  });
});
