// The Circle Agent Wallet, Nest's only wallet, through agent-wallet-mobile: the box in Settings logs in with the emailed code and
// shows the address and USDC on Arc testnet, and the Base mainnet wallet for Agentic Reservations. The package keeps each session
// in the Keychain; the email and the code are never stored, logged or shown.
import { useEffect, useRef, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Keychain from 'react-native-keychain';
import { Button, Card } from '../ui/kit';
import { color, radius, type } from '../ui/theme';
import { createAgentWallet, keychainStorage, type Network, type Session } from 'agent-wallet-mobile';
import { createPublicClient, http } from 'viem';
import { arcTestnet, base as baseMainnet } from 'viem/chains';
import { short } from './Agent';
import { CircleRules } from './CircleRules';

// One agent wallet per network; Circle keeps mainnet apart, so Base is a second login.
const storage = keychainStorage(Keychain);
export const agents = { arc: createAgentWallet({ network: 'arc', storage }), base: createAgentWallet({ network: 'base', storage }) };
// Read-only, to see whether a wallet has been deployed.
const chains = { arc: createPublicClient({ chain: arcTestnet, transport: http('https://rpc.testnet.arc.io', { timeout: 10_000 }) }),
  base: createPublicClient({ chain: baseMainnet, transport: http('https://mainnet.base.org', { timeout: 10_000 }) }) };
// `session` is Arc testnet; `base` the Base mainnet session for Agentic Reservations (real USDC).
export type CircleWallet = { session: Session; base?: Session };
// Where Nest kept the session before the package: a bearer credential, so it is removed rather than left behind.
const OLD_SERVICE = 'nest.circle-agent-wallet';
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// The stored wallet, null when logged out and undefined while the Keychain is read. Queued lookups read `now`, set before any render.
export function useCircleWallet() {
  const [wallet, setWallet] = useState<CircleWallet | null | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const now = useRef<CircleWallet | null>(null);
  // Reads both sessions back from the package's storage, after a login or a logout.
  const refresh = async () => {
    const [session, base] = await Promise.all([agents.arc.session(), agents.base.session()]);
    const value = session ? { session, ...(base ? { base } : {}) } : null;
    now.current = value; setWallet(value); setProblem(null);
  };
  useEffect(() => {
    Keychain.resetGenericPassword({ service: OLD_SERVICE }).then(refresh)
      .catch(error => { setProblem(`Could not read the Circle session: ${message(error)}`); setWallet(null); });
  }, []);
  // Ends both sessions at Circle and on this phone.
  const logout = async () => { await Promise.all([agents.arc.logout(), agents.base.logout()]); await refresh(); };
  return { wallet, problem, now, refresh, logout };
}

export function CircleWalletCard({ wallet, problem, refresh, logout }: ReturnType<typeof useCircleWallet>) {
  return (
    <Card>
      <View style={s.row}>
        <Text style={s.label}>Circle Agent Wallet</Text>
        {wallet === undefined ? <Text style={s.small}>Reading…</Text> : wallet ? <LoggedIn wallet={wallet} refresh={refresh} logout={logout} /> : <CircleLogin done={refresh} />}
        {problem && <Text style={s.small}>{problem}</Text>}
      </View>
    </Card>
  );
}

// The package stores the new session; `done` reads it back into the wallet.
export function CircleLogin({ network = 'arc', done }: { network?: Network; done(): Promise<void> }) {
  const agent = agents[network];
  const keys = useRef<Promise<void> | null>(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // An RSA key takes seconds in JS here, so it is made while the email is typed, not as Settings opens; a fresh one for each attempt, as the CLI does.
  const freshKeys = () => {
    const started = Date.now();
    keys.current = agent.login.prepare();
    keys.current.then(() => console.log(`Circle login key made in ${Date.now() - started} ms`), () => undefined);
    return keys.current;
  };
  const send = () => {
    setBusy('Preparing the login key…'); setError(null);
    (keys.current ?? freshKeys()).then(() => { setBusy('Sending the code…'); return agent.login.start(email.trim()); })
      .then(() => { setPending(true); setBusy(null); }, failed => { setBusy(null); setError(message(failed)); keys.current = null; });
  };
  const confirm = () => {
    setBusy('Logging in…'); setError(null);
    agent.login.finish(code).then(done)
      // Only wrong_code means the code was refused; after an accepted code a retry picks up where it stopped (agent-wallet-mobile 0.2.1).
      .catch(failed => { setBusy(null); if (failed?.code === 'wrong_code') setCode(''); setError(message(failed)); });
  };
  return <>
    <Text style={s.small}>{network === 'base' ? 'Mainnet is a separate Circle login: Circle emails another code. This wallet holds real USDC.'
      : "Log in with the email you use for Circle's CLI. Circle emails a code; this phone keeps the session in its Keychain."}</Text>
    {!pending
      ? <TextInput style={s.input} value={email} onChangeText={setEmail} onFocus={() => { if (!keys.current) freshKeys(); }} placeholder="Email" autoCapitalize="none" autoCorrect={false}
          keyboardType="email-address" textContentType="emailAddress" autoComplete="email" editable={!busy} accessibilityLabel="Circle email" />
      : <TextInput style={s.input} value={code} onChangeText={setCode} placeholder="Code from the email" keyboardType="number-pad" secureTextEntry
          textContentType="oneTimeCode" autoComplete="one-time-code" maxLength={6} editable={!busy} accessibilityLabel="Code from the email" />}
    <Button title={busy ?? (!pending ? 'Send code' : 'Log in')} disabled={!!busy || (!pending ? !email.includes('@') : code.length !== 6)}
      onPress={!pending ? send : confirm} />
    {error && <Text style={s.error}>{error}</Text>}
  </>;
}

// A first login gives a wallet with no contract on-chain yet, and Circle signs nothing for it. Activating deploys it: one
// transaction that moves no money, gas paid by Circle. Shown only while the address has no code, and sent only on the user's tap.
export function Activate({ network, address }: { network: Network; address: `0x${string}` }) {
  const [state, setState] = useState<'checking' | 'deployed' | 'new' | 'activating'>('checking');
  const [hash, setHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    chains[network].getCode({ address })
      .then(code => setState(code && code !== '0x' ? 'deployed' : 'new'), failed => setError(`Could not check the wallet on-chain: ${message(failed)}`));
  }, [network, address]);
  const activate = () => {
    setState('activating'); setError(null);
    agents[network].deploy().then(done => { setHash(done.hash); setState('deployed'); }, failed => { setState('new'); setError(message(failed)); });
  };
  return <>
    {hash && <Text style={s.small}>Activated · {short(hash)}</Text>}
    {(state === 'new' || state === 'activating') && <>
      <Text style={s.small}>New wallet: Circle signs nothing until it is activated. Activating sends one transaction{network === 'base' ? ' on Base mainnet' : ''} that moves no money; Circle pays the gas.</Text>
      <Button title={state === 'activating' ? 'Activating…' : 'Activate wallet'} disabled={state === 'activating'} onPress={activate} />
    </>}
    {error && <Text style={s.error}>{error}</Text>}
  </>;
}

function LoggedIn({ wallet, refresh, logout }: { wallet: CircleWallet; refresh(): Promise<void>; logout(): Promise<void> }) {
  const { session } = wallet;
  const expired = Date.now() >= session.expiresAt;
  const [balance, setBalance] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (!expired) agents.arc.balance().then(setBalance, failed => setError(message(failed))); }, [session, expired]);
  const out = () => { setError(null); logout().catch(failed => setError(message(failed))); };
  return <>
    <View style={s.line}>
      <Text style={s.value}>{short(session.address)}</Text>
      <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void Share.share({ message: session.address })}><Text style={s.link}>Copy address</Text></Pressable>
    </View>
    {!expired && <Activate network="arc" address={session.address} />}
    <Text style={s.small}>{expired ? 'The session expired: log out, then log in again.' : balance === null ? 'Reading the balance from Circle…' : `${balance} USDC, as Circle reports it`}</Text>
    <Text style={s.small}>It pays everything on Arc testnet: lookups, stock buys, shop orders and test funds. Circle signs each payment after Nest's own checks and limits, and pays the gas; the key stays split between Circle and this session. Session until {new Date(session.expiresAt).toLocaleDateString()}.</Text>
    <BaseWallet wallet={wallet} refresh={refresh} />
    <Button kind="secondary" title="Log out" onPress={out} />
    {error && <Text style={s.error}>{error}</Text>}
  </>;
}

// Base mainnet, for Agentic Reservations: its own login, address and balance, under the Arc wallet.
function BaseWallet({ wallet, refresh }: { wallet: CircleWallet; refresh(): Promise<void> }) {
  const { base } = wallet;
  const expired = !!base && Date.now() >= base.expiresAt;
  const [balance, setBalance] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (base && !expired) agents.base.balance().then(setBalance, failed => setError(message(failed))); }, [base, expired]);
  return <>
    <Text style={s.label}>Base · mainnet, real USDC, for Agentic Reservations</Text>
    {base ? <>
      <View style={s.line}>
        <Text style={s.value}>{short(base.address)}</Text>
        <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void Share.share({ message: base.address })}><Text style={s.link}>Copy address</Text></Pressable>
      </View>
      {!expired && <Activate network="base" address={base.address} />}
      <Text style={s.small}>{expired ? 'The Base session expired: log out, then log in again.' : error ? `Balance unavailable: ${error}`
        : balance === null ? 'Reading the balance from Circle…' : `${balance} USDC on Base, as Circle reports it`}</Text>
      {!expired && <CircleRules rules={agents.base.limits} />}
    </> : <CircleLogin network="base" done={refresh} />}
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
