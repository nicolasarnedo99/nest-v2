// The Pyth index seller on a local chain: IndexSeller's orders and signatures unchanged, but each buy is priced
// from a Pyth update passed with it (MockPyth here), market feed first, then the company's 24/7 feed.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keccak256, parseUnits, stringToHex, zeroHash, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { orderIdFor, receiveAuthorization, type Order } from '../../server/authorization.js';
import { startChain } from './chain.js';
// @ts-expect-error plain JavaScript module shared with the deploy script
import { artifacts, deployPythIndexSeller, listPythCompanies } from '../../contracts/scripts/deploy-lib.mjs';
import { buildOrder, buyCall } from '../../mobile/lib/order.js';
import { listingFeeds, pricedAt as readPrice } from '../../mobile/lib/pyth.js';

const abi = artifacts.pythIndexSeller.abi;
const MAX_AGE = 60n; // seconds
const FEE = 1000n; // wei per price update, which the seller pays

// Each test buys its own company, so a price one test stores in MockPyth never decides another test's buy.
const market = (id: number) => keccak256(stringToHex(`Equity.US.C${id}/USD`));
const allDay = (id: number) => keccak256(stringToHex(`Crypto.C${id}ON/USD`));
const NO_ALL_DAY = 10;
const PHONE = 11; // bought with the phone's own code
const companies = Array.from({ length: 12 }, (_, id) => ({ stockName: `Stand-in Company ${id} share (Nest demo)`,
  symbol: `sC${id}`, marketFeed: market(id), alwaysOnFeed: id === NO_ALL_DAY ? undefined : allDay(id) }));

let local: Awaited<ReturnType<typeof startChain>>;
let pyth: Address;
let seller: Address;
beforeAll(async () => {
  local = await startChain(8553); // its own port: the other contract test files use 8547-8552 and run in parallel
  const { publicClient, deployer } = local;
  const hash = await deployer.deployContract({ abi: artifacts.mockPyth.abi, bytecode: artifacts.mockPyth.bytecode, args: [MAX_AGE, FEE] });
  pyth = (await publicClient.waitForTransactionReceipt({ hash })).contractAddress!;
  seller = await deployPythIndexSeller({ publicClient, walletClient: deployer }, local.deployment.token, pyth, MAX_AGE);
  await listPythCompanies({ publicClient, walletClient: deployer }, seller, companies, 5);
  // Enough native token for every buy's update fee.
  await publicClient.waitForTransactionReceipt({ hash: await deployer.sendTransaction({ to: seller, value: 100n * FEE }) });
}, 120_000);
afterAll(() => local?.stop());

const now = async () => (await local.publicClient.getBlock()).timestamp;
const STALE = MAX_AGE + 3600n;
// A price update as MockPyth takes it: `price` * 10^`expo` dollars per share, published at `publishTime`.
const update = (feed: Hex, price: bigint, expo: number, publishTime: bigint) => local.publicClient.readContract({
  address: pyth, abi: artifacts.mockPyth.abi, functionName: 'createPriceFeedUpdateData',
  args: [feed, price, 0n, expo, price, 0n, publishTime, 0n] }) as Promise<Hex>;

async function order(company: number, eventId: string, value: bigint): Promise<Order> {
  return { company, orderId: orderIdFor(eventId), buyer: local.buyer, value, validAfter: 0n, validBefore: (await now()) + 600n };
}
// The phone's own signing code, unchanged: the seller address is the only thing that differs from IndexSeller.
const typed = (item: Order, to = seller) => receiveAuthorization(
  { name: local.deployment.tokenName, chainId: local.deployment.chainId, token: local.deployment.token }, to, item);
const sign = (item: Order, to = seller) => local.agent.signTypedData(typed(item, to)) as Promise<Hex>;
const buy = (item: Order, signature: Hex, updates: Hex[], to = seller) =>
  local.relayer.writeContract({ address: to, abi, functionName: 'buy', args: [item, signature, updates] });
const shares = (owner: Address, company: number) =>
  local.publicClient.readContract({ address: seller, abi, functionName: 'balanceOf', args: [owner, company] }) as Promise<bigint>;
