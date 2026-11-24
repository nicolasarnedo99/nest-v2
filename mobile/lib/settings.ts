// Which on-device model reads Chat; merchant decisions use EmbeddingGemma and code. The adapter was trained on Qwen3.5 2B, so it is
// attached to the tuned option and never to the other. `sdk` is the name of the
// QVAC constant; App.tsx maps it to the SDK export. Scores are requests read fully right on the fresh blind chat set (tasks/chat-adapter-retrain.md).
export const MODELS = [
  { id: 'qwen3.5-2b-tuned', name: 'Qwen 3.5 2B, fine-tuned to read shopping and payment requests', label: 'Qwen3.5 2B, fine-tuned', sdk: 'QWEN3_5_2B_MULTIMODAL_Q4_K_M', adapter: true, score: '74/88', download: '1.3 GB' },
  { id: 'qwen3.5-2b', name: 'Qwen3.5 2B, as it comes', label: 'Qwen3.5 2B, as it comes', sdk: 'QWEN3_5_2B_MULTIMODAL_Q4_K_M', adapter: false, score: '52/88', download: '1.3 GB' },
  // From the QVAC catalog, never measured on Nest's blind set; sizes are the catalog's expected file sizes.
  { id: 'qwen3.5-0.8b', name: 'Qwen3.5 0.8B', label: 'Qwen3.5 0.8B', sdk: 'QWEN3_5_0_8B_MULTIMODAL_Q4_K_M', adapter: false, download: '0.5 GB' },
  { id: 'llama3.2-1b', name: 'Llama 3.2 1B', label: 'Llama 3.2 1B', sdk: 'LLAMA_3_2_1B_INST_Q4_0', adapter: false, download: '0.8 GB' },
  { id: 'gemma4-e2b', name: 'Gemma 4 E2B', label: 'Gemma 4 E2B', sdk: 'GEMMA4_2B_MULTIMODAL_Q4_K_M', adapter: false, download: '3.5 GB' },
] as const;
// The fine-tuned 1.7B is gone (its adapter is no longer bundled); a file that chose it gets the fine-tuned 2B.
const RENAMED: Record<string, string> = { 'qwen3-1.7b-tuned': 'qwen3.5-2b-tuned' };
export type ModelId = typeof MODELS[number]['id'];
export const DEFAULT_MODEL: ModelId = MODELS[0].id;

// The smallest stock buy the phone makes: the seller has no minimum and its shares carry 18 decimals, so a cent still mints shares.
// The Mac pipeline in server/ keeps its own 0.10 (MINIMUM_BUY).
export const SMALLEST_BUY = 10_000n; // 0.01 USDC

// The share of each purchase that is invested, in whole percent from 0 (off) to 100. The two limits are optional, absent means no
// limit, and are micro-units as digits: `maxBuy` caps one stock buy, `maxOrder` caps one chat order.
// `maxDay` is the chat agent's daily budget (orders and lookups); absent is DEFAULT_MAX_DAY, never no limit.
// `pick` is what a purchase invests in; absent is the leader. Only the leader is built: the others are chosen and saved, and buy like it.
// `receipts` is who reads receipt photos; absent is delegated inference to your own MacBook, the one built. Paid inference is
// chosen and saved, and reads on your MacBook too (demo); off turns receipt reading off.
// `buyOnBase` sends stock buys to the Base seller on Base mainnet, in real USDC; absent is off (Arc testnet). Only `true` turns it on.
// `alwaysFind` buys the biggest holding when an entry finds no company the seller lists; absent is off. Only `true` turns it on.
export type Strategies = { share: number; maxBuy?: string; maxOrder?: string; maxDay?: string; pick?: Exclude<PickId, 'leader'>; receipts?: Exclude<ReaderId, 'own'>;
  buyOnBase?: true; alwaysFind?: true };
export const READERS = [
  { id: 'paid', name: 'Paid inference', detail: 'Pay someone to read them for you, per receipt over x402 (demo: your MacBook)' },
  { id: 'own', name: 'Delegated inference', detail: 'Run your own model, on the cloud or your computer (today: QVAC OCR on your MacBook)' },
  { id: 'off', name: 'Off', detail: 'Receipts are not read' },
] as const;
export type ReaderId = typeof READERS[number]['id'];
export const PICKS = [
  { id: 'leader', name: 'Leader', detail: 'The company you paid, or the leader of its category' },
  { id: 'index', name: 'Index fund', detail: 'S&P 500 or Nasdaq-100, as a tokenized ETF' },
  { id: 'grower', name: 'Top grower', detail: "The category's biggest grower this year" },
  { id: 'custom', name: 'Custom', detail: 'Companies you pick' },
] as const;
export type PickId = typeof PICKS[number]['id'];
export const DEFAULT_STRATEGIES: Strategies = { share: 10 };
export const DEFAULT_MAX_DAY = 50_000_000n; // 50 USDC
export const agentBudget = (strategies: Strategies) => (strategies.maxDay === undefined ? DEFAULT_MAX_DAY : BigInt(strategies.maxDay));
export type Settings = { model: ModelId; strategies: Strategies; onboarded: boolean; problem?: string };

