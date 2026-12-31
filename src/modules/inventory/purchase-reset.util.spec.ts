import { resetShare } from './purchase-reset.util';

const reset = (id: string, qty: number) => ({ reset_line_id: id, qty });
const sent = (qty: number) => ({ reset_line_id: null, qty });
const share = (...a: Parameters<typeof resetShare>) =>
  Object.fromEntries(resetShare(...a));

describe('resetShare', () => {
  it('gives a purchase that was fully set to zero all of the reset', () => {
    expect(share([{ id: 'a', qty: 10 }], [reset('r', 10)], 'a')).toEqual({
      r: 10,
    });
  });

  it('leaves a later purchase out of an earlier reset', () => {
    const ins = [
      { id: 'a', qty: 10 },
      { id: 'b', qty: 5 },
    ];
    expect(share(ins, [reset('r', 10)], 'a')).toEqual({ r: 10 });
    expect(share(ins, [reset('r', 10)], 'b')).toEqual({});
  });

  it('counts only what was not sent out before the reset', () => {
    expect(
      share([{ id: 'a', qty: 10 }], [sent(4), reset('r', 6)], 'a'),
    ).toEqual({ r: 6 });
  });

  it('splits one reset over the purchases it emptied', () => {
    const ins = [
      { id: 'a', qty: 10 },
      { id: 'b', qty: 5.5 },
    ];
    const outs = [sent(3), reset('r', 12.5)];
    expect(share(ins, outs, 'a')).toEqual({ r: 7 });
    expect(share(ins, outs, 'b')).toEqual({ r: 5.5 });
  });

  it('finds nothing for an unknown purchase', () => {
    expect(share([{ id: 'a', qty: 1 }], [reset('r', 1)], 'x')).toEqual({});
  });
});