const usdc = (owner: Address) => local.publicClient.readContract({ address: local.deployment.token,
  abi: artifacts.token.abi, functionName: 'balanceOf', args: [owner] }) as Promise<bigint>;

type PricedAt = { orderId: Hex; feed: Hex; price: bigint; expo: number; publishTime: bigint };
async function pricedAt(blockNumber: bigint) {
  const [event] = await local.publicClient.getContractEvents({ address: seller, abi, eventName: 'PricedAt',
    fromBlock: blockNumber, toBlock: blockNumber }) as unknown as { args: PricedAt }[];
  return event!.args;
}

describe('the Pyth index seller', () => {
  it('prices a buy from the market feed while it is fresh, even with a fresh 24/7 feed', async () => {
    const t = await now();
    // 250 dollars on the market, 200 on the 24/7 feed: the shares say which one was used.
    const updates = [await update(market(0), 25_000_000_000n, -8, t), await update(allDay(0), 20_000_000_000n, -8, t)];
    const item = await order(0, 'pyth-market', parseUnits('1', 6));
    const receipt = await local.publicClient.waitForTransactionReceipt({ hash: await buy(item, await sign(item), updates) });
    expect(receipt.status).toBe('success');
    // 1 USDC at 250 dollars a share is 0.004 shares.
    expect(await shares(local.buyer, 0)).toBe(parseUnits('0.004', 18));
    expect(await pricedAt(receipt.blockNumber)).toEqual({ orderId: item.orderId, feed: market(0), price: 25_000_000_000n, expo: -8, publishTime: t });
    const [bought] = await local.publicClient.getContractEvents({ address: seller, abi, eventName: 'Bought',
      fromBlock: receipt.blockNumber, toBlock: receipt.blockNumber }) as unknown as { args: Record<string, unknown> }[];
    expect(bought!.args).toMatchObject({ buyer: local.buyer, company: 0, orderId: item.orderId, paid: parseUnits('1', 6), shares: parseUnits('0.004', 18) });
  });

  it('prices from the 24/7 feed when the market feed is stale', async () => {
    const t = await now();
    const updates = [await update(market(1), 25_000_000_000n, -8, t - STALE), await update(allDay(1), 20_000_000_000n, -8, t)];
    const item = await order(1, 'pyth-all-day', parseUnits('1', 6));
    const receipt = await local.publicClient.waitForTransactionReceipt({ hash: await buy(item, await sign(item), updates) });
    // 1 USDC at 200 dollars a share is 0.005 shares.
    expect(await shares(local.buyer, 1)).toBe(parseUnits('0.005', 18));
    expect(await pricedAt(receipt.blockNumber)).toMatchObject({ feed: allDay(1), price: 20_000_000_000n });
  });

  it('refuses a buy no fresh price covers, before any USDC moves', async () => {
    const t = await now();
    const before = await usdc(local.buyer);
    const bothStale = await order(2, 'pyth-both-stale', parseUnits('1', 6));
    await expect(buy(bothStale, await sign(bothStale), [await update(market(2), 25_000_000_000n, -8, t - STALE),
      await update(allDay(2), 20_000_000_000n, -8, t - STALE)])).rejects.toThrow('no fresh price');
    const noAllDay = await order(NO_ALL_DAY, 'pyth-no-all-day', parseUnits('1', 6));
    await expect(buy(noAllDay, await sign(noAllDay), [await update(market(NO_ALL_DAY), 25_000_000_000n, -8, t - STALE)]))
      .rejects.toThrow('no fresh price');
    // A feed that was never pushed at all is no fresher.
    const never = await order(3, 'pyth-never-pushed', parseUnits('1', 6));
    await expect(buy(never, await sign(never), [])).rejects.toThrow('no fresh price');
    expect(await usdc(local.buyer)).toBe(before);
    expect([await shares(local.buyer, 2), await shares(local.buyer, NO_ALL_DAY), await shares(local.buyer, 3)]).toEqual([0n, 0n, 0n]);
  }, 30_000); // each refused call takes about a second on the local node

  it('mints an exact non-zero amount for a 0.01 USDC buy of a 230 dollar stock', async () => {
    // Pyth's US equity feeds use exponent -5: 23_000_000 is 230.00000 dollars.
    const item = await order(4, 'pyth-cent', 10_000n);
    await local.publicClient.waitForTransactionReceipt({ hash: await buy(item, await sign(item),
      [await update(market(4), 23_000_000n, -5, await now())]) });
    // 0.01 / 230 = 0.0000434782608695652... shares, cut at 18 decimals.
    expect(await shares(local.buyer, 4)).toBe(43_478_260_869_565n);
  });

  it('reads a positive exponent the same way, and refuses a non-positive price or a buy worth no share unit', async () => {
    // 25 * 10^1 is 250 dollars, as 25_000_000_000 * 10^-8 is in the first test.
    const item = await order(5, 'pyth-positive-expo', parseUnits('1', 6));
    await local.publicClient.waitForTransactionReceipt({ hash: await buy(item, await sign(item), [await update(market(5), 25n, 1, await now())]) });
    expect(await shares(local.buyer, 5)).toBe(parseUnits('0.004', 18));

    const free = await order(6, 'pyth-zero-price', parseUnits('1', 6));
    await expect(buy(free, await sign(free), [await update(market(6), 0n, -8, await now())])).rejects.toThrow('price not positive');
    // 0.000001 USDC at 10^30 dollars a share is below 10^-18 shares.
    const dust = await order(7, 'pyth-dust', 1n);
    await expect(buy(dust, await sign(dust), [await update(market(7), 1n, 30, await now())])).rejects.toThrow('zero shares');
  }, 30_000);

  it('pays the Pyth update fee from its own balance, while the buyer sends no value', async () => {
    const t = await now();
    const before = await local.publicClient.getBalance({ address: seller });
    const item = await order(8, 'pyth-fee', parseUnits('1', 6));
    const hash = await buy(item, await sign(item), [await update(market(8), 25_000_000_000n, -8, t), await update(allDay(8), 20_000_000_000n, -8, t)]);
    expect((await local.publicClient.waitForTransactionReceipt({ hash })).status).toBe('success');
    expect((await local.publicClient.getTransaction({ hash })).value).toBe(0n);
    expect(await local.publicClient.getBalance({ address: seller })).toBe(before - 2n * FEE);
    expect(await local.publicClient.getBalance({ address: local.buyer })).toBe(0n);

    // A seller nobody funded refuses the buy with a reason, instead of an empty revert from Pyth.
    const clients = { publicClient: local.publicClient, walletClient: local.deployer };
    const unfunded = await deployPythIndexSeller(clients, local.deployment.token, pyth, MAX_AGE);
    await listPythCompanies(clients, unfunded, companies.slice(0, 1), 5);
    const broke = await order(0, 'pyth-unfunded', parseUnits('1', 6));
    await expect(buy(broke, await sign(broke, unfunded), [await update(market(0), 25_000_000_000n, -8, await now())], unfunded))
      .rejects.toThrow('cannot pay the Pyth fee');
  }, 30_000);

  it('refuses the same order twice, and a signature from anyone but the buyer', async () => {
    const t = await now();
    const updates = [await update(market(9), 25_000_000_000n, -8, t)];
    const item = await order(9, 'pyth-replay', parseUnits('0.5', 6));
    const signature = await sign(item);
    await local.publicClient.waitForTransactionReceipt({ hash: await buy(item, signature, updates) });
    await expect(buy(item, signature, updates)).rejects.toThrow('auth invalid');
    const other = await order(9, 'pyth-wrong-signer', parseUnits('0.5', 6));
    const forged = await privateKeyToAccount(generatePrivateKey()).signTypedData(typed(other));
    await expect(buy(other, forged, updates)).rejects.toThrow('invalid signature');
  }, 30_000);

  it("buys through the phone's own code: its feeds from the seller, its 3-argument call, and the price read back from the receipt", async () => {
    const chain = { chainId: local.deployment.chainId, token: local.deployment.token, seller, tokenName: local.deployment.tokenName, sellerKind: 'pyth' };
    const client = local.publicClient as never; // the root's viem client, typed against the app's own copy of viem
    expect(await listingFeeds(client, seller, PHONE, 'Company 11')).toEqual([market(PHONE), allDay(PHONE)]);
    expect(await listingFeeds(client, seller, NO_ALL_DAY, 'Company 10')).toEqual([market(NO_ALL_DAY)]);
    await expect(listingFeeds(client, seller, 599, 'Company 599')).rejects.toThrow('Nothing bought: Company 599 is not listed on the Base seller');
    const t = await now();
    const { order } = buildOrder({ chain, buyer: local.buyer, company: PHONE, eventId: 'pyth-phone', value: 10_000n, nowSeconds: Number(t) });
    const call = buyCall(chain, order, await sign(order), [await update(market(PHONE), 23_012_345n, -5, t)]);
    const receipt = await local.publicClient.waitForTransactionReceipt({ hash: await local.relayer.sendTransaction({ to: call.to as Address, data: call.data }) });
    expect(receipt.status).toBe('success');
    expect(readPrice(receipt.logs, seller, order.orderId)).toEqual({ feed: market(PHONE), price: '230.12345', publishTime: Number(t) });
    expect(readPrice(receipt.logs, seller, orderIdFor('another order'))).toBeNull();
  }, 30_000);

  it('skips a company with no market feed when listing, so every id after it keeps its place', async () => {
    // contracts/pyth-companies.json writes a ticker Pyth has no Equity.US feed for without a marketFeed: the app's id stays its index.
    const more = [...companies, { stockName: 'No Pyth feed', symbol: 'sNONE' }, { stockName: 'After it', symbol: 'sAFTER', marketFeed: market(13) }];
    const batches = await listPythCompanies({ publicClient: local.publicClient, walletClient: local.deployer }, seller, more, 5) as { ids: number[] }[];
    expect(batches.map(b => b.ids)).toEqual([[13, 13]]);
    const marketFeed = async (id: number) => (await local.publicClient.readContract({ address: seller, abi, functionName: 'listings', args: [id] }) as Hex[])[0];
    expect([await marketFeed(12), await marketFeed(13)]).toEqual([zeroHash, market(13)]);
  }, 30_000);

  it('only lets the owner list, with IndexSeller\'s checks', async () => {
    const [marketFeed, alwaysOnFeed, name, symbol] = await local.publicClient.readContract({ address: seller, abi,
      functionName: 'listings', args: [NO_ALL_DAY] }) as [Hex, Hex, string, string];
    expect([marketFeed, alwaysOnFeed, name, symbol]).toEqual([market(NO_ALL_DAY), zeroHash, companies[NO_ALL_DAY]!.stockName, 'sC10']);
    // A repeated run sends nothing for ids already listed.
    expect(await listPythCompanies({ publicClient: local.publicClient, walletClient: local.deployer }, seller, companies, 5)).toEqual([]);

    const list = (wallet: typeof local.deployer, ids: number[], feeds = ids.map(id => market(100 + id))) => wallet.writeContract({
      address: seller, abi, functionName: 'list', args: [ids, ids.map(() => 'n'), ids.map(() => 's'), feeds, ids.map(() => zeroHash)] });
    await expect(list(local.relayer, [600])).rejects.toThrow('caller is not the owner');
    await expect(list(local.deployer, [0])).rejects.toThrow('already listed');
    await expect(list(local.deployer, [600, 600])).rejects.toThrow('already listed');
    await expect(list(local.deployer, [600], [zeroHash])).rejects.toThrow('zero feed');
    await expect(local.deployer.writeContract({ address: seller, abi, functionName: 'list', args: [[600], ['n'], ['s'], [market(600)], []] }))
      .rejects.toThrow('length mismatch');
    const unlisted = await order(600, 'pyth-unlisted', parseUnits('1', 6));
    await expect(buy(unlisted, await sign(unlisted), [])).rejects.toThrow('unknown company');
  }, 30_000);
});
