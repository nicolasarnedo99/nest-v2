// Where an entry is in its run: decide on the phone, look up the merchant (only when the model said none), then buy.
// Drives the step bar in the entry sheet, so you can see which step the agent is on while it works.
import { parseAmount } from '../../server/money';
import { formatUnits } from 'viem';
import { INDEX_SHARE, buyChain, buyFailed, money, orderToken, shown } from './holdings';
import { ALWAYS_FIND, investedIn, showExplanation } from './bought';
import type { Entry, InvestTarget, Order, Pay, WouldPay } from './log';

export type StepState = 'done' | 'active' | 'pending' | 'failed' | 'skipped';
export type Steps = { decide: StepState; lookup: StepState; buy: StepState };

export function steps(entry: Entry): Steps {
  if ('order' in entry) return { decide: 'skipped', lookup: 'skipped', buy: entry.order.error !== undefined ? 'failed' : entry.order.state === 'done' ? 'done' : 'active' };
  if ('error' in entry) return { decide: 'failed', lookup: 'skipped', buy: 'skipped' };
  if ('received' in entry) return { decide: 'done', lookup: 'skipped', buy: 'skipped' };
  const { lookup, pay } = entry;
  const lookupState: StepState = entry.company !== null ? 'skipped'
    : !lookup ? (pay ? 'skipped' : 'active')
    : lookup.error !== undefined ? (lookup.error.startsWith('Not looked up') ? 'skipped' : 'failed')
    : lookup.state === 'done' ? 'done' : 'active';
  const buy: StepState = pay
    ? pay.error !== undefined ? (pay.error.startsWith('Nothing bought') ? 'skipped' : 'failed')
      : pay.state === 'bought' ? (pay.confirmed === false ? 'failed' : 'done') : 'active'
    : lookupState === 'active' ? 'pending'
    : lookupState === 'failed' || lookupState === 'skipped' && entry.company === null ? 'skipped'
    : 'active'; // decided or looked up, not yet signing: matching a category or about to buy
  return { decide: 'done', lookup: lookupState, buy };
}

// The x402 exchange of an order, from what the entry recorded: the 402 the seller sent, the signature on this phone, the settlement.
// Then the invest after it, a buy paying its own gas in USDC, when the entry recorded its target (older entries did not).
export type PayStep = { key: 'asked' | 'signed' | 'settled' | 'invested'; state: StepState; text: string; transaction?: string };
// What the Chat sheet and the entry sheet show for an order: the order and, once it settles, its invest.
export type Paying = { order: Order; invest?: InvestTarget; pay?: Pay };

const NETWORKS: Record<string, string> = { 'eip155:11155111': 'Sepolia', 'eip155:42161': 'Arbitrum', 'eip155:8453': 'Base', 'eip155:5042002': 'Arc testnet' };
// The tokens a Bitrefill would-pay line can name, by address in lower case: what Bitrefill asked on Base (v2) and on Arbitrum (v1).
const TOKENS: Record<string, string> = { '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': 'USDC', '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9': 'USD₮0' };
export const short = (address: string) => (address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address);

export function paySteps(order: Order, invest?: InvestTarget, pay?: Pay): PayStep[] {
  const done = order.state === 'done';
  const failed = order.error !== undefined;
  const signed = order.signed === true || done; // an older finished entry has no marker, but was signed
  const asked = order.payTo !== undefined || signed;
  const seller = order.seller === 'bitrefill' ? 'the Bitrefill mirror' : 'the Nest demo shop';
  const terms = order.payTo === undefined ? ''
    : ` to ${short(order.payTo)} on ${NETWORKS[order.network ?? ''] ?? order.network ?? 'an unrecorded network'}${order.scheme ? ` (scheme ${order.scheme})` : ''}`;
  const x402: PayStep[] = [
    { key: 'asked', state: asked ? 'done' : failed ? 'failed' : 'active',
      text: asked ? `Asked ${seller} → 402 Payment Required: ${money(BigInt(order.amount))} ${orderToken(order)}${terms}`
        : failed ? `Asked ${seller} → no payment terms recorded` : `Asking ${seller}…` },
    { key: 'signed', state: signed ? 'done' : failed ? (asked ? 'failed' : 'skipped') : asked ? 'active' : 'pending',
      text: signed ? 'Signed an EIP-3009 authorisation on this phone' : 'Sign an EIP-3009 authorisation on this phone' }, // never past tense before it happened
    { key: 'settled', state: done ? 'done' : failed ? (signed ? 'failed' : 'skipped') : signed ? 'active' : 'pending',
      text: done ? "Settled by the seller's facilitator" : "Settlement by the seller's facilitator", ...(order.transaction ? { transaction: order.transaction } : {}) },
  ];
  return invest ? [...x402, investStep(order, invest, pay)] : x402;
}

