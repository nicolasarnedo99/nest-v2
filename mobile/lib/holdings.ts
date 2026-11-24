// What the log says was bought, per company, and how one entry reads in a list. A record, never a control.
import { formatMicro, parseAmount } from '../../server/money';
import type { Entry, Pay } from './log';

export type Holding = { company: string; invested: bigint; buys: number };

// The company a confirmed buy went to, or null: the one App.tsx paid (Always find's, else the model's company, else the lookup's listed
// parent, else the category leader; for an order, its invest).
export function boughtCompany(e: Entry): string | null {
  if ('error' in e || 'received' in e || e.pay?.state !== 'bought' || e.pay.confirmed !== true) return null;
  return e.pay.alwaysFind?.company ?? ('order' in e ? e.invest?.company : e.company || e.lookup?.listedParent || e.category?.leader) ?? null;
}

// Where a buy ran, for Always find: Base, or Arc (gas paid in USDC, or the Circle Agent Wallet); null for Sepolia, before the move to Arc.
export const ranOn = (pay: Pay) => (pay.chain === 'base' ? 'base' : !pay.userOperation && (pay.gas !== undefined || pay.wallet === 'circle') ? 'arc' : null);

// Always find's pick: the company with the most invested in confirmed buys on `chain`, a tie going to the one bought last; null with none.
export function biggestHolding(entries: Entry[], chain: 'base' | 'arc'): string | null {
  const on = entries.filter(e => 'pay' in e && e.pay !== undefined && ranOn(e.pay) === chain);
  const last = (company: string) => Math.max(...on.filter(e => boughtCompany(e) === company).map(e => e.at));
  const [top, ...rest] = holdings(on);
  return top ? rest.filter(h => h.invested === top.invested).reduce((best, h) => (last(h.company) > last(best) ? h.company : best), top.company) : null;
}

// Sorted by invested desc, then company.
export function holdings(entries: Entry[]): Holding[] {
  const byCompany = new Map<string, Holding>();
  for (const e of entries) {
    const company = boughtCompany(e);
    if (!company) continue;
    const value = 'pay' in e ? e.pay?.value : undefined;
    const h = byCompany.get(company) ?? { company, invested: 0n, buys: 0 };
    try { if (value !== undefined) h.invested += parseAmount(value); } catch { /* entries come from anywhere: count the buy, add nothing */ }
    h.buys += 1;
    byCompany.set(company, h);
  }
  return [...byCompany.values()].sort((a, b) => (a.invested === b.invested ? a.company.localeCompare(b.company) : a.invested > b.invested ? -1 : 1));
}

// Micro-units with at least two decimals: 500000n is "0.50", 1234567n is "1.234567".
export const money = (v: bigint) => { const [whole, fraction = ''] = formatMicro(v).split('.'); return `${whole}.${fraction.padEnd(2, '0')}`; };

// A stored value shown as money, or as stored when it does not parse.
export const shown = (value: string) => { try { return money(parseAmount(value)); } catch { return value; } };

export type Summary = { pill: 'Bought' | 'Ordered' | 'Looked up' | 'Nothing bought' | 'Error' | 'Working' | 'Received'; line: string; company: string | null };

// Orders before the move to Arc were paid in USD₮0 on Sepolia, and an entry that got as far as the 402 recorded that network;
// anything else is USDC on Arc testnet.
const SEPOLIA = 'eip155:11155111';
export const orderToken = (order: { network?: string }) => (order.network === SEPOLIA ? 'USD₮0' : 'USDC');
export const orderChain = (order: { network?: string }) => (order.network === SEPOLIA ? 'Sepolia' : 'Arc testnet');

// Where a buy ran: a UserOperation was sent on Sepolia, before Nest moved to Arc testnet; Base is the Base seller, behind a setting.
export const buyChain = (pay: { userOperation?: string; chain?: 'base' }) => (pay.chain === 'base' ? 'Base' : pay.userOperation ? 'Sepolia' : 'Arc testnet');
export const buyFailed = (pay: { userOperation?: string; chain?: 'base' }) => `The buy failed on ${buyChain(pay)}`;
// What a buy on Base mints: never call it a share of the company.
export const INDEX_SHARE = 'a tokenised demo index share';

export function summarise(entry: Entry): Summary {
  if ('error' in entry) return { pill: 'Error', line: entry.error, company: null };
  if ('received' in entry) return { pill: 'Received', line: 'Test funds on Arc testnet', company: null };
  if ('order' in entry) {
    const { order } = entry;
    if (order.error !== undefined) return { pill: 'Error', line: order.error, company: null };
    const demo = order.seller === 'bitrefill' ? `Demo purchase on ${orderChain(order)}` : 'Demo order, not shipped';
    return order.state === 'done' ? { pill: 'Ordered', line: `${demo} · ${money(BigInt(order.amount))} ${orderToken(order)}`, company: null } : { pill: 'Working', line: 'Ordering…', company: null };
  }
  const { pay, lookup } = entry;
  const company = pay?.alwaysFind?.company ?? entry.company ?? lookup?.listedParent ?? entry.category?.leader ?? null;
  if (pay?.state === 'bought' && pay.confirmed === true) return { pill: 'Bought', line: `${company ?? entry.merchant} · ${pay.value !== undefined ? `${shown(pay.value)} invested` : 'bought'}${
    pay.chain === 'base' ? ` · ${INDEX_SHARE} on Base` : ''}${pay.alwaysFind ? ' · Always find' : ''}`, company };
  if (pay?.error?.startsWith('Nothing bought')) return { pill: 'Nothing bought', line: pay.error, company };
  if (pay?.error !== undefined) return { pill: 'Error', line: pay.error, company };
  if (pay?.state === 'bought') return { pill: 'Error', line: buyFailed(pay), company };
  if (pay) return { pill: 'Working', line: 'Buying…', company };
  if (lookup?.state === 'done') return { pill: 'Looked up', line: `${lookup.operator ?? 'Unknown'} · ${lookup.listedParent ?? 'not listed'}`, company };
  if (lookup?.error !== undefined) return { pill: 'Nothing bought', line: lookup.error, company };
  if (lookup) return { pill: 'Working', line: 'Looking up…', company };
  if (company) return { pill: 'Nothing bought', line: `${company} · nothing invested`, company };
  return { pill: 'Nothing bought', line: 'No listed company', company: null };
}
