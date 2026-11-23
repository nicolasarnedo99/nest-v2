// Buying on Base from the Pyth seller (contracts/src/PythIndexSeller.sol): the same signed order as on Arc, plus a Pyth price update
// the buy carries, which the seller prices the shares from. The update comes from Nest's own server (GET /pyth/latest), which holds
// the Hermes API key; the company's feeds come from the seller itself, so they are never copied into the app.
import { formatUnits, parseAbi, parseEventLogs, zeroHash, type Address, type Hex, type Log, type PublicClient } from 'viem';
import type { Chain } from './pay';

// turtle.config.json's optional `baseChain`: Base mainnet USDC ("USD Coin", version "2"), the Pyth seller, and `prices`, the full URL
// of the lookup host's /pyth/latest (or /arc/pyth/latest). Absent until the seller is deployed on Base.
export type BaseChain = Chain & { sellerKind: 'pyth'; prices: string };
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

// The block as the config holds it, or undefined. A block for another chain or seller kind would sign for one and read another, so it throws.
export function baseChainOf(raw: unknown): BaseChain | undefined {
  if (raw === undefined) return undefined;
  const b = raw as Partial<BaseChain> | null;
  if (b?.chainId !== 8453 || b.sellerKind !== 'pyth' || typeof b.prices !== 'string' || !b.prices.startsWith('https://')
    || typeof b.token !== 'string' || !ADDRESS.test(b.token) || typeof b.seller !== 'string' || !ADDRESS.test(b.seller) || typeof b.tokenName !== 'string'
    || typeof b.tokenVersion !== 'string')
    throw new Error("turtle.config.json's baseChain must be Base mainnet (8453), sellerKind 'pyth', token and seller addresses, the token's name and version, and an https prices URL");
  return b as BaseChain;
}

const abi = parseAbi(['function listings(uint16 company) view returns (bytes32 marketFeed, bytes32 alwaysOnFeed, string name, string symbol)',
  'event PricedAt(bytes32 indexed orderId, bytes32 feed, int64 price, int32 expo, uint256 publishTime)']);

// The company's market feed, then its 24/7 feed when it has one. A company the seller does not list buys nothing.
export async function listingFeeds(client: { readContract: PublicClient['readContract'] }, seller: string, company: number, name: string): Promise<Hex[]> {
  const [marketFeed, alwaysOnFeed] = await client.readContract({ address: seller as Address, abi, functionName: 'listings', args: [company] });
  if (marketFeed === zeroHash) throw new Error(`Nothing bought: ${name} is not listed on the Base seller`);
  return alwaysOnFeed === zeroHash ? [marketFeed] : [marketFeed, alwaysOnFeed];
}

// The latest update for those feeds. One request, no retries: a buy without a price is a failed buy, never a guessed price.
export async function priceUpdate(url: string, feeds: Hex[], doFetch: typeof fetch = fetch): Promise<Hex[]> {
  const ask = new URL(url);
  ask.searchParams.set('ids', feeds.join(','));
  const response = await doFetch(ask.toString(), { signal: AbortSignal.timeout(15_000) });
  const body = await response.json().catch(() => null) as { updates?: unknown; error?: unknown } | null;
  if (response.status !== 200) throw new Error(typeof body?.error === 'string' ? `No Pyth price: ${body.error}` : `No Pyth price (${response.status})`);
  const updates = body?.updates;
  if (!Array.isArray(updates) || updates.length === 0 || !updates.every(u => typeof u === 'string' && /^0x([0-9a-fA-F]{2})+$/.test(u)))
    throw new Error('The Pyth price came back unreadable');
  return updates as Hex[];
}

// The price a confirmed buy used: its feed, dollars per share as a decimal, and when Pyth published it (Unix seconds).
export type PricedAt = { feed: string; price: string; publishTime: number };

// From the buy's receipt, the seller's PricedAt for this order; null when there is none.
export function pricedAt(logs: Log[], seller: string, orderId: Hex): PricedAt | null {
  const found = parseEventLogs({ abi, logs, eventName: 'PricedAt', strict: true })
    .find(e => e.address.toLowerCase() === seller.toLowerCase() && e.args.orderId === orderId);
  if (!found) return null;
  const { feed, price, expo, publishTime } = found.args;
  return { feed, price: expo < 0 ? formatUnits(price, -expo) : (price * 10n ** BigInt(expo)).toString(), publishTime: Number(publishTime) };
}
