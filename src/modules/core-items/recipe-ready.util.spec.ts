import { shortItemIds } from './recipe-ready.util';

describe('shortItemIds', () => {
  const recipe = [
    { item_id: 'rice', quantity: '0.300' },
    { item_id: 'egg', quantity: 1 },
  ];
  it('is empty when there is enough for one', () => {
    const have = new Map([
      ['rice', 0.1 + 0.2],
      ['egg', 1],
    ]);
    expect(shortItemIds(recipe, have)).toEqual([]);
  });
  it('lists an item that is not enough for one', () => {
    const have = new Map([
      ['rice', 0.299],
      ['egg', 5],
    ]);
    expect(shortItemIds(recipe, have)).toEqual(['rice']);
  });
  it('lists items with no stock or stock below zero', () => {
    expect(shortItemIds(recipe, new Map([['egg', -2]]))).toEqual([
      'rice',
      'egg',
    ]);
  });
});
