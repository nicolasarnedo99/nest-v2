# USDC onramps to a self-custodial wallet (checked 2026-11-21)

Read-only desk research for the pitch slide "Why this can be built today and serve thousands". Every fact links to the page it came from; anything I could not confirm on an official page is marked **unverified**. Nest holds Circle USDC in a self-custodial EVM wallet (Tether WDK) and its Circle-facing demo runs on Arc testnet.

| Provider | USDC chains (Arc mainnet? Base? Ethereum?) | Mobile path | Test mode | UAE | EU/EEA |
|---|---|---|---|---|---|
| **Arc Onramp Kit** (Circle, App Kit) | USDC and EURC **on Arc** via debit card, Apple Pay, Google Pay; USDC on Arc via bank transfer. Credit cards not supported [1] | Web SDK: `mountIframe` or `openWindow` popup; mobile caveats for in-app WebViews and iOS Safari storage [1][2]. No React Native/iOS SDK documented | Sandbox environment with its own API key [1] | Not listed; "other countries worldwide" for cards [1] — **unverified** | "Select EU countries" [1] |
| **Transak** | Live on **Arc mainnet** as the provider inside the Arc Onramp Kit since 16 Sep 2026 [3]. Base, Ethereum: supported per Transak test-token list (Base Sepolia, Ethereum Sepolia) [4]; production list **unverified** | React Native SDK (`@transak/ui-react-native-sdk` / `@transak/ui-expo-sdk`; old package deprecated) [5][6] | Staging: dummy KYC always approved, ERC-20 buys deliver a TRNSK test token on Sepolia, Base Sepolia, etc. [4] | UAE KYC support paused per a Transak changelog surfaced in search; UAE absent from global-coverage table [7] — treat as **not supported (changelog itself unverified)** | EU page coverage could not be read from global-coverage page — **unverified** |
| **Coinbase Onramp (CDP)** | "All assets and networks available for trade/send/receive on Coinbase.com"; check via Options API [8]. Base listed among L2s. Arc not mentioned [8] | Hosted widget URL in SFSafariViewController / ASWebAuthenticationSession; React Native via `react-native-inappbrowser-reborn`; **not** in a WebView (passkeys) [8]. Headless Onramp API for approved apps [8] | No sandbox; mock buys via a hidden debug menu [8] | "All countries which Coinbase operates except Japan" [8]; UAE not named — **unverified** | Debit cards in EU listed [8] |
| **MoonPay** | Ethereum, Solana, Base, Polygon "and more"; Arc not mentioned [9] | React Native SDK `@moonpay/react-native-moonpay-sdk` [10] | Sandbox; ERC-20 buys deliver a MoonPayToken on Sepolia [11] | **unverified** | MiCA-authorised (MoonPay Europe B.V., Dutch AFM, 30 Dec 2024), serves whole EEA [12] |
| **Stripe crypto onramp** (Embedded Components) | USDC on Solana, Base, Ethereum, Arbitrum, World Chain, Polygon, Celo, Sui; Arc not listed; "subject to change" [13] | SDKs for JS, React Native, iOS, Android; requires a Link account [13] | **unverified** | Not available (US and EU only) [13] | US and EU countries (not New York) [13]; an older Stripe page excluded some USDC networks in the EU — **unverified which applies now** |
| **Ramp Network** | Base and Ethereum USDC per Ramp's support asset list [14] — **unverified** on docs | React Native SDK `@ramp-network/react-native-sdk`, iOS 11+ [15] | Example uses a dev host `app.dev.ramp-network.org` [15]; formal sandbox **unverified** | **unverified** | **unverified** |
| **Banxa** | Base listed on marketing pages, varies by country — **unverified** | Hosted checkout (web) [16] | Separate sandbox host referenced — **unverified** | AED page exists [17]; UAE not on the unsupported list [16] | Not on the unsupported list [16]; MiCA status **unverified** |
| **Mercuryo** | 50+ cryptos; USDC networks on a page I could not read — **unverified** [18] | Widget in WebView/Custom Tab, iOS/Android wrappers — **unverified** (search snippet only) | Sandbox (ETH/USDT on Sepolia, no USDC) — **unverified** | Restricted list returned 403 — **unverified** | "Most countries worldwide" [18] |

