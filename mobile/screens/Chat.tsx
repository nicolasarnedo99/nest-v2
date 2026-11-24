// The chat, Nest's one screen: type what you want, the on-device model reads it into a search, and the demo shop's products and Bitrefill's show as cards,
// with show-only matches from Circle's Agent Marketplace.
// The model only reads the message: a payment starts only from Buy, then Confirm in the order sheet,
// and a payment the user already made ("I paid 45 AED at Careem") is noted only from Yes on its question.
// After Confirm or Yes the payment runs in a message with a ring around it, read from its activity entry.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import { AudioQuality, IOSOutputFormat, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, type RecordingOptions } from 'expo-audio';
import { Button, Card } from '../ui/kit';
import { MicIcon } from '../ui/icons';
import { color, radius, space, type } from '../ui/theme';
import { money } from '../lib/holdings';
import { quoteShop, searchShop, type ShopProduct, type ShopQuote } from '../lib/shop';
import { maxAedFor, type Intent } from '../lib/chat';
import { bitrefillKind, type BitrefillItem, type BitrefillSession } from '../lib/bitrefill';
import { searchSources } from '../lib/sources';
import { bitrefillSearches, packageLabel, quoteMirror, type MirrorQuote } from '../lib/mirror';
import type { ChatMessage as Message } from '../lib/chat-history';
import { searchMarketplace, type Provider } from '../lib/marketplace';
import { FOLD, folded } from '../lib/fold';
import { isRestaurantSearch, type Restaurant } from '../lib/agentres';
import type { Entry } from '../lib/log';
import type { Strategies } from '../lib/settings';
import { amountFor } from '../lib/strategy';
import { askLine, ring, shareLine } from '../lib/ring';
import { wouldPayLine, type Paying } from '../lib/steps';
import { RunMessage } from './RunMessage';
import { READING_RECEIPT, useReceipt } from './Receipt'; // receipt OCR

// The on-device chat model: the chat waits for it to load.
export type ChatModel = { state: 'loading' } | { state: 'ready' } | { state: 'error'; message: string };
export type Voice = { state: 'loading'; percent: number | null } | { state: 'ready' } | { state: 'error'; message: string };

// 16 kHz mono 16-bit WAV, the input Whisper expects.
const WAV: RecordingOptions = { extension: '.wav', sampleRate: 16000, numberOfChannels: 1, bitRate: 256000,
  ios: { outputFormat: IOSOutputFormat.LINEARPCM, audioQuality: AudioQuality.MAX, linearPCMBitDepth: 16, linearPCMIsBigEndian: false, linearPCMIsFloat: false },
  android: { outputFormat: 'default', audioEncoder: 'default' }, web: {} };
const MAX_VOICE_MS = 60_000;
const MIN_VOICE_MS = 600;
export type ShopAgent = { endpoint: string; wallet: string };
export type Ordered = { amount: string; transaction: string | null } | { error: string; expired: boolean; mayBePaid?: boolean };
export const EXPIRED = 'That price expired, get a new quote';

type Sheet = { product: ShopProduct; notice?: string } & (
  { state: 'quoting' } | { state: 'confirm'; agent: ShopAgent; quote: ShopQuote } | { state: 'error'; error: string });

// A Bitrefill item: packages from detail on Buy, a quote from the mirror, then the mirror order.
type Package = BitrefillItem['packages'][number];
type BSheet = { item: BitrefillItem; packages: Package[]; chosen: number; notice?: string } & (
  { state: 'loading' | 'pick' | 'quoting' } | { state: 'confirm'; agent: ShopAgent; quote: MirrorQuote } | { state: 'error'; error: string });
const KIND = { giftcard: 'Gift card', esim: 'eSIM', topup: 'Top-up' } as const;
const NOT_ISSUED = 'Demo purchase on Arc testnet · the card is not issued';
const NOT_REGISTERED = 'Bitrefill seller not registered yet';

const text = (error: unknown) => error instanceof Error ? error.message : String(error);
const voiceHint = (voice: Voice) => voice.state === 'ready' ? 'Ask Nest…'
  : voice.state === 'loading' ? `Ask Nest…  (voice ${voice.percent === null ? 'loading' : `${voice.percent}%`})`
  : 'Ask Nest…  (no voice)';
const DOUBLE_TAP_MS = 300;

type Table = { restaurant: Restaurant; confirming: boolean }; // a restaurant opened in the chat
type Started = (at: number) => void; // the `at` of the activity entry a payment wrote
const ignore = (_paying: Paying) => undefined; // the ring reads the entry, not the live x402 steps

