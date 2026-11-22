// The Circle Agent Wallet box in Settings (testnet): log in with the emailed code, see the wallet's address and USDC, and choose whether it
// pays on Arc (lookups, stock buys, test funds) instead of this phone's own wallet. The session is kept only in the Keychain; the email
// and the code are never stored, logged or shown.
import { useEffect, useRef, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Keychain from 'react-native-keychain';
import { Button, Card, Toggle } from '../ui/kit';
import { color, radius, type } from '../ui/theme';
import { finishLogin, loginKeys, startLogin, usdcBalance, type CircleSession, type LoginKeys, type PendingLogin } from '../lib/circle';
import { short } from './Agent';

export type CircleWallet = { session: CircleSession; pays: boolean };
const SERVICE = 'nest.circle-agent-wallet';
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// The stored wallet, null when logged out and undefined while the Keychain is read. Queued lookups read `now`, set before any render.
export function useCircleWallet() {
  const [wallet, setWallet] = useState<CircleWallet | null | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const now = useRef<CircleWallet | null>(null);
  useEffect(() => {
    Keychain.getGenericPassword({ service: SERVICE })
      .then(found => {
        // A wallet saved before the switch covered buys kept it as `payLookups`.
        const saved = found ? (JSON.parse(found.password) as CircleWallet & { payLookups?: boolean }) : null;
        const value = saved ? { session: saved.session, pays: saved.pays ?? saved.payLookups ?? false } : null;
        now.current = value; setWallet(value);
      })
      .catch(error => { setProblem(`Could not read the Circle session: ${message(error)}`); setWallet(null); });
  }, []);
  const keep = async (value: CircleWallet | null) => {
    if (value) await Keychain.setGenericPassword('circle', JSON.stringify(value), { service: SERVICE, accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    else await Keychain.resetGenericPassword({ service: SERVICE });
    now.current = value; setWallet(value); setProblem(null);
  };
  return { wallet, problem, now, keep };
}

export function CircleWalletCard({ wallet, problem, keep }: ReturnType<typeof useCircleWallet>) {
  return (
    <Card>
      <View style={s.row}>
        <Text style={s.label}>Circle Agent Wallet · Arc testnet</Text>
        {wallet === undefined ? <Text style={s.small}>Reading…</Text> : wallet ? <LoggedIn wallet={wallet} keep={keep} /> : <CircleLogin keep={keep} pays={false} />}
        {problem && <Text style={s.small}>{problem}</Text>}
      </View>
    </Card>
  );
}

// `pays`: whether the wallet pays as soon as it is logged in (Setup's choice) or waits for the switch (Settings).
export function CircleLogin({ keep, pays }: { keep(value: CircleWallet): Promise<void>; pays: boolean }) {
  const keys = useRef<Promise<LoginKeys> | null>(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState<PendingLogin | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // An RSA key takes seconds in JS here, so it is made while the email is typed, not as Settings opens; a fresh one for each attempt, as the CLI does.
  const freshKeys = () => {
    const started = Date.now();
    keys.current = loginKeys();
    keys.current.then(() => console.log(`Circle login key made in ${Date.now() - started} ms`), () => undefined);
    return keys.current;
  };
  const send = () => {
    setBusy('Preparing the login key…'); setError(null);
    (keys.current ?? freshKeys()).then(made => { setBusy('Sending the code…'); return startLogin(email.trim(), made); })
      .then(started => { setPending(started); setBusy(null); }, failed => { setBusy(null); setError(message(failed)); keys.current = null; });
  };
  const confirm = () => {
    setBusy('Logging in…'); setError(null);
    finishLogin(pending!, code).then(session => keep({ session, pays }))
      .catch(failed => { setBusy(null); setCode(''); setError(message(failed)); });
  };
  return <>
    <Text style={s.small}>Log in with the email you use for Circle's CLI. Circle emails a code; this phone keeps the session in its Keychain.</Text>
    {pending === null
      ? <TextInput style={s.input} value={email} onChangeText={setEmail} onFocus={() => { if (!keys.current) freshKeys(); }} placeholder="Email" autoCapitalize="none" autoCorrect={false}
          keyboardType="email-address" textContentType="emailAddress" autoComplete="email" editable={!busy} accessibilityLabel="Circle email" />
      : <TextInput style={s.input} value={code} onChangeText={setCode} placeholder="Code from the email" keyboardType="number-pad" secureTextEntry
          textContentType="oneTimeCode" autoComplete="one-time-code" maxLength={6} editable={!busy} accessibilityLabel="Code from the email" />}
    <Button title={busy ?? (pending === null ? 'Send code' : 'Log in')} disabled={!!busy || (pending === null ? !email.includes('@') : code.length !== 6)}
      onPress={pending === null ? send : confirm} />
    {error && <Text style={s.error}>{error}</Text>}
  </>;
}

function LoggedIn({ wallet, keep }: { wallet: CircleWallet; keep(value: CircleWallet | null): Promise<void> }) {
  const { session, pays } = wallet;
  const expired = Date.now() >= session.expiresAt;
  const [balance, setBalance] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (!expired) usdcBalance(session).then(setBalance, failed => setError(message(failed))); }, [session, expired]);
  const save = (value: CircleWallet | null) => { setError(null); keep(value).catch(failed => setError(message(failed))); };
  return <>
    <View style={s.line}>
      <Text style={s.value}>{short(session.address)}</Text>
      <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void Share.share({ message: session.address })}><Text style={s.link}>Copy address</Text></Pressable>
    </View>
    <Text style={s.small}>{expired ? 'The session expired: log out, then log in again.' : balance === null ? 'Reading the balance from Circle…' : `${balance} USDC, as Circle reports it`}</Text>
    <View style={s.line}>
      <Text style={s.value}>Pay with it on Arc</Text>
      <Toggle value={pays} onChange={next => save({ ...wallet, pays: next })} label="Pay with the Circle Agent Wallet on Arc" />
    </View>
    <Text style={s.small}>Lookups, stock buys and test funds use it instead of this phone's wallet. Circle signs each payment after Nest's own checks and limits; the keys stay split between Circle and this session. Session until {new Date(session.expiresAt).toLocaleDateString()}.</Text>
    <Button kind="secondary" title="Log out" onPress={() => save(null)} />
    {error && <Text style={s.error}>{error}</Text>}
  </>;
}

const s = StyleSheet.create({
  row: { paddingVertical: 14, paddingHorizontal: 16, gap: 8 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  label: { fontSize: type.small, color: color.muted },
  value: { fontSize: type.body, fontWeight: '600', color: color.text },
  small: { fontSize: type.tiny, color: color.muted },
  error: { fontSize: type.small, color: color.error },
  link: { fontSize: type.small, color: color.primary, fontWeight: '600' },
  input: { borderWidth: 1, borderColor: color.hairline, borderRadius: radius.button, paddingVertical: 10, paddingHorizontal: 12, fontSize: type.body, color: color.text },
});
