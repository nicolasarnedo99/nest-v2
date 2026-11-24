import { describe, expect, it } from 'vitest';
import { capsFromText, describeRules, formFrom, planSave, runSave, type Budget, type Caps, type Limit } from '../../mobile/lib/circle-rules.js';

// Rows in the shape agent-wallet-mobile read back from Circle on Base mainnet (24 Nov 2026): Circle's default, then custom rules.
const SELLER = '0xF46f48677E11aaE0F3354aa69B2fa10c8fd8DBe8';
const OTHER = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const DEFAULT: Limit = { policyType: 'STABLECOIN_TRANSFER', ruleType: 'TRANSFER_LIMIT', blockchain: 'BASE', perTx: null, daily: null, weekly: null, monthly: '100',
  addresses: [], origin: 'DEFAULT', id: null };
const CAPS: Limit = { ...DEFAULT, perTx: '0.05', daily: '0.5', weekly: '2', monthly: '10', origin: 'CUSTOM', id: 'p-1' };
// Circle stores list addresses lowercased.
const allow = (...addresses: string[]): Limit => ({ policyType: 'CONTRACT_INTERACTION', ruleType: 'CONTRACT_ALLOWLIST', blockchain: 'BASE', perTx: null, daily: null,
  weekly: null, monthly: null, addresses: addresses.map(a => a.toLowerCase()), origin: 'CUSTOM', id: 'p-2' });
const LEFT: Budget = { policyType: 'STABLECOIN_TRANSFER', perTx: null, daily: null, dailyRemaining: null, weekly: null, weeklyRemaining: null, monthly: '100',
  monthlyRemaining: '99.97', origin: 'DEFAULT' };
const WANTED: Caps = { perTx: '0.05', daily: '0.50', weekly: '2.00', monthly: '10.00' };

describe('describeRules: what the slide says is in force', () => {
  it("says Circle's default when there is no custom cap, what is left of it, and that any contract may be called", () => {
    expect(describeRules([DEFAULT], [LEFT], SELLER)).toEqual(["Circle's default: 100 USDC a month", '99.97 of 100 USDC left this month', 'Contract calls: any contract']);
    expect(describeRules([], [], SELLER)).toEqual(["Circle's default: 100 USDC a month", 'Contract calls: any contract']);
  });

  it('lists each custom cap and what is left of each window', () => {
    const budget: Budget = { ...LEFT, perTx: '0.05', daily: '0.5', dailyRemaining: '0.45', weekly: '2', weeklyRemaining: '1.95', monthly: '10', monthlyRemaining: '9.95', origin: 'CUSTOM' };
    expect(describeRules([CAPS], [budget], SELLER)).toEqual(['0.05 USDC per payment', '0.5 USDC per day', '2 USDC per week', '10 USDC per month',
      '0.45 of 0.5 USDC left today', '1.95 of 2 USDC left this week', '9.95 of 10 USDC left this month', 'Contract calls: any contract']);
  });

  // Circle's own amounts are shown as Circle sent them: 0.005 must not read as 0.01.
  it("keeps Circle's amounts as sent, and names only the windows a custom rule caps", () => {
    expect(describeRules([{ ...CAPS, perTx: '0.005', daily: null, weekly: null }], [], SELLER)).toEqual(['0.005 USDC per payment', '10 USDC per month', 'Contract calls: any contract']);
    expect(describeRules([{ ...CAPS, perTx: null, daily: null, weekly: null, monthly: null }], [], SELLER)).toEqual(['No amount cap', 'Contract calls: any contract']);
  });

  it("names Nest's stock seller when the allowlist is exactly it, whatever the case of either address", () => {
    expect(describeRules([DEFAULT, allow(SELLER)], [], SELLER).at(-1)).toBe("Contract calls: only Nest's stock seller");
    expect(describeRules([DEFAULT, allow(SELLER)], [], SELLER.toLowerCase()).at(-1)).toBe("Contract calls: only Nest's stock seller");
  });

  it('shortens the addresses of any other allowlist, and when no seller is configured', () => {
    expect(describeRules([DEFAULT, allow(SELLER, OTHER)], [], SELLER).at(-1)).toBe('Contract calls: only 0xf46f…dbe8, 0x8335…2913');
    expect(describeRules([DEFAULT, allow(OTHER)], [], SELLER).at(-1)).toBe('Contract calls: only 0x8335…2913');
    expect(describeRules([DEFAULT, allow(SELLER)], [], undefined).at(-1)).toBe('Contract calls: only 0xf46f…dbe8');
  });
});

describe('capsFromText: what the owner types', () => {
  const text = (perTx: string, daily: string, weekly: string, monthly: string) => ({ perTx, daily, weekly, monthly });

  it("turns four amounts into Circle's decimals, whole cents", () => {
    expect(capsFromText(text('0.05', '0.5', ' 2 ', '10'))).toEqual({ caps: WANTED });
  });

  it("reads four empty fields as no cap, so Circle's default applies", () => {
    expect(capsFromText(text('', ' ', '', ''))).toEqual({ caps: null });
  });

  it('refuses some caps without the others', () => {
    expect(capsFromText(text('0.05', '', '2', '10'))).toEqual({ error: "Fill in all four caps, or leave all four empty for Circle's default" });
  });

  it('refuses an amount Circle would round or reject, naming the field', () => {
    expect(capsFromText(text('0.005', '0.5', '2', '10'))).toEqual({ error: 'Per payment: enter an amount with at most 2 decimals' });
    expect(capsFromText(text('0.05', '.5', '2', '10'))).toEqual({ error: 'Per day: enter an amount with at most 2 decimals' });
    expect(capsFromText(text('0.05', '0.5', '0', '10'))).toEqual({ error: 'Per week: enter an amount with at most 2 decimals' });
    expect(capsFromText(text('0.05', '0.5', '2', 'ten'))).toEqual({ error: 'Per month: enter an amount with at most 2 decimals' });
  });

  // Compared as amounts: as text, "9.00" sorts after "10.00".
  it('refuses caps that are not per payment ≤ day ≤ week ≤ month, and allows equal ones', () => {
    const order = { error: 'Each cap must be at least the one before: per payment ≤ per day ≤ per week ≤ per month' };
    expect(capsFromText(text('1', '0.5', '2', '10'))).toEqual(order);
    expect(capsFromText(text('0.05', '0.5', '20', '10'))).toEqual(order);
    expect(capsFromText(text('1', '1', '9', '10'))).toEqual({ caps: { perTx: '1.00', daily: '1.00', weekly: '9.00', monthly: '10.00' } });
  });
});