export function Chat({ model, loadHistory, saveHistory, ask, voice, hear, shop, order, bitrefill, mirror, orderMirror, dine, notePayment, readReceipt, header,
  entries, strategies, retryBuy, openEntry, receiptHint, onReceiptOpen, receiptsOff }: { // receipt OCR: readReceipt
  model: ChatModel; loadHistory(): Message[]; saveHistory(messages: Message[]): void; ask(message: string): Promise<Intent>; voice: Voice; hear(path: string): Promise<string>; shop(): Promise<ShopAgent>;
  order(agent: ShopAgent, title: string, quote: ShopQuote, progress: (paying: Paying) => void, onStart: Started): Promise<Ordered>;
  bitrefill: (() => BitrefillSession) | null; mirror(): Promise<ShopAgent>; orderMirror(agent: ShopAgent, quote: MirrorQuote, progress: (paying: Paying) => void, onStart: Started): Promise<Ordered>;
  dine?(search: string): Promise<{ restaurants: Restaurant[]; transaction: string | null }>; // Agentic Reservations, paid in real USDC on Base
  notePayment(merchant: string, amount: string, onStart: Started): boolean;
  entries: Entry[]; strategies: Strategies; retryBuy(at: number): boolean; openEntry(at: number): void;
  readReceipt(uri: string, contentType: string): Promise<string>; // receipt OCR: read by the receipt reader on Nest's server
  receiptHint?: string; onReceiptOpen?(open: boolean): void; // the first-run walkthrough
  receiptsOff?: boolean; // reading receipts is turned off in Settings
  header: ReactNode; // the screen's top: the mark and the wheel
}) {
  // A payment that never started before the app closed has no entry to follow: it is shown as interrupted, without a ring.
  const [messages, setMessages] = useState<Message[]>(() => loadHistory().map(m => m.run && m.run.at === undefined
    ? { id: m.id, from: m.from, text: `${m.text} · interrupted`, error: true } : m));
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState(false);
  const [receipt, setReceipt] = useState(false); // receipt OCR: the thinking line reads READING_RECEIPT
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [bsheet, setBsheet] = useState<BSheet | null>(null);
  const [noting, setNoting] = useState<{ merchant: string; amount: string } | null>(null); // a payment the user said they made, until Confirm or Cancel
  const live = useRef(new Set<number>()); // payment messages started in this launch: until their entry is written they spin
  const requote = useRef(new Map<number, () => void>()); // an order's Try again opens a fresh quote; kept for this launch only
  const nextId = useRef(messages.reduce((top, m) => Math.max(top, m.id + 1), 0));
  const confirming = useRef(false); // two quick taps can both pass the state check before the re-render
  const [dining, setDining] = useState<number | null>(null); // the Agentic Reservations offer being paid
  const [table, setTable] = useState<Table | null>(null);
  // Pays the search once: the offer becomes its restaurants, or an error line; it is never offered again, so it can't be paid twice.
  const payDining = async (id: number, search: string) => {
    if (!dine || dining !== null) return;
    setDining(id);
    try {
      const { restaurants, transaction } = await dine(search);
      patch(id, m => ({ ...m, dining: { search, restaurants, transaction } }));
    } catch (error) {
      patch(id, m => ({ id: m.id, from: 'nest', text: `Agentic Reservations: ${text(error)}`, error: true }));
    } finally { setDining(null); }
  };
  const list = useRef<ScrollViewInstance>(null);
  const add = (message: Omit<Message, 'id'>) => setMessages(all => [...all, { id: nextId.current++, ...message }]);
  const patch = (id: number, change: (m: Message) => Message) => setMessages(all => all.map(m => m.id === id ? change(m) : m));
  // A payment message, spinning from now on; `onStart` links it to its entry once the run writes one.
  const startRun = (text: string): [number, Started] => {
    const id = nextId.current++;
    live.current.add(id);
    setMessages(all => [...all, { id, from: 'nest', text, run: {} }]);
    return [id, at => patch(id, m => ({ ...m, run: { ...m.run, at } }))];
  };
  // A run that ended before writing an entry (the wallet was not open, Nest was busy) becomes a plain error line.
  const stopRun = (id: number, error: string) => { live.current.delete(id); patch(id, m => ({ id: m.id, from: m.from, text: `${m.text} · ${error}`, error: true })); };
  useEffect(() => saveHistory(messages), [messages]); // every change is written, so a force-quit keeps the conversation

  const send = async (spoken?: string) => {
    const message = (spoken ?? draft).trim();
    if (!message || thinking || model.state !== 'ready') return;
    if (spoken === undefined) setDraft('');
    add({ from: 'you', text: message, voice: spoken !== undefined }); setThinking(true); setNoting(null);
    try {
      // A restaurant ask goes straight to Circle's Agent Marketplace: the chat model was trained on products and payments only, and
      // answered these with "What are you looking for?". shortcut: code routes it, until the model learns restaurant searches.
      if (dine && isRestaurantSearch(message)) {
        add({ from: 'nest', text: 'Looking in Circle\'s Agent Marketplace for restaurants.' });
        const providers = await searchMarketplace('restaurant').catch(() => [] as Provider[]);
        if (providers.length) add({ from: 'nest', text: '', marketplace: providers });
        add({ from: 'nest', text: '', dining: { search: message } });
        return;
      }
      const intent = await ask(message);
      // A payment gets one message, the invest question, instead of the model's reply and then the question.
      if (intent.intent === 'paid') setNoting({ merchant: intent.merchant, amount: intent.amount });
      else add({ from: 'nest', text: intent.reply });
      if (intent.intent === 'search' && intent.query.trim()) {
        // The sources at once; each failure is its own line, and the shop's answer always shows first. searchSources picks them.
        const sources = searchSources(message, intent.query);
        const fromShop = !sources.shop ? null : (async (): Promise<Omit<Message, 'id'>> => {
          try {
            const agent = await shop();
            const products = (await searchShop(agent.endpoint, intent.query, maxAedFor(intent))).slice(0, 10);
            return products.length ? { from: 'nest', text: '', products } : { from: 'nest', text: 'Nothing in the demo shop matches that.' };
          } catch (error) { return { from: 'nest', text: `Shop unavailable: ${text(error)}. Nothing was paid.`, error: true }; }
        })();
        const fromBitrefill = !sources.bitrefill ? null : (async (): Promise<Omit<Message, 'id'>> => {
          if (!bitrefill) return { from: 'nest', text: NOT_REGISTERED };
          try {
            const session = bitrefill();
            const found = (await Promise.all(bitrefillSearches(intent, bitrefillKind(intent.query)).map(q => session.search(q.kind, q.query, q.country)))).flat().slice(0, 10);
            return found.length ? { from: 'nest', text: '', bitrefill: found } : { from: 'nest', text: 'Nothing on Bitrefill matches that.' };
          } catch (error) { return { from: 'nest', text: `Bitrefill unavailable: ${text(error)}. Nothing was paid.`, error: true }; }
        })();
        // Show-only: Circle's Agent Marketplace lists x402 sellers Nest never pays; a failure is a line, never a failed search.
        const fromMarketplace = searchMarketplace(intent.query).then((providers): Omit<Message, 'id'> => providers.length
          ? { from: 'nest', text: '', marketplace: providers } : { from: 'nest', text: `Nothing for '${intent.query}' in Circle's Agent Marketplace yet` },
          (error): Omit<Message, 'id'> => { console.warn('Circle discovery failed:', error); return { from: 'nest', text: "Circle's Agent Marketplace is unreachable right now", error: true }; });
        for (const message of await Promise.all([fromShop, fromBitrefill, fromMarketplace].filter(found => found !== null))) add(message);
        // A restaurant search: the one marketplace service Nest can pay, offered behind its own Pay tap.
        // The user's own words count too: the model may keep only the place ("West Village") as the query.
        if (dine && sources.dining) add({ from: 'nest', text: '', dining: { search: message } }); // the user's words keep "in the West Village"
      }
    } catch (error) { add({ from: 'nest', text: `The model failed: ${text(error)}`, error: true }); }
    finally { setThinking(false); }
  };

  // A voice message: hold to record, release to send. Whisper turns it into text on the phone, and the text goes through `send`
  // like a typed message, so a voice message can never pay either.
  const recorder = useAudioRecorder(WAV);
  const [recording, setRecording] = useState<number | null>(null); // when recording started
  const [hearingNow, setHearingNow] = useState(false);
  const held = useRef(false);
  const voiceBusy = useRef(false); // one voice message at a time, from the first press until it is sent or dropped
  const startedAt = useRef<number | null>(null); // a ref, so the 60 s timer's stop sees it
  const limit = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idle = () => setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
  // Unmounting mid-recording (Replay setup, or a cleared history): stop the timer and give the microphone back.
  useEffect(() => () => { if (limit.current) clearTimeout(limit.current); void idle(); }, []);
  const startVoice = async () => {
    if (voice.state !== 'ready' || thinking || voiceBusy.current) return;
    voiceBusy.current = true; held.current = true;
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) { add({ from: 'nest', text: "Microphone access is off. Turn it on in Settings, or use the keyboard's dictation.", error: true }); voiceBusy.current = false; return; }
      if (!held.current) { voiceBusy.current = false; return; } // released while the permission prompt was up
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (!held.current) { await idle(); voiceBusy.current = false; return; } // released while preparing
      recorder.record();
      startedAt.current = Date.now();
      setRecording(startedAt.current);
      limit.current = setTimeout(() => void stopVoice(), MAX_VOICE_MS);
    } catch (error) { await idle(); voiceBusy.current = false; add({ from: 'nest', text: `Recording failed: ${text(error)}`, error: true }); }
  };
  const stopVoice = async () => {
    held.current = false;
    if (limit.current) { clearTimeout(limit.current); limit.current = null; }
    const started = startedAt.current;
    if (started === null) return;
    startedAt.current = null;
    setHearingNow(true); // before the stop, so the mic stays off until this message is done
    setRecording(null);
    try {
      try { await recorder.stop(); } finally { await idle(); }
      if (Date.now() - started < MIN_VOICE_MS) { add({ from: 'nest', text: 'Hold the mic while you talk, then let go to send.' }); return; }
      if (!recorder.uri) throw new Error('no recording file');
      const heard = await hear(recorder.uri);
      if (!heard) { add({ from: 'nest', text: "Didn't catch that, hold and try again." }); return; }
      setHearingNow(false);
      await send(heard);
    } catch (error) { add({ from: 'nest', text: `Voice message failed: ${text(error)}`, error: true }); }
    finally { setHearingNow(false); voiceBusy.current = false; }
  };

  // A fresh quote each time: the price may have changed, and a quote can be used once.
  const getQuote = async (product: ShopProduct, notice?: string) => {
    setSheet({ product, notice, state: 'quoting' });
    try {
      const agent = await shop();
      const quote = await quoteShop(agent.endpoint, product.id);
      setSheet({ product, notice, state: 'confirm', agent, quote });
    } catch (error) {
      setSheet({ product, state: 'error', error: text(error) === 'Shop answered 409' ? EXPIRED : `Could not get a price: ${text(error)}. Nothing was paid.` });
    }
  };

  // Confirm closes the sheet; the order runs in a chat message with a ring, and its Try again opens a fresh quote.
  const confirm = async () => {
    if (sheet?.state !== 'confirm' || confirming.current) return;
    confirming.current = true;
    const { product, agent, quote } = sheet;
    setSheet(null);
    const [id, started] = startRun(`Buy ${product.title} · ${money(BigInt(quote.quote.amount))} USDC`);
    requote.current.set(id, () => void getQuote(product));
    let entered = false;
    try {
      const result = await order(agent, product.title, quote, ignore, at => { entered = true; started(at); });
      if ('error' in result && !entered) stopRun(id, result.error);
    } finally { confirming.current = false; }
  };

  // Buy on a Bitrefill card: its packages and prices, the cheapest picked first.
  const openBitrefill = async (item: BitrefillItem) => {
    setBsheet({ item, packages: [], chosen: 0, state: 'loading' });
    try {
      if (!bitrefill) throw new Error(NOT_REGISTERED);
      const { packages, fromUsd } = await bitrefill().detail(item.slug);
      if (!packages.length) throw new Error('Bitrefill lists no packages for it');
      setBsheet({ item, packages, chosen: Math.max(0, packages.findIndex(p => p.priceUsd === fromUsd)), state: 'pick' });
    } catch (error) { setBsheet({ item, packages: [], chosen: 0, state: 'error', error: `Could not read Bitrefill: ${text(error)}. Nothing was paid.` }); }
  };

  // A fresh mirror quote each time, like the shop's: the mirror checks the price with Bitrefill, and a quote can be used once.
  const quoteBitrefill = async (b: BSheet, notice?: string) => {
    const { item, packages, chosen } = b;
    setBsheet({ item, packages, chosen, notice, state: 'quoting' });
    try {
      const agent = await mirror();
      const quote = await quoteMirror(agent.endpoint, item.slug, packages[chosen].value);
      setBsheet({ item, packages, chosen, notice, state: 'confirm', agent, quote });
    } catch (error) { setBsheet({ item, packages, chosen, state: 'error', error: `Could not get a price: ${text(error)}. Nothing was paid.` }); }
  };

  const confirmBitrefill = async () => {
    if (bsheet?.state !== 'confirm' || confirming.current) return;
    confirming.current = true;
    const { item, packages, chosen, agent, quote } = bsheet;
    setBsheet(null);
    const [id, started] = startRun(`Buy ${item.name} · ${money(BigInt(quote.quote.amount))} USDC`);
    requote.current.set(id, () => void quoteBitrefill({ item, packages, chosen, state: 'pick' }));
    let entered = false;
    try {
      const result = await orderMirror(agent, quote, ignore, at => { entered = true; started(at); });
      if ('error' in result && !entered) stopRun(id, result.error);
    } finally { confirming.current = false; }
  };

  // Yes hands the payment to App, which decides it like a card tap; the message with the ring follows its entry.
  const notePaid = () => {
    if (!noting) return;
    const { merchant, amount } = noting;
    const [id, started] = startRun(askLine(merchant, amountFor(strategies, amount)).replace(/\?$/, ''));
    if (!notePayment(merchant, amount, started)) { // the question stays for a retry
      live.current.delete(id);
      setMessages(all => all.filter(m => m.id !== id));
      add({ from: 'nest', text: 'Nest is still noting the last payment, try again in a moment.', error: true }); return;
    }
    setNoting(null);
  };

  // Try again, once: the buy alone when the lookup was paid, the whole decision when it never got that far, a fresh quote for an order.
  const retry = (m: Message, entry: Entry | undefined, kind: 'decide' | 'buy' | 'order') => {
    const at = m.run?.at;
    if (kind === 'order') { requote.current.get(m.id)?.(); patch(m.id, x => ({ ...x, run: { ...x.run, retried: true } })); return; }
    if (kind === 'buy') {
      if (at === undefined || !retryBuy(at)) { add({ from: 'nest', text: 'Nest is busy with another payment, try again in a moment.', error: true }); return; }
      patch(m.id, x => ({ ...x, run: { ...x.run, retried: true } })); return;
    }
    if (!entry) return;
    if (!notePayment(entry.merchant, entry.amount ?? '', next => patch(m.id, x => ({ ...x, run: { at: next, retried: true } })))) {
      add({ from: 'nest', text: 'Nest is still noting the last payment, try again in a moment.', error: true }); return;
    }
    live.current.add(m.id);
    patch(m.id, x => ({ ...x, run: { retried: true } })); // spins until the new decision writes its entry
  };

  // A payment message: the ring while its entry runs; a run from an earlier launch whose entry is gone is plain text.
  const runLine = (m: Message) => {
    const at = m.run?.at;
    const entry = at === undefined ? undefined : entries.find(e => e.at === at);
    if (!entry && !live.current.has(m.id)) return <View key={m.id} style={[s.bubble, s.nest]}><Text style={s.bubbleText}>{m.text}</Text></View>;
    const r = ring(entry, m.text);
    const canRetry = r.state === 'failed' && r.retry !== null && !m.run?.retried && (r.retry !== 'order' || requote.current.has(m.id));
    const note = entry && 'order' in entry && entry.order.seller === 'bitrefill' ? NOT_ISSUED : undefined;
    return <RunMessage key={m.id} ring={r} note={note} canRetry={canRetry} onRetry={() => { if (r.state === 'failed' && r.retry) retry(m, entry, r.retry); }}
      onOpen={entry ? () => openEntry(entry.at) : undefined} />;
  };

  const open = sheet !== null || bsheet !== null;
  // A double tap on the chat reads a receipt (receipt OCR); single taps on messages and buttons still go to them.
  const [pickReceipt, receiptSheet] = useReceipt({ read: readReceipt, ask, add, note: setNoting, setBusy: busy => { setThinking(busy); setReceipt(busy); },
    hint: receiptHint, onOpenChange: onReceiptOpen });
  const lastTap = useRef(0);
  const receiptOff = () => receiptsOff === true || model.state !== 'ready' || thinking || hearingNow || recording !== null || open;
  const tapped = () => {
    const now = Date.now();
    if (now - lastTap.current > DOUBLE_TAP_MS) { lastTap.current = now; return; }
    lastTap.current = 0;
    if (!receiptOff()) pickReceipt();
  };

  if (model.state !== 'ready') return (
    <View style={s.screen}>
      {header}
      <View style={s.list}>
        {model.state === 'loading'
          ? <Text style={s.muted}>Loading the model…</Text>
          : <Text style={s.error}>Could not load the model: {model.message}</Text>}
      </View>
    </View>
  );

  return (
    <View style={s.screen}>
      {header}
      <ScrollView ref={list} style={s.list} contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}>
        <Pressable style={s.messages} onPress={tapped} accessibilityLabel="Messages" accessibilityHint="Opens a receipt to read"
          onAccessibilityTap={() => { if (!receiptOff()) pickReceipt(); }}>
        {messages.map(m => m.products
          ? <Folded key={m.id} label="Demo shop (Amazon.ae prices)" items={m.products}
              render={p => <ProductCard key={p.id} product={p} onBuy={() => void getQuote(p)} disabled={open} />} />
          : m.bitrefill
          ? <Folded key={m.id} label="Bitrefill (live)" items={m.bitrefill}
              render={i => <BitrefillCard key={i.slug} item={i} onBuy={() => void openBitrefill(i)} disabled={open} />} />
          : m.marketplace
          ? <Folded key={m.id} label="In Circle's Agent Marketplace" items={m.marketplace} render={p => <ProviderCard key={p.name} provider={p} />}
              note="Found through Circle's Discovery API · not bought by Nest" />
          : m.dining
          ? m.dining.restaurants
            ? <Folded key={m.id} label="Agentic Reservations · paid 0.01 USDC on Base" items={m.dining.restaurants}
                render={r => <RestaurantCard key={r.name} restaurant={r} onOpen={() => setTable({ restaurant: r, confirming: false })} />}
                note={m.dining.restaurants.length ? 'Blackbird catalog, specials refreshed daily · real USDC, not a demo' : 'No Blackbird restaurant matches that (mostly New York and San Francisco)'}
                link={m.dining.transaction ? { title: 'See the payment on Basescan ↗', url: `https://basescan.org/tx/${m.dining.transaction}` } : undefined} />
            : <Card key={m.id} style={s.product}>
                <Text style={s.label}>IN CIRCLE'S AGENT MARKETPLACE</Text>
                <Text style={s.title}>Agentic Reservations</Text>
                <Text style={s.muted}>Restaurants and today's specials from Blackbird, mostly New York and San Francisco</Text>
                <Text style={s.muted}>0.01 USDC a search · real USDC on Base, paid over x402 from this phone</Text>
                <Button title={dining === m.id ? 'Paying 0.01 USDC…' : 'Pay 0.01 USDC and search'} disabled={dining !== null}
                  onPress={() => void payDining(m.id, m.dining!.search)} />
              </Card>
          : m.run ? runLine(m)
          : <View key={m.id} style={[s.bubble, m.from === 'you' ? s.you : s.nest]}>
              {m.voice && <Text style={s.voiceLabel}>Voice message</Text>}
              <Text style={[s.bubbleText, m.from === 'you' && s.youText, m.error && s.error]}>{m.text}</Text>
            </View>)}
        {noting && <View style={[s.bubble, s.nest, s.ask]}>
          <Text style={s.bubbleText}>{askLine(noting.merchant, amountFor(strategies, noting.amount))}</Text>
          <Text style={s.muted}>{shareLine(strategies, noting.amount)}</Text>
          <View style={s.yes}><Button title="Yes" disabled={open} onPress={notePaid} /></View>
        </View>}
        {hearingNow && <Text style={s.muted}>Turning your voice message into text…</Text>}
        {thinking && <Text style={s.muted}>{receipt ? READING_RECEIPT : 'Reading your message…'}</Text>}{/* receipt OCR */}
        </Pressable>
      </ScrollView>
      <View style={s.compose}>
        {/* The field stays mounted while recording, so an open keyboard stays open; only its placeholder changes. */}
        <TextInput style={[s.input, recording !== null && s.recording]} value={draft} onChangeText={setDraft}
          placeholder={recording !== null ? 'Recording…' : voiceHint(voice)} placeholderTextColor={recording !== null ? color.text : color.tabOff}
          editable={!thinking && !hearingNow} returnKeyType="send" onSubmitEditing={() => void send()} />
        {draft.trim()
          ? <View style={s.send}><Button title="Send" disabled={thinking} onPress={() => void send()} /></View>
          : <Pressable style={[s.mic, recording !== null && s.micOn, (voice.state !== 'ready' || thinking || hearingNow) && s.off]}
              disabled={voice.state !== 'ready' || thinking || hearingNow} onPressIn={() => void startVoice()} onPressOut={() => void stopVoice()}
              accessibilityRole="button" accessibilityLabel="Hold to record a voice message">
              <MicIcon size={22} tint={recording !== null ? color.onPrimary : color.text} />
            </Pressable>}
      </View>
      {receiptSheet}
      {sheet && <OrderSheet sheet={sheet} onConfirm={() => void confirm()} onRequote={() => void getQuote(sheet.product)}
        onClose={() => setSheet(null)} />}
      {table && <RestaurantSheet table={table} onReserve={() => setTable({ ...table, confirming: true })} onClose={() => setTable(null)}
        onConfirm={() => { add({ from: 'nest', text: `Demo reservation at ${table.restaurant.name}, table for 2 · nothing was booked` }); setTable(null); }} />}
      {bsheet && <BitrefillSheet sheet={bsheet} onPick={chosen => setBsheet({ ...bsheet, chosen } as BSheet)}
        onQuote={() => void quoteBitrefill(bsheet)} onConfirm={() => void confirmBitrefill()} onClose={() => setBsheet(null)} />}
    </View>
  );
}

