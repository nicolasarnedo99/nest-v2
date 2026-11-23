import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, encodeEventTopics, parseAbi, zeroHash, type Hex, type Log } from 'viem';
import { baseChainOf, listingFeeds, priceUpdate, pricedAt } from '../../mobile/lib/pyth.js';

const MARKET: Hex = `0x${'ab'.repeat(32)}`, ALL_DAY: Hex = `0x${'cd'.repeat(32)}`;
const SELLER = '0x00000000000000000000000000000000000b45e5';
const ORDER: Hex = `0x${'0f'.repeat(32)}`;
const BASE = { chainId: 8453, token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', tokenName: 'USD Coin', tokenVersion: '2', seller: SELLER,
  sellerKind: 'pyth', prices: 'https://lookup.example/arc/pyth/latest' };

describe('baseChainOf: the optional Base block in turtle.config.json', () => {
  it('is absent until the Base seller is deployed, and the block itself once it is', () => {
    expect(baseChainOf(undefined)).toBeUndefined();
    expect(baseChainOf(BASE)).toEqual(BASE);
  });
  it('refuses a block that would sign for one chain or seller and read another', () => {
    expect(() => baseChainOf({ ...BASE, chainId: 84532 })).toThrow('baseChain');
    expect(() => baseChainOf({ ...BASE, sellerKind: 'index' })).toThrow('baseChain');
    expect(() => baseChainOf({ ...BASE, prices: 'http://lookup.example/pyth/latest' })).toThrow('baseChain');
    expect(() => baseChainOf({ ...BASE, seller: 'not an address' })).toThrow('baseChain');
    expect(() => baseChainOf({ ...BASE, tokenVersion: undefined })).toThrow('baseChain'); // Base USDC refuses a version "1" signature
  });
});

describe("listingFeeds: a company's Pyth feeds, read from the seller", () => {
  const client = (listing: readonly [Hex, Hex, string, string]) => {
    const asked: unknown[] = [];
    return { asked, readContract: (async (read: { functionName: string; args: unknown[] }) => { asked.push([read.functionName, read.args]); return listing; }) as never };
  };
  it('asks listings(company) and gives the market feed first, then the 24/7 feed', async () => {
    const c = client([MARKET, ALL_DAY, 'n', 's']);
    expect(await listingFeeds(c, SELLER, 300, 'Apple')).toEqual([MARKET, ALL_DAY]);
    expect(c.asked).toEqual([['listings', [300]]]);
  });
  it('skips a zero 24/7 feed', async () => {
    expect(await listingFeeds(client([MARKET, zeroHash, 'n', 's']), SELLER, 1, 'Apple')).toEqual([MARKET]);
  });
  it('buys nothing, and says so, for a company the seller does not list', async () => {
    await expect(listingFeeds(client([zeroHash, zeroHash, '', '']), SELLER, 7, 'CRH plc')).rejects.toThrow('Nothing bought: CRH plc is not listed on the Base seller');
  });
});

describe("priceUpdate: the Pyth update a buy carries, from Nest's server", () => {
  const fake = (status: number, body: unknown) => {
    const urls: string[] = [];
    const doFetch = (async (url: string | URL) => { urls.push(String(url)); return Response.json(body, { status }); }) as typeof fetch;
    return { urls, doFetch };
  };
  it('asks the proxy for the feeds and returns its updates', async () => {
    const f = fake(200, { updates: ['0x504e4155aa01'], prices: [] });
    expect(await priceUpdate(BASE.prices, [MARKET, ALL_DAY], f.doFetch)).toEqual(['0x504e4155aa01']);
    const url = new URL(f.urls[0]!);
    expect(`${url.origin}${url.pathname}`).toBe(BASE.prices);
    expect(url.searchParams.get('ids')).toBe(`${MARKET},${ALL_DAY}`);
  });
  it("fails with the server's reason, or its status, so nothing is bought at an unknown price", async () => {
    await expect(priceUpdate(BASE.prices, [MARKET], fake(503, { error: 'Pyth prices are not configured on this server' }).doFetch))
      .rejects.toThrow('No Pyth price: Pyth prices are not configured on this server');
    await expect(priceUpdate(BASE.prices, [MARKET], fake(500, 'oops').doFetch)).rejects.toThrow('No Pyth price (500)');
  });
  it('refuses an answer with no update or one that is not hex', async () => {
    for (const body of [{ updates: [] }, { updates: ['504e'] }, { updates: [7] }, {}, null])
      await expect(priceUpdate(BASE.prices, [MARKET], fake(200, body).doFetch)).rejects.toThrow('unreadable');
  });
});

describe('pricedAt: which price a confirmed buy used, from its PricedAt log', () => {
  const event = parseAbi(['event PricedAt(bytes32 indexed orderId, bytes32 feed, int64 price, int32 expo, uint256 publishTime)']);
  const log = (fields: { address?: string; orderId?: Hex; feed?: Hex; price?: bigint; expo?: number; publishTime?: bigint }) => ({
    address: fields.address ?? SELLER,
    topics: encodeEventTopics({ abi: event, eventName: 'PricedAt', args: { orderId: fields.orderId ?? ORDER } }),
    data: encodeAbiParameters([{ type: 'bytes32' }, { type: 'int64' }, { type: 'int32' }, { type: 'uint256' }],
      [fields.feed ?? MARKET, fields.price ?? 23_012_345n, fields.expo ?? -5, fields.publishTime ?? 1_795_530_600n]),
  }) as unknown as Log;
  // An unrelated log in the same receipt, as the USDC transfer is.
  const transfer = { address: BASE.token, topics: [`0x${'dd'.repeat(32)}`], data: '0x' } as unknown as Log;

  it('reads the feed, the price as a decimal and the publish time', () => {
    expect(pricedAt([transfer, log({})], SELLER, ORDER)).toEqual({ feed: MARKET, price: '230.12345', publishTime: 1_795_530_600 });
    expect(pricedAt([log({ feed: ALL_DAY, price: 25_000_000_000n, expo: -8 })], SELLER, ORDER)).toEqual({ feed: ALL_DAY, price: '250', publishTime: 1_795_530_600 });
    expect(pricedAt([log({ price: 25n, expo: 1 })], SELLER, ORDER)!.price).toBe('250');
  });
  it("ignores another seller's or another order's log, and is null when there is none", () => {
    expect(pricedAt([log({ address: BASE.token }), log({ orderId: `0x${'11'.repeat(32)}` })], SELLER, ORDER)).toBeNull();
    expect(pricedAt([transfer], SELLER, ORDER)).toBeNull();
  });
});
