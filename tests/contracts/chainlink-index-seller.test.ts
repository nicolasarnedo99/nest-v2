// The Chainlink index seller on a local chain: IndexSeller's orders, signatures and two-argument buy unchanged, but each
// buy is priced by the company's Chainlink feeds as they stand in that block (MockAggregator here), market feed first,
// then the company's 24/7 feed.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAbiItem, getAddress, parseUnits, toFunctionSelector, zeroAddress, type Abi, type AbiFunction, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { orderIdFor, orderNonce, receiveAuthorization, type Order } from '../../server/authorization.js';
import { startChain } from './chain.js';
// @ts-expect-error plain JavaScript module shared with the deploy script
import { artifacts, deployChainlinkIndexSeller, listChainlinkCompanies, mint } from '../../contracts/scripts/deploy-lib.mjs';
import baseListing from '../../contracts/chainlink-companies.json';

const abi = artifacts.chainlinkIndexSeller.abi as Abi;
const MAX_AGE = 3600n; // seconds
const STALE = MAX_AGE + 600n;
const NO_ALL_DAY = 6;
const WIDE = 5; // its feeds answer with 18 decimals instead of Chainlink's usual 8
const COUNT = 9;

let local: Awaited<ReturnType<typeof startChain>>;
let seller: Address;
let feeds: { market: Address; allDay: Address }[] = [];
let companies: { id: number; stockName: string; symbol: string; marketFeed: Address; alwaysOnFeed?: Address }[];
const clients = () => ({ publicClient: local.publicClient, walletClient: local.deployer });
const mined = async (hash: Promise<Hex>) => local.publicClient.waitForTransactionReceipt({ hash: await hash });

async function deployFeed(decimals: number) {
  const hash = local.deployer.deployContract({ abi: artifacts.mockAggregator.abi, bytecode: artifacts.mockAggregator.bytecode, args: [decimals] });
  return getAddress((await mined(hash)).contractAddress!);
}
beforeAll(async () => {
  local = await startChain(8554); // its own port: the other contract test files use 8547-8553 and run in parallel
  for (let id = 0; id < COUNT; id++) {
    const decimals = id === WIDE ? 18 : 8;
    feeds.push({ market: await deployFeed(decimals), allDay: await deployFeed(decimals) });
  }
  companies = feeds.map((f, id) => ({ id, stockName: `Stand-in Company ${id} share (Nest demo)`, symbol: `sC${id}`,
    marketFeed: f.market, alwaysOnFeed: id === NO_ALL_DAY ? undefined : f.allDay }));
  seller = await deployChainlinkIndexSeller(clients(), local.deployment.token, MAX_AGE);
  await listChainlinkCompanies(clients(), seller, companies, 5);
}, 120_000);
afterAll(() => local?.stop());

const now = async () => (await local.publicClient.getBlock()).timestamp;
// What the feed's latestRoundData answers from now on: `answer` / 10^decimals dollars a share, last updated at `updatedAt`.
const set = (feed: Address, answer: bigint, updatedAt: bigint) => mined(local.deployer.writeContract({
  address: feed, abi: artifacts.mockAggregator.abi, functionName: 'set', args: [answer, updatedAt] }));

async function order(company: number, eventId: string, value: bigint): Promise<Order> {
  return { company, orderId: orderIdFor(eventId), buyer: local.buyer, value, validAfter: 0n, validBefore: (await now()) + 600n };
}
// The phone's signing code, unchanged: the seller address is the only thing that differs from IndexSeller.
const typed = (item: Order, to = seller) => receiveAuthorization(
  { name: local.deployment.tokenName, chainId: local.deployment.chainId, token: local.deployment.token }, to, item);
const sign = (item: Order) => local.agent.signTypedData(typed(item)) as Promise<Hex>;
const buy = (item: Order, signature: Hex) => local.relayer.writeContract({ address: seller, abi, functionName: 'buy', args: [item, signature] });
const shares = (owner: Address, company: number) =>
  local.publicClient.readContract({ address: seller, abi, functionName: 'balanceOf', args: [owner, company] }) as Promise<bigint>;