// One source's options in the chat: 3 on screen, the rest behind "Show N more".
function Folded<T>({ label, items, render, note, link }: { label: string; items: T[]; render(item: T): ReactNode; note?: string; link?: { title: string; url: string } }) {
  const [open, setOpen] = useState(false);
  const shown = folded(items, open);
  return (
    <View style={s.group}>
      <Text style={s.label}>{label}</Text>
      {shown.items.map(render)}
      <More total={items.length} open={open} hidden={shown.hidden} onToggle={() => setOpen(!open)} />
      {note ? <Text style={s.muted}>{note}</Text> : null}
      {link ? <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(link.url)}><Text style={s.moreText}>{link.title}</Text></Pressable> : null}
    </View>
  );
}

const restaurantLine = (r: Restaurant) => [r.cuisine, r.place, r.price].filter(Boolean).join(' · ');

// Tapping opens the restaurant in Nest, never its website: the reservation stays in the chat.
function RestaurantCard({ restaurant: r, onOpen }: { restaurant: Restaurant; onOpen(): void }) {
  const line = restaurantLine(r);
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Opens the restaurant to reserve" onPress={onOpen}>
      <Card style={s.product}>
        <Text style={s.title}>{r.name}</Text>
        {line ? <Text style={s.muted}>{line}</Text> : null}
        {r.specials.length ? <Text style={s.muted}>{r.specials.slice(0, 2).join(' · ')}</Text> : null}
      </Card>
    </Pressable>
  );
}

