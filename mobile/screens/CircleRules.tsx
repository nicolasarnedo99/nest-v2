// Circle's rules on the Base wallet, in Setup (slide 2.A) and in Settings under the Base wallet: read with the agent's session, changed
// only after the owner's own login, a second emailed code. The email and the code are never stored, logged or shown.
import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import type { AgentWallet } from 'agent-wallet-mobile';
import { Button, Toggle } from '../ui/kit';
import { color, radius, type } from '../ui/theme';
import { WINDOWS, capsFromText, describeRules, formFrom, planSave, runSave, type Budget, type Caps, type Limit, type Step } from '../lib/circle-rules';
import { baseChainOf } from '../lib/pay';
import config from '../turtle.config.json';

// Nest's stock seller on Base, the one contract the switch allows; undefined until the config names one, and then there is no switch.
const SELLER = baseChainOf((config as { baseChain?: unknown }).baseChain)?.seller;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
type Rules = AgentWallet['limits'];

export function CircleRules({ rules }: { rules: Rules }) {
  const [read, setRead] = useState<{ limits: Limit[]; budget: Budget[] } | { error: string } | null>(null);
  // Edit first, code last: the form opens at once, and the owner's code is asked for only when there is something to save.
  const [form, setForm] = useState<{ text: Caps; seller: boolean } | null>(null);
  // The steps waiting for the owner's code: a save of the form, or a reset.
  const [pending, setPending] = useState<Step[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ saved: boolean; lines: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => { setRead(null);
    return Promise.all([rules.read(), rules.budget()]).then(([limits, budget]) => setRead({ limits, budget }), failed => setRead({ error: message(failed) })); };
  useEffect(() => { void load(); }, [rules]);
  const current = read && 'limits' in read ? read.limits : null;
  const close = () => { setPending(null); setForm(null); setError(null); };

  // Each step in order, then the rules read back, so what shows is what Circle has, whatever happened. A failed change keeps the form.
  const apply = async (steps: Step[], keepForm: boolean) => {
    setSaving(true); setError(null);
    const result = await runSave(steps, rules);
    rules.owner.end(); // the owner's token would otherwise let any code holding the wallet change the rules for ten minutes
    setDone(result); setSaving(false); setPending(null);
    if (result.saved || !keepForm) close();
    await load();
  };
  const edit = () => { if (current) { setDone(null); setError(null); setForm(formFrom(current, SELLER)); } };
  const reset = () => { if (current) { setDone(null); setError(null); setPending(planSave(current, { caps: null, allowlist: null })); } };
  const save = () => {
    if (!form || !current) return;
    const parsed = capsFromText(form.text);
    if ('error' in parsed) { setError(parsed.error); return; }
    setError(null); setPending(planSave(current, { caps: parsed.caps, allowlist: form.seller && SELLER ? [SELLER] : null }));
  };

  return <>
    <Text style={s.label}>Circle's rules on Base</Text>
    {read === null ? <Text style={s.small}>Reading Circle's rules…</Text>
      : 'error' in read ? <Text style={s.error}>Could not read Circle's rules: {read.error}</Text>
      : describeRules(read.limits, read.budget, SELLER).map(line => <Text key={line} style={s.value}>{line}</Text>)}
    <Text style={s.small}>The agent on this phone can read these rules but cannot change them: changing them needs the code Circle emails the owner. On Arc testnet Circle has no rules, so only Nest's own limits apply there. A stock buy is a contract call to Nest's seller: Circle limits those by the allowlist, and Nest's Max per stock buy limits their amount.</Text>
    {done && <>
      {!done.saved && <Text style={s.error}>Not everything was saved. The rules above are what Circle has now.</Text>}
      {done.lines.map((line, i) => <Text key={i} style={s.small}>{line}</Text>)}
    </>}
    {saving ? <Text style={s.small}>Saving…</Text>
      : pending ? <OwnerCode rules={rules} done={() => void apply(pending, form !== null)} cancel={() => (form ? setPending(null) : close())} />
      : !form ? <>
        <Button kind="secondary" title="Change Circle's rules" disabled={!current} onPress={edit} />
        <Button kind="quiet" title="Reset to Circle's default" disabled={!current} onPress={reset} />
      </>
      : <>
        {WINDOWS.map(([key, label, hint]) => (
          <View key={key} style={s.line}>
            <Text style={[s.value, s.text]}>{label}</Text>
            <TextInput style={[s.input, s.amount]} value={form.text[key]} onChangeText={text => setForm(f => f && { ...f, text: { ...f.text, [key]: text } })}
              keyboardType="decimal-pad" placeholder={hint} placeholderTextColor={color.muted} accessibilityLabel={`${label}, in USDC`} />
          </View>
        ))}
        <Text style={s.small}>In USDC, on payments and transfers. Leave all four empty for Circle's default, 100 USDC a month.</Text>
        {SELLER && <View style={s.line}>
          <Text style={[s.value, s.text]}>Only let the agent call Nest's stock seller</Text>
          <Toggle value={form.seller} onChange={seller => setForm(f => f && { ...f, seller })} label="Only let the agent call Nest's stock seller" />
        </View>}
        <Button title="Save" disabled={!current} onPress={save} />
        <Button kind="quiet" title="Cancel" onPress={close} />
      </>}
    {error && <Text style={s.error}>{error}</Text>}
  </>;
}

// The owner's login, like CircleLogin's: Circle emails a second code to the account's address. Its login key is made after Send code, so it takes seconds.
function OwnerCode({ rules, done, cancel }: { rules: Rules; done(): void; cancel(): void }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const send = () => {
    setBusy('Making the login key and sending the code…'); setError(null);
    rules.owner.start(email.trim()).then(() => { setPending(true); setBusy(null); }, failed => { setBusy(null); setError(message(failed)); });
  };
  // A wrong code leaves the owner's login open, so the next code can be tried.
  const confirm = () => {
    setBusy('Checking the code…'); setError(null);
    rules.owner.finish(code).then(() => { setBusy(null); done(); }, failed => { setBusy(null); if (failed?.code === 'wrong_code') setCode(''); setError(message(failed)); });
  };
  return <>
    <Text style={s.small}>Only the owner can save this. Circle emails a code to the address you log in with; it is good for ten minutes.</Text>
    {!pending
      ? <TextInput style={s.input} value={email} onChangeText={setEmail} placeholder="Email" autoCapitalize="none" autoCorrect={false}
          keyboardType="email-address" textContentType="emailAddress" autoComplete="email" editable={!busy} accessibilityLabel="Owner's Circle email" />
      : <TextInput style={s.input} value={code} onChangeText={setCode} placeholder="Code from the email" keyboardType="number-pad" secureTextEntry
          textContentType="oneTimeCode" autoComplete="one-time-code" maxLength={6} editable={!busy} accessibilityLabel="Owner's code from the email" />}
    <Button title={busy ?? (!pending ? 'Send code' : 'Confirm')} disabled={!!busy || (!pending ? !email.includes('@') : code.length !== 6)}
      onPress={!pending ? send : confirm} />
    <Button kind="quiet" title="Cancel" disabled={!!busy} onPress={cancel} />
    {error && <Text style={s.error}>{error}</Text>}
  </>;
}

const s = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  text: { flex: 1 },
  label: { fontSize: type.small, color: color.muted },
  value: { fontSize: type.body, fontWeight: '600', color: color.text },
  small: { fontSize: type.tiny, color: color.muted },
  error: { fontSize: type.small, color: color.error },
  input: { borderWidth: 1, borderColor: color.hairline, borderRadius: radius.button, paddingVertical: 10, paddingHorizontal: 12, fontSize: type.body, color: color.text },
  amount: { width: 110, textAlign: 'right' },
});
