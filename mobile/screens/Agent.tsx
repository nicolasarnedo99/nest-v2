// The settings sheet, from the wheel, one box each: the model, saving and its limits, the investment strategy, who reads receipts,
// where things run, and memory. The wallet's balance is on the portfolio page; its address and test funds are here too.
import { useState, type ReactNode } from 'react';
import { Linking, Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { Button, Card, LimitRow, Slider } from '../ui/kit';
import { color, radius, space, type } from '../ui/theme';
import { DEFAULT_MAX_DAY, PICKS, READERS, agentBudget, limitText, type MODELS, type ModelId, type PickId, type ReaderId, type Strategies } from '../lib/settings';
import { MINIMUM_BUY } from '../../server/money';
import { money } from '../lib/holdings';
import { gb, type MemoryLog } from '../lib/memory';
import { txUrl } from '../lib/explorer';
import type { TestFunds } from '../lib/faucet';
import { clock } from './Activity';

export type Balance = { value: bigint; at: number } | { error: string; last?: { value: bigint; at: number } } | null;

export const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

// Circle's faucet sends test USDC on Arc testnet. The share sheet copies the address first, then the faucet opens to paste it.
const FAUCET = 'https://faucet.circle.com';
// One tap asks morty for 5 test USDC on Arc. If that fails (the supply is empty, or this wallet already had some today),
// it says why and offers Circle's faucet, where you choose Arc Testnet and paste the address.
export function AddFunds({ address, add }: { address: string; add(): Promise<TestFunds> }) {
  const [state, setState] = useState<{ adding: true } | { added: TestFunds } | { error: string } | null>(null);
  const tap = () => { setState({ adding: true }); add().then(added => setState({ added }), error => setState({ error: error instanceof Error ? error.message : String(error) })); };
  const adding = state !== null && 'adding' in state;
  return (
    <View style={s.funds}>
      <Button kind="secondary" title={adding ? 'Adding…' : 'Add test funds'} disabled={adding} onPress={tap} />
      {state && 'added' in state && <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(txUrl(state.added.transaction, true))}>
        <Text style={s.small}>Added {state.added.amount} test USDC on Arc testnet · <Text style={s.link}>see the transfer</Text></Text>
      </Pressable>}
      {state && 'error' in state && <>
        <Text style={s.small}>{state.error}</Text>
        <Pressable accessibilityRole="link" onPress={() => void Share.share({ message: address }).then(() => Linking.openURL(FAUCET))}>
          <Text style={s.link}>Use Circle's faucet instead: choose Arc Testnet and paste your address</Text>
        </Pressable>
      </>}
    </View>
  );
}

// The wallet's USDC balance, or why it could not be read, with the last one that was.
export function BalanceLine({ balance }: { balance: Balance }) {
  if (balance === null) return <Text style={s.value}>…</Text>;
  if ('value' in balance) return <Text style={s.value}>{money(balance.value)} USDC</Text>;
  return (
    <View style={s.text}>
      <Text style={s.value}>Balance unavailable</Text>
      <Text style={s.small} numberOfLines={2}>{balance.last ? `Last read ${money(balance.last.value)} USDC at ${clock(balance.last.at)}. ` : ''}{balance.error}</Text>
    </View>
  );
}

// A dropdown: the model in use, and on tap every model with its download size. Choosing one downloads it the first time.
function ModelPicker({ models, modelChoice, choose, disabled }: { models: typeof MODELS; modelChoice: ModelId; choose(id: ModelId): void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const chosen = models.find(m => m.id === modelChoice);
  return (
    <View style={[s.picker, disabled && s.off]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open, disabled }} disabled={disabled} onPress={() => setOpen(!open)} style={s.pickerRow}>
        <Text style={[s.value, s.pickerName]}>{chosen?.name ?? modelChoice}</Text>
        <Text style={s.chevron}>{open ? '▴' : '▾'}</Text>
      </Pressable>
      {open && models.map(m => (
        <Pressable key={m.id} accessibilityRole="radio" accessibilityState={{ selected: m.id === modelChoice }} disabled={disabled}
          onPress={() => { setOpen(false); if (m.id !== modelChoice) choose(m.id); }} style={[s.pickerRow, s.pickerOption]}>
          <View style={s.pickerName}>
            <Text style={s.value}>{m.name}</Text>
            <Text style={s.small}>{m.download}</Text>
          </View>
          {m.id === modelChoice && <Text style={s.chevron}>✓</Text>}
        </Pressable>
      ))}
    </View>
  );
}

