# Circle Agent Wallet on the phone: Phase 1 trace

23 Nov 2026. Read-only trace of `@circle-fin/cli` 1.4.0 (npm tarball, `sha512-lwd1z59u…xBl9Q==`). No network writes, no login, nothing sent to Circle.

Every claim carries a tag: **[code]** read in the CLI's source, **[docs]** read in Circle's published docs or Terms, **[inferred]** my reasoning, not verified. File references like `sdk-client.ts:526` point into the CLI's own TypeScript, which ships in the package: `dist/index.js.map` carries `sourcesContent` for 128 first-party files under `src/`. I checked that the bundle matches the map (the same endpoint strings, `pinType: "AUTO"`, the proxy host, and the `circle-cli/` User-Agent all appear in `dist/index.js`) [code].

## Step 0 result (23 Nov 2026): an agent wallet paid Nest's lookup on Arc testnet

Run with the Circle CLI 1.4.0 on the Mac, telemetry off. Nico accepted the Terms and logged in himself in his own terminal.

The login created agent wallet `0x7286ec1ec69b477bba05ce28a21b1e03748b7765` on ARC-TESTNET. `circle wallet fund` brought 20 USDC from Circle's faucet. The wallet was undeployed (no code), so a 0.01 USDC self-transfer deployed it: [`0xc85d4380…84ce8`](https://explorer.testnet.arc.io/tx/0xc85d4380752a82f07832364b3fb5c2d721ee7a5e0decb14a97a297e657184ce8). Its 0.0094 USDC network fee didn't come out of the wallet, so something sponsored it; Circle's gas sponsorship is the likely source [inferred].