const usdc = (owner: Address) => local.publicClient.readContract({ address: local.deployment.token,
  abi: artifacts.token.abi, functionName: 'balanceOf', args: [owner] }) as Promise<bigint>;
async function event(name: string, blockNumber: bigint) {
  const [found] = await local.publicClient.getContractEvents({ address: seller, abi, eventName: name, fromBlock: blockNumber,
    toBlock: blockNumber }) as unknown as { args: Record<string, unknown> }[];
  return found!.args;
}

describe('the Chainlink index seller', () => {
  it("takes IndexSeller's call: the same buy selector and the same order nonce", async () => {
    const selector = (from: Abi) => toFunctionSelector(getAbiItem({ abi: from, name: 'buy' }) as AbiFunction);
    expect(selector(abi)).toBe(selector(artifacts.indexSeller.abi));
    const orderId = orderIdFor('nonce');
    expect(await local.publicClient.readContract({ address: seller, abi, functionName: 'orderNonce', args: [300, orderId] }))
      .toBe(orderNonce(300, orderId));
  });

  it('prices a buy from whichever fresh feed updated last, so a weekend uses the 24/7 price over Friday\'s close', async () => {
    const t = await now();
    // 250 dollars on the market, 200 on the 24/7 feed: the shares say which one was used.
    await set(feeds[0]!.market, 25_000_000_000n, t);
    await set(feeds[0]!.allDay, 20_000_000_000n, t - 60n);
    const item = await order(0, 'chainlink-market', parseUnits('1', 6));
    const receipt = await mined(buy(item, await sign(item)));
    expect(receipt.status).toBe('success');
    // 1 USDC at 250 dollars a share is 0.004 shares.
    expect(await shares(local.buyer, 0)).toBe(parseUnits('0.004', 18));
    expect(await event('PricedAt', receipt.blockNumber)).toEqual({ orderId: item.orderId, feed: feeds[0]!.market,
      answer: 25_000_000_000n, decimals: 8, updatedAt: t });
    expect(await event('Bought', receipt.blockNumber)).toMatchObject({ buyer: local.buyer, company: 0, orderId: item.orderId,
      paid: parseUnits('1', 6), shares: parseUnits('0.004', 18) });

    // Friday's close is still within maxAge, but the 24/7 feed has moved since: the newer price wins.
    const later = await now();
    await set(feeds[0]!.market, 25_000_000_000n, later - MAX_AGE / 2n);
    await set(feeds[0]!.allDay, 20_000_000_000n, later);
    const weekend = await order(0, 'chainlink-weekend', parseUnits('1', 6));
    expect(await event('PricedAt', (await mined(buy(weekend, await sign(weekend)))).blockNumber)).toMatchObject({ feed: feeds[0]!.allDay });
  });

  it('prices from the 24/7 feed when the market feed is stale or answers no positive price', async () => {
    const t = await now();
    await set(feeds[1]!.market, 25_000_000_000n, t - STALE);
    await set(feeds[1]!.allDay, 20_000_000_000n, t);
    const stale = await order(1, 'chainlink-all-day', parseUnits('1', 6));
    const receipt = await mined(buy(stale, await sign(stale)));
    // 1 USDC at 200 dollars a share is 0.005 shares.
    expect(await shares(local.buyer, 1)).toBe(parseUnits('0.005', 18));
    expect(await event('PricedAt', receipt.blockNumber)).toMatchObject({ feed: feeds[1]!.allDay, answer: 20_000_000_000n });

    await set(feeds[1]!.market, 0n, await now());
    const zero = await order(1, 'chainlink-zero-market', parseUnits('1', 6));
    expect(await event('PricedAt', (await mined(buy(zero, await sign(zero)))).blockNumber)).toMatchObject({ feed: feeds[1]!.allDay });
    expect(await shares(local.buyer, 1)).toBe(parseUnits('0.01', 18));
  });

  it('refuses a buy no fresh price covers, before any USDC moves', async () => {
    const t = await now();
    const before = await usdc(local.buyer);
    await set(feeds[2]!.market, 25_000_000_000n, t - STALE);
    await set(feeds[2]!.allDay, 20_000_000_000n, t - STALE);
    const bothStale = await order(2, 'chainlink-both-stale', parseUnits('1', 6));
    await expect(buy(bothStale, await sign(bothStale))).rejects.toThrow('no fresh price');
    // A fresh 24/7 answer that is not a price is no better.
    await set(feeds[2]!.allDay, -1n, t);
    await expect(buy(bothStale, await sign(bothStale))).rejects.toThrow('no fresh price');
    await set(feeds[NO_ALL_DAY]!.market, 25_000_000_000n, t - STALE);
    const noAllDay = await order(NO_ALL_DAY, 'chainlink-no-all-day', parseUnits('1', 6));
    await expect(buy(noAllDay, await sign(noAllDay))).rejects.toThrow('no fresh price');
    // A feed that never answered (updatedAt 0) is no fresher.
    const never = await order(3, 'chainlink-never-set', parseUnits('1', 6));
    await expect(buy(never, await sign(never))).rejects.toThrow('no fresh price');
    expect(await usdc(local.buyer)).toBe(before);
    expect([await shares(local.buyer, 2), await shares(local.buyer, NO_ALL_DAY), await shares(local.buyer, 3)]).toEqual([0n, 0n, 0n]);
  }, 30_000); // each refused call takes about a second on the local node

  it('takes a price exactly maxAge old and refuses one a second older', async () => {
    const request = local.publicClient.request as (args: { method: string; params: unknown[] }) => Promise<unknown>;
    const at = async (timestamp: bigint) => request({ method: 'evm_setNextBlockTimestamp', params: [Number(timestamp)] });
    const t = (await now()) + 100n;
    await set(feeds[NO_ALL_DAY]!.market, 25_000_000_000n, t - MAX_AGE);
    const edge = await order(NO_ALL_DAY, 'chainlink-edge', parseUnits('1', 6));
    const signature = await sign(edge);
    await at(t);
    const receipt = await mined(buy(edge, signature));
    expect((await local.publicClient.getBlock({ blockNumber: receipt.blockNumber })).timestamp).toBe(t);
    expect(await shares(local.buyer, NO_ALL_DAY)).toBe(parseUnits('0.004', 18));

    await set(feeds[NO_ALL_DAY]!.market, 25_000_000_000n, t + 100n - MAX_AGE - 1n);
    const late = await order(NO_ALL_DAY, 'chainlink-a-second-late', parseUnits('1', 6));
    const lateSignature = await sign(late);
    await at(t + 100n);
    await expect(buy(late, lateSignature)).rejects.toThrow('no fresh price');
  }, 30_000);

  it('mints an exact non-zero amount for a 0.01 USDC buy of a 230 dollar stock', async () => {
    // Chainlink's equity feeds answer with 8 decimals: 23_012_345_678 is 230.12345678 dollars.
    await set(feeds[4]!.market, 23_012_345_678n, await now());
    const item = await order(4, 'chainlink-cent', 10_000n);
    await mined(buy(item, await sign(item)));
    // 0.01 / 230.12345678 = 0.0000434549356242293... shares, cut at 18 decimals.
    expect(await shares(local.buyer, 4)).toBe(43_454_935_624_229n);
  });

  it("reads each feed's own decimals, and refuses a buy worth no share unit", async () => {
    // 250 * 10^18 is 250 dollars on an 18-decimal feed, as 25_000_000_000 is on an 8-decimal one.
    await set(feeds[WIDE]!.market, parseUnits('250', 18), await now());
    const item = await order(WIDE, 'chainlink-wide', parseUnits('1', 6));
    const receipt = await mined(buy(item, await sign(item)));
    expect(await shares(local.buyer, WIDE)).toBe(parseUnits('0.004', 18));
    expect(await event('PricedAt', receipt.blockNumber)).toMatchObject({ decimals: 18 });

    // 0.000001 USDC at 10^13 dollars a share is below 10^-18 shares.
    await set(feeds[4]!.market, 10n ** 21n, await now());
    const dust = await order(4, 'chainlink-dust', 1n);
    await expect(buy(dust, await sign(dust))).rejects.toThrow('zero shares');
  }, 30_000);

  it('refuses the same order twice, and a signature from anyone but the buyer', async () => {
    await set(feeds[7]!.market, 25_000_000_000n, await now());
    const item = await order(7, 'chainlink-replay', parseUnits('0.5', 6));
    const signature = await sign(item);
    await mined(buy(item, signature));
    await expect(buy(item, signature)).rejects.toThrow('auth invalid');
    const other = await order(7, 'chainlink-wrong-signer', parseUnits('0.5', 6));
    const forged = await privateKeyToAccount(generatePrivateKey()).signTypedData(typed(other));
    await expect(buy(other, forged)).rejects.toThrow('invalid signature');
  }, 30_000);

  it("only lets the owner list, with IndexSeller's checks", async () => {
    expect(await local.publicClient.readContract({ address: seller, abi, functionName: 'listings', args: [NO_ALL_DAY] }))
      .toEqual([feeds[NO_ALL_DAY]!.market, zeroAddress, companies[NO_ALL_DAY]!.stockName, 'sC6']);
    expect(await local.publicClient.readContract({ address: seller, abi, functionName: 'listings', args: [0] }))
      .toEqual([feeds[0]!.market, feeds[0]!.allDay, companies[0]!.stockName, 'sC0']);
    // A repeated run sends nothing for ids already listed.
    expect(await listChainlinkCompanies(clients(), seller, companies, 5)).toEqual([]);

    const feed = feeds[8]!.market;
    const list = (wallet: typeof local.deployer, ids: number[], marketFeeds: Address[] = ids.map(() => feed)) => wallet.writeContract({
      address: seller, abi, functionName: 'list', args: [ids, ids.map(() => 'n'), ids.map(() => 's'), marketFeeds, ids.map(() => zeroAddress)] });
    await expect(list(local.relayer, [600])).rejects.toThrow('caller is not the owner');
    await expect(list(local.deployer, [0])).rejects.toThrow('already listed');
    await expect(list(local.deployer, [600, 600])).rejects.toThrow('already listed');
    await expect(list(local.deployer, [600], [zeroAddress])).rejects.toThrow('zero feed');
    await expect(local.deployer.writeContract({ address: seller, abi, functionName: 'list', args: [[600], ['n'], ['s'], [feed], []] }))
      .rejects.toThrow('length mismatch');
    // Priced before the payment: an unlisted id is refused even with a signature the token would refuse too.
    const unlisted = await order(600, 'chainlink-unlisted', parseUnits('1', 6));
    await expect(buy(unlisted, '0x')).rejects.toThrow('unknown company');
  }, 30_000);

  it("lets only the owner withdraw, and sends the seller's whole USDC balance", async () => {
    await mint(clients(), local.deployment.token, seller, parseUnits('3', 6));
    const held = await usdc(seller);
    expect(held).toBeGreaterThanOrEqual(parseUnits('3', 6));
    const to = privateKeyToAccount(generatePrivateKey()).address;
    const withdraw = (wallet: typeof local.deployer) => wallet.writeContract({ address: seller, abi, functionName: 'withdraw', args: [to] });
    await expect(withdraw(local.relayer)).rejects.toThrow('caller is not the owner');
    const receipt = await mined(withdraw(local.deployer));
    expect([await usdc(seller), await usdc(to)]).toEqual([0n, held]);
    expect(await event('Withdrawn', receipt.blockNumber)).toEqual({ to, amount: held });
  }, 30_000);

  it("lists contracts/chainlink-companies.json under the app's ids, skipping ids already listed", async () => {
    const fresh = await deployChainlinkIndexSeller(clients(), local.deployment.token, MAX_AGE);
    const [first, ...rest] = baseListing;
    expect(await listChainlinkCompanies(clients(), fresh, [first], 4)).toHaveLength(1);
    const batches = await listChainlinkCompanies(clients(), fresh, baseListing, 4) as { ids: number[] }[];
    expect(batches.map(b => b.ids)).toEqual(Array.from({ length: Math.ceil(rest.length / 4) },
      (_, i) => [rest[i * 4]!.id, rest[Math.min(i * 4 + 3, rest.length - 1)]!.id]));
    for (const c of baseListing) {
      expect(await local.publicClient.readContract({ address: fresh, abi, functionName: 'listings', args: [c.id] }))
        .toEqual([c.marketFeed, c.alwaysOnFeed, c.stockName, c.symbol]);
    }
  }, 30_000);
});
