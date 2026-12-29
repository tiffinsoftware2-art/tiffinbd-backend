// What an outlet is short of, worked out from the recipes of the core items it
// makes, its minimums and its own stock.

// Portions to keep stock for, when a core item isn't assigned to the outlet.
export const DEFAULT_PORTIONS = 10;

export type NeedStatus = 'OUT' | 'LOW';

export interface NeedInput {
  // One recipe line of a core item the outlet makes.
  lines: {
    item_id: string;
    core_item_name: string;
    // For one portion.
    quantity: number;
    // How many portions to keep stock for.
    portions: number;
  }[];
  // The outlet's own minimums.
  minimums: {
    item_id: string;
    min: number;
    reorder_quantity: number | null;
  }[];
  // By item. Missing = none.
  onHand: Map<string, number>;
}

export interface Need {
  item_id: string;
  on_hand: number;
  needed: number;
  status: NeedStatus;
  used_in: string[];
  // How much to ask for. Always above zero.
  suggested: number;
}

// Rounded up to 3 decimals (ignoring float noise, e.g. 3 x 0.1 is 0.3).
const ceil3 = (v: number): number => Math.ceil(v * 1000 - 1e-6) / 1000;

export function computeNeeds({ lines, minimums, onHand }: NeedInput): Need[] {
  const items = new Map<
    string,
    { needed: number; portion: number; usedIn: Set<string> }
  >();
  const entry = (id: string) => {
    let e = items.get(id);
    if (!e)
      items.set(id, (e = { needed: 0, portion: 0, usedIn: new Set<string>() }));
    return e;
  };
  for (const l of lines) {
    const e = entry(l.item_id);
    e.needed = Math.max(e.needed, ceil3(l.quantity * l.portions));
    // The biggest single portion: with less than this, something can't be made.
    e.portion = Math.max(e.portion, l.quantity);
    e.usedIn.add(l.core_item_name);
  }
  const levels = new Map(minimums.map((m) => [m.item_id, m]));
  for (const id of levels.keys()) entry(id);

  const out: Need[] = [];
  for (const [id, e] of items) {
    const have = onHand.get(id) ?? 0;
    const level = levels.get(id);
    const needed = Math.max(e.needed, level?.min ?? 0);
    const atMinimum = level !== undefined && have <= level.min;
    if (have >= needed && !atMinimum) continue;
    const suggested = ceil3(
      Math.max(level?.reorder_quantity ?? 0, 2 * needed - have),
    );
    out.push({
      item_id: id,
      on_hand: have,
      needed,
      status: have <= 0 || have < e.portion ? 'OUT' : 'LOW',
      used_in: [...e.usedIn].sort((a, b) => a.localeCompare(b)),
      // Nothing to work from (a minimum of 0 and none left): ask for one.
      suggested: suggested > 0 ? suggested : 1,
    });
  }
  return out;
}