function More({ total, open, hidden, onToggle }: { total: number; open: boolean; hidden: number; onToggle(): void }) {
  if (total <= FOLD || (!open && hidden === 0)) return null;
  return (
    <Pressable accessibilityRole="button" onPress={onToggle} style={s.more}>
      <Text style={s.moreText}>{open ? 'Show fewer' : `Show ${hidden} more`}</Text>
    </Pressable>
  );
}

function BitrefillCard({ item, onBuy, disabled }: { item: BitrefillItem; onBuy(): void; disabled: boolean }) {
  return (
    <Card style={s.product}>
      <Text style={s.title}>{item.name}</Text>
      <Text style={s.muted}>{KIND[item.kind]}{item.country ? ` · ${item.country}` : ''} · live price on Buy</Text>
      <Button kind="secondary" title="Buy" disabled={disabled} onPress={onBuy} />
    </Card>
  );
}

// A listing to read, not a link: the chat never sends you out to a seller's site.
function ProviderCard({ provider: p }: { provider: Provider }) {
  const details = [p.price === null ? null : `from ${money(BigInt(p.price))} USDC`, p.networks.join(', ') || null].filter(Boolean).join(' · ');
  return (
    <Card style={s.product}>
      <Text style={s.title}>{p.name}</Text>
      {p.line ? <Text style={s.muted}>{p.line}</Text> : null}
      {details ? <Text style={s.muted}>{details}</Text> : null}
    </Card>
  );
}