**Circle itself.** Circle Mint is institutional: "Circle Mint is not available to individuals" and "is not offered to retail consumers" [19]. Circle's consumer funding path for Arc is the Onramp Kit above, which wraps Transak [1][3]. USDC is issued in the EU under MiCA through Circle's French EMI licence (ACPR), announced 1 July 2024; Circle said at the time that only USDC among the top-10 stablecoins was MiCA-compliant [20]. A current Circle statement that USDT is non-compliant was not found — **unverified**.

## Safe to say on the slide

Users can already buy USDC with a card or Apple Pay straight into a self-custodial wallet address through licensed providers such as Coinbase, MoonPay, Transak and Stripe, all of which offer mobile integration paths. Circle's own Arc Onramp Kit delivers USDC on Arc mainnet today, with Transak behind it. USDC is issued under MiCA via Circle's EU e-money licence, and MoonPay holds an EEA-wide MiCA authorisation. Circle's kit, Transak and MoonPay each document a sandbox or staging mode, so the flow is testable without real money (Coinbase only through mock buys).

## Do not say

Don't say Nest can onramp users in the UAE: Stripe excludes it, Transak appears to have paused it, and nobody else's coverage was confirmed. Don't say the Arc Onramp Kit has a native iOS or React Native SDK; the docs only document a web iframe/popup. Don't say onramping is free or quote fees; only Coinbase states card (2.5%) and ACH (0.5%) fees, and nobody confirmed a USDC-on-Arc price. Don't say Coinbase, MoonPay or Stripe support Arc; none list it. Don't say "Circle offers a consumer onramp"; Circle Mint is institutional and the consumer flow is Transak inside Circle's kit.

## Sources

1. Arc App Kit — Onramp: https://docs.arc.io/app-kit/onramp.md
2. Arc — iframe vs popup: https://docs.arc.io/app-kit/tutorials/onramp/iframe-vs-popup.md
3. Transak × Arc: https://transak.com/blog/arc-transak-partnership
4. Transak sandbox credentials: https://docs.transak.com/guides/sandbox-credentials.md
5. Transak React Native docs: https://docs.transak.com/integration/mobile/react-native
6. Old Transak RN SDK README (deprecation note): https://cdn.jsdelivr.net/npm/@transak/react-native-sdk@3.0.2/README.md
7. Transak global coverage: https://transak.com/global-coverage (changelog entry, search result only: https://docs.transak.com/changelog/discontinued-support-of-uae)
8. Coinbase Onramp FAQ: https://docs.cdp.coinbase.com/onramp/additional-resources/faq
9. MoonPay buy USDC: https://www.moonpay.com/buy/usdc
10. MoonPay React Native SDK: https://dev.moonpay.com/widget/on-ramp-react-native-sdk
11. MoonPay sandbox testing: https://dev.moonpay.com/docs/sandbox-testing
12. MoonPay MiCA explainer: https://www.moonpay.com/en-gb/newsroom/mica-what-it-means-for-eu-crypto-holders
13. Stripe Embedded Components onramp: https://docs.stripe.com/crypto/onramp/embedded-components-overview
14. Ramp supported assets: https://support.ramp.network/en/articles/432-supported-crypto-assets
15. Ramp React Native SDK: https://docs.rampnetwork.com/mobile/react-native-sdk
16. Banxa geographic restrictions: https://docs.banxa.com/products/hosted-checkout/docs/reference/geographic-and-asset-restrictions
17. Banxa USDC in UAE: https://banxa.com/coins/buy-usd-coin-united-arab-emirates
18. Mercuryo widget FAQ: https://widget.docs.mercuryo.io/guide/more/faq
19. Circle Mint: https://www.circle.com/circle-mint
20. Circle MiCA press release: https://www.circle.com/pressroom/circle-is-first-global-stablecoin-issuer-to-comply-with-mica-eus-landmark-crypto-law
