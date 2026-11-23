import { describe, expect, it } from 'vitest';
import { hashTypedData, keccak256, recoverTypedDataAddress, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { BASE_TRANSFER, baseTransfer } from '../../mobile/lib/base-transfer.js';

const from = '0x52eA85057d589D87fE7efaAc88c347DF01a20EB6';
const to = '0xece745ef9d38a03473a5adafa6b71951170448d4';
const nonce = `0x${'11'.repeat(32)}` as const;

describe('baseTransfer', () => {
  it("is Base USDC's own EIP-3009 transfer: its domain, its type hash, 0.10 USDC, valid for an hour", async () => {
    const { typed, authorization } = baseTransfer({ from, to, nowSeconds: 1_000, nonce });
    expect(typed.domain).toEqual({ name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' });
    expect(authorization).toEqual({ from, to, value: '100000', validAfter: '0', validBefore: '4600', nonce });
    // FiatToken's TRANSFER_WITH_AUTHORIZATION_TYPEHASH: a field out of order would sign something USDC rejects.
    const fields = typed.types.TransferWithAuthorization.map(f => `${f.type} ${f.name}`).join(',');
    expect(keccak256(toHex(`TransferWithAuthorization(${fields})`))).toBe('0x7c7c6cdb67a18743f49ec6fa9b35f50d52ed05cbed4cc592e13b44501c1a2267');
    const account = privateKeyToAccount(generatePrivateKey());
    const signed = baseTransfer({ from: account.address, to, nowSeconds: 1_000, nonce }).typed;
    const signature = await account.signTypedData(signed as never);
    expect(await recoverTypedDataAddress({ ...signed, signature } as never)).toBe(account.address);
    expect(hashTypedData(signed as never)).toMatch(/^0x[0-9a-f]{64}$/);
  });
  it('refuses a recipient that is not an address, or the same wallet', () => {
    expect(() => baseTransfer({ from, to: '0x123', nowSeconds: 1_000, nonce })).toThrow('Not an address');
    expect(() => baseTransfer({ from, to: from.toLowerCase(), nowSeconds: 1_000, nonce })).toThrow('That is this wallet');
  });
  it('moves exactly the fixed amount, never more', () => {
    expect(BASE_TRANSFER).toBe(100_000n);
    expect(baseTransfer({ from, to, nowSeconds: 1, nonce }).typed.message.value).toBe('100000');
  });
});
