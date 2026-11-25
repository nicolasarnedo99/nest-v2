import { describe, expect, it } from 'vitest';
import { byHue, chainArcs, donutArcs, portfolio, shareLabel } from '../../mobile/lib/portfolio.js';
import type { Entry } from '../../mobile/lib/log.js';

let at = 0;
// An Arc buy records the gas it paid in USDC; a buy from before the move to Arc (USD₮0 on Sepolia) never does.
const bought = (value: string) => ({ state: 'bought', value, confirmed: true, transaction: '0x1', gas: '850000000000000' });
const decision = (over: Record<string, unknown>): Entry =>
  ({ at: at++, merchant: 'M', model: 'm', company: null, explanation: 'x', seconds: 1, ...over }) as Entry;
const shopOrder = { state: 'done', productId: 'B0D1', title: 'Apple AirPods 4', amount: '116810000', priceAed: '429.00', source: 'live' };
const order = (over: Record<string, unknown>): Entry =>
  ({ at: at++, merchant: 'Apple AirPods 4', model: 'Nest demo shop', order: shopOrder, ...over }) as Entry;
const apple = { company: 'Apple', reason: 'owner', of: 'Apple' };

describe('portfolio', () => {
  it('is empty with nothing bought', () => {
    expect(portfolio([])).toEqual({ total: 0n, slices: [] });
  });

  it('counts card decisions and order invests under the company each buy went to, largest first', () => {
    const list = [
      decision({ company: 'Apple', pay: bought('0.50') }),
      decision({ lookup: { state: 'done', operator: 'GitHub', listedParent: 'Microsoft', fee: '0.01' }, pay: bought('0.25') }),
      decision({ lookup: { state: 'done', operator: 'Carrefour', listedParent: null, fee: '0.01' }, category: { name: 'Groceries', leader: 'Walmart', score: 0.61 }, pay: bought('0.10') }),
      order({ invest: apple, pay: bought('0.15') }),
    ];
    expect(portfolio(list)).toEqual({ total: 1_000_000n, slices: [
      { company: 'Apple', invested: 650_000n, share: 65 },
      { company: 'Microsoft', invested: 250_000n, share: 25 },
      { company: 'Walmart', invested: 100_000n, share: 10 },
    ] });
  });

  it('leaves out lookup fees and buys that were unconfirmed, failed, still mining or never made', () => {
    const list = [
      decision({ company: 'Tesla', pay: bought('0.40') }),
      decision({ lookup: { state: 'done', operator: 'Careem', listedParent: null, fee: '0.01', transaction: '0xfee' }, pay: { state: 'signing', error: 'Nothing bought: not a listed company' } }),
      decision({ company: 'Apple', pay: { state: 'bought', value: '0.30', confirmed: false, transaction: '0x2' } }),
      decision({ company: 'Apple', pay: { state: 'sending', value: '0.30', error: 'Bundler unreachable' } }),
      decision({ company: 'Apple', pay: { state: 'mining', value: '0.30' } }),
      order({}),
      order({ invest: apple, pay: { state: 'signing', error: 'Nothing bought: investing is set to 0%' } }),
      { at: at++, merchant: 'X', model: 'm', error: 'bad' } as Entry,
    ];
    expect(portfolio(list)).toEqual({ total: 400_000n, slices: [{ company: 'Tesla', invested: 400_000n, share: 100 }] });
  });

  it('counts only buys on Arc, so USD₮0 bought on Sepolia before the move never adds to the USDC total', () => {
    const list = [
      decision({ company: 'Apple', pay: bought('0.40') }),
      decision({ company: 'Apple', pay: { state: 'bought', value: '5.00', confirmed: true, transaction: '0x2', userOperation: '0xop' } }), // a Sepolia UserOperation
      decision({ company: 'Tesla', pay: { state: 'bought', value: '3.00', confirmed: true, transaction: '0x3' } }), // an older Sepolia buy that kept no UserOperation
      order({ invest: apple, pay: { state: 'bought', value: '1.00', confirmed: true, transaction: '0x4' } }),
    ];
    expect(portfolio(list)).toEqual({ total: 400_000n, slices: [{ company: 'Apple', invested: 400_000n, share: 100 }] });
  });

  it('leaves out an old buy with no recorded amount, since it has no size to draw', () => {
    const list = [decision({ company: 'Tesla', pay: { state: 'bought', confirmed: true, gas: '1' } }), decision({ company: 'Apple', pay: bought('0.10') })];
    expect(portfolio(list).slices).toEqual([{ company: 'Apple', invested: 100_000n, share: 100 }]);
  });

  it('gives each chain its own portfolio, so real USDC on Base is never added to test USDC on Arc', () => {
    const circle = (company: string, value: string, extra = {}) => decision({ company, pay: { state: 'bought', value, confirmed: true, transaction: '0x2', wallet: 'circle', ...extra } });
    const list = [circle('Starbucks', '1.00'), circle('Apple', '0.15', { chain: 'base' }), circle('Circle Internet Group', '0.05', { chain: 'base' })];
    expect(portfolio(list, 'base')).toEqual({ total: 200_000n, slices: [{ company: 'Apple', invested: 150_000n, share: 75 }, { company: 'Circle Internet Group', invested: 50_000n, share: 25 }] });
    expect(portfolio(list, 'arc').slices.map(s => s.company)).toEqual(['Starbucks']);
    expect(portfolio(list).total).toBe(1_000_000n); // Arc when not said, as before
  });

  it('adds both chains into one view, and keeps how much of each company was bought on Base', () => {
    const circle = (company: string, value: string, extra = {}) => decision({ company, pay: { state: 'bought', value, confirmed: true, transaction: '0x2', wallet: 'circle', ...extra } });
    const list = [circle('Apple', '0.50'), circle('Apple', '0.50', { chain: 'base' }), circle('Starbucks', '1.00'), circle('Circle Internet Group', '2.00', { chain: 'base' })];
    expect(portfolio(list, 'all')).toEqual({ total: 4_000_000n, slices: [
      { company: 'Circle Internet Group', invested: 2_000_000n, share: 50, base: 2_000_000n },
      { company: 'Apple', invested: 1_000_000n, share: 25, base: 500_000n },
      { company: 'Starbucks', invested: 1_000_000n, share: 25, base: 0n }] });
  });

  it('orders the donut around the colour wheel, so similar colours sit together and greys go last', () => {
    const colors: Record<string, string> = { Amazon: '#FF9900', Starbucks: '#006241', Walmart: '#FFC220', Apple: '#1D1D1F', Circle: '#8669AE', Other: 'hsl(40, 42%, 42%)' };
    const slices = ['Starbucks', 'Apple', 'Amazon', 'Circle', 'Walmart', 'Other'].map(company => ({ company, invested: 1n, share: 1 }));
    // Orange, then the hsl one at 40°, then Walmart's yellow, green, purple; Apple's near-black has no hue to speak of.
    expect(byHue(slices, c => colors[c]!).map(s => s.company)).toEqual(['Amazon', 'Other', 'Walmart', 'Starbucks', 'Circle', 'Apple']);
    expect(slices[0]!.company).toBe('Starbucks'); // the rows keep their own order
  });

  it('splits each slice of the inner ring into its Base part, then its Arc part, on a smaller ring', () => {
    const slices = [{ company: 'Apple', invested: 1_000_000n, share: 50, base: 500_000n }, { company: 'Starbucks', invested: 1_000_000n, share: 50, base: 0n }];
    const arcs = [{ offset: 0, length: 196 }, { offset: 200, length: 196 }];
    // Half the scale: every offset and length halves. Apple is half Base, half Arc; Starbucks is all Arc.
    expect(chainArcs(slices, arcs, 0.5)).toEqual([
      { base: { offset: 0, length: 49 }, arc: { offset: 49, length: 49 } },
      { base: { offset: 100, length: 0 }, arc: { offset: 100, length: 98 } }]);
  });

  it('counts Circle Agent Wallet buys on Arc, which record no gas, and leaves out Base and Sepolia buys', () => {
    // Since 24 Nov every buy is a Circle wallet buy with no gas recorded: the donut showed none of them.
    const circle = (company: string, value: string, extra = {}) => decision({ company, pay: { state: 'bought', value, confirmed: true, transaction: '0x2', wallet: 'circle', ...extra } });
    const list = [circle('Starbucks', '1.00'), circle('Apple', '0.50'), circle('NVIDIA', '0.03', { chain: 'base' }),
      decision({ company: 'Tesla', pay: { state: 'bought', value: '0.50', confirmed: true, transaction: '0x3' } })];
    expect(portfolio(list).slices).toEqual([{ company: 'Starbucks', invested: 1_000_000n, share: 67 }, { company: 'Apple', invested: 500_000n, share: 33 }]);
  });

  it('rounds shares to whole percents that add up to 100, largest remainder first', () => {
    // 51.5 / 30.9 / 17.5: rounding each would give 52 + 31 + 18 = 101.
    const uneven = portfolio([decision({ company: 'Apple', pay: bought('0.50') }), decision({ company: 'Tesla', pay: bought('0.30') }), decision({ company: 'NVIDIA', pay: bought('0.17') })]);
    expect(uneven.slices.map(s => [s.company, s.share])).toEqual([['Apple', 52], ['Tesla', 31], ['NVIDIA', 17]]);
    const thirds = portfolio(['Apple', 'NVIDIA', 'Tesla'].map(company => decision({ company, pay: bought('0.10') })));
    expect(thirds.slices.map(s => s.share)).toEqual([34, 33, 33]);
  });
});

describe('shareLabel', () => {
  it('shows a slice that rounds to 0% as <1%, never 0%', () => {
    const tiny = portfolio([decision({ company: 'Apple', pay: bought('50.00') }), decision({ company: 'Tesla', pay: bought('0.10') })]);
    expect(tiny.slices.reduce((n, s) => n + s.share, 0)).toBe(100);
    expect(tiny.slices.map(s => shareLabel(s.share))).toEqual(['100%', '<1%']);
    expect(shareLabel(7)).toBe('7%');
  });
});

describe('donutArcs', () => {
  it('lays slices end to end with a gap between them', () => {
    expect(donutArcs([50, 50], 100, 2)).toEqual([{ length: 48, offset: 0 }, { length: 48, offset: 50 }]);
  });
  it('draws a single slice as a full ring, with no gap', () => {
    expect(donutArcs([100], 100, 2)).toEqual([{ length: 100, offset: 0 }]);
  });
  it('never draws a negative length', () => {
    expect(donutArcs([99, 1, 0], 100, 2)).toEqual([{ length: 97, offset: 0 }, { length: 0, offset: 99 }, { length: 0, offset: 100 }]);
  });
});