function investStep(order: Order, { company, reason, of }: InvestTarget, pay?: Pay): PayStep {
  const target = pay?.alwaysFind ? `${pay.alwaysFind.company} (${ALWAYS_FIND})`
    : of === company ? company : `${company} (${reason} of ${of})`; // "Apple", not "Apple (owner of Apple)"
  let value = '';
  try { if (pay?.value !== undefined) value = `${money(parseAmount(pay.value))} `; } catch { /* an unreadable amount is left out */ }
  const step = (state: StepState, text: string): PayStep => ({ key: 'invested', state, text, ...(pay?.transaction ? { transaction: pay.transaction } : {}) });
  if (order.error !== undefined) return step('skipped', `Invest in ${target} · not run, the order did not settle`);
  if (order.state !== 'done') return step('pending', `Invest in ${target}`);
  if (!pay) return step('active', `Investing in ${target}…`);
  if (pay.error?.startsWith('Nothing bought')) return step('skipped', pay.error);
  if (pay.error !== undefined) return step('failed', `Invest in ${target} failed: ${pay.error}`);
  if (pay.state === 'bought') return pay.confirmed ? step('done', (pay.chain === 'base' && trade(pay) ? [`Invested ${value}in ${target}: ${trade(pay)}, ${INDEX_SHARE}`]
      : pay.chain === 'base' ? [`Invested ${value}in ${target}, ${INDEX_SHARE}`, priceNote(pay)]
      : [`Invested ${value}in ${target}`, gasNote(pay, 'gasless buy')]).filter(Boolean).join(' · '))
    : step('failed', `Invest in ${target} failed on ${buyChain(pay)}`);
  return step('active', `Investing ${value}in ${target}…`);
}

// The price a buy on Base was bought at, as the seller's PricedAt log said: Chainlink's and which feed, or Pyth's.
const utc = (seconds: number) => new Date(seconds * 1000).toISOString().slice(11, 19);
const FEEDS = { market: 'market feed', '24/7': '24/7 feed' } as const;
// "AAPL trading at 350.49 USD · bought 0.000143 AAPL": Chainlink's price and what the buy minted, or null on a record without them.
const trade = ({ chainlink: c }: Pay) => c?.shares !== undefined && c.ticker
  ? `${c.ticker} trading at ${Number(c.price).toFixed(2)} USD · bought ${parseFloat(Number(c.shares).toPrecision(3))} ${c.ticker}` : null;
const chainlinkNote = (c: NonNullable<Pay['chainlink']>) =>
  `Chainlink ${c.session === 'other' ? `feed ${short(c.feed)} (not in its listing)` : c.session} price, updated ${utc(c.updatedAt)} UTC`;
const priceNote = ({ chainlink: c, pricedAt: p }: Pay) =>
  c ? `Chainlink: ${c.price} USD a share, ${c.session === 'other' ? `feed ${short(c.feed)} (not in its listing)` : FEEDS[c.session]}, updated ${utc(c.updatedAt)} UTC`
  : p ? `Pyth: ${p.price} USD a share at ${utc(p.publishTime)} UTC` : 'price not read back';

// What a buy paid for gas: on Arc the wallet pays it in USDC (18 decimals); a Sepolia buy (a UserOperation) was sponsored.
export const gasNote = (pay: Pay, sponsored: string) => pay.gas ? `Gas ${Number(formatUnits(BigInt(pay.gas), 18)).toFixed(4)} USDC` : pay.userOperation ? sponsored : '';