// Saving removes every custom rule first, so the form opens on what Circle has: a Save that changes only the switch keeps the caps.
describe('formFrom: what the owner starts editing', () => {
  it('opens on the custom caps and whether the allowlist is only the seller', () => {
    expect(formFrom([CAPS, allow(SELLER)], SELLER)).toEqual({ text: { perTx: '0.05', daily: '0.5', weekly: '2', monthly: '10' }, seller: true });
    expect(formFrom([{ ...CAPS, weekly: null }, allow(SELLER, OTHER)], SELLER)).toEqual({ text: { perTx: '0.05', daily: '0.5', weekly: '', monthly: '10' }, seller: false });
  });

  it("opens empty on Circle's default, so the placeholders show", () => {
    expect(formFrom([DEFAULT], SELLER)).toEqual({ text: { perTx: '', daily: '', weekly: '', monthly: '' }, seller: false });
  });
});

describe('planSave: the steps, in order', () => {
  it('sets the caps, then the allowlist, with nothing to remove first', () => {
    expect(planSave([DEFAULT], { caps: WANTED, allowlist: [SELLER] })).toEqual([{ kind: 'caps', caps: WANTED }, { kind: 'allowlist', addresses: [SELLER] }]);
    expect(planSave([DEFAULT], { caps: null, allowlist: [SELLER] })).toEqual([{ kind: 'allowlist', addresses: [SELLER] }]);
  });

  // Circle refuses a second custom rule of a kind, so any custom rule goes first, even one of the other kind.
  it('removes the custom rules first when any exists', () => {
    expect(planSave([DEFAULT, allow(SELLER)], { caps: WANTED, allowlist: null })).toEqual([{ kind: 'reset' }, { kind: 'caps', caps: WANTED }]);
    expect(planSave([CAPS, allow(SELLER)], { caps: WANTED, allowlist: [SELLER] }))
      .toEqual([{ kind: 'reset' }, { kind: 'caps', caps: WANTED }, { kind: 'allowlist', addresses: [SELLER] }]);
  });

  it("is only the reset when nothing is wanted, and nothing when Circle's default is already in force", () => {
    expect(planSave([CAPS], { caps: null, allowlist: null })).toEqual([{ kind: 'reset' }]);
    expect(planSave([DEFAULT], { caps: null, allowlist: null })).toEqual([]);
  });
});

describe('runSave: applying the steps', () => {
  // A stand-in for agent-wallet-mobile's limits: records each call, and fails the one named in `fail` the way the package does.
  const fake = (fail?: 'reset' | 'set' | 'setList') => {
    const calls: unknown[][] = [];
    const run = (name: 'reset' | 'set' | 'setList') => async (...args: unknown[]) => {
      calls.push([name, ...args]);
      if (name === fail) throw Object.assign(new Error('A custom rule of this kind is already set: call limits.reset() first'), { code: 'invalid_input' });
    };
    return { calls, rules: { reset: run('reset'), set: run('set'), setList: run('setList') } };
  };
  const steps = planSave([CAPS], { caps: WANTED, allowlist: [SELLER] });

  it('runs each step in order and says what each did', async () => {
    const { calls, rules } = fake();
    expect(await runSave(steps, rules)).toEqual({ saved: true, lines: ['Removed the custom rules', 'Set the caps', 'Set the allowlist'] });
    expect(calls).toEqual([['reset'], ['set', WANTED], ['setList', 'contract-allowlist', [SELLER]]]);
  });

  it("stops at the first refusal, shows Circle's error on its own line, and never says the rest was saved", async () => {
    const { calls, rules } = fake('set');
    expect(await runSave(steps, rules)).toEqual({ saved: false, lines: ['Removed the custom rules',
      'Could not set the caps (invalid_input): A custom rule of this kind is already set: call limits.reset() first', 'Not tried: set the allowlist'] });
    expect(calls.map(call => call[0])).toEqual(['reset', 'set']);
  });

  it('shows a failed reset as such, and tries nothing after it', async () => {
    const { calls, rules } = fake('reset');
    expect((await runSave(steps, rules)).lines).toEqual(['Could not remove the custom rules (invalid_input): A custom rule of this kind is already set: call limits.reset() first',
      'Not tried: set the caps', 'Not tried: set the allowlist']);
    expect(calls).toEqual([['reset']]);
  });

  it('says so when there is nothing to change', async () => {
    const { calls, rules } = fake();
    expect(await runSave([], rules)).toEqual({ saved: true, lines: ['Nothing to change'] });
    expect(calls).toEqual([]);
  });
});
