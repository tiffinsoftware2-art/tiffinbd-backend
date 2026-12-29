import { ExistingItem, planImport, SheetRow } from './inventory-import.plan';

const rice: ExistingItem = {
  id: 'i1',
  code: 'T-0001',
  name: 'Rice',
  kind: 'RAW',
  category_id: 'c1',
  unit_id: 'gm',
  alt_unit_id: null,
  alt_per_base: null,
  default_quantity: null,
  default_price: 100,
  reorder_level: null,
  reorder_quantity: null,
  is_active: true,
};
const oil: ExistingItem = { ...rice, id: 'i2', code: 'T-0002', name: 'Oil' };
const categories = [{ id: 'c1', name: 'Dry' }];
const units = [
  { id: 'gm', name: 'gm' },
  { id: 'pcs', name: 'pcs' },
];
const run = (cells: SheetRow['cells'][], locked: string[] = []) =>
  planImport(
    cells.map((c, i) => ({ row: i + 2, cells: c })),
    [rice, oil],
    categories,
    units,
    new Set(locked),
  );

describe('planImport', () => {
  it('adds a new item with a new category and unit', () => {
    const p = run([{ name: ' Milk ', category: 'Dairy', unit: 'ml' }]);
    expect(p.errors).toEqual([]);
    expect(p.rows[0]).toMatchObject({ action: 'create', name: 'Milk' });
    expect(p.newCategories).toEqual(['Dairy']);
    expect(p.newUnits).toEqual([{ name: 'ml', default_quantity: 1000 }]);
  });

  it('adds a repeated new category once', () => {
    const p = run([
      { name: 'Milk', category: 'Dairy', unit: 'gm' },
      { name: 'Ghee', category: 'dairy', unit: 'gm' },
    ]);
    expect(p.newCategories).toEqual(['Dairy']);
  });

  it('matches by name or code and leaves blanks alone', () => {
    const p = run([{ name: 'rice' }, { code: 't-0002', default_price: '120' }]);
    expect(p.rows.map((r) => r.action)).toEqual(['update', 'update']);
    expect(p.rows[0].values).toEqual({ name: 'rice' });
    expect(p.rows[1].values).toEqual({ default_price: 120 });
  });

  it('reports an unchanged row', () => {
    const p = run([
      { code: 'T-0001', name: 'Rice', category: 'dry', unit: 'GM' },
    ]);
    expect(p.rows[0].action).toBe('unchanged');
  });

  it('refuses a unit change on a used item', () => {
    const p = run([{ name: 'Rice', unit: 'pcs' }], ['i1']);
    expect(p.errors[0].message).toContain("unit can't be changed");
  });

  it.each([
    [{ name: 'Milk', unit: 'gm' }, 'needs a category'],
    [{ name: 'Milk', category: 'Dry' }, 'needs a unit'],
    [{ code: 'T-0001', name: 'Oil' }, 'belongs to'],
    [{ name: 'Rice', default_price: '-1' }, 'must be a number'],
    [{ name: 'Rice', alt_unit: 'pcs' }, 'how many'],
    [{ name: 'Rice', alt_unit: 'gm', alt_per_base: '2' }, 'different'],
    [{ name: 'Rice', is_active: 'maybe' }, 'yes or no'],
    [{ code: 'T-9999' }, 'Enter a name'],
  ])('rejects %j', (cells, message) => {
    const p = run([cells]);
    expect(p.errors.map((e) => e.message).join(' ')).toContain(message);
    expect(p.rows[0].action).toBe('error');
  });

  it.each(['1,5', '0x10', '1e3', '12.345'])('refuses the price %s', (price) => {
    expect(run([{ name: 'Rice', default_price: price }]).errors).toHaveLength(
      1,
    );
  });

  it('reads grouped digits', () => {
    for (const price of ['1,250', '1,25,000', '৳ 1,250.50'])
      expect(run([{ name: 'Rice', default_price: price }]).errors).toEqual([]);
  });

  it('will not keep an old conversion when the unit changes', () => {
    const egg = {
      ...rice,
      unit_id: 'pcs',
      alt_unit_id: 'gm',
      alt_per_base: 57,
    };
    const go = (cells: SheetRow['cells']) =>
      planImport([{ row: 2, cells }], [egg], categories, units, new Set());
    expect(
      go({ name: 'Rice', unit: 'dozen', alt_per_base: '57' }).errors[0].message,
    ).toContain('unit changes');
    expect(
      go({ name: 'Rice', unit: 'dozen', alt_per_base: '684' }).errors,
    ).toEqual([]);
    expect(
      go({ name: 'Rice', unit: 'dozen', alt_unit: 'none', alt_per_base: '57' })
        .errors,
    ).toEqual([]);
  });

  it('does not hide a wrong name behind a kitchen product code', () => {
    const sauce = {
      ...rice,
      id: 'f',
      code: 'T-0040',
      name: 'Sauce',
      kind: 'FINAL',
    };
    const p = planImport(
      [{ row: 2, cells: { code: 'T-0040', name: 'Milk' } }],
      [sauce],
      categories,
      units,
      new Set(),
    );
    expect(p.rows[0].action).toBe('error');
  });

  it('rejects the same item twice', () => {
    const p = run([{ name: 'Rice' }, { code: 'T-0001' }]);
    expect(p.errors).toEqual([
      { row: 3, message: 'This item is already on row 2.' },
    ]);
  });
});
