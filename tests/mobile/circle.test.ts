// Circle Agent Wallet from the phone, against a stand-in for Circle's proxy written with Node's own crypto from the Circle CLI 1.4.0
// source, so the phone's AES, RSA and PIN code is checked against a second implementation rather than against itself.
import { constants, createCipheriv, createDecipheriv, createHash, generateKeyPairSync, privateDecrypt, publicEncrypt, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
// @ts-expect-error -- node-forge's types live in mobile/; this deep path must be the app's own copy, the one circle.ts uses, so the stub reaches it
import forge from '../../mobile/node_modules/node-forge/lib/index.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { createLookupApp } from '../../server/lookup.js';
import type { Store } from '../../mobile/lib/budget.js';
import { NETWORKS, circleCall, circleSigner, finishLogin, loginKeys, startLogin, usdcBalance, type CircleSession, type LoginKeys } from '../../mobile/lib/circle.js';
import { chainTerms, LookupFailed, paidLookup, type Expected } from '../../mobile/lib/x402.js';

const EMAIL = 'nest@example.com';
const HEAD = 'K7Q';
const CODE = '123456';
const TOKEN = '0x3600000000000000000000000000000000000000';
const WALLET = { id: 'w-arc', address: '0x7286ec1ec69b477bba05ce28a21b1e03748b7765', blockchain: 'ARC-TESTNET' };
const SECRET = 'u5er-secret:rest';
const SHARE = 'pin-share';
const SIGNATURE = `0x${'cd'.repeat(65)}`;
const challengeKeys = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

const aes = (keyB64: string, value: unknown) => {
  const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', Buffer.from(keyB64, 'base64'), iv);
  return Buffer.concat([iv, c.update(JSON.stringify(value)), c.final(), c.getAuthTag()]).toString('base64');
};
const unaes = (keyB64: string, text: string) => {
  const data = Buffer.from(text, 'base64'); const d = createDecipheriv('aes-256-gcm', Buffer.from(keyB64, 'base64'), data.subarray(0, 12));
  d.setAuthTag(data.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(data.subarray(12, -16)), d.final()]).toString());
};
const der = (tag: number, body: Buffer) =>
  Buffer.concat([Buffer.from([tag]), body.length < 128 ? Buffer.from([body.length]) : Buffer.from([0x82, body.length >> 8, body.length & 255]), body]);
// Circle's OTP-token envelope: a fresh AES key wrapped to the phone's RSA key (OAEP, SHA-256), and the token sealed under it.
function envelope(publicKeyPem: string, text: string): string {
  const key = randomBytes(32); const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv);
  const sealed = Buffer.concat([iv, c.update(text), c.final(), c.getAuthTag()]);
  const wrapped = publicEncrypt({ key: publicKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key);
  return der(0x30, Buffer.concat([der(0x80, Buffer.from([0])), der(0xa1, der(0x04, sealed)), der(0x82, wrapped),
    der(0x83, Buffer.from('60864801650304012e', 'hex')), der(0x84, Buffer.from('2a864886f70d01010b', 'hex'))])).toString('base64');
}
const jwt = (payload: object) => `${[{ alg: 'none' }, payload].map(p => Buffer.from(JSON.stringify(p)).toString('base64url')).join('.')}.sig`;
const sha256 = (data: string | Buffer, encoding: 'utf8' | 'latin1' = 'utf8') => createHash('sha256').update(data as string, encoding).digest();

