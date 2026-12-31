// Which part of a purchase was set to zero by a Stock Reset, so the purchase
// can be deleted together with that part of the reset.
//
// Central stock is used first in, first out (see fifo.util.ts): laid end to
// end, the 1st unit out is the 1st unit in. So a purchase was used by whatever
// overlaps its own stretch of the queue.

export interface StockIn {
  id: string;
  qty: number;
}

export interface StockOut {
  // The reset line that set this to zero; null = sent to an outlet or kitchen.
  reset_line_id: string | null;
  qty: number;
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

// Both lists oldest first. Returns how much of the purchase each reset took.
export function resetShare(
  ins: StockIn[],
  outs: StockOut[],
  purchaseId: string,
): Map<string, number> {
  const share = new Map<string, number>();
  const at = ins.findIndex((i) => i.id === purchaseId);
  if (at < 0) return share;
  const start = ins.slice(0, at).reduce((s, i) => s + i.qty, 0);
  const end = start + ins[at].qty;
  let pos = 0;
  for (const o of outs) {
    const overlap = r3(Math.min(end, pos + o.qty) - Math.max(start, pos));
    if (o.reset_line_id && overlap > 0) share.set(o.reset_line_id, overlap);
    pos += o.qty;
  }
  return share;
}
