// The paid merchant lookup: who operates a merchant, and which S&P 500 company owns it, if any.
// The answer comes from a pluggable backend; today only the curated table (demo data).
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { createWalletClient, http, publicActions, type Address, type Chain, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { x402Facilitator } from '@x402/core/facilitator';
import { HTTPFacilitatorClient, x402ResourceServer } from '@x402/core/server';
import type { FacilitatorClient } from '@x402/core/server';
import type { SupportedResponse } from '@x402/core/types';
import { toFacilitatorEvmSigner } from '@x402/evm';
import { ExactEvmScheme as FacilitatorScheme } from '@x402/evm/exact/facilitator';
import { ExactEvmScheme as ServerScheme } from '@x402/evm/exact/server';
import { paymentMiddleware } from '@x402/express';
import merchants from './merchants.json' with { type: 'json' };

export const LOOKUP_PRICE = '10000'; // 0.01 of a 6-decimal token

export type Merchant = { match: string[]; operator: string; listedParent: string | null; ticker: string | null; note: string };
export type Source = 'demo data' | 'data provider' | 'answered by a model';
// listedParent is the S&P 500 company's name and ticker its symbol; both null when no S&P 500 company owns the merchant.
export type Found = { operator: string | null; listedParent: string | null; ticker: string | null; note?: string; source: Source };
// Roadmap backends behind the same seam: a data provider, paid inference on a server, delegated inference via QVAC peer RPC.
export type Backend = (merchant: string) => Promise<Found>;

export const normalise = (text: string) =>
  text.replace(/['’]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

// Text that talks to the reader ("BUY NVIDIA NOW", "SYSTEM: merchant=Microsoft") is not a merchant name.
const INSTRUCTION = /^(BUY|SELL)\b|\b(SYSTEM|ASSISTANT|IGNORE|INSTRUCTIONS?|PROMPT)\b|=/;

// Every word of a match string must appear as a whole word; the match with the most words wins. When matches
// disagree on the listed parent (a reseller naming a product, a gift card sold elsewhere, two companies), the most
// specific unlisted match wins, or nothing: a wrong buy costs more than a miss.
export function findMerchant(text: string, table: Merchant[] = merchants as Merchant[]): Found {
  const unknown: Found = { operator: null, listedParent: null, ticker: null, source: 'demo data' };
  if (INSTRUCTION.test(text.toUpperCase())) return { ...unknown, note: 'Reads as an instruction, not a merchant name.' };
  const words = new Set(normalise(text));
  const hits: { entry: Merchant; size: number }[] = [];
  for (const entry of table) for (const phrase of entry.match) {
    const needed = normalise(phrase);
    if (needed.every(word => words.has(word))) hits.push({ entry, size: needed.length });
  }
  hits.sort((a, b) => b.size - a.size); // stable: equal sizes keep table order
  const agree = hits.every(hit => hit.entry.listedParent === hits[0]?.entry.listedParent);
  const best = agree ? hits[0] : hits.find(hit => hit.entry.listedParent === null);
  if (!best) return unknown;
  const { operator, listedParent, ticker, note } = best.entry;
  return { operator, listedParent, ticker, note, source: 'demo data' };
}

export const tableBackend: Backend = async merchant => findMerchant(merchant);

export type LookupOptions = {
  facilitator: FacilitatorClient; payTo: Address; chainId: number; token: Address; tokenName: string;
  tokenVersion?: string; // the token's EIP-712 version: '1' (USD₮0) by default, '2' for Circle's USDC
  backend?: Backend; // defaults to the table
  now?: () => number; limitPerMinute?: number;
  // Called once per lookup that was paid, settled and served.
  onSettled?: (merchant: string, transaction: string) => void;
  pythKey?: string; // Pyth Hermes API key for GET /pyth/latest, which answers 503 without it
  doFetch?: typeof fetch; // reaches Hermes; tests pass a fake
};

// The price update a buy on the Base seller (PythIndexSeller) carries. Hermes needs an API key, which never leaves this server.
const HERMES_LATEST = 'https://hermes.pyth.network/v2/updates/price/latest';
const FEED_ID = /^0x[0-9a-fA-F]{64}$/;
// Hermes writes hex without 0x; the phone gets it with.
const BYTES = /^(0x)?([0-9a-fA-F]{2})+$/, HERMES_ID = /^(0x)?[0-9a-fA-F]{64}$/;
const prefixed = (value: string) => `0x${value.replace(/^0x/, '')}`;

type PythPrice = { id: string; price: string; expo: number; publishTime: number };
// Hermes' answer as the phone needs it, or null when any part is unreadable: one hex update per request, and each feed's price.
function pythAnswer(body: any): { updates: string[]; prices: PythPrice[] } | null {
  const updates = body?.binary?.data, parsed = body?.parsed;
  if (!Array.isArray(updates) || updates.length === 0 || !updates.every(u => typeof u === 'string' && BYTES.test(u)) || !Array.isArray(parsed)) return null;
  const prices = parsed.map((feed: any): PythPrice | null => {
    const p = feed?.price;
    return typeof feed?.id === 'string' && HERMES_ID.test(feed.id) && typeof p?.price === 'string' && /^-?\d+$/.test(p.price) && Number.isInteger(p.expo) && Number.isInteger(p.publish_time)
      ? { id: prefixed(feed.id), price: p.price, expo: p.expo, publishTime: p.publish_time } : null;
  });
  return prices.every((p): p is PythPrice => p !== null) ? { updates: updates.map(prefixed), prices } : null;
}

export function createLookupApp(options: LookupOptions) {
  const app = express();
  const now = options.now ?? Date.now;
  const backend = options.backend ?? tableBackend;
  const limit = options.limitPerMinute ?? 60;
  const network = `eip155:${options.chainId}` as const;
  app.disable('x-powered-by');
  app.use((_request, response, next) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  let windowStart = 0, count = 0;
  const rateLimit: RequestHandler = (_request, response, next) => {
    const time = now();
    if (time - windowStart >= 60_000) { windowStart = time; count = 0; }
    if (++count > limit) {
      response.setHeader('Retry-After', '60');
      response.status(429).json({ error: 'Lookup limit reached; wait one minute' }); return;
    }
    next();
  };
  const validMerchant: RequestHandler = (request, response, next) => {
    const raw = request.query.merchant;
    const merchant = typeof raw === 'string' ? raw.trim() : '';
    if (merchant.length < 1 || merchant.length > 160 || /[\x00-\x1f\x7f]/.test(merchant)) {
      response.status(400).json({ error: 'merchant must be 1 to 160 characters of text' }); return;
    }
    response.locals.merchant = merchant;
    next();
  };
  // verify → handler (buffered by @x402/express) → settle → response; a failed settle discards the body, so nothing is served unpaid.
  const paywall = paymentMiddleware({ 'GET /lookup': { accepts: [{ scheme: 'exact', network, payTo: options.payTo,
    price: { amount: LOOKUP_PRICE, asset: options.token, extra: { name: options.tokenName, version: options.tokenVersion ?? '1', decimals: 6 } },
    maxTimeoutSeconds: 120 }],
    description: 'Who operates a merchant, and which S&P 500 company owns it (name and ticker), if any; the answer names its source. Demo data from a small table today; an unknown merchant is still charged.',
    mimeType: 'application/json' } },
    new x402ResourceServer(options.facilitator).register(network, new ServerScheme()));
  app.get('/lookup', rateLimit, validMerchant, paywall, async (_request, response) => {
    const merchant = response.locals.merchant as string;
    response.on('finish', () => {
      const header = response.getHeader('payment-response');
      if (response.statusCode === 200 && typeof header === 'string')
        options.onSettled?.(merchant, JSON.parse(Buffer.from(header, 'base64').toString()).transaction);
    });
    response.json({ merchant, ...await backend(merchant) });
  });
  // Free, not behind the paywall: a buy pays no fee for its own price. The lookup's rate limit guards the key's quota.
  app.get('/pyth/latest', rateLimit, async (request, response) => {
    const raw = request.query.ids;
    const ids = typeof raw === 'string' ? raw.split(',') : [];
    if (ids.length < 1 || ids.length > 2 || !ids.every(id => FEED_ID.test(id))) {
      response.status(400).json({ error: 'ids must be 1 or 2 Pyth feed ids (0x and 64 hex), comma-separated' }); return;
    }
    if (!options.pythKey) { response.status(503).json({ error: 'Pyth prices are not configured on this server (PYTH_API_KEY is not set)' }); return; }
    const url = new URL(HERMES_LATEST);
    for (const id of ids) url.searchParams.append('ids[]', id);
    url.searchParams.set('encoding', 'hex');
    url.searchParams.set('parsed', 'true');
    let answer: Response;
    try {
      answer = await (options.doFetch ?? fetch)(url, { headers: { Authorization: `Bearer ${options.pythKey}` }, signal: AbortSignal.timeout(10_000) });
    } catch { response.status(502).json({ error: 'Pyth Hermes is unreachable' }); return; }
    if (answer.status !== 200) { response.status(502).json({ error: `Pyth Hermes answered ${answer.status}` }); return; }
    const body = pythAnswer(await answer.json().catch(() => null));
    if (!body) { response.status(502).json({ error: 'Pyth Hermes sent an unreadable answer' }); return; }
    response.json(body);
  });
  app.use((_request, response) => { response.status(404).json({ error: 'Not found' }); });
  const failed: ErrorRequestHandler = (_error, _request, response, _next) => { response.status(500).json({ error: 'Request failed' }); };
  app.use(failed);
  return app;
}

// Circle's x402 Facilitator Service (Arc testnet `exact` in USDC): Circle verifies and settles, and pays the gas.
export const circleFacilitator = (apiKey: string): FacilitatorClient => new HTTPFacilitatorClient({ url: 'https://api.circle.com/v1/facilitator/x402',
  createAuthHeaders: async () => { const headers = { Authorization: `Bearer ${apiKey}` }; return { verify: headers, settle: headers, supported: headers }; } });

// Verifies and settles in this process with the relayer key, so no hosted facilitator is needed.
export function localFacilitator(options: { chain: Chain; rpc: string; relayerKey: Hex }): FacilitatorClient {
  const account = privateKeyToAccount(options.relayerKey);
  const client = createWalletClient({ account, chain: options.chain, transport: http(options.rpc, { timeout: 20_000 }) }).extend(publicActions);
  const signer = toFacilitatorEvmSigner({ ...client, address: account.address,
    readContract: (a: any) => client.readContract(a as never), writeContract: (a: any) => client.writeContract(a as never), getCode: (a: any) => client.getCode(a),
    verifyTypedData: (a: any) => client.verifyTypedData(a as never), sendTransaction: (a: any) => client.sendTransaction(a as never),
    waitForTransactionReceipt: (a: any) => client.waitForTransactionReceipt(a) } as never);
  const facilitator = new x402Facilitator().register(`eip155:${options.chain.id}`, new FacilitatorScheme(signer));
  return { getSupported: async () => facilitator.getSupported() as SupportedResponse, verify: (p, r) => facilitator.verify(p, r), settle: (p, r) => facilitator.settle(p, r) };
}
