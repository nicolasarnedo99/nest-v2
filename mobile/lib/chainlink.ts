// Buying on Base from the Chainlink seller (contracts/src/ChainlinkIndexSeller.sol): IndexSeller's order and buy, which the seller prices
// from the company's Chainlink feed when it lands, its market feed or its 24/7 one. The feeds come from the seller itself, never the app.
import { formatUnits, parseAbi, parseEventLogs, zeroAddress, type Address, type Hex, type Log, type PublicClient } from 'viem';

const abi = parseAbi(['function listings(uint16 company) view returns (address marketFeed, address alwaysOnFeed, string name, string symbol)',
  'event PricedAt(bytes32 indexed orderId, address feed, int256 answer, uint8 decimals, uint256 updatedAt)',
  'event Bought(address indexed buyer, uint16 indexed company, bytes32 indexed orderId, uint256 paid, uint256 shares)']);

// `symbol` is the seller's ("sAAPL"): the ticker with an s for stand-in.
export type Listing = { marketFeed: Address; alwaysOnFeed: Address; symbol: string };

// The company's feeds on the Base seller. One it does not list (a zero market feed) is not buyable there, and says so.
export async function baseListing(client: { readContract: PublicClient['readContract'] }, seller: string, company: number, name: string): Promise<Listing | { error: string }> {
  const [marketFeed, alwaysOnFeed, , symbol] = await client.readContract({ address: seller as Address, abi, functionName: 'listings', args: [company] });
  return marketFeed === zeroAddress ? { error: `Nothing bought: ${name} isn't buyable on Base` } : { marketFeed, alwaysOnFeed, symbol };
}

// The price a confirmed buy used: its feed, which of the listing's feeds that was ('other': the listing changed between the read and the buy),
// dollars per share as a decimal, and when Chainlink last updated it (Unix seconds).
// `shares` is what the buy minted (the seller's Bought log, 18 decimals) and `ticker` the stock's; both absent on older records.
export type ChainlinkPrice = { feed: string; session: 'market' | '24/7' | 'other'; price: string; updatedAt: number; shares?: string; ticker?: string };

// From the buy's receipt, the seller's PricedAt for this order; null when there is none.
export function chainlinkPrice(logs: Log[], seller: string, orderId: Hex, listing: Listing): ChainlinkPrice | null {
  const found = parseEventLogs({ abi, logs, eventName: 'PricedAt', strict: true })
    .find(e => e.address.toLowerCase() === seller.toLowerCase() && e.args.orderId === orderId);
  if (!found) return null;
  const { feed, answer, decimals, updatedAt } = found.args;
  const is = (other: string) => other.toLowerCase() === feed.toLowerCase();
  const minted = parseEventLogs({ abi, logs, eventName: 'Bought', strict: true })
    .find(e => e.address.toLowerCase() === seller.toLowerCase() && e.args.orderId === orderId);
  return { feed, session: is(listing.marketFeed) ? 'market' : is(listing.alwaysOnFeed) ? '24/7' : 'other', price: formatUnits(answer, decimals), updatedAt: Number(updatedAt),
    ...(minted ? { shares: formatUnits(minted.args.shares, 18) } : {}), ...(listing.symbol ? { ticker: listing.symbol.replace(/^s/, '') } : {}) };
}
