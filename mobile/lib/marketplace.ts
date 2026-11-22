// Circle's Agent Marketplace, read through its keyless Discovery API: show-only. Nest lists these x402 sellers and never pays them.
// The API's own matching is fuzzy ("airpods" finds airport APIs), so code keeps only listings that name a query word.
export type Provider = { name: string; line: string; website: string | null; price: string | null; networks: string[] }; // price: lowest USDC, base units

const URL_BASE = 'https://api.circle.com/v2/x402/discovery/resources';
const SHOWN = 10; // the chat shows 3 and folds the rest (fold.ts)
const LINE = 80;
// USDC per network, so a price is shown only for a token Nest knows is USDC (6 decimals). EVM addresses compare case-insensitively.
const USDC: Record<string, string> = {
  'eip155:8453': '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', 'eip155:5042002': '0x3600000000000000000000000000000000000000',
  'eip155:5042': '0x3600000000000000000000000000000000000000', 'eip155:1': '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 'eip155:137': '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359',
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
};
const LABEL: Record<string, string> = { 'eip155:8453': 'Base', 'eip155:5042': 'Arc', 'eip155:5042002': 'Arc testnet', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': 'Solana', 'eip155:137': 'Polygon', 'eip155:1': 'Ethereum' };
const FILLER = new Set(['the', 'and', 'for', 'with', 'under', 'cheap', 'best', 'buy', 'find', 'need', 'want', 'new']);
const HTTP = /^https?:\/\/[^\s/?#]+[^\s]*$/i; // regex, not URL: React Native's URL lacks `protocol`

type Accept = { network: string; asset: string; amount: string };
type Item = { name: string; providerLine?: string; website?: string; tags: string[]; description?: string; accepts: Accept[] };

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const obj = (v: unknown): Record<string, unknown> | null => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
const optString = (v: unknown) => v === undefined || typeof v === 'string';
const trim = (text: string) => { const t = text.replace(/\s+/g, ' ').trim(); return t.length > LINE ? `${t.slice(0, LINE - 1).trimEnd()}…` : t; };

// One listing, or null when any field Nest reads has the wrong type.
function parseItem(raw: unknown): Item | null {
  const i = obj(raw), meta = obj(i?.metadata), p = obj(meta?.provider);
  if (!i || !meta || !p || typeof i.resource !== 'string' || i.type !== 'http' || typeof p.name !== 'string' || !p.name.trim() || !Array.isArray(i.accepts)) return null;
  if (!optString(p.description) || !optString(p.website) || !optString(meta.description)) return null;
  if (p.tags !== undefined && !(Array.isArray(p.tags) && p.tags.every(t => typeof t === 'string'))) return null;
  const accepts = i.accepts.map(obj);
  if (accepts.some(a => !a || typeof a.network !== 'string' || typeof a.asset !== 'string' || typeof a.amount !== 'string' || !/^\d{1,30}$/.test(a.amount))) return null;
  return { name: trim(p.name), providerLine: p.description as string | undefined, website: p.website as string | undefined, tags: (p.tags as string[] | undefined) ?? [],
    description: meta.description as string | undefined, accepts: accepts as Accept[] };
}

const isUsdc = ({ network, asset }: Accept) => USDC[network] !== undefined && (network.startsWith('eip155:') ? asset.toLowerCase() : asset) === USDC[network];

// The providers whose name, one-line description or tags name a query word (a whole word or the start of one), first found first, at most 10.
export function marketplaceProviders(body: unknown, query: string): Provider[] {
  const b = obj(body);
  if (!b || b.x402Version !== 2 || !Array.isArray(b.items)) throw new Error("Circle's Discovery API returned an unreadable answer");
  const asked = words(query).filter(w => w.length >= 3 && !FILLER.has(w));
  if (!asked.length) return [];
  const found = new Map<string, Provider>();
  for (const item of b.items.map(parseItem)) {
    if (!item) continue;
    // what the provider says about itself, not one endpoint's description: those matched a word in passing ("gift card" → a forensics API)
    const said = words([item.name, item.providerLine ?? '', ...item.tags].join(' '));
    if (!asked.some(q => said.some(w => w.startsWith(q)))) continue;
    const p = found.get(item.name) ?? { name: item.name, line: trim(item.providerLine || item.description || ''),
      website: item.website && HTTP.test(item.website) ? item.website : null, price: null, networks: [] };
    for (const a of item.accepts) {
      const network = LABEL[a.network] ?? a.network;
      if (!p.networks.includes(network)) p.networks.push(network);
      if (isUsdc(a) && (p.price === null || BigInt(a.amount) < BigInt(p.price))) p.price = a.amount;
    }
    found.set(item.name, p);
  }
  return [...found.values()].slice(0, SHOWN);
}

export async function searchMarketplace(query: string, doFetch: typeof fetch = fetch): Promise<Provider[]> {
  const response = await doFetch(`${URL_BASE}?${new URLSearchParams({ query, limit: '50' })}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`Circle's Discovery API answered ${response.status}`);
  return marketplaceProviders(await response.json(), query);
}

// A provider card read back from the chat history: known fields only, and a website that opens only if it is http(s).
export function parseProvider(raw: unknown): Provider | null {
  const p = obj(raw);
  if (!p || typeof p.name !== 'string' || typeof p.line !== 'string' || !(p.website === null || (typeof p.website === 'string' && HTTP.test(p.website))) ||
    !(p.price === null || (typeof p.price === 'string' && /^\d{1,30}$/.test(p.price))) || !Array.isArray(p.networks) || !p.networks.every(n => typeof n === 'string')) return null;
  return { name: p.name, line: p.line, website: p.website as string | null, price: p.price as string | null, networks: [...p.networks] as string[] };
}