Then `circle services pay 'https://morty.tail73d5db.ts.net/arc/lookup?merchant=Starbucks' --address 0x7286… --chain ARC-TESTNET --max-amount 0.01` returned the lookup's answer (Starbucks → SBUX). The seller's receipt was `success: true`, tx [`0x3e56973f…93cb9`](https://explorer.testnet.arc.io/tx/0x3e56973fa7779d1d989ff2c109134c2702d22875190a16b9c44c2c48ae093cb9?tab=token_transfers).

On-chain [measured: Arc testnet RPC], the tx succeeded in block 73600777. It called Arc USDC with selector `0xcf092995`, the `bytes`-signature `transferWithAuthorization` that smart-account signatures need. It was sent by Circle's facilitator (`0x07c2…ff11`) and moved 0.01 USDC from the agent wallet to the lookup's payee `0x30AB…8048`. The wallet ended at 19.99 USDC. **Risk 3 is resolved:** Circle's facilitator and Arc's USDC accept an agent wallet's signature for a plain x402 `exact` payment, once the wallet is deployed.

## Phase 2 result (23 Nov 2026): the iPhone pays with the agent wallet

`mobile/lib/circle.ts` makes the CLI's calls (Auth V2 login, wallet, balance, typed-data signing) with node-forge for RSA and @noble for AES-GCM and SHA-256. `screens/CircleWallet.tsx` adds a Settings box with the login, the address, the balance, a "Pay merchant lookups with it" switch and Log out. With the switch on, `App.tsx` hands `paidLookup` a Circle signer instead of the WDK one; an expired session refuses the lookup instead of falling back. The tests (`tests/mobile/circle.test.ts`) run against a stand-in for Circle's proxy written with Node's own crypto from the CLI's source.

On Nico's iPhone 17e he logged in with the emailed code, saw `0x7286…7765`, and paid two lookups. Both went through Circle's facilitator using the smart-account `transferWithAuthorization` (`0xcf092995`), and both succeeded [measured: Arc testnet RPC]:
- Battle.net: [`0xe65982f0…c803`](https://explorer.testnet.arc.io/tx/0xe65982f0a2548aac3df2fd9fccd46dcb681e330c0a4e8465261b7bf386d7c803?tab=token_transfers), 03:18 local.
- Spotify: [`0x93e54e3e…b09e`](https://explorer.testnet.arc.io/tx/0x93e54e3e3b55f212e99954ba6c74183dfb170d2f908b4b708b58cc2e6264b09e?tab=token_transfers), 03:24 local, on the fixed build.

The wallet ended at 19.97 USDC: the CLI test and the two phone lookups cost 0.01 each. **Risk 2 is resolved:** the proxy accepted the phone's own User-Agent.

The first build froze when Settings opened. React Native 0.88 runs `setImmediate` as a microtask, and forge's async RSA key generation chains it, so the UI never got a turn until the key was done. The key is now made in 50 ms slices with a timer between them, and only once the email field is touched. Without the JIT (Node `--jitless`, a stand-in for the phone) it took about 22 s. Its time on the iPhone was not measured.

## Stock buys from the agent wallet (23 Nov 2026)

The index seller's `buy` pulls USDC with the `bytes`-signature `receiveWithAuthorization` and mints ERC-1155 shares to the buyer. The agent wallet answers `onERC1155Received` with the magic value and declares the receiver interface [measured: eth_call]. So a buy needs no contract change: Circle signs the authorization (`/user/sign/typedData`), and the `buy` call goes out as a Circle contract execution (`/user/transactions/contractExecution`, approved like a signature, then polled until confirmed; `circleCall` in `mobile/lib/circle.ts`).

Checked from the Mac with the CLI before the phone, on the order the app's own `buildOrder` makes: [`0x7fe9f47c…5e6a`](https://explorer.testnet.arc.io/tx/0x7fe9f47c4fc0b5f1fb3166131a6a2b64cd85acf6fcf1860ba51260b5c09f5e6a). Circle's bundler sent it through the ERC-4337 EntryPoint v0.7. It moved 0.10 USDC from the agent wallet to the seller and minted 0.001 Walmart shares (id 484) to the agent wallet. The balance fell from 19.97 to exactly 19.87, so **Circle sponsored the gas** [measured]. Circle's signature for the smart account was 65 bytes.

## Base mainnet for Agentic Reservations (23 Nov 2026)

Mainnet is a separate Circle account, with its own proxy (`/proxy/live`), login and wallets. Nico's Base agent wallet is `0xece745ef9d38a03473a5adafa6b71951170448d4`. A zero `approve` from it deployed it ([`0x23a68448…9029`](https://basescan.org/tx/0x23a68448ace4b365ed192d5a13e4df6adefe633200f4fdff83a733a0125e9029)) while it held no ETH, so **Circle sponsors gas on Base mainnet too** [measured]. Nico then funded it with 1.00 USDC.

`circle services pay` to Agentic Reservations then paid 0.01 USDC from it: [`0xb7322949…1823`](https://basescan.org/tx/0xb7322949cdbef30a2ca20eb55a87944388f7c77290fe3ac1be5b97058e771823). Agentres's facilitator (the 402 carries Coinbase's `bazaar` extension) submitted the v,r,s `transferWithAuthorization` (`0xe3ee160e`) with the agent wallet's 65-byte signature. Base USDC accepted it, and 10 West Village restaurants came back.

The app now keeps a Base session next to the Arc one (Settings, "Base · mainnet"). With the switch on, `dine()` pays Agentic Reservations from it. From the iPhone, after the second login, a spoken West Village search paid 0.01 USDC from `0xece7…48d4` to Agentic Reservations: [`0xf5266222…4d65`](https://basescan.org/tx/0xf526622256757407cccee3499161a4eebad77d5b3fdc3433cfe3079dda394d65), status success [measured: Base RPC].

## The answer to the crux

**Circle's servers do not sign on the session alone, and the phone does not need any secret that only exists on the CLI's machine.** Every signature goes through a challenge, and the client approves it with a PIN hash. That PIN is not something the user types: the client derives it from a `userSecret` that Circle's server hands over at login, plus a `pinCodeUserShare` that comes with each challenge [code: `crypto.ts:387`, `sdk-client.ts:585`]. That is the "user's secret credential" in the Terms' description of 2-of-2 MPC, "Key Shares can only be invoked for signing with the user's secret credential" [docs: Agent Terms §4.1].

So the whole signing capability is the session: `userToken`, `encryptionKey`, `encryptedUserSecret`, `storageKey`, `deviceId`. All five come from Circle's login responses, except `deviceId`, which is a random UUID the client makes up [code: `auth-flow.ts:305`]. Nothing is bound to the machine: no device key pair, no attestation, no entity secret. The only key the client generates is a throwaway RSA-2048 pair that unwraps the OTP token during login, and it's discarded afterwards [code: `auth-flow.ts:307`]. Whoever holds those five values can sign for the wallet until the `userToken` expires. That is exactly why the phone must keep them in the Keychain and nowhere else.

The EIP-3009 signature for `services pay` comes back in the decrypted response to `POST /v1/w3s/sdk/user/challenges/{id}/approve`, as `data.signature` [code: `x402-client.ts:465–481`].

## Hosts

The CLI never calls `api.circle.com` for wallet work. Every wallet call goes to **`https://agentic-wallet.circle.com/proxy/test`** on testnet (`/proxy/live` on mainnet) [code: `config.ts:24,218`]. That is a Circle-run proxy that "injects the Authorization header with the Circle API key" and forwards to Programmable Wallets under `/v1/w3s/...` [code: `circle-http-client.ts:216`]. The CLI holds no API key. `GET /proxy/test/config` returns the `appId` [code: `circle-http-client.ts:224`].

The other hosts: `agentic-wallet.circle.com/v1/policy` (policy writes, mainnet only, through `/proxy/live-user`) [code: `auth-flow.ts:850`, `config.ts:234`]; `agentic-wallet.circle.com/v1/cli/version` (a force-upgrade policy the CLI checks) [code: `version.ts:137`]; `api.circle.com/v2/x402/discovery/resources` (service search) [code: `commands/services/search.ts:15`]; `gateway-api(-testnet).circle.com/v1` (Gateway balances, batched sellers only) [code: `gateway-client.ts:8`]; `browser-intake-datadoghq.com` (telemetry, on by default) [code: `telemetry.ts:14`].

## Flow

```
LOGIN (Auth V2, the default)                       all under agentic-wallet.circle.com/proxy/test
  1  GET  /config                                   → appId
  2  POST /v1/w3s/auth/deviceToken                  → deviceToken, deviceEncryptionKey
  3  (phone) RSA-2048 key pair, throwaway
  4  POST /v1/w3s/auth/challenges                   → challengeId, operation, correlationState   ← Circle emails the code
  5  GET  /v1/w3s/sdk/auth/challenges/{id}          → encrypted: required factors, encryptedOtpToken
  6  (phone) RSA-unwrap → otpToken; its JWT payload names the code's prefix (otpHead)
  7  user types the code
  8  POST /v1/w3s/sdk/auth/challenges/{id}/factors  → encrypted: userToken, encryptionKey, userSecret, storageKey
  9  GET  /v1/w3s/auth/challenges/{id}              → state completed, accountRootId
 10  first login only ("bootstrap"): POST /v1/w3s/user/initialize → challenge → approve (as in PAY 3–6)
                                                       creates an SCA wallet on every testnet EVM chain, ARC-TESTNET included
WALLET
 11  GET  /v1/w3s/wallets?blockchain=ARC-TESTNET     → id, address (an SCA), eoaOwnerAddress, state
BALANCE
 12  GET  /v1/w3s/wallets/{id}/balances             → tokenBalances[{amount, token{symbol, decimals, tokenAddress}}]
PAY (plain x402 "exact", EIP-3009)
  1  GET  seller                                    → 402 + payment requirements
  2  (phone) Nest's checkRequirement: scheme, network, asset, amount cap, pinned payTo     ← refuse here, nothing sent to Circle
  3  POST /v1/w3s/user/sign/typedData               → challengeId          (body: walletId + EIP-712 JSON)
  4  GET  /v1/w3s/sdk/user/challenges/{id}          → encrypted: publicKey, pinCodeUserShare
  5  (phone) PIN = sha256(userSecret-head ‖ pinCodeUserShare); pinhash RSA-OAEP-wrapped to publicKey
  6  POST /v1/w3s/sdk/user/challenges/{id}/approve  → encrypted: data.signature
  7  GET  seller + PAYMENT-SIGNATURE header         → 200 + PAYMENT-RESPONSE (tx hash), settled by Circle's facilitator
```

## Each call

Two header sets exist [code]. **Plain** calls (`circle-http-client.ts:266`) send `Content-Type: application/json`, `X-User-Token: <token>` and `User-Agent: circle-cli/1.4.0`, take a JSON body, and return the response's `data` object. **SDK** calls (`sdk-client.ts:638`, every path under `/v1/w3s/sdk/`) add `X-App-Id`, `X-Device-Id` and `Authorization: Bearer <token>`, send a bare base64 string as the body (AES-256-GCM, 12-byte IV prefix, under `deviceEncryptionKey` during login and `encryptionKey` after), and return `{data: {encrypt: "<base64>"}}` encrypted under the same key.

| # | Call | Token in headers | Request | Response | Source |
|---|---|---|---|---|---|
| 1 | `GET /config` | none | — | `{appId, passkeyCeremonyOrigin}` | `circle-http-client.ts:224` |
| 2 | `POST /v1/w3s/auth/deviceToken` | none | `{idempotencyKey, deviceId}` | `{deviceToken, deviceEncryptionKey}` | `circle-http-client.ts:333` |
| 4 | `POST /v1/w3s/auth/challenges` | deviceToken | `{idempotencyKey, operation:"login", registeredFactors:[{factor:"email_otp", emailOtp:{destination, suite:"RSA_OAEP_256_A256GCM", publicKey:<PEM>}}]}` | `{challengeId, operation:"login"\|"bootstrap", state, submissionDeadline, correlationState}` | `circle-http-client.ts:499`, `auth-flow.ts:308` |
| 5 | `GET /v1/w3s/sdk/auth/challenges/{id}` | deviceToken (SDK) | — | decrypts to `{challengeId, operation, state, requiredFactors:[{factor:"email_otp", emailOtpParameters:{destinationHint, encryptedOtpToken}}], submissionDeadline}` | `sdk-client.ts:300` |
| 6 | (local) | — | `encryptedOtpToken`: DER envelope; RSA-OAEP-SHA256 unwraps an AES key, AES-GCM decrypts | `otpToken` (a JWT whose payload has `otpHead`) | `crypto.ts:208`, `prompt.ts:25` |
| 8 | `POST /v1/w3s/sdk/auth/challenges/{id}/factors` | deviceToken (SDK) | encrypts `{idempotencyKey, factorSubmissions:[{requiredFactorIndex, emailOtpProof:{destination, otpToken, code:"ABC-123456"}}]}` | decrypts to `{state:"COMPLETED", userToken, encryptionKey, userSecret, storageKey, refreshToken?, linkToken?}` | `sdk-client.ts:338` |
| 9 | `GET /v1/w3s/auth/challenges/{id}` | deviceToken, plus `X-Correlation-State` | — | `{challengeId, operation, state:"completed", result:{accountRootId}}`, retried 0/0.4/1.2/2.8 s | `circle-http-client.ts:543`, `auth-flow.ts:529` |
| 10 | `POST /v1/w3s/user/initialize` | userToken | `{idempotencyKey, accountType:"SCA", blockchains:[…testnet EVM]}` | `{challengeId}`; 409 means already initialized | `circle-http-client.ts:395`, `auth-flow.ts:264` |
| 11 | `GET /v1/w3s/wallets` | userToken | query `pageSize=50&blockchain=ARC-TESTNET[&address=]` | `{wallets:[{id, address, blockchain, eoaOwnerAddress, …}]}` | `circle-http-client.ts:419` |
| 12 | `GET /v1/w3s/wallets/{id}/balances` | userToken | query `tokenAddress=` optional | `{tokenBalances:[{amount, token:{name, symbol, blockchain, decimals, isNative, tokenAddress}}]}` | `circle-http-client.ts:621` |
| P3 | `POST /v1/w3s/user/sign/typedData` | userToken | `{walletId, data:<JSON: types incl. EIP712Domain, primaryType, domain, message; bigints as decimal strings>}` (no idempotency key) | `{challengeId}` | `circle-http-client.ts:922`, `x402-client.ts:436` |
| P4 | `GET /v1/w3s/sdk/user/challenges/{id}` | userToken (SDK) | — | decrypts to `{challengeId, publicKey:<RSA PEM>, pinCodeUserShare, requests, status}` | `sdk-client.ts:275` |
| P6 | `POST /v1/w3s/sdk/user/challenges/{id}/approve` | userToken (SDK) | encrypts `{idempotencyKey, pinhash, hashPinhash, additionalPinhash:{version:0, pinhash, hashPinhash}, deviceInfo:{os, browser:"WebSDK", device:"Desktop", sdk:"Web"}, pinType:"AUTO"}` | decrypts to `{data:{signature}}`; 403 means already approved; "undeployed wallet" means the SCA needs a first transaction | `sdk-client.ts:526`, `commands/wallet/helpers.ts:204` |
| — | `GET /v1/w3s/user/challenges/{id}` | userToken | — | `{challenge:{status, correlationIds}}`, polled for initialize and transfers | `circle-http-client.ts:591` |
| — | `POST /v1/w3s/users/token/deactivate` | userToken | `{idempotencyKey, scope:"local"\|"all"}` | 204 (logout) | `circle-http-client.ts:381` |

The PIN math, all [code: `crypto.ts`]: `userSecret = AES-GCM-decrypt(encryptedUserSecret, storageKey)`; `pin = base64(sha256_latin1(userSecret.split(':')[0] + pinCodeUserShare))`; `pinhash = sha256(utf8(pin))`, `hashPinhash = sha256(pinhash)`, plus a legacy v0 pair built from the uppercase hex digests. Each pinhash is wrapped as `base64(JSON{pinhash_struct: AES-GCM(otkey, JSON{pinhash}), otkey: RSA-OAEP-SHA256(publicKey, otkey)})` with a fresh 32-byte `otkey`.

The older login path still exists (`POST /v1/w3s/users/email/token` returns the `otpToken` in the clear, then `POST /v1/w3s/sdk/users/email/verifyOTP`) [code: `circle-http-client.ts:313`, `sdk-client.ts:218`]. The CLI uses it when the server reports a pre-V2 account, or when `CIRCLE_EXPERIMENTAL_AUTH_V2=0` is set [code: `auth-flow.ts:405`, `feature-flags.ts:12`]. It needs no RSA key generation, which matters on the phone (see below).

## Where the CLI keeps the session

On a Mac, the secrets go in the login Keychain as a generic password: service `circle-cli`, account `agent-session-testnet`, value JSON `{userToken, encryptionKey, encryptedUserSecret, storageKey, linkToken}` [code: `session.ts:115`, `keychain.ts:56`, `constants.ts`]. Alongside, `~/.circle-cli/profiles/agent/session.json` (mode 0600) holds `{email, testnet:{email, deviceId, expiresAt}}` [code: `session.ts:41,188`]. If the keychain is unavailable, the whole session goes into that file instead [code: `session.ts:198`]. The refresh token is deliberately never stored, so an expired session means a fresh email code [code: `auth-flow.ts:232`]. Expiry is the `exp` of the `userToken` JWT [code: `session.ts:542`]; "about 28 days" is from the earlier session, not something I re-checked. Pending logins sit for at most 10 minutes in `~/.circle-cli/login-requests/<uuid>.json`, with the device token and OTP token in them [code: `auth-flow.ts:117`].

Two things are worth knowing. `encryptedUserSecret` and the `storageKey` that decrypts it are stored side by side, so that encryption adds nothing at rest [code]. And Terms acceptance is a local file, `~/.circle-cli/terms.json`; the gate sends nothing to Circle [code: `terms/gate.ts`, `terms/config.ts`]. I did not open the real session on this Mac.

## What must live on the phone

In the Keychain: `userToken`, `encryptionKey`, `encryptedUserSecret`, `storageKey`, `deviceId`, `expiresAt`. Not the email: it's only needed during login (calls 4 and 8), so it can stay in memory. Not the code: it goes straight into call 8 and is dropped.

One correction to the brief: the app doesn't use `expo-secure-store`, which isn't installed. WDK keeps the wallet key in the Keychain through `react-native-keychain` 10.0.0, a dependency of `@tetherto/wdk-react-native-core`. That module is already linked into the iOS build (`RNKeychain (10.0.0)` in `mobile/ios/Podfile.lock`) [code]. That WDK stores the key through it is inferred from the dependency and the comments in `mobile/lib/wallet.ts`. Using `react-native-keychain` for the session as well means no new native module, though it should become a direct dependency in `mobile/package.json`.

Crypto the phone needs: SHA-256, AES-256-GCM, random bytes, RSA-OAEP-SHA256 encryption (every payment), plus RSA-2048 key generation and decryption (V2 login only). Already in the tree: `@noble/hashes` 2.4.0 and `@noble/ciphers` 1.3.0 (through viem), `react-native-get-random-values` [code: `npm ls`]. `expo-crypto` 55 has AES-GCM but no RSA [code: its `build/*.d.ts`]. **RSA is the one dependency to add:** `node-forge` is pure JS and in the tree only through `@expo/cli`, so it isn't in the app bundle. Generating an RSA-2048 key in pure JS on Hermes could take seconds [inferred]. That would happen once per login, or never if the older login path still works for this account [inferred].

The integration seam already exists. `paidRequest` takes any `Signer` (`{address, signTypedData}`) and runs `checkRequirement` in `onBeforePaymentCreation`, before the signer is ever called [code: `mobile/lib/x402.ts:34,79`]. The CLI does the same thing: `createCircleViemSigner` is a viem-shaped signer whose `signTypedData` makes calls P3–P6 [code: `x402-client.ts:456`]. A Circle signer for the phone is the same idea in about 150 lines; `paidRequest` doesn't change [inferred].

## Docs and Terms

**Docs** [docs, checked against developers.circle.com's full text dump and its 33 OpenAPI specs]. Half the calls are public. `POST /users/email/token`, `POST /user/initialize`, `GET /wallets`, `GET /wallets/{id}/balances`, `POST /user/sign/typedData` and `GET /user/challenges/{id}` are all in the user-controlled wallets API reference. There, though, they're called from your own server with your own API key and your own App ID; here, Circle's proxy adds its key. Nothing under `/auth/*` ("Auth V2"), `/users/token/deactivate`, or any `/sdk/*` path is on developers.circle.com. Neither is PIN-less signing (`pinType: "AUTO"`, the user secret): the docs only say that email and social users see a confirmation screen instead of a PIN. Agent Wallets are documented only as "through Circle CLI without writing integration code" (developers.circle.com/agent-stack/agent-wallets). There's no agent-wallet SDK or API, and no announcement of a mobile or JS one.

**The important exception: Circle publishes code that does this outside the CLI.** `circlefin/skills` (Apache-2.0, last synced 18 Nov 2026) has `plugins/circle/skills/recover-eco-funds/scripts/sign-eoa-authorization.mjs`. That script reads the CLI's session out of the macOS Keychain (`security find-generic-password -s circle-cli -a agent-session-…`) and gets the `appId` from `agentic-wallet.circle.com/config`. It then calls `GET /v1/w3s/sdk/user/challenges/{id}`, derives the PIN as `sha256(userSecret-head + pinCodeUserShare)`, and posts `pinType: "AUTO"` to `/approve`. It does all of this with plain `fetch` and no `circle-cli` User-Agent [code: read via the GitHub API, `_shared.mjs:248,288`]. So Circle itself ships a non-CLI client of the same proxy, using the same signing protocol a phone would.

An official React Native SDK exists for user-controlled wallets (`@circle-fin/w3s-pw-react-native-sdk` 2.2.9, 4 Nov 2026, Expo config plugins, iOS 15.1+) [docs]. It's built for apps with their own Console App ID and server-side API key, and it shows Circle's confirmation UI for email users. Whether it would accept the agent-wallet `appId` and a proxy-issued session is unknown [inferred]. Even if it did, it's a large native dependency, and the confirmation UI would break the agent's unattended payments. I'm not recommending it for the spike.

**Terms** (Agent Platform Terms of Use, last updated 11 May 2026) [docs]. Nothing forbids calling the backend from your own app for your own account. The Agent Platform is defined to include "APIs" and the CLI as "programmatic interface tools … to enable you, your software, or your AI Agents to access" it (§1, §1.2), and automated use is allowed (preamble). The clauses that matter are conditions:

- §3 and §15 forbid "reverse engineer or decompile … any software available through it". The CLI is Apache-2.0 and ships its original source in the npm package, so this trace read licensed source rather than decompiling anything [inferred]. Circle's own skills repo also publishes a direct client of the same endpoints (see Docs), which makes calling them from your own code look intended rather than forbidden [inferred]. Still, the API is undocumented, so ask Circle's team.
- §3 forbids "circumvent … any geographic, compliance, or access restrictions". So the app must send its own User-Agent and never pretend to be `circle-cli/1.4.0`. If the proxy turns away a non-CLI client, that's a stop, not something to work around.
- §2(6) forbids sharing credentials or authenticated sessions with third parties. One user, one phone, your own account is fine; shipping the app so other people use your login is not.
- The Agent Terms don't mention testnet vs mainnet.

You accept the Terms yourself, as a natural person. The app can't do it for you, and I haven't.

## Risks

1. **Undocumented, CLI-shaped API** [inferred]. The proxy is built for the CLI and gated by a force-upgrade check. Circle can change call shapes in any CLI release, and the phone would break without warning. That's fine for a demo and not fine for a product.
2. **The proxy may refuse a non-CLI client** [inferred, unknowable without a live call]. This is less likely now: Circle's own skill script calls it with Node's default User-Agent [code]. Per the Terms, spoofing is still not an option.
3. **An SCA paying plain EIP-3009 on Arc** [resolved by step 0, see the top; kept for the reasoning]. Agent wallets are smart contract accounts, so the signature is an ERC-1271 one. Circle's Facilitator Service says it accepts ERC-1271 signatures from deployed smart accounts, but not undeployed ones (ERC-6492) [docs: developers.circle.com/facilitator-service/how-it-works]. The docs research also read Arc testnet USDC on-chain (read-only RPC): `0x3600…` proxies to a FiatToken `version()` "2" whose bytecode has the `bytes`-signature `transferWithAuthorization` overload (`0xcf092995`). I didn't re-run that check myself. That the overload accepts ERC-1271 on Arc is inferred from Circle's FiatToken v2.2 design doc, and one Arc docs page conflicts on permit. **The SCA must already be deployed:** the CLI says so too [code: `helpers.ts:233`]. **This can be tested with zero app code**, from the Mac CLI (Phase 2, step 0).
4. **The session is a bearer credential** [code]. Anyone with the five values can sign until expiry, with no device binding. Keychain storage with `WHEN_UNLOCKED_THIS_DEVICE_ONLY` limits this; there's no remote revoke from the phone except logout (`users/token/deactivate`).
5. **No spending policy on testnet** [from the 21 Nov finding, not re-checked]. Nest's own `checkRequirement` and daily budget stay the only limits on the phone, so they must run before call P3.
6. **RSA in pure JS** [inferred]. Key generation on Hermes may be slow. The workaround is the older login path, if the server still accepts it for this account.

## Go / no-go

**Go for a testnet spike, with conditions.** Technically it's clearly feasible: everything the CLI does is plain HTTPS plus SHA-256, AES-GCM and RSA, with no machine-bound secret. The app already has the exact seam (`Signer`), and the refusal checks run before any Circle call.

The conditions:
- **Step 0 first** (about 15 minutes of your time, no code): log in with the CLI on the Mac and fund the ARC-TESTNET agent wallet. Deploy it with any first transaction if it's still undeployed, then run `circle services pay '<lookup origin>/arc?...' --address <agent SCA> --chain ARC-TESTNET --max-amount 0.01`. If Circle's facilitator rejects an SCA signature on Arc, the phone version fails the same way and we stop. That settles risk 3 without spending effort.
- An honest User-Agent; stop if the proxy refuses it.
- Say it accurately in the pitch: "Nest logs in to and pays with a Circle Agent Wallet from the iPhone, over the same API the Circle CLI uses". Not "with Circle's SDK", because there isn't one for agent wallets. That gap is itself the ask for Circle.

**Effort for the spike: about 2–3 days** [inferred]. Roughly half a day for the module (login, wallet, balance, signer) with vitest tests against fixtures. The fixtures can be real ciphertexts made in the tests with known keys, so the AES/RSA/PIN code is tested against the CLI's own algorithm. Half a day for the login screen, the setting and the balance. One to one and a half days for the phone build and live debugging (call shapes, first-login bootstrap, SCA deployment, funding). The live part carries most of the uncertainty.

**To production: blocked on Circle, not on code.** It would need either a supported agent-wallet SDK or API, or Circle's written OK to call the proxy from a mobile client. After that, about 2–3 weeks: re-login every expiry, error mapping, the bootstrap and legacy paths, mainnet with spending policies, a security review of keeping `userSecret` on the device, and Gateway batched sellers.
