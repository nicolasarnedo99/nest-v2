#!/usr/bin/env node
// Writes contracts/chainlink-companies.json, the listing file for deploy-lib's listChainlinkCompanies (ChainlinkIndexSeller on Base
// mainnet): every ticker in mobile/turtle.config.json that Chainlink prices on Base, read from Chainlink's own feed directory.
// "Coinbase <TICKER>" is the market feed and "Coinbase <TICKER> (24/7)" the 24/7 one; `proxyAddress` is the address to read.
// A company's id is its index in the config, as on Arc, so each entry carries its id. Tickers the config lacks are skipped.
//
//   node contracts/scripts/chainlink-feeds.mjs
import { writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getAddress, zeroAddress } from 'viem';

const DIRECTORY = 'https://reference-data-directory.vercel.app/feeds-ethereum-mainnet-base-1.json';
// "Coinbase ANT / USD" is the one market feed written with its quote.
const COINBASE = /^Coinbase ([A-Z0-9.]+)(?: \/ USD)?( \(24\/7\))?$/;

const proxy = feed => {
  try { return getAddress(feed.proxyAddress); }
  catch { throw new Error(`Chainlink gave ${feed.name} the proxy address ${JSON.stringify(feed.proxyAddress)}`); }
};

// `feeds` is the directory ([{ name, proxyAddress, ... }]); `names[i]` is ticker i's company name in the app.
// Returns the companies in id order, and the Coinbase tickers left out (not in the config, or with no market feed).
export function chainlinkCompanies(tickers, names, feeds) {
  const byTicker = new Map();
  for (const feed of feeds) {
    if (!feed.name?.startsWith('Coinbase ')) continue;
    const match = COINBASE.exec(feed.name);
    if (!match) throw new Error(`Cannot read the Chainlink feed name ${JSON.stringify(feed.name)}`);
    const [, ticker, allDay] = match, kind = allDay ? 'alwaysOnFeed' : 'marketFeed';
    const entry = byTicker.get(ticker) ?? {};
    if (entry[kind]) throw new Error(`Chainlink lists ${feed.name} twice`);
    byTicker.set(ticker, { ...entry, [kind]: proxy(feed) });
  }
  const companies = [], skipped = [];
  for (const [ticker, found] of byTicker) {
    const id = tickers.indexOf(ticker);
    if (id < 0 || !found.marketFeed) { skipped.push(ticker); continue; }
    companies.push({ id, ticker, name: names[id], symbol: `s${ticker.replace(/[^A-Z0-9]/gi, '')}`,
      stockName: `${names[id]}, a tokenised demo index share (Nest)`, marketFeed: found.marketFeed, alwaysOnFeed: found.alwaysOnFeed ?? zeroAddress });
  }
  return { companies: companies.sort((a, b) => a.id - b.id), skipped: skipped.sort() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = JSON.parse(readFileSync(new URL('../../mobile/turtle.config.json', import.meta.url), 'utf8'));
  if (config.tickers.length !== config.stocks.length) throw new Error('turtle.config.json has a different number of tickers and stocks');
  const response = await fetch(DIRECTORY, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Chainlink's directory answered ${response.status}`);
  const { companies, skipped } = chainlinkCompanies(config.tickers, config.stocks, await response.json());
  writeFileSync(new URL('../chainlink-companies.json', import.meta.url), JSON.stringify(companies, null, 2) + '\n');
  console.log(`${companies.length} companies → contracts/chainlink-companies.json: ${companies.map(c => `${c.ticker} (${c.id})`).join(', ')}`);
  console.log(`24/7 feed: ${companies.filter(c => c.alwaysOnFeed !== zeroAddress).map(c => c.ticker).join(', ') || 'none'}`);
  console.log(`Skipped (not in turtle.config.json, or no market feed): ${skipped.join(', ') || 'none'}`);
}
