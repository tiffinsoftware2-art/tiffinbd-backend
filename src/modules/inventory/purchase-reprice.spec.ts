import { repriceLayer, TracePlace } from './purchase-trace.util';

const at = (p: Partial<TracePlace>): TracePlace => ({
  ins: [],
  outs: [],
  onHand: 0,
  ...p,
});

describe('repriceLayer', () => {
  it('follows a price through a delivery to what was sold', () => {
    const places = new Map([
      [
        'central',
        at({
          ins: [
            { key: 'free', qty: 5000, unit: 0 },
            { key: 'paid', qty: 5000, unit: 20 },
          ],
          outs: [
            {
              key: 't',
              qty: 10000,
              kind: 'moved',
              to: { place: 'o', key: 'in', offset: 0 },
            },
          ],
        }),
      ],
      [
        'o',
        at({
          ins: [{ key: 'in', qty: 10000, unit: 10 }],
          outs: [{ key: 'sale', qty: 4000, kind: 'used' }],
          onHand: 6000,
        }),
      ],
    ]);
    const r = repriceLayer(places, 'free', 10, 0);
    expect(r.outs.get('t')!.value).toBeCloseTo(150);
    expect(r.ins.get('in')).toBeCloseTo(150);
    // One average price per delivery: 15 each.
    expect(r.outs.get('sale')).toEqual({ qty: 4000, value: 60, change: 20 });
  });

  it('leaves what came from other purchases alone', () => {
    const r = repriceLayer(
      new Map([
        [
          'central',
          at({
            ins: [
              { key: 'free', qty: 1000, unit: 0 },
              { key: 'paid', qty: 1000, unit: 5 },
            ],
            outs: [
              { key: 'a', qty: 1000, kind: 'used' },
              { key: 'b', qty: 1000, kind: 'used' },
            ],
          }),
        ],
      ]),
      'free',
      7,
      0,
    );
    expect([...r.outs.keys()]).toEqual(['a']);
  });

  it('prices what was oversold at the average', () => {
    const r = repriceLayer(
      new Map([
        [
          'o',
          at({
            ins: [
              { key: 'free', qty: 1000, unit: 0 },
              { key: 'later', qty: 5000, unit: 9 },
            ],
            outs: [{ key: 'sale', qty: 3000, kind: 'used', short: 2000 }],
            onHand: 3000,
          }),
        ],
      ]),
      'free',
      6,
      8,
    );
    expect(r.outs.get('sale')!.value).toBeCloseTo(6 + 2 * 8);
  });

  it('ends when stock goes round between two outlets', () => {
    const r = repriceLayer(
      new Map([
        [
          'a',
          at({
            ins: [
              { key: 'free', qty: 4000, unit: 0 },
              { key: 'back', qty: 2000, unit: 0 },
            ],
            outs: [
              {
                key: 'go',
                qty: 4000,
                kind: 'moved',
                to: { place: 'b', key: 'there', offset: 0 },
              },
              { key: 'sale', qty: 2000, kind: 'used' },
            ],
          }),
        ],
        [
          'b',
          at({
            ins: [{ key: 'there', qty: 4000, unit: 0 }],
            outs: [
              {
                key: 'ret',
                qty: 2000,
                kind: 'moved',
                to: { place: 'a', key: 'back', offset: 0 },
              },
            ],
            onHand: 2000,
          }),
        ],
      ]),
      'free',
      3,
      0,
    );
    expect(r.outs.get('sale')!.value).toBeCloseTo(6);
  });
});
