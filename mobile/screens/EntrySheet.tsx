// One entry, step by step: what the phone decided, the paid lookup if there was one, and the buy. A demo shop order or Bitrefill purchase is one card.
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { color, space, type } from '../ui/theme';
import type { Order, Pay } from '../lib/log';
import { orderChain } from '../lib/holdings';
import { baseTxUrl, txUrl } from '../lib/explorer';
import type { Item } from '../App';
import { orderTimeline, paySteps, timeline, type Paying, type StepState, type TimelineStep } from '../lib/steps';
import { clock } from './Activity';

export function EntrySheet({ item, onClose }: { item: Item; onClose(): void }) {
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <ScrollView style={s.sheet} contentContainerStyle={s.body}>
        <View style={s.header}>
          <View style={s.headerText}>
            <Text style={s.muted}>{item.amount ? `${item.amount} · ` : ''}{clock(item.at)}</Text>
            <Text style={s.merchant}>{item.merchant}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={s.close}><Text style={s.closeText}>✕</Text></Pressable>
        </View>

        {'order' in item ? <>
          <Timeline steps={orderTimeline(item)} pay={item.pay} order={item.order} />
          <Text style={s.muted}>{item.order.seller === 'bitrefill' ? `Demo purchase on ${orderChain(item.order)} · the card is not issued` : `Demo order on ${orderChain(item.order)} · not shipped`}</Text>
        </> : <Timeline steps={timeline(item)} pay={'pay' in item ? item.pay : undefined} />}
      </ScrollView>
    </Modal>
  );
}

// Buys and x402 payments since the move to Arc are on Arc's explorer; a Sepolia buy (a UserOperation) and an order paid on Sepolia are on Etherscan.
// shortcut: a lookup records no network, so a lookup paid on Sepolia before the move links to Arc's explorer too; record it if those links matter.
const onArc = (key: string, pay?: Pay, order?: Order) => (key === 'buy' || key === 'invested' ? !pay?.userOperation : !order || orderChain(order) === 'Arc testnet');
// A buy on Base (the Base seller) is on Basescan.
const link = (key: string, transaction: string, pay?: Pay, order?: Order) =>
  (key === 'buy' || key === 'invested') && pay?.chain === 'base' ? baseTxUrl(transaction) : txUrl(transaction, onArc(key, pay, order));

// The story of a card decision as a vertical line of dots: a spinner on the step running now, a tick when done, a cross when it failed.
function Timeline({ steps, pay, order }: { steps: TimelineStep[]; pay?: Pay; order?: Order }) {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={steps.map(step => `${step.title}, ${step.state}`).join('; ')}>
      {steps.map((step, i) => (
        <View key={step.key} style={s.row}>
          <View style={s.rail}>
            <Dot state={step.state} />
            {i < steps.length - 1 && <View style={[s.railLine, step.state === 'done' && s.barLineOn]} />}
          </View>
          <View style={s.rowText}>
            {step.transaction
              ? <Text style={[s.title, s.titleLink]} onPress={() => void Linking.openURL(link(step.key, step.transaction!, pay, order))}>{step.title} ↗</Text>
              : <Text style={[s.title, step.state === 'failed' && s.titleFailed, (step.state === 'pending' || step.state === 'skipped') && s.barTextOff]}>{step.title}</Text>}
            {step.detail ? <Text style={s.muted}>{step.detail}</Text> : null}
          </View>
        </View>
      ))}
    </View>
  );
}
function Dot({ state }: { state: StepState }) {
  if (state === 'active') return <View style={[s.dot, s.dotNow]}><ActivityIndicator size="small" color={color.primary} /></View>;
  return <View style={[s.dot, state === 'done' && s.dotDone, state === 'failed' && s.dotFailed, state === 'skipped' && s.dotSkipped]}>
    <Text style={s.dotText}>{state === 'done' ? '✓' : state === 'failed' ? '✕' : ''}</Text>
  </View>;
}

// The x402 exchange as steps, then the invest after it, same dots as the bar; the order sheet in Chat shows it live while paying.
export function PaySteps({ order, invest, pay }: Paying) {
  return (
    <View style={s.paySteps}>
      {paySteps(order, invest, pay).map(step => (
        <View key={step.key} style={s.payStep}>
          <Dot state={step.state} />
          {step.transaction
            ? <Text style={[s.payText, s.link]} onPress={() => void Linking.openURL(link(step.key, step.transaction!, pay, order))}>{step.text} · {onArc(step.key, pay, order) ? 'see the transfer' : 'view on Etherscan'}</Text>
            : <Text style={[s.payText, step.state === 'active' && s.barTextNow, (step.state === 'pending' || step.state === 'skipped') && s.barTextOff]}>{step.text}</Text>}
        </View>
      ))}
    </View>
  );
}


const s = StyleSheet.create({
  row: { flexDirection: 'row', gap: 14 },
  rail: { alignItems: 'center', width: 28 },
  railLine: { flex: 1, width: 2, minHeight: 14, backgroundColor: color.hairline, marginVertical: 4 },
  rowText: { flex: 1, minWidth: 0, gap: 2, paddingTop: 3, paddingBottom: 18 },
  titleLink: { textDecorationLine: 'underline' },
  titleFailed: { color: color.error },
  barLineOn: { backgroundColor: color.primary },
  dot: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: color.off, backgroundColor: color.bg, alignItems: 'center', justifyContent: 'center' },
  dotNow: { borderColor: color.primary },
  dotDone: { backgroundColor: color.primary, borderColor: color.primary },
  dotFailed: { backgroundColor: color.error, borderColor: color.error },
  dotSkipped: { borderStyle: 'dashed' },
  dotText: { color: color.onPrimary, fontSize: 14, fontWeight: '700' },
  barTextNow: { color: color.text, fontWeight: '700' },
  barTextOff: { color: color.off },
  paySteps: { gap: 8, marginTop: 8 },
  payStep: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  payText: { flex: 1, fontSize: type.small, color: color.muted },
  sheet: { flex: 1, backgroundColor: color.bg },
  body: { padding: space.screen, paddingBottom: 30, gap: space.gap },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  headerText: { flex: 1, minWidth: 0, gap: 4 },
  merchant: { fontSize: type.heading, fontWeight: '800', letterSpacing: -0.4, color: color.text },
  close: { width: 36, height: 36, borderRadius: 18, backgroundColor: color.quiet, alignItems: 'center', justifyContent: 'center' },
  closeText: { fontSize: 16, color: color.text },
  step: { padding: 16, gap: 4 },
  label: { fontSize: type.tiny, fontWeight: '600', color: color.muted, letterSpacing: 0.4 },
  title: { fontSize: 16, fontWeight: '700', color: color.text },
  muted: { fontSize: type.small, color: color.muted },
  error: { fontSize: type.small, color: color.error },
  link: { fontSize: type.small, fontWeight: '600', color: color.text, textDecorationLine: 'underline' },
});
