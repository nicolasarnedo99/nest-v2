// The portfolio page, a swipe right of the chat: what was invested per company from confirmed buys, as a donut and rows, then the wallet:
// its cash, its address and where its key is. With a Base wallet it shows one chain at a time, Base mainnet (real USDC) or Arc testnet,
// and the cash on both: real and test money are never one total.
// No market prices: amounts are what was paid in.
import { useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Card } from '../ui/kit';
import { Logo } from '../ui/icons';
import { color, space, type } from '../ui/theme';
import { money } from '../lib/holdings';
import { colorFor } from '../lib/logos';
import { donutArcs, portfolio, shareLabel } from '../lib/portfolio';
import type { Entry } from '../lib/log';
import type { TestFunds } from '../lib/faucet';
import { AddFunds, BalanceLine, short, type Balance } from './Agent';

const SIZE = 220;
const STROKE = 28;
const R = (SIZE - STROKE) / 2;
const C = 2 * Math.PI * R;
const GAP = 3; // points of white between slices, so neighbours never run together
const MID = SIZE / 2;

// `base`: the Base mainnet wallet, when logged in there; `startOnBase` opens on it (buys are going to Base).
export function Portfolio({ entries, balance, address, walletError, spent, addTestFunds, base, startOnBase }: {
  entries: Entry[]; balance: Balance; address?: string | null; walletError: string | null; spent: bigint | null; addTestFunds(): Promise<TestFunds>;
  base?: { address: string; balance: Balance }; startOnBase?: boolean;
}) {
  const [chosen, setChosen] = useState<'arc' | 'base'>(startOnBase ? 'base' : 'arc'); // the Base wallet is read after the first render
  const chain = base ? chosen : 'arc';
  const { total, slices } = portfolio(entries, chain);
  const arcs = donutArcs(slices.map(slice => slice.share), C, GAP);
  return (
    <View style={s.body}>
      {base && <View style={s.chains} accessibilityRole="tablist">
        {([['base', 'Base · real USDC'], ['arc', 'Arc · test USDC']] as const).map(([id, label]) => (
          <Pressable key={id} accessibilityRole="tab" accessibilityState={{ selected: chain === id }} onPress={() => setChosen(id)} style={[s.chain, chain === id && s.chainOn]}>
            <Text style={[s.chainText, chain === id && s.chainTextOn]}>{label}</Text>
          </Pressable>))}
      </View>}
      {/* The ring shows from the start, empty and grey until the first buy. */}
      <View style={s.donut} accessible accessibilityLabel={slices.length === 0 ? 'Nothing invested yet' : `Invested ${money(total)} USDC in ${slices.length} ${slices.length === 1 ? 'company' : 'companies'} on ${chain === 'base' ? 'Base mainnet' : 'Arc testnet'}`}>
        <Svg width={SIZE} height={SIZE}>
          {slices.length === 0 && <Circle cx={MID} cy={MID} r={R} fill="none" stroke={color.hairline} strokeWidth={STROKE} />}
          {slices.map((slice, i) => arcs[i]!.length > 0 && (
            // Each slice is the ring's stroke dashed to its length, turned to where it starts (12 o'clock first).
            <Circle key={slice.company} cx={MID} cy={MID} r={R} fill="none" stroke={colorFor(slice.company)} strokeWidth={STROKE}
              strokeDasharray={`${arcs[i]!.length} ${C}`} transform={`rotate(${-90 + arcs[i]!.offset / C * 360} ${MID} ${MID})`} />
          ))}
        </Svg>
        <View style={s.center} pointerEvents="none">
          <Text style={s.muted}>Invested</Text>
          <Text style={s.total}>{money(total)}</Text>
          <Text style={s.muted}>USDC</Text>
        </View>
      </View>
      {slices.length === 0
        ? <Text style={s.muted}>{chain === 'base' ? 'Nothing bought on Base yet. Turn on Buy on Base mainnet in Settings to invest real USDC.' : 'Every payment you make invests a share here.'}</Text>
        : <>
            <Card>
              {slices.map((slice, i) => (
                <View key={slice.company} style={[s.row, i === slices.length - 1 && s.last]}>
                  <View style={[s.dot, { backgroundColor: colorFor(slice.company) }]} />
                  <Logo company={slice.company} size={22} />
                  <Text style={s.name} numberOfLines={1}>{slice.company}</Text>
                  <Text style={s.amount}>{money(slice.invested)}</Text>
                  <Text style={s.share}>{shareLabel(slice.share)}</Text>
                </View>
              ))}
            </Card>
          </>}
      <Card>
        <View style={s.wallet}>
          <Text style={s.muted}>Cash to invest · Arc testnet</Text>
          {balance && 'value' in balance ? <Text style={s.cash}>{money(balance.value)} <Text style={s.unit}>USDC</Text></Text> : <BalanceLine balance={balance} />}
          <Text style={s.muted}>{spent === null ? 'Spent today unavailable' : `Spent today ${money(spent)}`}</Text>
        </View>
        <View style={[s.row, s.last, !!address && !walletError && s.fundsAbove]}>
          {walletError
            ? <Text style={s.error}>Wallet error: {walletError}</Text>
            : <>
                <View style={s.text}>
                  <Text style={s.address}>{address ? short(address) : 'Not logged in: Settings, Circle Agent Wallet'}</Text>
                  <Text style={s.muted}>Circle Agent Wallet · key shares with Circle, session in this Keychain</Text>
                </View>
                {address && <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void Share.share({ message: address })}>
                  <Text style={s.copy}>Copy address</Text>
                </Pressable>}
              </>}
        </View>
        {address && !walletError && <View style={s.funds}><AddFunds address={address} add={addTestFunds} /></View>}
      </Card>
      {base && <Card>
        <View style={s.wallet}>
          <Text style={s.muted}>Cash to invest · Base mainnet, real USDC</Text>
          {base.balance && 'value' in base.balance ? <Text style={s.cash}>{money(base.balance.value)} <Text style={s.unit}>USDC</Text></Text> : <BalanceLine balance={base.balance} />}
        </View>
        <View style={[s.row, s.last]}>
          <View style={s.text}>
            <Text style={s.address}>{short(base.address)}</Text>
            <Text style={s.muted}>Circle Agent Wallet on Base · send USDC on Base, never on Ethereum</Text>
          </View>
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void Share.share({ message: base.address })}>
            <Text style={s.copy}>Copy address</Text>
          </Pressable>
        </View>
      </Card>}
    </View>
  );
}

