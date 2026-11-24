import { describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, keccak256, parseAbi, type Address, type Hex } from 'viem';
import { orderIdFor, orderNonce, receiveAuthorization } from '../../server/authorization.js';
import { boughtAlready, buildOrder, buyCall, buyErrorText, onSeller, shortfall } from '../../mobile/lib/order.js';
import config from '../../mobile/turtle.config.json';
import { checkOrder } from '../../mobile/lib/pay.js';
// @ts-expect-error plain JavaScript module shared with the deploy script; it reads the compiled contracts (npm run compile:contracts)
import { artifacts } from '../../contracts/scripts/deploy-lib.mjs';

const BUY = 'function buy(Order order, bytes signature) returns (uint256 shares)';
const ABIS = {
  8: parseAbi(['struct Order { uint8 company; bytes32 orderId; address buyer; uint256 value; uint256 validAfter; uint256 validBefore; }', BUY]),
  16: parseAbi(['struct Order { uint16 company; bytes32 orderId; address buyer; uint256 value; uint256 validAfter; uint256 validBefore; }', BUY]) };
const buyAbi = (bits: 8 | 16) => ABIS[bits];
const chain = { chainId: 11155111, token: '0xc48485c9fe7f3c83cd1fef03835abc9749a7087f', seller: '0x482c123af705c74cea6e5e4a0e258e8ee64a6b7d', tokenName: 'Test USDT0 copy (Turtle demo)' };
const buyer = '0x7Da92992e6F318D838D7d84C4ebF328969491Ffd';
const now = 1_800_000_000;
const built = () => buildOrder({ chain, buyer, company: 3, eventId: 'phone-1-2', value: 500000n, nowSeconds: now });

describe('buildOrder: the phone builds the order the Mac used to build', () => {
  it('signs the same typed data and nonce as server/authorization.ts', () => {
    const { order, typed } = built();
    expect(order).toEqual({ company: 3, orderId: orderIdFor('phone-1-2'), buyer, value: 500000n, validAfter: 0n, validBefore: BigInt(now + 600) });
    const server = receiveAuthorization({ name: chain.tokenName, chainId: chain.chainId, token: chain.token as Address }, chain.seller as Address, order);
    expect(typed.domain).toEqual(server.domain);
    expect(typed.types).toEqual(server.types);
    expect(typed.primaryType).toBe(server.primaryType);
    // Strings, not bigints: the typed data crosses into the wallet's worklet as JSON.
    expect(typed.message).toEqual({ ...server.message, value: '500000', validAfter: '0', validBefore: String(now + 600) });
    expect(typed.message.nonce).toBe(orderNonce(3, orderIdFor('phone-1-2')));
  });

  it('builds an order the phone\'s own check accepts', () => {
    expect(() => checkOrder(built().typed, { buyer, value: 500000n, chain, nowSeconds: now })).not.toThrow();
  });

  it('signs with the token\'s own EIP-712 version: "2" for Circle\'s USDC on Arc, "1" when unset (USD₮0)', () => {
    expect(built().typed.domain.version).toBe('1');
    const arc = { chainId: 5042002, token: '0x3600000000000000000000000000000000000000', seller: '0xf46f48677e11aae0f3354aa69b2fa10c8fd8dbe8',
      tokenName: 'USDC', tokenVersion: '2', sellerKind: 'index' };
    const { typed } = buildOrder({ chain: arc, buyer, company: 3, eventId: 'phone-1-2', value: 500000n, nowSeconds: now });
    expect(typed.domain).toEqual({ name: 'USDC', version: '2', chainId: 5042002, verifyingContract: arc.token });
    expect(() => checkOrder(typed, { buyer, value: 500000n, chain: arc, nowSeconds: now })).not.toThrow();
    // A signature under another version would be refused by the token, so the phone refuses to make one.
    expect(() => checkOrder(typed, { buyer, value: 500000n, chain: { ...arc, tokenVersion: '1' }, nowSeconds: now })).toThrow('version');
  });

  it('gives one card tap one order id, so it can only buy once', () => {
    expect(built().order.orderId).toBe(built().order.orderId);
    expect(buildOrder({ chain, buyer, company: 3, eventId: 'phone-1-3', value: 500000n, nowSeconds: now }).order.orderId).not.toBe(built().order.orderId);
  });
});

// Seen on the phone, 21 Nov 2026: a 9.66 USDC buy from a 5 USDC wallet failed with the raw "transfer amount exceeds balance".
// Circle sponsors the gas, so only the buy itself must fit in the wallet.
describe('shortfall: say plainly when the wallet cannot pay a buy', () => {
  it('refuses before signing when the balance is under the buy', () => {
    expect(shortfall(5_000_000n, 9_660_000n)).toBe('Not enough USDC: this buy needs 9.66, the wallet has 5.00. Add test funds in Portfolio. Nothing was bought');
    expect(shortfall(9_659_999n, 9_660_000n)).toMatch(/^Not enough USDC/);
  });
  it('lets the buy through when it fits exactly, since no gas comes out of the wallet', () => {
    expect(shortfall(9_660_000n, 9_660_000n)).toBeNull();
  });
  it('says where to add USDC: Arc test funds by default, real USDC for a buy on Base', () => {
    expect(shortfall(0n, 10_000n, 'Send USDC to the Base wallet')).toBe('Not enough USDC: this buy needs 0.01, the wallet has 0.00. Send USDC to the Base wallet. Nothing was bought');
  });
});

