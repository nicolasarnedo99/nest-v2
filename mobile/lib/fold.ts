// Chat lists (shop products, Bitrefill items and packages, marketplace providers) show 3 options until expanded.
export const FOLD = 3;

// The options on screen and how many are folded away. A picked option past the fold opens the whole list, so it is never hidden.
export function folded<T>(items: T[], open: boolean, picked = -1): { items: T[]; hidden: number } {
  return open || picked >= FOLD || items.length <= FOLD ? { items, hidden: 0 } : { items: items.slice(0, FOLD), hidden: items.length - FOLD };
}
