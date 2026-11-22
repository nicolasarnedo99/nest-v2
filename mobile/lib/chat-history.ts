// The chat history: every message in the chat, kept in a JSON file on the phone so it survives closing the app.
// It is a record only: the chat model does not read it back, and nothing here can pay.
import { parseProduct, type ShopProduct } from './shop';
import type { BitrefillItem } from './bitrefill';
import { parseProvider, type Provider } from './marketplace';
import { savedRestaurant, type Restaurant } from './agentres';

// `run` marks a confirmed payment: the `at` of the activity entry it watches (none until the run starts; entry ids change each launch, `at` does not)
// and whether its one retry was used.
export type Run = { at?: number; retried?: boolean };
// `dining`: an Agentic Reservations search, offered for 0.01 USDC; once paid it holds the restaurants and the Base transaction.
export type Dining = { search: string; restaurants?: Restaurant[]; transaction?: string | null };
export type ChatMessage = { id: number; from: 'you' | 'nest'; text: string; products?: ShopProduct[]; bitrefill?: BitrefillItem[]; marketplace?: Provider[]; dining?: Dining;
  error?: boolean; voice?: boolean; run?: Run };

// A Bitrefill search card as shown: no packages or prices (those come from detail on Buy).
function bitrefillItem(raw: unknown): BitrefillItem | null {
  const i = raw as Record<string, unknown>;
  if (!i || typeof i !== 'object' || !['giftcard', 'esim', 'topup'].includes(i.kind as string) || typeof i.slug !== 'string' || !/^[a-z0-9_-]{1,80}$/.test(i.slug) ||
    typeof i.name !== 'string' || !(i.country === null || typeof i.country === 'string')) return null;
  return { kind: i.kind as BitrefillItem['kind'], slug: i.slug, name: i.name, country: i.country as string | null, packages: [], fromUsd: null };
}

export const CHAT_LIMIT = 200; // shortcut: the file is rewritten whole and the oldest messages fall off, move to SQLite for a long history.
const UNREADABLE = 'The chat history was unreadable and was ignored';

// Rebuilds a message from only the fields it knows; anything malformed drops the message.
function clean(raw: unknown): ChatMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'number' || !Number.isInteger(r.id) || (r.from !== 'you' && r.from !== 'nest') || typeof r.text !== 'string') return null;
  if ((r.error !== undefined && typeof r.error !== 'boolean') || (r.voice !== undefined && typeof r.voice !== 'boolean')) return null;
  let products: ShopProduct[] | undefined;
  if (r.products !== undefined) {
    if (!Array.isArray(r.products)) return null;
    try { products = r.products.map(parseProduct); } catch { return null; }
  }
  let bitrefill: BitrefillItem[] | undefined;
  if (r.bitrefill !== undefined) {
    const items = Array.isArray(r.bitrefill) ? r.bitrefill.map(bitrefillItem) : [null];
    if (items.some(i => i === null)) return null;
    bitrefill = items as BitrefillItem[];
  }
  let marketplace: Provider[] | undefined;
  if (r.marketplace !== undefined) {
    const providers = Array.isArray(r.marketplace) ? r.marketplace.map(parseProvider) : [null];
    if (providers.some(p => p === null)) return null;
    marketplace = providers as Provider[];
  }
  let dining: Dining | undefined;
  if (r.dining !== undefined) {
    const d = r.dining as Record<string, unknown>;
    if (!d || typeof d !== 'object' || typeof d.search !== 'string') return null;
    // An offer that was never paid comes back as a line, so a reopened chat never shows a second Pay button for it.
    if (d.restaurants === undefined) return { id: r.id, from: r.from, text: 'Agentic Reservations search offered, not paid' };
    if (!(d.transaction == null || (typeof d.transaction === 'string' && /^0x[0-9a-fA-F]{64}$/.test(d.transaction)))) return null;
    const restaurants = Array.isArray(d.restaurants) ? d.restaurants.map(savedRestaurant) : [null];
    if (restaurants.some(x => x === null)) return null;
    dining = { search: d.search, restaurants: restaurants as Restaurant[], transaction: (d.transaction as string | null | undefined) ?? null };
  }
  let run: Run | undefined;
  if (r.run !== undefined) {
    const u = r.run as Record<string, unknown>;
    if (!u || typeof u !== 'object' || (u.at !== undefined && !Number.isInteger(u.at)) || (u.retried !== undefined && typeof u.retried !== 'boolean')) return null;
    run = { ...(u.at !== undefined ? { at: u.at as number } : {}), ...(u.retried !== undefined ? { retried: u.retried as boolean } : {}) };
  }
  return { id: r.id, from: r.from, text: r.text, ...(run ? { run } : {}), ...(products ? { products } : {}), ...(bitrefill ? { bitrefill } : {}), ...(marketplace ? { marketplace } : {}), ...(dining ? { dining } : {}),
    ...(r.error !== undefined ? { error: r.error as boolean } : {}), ...(r.voice !== undefined ? { voice: r.voice as boolean } : {}) };
}

// A missing file is an empty chat. A corrupt one is also empty, but says so in `problem`.
export function parseChat(text: string | null): { messages: ChatMessage[]; problem?: string } {
  if (text === null) return { messages: [] };
  let list: unknown;
  try { list = JSON.parse(text); } catch { return { messages: [], problem: UNREADABLE }; }
  if (!Array.isArray(list)) return { messages: [], problem: UNREADABLE };
  const messages = list.map(clean).filter((m): m is ChatMessage => m !== null).slice(-CHAT_LIMIT);
  const dropped = Math.min(list.length, CHAT_LIMIT) - messages.length;
  return dropped > 0 ? { messages, problem: `${dropped} unreadable chat messages were dropped` } : { messages };
}

// Oldest first, as the chat shows them; only the newest CHAT_LIMIT are written.
export const saveChat = (messages: ChatMessage[]) => JSON.stringify(messages.slice(-CHAT_LIMIT));