const MINED = `0x${'ef'.repeat(32)}`;
const BASE_WALLET = { id: 'w-base', address: '0xece745ef9d38a03473a5adafa6b71951170448d4', blockchain: 'BASE' };
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
function fakeCircle(operation: 'login' | 'bootstrap' = 'login', transactionOutcome: object = { state: 'CONFIRMED', txHash: MINED }, network: 'arc' | 'base' = 'arc') {
  const proxy = NETWORKS[network].proxy;
  const device = { token: 'device-token', key: randomBytes(32).toString('base64') };
  const user = { token: jwt({ exp: Math.floor(Date.now() / 1000) + 3600 }), key: randomBytes(32).toString('base64') };
  const otpToken = jwt({ otpHead: HEAD });
  const calls: string[] = [];
  const seen: { phoneKey?: string; deviceId?: string; typedData?: any; approve?: any; execution?: any; polls?: number } = {};
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    expect(String(input).startsWith(`${proxy}/`)).toBe(true);
    const method = init.method ?? 'GET';
    const path = url.pathname.slice(new URL(proxy).pathname.length);
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' ? init.body : '';
    calls.push(`${method} ${path}`);
    if (path.startsWith('/v1/w3s/sdk/')) {
      expect(headers.get('x-app-id')).toBe('app-1');
      expect(headers.get('authorization')).toBe(`Bearer ${headers.get('x-user-token')}`);
      seen.deviceId ??= headers.get('x-device-id') ?? undefined;
      expect(headers.get('x-device-id')).toBe(seen.deviceId);
    }
    const asUser = () => expect(headers.get('x-user-token')).toBe(user.token);
    // A signing challenge (sig-1) answers with the signature; a transaction challenge (tx-1) answers with no encrypted body, as Circle may.
    const challenge = /^(GET|POST) \/v1\/w3s\/sdk\/user\/challenges\/(sig-1|tx-1)(\/approve)?$/.exec(`${method} ${path}`);
    if (challenge?.[3]) {
      seen.approve = unaes(user.key, body);
      return challenge[2] === 'sig-1' ? json(200, { data: { encrypt: aes(user.key, { data: { signature: SIGNATURE } }) } }) : json(200, {});
    }
    if (challenge) return json(200, { data: { encrypt: aes(user.key, { challengeId: challenge[2], publicKey: challengeKeys.publicKey, pinCodeUserShare: SHARE, requests: [], status: 'PENDING' }) } });
    switch (`${method} ${path}`) {
      case 'GET /config': return json(200, { appId: 'app-1' });
      case 'POST /v1/w3s/auth/deviceToken': return json(200, { data: { deviceToken: device.token, deviceEncryptionKey: device.key } });
      case 'POST /v1/w3s/auth/challenges': {
        expect(headers.get('x-user-token')).toBe(device.token);
        const { operation: asked, registeredFactors: [factor] } = JSON.parse(body);
        expect(asked).toBe('login');
        expect(factor).toMatchObject({ factor: 'email_otp', emailOtp: { destination: EMAIL, suite: 'RSA_OAEP_256_A256GCM' } });
        seen.phoneKey = factor.emailOtp.publicKey;
        return json(200, { data: { challengeId: 'auth-1', operation, state: 'PENDING', submissionDeadline: 'soon', correlationState: 'corr-1' } });
      }
      case 'GET /v1/w3s/sdk/auth/challenges/auth-1':
        return json(200, { data: { encrypt: aes(device.key, { challengeId: 'auth-1', operation, state: 'PENDING', submissionDeadline: 'soon',
          requiredFactors: [{ factor: 'email_otp', emailOtpParameters: { destinationHint: 'n***@example.com', encryptedOtpToken: envelope(seen.phoneKey!, otpToken) } }] }) } });
      case 'POST /v1/w3s/sdk/auth/challenges/auth-1/factors': {
        const { factorSubmissions: [{ requiredFactorIndex, emailOtpProof }] } = unaes(device.key, body);
        if (requiredFactorIndex !== 0 || emailOtpProof.code !== `${HEAD}-${CODE}` || emailOtpProof.otpToken !== otpToken || emailOtpProof.destination !== EMAIL)
          return json(400, { code: 155112, message: 'OTP value is not matched' });
        return json(200, { data: { encrypt: aes(device.key, { state: 'COMPLETED', userToken: user.token, encryptionKey: user.key, userSecret: SECRET,
          storageKey: randomBytes(32).toString('base64') }) } });
      }
      case 'GET /v1/w3s/auth/challenges/auth-1':
        expect(headers.get('x-correlation-state')).toBe('corr-1');
        return json(200, { data: { challengeId: 'auth-1', operation: 'login', state: 'COMPLETED', result: { accountRootId: 'root-1' } } });
      case 'GET /v1/w3s/wallets':
        asUser(); expect(url.searchParams.get('blockchain')).toBe(NETWORKS[network].blockchain);
        return json(200, { data: { wallets: [network === 'base' ? BASE_WALLET : WALLET] } });
      case 'GET /v1/w3s/wallets/w-arc/balances':
      case 'GET /v1/w3s/wallets/w-base/balances': // both USDCs, so only the token address picks the right one
        asUser();
        return json(200, { data: { tokenBalances: [{ amount: '1.5', token: { symbol: 'EURC', tokenAddress: '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1' } },
          { amount: '0.99', token: { symbol: 'USDC', tokenAddress: BASE_USDC, decimals: 6, blockchain: 'BASE' } },
          { amount: '19.99', token: { symbol: 'USDC', tokenAddress: TOKEN, decimals: 6, blockchain: 'ARC-TESTNET' } }] } });
      case 'POST /v1/w3s/user/sign/typedData': {
        asUser(); const { walletId, data } = JSON.parse(body);
        expect(walletId).toBe(network === 'base' ? 'w-base' : 'w-arc');
        seen.typedData = JSON.parse(data);
        return json(200, { data: { challengeId: 'sig-1' } });
      }
      case 'POST /v1/w3s/user/transactions/contractExecution':
        asUser(); seen.execution = JSON.parse(body);
        return json(200, { data: { challengeId: 'tx-1' } });
      case 'GET /v1/w3s/user/challenges/tx-1': // not yet, then done, as Circle answers while its bundler works
        asUser(); seen.polls = (seen.polls ?? 0) + 1;
        return json(200, { data: { challenge: seen.polls === 1 ? { status: 'IN_PROGRESS' } : { status: 'COMPLETE', correlationIds: ['t-9'] } } });
      case 'GET /v1/w3s/transactions/t-9':
        asUser();
        return json(200, { data: { transaction: transactionOutcome } });
      default: return json(404, { message: `no route ${method} ${path}` });
    }
  };
  return { fetch: fetch as typeof globalThis.fetch, calls, seen, user };
}

