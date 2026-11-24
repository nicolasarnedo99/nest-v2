import { describe, expect, it } from 'vitest';
import { AGENTRES, discoveryUrl, isRestaurantSearch, paidDiscovery, parseRestaurants } from '../../mobile/lib/agentres.js';
import { checkRequirement } from '../../mobile/lib/x402.js';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

// The 402 agentres.dev answered on 22 Nov 2026 for GET /api/discover/restaurants (Base leg of `accepts`).
const LIVE = { scheme: 'exact', network: 'eip155:8453', amount: '10000', asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  payTo: '0x66717045858d9f598e2ebd046bf42a0b1063c0fa', maxTimeoutSeconds: 3600, extra: { name: 'USD Coin', version: '2' } };

const row = (extra: object = {}) => ({ id: 'a1b2', name: 'Via Carota', cuisine: ['Italian'], price: 3, website_url: 'https://viacarota.com',
  neighborhoods: ['West Village'], cities: ['New York'], specials: [{ label: '3x Fly on dinner', emoji: '🍝' }], specials_checked_at: '2026-11-22T06:00:00Z', ...extra });

describe('Agentic Reservations: the one marketplace service Nest pays, in real USDC on Base', () => {
  it('accepts the live 402 and refuses anything dearer, elsewhere or to another payee', () => {
    expect(() => checkRequirement(LIVE, AGENTRES)).not.toThrow();
    expect(() => checkRequirement({ ...LIVE, amount: '10001' }, AGENTRES)).toThrow('amount'); // real money: never more than 0.01 USDC a search
    expect(() => checkRequirement({ ...LIVE, network: 'eip155:5042002' }, AGENTRES)).toThrow('network');
    expect(() => checkRequirement({ ...LIVE, payTo: '0x0000000000000000000000000000000000000001' }, AGENTRES)).toThrow('payTo');
  });

  it('knows a restaurant search, and sends only the words that narrow it', () => {
    expect(isRestaurantSearch('restaurant West Village')).toBe(true);
    expect(isRestaurantSearch('italian dinner in brooklyn')).toBe(true);
    expect(isRestaurantSearch('Dinner reservation for tonight')).toBe(true);
    expect(isRestaurantSearch('eSIM spain')).toBe(false);
    const url = discoveryUrl('Find me a restaurant in the West Village.');
    expect(url.origin + url.pathname).toBe('https://agentres.dev/api/discover/restaurants');
    // a named place is the whole query, as in the API's own example ("italian west village"): the neighborhood filter alone found
    // nothing on 23 Nov, and the request's other words ("reservation four people") matched nothing either
    expect(url.searchParams.get('query')).toBe('west village');
    expect(url.searchParams.get('fields')).toBe('full');
    expect(discoveryUrl('Find me a dinner reservation for four people in the West Village.').searchParams.get('query')).toBe('west village');
    expect(discoveryUrl('Finding me to restaurant in the West Village.').searchParams.get('query')).toBe('west village'); // Whisper's mishearing
    expect(discoveryUrl('italian food').searchParams.get('query')).toBe('italian'); // no place: the words are the search
    // A cuisine named before the place stays with it, as in the API's example: on 24 Nov "sushi … in New York" sent only
    // "new york" and the catalog's first ten New York restaurants came back in alphabetical order.
    expect(discoveryUrl('Find me sushi for dinner in New York').searchParams.get('query')).toBe('sushi new york');
    expect(discoveryUrl('Find me an Italian place in the West Village').searchParams.get('query')).toBe('italian west village');
    expect(discoveryUrl('a restaurant').searchParams.has('query')).toBe(false); // nothing left to narrow by
  });

  it('reads restaurants strictly: known fields only, links only if http(s)', () => {
    expect(parseRestaurants({ restaurants: [row(), row({ name: 'Bad link', website_url: 'javascript:alert(1)', specials: null, price: null, neighborhoods: [] })] })).toEqual([
      { name: 'Via Carota', cuisine: 'Italian', place: 'West Village', price: '$$$', website: 'https://viacarota.com', specials: ['🍝 3x Fly on dinner'] },
      { name: 'Bad link', cuisine: 'Italian', place: 'New York', price: null, website: null, specials: [] },
    ]);
    expect(() => parseRestaurants({ restaurants: [row({ name: 42 })] })).toThrow();
    expect(() => parseRestaurants({})).toThrow();
  });

  it('pays the search once, after checking it, and returns the restaurants with the Base transaction', async () => {
    const header = (o: object) => btoa(JSON.stringify(o));
    const tx = `0x${'cd'.repeat(32)}`;
    const calls: RequestInit[] = [];
    const fetch = (async (_url: URL, init: RequestInit = {}) => {
      calls.push(init);
      if (calls.length === 1) return new Response('{}', { status: 402, headers: { 'PAYMENT-REQUIRED': header({ x402Version: 2, resource: { url: 'x' }, accepts: [LIVE] }) } });
      return new Response(JSON.stringify({ restaurants: [row()] }), { status: 200, headers: { 'PAYMENT-RESPONSE': header({ success: true, transaction: tx, network: 'eip155:8453' }) } });
    }) as unknown as typeof globalThis.fetch;
    const signed: unknown[] = [];
    const a = privateKeyToAccount(generatePrivateKey());
    const signer = { address: a.address, signTypedData: (d: unknown) => { signed.push(d); return a.signTypedData(d as never); } };
    const found = await paidDiscovery({ search: 'restaurant west village', signer, fetch });
    expect(found).toEqual({ restaurants: [expect.objectContaining({ name: 'Via Carota' })], amount: 10_000n, transaction: tx });
    expect(signed).toHaveLength(1);
    expect((signed[0] as { domain: { chainId: unknown } }).domain.chainId).toBe(8453); // signed for Base USDC, not Arc
  });
});