const WHERE = [['Model', 'On this phone'], ['Merchant match', 'On this phone, against an S&P 500 brand table'], ['Receipts', "On a MacBook, through Nest's server"], ['Wallet key', "In this phone's Keychain"], ['Activity', 'On this phone'],
  ['Lookups', 'Paid over x402 to the lookup service']] as const;
// Who reads receipt photos, one tap to choose, like the strategy.
export function ReaderPicker({ receipts = 'own', setReceipts, withOff = true }: { receipts?: ReaderId; setReceipts(id: ReaderId): void; withOff?: boolean }) {
  return (
    <View style={s.picker}>
      {READERS.filter(r => withOff || r.id !== 'off').map((r, i) => (
        <Pressable key={r.id} accessibilityRole="radio" accessibilityState={{ selected: r.id === receipts }} onPress={() => setReceipts(r.id)}
          style={[s.pickerRow, i > 0 && s.pickerOption]}>
          <View style={s.pickerName}><Text style={s.value}>{r.name}</Text><Text style={s.small}>{r.detail}</Text></View>
          {r.id === receipts && <Text style={s.chevron}>✓</Text>}
        </Pressable>
      ))}
    </View>
  );
}
// Which wallet pays on Arc, chosen in Setup's wallet step: this phone's own, or the Circle Agent Wallet.
const WALLETS = [{ id: 'phone', name: "This phone's wallet", detail: 'A key made and kept on this phone' },
  { id: 'circle', name: 'Circle Agent Wallet', detail: 'Log in with your email: Circle signs, this phone approves each payment' }] as const;
export function WalletPicker({ kind, choose }: { kind: 'phone' | 'circle'; choose(kind: 'phone' | 'circle'): void }) {
  return (
    <View style={s.picker}>
      {WALLETS.map((w, i) => (
        <Pressable key={w.id} accessibilityRole="radio" accessibilityState={{ selected: w.id === kind }} onPress={() => choose(w.id)}
          style={[s.pickerRow, i > 0 && s.pickerOption]}>
          <View style={s.pickerName}><Text style={s.value}>{w.name}</Text><Text style={s.small}>{w.detail}</Text></View>
          {w.id === kind && <Text style={s.chevron}>✓</Text>}
        </Pressable>
      ))}
    </View>
  );
}
// What a purchase invests in, one tap to choose. Only the leader is built; the others are saved when chosen and buy like it (demo).
export function StrategyPicker({ pick = 'leader', setPick }: { pick?: PickId; setPick(pick: PickId): void }) {
  return (
    <View style={s.picker}>
      {PICKS.map((p, i) => (
        <Pressable key={p.id} accessibilityRole="radio" accessibilityState={{ selected: p.id === pick }} onPress={() => setPick(p.id)}
          style={[s.pickerRow, i > 0 && s.pickerOption]}>
          <View style={s.pickerName}><Text style={s.value}>{p.name}</Text><Text style={s.small}>{p.detail}</Text></View>
          {p.id === pick && <Text style={s.chevron}>✓</Text>}
        </Pressable>
      ))}
    </View>
  );
}

// The chat agent's daily budget for orders and paid lookups, with what is left of it today (null when the spend file is unreadable).
function AgentBudgetRow({ strategies, setLimit, left }: { strategies: Strategies; setLimit(key: 'maxDay', micro: string | null): void; left: bigint | null }) {
  return <>
    <LimitRow label="Agent budget per day" value={strategies.maxDay} none={`Default ${limitText(DEFAULT_MAX_DAY)}`} onChange={micro => setLimit('maxDay', micro)} />
    <Text style={s.small}>{left === null ? 'What is left today is unavailable' : `${money(left)} of ${money(agentBudget(strategies))} USDC left today`}. Shop orders, Bitrefill orders and paid lookups count toward it.</Text>
  </>;
}

