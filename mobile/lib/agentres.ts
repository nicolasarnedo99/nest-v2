// Agentic Reservations (agentres.dev), listed in Circle's Agent Marketplace: Blackbird's restaurant catalog (mostly New York and
// San Francisco) with today's specials. It is the one marketplace service Nest pays, and the only real money in the app:
// 0.01 USDC a search, over x402 in USDC on Base mainnet, signed on the phone only after the user taps to pay.
import { countAgentOrder, OrderFailed, paidRequest, type AgentBudget, type Expected, type Signer } from './x402';

const URL_BASE = 'https://agentres.dev/api/discover/restaurants';
// Base USDC's EIP-712 domain is "USD Coin" version 2; payTo is the seller's address from its live 402 (22 Nov 2026), pinned.
export const AGENTRES: Expected & { payTo: string } = { network: 'eip155:8453', asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  name: 'USD Coin', version: '2', maxAmount: 10_000n, payTo: '0x66717045858d9f598e2ebd046bf42a0b1063c0fa' };

export type Restaurant = { name: string; cuisine: string | null; place: string | null; price: string | null; website: string | null; specials: string[] };

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const FOOD = /^(restaurants?|reservations?|dinner|lunch|brunch|breakfast|eat|eating|food|bistro|trattoria|sushi|pizza|steakhouse|tapas)$/;
// Words that only say "a restaurant, please": the catalog's full-text search over name, cuisine, city and neighborhood can't use them.
const FILLER = new Set(['find', 'me', 'a', 'an', 'the', 'in', 'at', 'for', 'to', 'of', 'near', 'book', 'get', 'show', 'good', 'best', 'some',
  'restaurant', 'restaurants', 'table', 'place', 'places', 'somewhere', 'please', 'tonight', 'today']);
const HTTP = /^https?:\/\/[^\s/?#]+[^\s]*$/i;

export const isRestaurantSearch = (search: string) => words(search).some(w => FOOD.test(w));

// "… in the West Village" names a place, and then the place is the whole query, as in the API's own example ("italian west village").
// The neighborhood filter alone found nothing (23 Nov), and the rest of a request ("reservation four people") matches nothing either.
const MEALS = new Set(['dinner', 'lunch', 'brunch', 'breakfast', 'eat', 'eating', 'food', 'reservation', 'reservations']);
// A cuisine named before the place stays with it ("sushi … in New York" → "sushi new york"); other words before a place are dropped.
const CUISINE = /^(sushi|pizza|tapas|steakhouse|trattoria|bistro|italian|french|japanese|chinese|thai|indian|mexican|korean|vietnamese|american|mediterranean|greek|spanish|seafood|vegan|vegetarian|ramen|burgers?|bbq|barbecue|bakery|cafe|coffee|deli|dumplings?|noodles?|tacos?|lebanese|turkish|peruvian|ethiopian)$/;
export function discoveryUrl(search: string): URL {
  const url = new URL(URL_BASE);
  const found = /\b(?:in|near|around)\s+(?:the\s+)?([\p{L}\s'-]+?)\s*[.!?]*$/iu.exec(search.trim());
  const place = found?.[1];
  const query = place ? [...words(search.slice(0, found!.index)).filter(w => CUISINE.test(w)), ...words(place)].join(' ')
    : words(search).filter(w => !FILLER.has(w) && !MEALS.has(w)).join(' ');
  if (query) url.searchParams.set('query', query);
  url.searchParams.set('fields', 'full');
  url.searchParams.set('limit', '10');
  return url;
}

const strings = (v: unknown) => Array.isArray(v) && v.every(x => typeof x === 'string') ? v as string[] : null;

// Known fields only; a row with a wrong type fails the whole answer, so nothing half-read is shown after paying.
export function parseRestaurants(body: unknown): Restaurant[] {
  const list = (body as { restaurants?: unknown } | null)?.restaurants;
  if (!Array.isArray(list)) throw new Error('unreadable');
  return list.map(raw => {
    const r = raw as Record<string, unknown>;
    if (!r || typeof r !== 'object' || typeof r.name !== 'string' || !r.name.trim()) throw new Error('unreadable');
    const cuisine = r.cuisine === undefined ? [] : strings(r.cuisine);
    const hoods = r.neighborhoods === undefined ? [] : strings(r.neighborhoods);
    const cities = r.cities === undefined ? [] : strings(r.cities);
    if (!cuisine || !hoods || !cities || !(r.price == null || (Number.isInteger(r.price) && (r.price as number) >= 1 && (r.price as number) <= 4))) throw new Error('unreadable');
    if (!(r.specials == null || Array.isArray(r.specials))) throw new Error('unreadable');
    const specials = ((r.specials as unknown[] | null) ?? []).map(raw => {
      const sp = raw as Record<string, unknown>;
      if (!sp || typeof sp.label !== 'string') throw new Error('unreadable');
      return typeof sp.emoji === 'string' && sp.emoji ? `${sp.emoji} ${sp.label}` : sp.label;
    });
    return { name: r.name.trim(), cuisine: cuisine.join(', ') || null, place: hoods[0] ?? cities[0] ?? null,
      price: r.price == null ? null : '$'.repeat(r.price as number), website: typeof r.website_url === 'string' && HTTP.test(r.website_url) ? r.website_url : null, specials };
  });
}

// A restaurant read back from the chat history: exactly the fields Nest stored, or null.
export function savedRestaurant(raw: unknown): Restaurant | null {
  const r = raw as Record<string, unknown>;
  const text = (v: unknown) => v === null || typeof v === 'string';
  if (!r || typeof r !== 'object' || typeof r.name !== 'string' || !text(r.cuisine) || !text(r.place) || !(r.price === null || (typeof r.price === 'string' && /^\${1,4}$/.test(r.price))) ||
    !(r.website === null || (typeof r.website === 'string' && HTTP.test(r.website))) || !strings(r.specials)) return null;
  return { name: r.name, cuisine: r.cuisine as string | null, place: r.place as string | null, price: r.price as string | null, website: r.website as string | null, specials: [...(r.specials as string[])] };
}

// One paid search: the 402 is checked against AGENTRES (0.01 USDC at most, Base, the pinned payee) and counted toward
// today's agent budget before the phone signs.
export async function paidDiscovery(input: { search: string; signer: Signer; agentBudget?: AgentBudget; fetch?: typeof fetch; now?: () => Date })
: Promise<{ restaurants: Restaurant[]; amount: bigint; transaction: string | null }> {
  const { result, amount, transaction } = await paidRequest({ url: discoveryUrl(input.search), signer: input.signer, expected: AGENTRES,
    count: countAgentOrder({ agentBudget: input.agentBudget, now: input.now }), fetch: input.fetch, parse: parseRestaurants,
    failure: (message, mayBePaid) => new OrderFailed(message, mayBePaid),
    words: { unavailable: 'Agentic Reservations unavailable', interrupted: 'Search interrupted, 0.01 USDC may have been paid', unreadable: 'Agentic Reservations sent an unreadable answer' } });
  return { restaurants: result, amount, transaction };
}