describe('buyCall: the one call the phone sends', () => {
  it('calls the seller with buy(order, signature) and no ETH', () => {
    const { order } = built();
    const signature: Hex = `0x${'11'.repeat(65)}`;
    const call = buyCall(chain, order, signature);
    expect(call.to).toBe(chain.seller);
    expect(call.value).toBe('0');
    expect(decodeFunctionData({ abi: buyAbi(8), data: call.data }).args).toEqual([order, signature]);
  });

  it('calls the index seller with its uint16 order once the config names it', () => {
    const { order } = built();
    const call = buyCall({ ...chain, sellerKind: 'index' }, order, `0x${'11'.repeat(65)}`);
    expect(decodeFunctionData({ abi: buyAbi(16), data: call.data }).args[0]).toEqual(order);
    // The selector is what differs: the stock seller has no buy for a uint16 order.
    expect(() => decodeFunctionData({ abi: buyAbi(8), data: call.data })).toThrow();
  });
});

describe('buyCall on the Base seller (PythIndexSeller): buy(order, signature, priceUpdate)', () => {
  const pyth = { ...chain, chainId: 8453, sellerKind: 'pyth' };
  const signature: Hex = `0x${'11'.repeat(65)}`;
  const updates: Hex[] = ['0x504e4155aa01', '0x504e4155bb02'];
  it("encodes the contract's own 3-argument buy, with the uint16 order and the update", () => {
    const { order } = buildOrder({ chain: pyth, buyer, company: 300, eventId: 'phone-1-2', value: 10_000n, nowSeconds: now });
    const call = buyCall(pyth, order, signature, updates);
    expect([call.to, call.value]).toEqual([pyth.seller, '0']);
    const decoded = decodeFunctionData({ abi: artifacts.pythIndexSeller.abi, data: call.data as Hex }) as unknown as { functionName: string; args: unknown[] };
    expect(decoded.functionName).toBe('buy');
    expect(decoded.args).toEqual([order, signature, updates]);
  });
  it('refuses a Pyth buy without an update, and an update for any other seller', () => {
    const { order } = built();
    expect(() => buyCall(pyth, order, signature)).toThrow('price update');
    expect(() => buyCall({ ...chain, sellerKind: 'index' }, order, signature, updates)).toThrow('price update');
    expect(() => buyCall(chain, order, signature, updates)).toThrow('price update');
  });
});

describe('buyCall on the Base seller (ChainlinkIndexSeller): IndexSeller\'s buy(order, signature)', () => {
  // The interface the contract is written to; its compiled ABI did not exist yet when this was written.
  const chainlinkAbi = parseAbi(['struct Order { uint16 company; bytes32 orderId; address buyer; uint256 value; uint256 validAfter; uint256 validBefore; }',
    'function buy(Order order, bytes signature) returns (uint256)']);
  const chainlink = { ...chain, chainId: 8453, sellerKind: 'chainlink' };
  const signature: Hex = `0x${'11'.repeat(65)}`;
  it('encodes the two-argument buy with the uint16 order, the same call as the index seller', () => {
    const { order } = buildOrder({ chain: chainlink, buyer, company: 300, eventId: 'phone-1-2', value: 10_000n, nowSeconds: now });
    const call = buyCall(chainlink, order, signature);
    expect([call.to, call.value]).toEqual([chainlink.seller, '0']);
    expect(decodeFunctionData({ abi: chainlinkAbi, data: call.data }).args).toEqual([order, signature]);
    expect(call.data).toBe(buyCall({ ...chain, sellerKind: 'index' }, order, signature).data);
  });
  it('takes no price update: the seller reads its Chainlink feed itself', () => {
    expect(() => buyCall(chainlink, built().order, signature, ['0x504e'])).toThrow('price update');
  });
});

describe('company ids past 255 (the index seller)', () => {
  const indexChain = { ...chain, sellerKind: 'index' };
  const order300 = () => buildOrder({ chain: indexChain, buyer, company: 300, eventId: 'phone-1-2', value: 500000n, nowSeconds: now });

  it('signs the nonce IndexSeller.orderNonce computes: keccak256(abi.encode(uint16, bytes32))', () => {
    const orderId = orderIdFor('phone-1-2');
    expect(order300().typed.message.nonce).toBe(keccak256(encodeAbiParameters([{ type: 'uint16' }, { type: 'bytes32' }], [300, orderId])));
    // 300 and 44 share their low byte: a uint8 truncation would sign one company and buy the other.
    expect(order300().typed.message.nonce).not.toBe(orderNonce(44, orderId));
  });

  it('keeps the stock seller\'s nonce for ids below 256', () => {
    expect(orderNonce(3, orderIdFor('x'))).toBe(keccak256(encodeAbiParameters([{ type: 'uint8' }, { type: 'bytes32' }], [3, orderIdFor('x')])));
  });

  it('encodes the full id in the buy call', () => {
    const { order } = order300();
    const decoded = decodeFunctionData({ abi: buyAbi(16), data: buyCall(indexChain, order, `0x${'11'.repeat(65)}`).data });
    expect(decoded.args[0].company).toBe(300);
  });
});

