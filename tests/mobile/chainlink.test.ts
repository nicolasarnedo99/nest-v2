import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, encodeEventTopics, getAddress, parseAbi, zeroAddress, type Address, type Hex, type Log } from 'viem';
import { baseListing, chainlinkPrice } from '../../mobile/lib/chainlink.js';

// Checksummed, as viem decodes an address from a log.
const MARKET = getAddress('0x00000000000000000000000000000000000000aa'), ALL_DAY = getAddress('0x00000000000000000000000000000000000000cc');
const SELLER = '0x00000000000000000000000000000000000b45e5';
const ORDER: Hex = `0x${'0f'.repeat(32)}`;
const LISTING = { marketFeed: MARKET, alwaysOnFeed: ALL_DAY, symbol: 'sAAPL' };

describe("baseListing: a company's Chainlink feeds, read from the Base seller", () => {
  const client = (listing: readonly [Address, Address, string, string]) => {
    const asked: unknown[] = [];
    return { asked, readContract: (async (read: { functionName: string; args: unknown[] }) => { asked.push([read.functionName, read.args]); return listing; }) as never };
  };
  it('asks listings(company) and gives its market and 24/7 feeds', async () => {
    const c = client([MARKET, ALL_DAY, 'Apple', 'sAAPL']);
    expect(await baseListing(c, SELLER, 300, 'Apple')).toEqual(LISTING);
    expect(c.asked).toEqual([['listings', [300]]]);
  });
  it('lists a company with no 24/7 feed', async () => {
    expect(await baseListing(client([MARKET, zeroAddress, 'n', 'sAAPL']), SELLER, 1, 'Apple')).toEqual({ marketFeed: MARKET, alwaysOnFeed: zeroAddress, symbol: 'sAAPL' });
  });
  it("says a company the seller does not list (zero market feed) isn't buyable on Base", async () => {
    expect(await baseListing(client([zeroAddress, zeroAddress, '', '']), SELLER, 7, 'CRH plc')).toEqual({ error: "Nothing bought: CRH plc isn't buyable on Base" });
  });
});

describe('chainlinkPrice: which price and feed a confirmed buy used, from its PricedAt log', () => {
  const event = parseAbi(['event PricedAt(bytes32 indexed orderId, address feed, int256 answer, uint8 decimals, uint256 updatedAt)']);
  const log = (fields: { address?: string; orderId?: Hex; feed?: Address; answer?: bigint; decimals?: number; updatedAt?: bigint }) => ({
    address: fields.address ?? SELLER,
    topics: encodeEventTopics({ abi: event, eventName: 'PricedAt', args: { orderId: fields.orderId ?? ORDER } }),
    data: encodeAbiParameters([{ type: 'address' }, { type: 'int256' }, { type: 'uint8' }, { type: 'uint256' }],
      [fields.feed ?? MARKET, fields.answer ?? 23_012_345_000n, fields.decimals ?? 8, fields.updatedAt ?? 1_795_530_600n]),
  }) as unknown as Log;
  // An unrelated log in the same receipt, as the USDC transfer is.
  const transfer = { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', topics: [`0x${'dd'.repeat(32)}`], data: '0x' } as unknown as Log;

  it('reads the price as answer / 10^decimals, when it was updated, and that the market feed priced it', () => {
    expect(chainlinkPrice([transfer, log({})], SELLER, ORDER, LISTING)).toEqual({ feed: MARKET, session: 'market', price: '230.12345', updatedAt: 1_795_530_600, ticker: 'AAPL' });
    expect(chainlinkPrice([log({ answer: 250n * 10n ** 18n, decimals: 18 })], SELLER, ORDER, LISTING)!.price).toBe('250');
  });
  it('tells the 24/7 feed from the market feed by the listing, in any letter case', () => {
    expect(chainlinkPrice([log({ feed: ALL_DAY })], SELLER, ORDER, LISTING)!.session).toBe('24/7');
    expect(chainlinkPrice([log({})], SELLER, ORDER, { ...LISTING, marketFeed: MARKET.toLowerCase() as Address })!.session).toBe('market');
  });
  it('says so when the feed is neither of the listing it read before the buy', () => {
    expect(chainlinkPrice([log({ feed: '0x00000000000000000000000000000000000000ee' })], SELLER, ORDER, LISTING)!.session).toBe('other');
  });
  it("ignores another seller's or another order's log, and is null when there is none", () => {
    expect(chainlinkPrice([log({ address: MARKET }), log({ orderId: `0x${'11'.repeat(32)}` })], SELLER, ORDER, LISTING)).toBeNull();
    expect(chainlinkPrice([transfer], SELLER, ORDER, LISTING)).toBeNull();
  });
  it("reads how many shares the buy minted from the seller's Bought log for this order, so the screen can say what was bought", () => {
    const boughtAbi = parseAbi(['event Bought(address indexed buyer, uint16 indexed company, bytes32 indexed orderId, uint256 paid, uint256 shares)']);
    const bought = (orderId: Hex, shares: bigint, address = SELLER) => ({ address,
      topics: encodeEventTopics({ abi: boughtAbi, eventName: 'Bought', args: { buyer: MARKET, company: 1, orderId } }),
      data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [50_000n, shares]) }) as unknown as Log;
    // 0.05 USDC at 350.49 dollars: what ChainlinkIndexSeller mints, 18 decimals.
    expect(chainlinkPrice([bought(ORDER, 142_657_423_892_265n), log({})], SELLER, ORDER, LISTING)).toMatchObject({ shares: '0.000142657423892265', ticker: 'AAPL' });
    // Another order's or another contract's Bought is not this buy's.
    expect(chainlinkPrice([bought(`0x${'11'.repeat(32)}`, 1n), bought(ORDER, 1n, MARKET), log({})], SELLER, ORDER, LISTING)).not.toHaveProperty('shares');
  });
  it("ignores the Pyth seller's PricedAt, an event of the same name with other fields", () => {
    const pyth = parseAbi(['event PricedAt(bytes32 indexed orderId, bytes32 feed, int64 price, int32 expo, uint256 publishTime)']);
    const pythLog = { address: SELLER, topics: encodeEventTopics({ abi: pyth, eventName: 'PricedAt', args: { orderId: ORDER } }),
      data: encodeAbiParameters([{ type: 'bytes32' }, { type: 'int64' }, { type: 'int32' }, { type: 'uint256' }], [`0x${'ab'.repeat(32)}`, 1n, -5, 1n]) } as unknown as Log;
    expect(chainlinkPrice([pythLog], SELLER, ORDER, LISTING)).toBeNull();
  });
});