// A limit as the user types it ("1.50"): micro-units as digits, null when it is not a positive amount of at most two decimals or is under `least`.
export function limitFromText(text: string, least = 0n): string | null {
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(text.trim())) return null;
  const [whole, cents = ''] = text.trim().split('.');
  const micro = BigInt(whole!) * 1_000_000n + BigInt(cents.padEnd(2, '0')) * 10_000n;
  return micro > 0n && micro >= least ? micro.toString() : null;
}
export const limitText = (micro: bigint) => (Number(micro) / 1e6).toFixed(2);
// shortcut: a corrupt limit reads as no limit (fails open); only the app writes this file, so change it to refuse the file if anything else can ever write it.
// Absent or null is no limit; anything else must be a valid limit, or the whole value is unreadable.
const readLimit = (value: unknown, least: bigint): string | undefined | 'bad' =>
  value === undefined || value === null ? undefined : typeof value === 'string' && /^\d+$/.test(value) && BigInt(value) % 10_000n === 0n
    && limitFromText(limitText(BigInt(value)), least) === value ? value : 'bad';

// A missing file is the default. An unusable one is also the default, but says so in `problem`.
// A file from before strategies existed has none, which means the default (10%). The old on/off strategies read as
// 10% when invest or round-up was on, and 0% when both were off.
export function parseSettings(text: string | null): Settings {
  if (text === null) return { model: DEFAULT_MODEL, strategies: DEFAULT_STRATEGIES, onboarded: false };
  let saved: unknown;
  try { saved = JSON.parse(text); } catch { saved = null; }
  const file = saved as { model?: unknown; strategies?: Partial<Record<keyof Strategies, unknown>>; onboarded?: unknown } | null;
  const model = MODELS.find(m => m.id === (RENAMED[file?.model as string] ?? file?.model));
  if (!model) return { model: DEFAULT_MODEL, strategies: DEFAULT_STRATEGIES, onboarded: false, problem: `The settings file was unreadable, using ${MODELS[0].label}` };
  const onboarded = typeof file?.onboarded === 'boolean' ? file.onboarded : true;
  if (file?.strategies === undefined) return { model: model.id, strategies: DEFAULT_STRATEGIES, onboarded };
  const fields = (file.strategies ?? {}) as Record<string, unknown>;
  const { share, invest, roundUp } = fields;
  const maxBuy = readLimit(fields.maxBuy, SMALLEST_BUY), maxOrder = readLimit(fields.maxOrder, 0n), maxDay = readLimit(fields.maxDay, 0n);
  const pick = PICKS.find(p => p.id !== 'leader' && p.id === fields.pick)?.id as Strategies['pick']; // an unknown one reads as the leader
  const receipts = READERS.find(r => r.id !== 'own' && r.id === fields.receipts)?.id as Strategies['receipts']; // unknown reads as your own computer
  const limits = { ...(typeof maxBuy === 'string' && maxBuy !== 'bad' ? { maxBuy } : {}), ...(typeof maxOrder === 'string' && maxOrder !== 'bad' ? { maxOrder } : {}),
    ...(typeof maxDay === 'string' && maxDay !== 'bad' ? { maxDay } : {}),
    ...(pick ? { pick } : {}), ...(receipts ? { receipts } : {}), ...(fields.buyOnBase === true ? { buyOnBase: true as const } : {}),
    ...(fields.alwaysFind === true ? { alwaysFind: true as const } : {}) };
  const limitProblem = maxBuy === 'bad' || maxOrder === 'bad' || maxDay === 'bad' ? 'A limit was unreadable in the settings file, using no limit (the default for the agent budget)' : undefined;
  const withProblem = (problem: string | undefined) => (problem ? { problem } : {});
  if (typeof share === 'number' && Number.isInteger(share) && share >= 0 && share <= 100) return { model: model.id, strategies: { share, ...limits }, onboarded, ...withProblem(limitProblem) };
  if (share === undefined && typeof invest === 'boolean' && typeof roundUp === 'boolean') return { model: model.id, strategies: { share: invest || roundUp ? 10 : 0, ...limits }, onboarded, ...withProblem(limitProblem) };
  return { model: model.id, strategies: { ...DEFAULT_STRATEGIES, ...limits }, onboarded, problem: 'How much to invest was unreadable in the settings file, using 10%' };
}

// An install from before setup existed wrote settings.json only on a model or strategy change,
// so a missing file next to an activity log or a spend file means it is already set up.
export function onboardedFor(settingsText: string | null, hasOtherFiles: boolean): boolean {
  return settingsText === null ? hasOtherFiles : parseSettings(settingsText).onboarded;
}

// The share slider sticks to whole steps of 5%, from 0 to 100, so a drag lands on 20%, never on 7%.
export const SHARE_STEP = 5;
export const snapShare = (v: number) => Math.min(100, Math.max(0, Math.round(v / SHARE_STEP) * SHARE_STEP));
