// The phone builds the order itself and checks it again before signing as a
// self-check: exactly the purchase asked for, on the right token, paying the
// right seller, from this wallet, expiring soon.
// sellerKind 'index' is IndexSeller (uint16 company ids); 'chainlink' is ChainlinkIndexSeller on Base (IndexSeller's order and buy, priced by
// Chainlink at the buy); 'pyth' is PythIndexSeller on Base (IndexSeller's order, priced by a Pyth update the buy carries; unused since Chainlink);
// absent or 'stock' is StockSeller (uint8).
// tokenVersion is the token's EIP-712 version: absent means '1' (USD₮0); Circle's USDC is '2'.
export type Chain = { chainId: number; token: string; seller: string; tokenName: string; tokenVersion?: string; sellerKind?: string };
export type Typed = { primaryType: string; domain: { name: string; version: string; chainId: number; verifyingContract: string };
  message: { from: string; to: string; value: string; validAfter: string; validBefore: string; nonce: string } };

// turtle.config.json's optional `baseChain`: Base mainnet USDC ("USD Coin", version "2") and the Base seller, 'chainlink', or 'pyth' with `prices`,
// the full URL of the lookup host's /pyth/latest (or /arc/pyth/latest). Absent until a seller is deployed on Base.
export type BaseChain = Chain & ({ sellerKind: 'chainlink' } | { sellerKind: 'pyth'; prices: string });
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

// The block as the config holds it, or undefined. A block for another chain or seller kind would sign for one and read another, so it throws.
export function baseChainOf(raw: unknown): BaseChain | undefined {
  if (raw === undefined) return undefined;
  const b = raw as Partial<Chain & { prices: string }> | null;
  if (b?.chainId !== 8453 || !(b.sellerKind === 'chainlink' || b.sellerKind === 'pyth' && typeof b.prices === 'string' && b.prices.startsWith('https://'))
    || typeof b.token !== 'string' || !ADDRESS.test(b.token) || typeof b.seller !== 'string' || !ADDRESS.test(b.seller) || typeof b.tokenName !== 'string'
    || typeof b.tokenVersion !== 'string')
    throw new Error("turtle.config.json's baseChain must be Base mainnet (8453), sellerKind 'chainlink' (or 'pyth' with an https prices URL), token and seller addresses, and the token's name and version");
  return b as BaseChain;
}

// The phone sets 600 s; the margin covers clock drift between the chain and the phone.
const MAX_VALIDITY_SECONDS = 900;

export function checkOrder(typed: Typed, expected: { buyer: string; value: bigint; chain: Chain; nowSeconds: number }): void {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const { domain, message } = typed;
  if (domain.chainId !== expected.chain.chainId) throw new Error('Order is for another chain');
  if (!same(domain.verifyingContract, expected.chain.token)) throw new Error('Order is for another token');
  if (domain.version !== (expected.chain.tokenVersion ?? '1')) throw new Error('Order uses another token version');
  if (!same(message.to, expected.chain.seller)) throw new Error('Order pays someone other than the seller');
  if (!same(message.from, expected.buyer)) throw new Error('Order is from another wallet');
  if (BigInt(message.value) !== expected.value) throw new Error('Order amount differs from the one asked for');
  if (message.validAfter !== '0') throw new Error('Order is not valid immediately');
  if (Number(message.validBefore) > expected.nowSeconds + MAX_VALIDITY_SECONDS) throw new Error('Order stays valid too long');
}
