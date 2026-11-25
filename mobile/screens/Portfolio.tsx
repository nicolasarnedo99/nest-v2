// The portfolio page, a swipe right of the chat: what was invested per company from confirmed buys, as a donut and rows, then the wallet:
// its cash, its address and where its key is. With a Base wallet both chains are one view: the donut adds them up per company, and a thin
// inner ring under each slice shows how much of it was bought on Base (real USDC, Base's blue) and on Arc testnet (Arc's navy).
// No market prices: amounts are what was paid in.
import { useState, type ReactNode } from 'react';
import { Image, Linking, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Card } from '../ui/kit';
import { Logo } from '../ui/icons';
import { color, space, type } from '../ui/theme';
import { money } from '../lib/holdings';
import { colorFor } from '../lib/logos';
import { byHue, chainArcs, donutArcs, portfolio, shareLabel } from '../lib/portfolio';
import type { Entry } from '../lib/log';
import type { TestFunds } from '../lib/faucet';
import { short, type Balance } from './Agent';
import { txUrl } from '../lib/explorer';

const SIZE = 220;
const STROKE = 28;
const R = (SIZE - STROKE) / 2;
const C = 2 * Math.PI * R;
const GAP = 3; // points of white between slices, so neighbours never run together
const MID = SIZE / 2;
// The inner ring: an outline just inside the donut, in two blues.
const INNER_STROKE = 4;
const INNER_R = R - STROKE / 2 - 8;
const INNER_C = 2 * Math.PI * INNER_R;
// The chains' own brand colours, read from their icons.
const CHAIN = { base: '#0000ff', arc: '#1b3158' } as const;
// Each chain's own icon, from base.org and arc.io (their trademarks: kept out of public material until reviewed, like the company marks).
const CHAIN_ICON = { base: require('../assets/chains/base.png'), arc: require('../assets/chains/arc.png') } as const;