// A paid restaurant result, opened in Nest: its specials, then a reservation that stops before booking, and says so.
function RestaurantSheet({ table, onReserve, onConfirm, onClose }: { table: Table; onReserve(): void; onConfirm(): void; onClose(): void }) {
  const r = table.restaurant;
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <ScrollView style={s.sheet} contentContainerStyle={s.sheetBody}>
        <Text style={s.label}>{table.confirming ? 'CONFIRM RESERVATION' : 'AGENTIC RESERVATIONS'}</Text>
        <Text style={s.heading}>{r.name}</Text>
        {restaurantLine(r) ? <Text style={s.muted}>{restaurantLine(r)}</Text> : null}
        {!table.confirming && <Card style={s.step}>
          <Text style={s.title}>Today's specials</Text>
          {r.specials.length ? r.specials.map(sp => <Text key={sp} style={s.muted}>{sp}</Text>) : <Text style={s.muted}>No specials today</Text>}
        </Card>}
        {table.confirming && <Card style={s.step}>
          <Text style={s.total}>Table for 2</Text>
          <Text style={s.muted}>Demo reservation · nothing is booked: a real one needs a linked Resy account</Text>
        </Card>}
        <Button title={table.confirming ? 'Confirm' : 'Reserve a table'} onPress={table.confirming ? onConfirm : onReserve} />
        <Button kind="secondary" title="Cancel" onPress={onClose} />
      </ScrollView>
    </Modal>
  );
}

