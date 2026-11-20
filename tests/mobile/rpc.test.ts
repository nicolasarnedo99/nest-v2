import { describe, expect, it } from 'vitest';
import { RpcRequestError, ContractFunctionExecutionError, BaseError } from 'viem';
import { retryBusy } from '../../mobile/lib/rpc.js';

// What viem throws for Arc's -32014: the RPC's error, alone or wrapped by a higher-level call (a contract read).
const busy = () => new RpcRequestError({ url: 'https://rpc.testnet.arc.io', body: {}, error: { code: -32014, message: 'busy' } });
const reads = (...outcomes: Array<Error | string>) => {
  const calls: number[] = [];
  return { calls, read: async () => { calls.push(Date.now()); const next = outcomes.shift()!; if (next instanceof Error) throw next; return next; } };
};

describe('retryBusy: an Arc read tried once more after -32014', () => {
  it('reads once when the first answer is good', async () => {
    const r = reads('ok');
    expect(await retryBusy(r.read, 5)).toBe('ok');
    expect(r.calls).toHaveLength(1);
  });
  it('tries again after the wait when the RPC answers -32014, directly or wrapped', async () => {
    const r = reads(busy(), 'ok');
    expect(await retryBusy(r.read, 30)).toBe('ok');
    expect(r.calls).toHaveLength(2);
    expect(r.calls[1]! - r.calls[0]!).toBeGreaterThanOrEqual(25);
    const wrapped = reads(new ContractFunctionExecutionError(busy() as BaseError, { abi: [], functionName: 'balanceOf' }), 'ok');
    expect(await retryBusy(wrapped.read, 5)).toBe('ok');
  });
  it('tries only once more: a second -32014 fails as before', async () => {
    const r = reads(busy(), busy(), 'never');
    await expect(retryBusy(r.read, 5)).rejects.toBeInstanceOf(RpcRequestError);
    expect(r.calls).toHaveLength(2);
  });
  it('fails at once on any other error', async () => {
    const other = new RpcRequestError({ url: 'x', body: {}, error: { code: -32000, message: 'nonce too low' } });
    const r = reads(other, 'never');
    await expect(retryBusy(r.read, 5)).rejects.toBe(other);
    const plain = reads(new Error('timeout'), 'never');
    await expect(retryBusy(plain.read, 5)).rejects.toThrow('timeout');
    expect([r.calls.length, plain.calls.length]).toEqual([1, 1]);
  });
});
