// The Chainlink seller's listing file: each config ticker that Chainlink prices on Base ("Coinbase <TICKER>" and its
// "(24/7)" feed in Chainlink's own feed directory), under the app's company id.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getAddress, zeroAddress } from 'viem';
// @ts-expect-error plain JavaScript module, run as a script
import { chainlinkCompanies } from '../../contracts/scripts/chainlink-feeds.mjs';

const address = (n: number) => getAddress(`0x${n.toString(16).padStart(40, '0')}`);
const feed = (name: string, proxyAddress: string | null) => ({ name, proxyAddress, decimals: 8 });
// As the directory answers: other feeds mixed in, ANT written with " / USD", and tickers the app does not have.
const FEEDS = [
  feed('ETH / USD', address(99)),
  feed('Coinbase MSFT', address(4)),
  feed('Coinbase AAPL (24/7)', address(2)),
  feed('Coinbase ANT / USD', address(5)),
  feed('Coinbase AAPL', address(1)),
  feed('Coinbase SPCX', address(6)),
  feed('Coinbase CRCL (24/7)', address(7)),
];

describe('chainlinkCompanies: the listing file for listChainlinkCompanies', () => {
  const { companies, skipped } = chainlinkCompanies(['A', 'AAPL', 'CRCL', 'MSFT'], ['Agilent', 'Apple', 'Circle', 'Microsoft'], FEEDS);

  it("gives each company its index in the config as its id, in id order, whatever the directory's order", () => {
    expect(companies.map((c: { id: number; ticker: string }) => [c.id, c.ticker])).toEqual([[1, 'AAPL'], [3, 'MSFT']]);
  });
  it('takes the market feed and the 24/7 feed, and writes the zero address where there is no 24/7 feed', () => {
    expect(companies[0]).toEqual({ id: 1, ticker: 'AAPL', name: 'Apple', symbol: 'sAAPL', stockName: 'Apple, a tokenised demo index share (Nest)',
      marketFeed: address(1), alwaysOnFeed: address(2) });
    expect(companies[1]).toMatchObject({ id: 3, marketFeed: address(4), alwaysOnFeed: zeroAddress });
  });
  it('skips, and names, tickers the app does not have and a ticker with only a 24/7 feed (the seller needs a market feed)', () => {
    expect(skipped).toEqual(['ANT', 'CRCL', 'SPCX']);
  });
  it('checksums a lower-case address and refuses one that is not an address, rather than list a wrong feed', () => {
    const lower = chainlinkCompanies(['AAPL'], ['Apple'], [feed('Coinbase AAPL', address(0xabcdef).toLowerCase())]);
    expect(lower.companies[0].marketFeed).toBe(address(0xabcdef));
    expect(() => chainlinkCompanies(['AAPL'], ['Apple'], [feed('Coinbase AAPL', '0x12')])).toThrow('Coinbase AAPL');
    expect(() => chainlinkCompanies(['AAPL'], ['Apple'], [feed('Coinbase AAPL', null)])).toThrow('Coinbase AAPL');
  });
  it('refuses a Coinbase feed name it cannot read, or the same feed twice, instead of guessing', () => {
    expect(() => chainlinkCompanies(['AAPL'], ['Apple'], [feed('Coinbase AAPL (weekend)', address(1))])).toThrow('Coinbase AAPL (weekend)');
    expect(() => chainlinkCompanies(['AAPL'], ['Apple'], [feed('Coinbase AAPL', address(1)), feed('Coinbase AAPL', address(2))]))
      .toThrow('Coinbase AAPL');
  });
});

describe('contracts/chainlink-companies.json', () => {
  const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
  const config = read('../../mobile/turtle.config.json') as { tickers: string[]; stocks: string[] };
  const list = read('../../contracts/chainlink-companies.json') as { id: number; ticker: string; name: string; marketFeed: string; alwaysOnFeed: string }[];

  it("lists every company under its position in mobile/turtle.config.json, so the phone's id buys the right share", () => {
    expect(list.length).toBeGreaterThan(0);
    for (const c of list) expect([c.id, config.tickers[c.id], config.stocks[c.id]]).toEqual([c.id, c.ticker, c.name]);
    expect(new Set(list.map(c => c.id)).size).toBe(list.length);
  });
  it('has a checksummed market feed for every company and a checksummed or zero 24/7 feed', () => {
    for (const c of list) {
      expect(c.marketFeed).toBe(getAddress(c.marketFeed));
      expect(c.marketFeed).not.toBe(zeroAddress);
      expect(c.alwaysOnFeed).toBe(getAddress(c.alwaysOnFeed));
    }
  });
});
