// How order lines and menu items are matched by name: ignoring case and extra
// spaces.
export const normName = (v: string): string =>
  v.trim().replace(/\s+/g, ' ').toLowerCase();

interface Part {
  menu_item_id: string;
  core_item_id: string;
  quantity: number | string;
}

// Website name → what it is made from, for copying to platform menus. Several
// website items can share a name: the ones without core items are ignored, and
// if the others differ there is no safe choice (null).
export function partsByName<P extends Part>(
  items: { id: string; name: string }[],
  parts: P[],
): Map<string, P[] | null> {
  const signature = (list: P[]) =>
    list
      .map((p) => `${p.core_item_id}:${Number(p.quantity)}`)
      .sort()
      .join(',');
  const out = new Map<string, P[] | null>();
  for (const item of items) {
    const own = parts.filter((p) => p.menu_item_id === item.id);
    if (!own.length) continue;
    const name = normName(item.name);
    const seen = out.get(name);
    if (seen === undefined) out.set(name, own);
    else if (seen && signature(seen) !== signature(own)) out.set(name, null);
  }
  return out;
}
