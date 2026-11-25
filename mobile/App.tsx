// Turtle on the phone, step 1: a card line gets an S&P 500 company or none, decided on
// this device. Code reads the line, EmbeddingGemma (run through Tether's QVAC SDK) finds
// the closest rows of the shipped brand table, and code picks (lib/merchant.ts).
// The owner picks which Qwen3.5 2B reads Chat: with the fine-tuned adapter, or as it comes.
// When the company is listed on the seller, the phone builds the order and checks it against the per-buy limits;
// the Circle Agent Wallet signs it and sends the buy on Arc testnet through Circle, which pays the gas.
// When the phone places nothing, it pays 0.01 over x402 for a merchant
// lookup, and buys the same way if the lookup finds a parent the seller lists.
// Card taps noted in the background by the "Note Payment" Shortcuts action
// wait in a queue and are decided here, one by one, when the app is open.
// The chat, Nest's one screen, reads a request with the same model into a demo shop search and a Bitrefill search; only Buy, then Confirm, pays.
// It also reads "I paid 45 AED at Careem", which after Confirm is decided like a card tap: in-app Apple Pay never fires the Wallet automation.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, KeyboardAvoidingView, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Asset } from 'expo-asset';
import { completion, embed, getSystemResources, loadModel, transcribe, unloadModel, EMBEDDINGGEMMA_300M_Q4_0, GEMMA4_2B_MULTIMODAL_Q4_K_M, LLAMA_3_2_1B_INST_Q4_0, QWEN3_5_0_8B_MULTIMODAL_Q4_K_M, QWEN3_5_2B_MULTIMODAL_Q4_K_M, WHISPER_EN_TINY_Q8_0 } from '@qvac/sdk';
import adapterAsset from './assets/turtle-adapter.gguf';
import brandsEmbAsset from './assets/brands.emb';
import config from './turtle.config.json';
import { File, Paths } from 'expo-file-system';
import { baseChainOf, checkOrder } from './lib/pay';
import { buildOrder, buyCall, onSeller, shortfall, boughtAlready, buyErrorText } from './lib/order';
import { brandIndex, explain, placeMerchant, type BrandIndex, type BrandTable } from './lib/merchant';
import { MAX_FEE, agentLeft, spend, spentToday, type Store } from './lib/budget';
import { parseLog, receivedEntry, record, unsettledBuy, type AlwaysFind, type CategoryPick, type Entry, type InvestTarget, type Lookup, type Order, type Pay } from './lib/log';
import { LookupFailed, OrderFailed, chainTerms, paidLookup, paidOrder, type Requirement } from './lib/x402';
import { CircleWalletCard, agents, useCircleWallet } from './screens/CircleWallet';
import { CircleRules } from './screens/CircleRules';
import { recovering } from './lib/embedder';
import { NETWORKS } from 'agent-wallet-mobile';
import { paidDiscovery } from './lib/agentres';
import { orderUrl, type ShopQuote } from './lib/shop';
import { mirrorOrderUrl, packageLabel, paidMirrorOrder, type MirrorQuote } from './lib/mirror';
import { BitrefillSession } from './lib/bitrefill';
import { CHAT_SYSTEM, chatResponseFormat, honest, parseIntent, type Intent } from './lib/chat';
import { arcEndpoint, resolveAgent } from './lib/registry';
import { retryBusy } from './lib/rpc';
import { formatMicro, parseAmount } from '../server/money';
import { MODELS, agentBudget, onboardedFor, parseSettings, type ModelId, type PickId, type Strategies, type ReaderId } from './lib/settings';
import { amountFor, amountForOrder } from './lib/strategy';
import { investedIn } from './lib/bought';
import { tapFromIntent } from './lib/tap';
import { removePendingInvocationAsync, useAppIntents, type AppIntentInvocation } from 'expo-app-intents';
import { createPublicClient, erc20Abi, fallback, http, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { arcTestnet, base as baseMainnet, sepolia } from 'viem/chains';
import { color } from './ui/theme';
import { Sheet } from './ui/kit';
import { Header } from './screens/Header';
import { Page, Pages } from './screens/Pages';
import { Splash } from './screens/Splash';
import { TourHint } from './screens/Tour';
import { TOUR, nextTourStep } from './lib/tour';
// How long each hint waits before it shows, in ms: a page you just reached shows first; the rest follow at once.
const TOUR_DELAY = [600, 0, 250, 600, 250, 600];
import { Portfolio } from './screens/Portfolio';
import { Activity } from './screens/Activity';
import { EntrySheet } from './screens/EntrySheet';
import { Agent, type Balance } from './screens/Agent';
import { Setup } from './screens/Setup';
import { parseChat, saveChat, type ChatMessage } from './lib/chat-history';
import { CATEGORIES, SHOP_TARGET, bitrefillTarget, categoryDocument, categoryQuery, closestCategory } from './lib/categories';
import type { Paying } from './lib/steps';
import { reading, track, type MemoryLog } from './lib/memory';
import { Chat, EXPIRED, type Ordered, type ShopAgent, type Voice } from './screens/Chat';
import { readReceiptRemote, lookupOrigin } from './lib/ocr-remote'; // receipt OCR
import { faucetUrl, requestTestFunds } from './lib/faucet'; // one-tap test funds
import { listingFeeds, priceUpdate, pricedAt } from './lib/pyth';
import { baseListing, chainlinkPrice } from './lib/chainlink';
import { biggestHolding } from './lib/holdings';

// Each pay step leaves its mark, so a result reads: decided, signed on this phone, bought.
type Payment = Pay;
export type Item = Entry & { id: number };

// The sheets over the chat, Nest's one screen; at most one is open.
type SheetName = 'settings'; // the portfolio and activity are pages beside the chat

// What was spent today, shown in the settings sheet: a small JSON file in Documents.
const spentFile = new File(Paths.document, 'turtle-spent.json');
const budget: Store = { read: () => spentFile.exists ? spentFile.textSync() : null, write: text => spentFile.writeSync(text) };
// What the chat agent spent today on orders and lookups, against its daily budget (Settings): its own file, so savings buys never use it up.
const agentFile = new File(Paths.document, 'agent-spent.json');
const agentStore: Store = { read: () => agentFile.exists ? agentFile.textSync() : null, write: text => agentFile.writeSync(text) };
// The wallet pays x402 in config.chain's token only: USDC on Arc testnet, signed as its own EIP-712 domain.
const X402 = chainTerms(config.chain);

// What the results list showed, so it survives closing the app: a record only, never read to decide or pay.
const logFile = new File(Paths.document, 'activity.json');
// The chat history: every Chat message, so the conversation is still there after closing the app.
const chatFile = new File(Paths.document, 'chat.json');
const loadChat = () => { const { messages, problem } = parseChat(chatFile.exists ? chatFile.textSync() : null); if (problem) console.warn(problem); return messages; };
const keepChat = (messages: ChatMessage[]) => { try { chatFile.writeSync(saveChat(messages)); } catch (error) { console.warn('Chat history not saved:', error); } };
const clearChat = () => { if (chatFile.exists) chatFile.delete(); };

// Which model decides and which saving strategies are on, kept so the choice survives closing the app.
const settingsFile = new File(Paths.document, 'settings.json');
// Written when the first-run walkthrough ends or is skipped, so it shows once.
const tourFile = new File(Paths.document, 'tour.json');
const SDK_MODELS = { QWEN3_5_2B_MULTIMODAL_Q4_K_M, QWEN3_5_0_8B_MULTIMODAL_Q4_K_M, LLAMA_3_2_1B_INST_Q4_0, GEMMA4_2B_MULTIMODAL_Q4_K_M };

// Read-only on Arc testnet: the wallet balance (portfolio and settings), the base fee before a buy and its receipt after.
// Each of those reads is tried once more when Arc answers -32014 (retryBusy).
const arcClient = createPublicClient({ chain: arcTestnet, transport: http('https://rpc.testnet.arc.io', { timeout: 10_000 }) });
// Stock buys on Base mainnet (real USDC) from the Base seller, behind the buyOnBase setting; undefined until the seller is deployed there.
const BASE = baseChainOf((config as { baseChain?: unknown }).baseChain);
// Read-only on Base: the wallet's USDC and the company's listing before a buy, its PricedAt after.
const baseClient = createPublicClient({ chain: baseMainnet, transport: http('https://mainnet.base.org', { timeout: 10_000 }) });
// Read-only on Sepolia: the lookup's ERC-8004 agent (endpoint and payTo) before each lookup; the registry stays there.
// The agents register v1's URLs; Nest v2 calls the same host under /arc (arcEndpoint), where it pays USDC on Arc.
// At most ~24 s when both are down: viem's default 3 retries on one endpoint would hold the tap queue for ~80 s.
// Two endpoints, each tried twice: on 25 Nov one dropped request ended a lookup with "could not resolve agent".
const resolveClient = createPublicClient({ chain: sepolia, transport: fallback([
  http('https://ethereum-sepolia-rpc.publicnode.com', { timeout: 6_000, retryCount: 1 }), http('https://sepolia.gateway.tenderly.co', { timeout: 6_000, retryCount: 1 })]) });
const LOOKUP_HOST = `ERC-8004 agent #${config.lookup.agentId} on Sepolia`;
// Chat reads a message into a search: the decision's settings, with room for the reply.
const CHAT_GENERATION = { ...config.generationParams, predict: 192 };
// null until the mirror agent is registered (sync writes it); the app then hides Bitrefill results.
const MIRROR = config.mirror as { registry: string; agentId: string; chainId: number } | null;

// What decides a card line now, recorded as the entry's model.
const MATCHER = 'EmbeddingGemma 300M + S&P 500 brand table';

// The S&P 500 brand table and its EmbeddingGemma index (scripts/embed-brands.mjs), read once per app run.
// Logs what it costs: load time and the change in the app's memory.
async function loadBrands(): Promise<{ table: BrandTable; index: BrandIndex }> {
  const before = reading(await getSystemResources({ sample: true })).used;
  const started = Date.now();
  const table = require('./assets/brands.json') as BrandTable; // bundled JSON, evaluated only here
  const asset = Asset.fromModule(brandsEmbAsset);
  await asset.downloadAsync();
  if (!asset.localUri) throw new Error('The brand index is not available on this device');
  const index = brandIndex(table, require('./assets/brands.emb.json'), await new File(asset.localUri).bytes());
  const ms = Date.now() - started;
  const after = reading(await getSystemResources({ sample: true })).used;
  console.log(`Brand index: ${table.brands.length} brands, ${index.brand.length} rows × ${index.dim} (${(index.vectors.byteLength / 2 ** 20).toFixed(1)} MB), ` +
    `loaded in ${ms} ms, app memory ${before !== null && after !== null ? `${((after - before) / 2 ** 20).toFixed(1)} MB more` : 'not readable'}`);
  return { table, index };
}

export default function App() {
  const [settings] = useState(() => {
    try {
      const text = settingsFile.exists ? settingsFile.textSync() : null;
      return { ...parseSettings(text), onboarded: onboardedFor(text, logFile.exists || spentFile.exists) };
    }
    catch (error) { return { ...parseSettings('unreadable'), problem: `Could not read the settings: ${error instanceof Error ? error.message : String(error)}` }; }
  });
  const [modelChoice, setModelChoice] = useState<ModelId>(settings.model);
  const choice = MODELS.find(m => m.id === modelChoice)!;
  const [queued, setQueued] = useState(0);
  const [loading, setLoading] = useState(settings.onboarded); // true from a choice until its load has finished or failed
  const loadChain = useRef(Promise.resolve());
  // 0 until a load is asked for: at launch once set up, or by "Download model" during setup. Each retry adds one.
  const [loadRequest, setLoadRequest] = useState(settings.onboarded ? 1 : 0);
  const [progress, setProgress] = useState<number | null>(null); // the download's fraction, null before a load starts
  const [loadError, setLoadError] = useState<string | null>(null);
  const [strategies, setStrategies] = useState<Strategies>(settings.strategies);
  // Queued taps, notes and orders run after the render that started them, so they read the latest limits here.
  const strategiesNow = useRef(strategies);
  strategiesNow.current = strategies;
  const [onboarded, setOnboarded] = useState(settings.onboarded);
  const save = (model: ModelId, next: Strategies, done = onboarded) => {
    try { settingsFile.writeSync(JSON.stringify({ model, strategies: next, onboarded: done })); }
    catch (error) { setLogNote(`Could not save the settings: ${error instanceof Error ? error.message : String(error)}`); }
  };
  const choose = (id: ModelId) => { setModelChoice(id); save(id, strategies); };
  const setShare = (share: number) => { const next = { ...strategiesNow.current, share }; strategiesNow.current = next; setStrategies(next); save(modelChoice, next); };
  // The leader is stored as no pick, so a file written before strategies could be picked reads the same.
  const setPick = (pick: PickId) => {
    const { pick: _old, ...rest } = strategiesNow.current;
    const next: Strategies = pick === 'leader' ? rest : { ...rest, pick };
    strategiesNow.current = next; setStrategies(next); save(modelChoice, next);
  };
  // Your own computer is stored as no choice, like the leader.
  const setReceipts = (receipts: ReaderId) => {
    const { receipts: _old, ...rest } = strategiesNow.current;
    const next: Strategies = receipts === 'own' ? rest : { ...rest, receipts };
    strategiesNow.current = next; setStrategies(next); save(modelChoice, next);
  };
  // Off is stored as no field, so a file from before Base or Always find reads as off.
  const setFlag = (key: 'buyOnBase' | 'alwaysFind') => (on: boolean) => {
    const { [key]: _old, ...rest } = strategiesNow.current;
    const next: Strategies = on ? { ...rest, [key]: true } : rest;
    strategiesNow.current = next; setStrategies(next); save(modelChoice, next);
  };
  // The Settings and Setup switches; buying on Base shows only once the config names a Base seller.
  const baseSwitch = BASE ? { on: strategies.buyOnBase === true, set: setFlag('buyOnBase') } : undefined;
  const findSwitch = { on: strategies.alwaysFind === true, set: setFlag('alwaysFind') };
  // The agent's budget for orders and lookups, read when each one is counted, so a change in Settings applies to the next.
  const agentBudgetNow = () => ({ store: agentStore, cap: agentBudget(strategiesNow.current) });
  const circle = useCircleWallet(); // the Circle Agent Wallet (testnet), when logged in from Setup or Settings
  const setLimit = (key: 'maxBuy' | 'maxOrder' | 'maxDay', micro: string | null) => {
    const { [key]: _old, ...rest } = strategiesNow.current;
    const next = micro === null ? rest : { ...rest, [key]: micro };
    strategiesNow.current = next; setStrategies(next); save(modelChoice, next);
  };
  // Replay setup replays the walkthrough after it too.
  const replaySetup = () => {
    setOnboarded(false); save(modelChoice, strategies, false);
    try { if (tourFile.exists) tourFile.delete(); } catch {} // a failed delete only skips the walkthrough
    setTour(0);
  };
  // Start over: logs out of the Circle Agent Wallet and deletes this phone's activity, chat and settings. The running app still
  // holds their state in memory, so it stops here and asks to be reopened; the next launch runs setup again.
  const [wiped, setWiped] = useState(false);
  const startOver = async () => {
    if (busyRef.current || queued > 0) throw new Error('Nest is still working on a payment; try again when it ends');
    await circle.logout();
    for (const file of [logFile, chatFile, spentFile, agentFile, settingsFile, tourFile]) if (file.exists) file.delete();
    setWiped(true);
  };
  const [step, setStep] = useState(0);
  // Setup ends in the chat: the first thing a new user does is ask the agent for something.
  const finish = () => { setOnboarded(true); save(modelChoice, strategies, true); setStep(0); };
  const [status, setStatus] = useState('Starting');
  const [ready, setReady] = useState(false);
  // The walkthrough: null once done. It starts when the chat first shows after setup.
  const [tour, setTour] = useState<number | null>(() => (tourFile.exists ? null : 0));
  const moveTour = (event: Parameters<typeof nextTourStep>[1]) => setTour(step => {
    if (step === null) return null;
    const next = nextTourStep(strategiesNow.current.receipts === 'off' && step < 2 ? 2 : step, event);
    if (next < TOUR.length) return next;
    try { tourFile.write('{"done":true}'); } catch {} // shortcut: a failed write shows the tour again next launch, harmless
    return null;
  });
  // With receipts off, the walkthrough starts at the swipes. Read, not stored: storing the skip lost the receipt hints for good
  // when "No" was tried in setup before "Yes".
  const tourStep = tour !== null && strategies.receipts === 'off' && tour < 2 ? 2 : tour;
  const [swiping, setSwiping] = useState(false); // a hint hides while a page swipe is under way
  const [splash, setSplash] = useState(true); // the mark covers the chat until the model is ready and its strokes have flown out
  useEffect(() => { if (!ready) setSplash(true); }, [ready]);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Item[]>([]);
  const modelId = useRef<string | null>(null);
  const loaded = useRef(false); // `ready` as a ref, set where it is: a note from Chat polls it, and a rendered copy can miss a true batched away
  const nextId = useRef(0);
  const busyRef = useRef(false);
  // Chat and decisions share one model, which runs one completion at a time: each waits for the one before it.
  const inference = useRef<Promise<unknown>>(Promise.resolve());
  const onModel = <T,>(run: () => Promise<T>): Promise<T> => { const turn = inference.current.then(run); inference.current = turn.catch(() => {}); return turn; };
  const [logNote, setLogNote] = useState<string | null>(settings.problem ?? null);
  const kept = useRef(new Map<number, Entry>());
  // The Circle Agent Wallet is Nest's only wallet. Queued taps and orders run after the render that started them,
  // so they read the session through `arcSession()`, set before any render.
  const arcAddress = circle.wallet?.session.address;
  const arcSession = () => circle.now.current?.session ?? null;
  const CIRCLE_EXPIRED = 'the Circle Agent Wallet session expired, log in again in Settings';
  const NOT_LOGGED_IN = 'log in to your Circle Agent Wallet first (Settings)';
  const active = useForeground();
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [chatKey, setChatKey] = useState(0); // a new key remounts the chat, so a cleared history leaves the screen at once
  const [openEntry, setOpenEntry] = useState<number | null>(null);
  const [balance, setBalance] = useState<Balance>(null);
  const setPay = (id: number, pay: Payment) => { lastPay.current.set(id, pay); setResults(list => list.map(item => item.id === id ? { ...item, pay } : item)); keepPay(id, pay); payWatch.current.get(id)?.(pay); }
  const payWatch = useRef(new Map<number, (pay: Payment) => void>()); // an order's invest, shown live in the Chat sheet
  // Written through like a payment step, so a kill mid-lookup is on disk.
  const setLookup = (id: number, lookup: Lookup) => {
    setResults(list => list.map(item => item.id === id ? { ...item, lookup } : item));
    const entry = kept.current.get(id);
    if (entry && 'company' in entry) keep(id, { ...entry, lookup });
  };

  const setCategory = (id: number, category: CategoryPick) => {
    setResults(list => list.map(item => item.id === id ? { ...item, category } : item));
    const entry = kept.current.get(id);
    if (entry && 'company' in entry) keep(id, { ...entry, category });
  };
  // EmbeddingGemma places the merchant in the brand table and matches categories; it loads and unloads with the chat model,
  // the brand table once per app run. It never loads here: a decision holds busyRef, and waiting on the load chain from
  // inside one can deadlock with Chat.
  const embedId = useRef<string | null>(null);
  const brands = useRef<{ table: BrandTable; index: BrandIndex } | null>(null);
  // Every embedding call goes through here: one at a time, and after a failure the model is loaded afresh once and the call tried again
  // (lib/embedder.ts). The reload is not on the load chain, for the reason above; the file is cached, so it takes about a second.
  const embedQueue = useRef(recovering(async () => {
    const old = embedId.current;
    embedId.current = null;
    if (old) await unloadModel({ modelId: old, clearStorage: false }).catch(error => console.warn('EmbeddingGemma did not unload:', error));
    embedId.current = await loadModel({ modelSrc: EMBEDDINGGEMMA_300M_Q4_0, modelType: 'llamacpp-embedding' } as never);
    console.warn('EmbeddingGemma reloaded after a failed embedding');
  }));
  const embedTexts = (texts: string[]) => embedQueue.current(async () => {
    if (!embedId.current) throw new Error('the merchant match model is not loaded');
    return (await embed({ modelId: embedId.current, text: texts })).embedding as number[][];
  });
  const matchCategory = async (merchant: string, lookup: { operator: string | null; note?: string }): Promise<CategoryPick | null> => {
    if (!embedId.current) throw new Error('the category model is not loaded yet');
    const embedding = await embedTexts([categoryQuery(merchant, lookup, ''), ...CATEGORIES.map(categoryDocument)]);
    const [query, ...texts] = embedding;
    return closestCategory(query!, texts, config.stocks);
  };

  // A failing log is shown, and never stops a decision or a payment.
  const keep = (id: number, entry: Entry) => {
    kept.current.set(id, entry);
    try { logFile.writeSync(JSON.stringify(record(parseLog(logFile.exists ? logFile.textSync() : null).entries, entry))); }
    catch (error) { setLogNote(`Could not write the activity log: ${error instanceof Error ? error.message : String(error)}`); }
  };
  // Every payment step is written before the next one starts, so a kill mid-buy is still on disk.
  const keepPay = (id: number, pay: Payment) => {
    const entry = kept.current.get(id);
    if (entry && 'company' in entry) keep(id, { ...entry, pay });
    else if (entry && 'order' in entry) keep(id, { ...entry, pay });
  };
  const lastPay = useRef(new Map<number, Payment>());
  const unsettled = useRef(new Map<number, Entry>()); // buys the log says were cut off mid-flight, by result id
  useEffect(() => {
    try {
      const { entries, problem } = parseLog(logFile.exists ? logFile.textSync() : null);
      if (problem) setLogNote(problem);
      const first = nextId.current; nextId.current += entries.length;
      setResults(list => [...list, ...entries.map((entry, i) => ({ ...entry, id: first + i }))]);
      entries.forEach((entry, i) => { if (unsettledBuy(entry)) unsettled.current.set(first + i, entry); });
    } catch (error) { setLogNote(`Could not read the activity log: ${error instanceof Error ? error.message : String(error)}`); }
  }, []);
  // A buy cut off by a relaunch (iOS ends a backgrounded app while it waits for inclusion) may still have landed:
  // once the wallet opens, ask Arc once for each transaction's receipt, and record it as bought if it was included.
  useEffect(() => {
    if (!arcAddress || unsettled.current.size === 0) return;
    const pending = [...unsettled.current]; unsettled.current.clear();
    for (const [id, entry] of pending) {
      const transaction = unsettledBuy(entry)!;
      arcClient.getTransactionReceipt({ hash: transaction as Hex }).then(receipt => {
        if (!('pay' in entry) || !entry.pay) return;
        kept.current.set(id, entry);
        setPay(id, { state: 'bought', value: entry.pay.value, transaction, confirmed: receipt.status === 'success', gas: (receipt.gasUsed * receipt.effectiveGasPrice).toString() });
      }, () => {}); // no receipt (not included) or Arc unreachable: the interrupted warning already says to check the explorer
    }
  }, [arcAddress]);

  // One attempt, never retried: any step that fails becomes the result's error line.
  // The buy counts toward today's total before signing, and is given back only if
  // it failed before it was handed to the network.
  // With buyOnBase on (and a Base seller configured), the same buy goes to the Base seller on Base mainnet in real USDC, from the
  // Base session: the Chainlink seller buys only a company it lists (the Pyth one carries a price update). Otherwise it is today's Arc testnet buy.
  // `company` is what to buy, or why the entry found nothing ("Nothing bought: …"). With Always find on, that, or a company the Base seller
  // does not list, buys the biggest holding on this chain instead; `found` is that choice, passed again when a failed buy is tried again.
  const pay = async (id: number, company: string | { error: string }, eventId: string, amount: bigint, found?: AlwaysFind) => {
    const value = formatMicro(amount);
    const base = strategiesNow.current.buyOnBase === true ? BASE : undefined;
    const where = () => ({ ...(base ? { chain: 'base' as const } : {}), ...(found ? { alwaysFind: found } : {}) });
    setPay(id, { state: 'signing', value, ...where() });
    let spent: ReturnType<typeof spend> | undefined;
    try {
      const session = base ? circle.now.current?.base ?? null : arcSession();
      if (!session) throw new Error(`Nothing bought: ${base ? 'log in to the Base wallet first (Settings, Circle Agent Wallet)' : NOT_LOGGED_IN}`);
      if (Date.now() >= session.expiresAt) throw new Error(`Nothing bought: ${CIRCLE_EXPIRED}`);
      const chain = base ?? config.chain;
      const agent = base ? agents.base : agents.arc;
      const buyer = session.address;
      const nowSeconds = Math.floor(Date.now() / 1000);
      // The company id on the configured seller: the index seller's position in brands.json's companies, or the stock seller's (see scripts/stocks.mjs).
      // The Base seller lists the same ids.
      const idOf = (name: string) => { const index = config.stocks.indexOf(name); if (index < 0) throw new Error(`${name} is not listed on the seller`); return index; };
      // On the Chainlink seller a company is buyable only when listed; its feeds then tell which one priced the buy. Read before signing.
      const listed = async (name: string) => (base?.sellerKind === 'chainlink' ? baseListing(baseClient, base.seller, idOf(name), name) : null);
      let listing = typeof company === 'string' ? await listed(company) : company;
      if (listing && 'error' in listing) {
        if (!strategiesNow.current.alwaysFind || found) throw new Error(listing.error);
        const biggest = biggestHolding(parseLog(logFile.exists ? logFile.textSync() : null).entries, base ? 'base' : 'arc');
        if (!biggest) throw new Error('Nothing bought: no holdings yet for Always find');
        found = { company: biggest, instead: listing.error.replace(/^Nothing bought: /, '') };
        setPay(id, { state: 'signing', value, ...where() });
        listing = await listed(biggest);
        if (listing && 'error' in listing) throw new Error(listing.error);
      }
      const buying = found?.company ?? (company as string); // a company that was only a reason threw above, or became Always find's
      const index = idOf(buying);
      const { order, typed } = buildOrder({ chain, buyer, company: index, eventId, value: amount, nowSeconds });
      checkOrder(typed, { buyer, value: amount, chain, nowSeconds });
      // An order that already landed (a buy whose outcome Circle never reported, then Try again) is recorded, never sent twice.
      const ask = { token: chain.token, seller: chain.seller, buyer, orderId: order.orderId, nonce: typed.message.nonce as `0x${string}` };
      const landed = base ? await boughtAlready(baseClient, ask) : await retryBusy(() => boughtAlready(arcClient, ask));
      if (landed) { setPay(id, { state: 'bought', value, ...(landed.transaction ? { transaction: landed.transaction } : {}), confirmed: true, wallet: 'circle', ...where() }); return; }
      // Read before anything is counted or signed, so an unreachable chain fails the buy cleanly.
      const read = { address: chain.token as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [buyer as `0x${string}`] } as const;
      const balance = base ? await baseClient.readContract(read) : await retryBusy(() => arcClient.readContract(read));
      const short = base ? shortfall(balance, amount, 'Send USDC on Base to the Base wallet') : shortfall(balance, amount);
      if (short) throw new Error(short);
      // On the Pyth seller, the company's Pyth feeds: one it does not list buys nothing.
      const feeds = base?.sellerKind === 'pyth' ? await listingFeeds(baseClient, base.seller, index, buying) : undefined;
      spent = spend(budget, amount);
      const signature = await agent.signTypedData({ domain: typed.domain, types: typed.types, primaryType: typed.primaryType, message: typed.message });
      if (typeof signature !== 'string') throw new Error('The wallet returned no signature');
      // Fetched last: the seller refuses a price older than its maxAge when the buy lands.
      const updates = base?.sellerKind === 'pyth' && feeds ? await priceUpdate(base.prices, feeds) : undefined;
      setPay(id, { state: 'sending', value, ...where() });
      spent.submit();
      // Circle's bundler sends the buy, sponsors its gas and says when it is final.
      const { hash: transaction } = await agent.call(buyCall(chain, order, signature as `0x${string}`, updates));
      // The buy landed either way; a receipt that cannot be read only leaves the price unshown.
      const logs = base ? await baseClient.waitForTransactionReceipt({ hash: transaction, timeout: 30_000 }).then(receipt => receipt.logs, () => null) : null;
      const pyth = logs && base?.sellerKind === 'pyth' ? pricedAt(logs, base.seller, order.orderId) : null;
      const chainlink = logs && base && listing ? chainlinkPrice(logs, base.seller, order.orderId, listing) : null;
      setPay(id, { state: 'bought', value, transaction, confirmed: true, wallet: 'circle', ...where(), ...(pyth ? { pricedAt: pyth } : {}), ...(chainlink ? { chainlink } : {}) });
    } catch (error) {
      spent?.release();
      setPay(id, { state: 'signing', ...lastPay.current.get(id), error: buyErrorText(error) });
    }
  };

  // Loads the chosen model, with the adapter only for the one it was trained on.
  // Choosing another unloads and loads again, because an adapter is applied at load time.
  useEffect(() => {
    if (!loadRequest) return; // during setup, nothing loads before "Download model"
    let cancelled = false;
    // Each run waits for the previous one to finish, so two loads are never in flight together.
    loadChain.current = loadChain.current.then(async () => {
      if (cancelled) return; // superseded before it started
      setReady(false); setLoading(true); setProgress(0); setLoadError(null); loaded.current = false;
      try {
        const old = modelId.current;
        modelId.current = null;
        await inference.current; // a chat message may still be running on it
        if (old) await unloadModel({ modelId: old, clearStorage: false });
        if (embedId.current) { await unloadModel({ modelId: embedId.current, clearStorage: false }); embedId.current = null; }
        let lora: string | undefined;
        if (choice.adapter) {
          setStatus('Preparing the fine-tuned adapter');
          const asset = Asset.fromModule(adapterAsset);
          await asset.downloadAsync();
          if (!asset.localUri) throw new Error('The adapter file is not available on this device');
          lora = decodeURI(asset.localUri.replace(/^file:\/\//, ''));
        }
        setStatus(`Loading ${choice.label}`);
        // A cached model reports 100% at once; progress only streams when onProgress is passed.
        const id = await loadModel({ modelSrc: SDK_MODELS[choice.sdk], modelType: 'llamacpp-completion',
          modelConfig: { device: 'gpu', ctx_size: 1024, ...(lora ? { lora } : {}) },
          onProgress: p => { if (!cancelled) setProgress(0.85 * p.percentage / 100); } }); // the 2B is most of the download
        if (cancelled) { await unloadModel({ modelId: id, clearStorage: false }); return; }
        modelId.current = id;
        // EmbeddingGemma (about 280 MB the first time) and the brand table load before ready, so a decision never waits on a download.
        setStatus('Loading the merchant match');
        try {
          const embedder = await loadModel({ modelSrc: EMBEDDINGGEMMA_300M_Q4_0, modelType: 'llamacpp-embedding',
            onProgress: (p: { percentage: number }) => { if (!cancelled) setProgress(0.85 + 0.15 * p.percentage / 100); } } as never);
          if (cancelled) { await unloadModel({ modelId: embedder, clearStorage: false }); return; }
          embedId.current = embedder;
          brands.current ??= await loadBrands();
        } catch (error) { console.warn('Merchant match failed to load:', error); } // card lines then buy nothing, and say why
        setStatus(`${choice.label} ready`);
        setReady(true); loaded.current = true;
      } catch (error) {
        if (!cancelled) {
          setStatus(`Could not load the model: ${error instanceof Error ? error.message : String(error)}`);
          setLoadError(error instanceof Error ? error.message : String(error));
        }
      } finally { if (!cancelled) setLoading(false); }
    });
    return () => { cancelled = true; };
  }, [choice, loadRequest]);

  // A ref, not the `busy` state, guards it: queued taps call it from an older render.
  // `onStart` gets the entry's `at`, so a chat message can follow this decision.
  const decide = useCallback(async (text: string, amount?: string, onStart?: (at: number) => void): Promise<boolean> => {
    const name = text.trim();
    if (!name || !loaded.current || busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    const started = Date.now();
    const id = nextId.current++;
    onStart?.(started);
    try {
      const embedder = embedId.current, table = brands.current;
      if (!embedder || !table) throw new Error('The merchant match is not loaded: EmbeddingGemma or the brand table failed to load');
      const placement = await placeMerchant(name, { ...table, embed: embedTexts });
      // The placed company on the seller, by ticker: one it does not list buys nothing, never another company.
      const target = placement.company ? onSeller(placement.company, config) : null;
      const entry: Entry = { at: started, merchant: name, amount, company: target && 'name' in target ? target.name : placement.company?.name ?? null,
        explanation: explain(placement), placement: placement.step, seconds: (Date.now() - started) / 1000, model: MATCHER };
      setResults(list => [{ id, ...entry }, ...list]);
      keep(id, entry);
      // One buy per entry, from the placement or the lookup's listed parent, so they share an event id. `company` is what to buy, or why
      // nothing can be ("Nothing bought: …"), which Always find (in pay) may still turn into a buy; never with no amount to invest.
      const invest = amountFor(strategiesNow.current, amount ?? '');
      const buy = async (company: string | { error: string }) => {
        if (typeof company !== 'string' && (invest === null || !strategiesNow.current.alwaysFind)) setPay(id, { state: 'signing', error: company.error });
        else if (invest === null) setPay(id, { state: 'signing', error: 'Nothing bought: no amount to invest (unreadable or missing amount, or investing is set to 0%)' });
        else await pay(id, company, `phone-${started}-${id}`, invest);
      };
      if (target) await buy('error' in target ? target : target.name);
      // Nothing is paid to look up text that is not a merchant.
      else if (placement.step === 'instruction') setLookup(id, { state: 'paying', error: 'Not looked up: the line is an instruction, not a merchant' });
      else if (invest === null) setLookup(id, { state: 'paying', error: 'Not looked up: nothing to invest (investing is set to 0% or no readable amount)' });
      else if (!arcSession()) setLookup(id, { state: 'paying', error: `Lookup unavailable: ${NOT_LOGGED_IN}` });
      else {
        // The phone placed nothing: pay 0.01 for a lookup, which can still find a listed parent.
        setLookup(id, { state: 'paying' });
        let found: Awaited<ReturnType<typeof paidLookup>> | undefined;
        // No URL fallback: an agent the registry cannot resolve is never paid.
        const agent = await resolveAgent(resolveClient, { registry: config.lookup.registry as Address, agentId: BigInt(config.lookup.agentId) }).catch(error => { console.warn('ERC-8004 resolve failed:', error); return null; });
        const circleSession = arcSession()!;
        if (!agent) setLookup(id, { state: 'paying', error: `Lookup unavailable: could not resolve agent #${config.lookup.agentId}` });
        else if (Date.now() >= circleSession.expiresAt) setLookup(id, { state: 'paying', error: `Lookup unavailable: ${CIRCLE_EXPIRED}` });
        else {
          try {
            found = await paidLookup({ url: arcEndpoint(agent.endpoint), merchant: name, budget, agentBudget: agentBudgetNow(),
              signer: await agents.arc.x402Signer(),
              expected: { ...X402, maxAmount: MAX_FEE, payTo: agent.wallet } });
          } catch (error) {
            setLookup(id, { state: 'paying', error: error instanceof LookupFailed ? error.message : `Lookup unavailable: ${String(error)}` });
          }
        }
        // Outside the catch, so nothing after a paid lookup can overwrite it as unavailable.
        if (found) {
          const { result, fee, transaction } = found;
          // The parser only passes a ticker with a listed parent; the seller's name is kept, so holdings and logos match the buy.
          const parent = result.listedParent && result.ticker ? onSeller({ ticker: result.ticker, name: result.listedParent }, config) : null;
          setLookup(id, { state: 'done', operator: result.operator, listedParent: parent && 'name' in parent ? parent.name : result.listedParent, fee: formatMicro(fee),
            ...(transaction ? { transaction } : {}), agent: config.lookup.agentId, source: result.source, wallet: 'circle' });
          if (parent) await buy('error' in parent ? parent : parent.name);
          else {
            // No listed owner: invest in the listed leader of the merchant's category, matched on the phone.
            let pick: CategoryPick | null = null, failed: string | null = null;
            try { pick = await matchCategory(name, result); } catch (error) { failed = `the category check failed: ${error instanceof Error ? error.message : String(error)}`; }
            if (pick) { setCategory(id, pick); await buy(pick.leader); }
            // A failed check is an error, not a missing company, so Always find never covers it.
            else if (failed) setPay(id, { state: 'signing', error: `Nothing bought: not a listed company, and ${failed}` });
            else await buy({ error: 'Nothing bought: not a listed company, and no category was a clear match' });
          }
        }
      }
    } catch (error) {
      const entry: Entry = { at: started, merchant: name, amount, error: error instanceof Error ? error.message : String(error), model: MATCHER };
      setResults(list => [{ id, ...entry }, ...list]);
      keep(id, entry);
    } finally { busyRef.current = false; setBusy(false); }
    return true;
  }, [pay, arcAddress]);

  // Each tap leaves the queue before it is decided, so it is never paid twice, even
  // if Turtle is opened again or killed mid-way; a tap cut short that way is lost, not repeated.
  const seenTaps = useRef(new Set<string>());
  const tapChain = useRef(Promise.resolve());
  const fail = (merchant: string, amount: string | undefined, error: string, onStart?: (at: number) => void) => {
    const id = nextId.current++, entry: Entry = { at: Date.now(), merchant, amount, error, model: choice.label };
    onStart?.(entry.at);
    setResults(list => [{ id, ...entry }, ...list]);
    keep(id, entry);
  };
  const decideTaps = (pending: AppIntentInvocation[]) => { setQueued(n => n + 1); return tapChain.current = tapChain.current.then(async () => {
    for (const invocation of pending) {
      if (invocation.name !== 'notePayment' || seenTaps.current.has(invocation.id)) continue;
      seenTaps.current.add(invocation.id);
      try { await removePendingInvocationAsync(invocation.id); }
      catch (error) { fail('Card tap', undefined, `Could not take the tap off the queue: ${error instanceof Error ? error.message : String(error)}`); continue; }
      const tap = tapFromIntent(invocation.params);
      if (!tap) { fail('Card tap', undefined, 'Note Payment sent no usable merchant and amount'); continue; }
      while (busyRef.current) await new Promise(resolve => setTimeout(resolve, 250));
      if (!(await decide(tap.merchant, tap.amount))) fail(tap.merchant, tap.amount, 'Nest was not ready to decide this tap');
    }
  }).finally(() => setQueued(n => n - 1)); };

  // The sample is decided like a queued tap: in the same line, by `decide`, with its cap, checks and log.
  // Setup reaches this step only with the model loaded and the wallet open.
  const sampling = useRef(false); // a double press must not queue two real buys
  const trySample = () => {
    if (sampling.current) return;
    sampling.current = true;
    finish(); // the sample's result shows on the activity page
    const [merchant, amount] = ['APPLE.COM/BILL', '1,00 €'];
    setQueued(n => n + 1);
    tapChain.current = tapChain.current.then(async () => {
      while (busyRef.current) await new Promise(resolve => setTimeout(resolve, 250));
      if (!(await decide(merchant, amount))) fail(merchant, amount, 'Nest was not ready to decide this tap');
    }).finally(() => { sampling.current = false; setQueued(n => n - 1); });
  };

  // A payment told in Chat ("I paid 45 AED at Careem"), after Confirm: decided like a queued tap, in the same line, by `decide`.
  // The decision shows in the chat message that confirmed it; at launch the model may still be loading, so the run waits until it is ready.
  const noting = useRef(false); // a double Confirm must not queue two real buys
  const notePayment = (merchant: string, amount: string, onStart?: (at: number) => void) => {
    if (noting.current) return false;
    noting.current = true;
    setQueued(n => n + 1);
    tapChain.current = tapChain.current.then(async () => {
      // `loaded`, not just modelId: the category model loads after the classifier, and an unlisted merchant needs it.
      for (const until = Date.now() + 60_000; !loaded.current || !modelId.current;) {
        if (Date.now() > until) { fail(merchant, amount, 'Nest was not ready to decide this payment', onStart); return; }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      while (busyRef.current) await new Promise(resolve => setTimeout(resolve, 250));
      if (!(await decide(merchant, amount, onStart))) fail(merchant, amount, 'Nest was not ready to decide this payment', onStart);
    }).finally(() => { noting.current = false; setQueued(n => n - 1); });
    return true;
  };

  // Try again from the chat, once, on a failed buy: the same company, amount and event id as the first try, so a buy that landed after all
  // is refused by the seller instead of bought twice. The lookup is not paid again.
  const retryBuy = (at: number): boolean => {
    const found = results.find(item => item.at === at);
    // Only an entry from this launch: its event id has the entry id in it, and ids are given again at each launch.
    if (!found || !kept.current.has(found.id) || busyRef.current || !('pay' in found) || !found.pay?.value) return false;
    const { id } = found, entry = kept.current.get(id)!, { alwaysFind } = found.pay;
    const company = alwaysFind?.company ?? ('order' in entry ? entry.invest?.company : 'company' in entry ? investedIn(entry)[0] : null);
    let value: bigint;
    try { value = parseAmount(found.pay.value); } catch { return false; }
    if (!company) return false;
    busyRef.current = true;
    setBusy(true);
    void pay(id, company, 'order' in entry ? `phone-order-${at}-${id}` : `phone-${at}-${id}`, value, alwaysFind).finally(() => { busyRef.current = false; setBusy(false); });
    return true;
  };

  // Read when the wallet opens and after every decision ends (`busy` back to false), so a finished buy or lookup shows.
  // Only the latest read may set the balance, so a slow older read never overwrites a newer one.
  const balanceRead = useRef(0);
  // The last balance read in this run, per wallet: a rise since then is logged as USDC received (test funds from the faucet).
  const lastBalance = useRef<{ address: string; value: bigint } | null>(null);
  const readBalance = useCallback(async () => {
    if (!arcAddress) return;
    const read = ++balanceRead.current;
    try {
      // USDC's ERC-20 interface on Arc (6 decimals), the same balance that pays gas; the paying wallet's, Circle's or this phone's.
      const value = await retryBusy(() => arcClient.readContract({ address: config.chain.token as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [arcAddress as `0x${string}`] }));
      if (read !== balanceRead.current) return;
      setBalance({ value, at: Date.now() });
      const previous = lastBalance.current?.address === arcAddress ? lastBalance.current.value : undefined;
      lastBalance.current = { address: arcAddress, value };
      const received = receivedEntry(previous, value, Date.now());
      if (received) { const id = nextId.current++; setResults(list => [{ id, ...received }, ...list]); keep(id, received); }
    } catch (error) {
      const message = (error as { shortMessage?: string }).shortMessage ?? (error instanceof Error ? error.message : String(error));
      if (read === balanceRead.current) setBalance(last => ({ error: message, last: last && 'value' in last ? last : last?.last }));
    }
  }, [arcAddress]);
  // Also on every return to the foreground, so test funds from the faucet show (and are logged) as soon as Nest is back.
  useEffect(() => { if (!busy && active) void readBalance(); }, [busy, active, readBalance]);
  // The Base wallet's real USDC, for Portfolio: read at the same moments, when logged in on Base.
  const baseAddress = circle.wallet?.base?.address;
  const [baseBalance, setBaseBalance] = useState<Balance>(null);
  useEffect(() => {
    if (!baseAddress || busy || !active) return;
    let stale = false;
    baseClient.readContract({ address: NETWORKS.base.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [baseAddress] }).then(
      value => { if (!stale) setBaseBalance({ value, at: Date.now() }); },
      error => { if (!stale) setBaseBalance(last => ({ error: (error as { shortMessage?: string }).shortMessage ?? String(error), last: last && 'value' in last ? last : last?.last })); });
    return () => { stale = true; };
  }, [baseAddress, busy, active]);

  // Whisper loads once setup is done and stays loaded with the chat, on the model's load chain so loads never overlap; it unloads on Replay setup.
  const whisperId = useRef<string | null>(null);
  const hearing = useRef(false); // a transcription is running, so Whisper is not unloaded under it
  const [voice, setVoice] = useState<Voice>({ state: 'loading', percent: null });
  const chatOpen = onboarded; // the chat is the one screen, so it is open whenever setup is done
  useEffect(() => {
    if (!chatOpen) return;
    let cancelled = false;
    loadChain.current = loadChain.current.then(async () => {
      // Whisper turns a voice message into text on the phone; a failure here leaves typing working.
      if (cancelled) return;
      try {
        setVoice({ state: 'loading', percent: null });
        // modelFitPolicy 'off': asr-ggml 0.11.2's fit probe aborts inside ggml_init on iOS (crash on Chat open), so the check is skipped.
        const id = await loadModel({ modelSrc: WHISPER_EN_TINY_Q8_0, modelType: 'whispercpp-transcription', modelFitPolicy: 'off',
          modelConfig: { audio_format: 'f32le', language: 'en', strategy: 'greedy', no_timestamps: true, temperature: 0.0, suppress_blank: true },
          onProgress: (p: { percentage: number }) => { if (!cancelled) setVoice({ state: 'loading', percent: Math.round(p.percentage) }); } } as never);
        if (cancelled) { await unloadModel({ modelId: id, clearStorage: false }); return; }
        whisperId.current = id;
        setVoice({ state: 'ready' });
      } catch (error) {
        if (!cancelled) setVoice({ state: 'error', message: error instanceof Error ? error.message : String(error) });
      }
    });
    return () => {
      cancelled = true;
      loadChain.current = loadChain.current.then(async () => {
        while (hearing.current) await new Promise(resolve => setTimeout(resolve, 250));
        const voiceId = whisperId.current;
        whisperId.current = null;
        if (voiceId) await unloadModel({ modelId: voiceId, clearStorage: false }).catch(error => console.warn('Whisper unload failed:', error));
      });
    };
  }, [chatOpen]);

  // Turns a recorded voice message into text. It returns only text: the message then goes through `ask` like a typed one.
  const hear = async (path: string): Promise<string> => {
    if (!whisperId.current) throw new Error('Voice is not ready yet');
    hearing.current = true;
    try { return String(await transcribe({ modelId: whisperId.current, audioChunk: path.replace(/^file:\/\//, '') })).trim(); }
    finally { hearing.current = false; }
  };

  // Memory on this phone every 3 s, with the highest use and lowest headroom seen since launch and which models were
  // loaded then, Whisper included.
  const [memory, setMemory] = useState<MemoryLog | null>(null);
  useEffect(() => {
    if (!onboarded) return;
    const timer = setInterval(() => {
      const loaded = [modelId.current && 'savings and chat', embedId.current && 'merchant match', whisperId.current && 'Whisper']
        .filter(Boolean).join(' + ') || 'no models';
      getSystemResources({ sample: true }).then(r => setMemory(log => track(log, reading(r), loaded)))
        .catch(error => console.warn('Memory sample failed:', error));
    }, 3000);
    return () => clearInterval(timer);
  }, [onboarded]);

  // Receipt OCR: the phone has no memory left for the OCR model, so the image is read by the receipt reader beside the lookup.
  const readReceipt = async (uri: string, contentType: string) => {
    const agent = await resolveAgent(resolveClient, { registry: config.lookup.registry as Address, agentId: BigInt(config.lookup.agentId) })
      .catch(error => { console.warn('ERC-8004 resolve failed:', error); throw new Error(`could not find ${LOOKUP_HOST}`); });
    return readReceiptRemote(fetch, lookupOrigin(agent.endpoint), new Uint8Array(await new File(uri).arrayBuffer()), contentType);
  };

  // One-tap test funds: morty's /arc/faucet, found beside the lookup, sends 5 USDC on Arc; then the balance is read again.
  const addTestFunds = async () => {
    if (!arcAddress) throw new Error(`Test funds unavailable: ${NOT_LOGGED_IN}`);
    const agent = await resolveAgent(resolveClient, { registry: config.lookup.registry as Address, agentId: BigInt(config.lookup.agentId) })
      .catch(error => { console.warn('ERC-8004 resolve failed:', error); throw new Error(`Test funds unavailable: could not find ${LOOKUP_HOST}`); });
    const funds = await requestTestFunds(faucetUrl(agent.endpoint), arcAddress);
    void readBalance();
    return funds;
  };

  // Reads a message into an intent. It returns only the intent: nothing here can pay.
  const ask = async (message: string): Promise<Intent> => {
    const model = modelId.current;
    if (!model) throw new Error('The model is not loaded');
    const final = await onModel(() => completion({ modelId: model, kvCache: false, stream: false,
      history: [{ role: 'system', content: CHAT_SYSTEM }, { role: 'user', content: JSON.stringify({ message }) }],
      generationParams: CHAT_GENERATION, responseFormat: chatResponseFormat as never }).final);
    return honest(parseIntent(final.contentText), message);
  };

  // The demo shop's endpoint (v2's, under /arc) and wallet, resolved once per app run; a failure is not kept, so the next message tries again.
  const shopAgent = useRef<Promise<ShopAgent> | null>(null);
  const shop = () => shopAgent.current ??= resolveAgent(resolveClient, { registry: config.shop.registry as Address, agentId: BigInt(config.shop.agentId) })
    .then(agent => ({ ...agent, endpoint: arcEndpoint(agent.endpoint) }))
    .catch(error => {
      console.warn('ERC-8004 resolve failed:', error);
      shopAgent.current = null;
      throw new Error(`could not resolve agent #${config.shop.agentId}`);
    });

  // The Bitrefill mirror's endpoint and wallet, resolved like the shop's.
  const mirrorAgent = useRef<Promise<ShopAgent> | null>(null);
  const mirror = () => {
    if (!MIRROR) return Promise.reject(new Error('Bitrefill seller not registered yet'));
    return mirrorAgent.current ??= resolveAgent(resolveClient, { registry: MIRROR.registry as Address, agentId: BigInt(MIRROR.agentId) })
      .then(agent => ({ ...agent, endpoint: arcEndpoint(agent.endpoint) }))
      .catch(error => {
        console.warn('ERC-8004 resolve failed:', error);
        mirrorAgent.current = null;
        throw new Error(`could not resolve agent #${MIRROR.agentId}`);
      });
  };
  // One Bitrefill session per app run. It only browses and never pays, so it signs in with a throwaway key made for this run,
  // which holds nothing; Bitrefill's sign-in may not take the agent wallet's smart-account signature.
  const bitrefillSession = useRef<BitrefillSession | null>(null);
  const bitrefill = MIRROR ? () => {
    if (bitrefillSession.current) return bitrefillSession.current;
    const visitor = privateKeyToAccount(generatePrivateKey());
    return bitrefillSession.current = new BitrefillSession({ address: visitor.address, sign: message => visitor.signMessage({ message }) });
  } : null;

  // Written through like a lookup, so a kill mid-order is on disk.
  const setOrder = (id: number, order: Order) => {
    setResults(list => list.map(item => item.id === id ? { ...item, order } : item));
    const entry = kept.current.get(id);
    if (entry && 'order' in entry) keep(id, { ...entry, order });
  };

  // After an order settles: invest the chosen share of it in `target` with the decisions' buy on Arc, under a fresh event id.
  // It runs inside the order's busyRef hold and releases it; a failed or skipped buy is written on the entry's `pay`, never on the order.
  const investAfter = async (id: number, at: number, settled: Order, target: InvestTarget, progress: (paying: Paying) => void) => {
    try {
      setResults(list => list.map(item => item.id === id ? { ...item, invest: target } : item));
      const entry = kept.current.get(id);
      if (entry && 'order' in entry) keep(id, { ...entry, invest: target });
      progress({ order: settled, invest: target });
      payWatch.current.set(id, pay => progress({ order: settled, invest: target, pay }));
      const value = amountForOrder(strategiesNow.current, settled.amount);
      if (value === null) setPay(id, { state: 'signing', error: 'Nothing bought: no amount to invest (investing is set to 0%, or the order was under a cent)' });
      else await pay(id, target.company, `phone-order-${at}-${id}`, value);
    } finally { payWatch.current.delete(id); busyRef.current = false; setBusy(false); }
  };

  // Only Confirm in the order sheet calls this. It pays exactly the quoted amount, to the shop agent's wallet.
  // `progress` gets the order at each x402 step (402 checked, signed, settled or failed), so the sheet can show it as it happens.
  const order = async (agent: ShopAgent, title: string, { token, quote }: ShopQuote, progress: (paying: Paying) => void, onStart?: (at: number) => void): Promise<Ordered> => {
    const session = arcSession();
    if (!session) return { error: `Order unavailable: ${NOT_LOGGED_IN}`, expired: false };
    if (Date.now() >= session.expiresAt) return { error: `Order unavailable: ${CIRCLE_EXPIRED}`, expired: false };
    if (busyRef.current) return { error: 'Nest is finishing the last purchase and its invest, try again in a moment', expired: false };
    busyRef.current = true;
    setBusy(true);
    const id = nextId.current++;
    const placed: Order = { state: 'paying', productId: quote.productId, title, priceAed: quote.priceAed, amount: quote.amount, source: quote.source, checkedAt: quote.checkedAt, agent: config.shop.agentId };
    const entry: Entry = { at: Date.now(), merchant: title, model: 'Nest demo shop', order: placed };
    setResults(list => [{ id, ...entry }, ...list]);
    keep(id, entry);
    onStart?.(entry.at);
    progress({ order: placed });
    let current: Order = placed;
    const update = (next: Order) => { current = next; setOrder(id, next); progress({ order: next }); };
    const watch = { onRequirement: ({ amount, payTo, scheme, network }: Requirement) => update({ ...current, amount, payTo, scheme, network }),
      onSigned: () => update({ ...current, signed: true }) };
    let status = 0; // the shop's last HTTP status, to tell an expired or used quote (409) from other failures
    let investing = false; // once settled, the invest after it holds busyRef and releases it
    try {
      const { order: answer, amount, transaction } = await paidOrder({ url: orderUrl(agent.endpoint, token), timeoutMs: 90_000,
        signer: await agents.arc.x402Signer(),
        expected: { ...X402, maxAmount: BigInt(quote.amount), payTo: agent.wallet }, agentBudget: agentBudgetNow(), ...(strategiesNow.current.maxOrder ? { maxOrder: BigInt(strategiesNow.current.maxOrder) } : {}),
        fetch: (input, init) => fetch(input, init).then(response => { status = response.status; return response; }), ...watch });
      update({ ...current, state: 'done', orderId: answer.orderId, amount: amount.toString(), ...(transaction ? { transaction } : {}) });
      investing = true;
      void investAfter(id, entry.at, current, SHOP_TARGET, progress);
      return { amount: amount.toString(), transaction };
    } catch (error) {
      const expired = status === 409 && !(error instanceof OrderFailed && error.mayBePaid);
      const message = expired ? EXPIRED : error instanceof OrderFailed
        ? error.message : `Order unavailable: ${String(error)}`;
      update({ ...current, error: message });
      return { error: message, expired, mayBePaid: error instanceof OrderFailed && error.mayBePaid };
    } finally { if (!investing) { busyRef.current = false; setBusy(false); } }
  };

  // Only Confirm in the Bitrefill sheet calls this: the shop order's rules, paid to the mirror agent's wallet in USDC on Arc. Bitrefill is never paid.
  // Agentic Reservations: one paid search (0.01 USDC, real USDC on Base), only after the chat's Pay tap.
  // Paid from the Circle Agent Wallet's Base wallet, a second Circle login (mainnet is a separate Circle account).
  const dine = async (search: string) => {
    const base = circle.now.current?.base;
    if (!base) throw new Error('Log in to your Circle Agent Wallet on Base first (Settings), to pay in real USDC');
    if (Date.now() >= base.expiresAt) throw new Error('The Circle Agent Wallet session on Base expired, log in again in Settings');
    return paidDiscovery({ search, signer: await agents.base.x402Signer(), agentBudget: agentBudgetNow() });
  };

  const orderMirror = async (agent: ShopAgent, { token, quote, wouldPay }: MirrorQuote, progress: (paying: Paying) => void, onStart?: (at: number) => void): Promise<Ordered> => {
    const session = arcSession();
    if (!session) return { error: `Order unavailable: ${NOT_LOGGED_IN}`, expired: false };
    if (Date.now() >= session.expiresAt) return { error: `Order unavailable: ${CIRCLE_EXPIRED}`, expired: false };
    if (busyRef.current) return { error: 'Nest is finishing the last purchase and its invest, try again in a moment', expired: false };
    busyRef.current = true;
    setBusy(true);
    const id = nextId.current++;
    const placed: Order = { state: 'paying', seller: 'bitrefill', productId: quote.slug, title: quote.title, packageValue: packageLabel(quote.packageValue, quote.packageCurrency),
      priceUsd: quote.priceUsd, amount: quote.amount, checkedAt: quote.checkedAt, wouldPay, agent: MIRROR?.agentId };
    const entry: Entry = { at: Date.now(), merchant: quote.title, model: 'Bitrefill mirror', order: placed };
    setResults(list => [{ id, ...entry }, ...list]);
    keep(id, entry);
    onStart?.(entry.at);
    progress({ order: placed });
    let current: Order = placed;
    const update = (next: Order) => { current = next; setOrder(id, next); progress({ order: next }); };
    const watch = { onRequirement: ({ amount, payTo, scheme, network }: Requirement) => update({ ...current, amount, payTo, scheme, network }),
      onSigned: () => update({ ...current, signed: true }) };
    let status = 0; // the mirror's last HTTP status, to tell an expired or used quote (409) from other failures
    let investing = false;
    try {
      const { order: answer, amount, transaction } = await paidMirrorOrder({ url: mirrorOrderUrl(agent.endpoint, token), timeoutMs: 90_000,
        signer: await agents.arc.x402Signer(),
        expected: { ...X402, maxAmount: BigInt(quote.amount), payTo: agent.wallet }, agentBudget: agentBudgetNow(), ...(strategiesNow.current.maxOrder ? { maxOrder: BigInt(strategiesNow.current.maxOrder) } : {}),
        fetch: (input, init) => fetch(input, init).then(response => { status = response.status; return response; }), ...watch });
      update({ ...current, state: 'done', orderId: answer.orderId, amount: amount.toString(), ...(transaction ? { transaction } : {}) });
      investing = true;
      void investAfter(id, entry.at, current, bitrefillTarget({ kind: quote.kind, name: quote.title }), progress);
      return { amount: amount.toString(), transaction };
    } catch (error) {
      const expired = status === 409 && !(error instanceof OrderFailed && error.mayBePaid);
      const message = expired ? EXPIRED : error instanceof OrderFailed
        ? error.message : `Order unavailable: ${String(error)}`;
      update({ ...current, error: message });
      return { error: message, expired, mayBePaid: error instanceof OrderFailed && error.mayBePaid };
    } finally { if (!investing) { busyRef.current = false; setBusy(false); } }
  };


  // An unreadable spend file shows as unknown here; `spend` refuses the next buy on its own.
  let spent: bigint | null = null;
  try { spent = spentToday(budget); } catch { spent = null; }
  // What is left of the agent's budget today, for Settings; unreadable shows as unknown, and agentSpend refuses on its own.
  let agentLeftToday: bigint | null = null;
  try { agentLeftToday = agentLeft(agentStore, agentBudget(strategies)); } catch { agentLeftToday = null; }
  const entry = openEntry === null ? undefined : results.find(item => item.id === openEntry);
  // Opening the portfolio or settings reads the balance again.
  const openSheet = (next: SheetName) => { Keyboard.dismiss(); setSheet(next); void readBalance(); };
  const closeSheet = () => { setSheet(null); setOpenEntry(null); };

  if (wiped) return (
    <View style={[styles.screen, styles.wiped]}>
      <StatusBar style="dark" />
      <Text style={styles.wipedText}>You are logged out of your Circle Agent Wallet, and this phone's activity, chat and settings are deleted. Close Nest and open it again to set it up.</Text>
    </View>
  );

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar style="dark" />
      {onboarded && ready && arcAddress && active && <IntentTaps onTaps={decideTaps} />}
      {!onboarded ? <Setup step={step} setStep={setStep} models={MODELS} modelChoice={modelChoice} choose={choose} choiceDisabled={busy || queued > 0 || loading}
        download={{ fraction: progress, loaded: ready, error: loadError, start: () => setLoadRequest(n => n + 1), retry: () => setLoadRequest(n => n + 1) }}
        circle={circle}
        strategies={strategies} setShare={setShare} setLimit={setLimit} setPick={setPick} setReceipts={setReceipts} buyOnBase={baseSwitch} alwaysFind={findSwitch} openShortcuts={() => Linking.openURL('shortcuts://')} trySample={trySample} finish={finish} addTestFunds={addTestFunds} /> : <>
      <Pages onDragStart={() => { setSwiping(true); setTimeout(() => setSwiping(false), 1500); }} onPage={page => { setSwiping(false); if (page !== 1) Keyboard.dismiss(); if (page === 0) void readBalance(); moveTour({ page }); }}
        left={<Page title="Portfolio"><Portfolio entries={results} balance={balance} address={arcAddress} walletError={circle.problem} addTestFunds={addTestFunds}
          {...(baseAddress ? { base: { address: baseAddress, balance: baseBalance } } : {})} /></Page>}
        right={<Page title="Activity"><Activity items={results} logNote={logNote} onOpen={setOpenEntry} /></Page>}
        middle={<Chat key={chatKey} model={loadError ? { state: 'error', message: loadError } : ready ? { state: 'ready' } : { state: 'loading' }} loadHistory={loadChat} saveHistory={keepChat} ask={ask} voice={voice} hear={hear} shop={shop} order={order}
          bitrefill={bitrefill} mirror={mirror} orderMirror={orderMirror} dine={dine} notePayment={notePayment} readReceipt={readReceipt} // receipt OCR
          receiptsOff={strategies.receipts === 'off'} receiptHint={tourStep === 1 ? TOUR[1] : undefined} onReceiptOpen={open => moveTour({ receipt: open })}
          entries={results} strategies={strategies} retryBuy={retryBuy} openEntry={at => { const found = results.find(item => item.at === at); if (found) { Keyboard.dismiss(); setOpenEntry(found.id); } }}
          header={<Header onSettings={() => openSheet('settings')} />} />} />
      {onboarded && !splash && !swiping && tourStep !== null && tourStep !== 1 && sheet === null && !entry && <TourHint key={tourStep} step={tourStep} delay={TOUR_DELAY[tourStep] ?? 500} />}
      {splash && <Splash ready={ready} error={loadError} onDone={() => setSplash(false)} />}
      {sheet === null && entry && <EntrySheet item={entry} onClose={() => setOpenEntry(null)} />}{/* from the activity page or a payment message */}
      {sheet === 'settings' && <Sheet title="Settings" onClose={closeSheet}>
        <Agent models={MODELS} modelChoice={modelChoice} choose={choose} choiceDisabled={busy || queued > 0 || loading}
          status={status} strategies={strategies} setShare={setShare} setLimit={setLimit} setPick={setPick} setReceipts={setReceipts} buyOnBase={baseSwitch} alwaysFind={findSwitch}
          {...(circle.wallet?.base && Date.now() < circle.wallet.base.expiresAt ? { rules: <CircleRules rules={agents.base.limits} /> } : {})}
          onReplaySetup={() => { closeSheet(); replaySetup(); }} onClearChat={() => { clearChat(); setChatKey(k => k + 1); }} onStartOver={startOver} memory={memory} address={arcAddress} addTestFunds={addTestFunds}
          agentLeft={agentLeftToday} circleWallet={<CircleWalletCard {...circle} />} />
      </Sheet>}
      </>}
    </KeyboardAvoidingView>
  );
}

// Mounted only while the app is on screen with the model and wallet ready, so taps
// are decided in the foreground: mounting drains the queue, and so does every
// return to the foreground, since leaving it unmounts this.
function IntentTaps({ onTaps }: { onTaps: (pending: AppIntentInvocation[]) => Promise<void> }) {
  useAppIntents(pending => onTaps(pending));
  return null;
}

function useForeground() {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => subscription.remove();
  }, []);
  return active;
}

const styles = StyleSheet.create({
  wiped: { justifyContent: 'center', padding: 32 },
  wipedText: { fontSize: 17, lineHeight: 24, textAlign: 'center' },
  screen: { flex: 1, backgroundColor: color.bg },
});
