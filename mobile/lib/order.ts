// The phone builds its own order now, with the same order id, nonce and typed
// data the Mac built, so one card tap can still buy only once.
import { encodeFunctionData, parseAbi, parseAbiItem, type Address, type Hex, type PublicClient } from 'viem';
import { orderIdFor, receiveAuthorization, type Order } from '../../server/authorization';
import type { Chain, Typed } from './pay';
import { money } from './holdings';

const VALIDITY_SECONDS = 600;
const BUY = 'function buy(Order order, bytes signature) returns (uint256 shares)';
// The company's width changes buy's selector (not the nonce), so the call must match the configured seller.
const stockSellerAbi = parseAbi(['struct Order { uint8 company; bytes32 orderId; address buyer; uint256 value; uint256 validAfter; uint256 validBefore; }', BUY]);
const indexSellerAbi = parseAbi(['struct Order { uint16 company; bytes32 orderId; address buyer; uint256 value; uint256 validAfter; uint256 validBefore; }', BUY]);
// The Pyth Base seller (PythIndexSeller): IndexSeller's order, plus the Pyth price update the buy is priced from. The Chainlink one takes IndexSeller's buy.
const pythSellerAbi = parseAbi(['struct Order { uint16 company; bytes32 orderId; address buyer; uint256 value; uint256 validAfter; uint256 validBefore; }',
  'function buy(Order order, bytes signature, bytes[] priceUpdate) returns (uint256 shares)']);

// A company's name and id on the configured seller, matched by ticker: the stock seller says "Apple" where the brand table
// and the lookup say "Apple Inc.". A company the seller does not list is a clear "nothing bought", never another company.
export function onSeller(company: { ticker: string; name: string }, seller: { tickers: readonly string[]; stocks: readonly string[] }): { name: string; id: number } | { error: string } {
  const id = seller.tickers.indexOf(company.ticker);
  const name = seller.stocks[id];
  return id < 0 || name === undefined ? { error: `Nothing bought: ${company.name} (${company.ticker}) is not listed on the seller yet` } : { name, id };
}

export function buildOrder(input: { chain: Chain; buyer: string; company: number; eventId: string; value: bigint; nowSeconds: number }) {
  const { chain } = input;
  const order: Order = { company: input.company, orderId: orderIdFor(input.eventId), buyer: input.buyer as Address,
    value: input.value, validAfter: 0n, validBefore: BigInt(input.nowSeconds + VALIDITY_SECONDS) };
  const { domain, types, primaryType, message } = receiveAuthorization(
    { name: chain.tokenName, chainId: chain.chainId, token: chain.token as Address, version: chain.tokenVersion }, chain.seller as Address, order);
  // Strings, not bigints: the typed data crosses into the wallet's worklet as JSON.
  const typed: Typed & { types: typeof types } = { domain, types, primaryType, message: { ...message,
    value: message.value.toString(), validAfter: message.validAfter.toString(), validBefore: message.validBefore.toString() } };
  return { order, typed };
}

// The one call the agent wallet makes, through Circle: the seller pulls the signed payment and mints the shares.
// `priceUpdate` is the Pyth update a 'pyth' seller prices the buy from, and only it takes one.
export function buyCall(chain: Chain, order: Order, signature: Hex, priceUpdate?: Hex[]) {
  const pyth = chain.sellerKind === 'pyth';
  if (pyth !== (priceUpdate !== undefined)) throw new Error(pyth ? 'A buy on the Pyth seller needs a price update' : 'Only the Pyth seller takes a price update');
  const data = pyth ? encodeFunctionData({ abi: pythSellerAbi, functionName: 'buy', args: [order, signature, priceUpdate!] })
    : encodeFunctionData({ abi: chain.sellerKind === 'index' || chain.sellerKind === 'chainlink' ? indexSellerAbi : stockSellerAbi, functionName: 'buy', args: [order, signature] });
  return { to: chain.seller, value: '0', data };
}

// Why the wallet cannot pay a buy, or null; USDC with 6 decimals. Circle sponsors the gas, so only the buy must fit.
// Checked before signing, so an empty wallet says so instead of the token's raw revert.
// `refill` says where to get more: Arc test funds by default.
export function shortfall(balance: bigint, amount: bigint, refill = 'Add test funds in Portfolio'): string | null {
  if (balance >= amount) return null;
  return `Not enough USDC: this buy needs ${money(amount)}, the wallet has ${money(balance)}. ${refill}. Nothing was bought`;
}

// Whether this order already bought, asked of the chain: its USDC authorization can be used once, and only by the seller's buy.
// A buy whose outcome Circle never reported (agent-wallet-mobile's outcome_unknown) may have landed, so Try again asks this before
// signing anything, and an order that landed is recorded as bought instead of sent twice. `transaction` is the seller's Bought log for
// the order when it is within reach (the last 9,000 blocks), else null.
const authorizationState = parseAbi(['function authorizationState(address authorizer, bytes32 nonce) view returns (bool)']);
const BOUGHT = parseAbiItem('event Bought(address indexed buyer, uint16 indexed company, bytes32 indexed orderId, uint256 paid, uint256 shares)');
export async function boughtAlready(client: Pick<PublicClient, 'readContract' | 'getBlockNumber' | 'getLogs'>,
  ask: { token: string; seller: string; buyer: string; orderId: Hex; nonce: Hex }): Promise<{ transaction: Hex | null } | null> {
  const used = await client.readContract({ address: ask.token as Address, abi: authorizationState, functionName: 'authorizationState', args: [ask.buyer as Address, ask.nonce] });
  if (!used) return null;
  const head = await client.getBlockNumber();
  const logs = await client.getLogs({ address: ask.seller as Address, event: BOUGHT, args: { orderId: ask.orderId }, fromBlock: head > 9_000n ? head - 9_000n : 0n, toBlock: head })
    .catch(() => []);
  return { transaction: logs.at(-1)?.transactionHash ?? null };
}

// What a failed buy says. An unknown outcome is not a failure: Circle took the buy and may still send it.
export function buyErrorText(error: unknown): string {
  if (error instanceof Error && (error as { code?: string }).code === 'outcome_unknown')
    return "Sent to Circle, but Circle hasn't said how it ended: it may still land. Try again checks the chain first, so it can't buy twice";
  return error instanceof Error ? error.message : String(error);
}