// The pinhash Circle's server would unwrap from an approval: RSA-OAEP-SHA256 opens the one-time AES key, which opens {pinhash}.
function unwrapPinhash(encrypted: string): string {
  const { pinhash_struct, otkey } = JSON.parse(Buffer.from(encrypted, 'base64').toString());
  const key = privateDecrypt({ key: challengeKeys.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(otkey, 'base64'));
  return unaes(key.toString('base64'), pinhash_struct).pinhash;
}

let keys: LoginKeys;
beforeAll(async () => { keys = await loginKeys(); }, 120_000); // a real RSA-2048 key, made once: generating one takes seconds

describe('loginKeys', () => {
  // On React Native 0.88 setImmediate is a microtask, so forge's own async key generation, a chain of them, froze the app (Settings would not open).
  it('lets timers run while the key is made, even where setImmediate is a microtask', async () => {
    const original = forge.util.setImmediate;
    forge.util.setImmediate = (callback: () => void) => queueMicrotask(callback);
    const step = forge.pki.rsa.stepKeyPairGenerationState;
    let slices = 0;
    forge.pki.rsa.stepKeyPairGenerationState = (state: object, ms: number) => { slices++; return step(state, ms); };
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 1);
    try { await loginKeys(); } finally { clearInterval(timer); forge.util.setImmediate = original; forge.pki.rsa.stepKeyPairGenerationState = step; }
    expect(ticks).toBeGreaterThan(0);
    expect(ticks).toBeGreaterThanOrEqual(slices - 1); // a timer got its turn after every slice, not only once before the first
  }, 120_000);
});

describe('Circle login', () => {
  it('logs in with the six digits from the email, adding the code prefix Circle expects, and keeps no email in the session', async () => {
    const circle = fakeCircle();
    const session = await finishLogin(await startLogin(EMAIL, keys, circle.fetch), CODE, circle.fetch);
    expect(session).toMatchObject({ walletId: 'w-arc', address: WALLET.address, userToken: circle.user.token, encryptionKey: circle.user.key, deviceId: circle.seen.deviceId });
    expect(session.expiresAt).toBeGreaterThan(Date.now() + 3_500_000);
    expect(session.expiresAt).toBeLessThanOrEqual(Date.now() + 3_600_000);
    expect(JSON.stringify(session)).not.toContain(EMAIL);
    expect(JSON.stringify(session)).not.toContain(SECRET); // only ever stored encrypted
    expect(circle.seen.phoneKey).toMatch(/^-----BEGIN PUBLIC KEY-----\n/);
    expect(circle.calls).toEqual(['POST /v1/w3s/auth/deviceToken', 'POST /v1/w3s/auth/challenges', 'GET /config', 'GET /v1/w3s/sdk/auth/challenges/auth-1',
      'POST /v1/w3s/sdk/auth/challenges/auth-1/factors', 'GET /v1/w3s/auth/challenges/auth-1', 'GET /v1/w3s/wallets']);
  });
  it.each([`${HEAD}-${CODE}`, `${HEAD.toLowerCase()}-${CODE}`, ` ${CODE} `])('takes the code typed as %j too', async typed => {
    const circle = fakeCircle();
    await expect(finishLogin(await startLogin(EMAIL, keys, circle.fetch), typed, circle.fetch)).resolves.toMatchObject({ walletId: 'w-arc' });
  });
  it('refuses a code with another prefix before sending it', async () => {
    const circle = fakeCircle();
    const pending = await startLogin(EMAIL, keys, circle.fetch);
    await expect(finishLogin(pending, `ZZZ-${CODE}`, circle.fetch)).rejects.toThrow('That code is not the one from the latest email');
    expect(circle.calls).not.toContain('POST /v1/w3s/sdk/auth/challenges/auth-1/factors');
  });
  it('says the code is wrong when Circle refuses it', async () => {
    const circle = fakeCircle();
    await expect(finishLogin(await startLogin(EMAIL, keys, circle.fetch), '000000', circle.fetch)).rejects.toThrow('Wrong or expired code');
  });
  it('stops at an account with no agent wallets yet, which only the Circle CLI sets up', async () => {
    const circle = fakeCircle('bootstrap');
    await expect(startLogin(EMAIL, keys, circle.fetch)).rejects.toThrow('No agent wallets on this account yet');
    expect(circle.calls.some(call => call.includes('initialize'))).toBe(false);
  });
});