function BitrefillSheet({ sheet, onPick, onQuote, onConfirm, onClose }: {
  sheet: BSheet; onPick(chosen: number): void; onQuote(): void; onConfirm(): void; onClose(): void;
}) {
  const quoted = 'quote' in sheet ? sheet.quote : null;
  const q = quoted?.quote ?? null;
  const [open, setOpen] = useState(false);
  const packages = folded(sheet.packages, open, sheet.chosen); // the picked package is never folded away
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <ScrollView style={s.sheet} contentContainerStyle={s.sheetBody}>
        <Text style={s.label}>CONFIRM ORDER</Text>
        <Text style={s.heading}>{sheet.item.name}</Text>
        <Text style={s.muted}>{KIND[sheet.item.kind]}{sheet.item.country ? ` · ${sheet.item.country}` : ''} · found on Bitrefill</Text>
        {sheet.notice && <Text style={s.error}>{sheet.notice}</Text>}
        {sheet.state === 'loading' && <Text style={s.muted}>Getting the packages from Bitrefill…</Text>}
        {sheet.state === 'pick' && <>
          {packages.items.map((p, i) => (
            <Pressable key={p.value} accessibilityRole="radio" accessibilityState={{ selected: i === sheet.chosen }} onPress={() => onPick(i)}
              style={[s.package, i === sheet.chosen && s.packageOn]}>
              <Text style={s.title}>{p.value}</Text>
              <Text style={s.muted}>{p.priceUsd} USD at Bitrefill</Text>
            </Pressable>))}
          <More total={sheet.packages.length} open={open} hidden={packages.hidden} onToggle={() => setOpen(!open)} />
          <Button title="Get the price" onPress={onQuote} />
          <Button kind="secondary" title="Cancel" onPress={onClose} />
        </>}
        {sheet.state === 'quoting' && <Text style={s.muted}>Checking the price with Bitrefill…</Text>}
        {q && <Card style={s.step}>
          <Text style={s.total}>{money(BigInt(q.amount))} USDC</Text>
          <Text style={s.muted}>{packageLabel(q.packageValue, q.packageCurrency)} · {q.priceUsd} USD at Bitrefill</Text>
          <Text style={s.muted}>Price checked with Bitrefill just now</Text>
          <Text style={s.muted}>{quoted && wouldPayLine(quoted.wouldPay)}; here it is a demo purchase on Arc testnet · the card is not issued</Text>
        </Card>}
        {sheet.state === 'error' && <Text style={s.error}>{sheet.error}</Text>}
        {sheet.state === 'confirm' && <>
          <Button title="Confirm" onPress={onConfirm} />
          <Button kind="secondary" title="Cancel" onPress={onClose} />
        </>}
        {sheet.state === 'error' && <>
          {sheet.packages.length > 0 && <Button title="Get a new quote" onPress={onQuote} />}
          <Button kind="secondary" title="Close" onPress={onClose} />
        </>}
        {(sheet.state === 'quoting' || sheet.state === 'loading') && <Button kind="secondary" title="Cancel" onPress={onClose} />}
      </ScrollView>
    </Modal>
  );
}

