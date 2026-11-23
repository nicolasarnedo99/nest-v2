// A Circle Agent Wallet driven from the phone, over the API the Circle CLI 1.4.0 uses: Circle's proxy adds the API key, so the
// phone holds none. Arc testnet for Nest's payments, Base mainnet (real USDC) for Agentic Reservations. Every signature is a challenge
// the phone approves with a PIN derived from the user secret Circle returns at login, so the session is the whole credential and
// lives only in the Keychain. Traced in tasks/circle-agent-wallet-mobile.md.
import forge from 'node-forge';
import { gcm } from '@noble/ciphers/aes.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { getTypesForEIP712Domain } from 'viem';
import type { Signer } from './x402';

// Circle keeps testnet and mainnet apart: each has its own proxy, login and wallets, so a session belongs to one network.
export type Network = 'arc' | 'base';
export const NETWORKS = {
  arc: { proxy: 'https://agentic-wallet.circle.com/proxy/test', blockchain: 'ARC-TESTNET', usdc: '0x3600000000000000000000000000000000000000' },
  base: { proxy: 'https://agentic-wallet.circle.com/proxy/live', blockchain: 'BASE', usdc: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' },
} as const;
const net = (on: { network?: Network }) => NETWORKS[on.network ?? 'arc']; // sessions saved before Base existed were all Arc testnet
// The approval's device info is the CLI's own, the only value known to pass; a phone's own values were not tried.
const DEVICE = { os: { model: '', version: '' }, browser: { model: 'WebSDK', version: '' }, device: { model: 'Desktop', version: '' }, sdk: { model: 'Web', version: '' } };

// The user secret is kept sealed under storageKey, which sits beside it: no protection at rest (the Keychain is that), as in the
// CLI, but the secret itself never shows up in anything that prints a session.
export type CircleSession = { network?: Network; deviceId: string; appId: string; userToken: string; encryptionKey: string; encryptedUserSecret: string;
  storageKey: string; expiresAt: number; walletId: string; address: `0x${string}` };
export type LoginKeys = { publicKey: string; privateKey: forge.pki.rsa.PrivateKey };
export type PendingLogin = { network: Network; email: string; deviceId: string; appId: string; deviceToken: string; deviceEncryptionKey: string; challengeId: string;
  correlationState: string; factorIndex: number; otpToken: string; otpHead?: string };
type Who = { network?: Network; appId: string; deviceId: string };
type Fetch = typeof fetch;

const random = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const bytes = (text: string) => new TextEncoder().encode(text);
const latin1 = (text: string) => Uint8Array.from(text, c => c.charCodeAt(0) & 0xff);
const binary = (data: Uint8Array) => String.fromCharCode(...data); // forge's byte strings
const utf8 = (data: Uint8Array) => decodeURIComponent(Array.from(data, b => `%${b.toString(16).padStart(2, '0')}`).join(''));
const b64 = (data: Uint8Array) => btoa(binary(data));
const unb64 = (text: string) => latin1(atob(text));
const hex = (data: Uint8Array) => Array.from(data, b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
function uuid(): string {
  const b = random(16); b[6] = (b[6]! & 0x0f) | 0x40; b[8] = (b[8]! & 0x3f) | 0x80;
  const h = hex(b).toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
// AES-256-GCM as Circle frames it: base64(12-byte IV ‖ ciphertext ‖ tag).
const seal = (key: string, plain: Uint8Array) => { const iv = random(12); const sealed = gcm(unb64(key), iv).encrypt(plain);
  const out = new Uint8Array(12 + sealed.length); out.set(iv); out.set(sealed, 12); return b64(out); };
const open = (key: string, text: string) => { const data = unb64(text); return gcm(unb64(key), data.subarray(0, 12)).decrypt(data.subarray(12)); };
const sealJson = (key: string, value: unknown) => seal(key, bytes(JSON.stringify(value)));
const openJson = (key: string, text: string) => JSON.parse(utf8(open(key, text)));
const oaep = () => ({ md: forge.md.sha256.create(), mgf1: { md: forge.md.sha256.create() } });
const jwtPayload = (token: string) => { try { return JSON.parse(utf8(unb64(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(token.split('.')[1]!.length / 4) * 4, '=')))); } catch { return null; } };

class CircleError extends Error {
  constructor(readonly status: number, message: string) { super(message); this.name = 'CircleError'; }
}
// Only the status and Circle's own short message are kept: a body could echo credentials.
async function call(f: Fetch, on: { network?: Network }, method: 'GET' | 'POST', path: string, headers: Record<string, string>, body?: string): Promise<any> {
  const response = await f(`${net(on).proxy}${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body }) });
  const text = await response.text();
  let json: any = {};
  try { json = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
  if (!response.ok) throw new CircleError(response.status, `Circle ${method} ${path.split('?')[0]} answered ${response.status}${typeof json.message === 'string' ? `: ${json.message.slice(0, 120)}` : ''}`);
  return json;
}
const plain = async (f: Fetch, on: { network?: Network }, method: 'GET' | 'POST', path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) => {
  const json = await call(f, on, method, path, { ...(token ? { 'X-User-Token': token } : {}), ...headers }, body === undefined ? undefined : JSON.stringify(body));
  return json.data ?? json;
};
// The /sdk/ calls carry the app and device, and an encrypted body both ways (an approval may come back with none).
async function sdkCall(f: Fetch, who: Who, token: string, method: 'GET' | 'POST', path: string, body?: string): Promise<string | undefined> {
  const json = await call(f, who, method, path, { 'X-App-Id': who.appId, 'X-Device-Id': who.deviceId, Authorization: `Bearer ${token}`, 'X-User-Token': token }, body);
  return typeof json.data?.encrypt === 'string' ? json.data.encrypt : undefined;
}
async function sdk(f: Fetch, who: Who, token: string, method: 'GET' | 'POST', path: string, body?: string): Promise<string> {
  const encrypted = await sdkCall(f, who, token, method, path, body);
  if (encrypted === undefined) throw new Error(`Circle ${method} ${path} sent no encrypted answer`);
  return encrypted;
}

// The throwaway RSA key Circle wraps the login's OTP token to. Pure JS takes seconds on the phone, so it is made ahead of the login,
// in 50 ms slices with a timer between them: forge's own async mode chains setImmediate, a microtask on React Native, and froze the app.
type Stepper = { createKeyPairGenerationState(bits: number, e: number, options: object): { keys?: forge.pki.rsa.KeyPair };
  stepKeyPairGenerationState(state: object, ms: number): boolean };
export function loginKeys(): Promise<LoginKeys> {
  const rsa = forge.pki.rsa as unknown as Stepper; // in forge, missing from its types
  const state = rsa.createKeyPairGenerationState(2048, 0x10001, { prng: { getBytesSync: (n: number) => binary(random(n)) } });
  return new Promise((resolve, reject) => {
    const step = () => {
      try {
        if (!rsa.stepKeyPairGenerationState(state, 50)) { setTimeout(step, 0); return; }
        resolve({ publicKey: forge.pki.publicKeyToPem(state.keys!.publicKey).replace(/\r\n/g, '\n'), privateKey: state.keys!.privateKey });
      } catch (error) { reject(error); }
    };
    setTimeout(step, 0);
  });
}

const AES_GCM_OID = '60864801650304012E';
const ENVELOPE_OID = '2A864886F70D01010B';
// Circle's DER envelope: [0] version 0, [1] the token sealed under an AES key, [2] that key wrapped to ours, [3] and [4] the algorithms.
function openEnvelope(envelope: string, privateKey: forge.pki.rsa.PrivateKey): string {
  const root = forge.asn1.fromDer(atob(envelope));
  const fields = root.value as forge.asn1.Asn1[];
  if (!Array.isArray(fields) || fields.length !== 5 || fields.some((field, i) => field.tagClass !== forge.asn1.Class.CONTEXT_SPECIFIC || field.type !== i)
    || fields[0]!.value !== '\x00' || hex(latin1(fields[3]!.value as string)) !== AES_GCM_OID || hex(latin1(fields[4]!.value as string)) !== ENVELOPE_OID)
    throw new Error('Circle sent a login envelope this app cannot read');
  const key = privateKey.decrypt(fields[2]!.value as string, 'RSA-OAEP', oaep());
  return utf8(open(btoa(key), btoa((fields[1]!.value as forge.asn1.Asn1[])[0]!.value as string)));
}

// Circle emails the code. Throws, before the code is asked for, at an account the Circle CLI has not set up yet.
export async function startLogin(email: string, keys: LoginKeys, f: Fetch = fetch, network: Network = 'arc'): Promise<PendingLogin> {
  const deviceId = uuid();
  const device = await plain(f, { network }, 'POST', '/v1/w3s/auth/deviceToken', undefined, { idempotencyKey: uuid(), deviceId });
  if (typeof device.deviceToken !== 'string' || typeof device.deviceEncryptionKey !== 'string') throw new Error('Circle sent no device credentials');
  const challenge = await plain(f, { network }, 'POST', '/v1/w3s/auth/challenges', device.deviceToken, { idempotencyKey: uuid(), operation: 'login',
    registeredFactors: [{ factor: 'email_otp', emailOtp: { destination: email, suite: 'RSA_OAEP_256_A256GCM', publicKey: keys.publicKey } }] });
  // A first login also creates the wallets; that is left to the CLI.
  if (challenge.operation === 'bootstrap') throw new Error(`No agent wallets on this account yet: log in once with the Circle CLI (circle wallet login${network === 'arc' ? ' --testnet' : ''}), then here`);
  if (challenge.operation !== 'login' || typeof challenge.challengeId !== 'string' || typeof challenge.correlationState !== 'string')
    throw new Error('Circle answered the login with an unexpected challenge');
  const { appId } = await plain(f, { network }, 'GET', '/config');
  if (typeof appId !== 'string') throw new Error('Circle sent no app id');
  const sent = openJson(device.deviceEncryptionKey, await sdk(f, { network, appId, deviceId }, device.deviceToken, 'GET', `/v1/w3s/sdk/auth/challenges/${challenge.challengeId}`));
  const factorIndex = Array.isArray(sent.requiredFactors) ? sent.requiredFactors.findIndex((factor: any) => factor?.factor === 'email_otp') : -1;
  const wrapped = sent.requiredFactors?.[factorIndex]?.emailOtpParameters?.encryptedOtpToken;
  if (sent.challengeId !== challenge.challengeId || typeof wrapped !== 'string') throw new Error('Circle sent no email code factor');
  const otpToken = openEnvelope(wrapped, keys.privateKey);
  const otpHead = jwtPayload(otpToken)?.otpHead;
  return { network, email, deviceId, appId, deviceToken: device.deviceToken, deviceEncryptionKey: device.deviceEncryptionKey, challengeId: challenge.challengeId,
    correlationState: challenge.correlationState, factorIndex, otpToken, ...(typeof otpHead === 'string' && otpHead.trim() ? { otpHead: otpHead.trim() } : {}) };
}

// Circle's codes read "ABC-123456"; the email's letters are in the OTP token, so six digits are enough to type.
function fullCode(typed: string, head?: string): string {
  const code = typed.trim();
  if (/^\d{6}$/.test(code)) {
    if (!head) throw new Error('Type the whole code from the email, letters included');
    return `${head}-${code}`;
  }
  const match = /^([A-Za-z0-9]+)-(\d{6})$/.exec(code);
  if (!match) throw new Error('The code is six digits');
  if (head && match[1]!.toUpperCase() !== head.toUpperCase()) throw new Error('That code is not the one from the latest email');
  return `${head ?? match[1]!.toUpperCase()}-${match[2]}`;
}

// The code goes into one encrypted request and nowhere else.
export async function finishLogin(pending: PendingLogin, typed: string, f: Fetch = fetch): Promise<CircleSession> {
  const code = fullCode(typed, pending.otpHead);
  let done: any;
  try {
    done = openJson(pending.deviceEncryptionKey, await sdk(f, pending, pending.deviceToken, 'POST', `/v1/w3s/sdk/auth/challenges/${pending.challengeId}/factors`,
      sealJson(pending.deviceEncryptionKey, { idempotencyKey: uuid(), factorSubmissions: [{ requiredFactorIndex: pending.factorIndex,
        emailOtpProof: { destination: pending.email, otpToken: pending.otpToken, code } }] })));
  } catch (error) {
    if (error instanceof CircleError && (error.status === 400 || error.status === 401)) throw new Error('Wrong or expired code: ask for a new one');
    throw error;
  }
  if (String(done.state).toLowerCase() !== 'completed' || ['userToken', 'encryptionKey', 'userSecret', 'storageKey'].some(field => typeof done[field] !== 'string' || !done[field]))
    throw new Error('Circle did not complete the login');
  // Circle confirms the challenge a moment after it completes, so not-yet and 5xx are retried as the CLI does; a 4xx is final.
  let confirmed = false;
  for (const wait of [0, 400, 1200, 2800]) {
    await new Promise(resolve => setTimeout(resolve, wait));
    try {
      const state = await plain(f, pending, 'GET', `/v1/w3s/auth/challenges/${pending.challengeId}`, pending.deviceToken, undefined, { 'X-Correlation-State': pending.correlationState });
      if (String(state.state).toLowerCase() === 'completed') { confirmed = true; break; }
    } catch (error) {
      if (error instanceof CircleError && error.status < 500) throw error;
    }
  }
  if (!confirmed) throw new Error('Circle did not confirm the login');
  const exp = jwtPayload(done.userToken)?.exp;
  if (typeof exp !== 'number') throw new Error('Circle sent a session with no expiry');
  const { wallets } = await plain(f, pending, 'GET', `/v1/w3s/wallets?pageSize=50&blockchain=${net(pending).blockchain}`, done.userToken);
  const wallet = Array.isArray(wallets) ? wallets[0] : undefined;
  if (typeof wallet?.id !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(String(wallet.address))) throw new Error(`No ${net(pending).blockchain} agent wallet on this account`);
  return { network: pending.network, deviceId: pending.deviceId, appId: pending.appId, userToken: done.userToken, encryptionKey: done.encryptionKey,
    encryptedUserSecret: seal(done.storageKey, bytes(done.userSecret)), storageKey: done.storageKey, expiresAt: exp * 1000, walletId: wallet.id, address: wallet.address };
}

// USDC on the session's network as Circle reports it, a decimal string ("19.99"); "0" when the wallet has none.
export async function usdcBalance(session: CircleSession, f: Fetch = fetch): Promise<string> {
  const { tokenBalances } = await plain(f, session, 'GET', `/v1/w3s/wallets/${session.walletId}/balances`, session.userToken);
  const usdc = Array.isArray(tokenBalances) ? tokenBalances.find((b: any) => String(b?.token?.tokenAddress).toLowerCase() === net(session).usdc) : undefined;
  return typeof usdc?.amount === 'string' ? usdc.amount : '0';
}

// Circle's PIN for an email user: sha256 of the user secret's first part and the challenge's share, never typed.
// Each hash goes to Circle under a one-time AES key, itself wrapped to the challenge's RSA key; the legacy pair is sent too, as the CLI does.
function approval(session: CircleSession, challenge: { publicKey?: unknown; pinCodeUserShare?: unknown }) {
  if (typeof challenge.publicKey !== 'string') throw new Error('Circle sent a challenge with no key');
  const key = forge.pki.publicKeyFromAsn1(forge.asn1.fromDer(atob(challenge.publicKey.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '')))) as forge.pki.rsa.PublicKey;
  const wrap = (pinhash: string) => {
    const otkey = random(32);
    const wrapped = key.encrypt(binary(otkey), 'RSA-OAEP', { ...oaep(), seed: binary(random(32)) } as never);
    return b64(bytes(JSON.stringify({ pinhash_struct: sealJson(b64(otkey), { pinhash }), otkey: btoa(wrapped) })));
  };
  const secret = utf8(open(session.storageKey, session.encryptedUserSecret));
  const pin = b64(sha256(latin1(`${secret.split(':')[0]}${typeof challenge.pinCodeUserShare === 'string' ? challenge.pinCodeUserShare : ''}`)));
  const pinhash = sha256(bytes(pin));
  const legacy = bytes(hex(pinhash));
  return { idempotencyKey: uuid(), pinhash: wrap(b64(pinhash)), hashPinhash: b64(sha256(pinhash)),
    additionalPinhash: { version: 0, pinhash: wrap(b64(legacy)), hashPinhash: b64(bytes(hex(sha256(legacy)))) }, deviceInfo: DEVICE, pinType: 'AUTO' };
}
// Fetch a challenge and approve it; Circle's decrypted answer, or null when it sends none (a transaction's approval).
async function approve(f: Fetch, session: CircleSession, challengeId: string): Promise<any> {
  const challenge = openJson(session.encryptionKey, await sdk(f, session, session.userToken, 'GET', `/v1/w3s/sdk/user/challenges/${challengeId}`));
  const answer = await sdkCall(f, session, session.userToken, 'POST', `/v1/w3s/sdk/user/challenges/${challengeId}/approve`,
    sealJson(session.encryptionKey, approval(session, challenge)));
  return answer === undefined ? null : openJson(session.encryptionKey, answer);
}

// A Signer for paidRequest: Nest's checks run before signTypedData is ever called, so a refused 402 sends Circle nothing.
export function circleSigner(session: CircleSession, f: Fetch = fetch): Signer {
  return {
    address: session.address,
    signTypedData: async ({ domain, types, primaryType, message }) => {
      if (!primaryType) throw new Error('Circle signs only typed data that names its primary type');
      const data = JSON.stringify({ types: { EIP712Domain: getTypesForEIP712Domain({ domain: domain as never }), ...(types as object) }, primaryType, domain, message },
        (_key, value) => (typeof value === 'bigint' ? value.toString() : value));
      const { challengeId } = await plain(f, session, 'POST', '/v1/w3s/user/sign/typedData', session.userToken, { walletId: session.walletId, data });
      if (typeof challengeId !== 'string') throw new Error('Circle sent no signing challenge');
      const signature = (await approve(f, session, challengeId))?.data?.signature;
      if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]+$/.test(signature)) throw new Error('Circle approved but sent no signature');
      return signature as `0x${string}`;
    },
  };
}

// Asks Circle every second, for a minute at most, until `done` says yes; Arc is final in about two seconds.
async function poll<T>(ask: () => Promise<T>, done: (answer: T) => boolean, what: string): Promise<T> {
  for (let i = 0; i < 60; i++) {
    const answer = await ask();
    if (done(answer)) return answer;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error(`Circle had not finished ${what} after a minute`);
}

// One contract call from the agent wallet, as a Circle transaction: Circle's bundler sends it (and on Arc testnet sponsored the gas),
// and the hash comes back only once Circle reports the transaction confirmed.
export async function circleCall(session: CircleSession, call: { to: string; data: string }, f: Fetch = fetch): Promise<{ transaction: `0x${string}` }> {
  const { challengeId } = await plain(f, session, 'POST', '/v1/w3s/user/transactions/contractExecution', session.userToken, { idempotencyKey: uuid(),
    walletId: session.walletId, sourceAddress: session.address, blockchain: net(session).blockchain, contractAddress: call.to, callData: call.data, feeLevel: 'MEDIUM' });
  if (typeof challengeId !== 'string') throw new Error('Circle sent no transaction challenge');
  await approve(f, session, challengeId);
  const { challenge } = await poll(() => plain(f, session, 'GET', `/v1/w3s/user/challenges/${challengeId}`, session.userToken),
    (answer: any) => ['COMPLETE', 'FAILED', 'EXPIRED'].includes(answer?.challenge?.status), 'the approval');
  const id = challenge.correlationIds?.[0];
  if (challenge.status !== 'COMPLETE' || typeof id !== 'string') throw new Error(`Circle's approval ended ${challenge.status}`);
  const { transaction } = await poll(() => plain(f, session, 'GET', `/v1/w3s/transactions/${id}`, session.userToken),
    (answer: any) => ['CONFIRMED', 'COMPLETE', 'FAILED', 'CANCELLED', 'DENIED'].includes(answer?.transaction?.state), 'the transaction');
  if (transaction.state !== 'CONFIRMED' && transaction.state !== 'COMPLETE')
    throw new Error(`Circle transaction ${transaction.state}${typeof transaction.errorReason === 'string' ? `: ${transaction.errorReason}` : ''}`);
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(transaction.txHash))) throw new Error('Circle confirmed the transaction but sent no hash');
  return { transaction: transaction.txHash };
}
