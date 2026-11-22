import { describe, expect, it } from 'vitest';
import { marketplaceProviders, parseProvider, searchMarketplace, type Provider } from '../../mobile/lib/marketplace.js';

const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const SOL_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const ARC_USDC = '0x3600000000000000000000000000000000000000';
const accept = (network: string, asset: string, amount: string) => ({ scheme: 'exact', network, asset, payTo: '0xpay', amount, extra: {} });
const item = (provider: Record<string, unknown>, description: string, accepts: unknown[], resource = 'https://api.example/x') =>
  ({ resource, type: 'http', accepts, metadata: { provider, description, path: '/x', method: 'GET' } });

const travel = { name: 'StableTravel', website: 'https://stabletravel.dev', description: 'Flight tracking, airport info, and schedules by FlightAware', category: 'TRAVEL', tags: ['flights', 'aviation'] };
const body = { x402Version: 2, pagination: { limit: 50, offset: 0, total: 6 }, items: [
  item(travel, 'Get flights by ident.', [accept('eip155:8453', BASE_USDC, '10000'), accept('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', SOL_USDC, '20000')]),
  item(travel, 'Search schedules.', [accept('eip155:8453', BASE_USDC.toLowerCase(), '5000'), accept('eip155:999', '0xnotusdc', '1')]),
  // noise: the API's fuzzy match returns company profiles for anything
  item({ name: 'CompanyFacts', website: 'https://facts.example', description: 'Company profiles and filings', tags: ['business'] }, 'Profile by domain.', [accept('eip155:8453', BASE_USDC, '1000')]),
  // a match whose only asset is not USDC: shown without a price; its website is not http(s), so it does not open
  item({ name: 'FlyCheap', website: 'javascript:alert(1)', tags: ['travel', 'flights'] }, 'Cheap fares.', [accept('eip155:137', '0xdeadbeef', '7')]),
  // noise: only one endpoint's own description names the word; the provider is about something else
  item({ name: 'ChainForensics', website: 'https://forensics.example', description: 'Token and wallet analysis', tags: ['onchain'] }, 'Trace flight of funds across chains.', [accept('eip155:8453', BASE_USDC, '1')]),
  // Arc mainnet (eip155:5042) pays in USDC at Arc's native USDC address
  item({ name: 'BrandData', website: 'https://brand.example', description: 'Brand data for any company', tags: ['brand'] }, 'Retrieve a brand by name.', [accept('eip155:5042', ARC_USDC, '30000')]),
  // wrong types: dropped, not shown
  item({ name: 'BadTags', website: 'https://bad.example', description: 'flight data', tags: 'flights' }, 'flight', [accept('eip155:8453', BASE_USDC, '1')]),
  { resource: 42, type: 'http', accepts: [], metadata: { provider: { name: 'BadResource', description: 'flight' }, description: 'flight' } },
] };

describe('Circle Agent Marketplace: show-only discovery, parsed strictly', () => {
  it('keeps only real matches, grouped by provider, with the lowest USDC price and friendly networks', () => {
    expect(marketplaceProviders(body, 'flight')).toEqual([
      { name: 'StableTravel', line: 'Flight tracking, airport info, and schedules by FlightAware', website: 'https://stabletravel.dev', price: '5000', networks: ['Base', 'Solana', 'eip155:999'] },
      { name: 'FlyCheap', line: 'Cheap fares.', website: null, price: null, networks: ['Polygon'] },
    ]); // ChainForensics names "flight" only in one endpoint's description, so it is left out
  });

  it('names Arc mainnet and reads its USDC price', () => {
    expect(marketplaceProviders(body, 'brand')).toEqual([
      { name: 'BrandData', line: 'Brand data for any company', website: 'https://brand.example', price: '30000', networks: ['Arc'] },
    ]);
  });

  it('matches a query word as a word prefix, never inside a word, and ignores short or filler words', () => {
    expect(marketplaceProviders(body, 'airpods')).toEqual([]); // "airport" is not "airpods"
    expect(marketplaceProviders(body, 'aviat')[0].name).toBe('StableTravel'); // tag "aviation"
    expect(marketplaceProviders(body, 'light')).toEqual([]); // inside "flight", not its start
    expect(marketplaceProviders(body, 'the by')).toEqual([]);
  });

  it('returns at most 10 providers (the chat shows 3 and folds the rest) and trims long lines', () => {
    const many = { ...body, items: 'abcdefghijk'.split('').map(n => item({ name: `Coffee ${n}`, description: `coffee ${'x'.repeat(200)}` }, '', [])) };
    const found = marketplaceProviders(many, 'coffee');
    expect(found.map(p => p.name)).toEqual('abcdefghij'.split('').map(n => `Coffee ${n}`));
    expect(found[0].line.length).toBeLessThanOrEqual(80);
    expect(found[0].line.endsWith('…')).toBe(true);
  });

  it('rejects an answer that is not a discovery list', () => {
    for (const bad of [null, [], { items: 'x' }, { x402Version: 1, items: [] }]) expect(() => marketplaceProviders(bad, 'flight')).toThrow();
  });

  it('fetches with the query and a timeout, and fails loud on a bad status', async () => {
    const urls: string[] = [];
    const ok = (async (url: string, init: RequestInit) => { urls.push(url); expect(init.signal).toBeDefined(); return new Response(JSON.stringify(body)); }) as unknown as typeof fetch;
    expect((await searchMarketplace('flight tracking', ok)).map(p => p.name)).toEqual(['StableTravel', 'FlyCheap']);
    expect(urls).toEqual(['https://api.circle.com/v2/x402/discovery/resources?query=flight+tracking&limit=50']);
    const down = (async () => new Response('', { status: 503 })) as unknown as typeof fetch;
    await expect(searchMarketplace('flight', down)).rejects.toThrow('503');
  });

  it('reads a saved provider back strictly', () => {
    const good: Provider = { name: 'StableTravel', line: 'Flights', website: 'https://stabletravel.dev', price: '5000', networks: ['Base'] };
    expect(parseProvider(JSON.parse(JSON.stringify({ ...good, extra: 1 })))).toEqual(good);
    expect(parseProvider({ ...good, website: null, price: null })).toEqual({ ...good, website: null, price: null });
    for (const bad of [{ ...good, website: 'file:///etc' }, { ...good, price: '1.5' }, { ...good, networks: [1] }, { ...good, name: 7 }, null])
      expect(parseProvider(bad)).toBeNull();
  });
});