describe('onSeller: a company to its id on the seller, by ticker', () => {
  const stock = { tickers: config.tickers, stocks: config.stocks };
  it('maps the brand table\'s name to the seller\'s by ticker, and the id is the seller\'s position', () => {
    expect(onSeller({ ticker: 'AAPL', name: 'Apple Inc.' }, stock)).toEqual({ name: 'Apple', id: config.stocks.indexOf('Apple') });
    expect(onSeller({ ticker: 'UBER', name: 'Uber Technologies' }, stock)).toEqual({ name: 'Uber', id: config.stocks.indexOf('Uber') });
  });
  it('buys nothing, and says so, for a company the seller does not list, never another company', () => {
    // The stock seller's nine, fixed: the live config lists the whole index once the index seller is deployed.
    const nine = { tickers: ['AAPL', 'GOOGL', 'MSFT', 'TSLA', 'NVDA', 'AMZN', 'WMT', 'UBER', 'SBUX'],
      stocks: ['Apple', 'Alphabet', 'Microsoft', 'Tesla', 'NVIDIA', 'Amazon', 'Walmart', 'Uber', 'Starbucks'] };
    expect(onSeller({ ticker: 'COST', name: 'Costco' }, nine)).toEqual({ error: 'Nothing bought: Costco (COST) is not listed on the seller yet' });
    expect(onSeller({ ticker: 'GOOG', name: 'Alphabet Inc. (Class C)' }, stock)).toHaveProperty('error'); // one row per company: GOOGL only
  });
  it('lists every seller company under a ticker, one per id', () => {
    expect(config.tickers).toHaveLength(config.stocks.length);
    expect(new Set(config.tickers).size).toBe(config.tickers.length);
  });
});

// agent-wallet-mobile 0.2.1 can end a buy with outcome_unknown: Circle took it and has not said how it ended. The order's nonce can only
// be used once, so the chain says whether the first attempt landed: Try again asks it before signing anything, and never buys twice.
describe('boughtAlready: whether this order already bought, asked of the chain', () => {
  const seller = '0x00000000000000000000000000000000000b45e5', token = chain.token;
  const fake = (used: boolean, logs: { transactionHash: Hex }[]) => {
    const asked: string[] = [];
    return { asked, client: {
      readContract: (async (read: { functionName: string; args: unknown[] }) => { asked.push(`${read.functionName}(${read.args.join(',')})`); return used; }) as never,
      getBlockNumber: (async () => 20_000n) as never,
      getLogs: (async (q: { args: { orderId: Hex }; fromBlock: bigint }) => { asked.push(`Bought(${q.args.orderId}) from ${q.fromBlock}`); return logs; }) as never } };
  };
  const { order, typed } = built();
  const ask = { token, seller, buyer, orderId: order.orderId, nonce: typed.message.nonce as Hex };
  it('is null while the authorization is unused, and does not look for a buy', async () => {
    const f = fake(false, []);
    expect(await boughtAlready(f.client, ask)).toBeNull();
    expect(f.asked).toEqual([`authorizationState(${buyer},${typed.message.nonce})`]);
  });
  it("gives the seller's Bought transaction for this order when the authorization was used", async () => {
    const f = fake(true, [{ transactionHash: `0x${'ab'.repeat(32)}` }]);
    expect(await boughtAlready(f.client, ask)).toEqual({ transaction: `0x${'ab'.repeat(32)}` });
    expect(f.asked[1]).toBe(`Bought(${order.orderId}) from 11000`);
  });
  it('still says bought when the log is out of reach: only the seller can use the authorization', async () => {
    expect(await boughtAlready(fake(true, []).client, ask)).toEqual({ transaction: null });
  });
});

describe('buyErrorText: what a failed buy says', () => {
  it('never calls an unknown outcome a failure, and says Try again checks first', () => {
    // The package's AgentWalletError, as the app sees it: an Error with a code.
    const text = buyErrorText(Object.assign(new Error('Circle did not say how it ended'), { code: 'outcome_unknown' }));
    expect(text).toMatch(/may still land/);
    expect(text).toMatch(/Try again checks the chain first/);
    expect(text).not.toMatch(/fail/i);
  });
  it("keeps every other error's own words", () => {
    expect(buyErrorText(Object.assign(new Error('spend limit exceeded'), { code: 'limit_exceeded' }))).toBe('spend limit exceeded');
    expect(buyErrorText(new Error('Not enough USDC'))).toBe('Not enough USDC');
    expect(buyErrorText('boom')).toBe('boom');
  });
});