function ProductCard({ product, onBuy, disabled }: { product: ShopProduct; onBuy(): void; disabled: boolean }) {
  return (
    <Card style={s.product}>
      <Text style={s.title}>{product.title}</Text>
      <Text style={s.price}>AED {product.priceAed} <Text style={s.muted}>≈ {Number(product.approxUsdt).toFixed(2)} USDC</Text></Text>
      <Text style={s.muted}>{product.verified ? `recorded price, Amazon.ae, ${product.recordedAt}` : 'sample price'}</Text>
      <Button kind="secondary" title="Buy" disabled={disabled} onPress={onBuy} />
    </Card>
  );
}

const source = ({ source, checkedAt }: ShopQuote['quote']) =>
  source === 'live' ? 'checked at Amazon.ae in the last 5 minutes' : source === 'sample' ? 'sample price' : `recorded price, Amazon.ae, ${checkedAt}`;

function OrderSheet({ sheet, onConfirm, onRequote, onClose }: {
  sheet: Sheet; onConfirm(): void; onRequote(): void; onClose(): void;
}) {
  const quote = 'quote' in sheet ? sheet.quote.quote : null;
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <ScrollView style={s.sheet} contentContainerStyle={s.sheetBody}>
        <Text style={s.label}>CONFIRM ORDER</Text>
        <Text style={s.heading}>{sheet.product.title}</Text>
        {sheet.notice && <Text style={s.error}>{sheet.notice}</Text>}
        {sheet.state === 'quoting' && <Text style={s.muted}>Getting the price…</Text>}
        {quote && <Card style={s.step}>
          <Text style={s.total}>{money(BigInt(quote.amount))} USDC</Text>
          <Text style={s.muted}>AED {quote.priceAed} at 3.6725 AED = 1 USDC</Text>
          <Text style={s.muted}>{source(quote)}</Text>
          <Text style={s.muted}>Demo order, not shipped</Text>
        </Card>}
        {sheet.state === 'error' && <Text style={s.error}>{sheet.error}</Text>}
        {sheet.state === 'confirm' && <>
          <Button title="Confirm" onPress={onConfirm} />
          <Button kind="secondary" title="Cancel" onPress={onClose} />
        </>}
        {sheet.state === 'error' && <>
          <Button title="Get a new quote" onPress={onRequote} />
          <Button kind="secondary" title="Close" onPress={onClose} />
        </>}
        {sheet.state === 'quoting' && <Button kind="secondary" title="Cancel" onPress={onClose} />}
      </ScrollView>
    </Modal>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg, paddingTop: 60, paddingHorizontal: space.screen, gap: space.gap },
  list: { flex: 1 },
  scroll: { flexGrow: 1 },
  messages: { flexGrow: 1, gap: 10, paddingBottom: 12 },
  bubble: { maxWidth: '85%', borderRadius: radius.card, paddingVertical: 10, paddingHorizontal: 14 },
  you: { alignSelf: 'flex-end', backgroundColor: color.off },
  nest: { alignSelf: 'flex-start', backgroundColor: color.panel },
  bubbleText: { fontSize: type.body, color: color.text },
  youText: { color: color.text },
  product: { padding: 16, gap: 6 },
  group: { gap: 10 },
  package: { padding: 14, borderRadius: 12, borderWidth: 1, borderColor: color.hairline, backgroundColor: color.panel, gap: 2 },
  packageOn: { borderColor: color.primary, borderWidth: 2 },
  title: { fontSize: type.body, fontWeight: '600', color: color.text },
  price: { fontSize: 17, fontWeight: '700', color: color.text },
  compose: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 28 },
  input: { flex: 1, borderWidth: 1, borderColor: color.hairline, borderRadius: radius.pill, paddingVertical: 12, paddingHorizontal: 18, fontSize: 16, color: color.text, backgroundColor: color.panel },
  send: { width: 88 },
  mic: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: color.hairline, backgroundColor: color.panel },
  micOn: { backgroundColor: color.text, borderColor: color.text },
  off: { opacity: 0.4 },
  recording: { fontWeight: '600' },
  voiceLabel: { fontSize: type.tiny, color: color.muted, marginBottom: 2 },
  sheet: { flex: 1, backgroundColor: color.bg },
  sheetBody: { padding: space.screen, paddingBottom: 30, gap: space.gap },
  label: { fontSize: type.tiny, fontWeight: '600', color: color.muted, letterSpacing: 0.4 },
  heading: { fontSize: type.heading, fontWeight: '800', letterSpacing: -0.4, color: color.text },
  step: { padding: 16, gap: 4 },
  total: { fontSize: 28, fontWeight: '800', color: color.text },
  muted: { fontSize: type.small, color: color.muted },
  error: { fontSize: type.small, color: color.error },
  ask: { gap: 6 },
  yes: { alignSelf: 'flex-start', minWidth: 96, marginTop: 4 },
  more: { alignSelf: 'flex-start', paddingVertical: 6 },
  moreText: { fontSize: type.small, fontWeight: '600', color: color.primary },
});
