// What was spent today (a Madrid day) lives in a small JSON file; a buy counts
// as soon as it is sent, and is given back only if sending failed outright.
// Savings buys have no daily cap, only a per-buy minimum and a fee bound; shopping orders are not counted here.
// The chat agent's daily budget (orders and lookups) is counted the same way, in its own file (agentSpend).
import { madridDay } from '../../server/money';
import { money } from './holdings';
import { SMALLEST_BUY } from './settings';

export type Store = { read(): string | null; write(text: string): void };

// An unreadable record throws: spending is refused rather than reset to zero.
function spentOn(store: Store, day: string): bigint {
  const text = store.read();
  if (text === null) return 0n;
  const saved = JSON.parse(text) as { day: string; spent: string };
  return saved.day === day ? BigInt(saved.spent) : 0n;
}

export const MAX_FEE = 10_000n; // 0.01 USDC

// Counts a buy or a lookup fee of `amount` toward today's total. `release` gives it back, until `submit` marks it handed to the bundler.
export function spend(store: Store, amount: bigint, now = new Date(), kind: 'buy' | 'fee' = 'buy'): { submit(): void; release(): void } {
  if (kind === 'fee' ? amount <= 0n || amount > MAX_FEE : amount < SMALLEST_BUY)
    throw new Error(kind === 'fee' ? 'Each lookup fee must be above 0 and at most 0.01' : `Each buy must be at least ${money(SMALLEST_BUY)}`);
  return count(store, amount, now);
}

// Counts `amount` against today's total in `store`; with a `cap`, refuses it past that without counting it.
function count(store: Store, amount: bigint, now: Date, cap?: bigint, refused?: (spent: bigint) => string): { submit(): void; release(): void } {
  const day = madridDay(now);
  const spent = spentOn(store, day);
  if (cap !== undefined && spent + amount > cap) throw new Error(refused!(spent));
  store.write(JSON.stringify({ day, spent: (spent + amount).toString() }));
  let submitted = false;
  // Once handed to the bundler the buy may land even if the call throws, so it stays counted for the day.
  const submit = () => { submitted = true; };
  return { submit, release: () => {
    if (submitted) return;
    const text = store.read();
    if (text === null || (JSON.parse(text) as { day: string }).day !== day) return; // a new day already started from zero
    const left = spentOn(store, day) - amount;
    store.write(JSON.stringify({ day, spent: (left < 0n ? 0n : left).toString() }));
  } };
}

export const spentToday = (store: Store, now = new Date()) => spentOn(store, madridDay(now));

// What is left of the agent's budget today; a budget lowered under what was spent leaves nothing, never less.
export function agentLeft(store: Store, cap: bigint, now = new Date()): bigint {
  const spent = spentOn(store, madridDay(now));
  return spent >= cap ? 0n : cap - spent;
}

// Counts an order or a lookup fee against the agent's budget for today, refused before signing when it would pass `cap`.
export const agentSpend = (store: Store, amount: bigint, cap: bigint, now = new Date()) =>
  count(store, amount, now, cap, spent => `Over today's agent budget: ${money(spent >= cap ? 0n : cap - spent)} USDC left`);