// An order's story for the entry sheet, in the same timeline as a card decision: found, paid, invested. The x402 detail stays in
// the Chat sheet that shows it live; here each step is one headline and one muted line.
export function orderTimeline({ order, invest, pay }: Paying): TimelineStep[] {
  const price = `${money(BigInt(order.amount))} ${orderToken(order)}`;
  const checked = order.checkedAt ? `, checked ${order.checkedAt.slice(0, 10)}` : '';
  const found: TimelineStep = order.seller === 'bitrefill'
    ? { key: 'found', state: 'done', title: 'Found on Bitrefill', detail: `${order.packageValue} · ${order.priceUsd} USD${checked}` }
    : { key: 'found', state: 'done', title: order.source === 'sample' ? 'Sample product' : 'Found on Amazon.ae', detail: `AED ${order.priceAed}${order.source === 'sample' ? '' : checked}` };
  // On Arc Circle's facilitator settles; the ERC-8004 agent number is a Sepolia record, true only of orders paid there before the move
  const settled = orderToken(order) === 'USDC' ? ' · Circle facilitator' : order.agent ? ` · agent #${order.agent}` : '';
  const via = `x402${settled} · signed on this phone`;
  const paid: TimelineStep = order.error !== undefined ? { key: 'paid', state: 'failed', title: order.error, detail: via }
    : order.state === 'done' ? { key: 'paid', state: 'done', title: `Paid ${price}`, detail: via, ...(order.transaction ? { transaction: order.transaction } : {}) }
    : { key: 'paid', state: 'active', title: `Paying ${price}`, detail: order.signed ? "signed, waiting for the seller's settlement" : 'asking the seller' };
  if (!invest) return [found, paid];
  const step = investStep(order, invest, pay);
  const [title, detail = ''] = step.text.split(' · ');
  return [found, paid, { key: 'invested', state: step.state, title: title!, detail, ...(step.transaction ? { transaction: step.transaction } : {}) }];
}

// What Bitrefill's own invoice would ask, as recorded by the mirror. Never paid.
export const wouldPayLine = (w: WouldPay) =>
  `On ${NETWORKS[w.network] ?? w.network} this would be paid to ${w.seller} (${short(w.payTo)}) in ${TOKENS[w.asset.toLowerCase()] ?? short(w.asset)}`;

// The entry sheet's story of a card decision, top to bottom: decide, pay the lookup, the owner, the category, buy.
// One headline and one muted detail per step; a step that never ran is left out, so nothing is said twice.
export type TimelineStep = { key: 'decide' | 'lookup' | 'owner' | 'category' | 'find' | 'buy' | 'found' | 'paid' | 'invested'; state: StepState; title: string; detail: string; transaction?: string };
type Decided = Exclude<Entry, { order: Order }>;