export function Agent({ models, modelChoice, choose, choiceDisabled, status, strategies, setShare, setLimit, setPick, setReceipts, onReplaySetup, onClearChat, onStartOver, memory, address, agentLeft, addTestFunds, circleWallet, signBaseTransfer }: {
  models: typeof MODELS; modelChoice: ModelId; choose(id: ModelId): void; choiceDisabled: boolean; status: string; address?: string | null; agentLeft: bigint | null; addTestFunds(): Promise<TestFunds>;
  circleWallet?: ReactNode; // the Circle Agent Wallet box (testnet), shown under this phone's own wallet
  signBaseTransfer?(to: string): Promise<string>; // developer option: 0.10 USDC on Base from this phone's wallet, signed for someone to submit
  strategies: Strategies; setShare(share: number): void; setLimit(key: 'maxBuy' | 'maxOrder' | 'maxDay', micro: string | null): void; setPick(pick: PickId): void; setReceipts(id: ReaderId): void;
  onReplaySetup(): void; onClearChat(): void; onStartOver(): Promise<void>; memory: MemoryLog | null;
}) {
  return (
    <View style={s.body}>
      <Card>
        <View style={[s.row, s.last]}>
          <Text style={s.label}>Model</Text>
          <ModelPicker models={models} modelChoice={modelChoice} choose={choose} disabled={choiceDisabled} />
          <Text style={s.small}>{status}</Text>
        </View>
      </Card>

      <Card>
        <View style={[s.row, s.last]}>
          <Text style={s.label}>Saving</Text>
          <Text style={s.value}>Invest {strategies.share}% of what I buy</Text>
          <Slider value={strategies.share} onChange={setShare} label="Share of each purchase to invest" />
          <Text style={s.small}>Chat orders invest too. At least 0.10 a buy.</Text>
          <LimitRow label="Max per stock buy" value={strategies.maxBuy} least={MINIMUM_BUY} onChange={micro => setLimit('maxBuy', micro)} />
          <LimitRow label="Max per purchase" value={strategies.maxOrder} onChange={micro => setLimit('maxOrder', micro)} />
          <AgentBudgetRow strategies={strategies} setLimit={setLimit} left={agentLeft} />
        </View>
      </Card>

      <Card>
        <View style={[s.row, s.last]}>
          <Text style={s.label}>Investment strategy</Text>
          <StrategyPicker pick={strategies.pick} setPick={setPick} />
        </View>
      </Card>

      <Card>
        <View style={[s.row, s.last]}>
          <Text style={s.label}>Receipts</Text>
          <ReaderPicker receipts={strategies.receipts} setReceipts={setReceipts} />
          <Text style={s.small}>Too heavy for this phone with the chat model loaded, so it runs on a bigger machine.</Text>
        </View>
      </Card>

      <Card>
        <View style={[s.row, s.last]}>
          <Text style={s.label}>Wallet · Arc testnet</Text>
          <Text style={s.value}>{address ? short(address) : 'Opening the wallet…'}</Text>
          {address && <AddFunds address={address} add={addTestFunds} />}
        </View>
      </Card>
      {circleWallet}

      <Card>
        <View style={s.row}><Text style={s.value}>Where things run</Text></View>
        {WHERE.map(([what, where], i) => (
          <View key={what} style={[s.row, s.line, i === WHERE.length - 1 && s.last]}>
            <Text style={s.label}>{what}</Text><Text style={[s.small, s.where]}>{where}</Text>
          </View>
        ))}
      </Card>

      <Card>
        <View style={s.row}>
          <Text style={s.label}>Memory on this phone</Text>
          {memory ? <>
            <View style={s.line}><Text style={s.value}>Now {gb(memory.now.used)} used</Text><Text style={s.small}>{gb(memory.now.available)} still available</Text></View>
            <Text style={s.small}>Peak {gb(memory.peakUsed)} with {memory.peakWith || 'n/a'}</Text>
            <Text style={s.small}>Least available {gb(memory.leastAvailable)} with {memory.leastWith || 'n/a'}</Text>
            <Text style={s.small}>Phone total {gb(memory.now.total)} · read every 3 s through QVAC</Text>
          </> : <Text style={s.small}>Reading…</Text>}
        </View>
      </Card>
      <DeveloperOptions>
        <Button kind="secondary" title="Replay setup" onPress={onReplaySetup} />
        <ClearChat onClear={onClearChat} />
        <StartOver onStartOver={onStartOver} />
        {signBaseTransfer && <SendBase sign={signBaseTransfer} />}
      </DeveloperOptions>
    </View>
  );
}

