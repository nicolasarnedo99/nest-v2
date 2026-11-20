// One-tap test funds for demos: asks morty's /arc/faucet to send 5 USDC on Arc testnet from its own supply (topped up by hand from
// faucet.circle.com) to this wallet. One request, no retries.
import { arcEndpoint } from './registry';

export type TestFunds = { amount: string; transaction: `0x${string}` };

// The faucet sits beside the lookup on the same host, under v2's /arc prefix.
export const faucetUrl = (lookupEndpoint: string) => arcEndpoint(`${new URL(lookupEndpoint).origin}/faucet`);

export async function requestTestFunds(url: string, address: string, doFetch: typeof fetch = fetch): Promise<TestFunds> {
  const response = await doFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address }), signal: AbortSignal.timeout(60_000) }); // the server waits for the transfer's receipt
  const body = await response.json().catch(() => null) as { amount?: unknown; transaction?: unknown; error?: unknown } | null;
  if (response.status !== 200) throw new Error(typeof body?.error === 'string' ? body.error : `Test funds unavailable (${response.status})`);
  if (typeof body?.amount !== 'string' || !/^\d+$/.test(body.amount) || typeof body.transaction !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(body.transaction))
    throw new Error('Test funds returned an unreadable answer');
  return { amount: body.amount, transaction: body.transaction as `0x${string}` };
}