export function timeline(entry: Decided): TimelineStep[] {
  if ('error' in entry) return [{ key: 'decide', state: 'failed', title: entry.error, detail: entry.model }];
  if ('received' in entry) return [{ key: 'decide', state: 'done', title: entry.merchant, detail: 'Test funds on Arc testnet' }];
  const at = steps(entry);
  const { lookup, category, pay } = entry;
  const tx = (transaction?: string) => (transaction ? { transaction } : {});
  // A placement's explanation is code's own reason, so it always shows; the 2B's guess (older entries) hides once the lookup named the operator.
  const decideDetail = entry.placement
    ? [entry.explanation, 'S&P 500 brand table on this phone', `${entry.seconds.toFixed(2)} s`]
    : [showExplanation(lookup) ? `“${entry.explanation}”` : '', `${entry.seconds.toFixed(2)} s`, entry.model];
  const out: TimelineStep[] = [{ key: 'decide', state: 'done', title: entry.company ?? 'No listed company', detail: decideDetail.filter(Boolean).join(' · ') }];

  if (at.lookup !== 'skipped' || lookup?.error !== undefined) {
    // a paid lookup was settled on Arc by Circle's facilitator; entries before the source was recorded were all demo data
    const source = `x402 · ${lookup?.state === 'done' && lookup.error === undefined ? 'Circle facilitator · ' : ''}${lookup?.wallet === 'circle' ? 'Circle Agent Wallet · ' : ''}${lookup?.source ?? 'demo data'}`;
    out.push(lookup?.error !== undefined ? { key: 'lookup', state: at.lookup, title: lookup.error, detail: source }
      : lookup?.state === 'done' ? { key: 'lookup', state: 'done', title: `Paid the lookup · ${lookup.fee ?? '0.01'} USDC`, detail: source, ...tx(lookup.transaction) }
      : { key: 'lookup', state: 'active', title: 'Paying the lookup · 0.01 USDC', detail: source });
  }
  if (lookup?.state === 'done' && lookup.error === undefined) {
    out.push(lookup.listedParent
      ? { key: 'owner', state: 'done', title: `Owned by ${lookup.listedParent}`, detail: `operated by ${lookup.operator || entry.merchant} · S&P 500` }
      : { key: 'owner', state: 'done', title: 'Not a listed company', detail: lookup.operator ? `operated by ${lookup.operator}` : 'unknown to the lookup' });
  }
  if (category) out.push({ key: 'category', state: 'done', title: `${category.name} → its leader, ${category.leader}`, detail: `matched on this phone · score ${category.score.toFixed(2)}` });
  if (pay?.alwaysFind) out.push({ key: 'find', state: 'done', title: `${ALWAYS_FIND}, ${pay.alwaysFind.company}`, detail: pay.alwaysFind.instead });

  const [company] = investedIn(entry);
  const value = pay?.value !== undefined ? shown(pay.value) : '';
  const of = company ? `${value ? `${value} of ` : ''}${company}` : value;
  if (pay?.error !== undefined) out.push(pay.error.startsWith('Nothing bought') ? { key: 'buy', state: 'skipped', title: pay.error, detail: '' }
    : { key: 'buy', state: 'failed', title: company ? `Buying ${company} failed` : 'The buy failed', detail: pay.error });
  else if (pay?.state === 'bought') out.push(pay.confirmed === false
    ? { key: 'buy', state: 'failed', title: buyFailed(pay), detail: `${company ?? entry.merchant} · reverted`, ...tx(pay.transaction) }
    : pay.chain === 'base' && trade(pay) ? { key: 'buy', state: 'done', title: `${trade(pay)} for ${value} USDC`,
      detail: [`A${INDEX_SHARE.slice(1)}`, chainlinkNote(pay.chainlink!), 'Base mainnet, real USDC', 'Circle Agent Wallet, approved on this phone'].join(' · '), ...tx(pay.transaction) }
    : pay.chain === 'base' ? { key: 'buy', state: 'done', title: `Bought ${of}, ${INDEX_SHARE}`,
      detail: ['Base mainnet, real USDC', priceNote(pay), 'Circle Agent Wallet, approved on this phone'].join(' · '), ...tx(pay.transaction) }
    : { key: 'buy', state: 'done', title: `Bought ${of}`, detail: (pay.wallet === 'circle' ? ['Circle Agent Wallet, approved on this phone', 'gas sponsored by Circle']
      : ['signed on this phone', gasNote(pay, 'gas paid by the paymaster')]).filter(Boolean).join(' · '), ...tx(pay.transaction) });
  else if (pay) out.push({ key: 'buy', state: 'active', title: `Buying ${of}`, detail: WAITING[pay.state] });
  else if (at.buy === 'active') out.push({ key: 'buy', state: 'active', title: company ? `Buying ${company}` : 'Buying', detail: 'about to sign on this phone' });
  else if (at.buy === 'pending') out.push({ key: 'buy', state: 'pending', title: 'Buy', detail: '' });
  return out;
}

const WAITING = { signing: 'signing on this phone', sending: 'sending, gas paid in USDC', mining: 'waiting for Arc testnet to include it', bought: '' } as const;