// `base`: the Base mainnet wallet, when logged in there.
export function Portfolio({ entries, balance, address, walletError, addTestFunds, base }: {
  entries: Entry[]; balance: Balance; address?: string | null; walletError: string | null; addTestFunds(): Promise<TestFunds>;
  base?: { address: string; balance: Balance };
}) {
  const { total, slices } = portfolio(entries, base ? 'all' : 'arc');
  const [funds, setFunds] = useState<{ adding: true } | { added: TestFunds } | { error: string } | null>(null);
  const adding = funds !== null && 'adding' in funds;
  const addFunds = () => { setFunds({ adding: true }); addTestFunds().then(added => setFunds({ added }), error => setFunds({ error: error instanceof Error ? error.message : String(error) })); };
  // The ring runs around the colour wheel, so similar brand colours sit together; the rows below stay largest first.
  const ring = byHue(slices, colorFor);
  const arcs = donutArcs(ring.map(slice => slice.share), C, GAP);
  const inner = base ? chainArcs(ring, arcs, INNER_C / C) : [];
  const turn = (offset: number, c: number) => `rotate(${-90 + offset / c * 360} ${MID} ${MID})`;
  return (
    <View style={s.body}>
      {/* The ring shows from the start, empty and grey until the first buy. */}
      <View style={s.donut} accessible accessibilityLabel={slices.length === 0 ? 'Nothing invested yet' : `Invested ${money(total)} USDC in ${slices.length} ${slices.length === 1 ? 'company' : 'companies'}`}>
        <Svg width={SIZE} height={SIZE}>
          {slices.length === 0 && <Circle cx={MID} cy={MID} r={R} fill="none" stroke={color.hairline} strokeWidth={STROKE} />}
          {ring.map((slice, i) => arcs[i]!.length > 0 && (
            // Each slice is the ring's stroke dashed to its length, turned to where it starts (12 o'clock first).
            <Circle key={slice.company} cx={MID} cy={MID} r={R} fill="none" stroke={colorFor(slice.company)} strokeWidth={STROKE}
              strokeDasharray={`${arcs[i]!.length} ${C}`} transform={`rotate(${-90 + arcs[i]!.offset / C * 360} ${MID} ${MID})`} />
          ))}
          {inner.flatMap((part, i) => (['base', 'arc'] as const).map(chain => part[chain].length > 0 && (
            <Circle key={`${ring[i]!.company}-${chain}`} cx={MID} cy={MID} r={INNER_R} fill="none" stroke={CHAIN[chain]} strokeWidth={INNER_STROKE}
              strokeDasharray={`${part[chain].length} ${INNER_C}`} transform={turn(part[chain].offset, INNER_C)} />)))}
        </Svg>
        <View style={s.center} pointerEvents="none">
          <Text style={s.muted}>Invested</Text>
          <Text style={s.total}>{money(total)}</Text>
          <Text style={s.muted}>USDC</Text>
        </View>
      </View>
      {slices.length === 0
        ? <Text style={s.muted}>Every payment you make invests a share here.</Text>
        : <>
            {base && <View style={s.legend}>
              {([['base', 'Base'], ['arc', 'Arc']] as const).map(([chain, name]) => (
                <View key={chain} style={s.chain}>
                  <Image source={CHAIN_ICON[chain]} style={s.chainIcon} accessibilityIgnoresInvertColors />
                  <Text style={s.muted}>{name}</Text>
                </View>))}
            </View>}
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
      {/* One thin row per chain: its icon, the address (tap to copy or share it) and the cash; Arc has a + for test funds. */}
      <Card>
        {walletError ? <View style={[s.row, s.last]}><Text style={s.error}>Wallet error: {walletError}</Text></View>
          : !address ? <View style={[s.row, s.last]}><Text style={s.muted}>Not logged in: Settings, Circle Agent Wallet</Text></View>
          : <>
              <WalletRow chain="arc" name="Arc testnet" address={address} balance={balance} last={!base}
                action={<Pressable accessibilityRole="button" accessibilityLabel="Add test funds" hitSlop={8} disabled={adding} onPress={addFunds} style={[s.plus, adding && s.plusBusy]}>
                  <Text style={s.plusText}>{adding ? '…' : '+'}</Text>
                </Pressable>} />
              {funds && 'added' in funds && <Pressable accessibilityRole="link" style={s.note} onPress={() => void Linking.openURL(txUrl(funds.added.transaction, true))}>
                <Text style={s.muted}>Added {funds.added.amount} test USDC · <Text style={s.copy}>see the transfer</Text></Text>
              </Pressable>}
              {funds && 'error' in funds && <View style={s.note}><Text style={s.error}>{funds.error}</Text></View>}
              {base && <WalletRow chain="base" name="Base mainnet" address={base.address} balance={base.balance} last />}
            </>}
      </Card>
      <Text style={s.foot}>Powered by Circle Agent Wallet SDK</Text>
    </View>
  );
}

// A balance to the cent, rounded down so it never shows more than the wallet holds.
const cents = (micro: bigint) => money(micro / 10_000n * 10_000n);

// One wallet: the chain's icon, its name, the short address (a tap opens the share sheet, where Copy is) and its USDC.
function WalletRow({ chain, name, address, balance, last, action }: { chain: 'arc' | 'base'; name: string; address: string; balance: Balance; last?: boolean; action?: ReactNode }) {
  return (
    <View style={[s.row, last && s.last]}>
      <Image source={CHAIN_ICON[chain]} style={s.walletIcon} accessibilityIgnoresInvertColors />
      <View style={s.text}>
        <Text style={s.walletName}>{name}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`Copy the ${name} address`} hitSlop={8} onPress={() => void Share.share({ message: address })}>
          <Text style={s.walletAddress}>{short(address)}</Text>
        </Pressable>
      </View>
      {action}
      <Text style={s.amount}>{balance === null ? '…' : 'value' in balance ? `${cents(balance.value)} USDC` : balance.last ? `${cents(balance.last.value)} USDC?` : 'unavailable'}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  body: { gap: space.gap },
  legend: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18 },
  chain: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chainIcon: { width: 16, height: 16, borderRadius: 4 },
  donut: { alignSelf: 'center', width: SIZE, height: SIZE },
  center: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  total: { fontSize: 32, fontWeight: '800', letterSpacing: -1, color: color.text, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: color.hairline },
  last: { borderBottomWidth: 0 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  name: { flex: 1, fontSize: type.body, fontWeight: '600', color: color.text },
  amount: { fontSize: type.body, color: color.text, fontVariant: ['tabular-nums'] },
  share: { width: 44, textAlign: 'right', fontSize: type.small, color: color.muted, fontVariant: ['tabular-nums'] },
  text: { flex: 1, gap: 2 },
  copy: { fontSize: 14, fontWeight: '600', color: color.text, textDecorationLine: 'underline' },
  error: { fontSize: type.small, color: color.error },
  muted: { fontSize: type.small, color: color.muted },
  walletIcon: { width: 28, height: 28, borderRadius: 7 },
  walletName: { fontSize: type.body, fontWeight: '600', color: color.text },
  walletAddress: { fontSize: type.small, color: color.muted, textDecorationLine: 'underline', fontVariant: ['tabular-nums'] },
  plus: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: color.onPrimary, borderWidth: 1.5, borderColor: color.primary },
  plusBusy: { opacity: 0.5 },
  plusText: { fontSize: 20, lineHeight: 22, fontWeight: '600', color: color.primary },
  note: { paddingHorizontal: 16, paddingBottom: 10 },
  foot: { fontSize: type.small, color: color.muted, textAlign: 'center' },
});
