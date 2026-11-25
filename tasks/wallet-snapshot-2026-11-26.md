# Wallet snapshot before Start over (26 Nov 2026)

Read from each chain, not from the phone, right before the phone's wallet is cleared. Both wallets belong to Nico's usual Circle login; logging in with that email again brings them back. Start over only logs the phone out and deletes its activity, chat and settings.

## Base mainnet · `0xece745ef9d38a03473a5adafa6b71951170448d4` (real USDC)

- USDC: 1.891574
- Circle Gateway balance: none (0.40 withdrawn on 24 Nov)
- Tokenised demo index shares on the Base seller `0xf46f48677e11aae0f3354aa69b2fa10c8fd8dbe8`: Apple (AAPL, id 1) 0.001135717494382095; Circle Internet Group (CRCL, id 499) 0.001039284971939305
- Circle's rules: the default (100 USDC a month, any contract), as read on the phone on 25 Nov
- Still owed: 0.50 USDC in Eco's deposit vault `0x5e1eeafef9678a05bd635091f96f16a819659f41` (deposit tx `0x15fd1a44d3…`, state FAILED, intent deadline 1 Dec 2026 08:58 UTC). The refund address is this wallet.

## Arc testnet · `0x7286ec1ec69b477bba05ce28a21b1e03748b7765` (test USDC)

- USDC: 19.987336
- Stand-in shares on the Arc seller `0xf46f48677e11aae0f3354aa69b2fa10c8fd8dbe8`: Amazon (AMZN, id 31) 0.000227272727272727; Starbucks (SBUX, id 396) 0.012222222222222221; Uber (UBER, id 450) 0.000625; Walmart (WMT, id 484) 0.011

## Other addresses

- Relayer, owner of both sellers and payee of the lookup, shop and mirror: `0x30ABfbE1Ae448515d2671D9E3C02f5Bf437d8048` (key on morty). It can withdraw the USDC the Base seller holds.
- Agentic Reservations payee on Base: `0x66717045858d9f598e2ebd046bf42a0b1063c0fa`

## Phase 1 of the E2E run, as the chains saw it (25 Nov, UTC)

Base, from the agent wallet: 20:50:21 0.05 Apple `0xff957b0b…`; 20:50:53 0.05 Circle `0x6e49976e…`; 20:51:51 and 20:52:41 0.05 each, Always find buying Apple `0xb51097cb…`, `0xc16dccd7…`; 20:53:30 and 20:54:47 0.01 each to Agentic Reservations `0x6d029fb5…`, `0x69ca051c…`.

Arc, from the agent wallet: lookups 0.01 at 20:52:33 and 20:58:04; stock buys of 0.05 at 20:58:11, 20:59:48, 21:00:29 and 21:01:14; the Bitrefill mirror order 22.46 at 21:01:08 `0x21f48773…`.
