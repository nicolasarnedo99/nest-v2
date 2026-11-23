import { describe, expect, it } from 'vitest';
import { baseTxUrl, txUrl } from '../../mobile/lib/explorer.js';

const HASH = `0x${'ab'.repeat(32)}`;

describe('txUrl', () => {
  it("opens an Arc transaction on its token-transfers tab, where the USDC moved and any share minted are listed", () => {
    expect(txUrl(HASH, true)).toBe(`https://explorer.testnet.arc.io/tx/${HASH}?tab=token_transfers`);
  });
  it('opens a Sepolia transaction on the bare Etherscan page, whose overview already lists its token transfers', () => {
    expect(txUrl(HASH, false)).toBe(`https://sepolia.etherscan.io/tx/${HASH}`);
  });
});

describe('baseTxUrl', () => {
  it('opens a buy on Base mainnet on Basescan', () => {
    expect(baseTxUrl(HASH)).toBe(`https://basescan.org/tx/${HASH}`);
  });
});