const s = StyleSheet.create({
  body: { gap: space.gap },
  row: { paddingVertical: 14, paddingHorizontal: 16, gap: 8, borderBottomWidth: 1, borderBottomColor: color.hairline },
  last: { borderBottomWidth: 0 },
  devRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, paddingVertical: 10 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  text: { flex: 1, gap: 2 },
  label: { fontSize: type.small, color: color.muted },
  value: { fontSize: type.body, fontWeight: '600', color: color.text },
  small: { fontSize: type.tiny, color: color.muted },
  where: { flexShrink: 1, textAlign: 'right' },
  picker: { borderWidth: 1, borderColor: color.hairline, borderRadius: radius.button, overflow: 'hidden' },
  pickerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 14 },
  pickerOption: { borderTopWidth: 1, borderTopColor: color.hairline },
  pickerName: { flex: 1, minWidth: 0, gap: 2 },
  chevron: { fontSize: type.body, color: color.text },
  off: { opacity: 0.4 },
  funds: { gap: 6 },
  link: { fontSize: type.small, color: color.primary, fontWeight: '600' },
  input: { borderWidth: 1, borderColor: color.hairline, borderRadius: radius.button, paddingVertical: 10, paddingHorizontal: 12, fontSize: type.body, color: color.text },
});

// Two taps, so the history is not wiped by accident; App remounts the chat, so it empties at once.
// Replay setup, clear chat and start over, folded away under one quiet row.
function DeveloperOptions({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={s.devRow}>
      <Text style={s.small}>Developer options</Text>
      <Text style={s.small}>{open ? '▴' : '▾'}</Text>
    </Pressable>
    {open && children}
  </>;
}

// Two taps, like Clear chat: the second deletes the wallet's key, so its test funds and holdings can't be reached again.
function StartOver({ onStartOver }: { onStartOver(): Promise<void> }) {
  const [state, setState] = useState<'idle' | 'sure' | 'deleting'>('idle');
  const [error, setError] = useState<string | null>(null);
  const run = () => { setState('deleting'); setError(null);
    onStartOver().catch(e => { setState('idle'); setError(e instanceof Error ? e.message : String(e)); }); };
  return <>
    <Button kind="secondary" title={state === 'sure' ? "Tap again to delete this wallet's key, activity and chat" : state === 'deleting' ? 'Deleting…' : 'Start over with a new wallet'}
      disabled={state === 'deleting'} onPress={() => { if (state === 'sure') run(); else setState('sure'); }} />
    {error && <Text style={s.small}>{error}</Text>}
  </>;
}

// Two taps, since it signs real USDC: the second names the amount and the recipient. The signed transfer goes out through the share sheet.
function SendBase({ sign }: { sign(to: string): Promise<string> }) {
  const [to, setTo] = useState('');
  const [state, setState] = useState<'idle' | 'sure' | 'signing'>('idle');
  const [error, setError] = useState<string | null>(null);
  const valid = /^0x[0-9a-fA-F]{40}$/.test(to.trim());
  const run = () => {
    setState('signing'); setError(null);
    sign(to).then(text => Share.share({ message: text })).then(() => setState('idle'), failed => { setState('idle'); setError(failed instanceof Error ? failed.message : String(failed)); });
  };
  return <>
    <TextInput style={s.input} value={to} onChangeText={next => { setTo(next); setState('idle'); }} placeholder="Base address to receive 0.10 USDC" autoCapitalize="none"
      autoCorrect={false} accessibilityLabel="Base address to receive 0.10 USDC" />
    <Button kind="secondary" disabled={!valid || state === 'signing'} onPress={() => { if (state === 'sure') run(); else setState('sure'); }}
      title={state === 'sure' ? `Tap again to sign 0.10 USDC on Base to ${short(to.trim())}` : state === 'signing' ? 'Signing…' : 'Sign 0.10 USDC on Base from this wallet'} />
    {error && <Text style={s.small}>{error}</Text>}
  </>;
}

function ClearChat({ onClear }: { onClear(): void }) {
  const [state, setState] = useState<'idle' | 'sure' | 'done'>('idle');
  if (state === 'done') return <Text style={s.small}>Chat history cleared.</Text>;
  return <Button kind="secondary" title={state === 'sure' ? 'Tap again to clear the chat history' : 'Clear chat history'}
    onPress={() => { if (state === 'sure') { onClear(); setState('done'); } else setState('sure'); }} />;
}
