// A developer option: this phone's wallet signs a gasless USDC transfer on Base (EIP-3009), shared as text, for someone else to submit.
// The phone holds no ETH on Base, so it cannot send one itself; the Circle Agent Wallet submits it, and Circle sponsors the gas.
// The signature pays only `to`, only this amount, and only for an hour.
export const BASE_TRANSFER = 100_000n; // 0.10 USDC
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

export function baseTransfer(input: { from: string; to: string; nowSeconds: number; nonce: `0x${string}` }) {
  const to = input.to.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(to)) throw new Error('Not an address');
  if (to.toLowerCase() === input.from.toLowerCase()) throw new Error('That is this wallet');
  // Strings, not bigints: the typed data crosses into the wallet's worklet as JSON.
  const authorization = { from: input.from, to, value: BASE_TRANSFER.toString(), validAfter: '0', validBefore: String(input.nowSeconds + 3600), nonce: input.nonce };
  const typed = {
    domain: { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: BASE_USDC },
    types: { TransferWithAuthorization: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }] },
    primaryType: 'TransferWithAuthorization' as const,
    message: authorization,
  };
  return { typed, authorization };
}
