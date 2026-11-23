#!/usr/bin/env node
// Writes contracts/pyth-companies.json, the listing file for deploy-lib's listPythCompanies (the Base seller, PythIndexSeller): for each
// ticker in mobile/turtle.config.json, in its order (company id = index, as on Arc), Pyth's Equity.US.<TICKER>/USD feed and, where Pyth
// has one, the 24/7 Crypto.<TICKER>ON/USD feed of Ondo's tokenised stock. A ticker with no market feed is written without one, which
// listPythCompanies skips, so every id after it stays the app's. Hermes' feed metadata needs no API key.
//
//   node contracts/scripts/pyth-feeds.mjs
import { writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HERMES_FEEDS = 'https://hermes.pyth.network/v2/price_feeds';
const pythTicker = ticker => ticker.replace(/\./g, '-'); // Pyth writes BRK.B as BRK-B
const feedId = (feed, symbol) => {
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(feed.id ?? '')) throw new Error(`Hermes gave ${symbol} the id ${JSON.stringify(feed.id)}`);
  return `0x${feed.id.replace(/^0x/, '').toLowerCase()}`;
};

// `feeds` is Hermes' metadata ([{ id, attributes: { symbol, description } }]); `names[i]` is ticker i's company name in the app.
export function pythCompanies(tickers, names, feeds) {
  const bySymbol = new Map(feeds.map(feed => [feed.attributes?.symbol, feed]));
  return tickers.map((ticker, i) => {
    const marketSymbol = `Equity.US.${pythTicker(ticker)}/USD`, allDaySymbol = `Crypto.${pythTicker(ticker)}ON/USD`;
    const market = bySymbol.get(marketSymbol), allDay = bySymbol.get(allDaySymbol);
    // Crypto.TON/USD is Toncoin, not AT&T's: only Ondo's tokenised stock follows the company.
    const ondo = allDay && /ONDO TOKENIZED STOCK/i.test(allDay.attributes.description ?? '');
    return { ticker, name: names[i], symbol: `s${ticker.replace(/[^A-Z0-9]/gi, '')}`, stockName: `${names[i]}, a tokenised demo index share (Nest)`,
      ...(market ? { marketFeed: feedId(market, marketSymbol) } : {}), ...(ondo ? { alwaysOnFeed: feedId(allDay, allDaySymbol) } : {}) };
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = JSON.parse(readFileSync(new URL('../../mobile/turtle.config.json', import.meta.url), 'utf8'));
  if (config.tickers.length !== config.stocks.length) throw new Error('turtle.config.json has a different number of tickers and stocks');
  // Two requests, not one per ticker: a query matches every symbol that contains it, so the match is by exact symbol above.
  const get = async (query, assetType) => {
    const response = await fetch(`${HERMES_FEEDS}?query=${encodeURIComponent(query)}&asset_type=${assetType}`, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Hermes answered ${response.status} for ${query}`);
    return response.json();
  };
  const feeds = [...await get('Equity.US.', 'equity'), ...await get('ON/USD', 'crypto')];
  const list = pythCompanies(config.tickers, config.stocks, feeds);
  if (new Set(list.map(c => c.symbol)).size !== list.length) throw new Error('two companies share a symbol');
  writeFileSync(new URL('../pyth-companies.json', import.meta.url), JSON.stringify(list, null, 2) + '\n');
  const market = list.filter(c => c.marketFeed), allDay = list.filter(c => c.alwaysOnFeed);
  console.log(`${list.length} tickers → contracts/pyth-companies.json: ${market.length} with a market feed, ${allDay.length} with a 24/7 feed`);
  console.log(`No market feed (left unlisted): ${list.filter(c => !c.marketFeed).map(c => c.ticker).join(', ') || 'none'}`);
  console.log(`24/7 feed: ${allDay.map(c => c.ticker).join(', ') || 'none'}`);
}
