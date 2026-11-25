// What was invested per company on one chain, from confirmed buys (the same ones as `holdings`), for the portfolio sheet's donut.
// No market prices: a slice is what was paid in. Lookup fees are not buys and never appear.
// Which buys ran on Arc is `ranOn`'s rule: Circle Agent Wallet buys record no gas, Base buys are real money, Sepolia ones were USD₮0.
import { holdings, ranOn } from './holdings';
import type { Entry } from './log';

export type Slice = { company: string; invested: bigint; share: number; base?: bigint };
export type Portfolio = { total: bigint; slices: Slice[] };
const on = (entries: Entry[], chain: 'arc' | 'base') => entries.filter(e => 'pay' in e && e.pay !== undefined && ranOn(e.pay) === chain);

// Largest first, with whole-percent shares that sum to 100 (largest remainder). A buy with no recorded amount has no size, so it is left out.
// One chain, or 'all': both added into one view (Nico, 25 Nov), each slice then carrying how much of it was bought on Base (real USDC).
export function portfolio(entries: Entry[], chain: 'arc' | 'base' | 'all' = 'arc'): Portfolio {
  const held = holdings(chain === 'all' ? [...on(entries, 'arc'), ...on(entries, 'base')] : on(entries, chain)).filter(h => h.invested > 0n);
  const onBase = chain === 'all' ? new Map(holdings(on(entries, 'base')).map(h => [h.company, h.invested])) : null;
  const total = held.reduce((sum, h) => sum + h.invested, 0n);
  if (total === 0n) return { total, slices: [] };
  const parts = held.map(h => ({ h, share: Number(h.invested * 100n / total), rest: h.invested * 100n % total }));
  let left = 100 - parts.reduce((sum, p) => sum + p.share, 0);
  for (const p of [...parts].sort((a, b) => (a.rest === b.rest ? 0 : a.rest > b.rest ? -1 : 1))) {
    if (left === 0) break;
    p.share += 1;
    left -= 1;
  }
  return { total, slices: parts.map(({ h, share }) => ({ company: h.company, invested: h.invested, share, ...(onBase ? { base: onBase.get(h.company) ?? 0n } : {}) })) };
}

// A slice rounded down to 0% still exists, so it reads "<1%" rather than "0%".
export const shareLabel = (share: number) => (share < 1 ? '<1%' : `${share}%`);

export type Arc = { length: number; offset: number };

// Each slice's drawn length and where it starts along the ring, both in the ring's own units; `gap` is cut from each slice when there are two or more.
export function donutArcs(shares: number[], circumference: number, gap: number): Arc[] {
  const drawn = shares.filter(share => share > 0).length;
  let start = 0;
  return shares.map(share => {
    const span = circumference * share / 100;
    const arc = { length: Math.max(0, span - (drawn > 1 ? gap : 0)), offset: start };
    start += span;
    return arc;
  });
}

// The inner ring: each slice's arc split into its Base part, then its Arc part, by amount. `scale` is the inner ring's
// circumference over the outer one's, so the two rings line up slice by slice.
export function chainArcs(slices: Slice[], arcs: Arc[], scale: number): { base: Arc; arc: Arc }[] {
  return slices.map((slice, i) => {
    const offset = arcs[i]!.offset * scale, length = arcs[i]!.length * scale;
    const base = slice.invested > 0n ? length * Number(slice.base ?? 0n) / Number(slice.invested) : 0;
    return { base: { offset, length: base }, arc: { offset: offset + base, length: length - base } };
  });
}

// The donut's own order: around the colour wheel, so similar brand colours sit side by side; colours with almost no hue
// (blacks, greys) go last. The rows under it keep largest first. `colorOf` gives "#rrggbb" or "hsl(h, s%, l%)".
export function byHue<T extends { company: string }>(slices: T[], colorOf: (company: string) => string): T[] {
  const key = (company: string): number => {
    const c = colorOf(company), hsl = /^hsl\((\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)%/.exec(c);
    if (hsl) return Number(hsl[2]) < 12 ? 360 : Number(hsl[1]);
    const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255) as [number, number, number];
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d < 0.08) return 360; // no hue to speak of
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
  };
  return [...slices].sort((a, b) => key(a.company) - key(b.company));
}