const s = StyleSheet.create({
  body: { gap: space.gap },
  chains: { flexDirection: 'row', gap: 8, alignSelf: 'center' },
  chain: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: color.hairline },
  chainOn: { backgroundColor: color.primary, borderColor: color.primary },
  chainText: { fontSize: type.small, fontWeight: '600', color: color.muted },
  chainTextOn: { color: color.onPrimary },
  donut: { alignSelf: 'center', width: SIZE, height: SIZE },
  center: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  total: { fontSize: 32, fontWeight: '800', letterSpacing: -1, color: color.text, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: color.hairline },
  last: { borderBottomWidth: 0 },
  fundsAbove: { paddingBottom: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  name: { flex: 1, fontSize: type.body, fontWeight: '600', color: color.text },
  amount: { fontSize: type.body, color: color.text, fontVariant: ['tabular-nums'] },
  share: { width: 44, textAlign: 'right', fontSize: type.small, color: color.muted, fontVariant: ['tabular-nums'] },
  wallet: { paddingVertical: 16, paddingHorizontal: 16, gap: 4, borderBottomWidth: 1, borderBottomColor: color.hairline },
  cash: { fontSize: 32, fontWeight: '800', letterSpacing: -1, color: color.text, fontVariant: ['tabular-nums'] },
  unit: { fontSize: type.body, fontWeight: '600', letterSpacing: 0, color: color.muted },
  text: { flex: 1, gap: 2 },
  address: { fontSize: type.body, fontWeight: '600', color: color.text, fontVariant: ['tabular-nums'] },
  copy: { fontSize: 14, fontWeight: '600', color: color.text, textDecorationLine: 'underline' },
  error: { fontSize: type.small, color: color.error },
  muted: { fontSize: type.small, color: color.muted },
  funds: { paddingHorizontal: 16, paddingBottom: 16 },
});
