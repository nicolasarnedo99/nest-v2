// The Base seller's listing file: each config ticker's Pyth feeds, found by exact symbol in Hermes' feed metadata (no API key).
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module, run as a script
import { pythCompanies } from '../../contracts/scripts/pyth-feeds.mjs';

const id = (n: number) => n.toString(16).padStart(64, '0');
const feed = (n: number, symbol: string, description = symbol) => ({ id: id(n), attributes: { symbol, description } });
// As Hermes answers: ids without 0x, and other markets' symbols for the same ticker.
const FEEDS = [
  feed(1, 'Equity.US.AAPL/USD', 'APPLE INC / US DOLLAR'),
  feed(2, 'Crypto.AAPLON/USD', 'APPLE ONDO TOKENIZED STOCK / US DOLLAR'),
  feed(3, 'Equity.Index.AAPL/USD', 'PYTH PRICE IN USD FOR APPLE 24/7'),
  feed(4, 'Equity.US.T/USD', 'AT&T INC / US DOLLAR'),
  feed(5, 'Crypto.TON/USD', 'TONCOIN / US DOLLAR'),
  feed(6, 'Equity.US.BRK-B/USD', 'BERKSHIRE HATHAWAY INC CLASS B / US DOLLAR'),
  feed(7, 'Equity.HK.AAPL/USD'),
];

describe('pythCompanies: the listing file for listPythCompanies', () => {
  const list = pythCompanies(['AAPL', 'T', 'CRH', 'BRK.B'], ['Apple', 'AT&T', 'CRH plc', 'Berkshire Hathaway'], FEEDS);

  it("keeps the config's order, so company id = index on Arc and on Base", () => {
    expect(list.map((c: { ticker: string }) => c.ticker)).toEqual(['AAPL', 'T', 'CRH', 'BRK.B']);
  });
  it('takes the Equity.US market feed and the Ondo 24/7 feed, with 0x ids', () => {
    expect(list[0]).toEqual({ ticker: 'AAPL', name: 'Apple', symbol: 'sAAPL', stockName: 'Apple, a tokenised demo index share (Nest)',
      marketFeed: `0x${id(1)}`, alwaysOnFeed: `0x${id(2)}` });
  });
  it('never takes Toncoin for AT&T: a 24/7 feed must be Ondo\'s tokenised stock', () => {
    expect(list[1]).toMatchObject({ ticker: 'T', marketFeed: `0x${id(4)}` });
    expect(list[1]).not.toHaveProperty('alwaysOnFeed');
  });
  it('leaves out the market feed Pyth does not have, so listPythCompanies skips that id', () => {
    expect(list[2]).toEqual({ ticker: 'CRH', name: 'CRH plc', symbol: 'sCRH', stockName: 'CRH plc, a tokenised demo index share (Nest)' });
  });
  it("reads a class-B ticker as Pyth writes it, with a dash", () => {
    expect(list[3]).toMatchObject({ symbol: 'sBRKB', marketFeed: `0x${id(6)}` });
  });
  it('refuses a feed id that is not 32 bytes, rather than list a wrong one', () => {
    expect(() => pythCompanies(['AAPL'], ['Apple'], [{ id: '12', attributes: { symbol: 'Equity.US.AAPL/USD' } }])).toThrow('Equity.US.AAPL/USD');
  });
});
