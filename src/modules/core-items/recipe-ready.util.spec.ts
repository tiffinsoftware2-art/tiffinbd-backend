import { isRecipeReady } from './recipe-ready.util';

describe('isRecipeReady', () => {
  it('is ready when every ingredient has come in', () => {
    expect(isRecipeReady(['a', 'b'], new Set(['a', 'b', 'c']))).toBe(true);
  });
  it('waits while one ingredient is missing', () => {
    expect(isRecipeReady(['a', 'b'], new Set(['a']))).toBe(false);
  });
  it('is not ready without ingredients', () => {
    expect(isRecipeReady([], new Set(['a']))).toBe(false);
  });
});
