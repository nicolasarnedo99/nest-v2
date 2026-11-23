# Nest v2 roadmap

Nest v1 is the Tether version: on-device AI with QVAC, a WDK wallet, x402 payments in USD₮0 on Sepolia. v2 aims first at a demo for Circle, then at Crossmint. QVAC stays in every option; the wallet layer stays open, since Menta would bring its own component.

## Done: the Circle demo (20–21 Nov 2026)
v2 runs on **Arc testnet**, Circle's chain, where USDC is the gas token. Ethereum Sepolia was tried first and dropped: gas paid through Circle's Paymaster cost 3.32 USDC per operation there (see FINDINGS.md).
- **USDC instead of USD₮0.** Savings buys, shop orders, Bitrefill orders and lookups all pay in Circle's USDC on Arc. Savings buys go through an index seller on Arc that lists the S&P 500.
- **Gas sponsored by Circle.** Since 24 Nov 2026 the phone has one wallet, a Circle Agent Wallet, and Circle sponsors its gas (measured on Arc testnet and Base mainnet). Until then the phone's WDK wallet paid its own gas in USDC, about 0.0024 USDC per buy. Circle's Paymaster was proven on Sepolia from a WDK 7702 wallet, which needed 400k paymaster verification gas instead of the quickstart's 200k, and is kept as a finding.
- **x402 settled by Circle.** The shop, lookup and mirror for v2 run under `/arc` on morty and settle through Circle's x402 Facilitator Service; v1's routes are unchanged.
- **Add test funds.** One tap sends 5 USDC from morty's supply; Circle's faucet is the fallback.
- **A daily budget for the agent,** 50 USDC by default, refused before signing. x402 defines no budgets, and Circle's study framed agents around "a small budget and a clear definition of done".
- **Funded Nest.** Circle's Funded Agent Index, run on Nest's merchant pipeline: with the paid lookup, 123 of 143 blind decisions right instead of 106, no wrong buys, 0.0065 USDC per decision (`docs/funded-nest.md`).
- **Circle's Agent Marketplace in the chat.** After each search, the agent also asks Circle's Discovery API and shows matching paid services, three at a time, or says plainly that the marketplace has nothing for it yet. On Arc testnet the marketplace lists only infrastructure services, so one listing is paid for real: **Agentic Reservations** (agentres.dev), a restaurant search with today's specials, 0.01 USDC per search in real USDC on Base over x402, behind its own Pay tap (22 Nov 2026). A result opens in Nest, never the restaurant's website, with a reservation that stops before booking and says so; marketplace listings no longer link out either.
- **Explorer links on the transfer.** Every link opens the transaction's token transfers on Arc's explorer: the USDC paid and, for a buy, the share minted.
- **Dropped:** CCTP, since everything runs on Arc and there is no second chain to bridge to.

## Tier 2: stronger for any partner
5. **Real stock tokens** in place of the stand-in index seller: Robinhood Stock Tokens on Arbitrum, Ondo Global Markets or xStocks. Open questions: can a self-custody wallet buy and hold them, is there liquidity against the stablecoin, what licence or partner is needed.
6. **Privacy fixes:** keep the merchant table on the phone, batch buys once a day, then buy from fresh addresses and round amounts to fixed steps.
7. **A fallback strategy when the merchant isn't listed:** category leader (today), fastest grower, or a sector ETF.
8. **Return compared with a plain round-up,** shown honestly, including when it's negative.

**Agent actions that stay inside the chat (22 Nov 2026):**
- **Real availability in the reservation.** The in-app reservation (done) stops before booking with a table for 2. Agentic Reservations can show real Resy time slots, and book them for 0.01 USDC, once a Resy account is linked; the bookings are real, and the site warns that automated bookings may get the Resy account banned.
- **Travel booking.** Flights through Duffel, which has a test mode with test airlines; Terminal-3's open-source `z-tenant-flight` books through Duffel without the agent ever seeing the passport details. Stays (Airbnb-style) next, but Airbnb's API is believed to be partner-only (not yet checked), so it likely needs a partner API with a sandbox.
- **"Tell me who you are" in setup.** A spoken introduction (Whisper on the phone) that Nest turns into a profile kept on the phone only: name, home city, party size, dietary needs, travel preferences. The agent fills reservations and bookings from it instead of asking each time.

**From Circle's current stack (researched 20 Nov 2026):**
- **Circle Agent Wallets** in place of Nest's own daily budget: caps and allowlists enforced by Circle, sanctions screening per transfer. Checked 21 Nov 2026: the wallets work on Arc testnet, but spending policies are mainnet only. Since 23 Nov 2026 the iPhone app logs in to an Agent Wallet and pays merchant lookups with it on Arc testnet (Settings, testnet spike), over the same undocumented API the Circle CLI uses, since Circle ships no agent-wallet SDK (`tasks/circle-agent-wallet-mobile.md`). Production needs Circle's SDK or written OK; revisit on mainnet for the policies.

## Tier 3: Crossmint and the second priority
10. **Real goods through Crossmint's checkout** (deferred, 21 Nov 2026: too slow to build for the demos; only if Nest is ever deployed), replacing the demo shop. The server already gets Crossmint price quotes. Agent Checkouts (the API Menta shows off) runs in production only, with no test mode, so the demo runs a real checkout through search, cart, shipping and total, then cancels before the payment step: nothing is bought, and Crossmint bills 0.05 USD per started checkout. Built once on morty, it serves v1, v2 and v3 alike, since it is card-based and touches no chain.
11. **Crossmint wallets as an alternative wallet layer,** next to WDK and Menta.
12. **Subsy:** to be placed once its fit is clear.

## Tier 4: later
13. **A merchant model trained on a bigger dataset,** and merchant data from a real provider (Plaid Enrich, Ntropy, MX, Spade, the card networks) with a brand-to-listed-parent table on top.
14. **Pay by selling stock,** and **opt-in portfolio sharing** for aggregate consumer insight.
15. **Setup polish:** download the model during setup, and a way to create the wallet on camera.
16. **Memory on smaller iPhones.**

## Positioning
Nest is a consumer rewards app, not an investing app: like credit-card points, except the reward is a slice of a company and no single company gets all your purchase data.

## QVAC upgrades (for a QVAC-focused demo)
- **Tool calling and MCP.** QVAC supports tool calls and MCP tools (`getMcpTools`). Let the chat agent call real tools (search the shop, note a payment, read the portfolio) instead of only extracting JSON for code to act on.
- **Delegated inference.** QVAC can serve a model from one device to another (`startRpcServer`, `discoverRpcServers`). The phone could borrow a bigger model from a peer, such as a Mac, for hard merchants, and pay for it over x402: agents paying agents for intelligence instead of for a table.
