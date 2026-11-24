// Circle's rules on the Base wallet (agent-wallet-mobile's `limits`), as Setup's slide 2.A and Settings read and change them. Circle has
// them on Base mainnet only. Its amount caps cover stablecoin transfers and signed payments; contract calls only through the allowlist.
import type { Budget, Limit } from 'agent-wallet-mobile';
import { limitFromText, limitText } from './settings';
import { short } from './steps';

export type { Budget, Limit };
export type Caps = { perTx: string; daily: string; weekly: string; monthly: string };
// Each cap, its name, and the amount suggested as its placeholder.
export const WINDOWS = [['perTx', 'Per payment', '0.05'], ['daily', 'Per day', '0.50'], ['weekly', 'Per week', '2.00'], ['monthly', 'Per month', '10.00']] as const;
const SHOWN = { perTx: 'per payment', daily: 'per day', weekly: 'per week', monthly: 'per month' } as const;
const LEFT = [['daily', 'dailyRemaining', 'today'], ['weekly', 'weeklyRemaining', 'this week'], ['monthly', 'monthlyRemaining', 'this month']] as const;

const customCaps = (limits: Limit[]) => limits.find(row => row.ruleType === 'TRANSFER_LIMIT' && row.origin === 'CUSTOM');
const allowed = (limits: Limit[]) => limits.filter(row => row.ruleType === 'CONTRACT_ALLOWLIST').flatMap(row => row.addresses);
// The allowlist holds Nest's Base seller and nothing else.
export const onlySeller = (limits: Limit[], seller?: string) => {
  const list = allowed(limits);
  return !!seller && list.length === 1 && list[0]!.toLowerCase() === seller.toLowerCase();
};

// Plain lines: the caps in force (Circle's amounts as sent), what is left of each window, then which contracts the agent may call.
export function describeRules(limits: Limit[], budget: Budget[], seller?: string): string[] {
  const custom = customCaps(limits);
  const caps = custom ? WINDOWS.flatMap(([key]) => (custom[key] ? [`${custom[key]} USDC ${SHOWN[key]}`] : [])) : ["Circle's default: 100 USDC a month"];
  const left = budget.flatMap(row => LEFT.flatMap(([cap, remaining, when]) => (row[cap] && row[remaining] ? [`${row[remaining]} of ${row[cap]} USDC left ${when}`] : [])));
  const list = allowed(limits);
  const calls = !list.length ? 'any contract' : onlySeller(limits, seller) ? "only Nest's stock seller" : `only ${list.map(short).join(', ')}`;
  return [...(caps.length ? caps : ['No amount cap']), ...left, `Contract calls: ${calls}`];
}

// The owner's form opens on what Circle has, since saving replaces every custom rule: its caps (empty on Circle's default) and the switch.
export function formFrom(limits: Limit[], seller?: string): { text: Caps; seller: boolean } {
  const custom = customCaps(limits);
  const [perTx, daily, weekly, monthly] = WINDOWS.map(([key]) => custom?.[key] ?? '') as [string, string, string, string];
  return { text: { perTx, daily, weekly, monthly }, seller: onlySeller(limits, seller) };
}

// The four fields as Circle's decimals, whole cents (settings.ts limitFromText), or null when all four are empty: Circle's default then.
export function capsFromText(text: Caps): { caps: Caps | null } | { error: string } {
  if (WINDOWS.every(([key]) => !text[key].trim())) return { caps: null };
  if (WINDOWS.some(([key]) => !text[key].trim())) return { error: "Fill in all four caps, or leave all four empty for Circle's default" };
  const micro: bigint[] = [];
  for (const [key, label] of WINDOWS) {
    const value = limitFromText(text[key]);
    if (value === null) return { error: `${label}: enter an amount with at most 2 decimals` };
    micro.push(BigInt(value));
  }
  if (micro.some((value, i) => i > 0 && value < micro[i - 1]!)) return { error: 'Each cap must be at least the one before: per payment ≤ per day ≤ per week ≤ per month' };
  const [perTx, daily, weekly, monthly] = micro.map(limitText) as [string, string, string, string];
  return { caps: { perTx, daily, weekly, monthly } };
}

export type Step = { kind: 'reset' } | { kind: 'caps'; caps: Caps } | { kind: 'allowlist'; addresses: string[] };
// Circle refuses a second custom rule of a kind, so every custom rule is removed first; then what is wanted is set again.
export function planSave(current: Limit[], wanted: { caps: Caps | null; allowlist: string[] | null }): Step[] {
  return [...(current.some(row => row.origin === 'CUSTOM') ? [{ kind: 'reset' as const }] : []), ...(wanted.caps ? [{ kind: 'caps' as const, caps: wanted.caps }] : []),
    ...(wanted.allowlist ? [{ kind: 'allowlist' as const, addresses: wanted.allowlist }] : [])];
}

type Rules = { reset(): Promise<void>; set(caps: Caps): Promise<void>; setList(rule: 'contract-allowlist', addresses: string[]): Promise<void> };
const DOING = { reset: ['Removed the custom rules', 'remove the custom rules'], caps: ['Set the caps', 'set the caps'], allowlist: ['Set the allowlist', 'set the allowlist'] } as const;
// One line per step. The first refusal stops the save: its line carries Circle's error, and the steps after it say they were not tried.
export async function runSave(steps: Step[], rules: Rules): Promise<{ saved: boolean; lines: string[] }> {
  if (!steps.length) return { saved: true, lines: ['Nothing to change'] };
  const lines: string[] = [];
  let failed = false;
  for (const step of steps) {
    const [done, doing] = DOING[step.kind];
    if (failed) { lines.push(`Not tried: ${doing}`); continue; }
    try {
      await (step.kind === 'reset' ? rules.reset() : step.kind === 'caps' ? rules.set(step.caps) : rules.setList('contract-allowlist', step.addresses));
      lines.push(done);
    } catch (error) {
      failed = true;
      const code = (error as { code?: unknown }).code;
      lines.push(`Could not ${doing}${typeof code === 'string' ? ` (${code})` : ''}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { saved: !failed, lines };
}