describe('circleCall', () => {
  const SELLER = '0xf46f48677e11aae0f3354aa69b2fa10c8fd8dbe8';
  it('runs a contract call as a Circle transaction, approved with the derived PIN, and returns the hash once Circle says it is confirmed', async () => {
    const circle = fakeCircle();
    const session = await finishLogin(await startLogin(EMAIL, keys, circle.fetch), CODE, circle.fetch);
    await expect(circleCall(session, { to: SELLER, data: '0xabcdef' }, circle.fetch)).resolves.toEqual({ transaction: MINED });
    expect(circle.seen.execution).toMatchObject({ walletId: 'w-arc', sourceAddress: WALLET.address, blockchain: 'ARC-TESTNET', contractAddress: SELLER, callData: '0xabcdef' });
    expect(circle.seen.execution.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(circle.seen.approve.pinType).toBe('AUTO');
    expect(circle.seen.polls).toBe(2);
  });
  it("throws Circle's reason when the transaction fails, so nothing reads as bought", async () => {
    const circle = fakeCircle('login', { state: 'FAILED', errorReason: 'EXECUTION_REVERTED', txHash: MINED });
    const session = await finishLogin(await startLogin(EMAIL, keys, circle.fetch), CODE, circle.fetch);
    await expect(circleCall(session, { to: SELLER, data: '0xabcdef' }, circle.fetch)).rejects.toThrow('Circle transaction FAILED: EXECUTION_REVERTED');
  });
});

describe('Base mainnet', () => {
  it("logs in through Circle's live proxy, finds the BASE wallet, reads Base USDC, and signs there", async () => {
    const circle = fakeCircle('login', undefined, 'base');
    const session = await finishLogin(await startLogin(EMAIL, keys, circle.fetch, 'base'), CODE, circle.fetch);
    expect(session).toMatchObject({ network: 'base', walletId: 'w-base', address: BASE_WALLET.address });
    expect(await usdcBalance(session, circle.fetch)).toBe('0.99');
    const signature = await circleSigner(session, circle.fetch).signTypedData({ domain: { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: BASE_USDC },
      types: { TransferWithAuthorization: [{ name: 'from', type: 'address' }] }, primaryType: 'TransferWithAuthorization', message: { from: BASE_WALLET.address } });
    expect(signature).toBe(SIGNATURE);
    expect(circle.seen.typedData.domain.chainId).toBe(8453);
  });
  it('keeps a session saved before networks existed on Arc testnet', async () => {
    const circle = fakeCircle();
    const { network: _none, ...saved } = await finishLogin(await startLogin(EMAIL, keys, circle.fetch), CODE, circle.fetch);
    expect(await usdcBalance(saved as CircleSession, circle.fetch)).toBe('19.99'); // the fake only answers on the testnet proxy
  });
});

describe('usdcBalance', () => {
  it("reads the wallet's USDC on Arc testnet from Circle, picked by token address", async () => {
    const circle = fakeCircle();
    const session = await finishLogin(await startLogin(EMAIL, keys, circle.fetch), CODE, circle.fetch);
    expect(await usdcBalance(session, circle.fetch)).toBe('19.99');
  });
});

// The merchant lookup, as on morty's /arc, with a facilitator that records what it was handed.
const PAY_TO = '0x30ABfbE1Ae448515d2671D9E3C02f5Bf437d8048';
const ARC = { chainId: 5042002, token: TOKEN as `0x${string}`, tokenName: 'USDC', tokenVersion: '2' };
const expected: Expected = { ...chainTerms({ ...ARC, seller: PAY_TO }), maxAmount: 10000n, payTo: PAY_TO };
async function seller() {
  const verified: any[] = [];
  const facilitator = {
    getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'eip155:5042002' }], extensions: [], signers: {} }),
    verify: async (payload: any) => { verified.push(payload); return { isValid: true, payer: payload.payload.authorization.from }; },
    settle: async (payload: any) => ({ success: true, transaction: `0x${'ab'.repeat(32)}`, network: 'eip155:5042002', payer: payload.payload.authorization.from }),
  };
  const server: Server = createLookupApp({ facilitator: facilitator as never, payTo: PAY_TO, ...ARC }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/lookup`, verified,
    stop: () => new Promise(done => { server.closeAllConnections(); server.close(done); }) };
}
const memory = (): Store & { text: string | null } => {
  const store = { text: null as string | null, read: () => store.text, write: (text: string) => { store.text = text; } };
  return store;
};

describe('circleSigner, paying a lookup through paidLookup', () => {
  let circle: ReturnType<typeof fakeCircle>;
  let session: CircleSession;
  beforeAll(async () => { circle = fakeCircle(); session = await finishLogin(await startLogin(EMAIL, keys, circle.fetch), CODE, circle.fetch); });

  it('has Circle sign the EIP-3009 transfer after the checks, approved with the PIN derived from the user secret and the challenge share', async () => {
    const s = await seller();
    try {
      const out = await paidLookup({ url: s.url, merchant: 'GITHUB', signer: circleSigner(session, circle.fetch), expected, budget: memory() });
      expect(out.result).toMatchObject({ operator: 'GitHub', listedParent: 'Microsoft' });
      expect(out.fee).toBe(10000n);
      expect(s.verified[0].payload).toMatchObject({ signature: SIGNATURE, authorization: { from: WALLET.address, to: PAY_TO, value: '10000' } });

      const typed = circle.seen.typedData;
      expect(typed.primaryType).toBe('TransferWithAuthorization');
      expect(typed.types.EIP712Domain.map((f: { name: string }) => f.name)).toEqual(['name', 'version', 'chainId', 'verifyingContract']);
      expect(typed.domain).toMatchObject({ name: 'USDC', version: '2', chainId: 5042002, verifyingContract: TOKEN });
      expect({ ...typed.message, from: typed.message.from.toLowerCase() }).toMatchObject({ from: WALLET.address, to: PAY_TO, value: '10000' }); // integers as decimal strings

      const pin = sha256(`${SECRET.split(':')[0]}${SHARE}`, 'latin1').toString('base64');
      const pinhash = sha256(pin);
      const hex = (data: Buffer) => data.toString('hex').toUpperCase();
      const approve = circle.seen.approve;
      expect(approve.pinType).toBe('AUTO');
      expect(approve.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
      expect(unwrapPinhash(approve.pinhash)).toBe(pinhash.toString('base64'));
      expect(approve.hashPinhash).toBe(sha256(pinhash).toString('base64'));
      expect(approve.additionalPinhash.version).toBe(0);
      expect(unwrapPinhash(approve.additionalPinhash.pinhash)).toBe(Buffer.from(hex(pinhash)).toString('base64'));
      expect(approve.additionalPinhash.hashPinhash).toBe(Buffer.from(hex(sha256(hex(pinhash)))).toString('base64'));
      expect(approve.deviceInfo).toEqual({ os: { model: '', version: '' }, browser: { model: 'WebSDK', version: '' }, device: { model: 'Desktop', version: '' }, sdk: { model: 'Web', version: '' } });
    } finally { await s.stop(); }
  });

  // Payee and network are Nest's checkRequirement; an amount over the cap is the x402 client's own spend controls, earlier still.
  it.each([
    ['payee', { ...expected, payTo: '0x2222222222222222222222222222222222222222' }, 'Refused to pay: payTo'],
    ['network', { ...expected, network: 'eip155:1' }, 'Refused to pay: network'],
    ['amount', { ...expected, maxAmount: 9999n }, 'maxAmountPerPayment'],
  ] as const)('sends nothing to Circle and signs nothing when the 402 has another %s', async (_field, terms, reason) => {
    const s = await seller(); const before = circle.calls.length;
    try {
      const failure = await paidLookup({ url: s.url, merchant: 'GITHUB', signer: circleSigner(session, circle.fetch), expected: terms, budget: memory() }).catch(e => e);
      expect(failure).toBeInstanceOf(LookupFailed);
      expect(failure.message).toContain('Refused to pay');
      expect(failure.message).toContain(reason);
      expect(failure.feeMayBePaid).toBe(false);
      expect(circle.calls.length).toBe(before);
      expect(s.verified).toHaveLength(0);
    } finally { await s.stop(); }
  });
});
