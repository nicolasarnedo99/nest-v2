# Nest v2 roadmap

Nest v1 is the Tether version: on-device AI with QVAC, a WDK wallet, x402 payments in USD₮0 on Sepolia. v2 aims first at a demo for Circle, then at Crossmint. QVAC stays in every option; the wallet layer stays open, since Menta would bring its own component.

## Done: the Circle demo (20–21 Nov 2026)
v2 runs on **Arc testnet**, Circle's chain, where USDC is the gas token. Ethereum Sepolia was tried first and dropped: gas paid through Circle's Paymaster cost 3.32 USDC per operation there (see FINDINGS.md).
- **USDC instead of USD₮0.** Savings buys, shop orders, Bitrefill orders and lookups all pay in Circle's USDC on Arc. Savings buys go through an index seller on Arc that lists the S&P 500.
- **Gas paid in USDC, with no sponsor.** The phone's WDK wallet pays its own gas in USDC, about 0.0024 USDC per buy, shown on each entry. Circle's Paymaster was proven on Sepolia from a WDK 7702 wallet, which needed 400k paymaster verification gas instead of the quickstart's 200k, and is kept as a finding.
- **x402 settled by Circle.** The shop, lookup and mirror for v2 run under `/arc` on morty and settle through Circle's x402 Facilitator Service; v1's routes are unchanged.
- **Add test funds.** One tap sends 5 USDC from morty's supply; Circle's faucet is the fallback.
- **A daily budget for the agent,** 50 USDC by default, refused before signing. x402 defines no budgets, and Circle's study framed agents around "a small budget and a clear definition of done".
- **Funded Nest.** Circle's Funded Agent Index, run on Nest's merchant pipeline: with the paid lookup, 123 of 143 blind decisions right instead of 106, no wrong buys, 0.0065 USDC per decision (`docs/funded-nest.md`).
- **Dropped:** CCTP, since everything runs on Arc and there is no second chain to bridge to.

## Tier 2: stronger for any partner
5. **Real stock tokens** in place of the stand-in index seller: Robinhood Stock Tokens on Arbitrum, Ondo Global Markets or xStocks. Open questions: can a self-custody wallet buy and hold them, is there liquidity against the stablecoin, what licence or partner is needed.
6. **Privacy fixes:** keep the merchant table on the phone, batch buys once a day, then buy from fresh addresses and round amounts to fixed steps.
7. **The per-buy cap:** keep, raise or remove today's 1.00 ceiling on each savings buy.
8. **A fallback strategy when the merchant isn't listed:** category leader (today), fastest grower, or a sector ETF.
9. **Return compared with a plain round-up,** shown honestly, including when it's negative.
10. **Clearer explorer links** (show the token transfer). On Arc, buys confirm in about two seconds.

**From Circle's current stack (researched 20 Nov 2026):**
- **Circle Agent Wallets** in place of Nest's own daily budget: USDC caps enforced by the wallet, allowlists, sanctions screening per transfer. Testnet support unconfirmed.
- **Discovery through Circle's Discovery API,** one call listing every x402 service that takes USDC, next to the ERC-8004 lookup.

## Tier 3: Crossmint and the second priority
11. **Real goods through Crossmint's checkout** (deferred, 21 Nov 2026: too slow to build for the demos; only if Nest is ever deployed), replacing the demo shop. The server already gets Crossmint price quotes. Agent Checkouts (the API Menta shows off) runs in production only, with no test mode, so the demo runs a real checkout through search, cart, shipping and total, then cancels before the payment step: nothing is bought, and Crossmint bills 0.05 USD per started checkout. Built once on morty, it serves v1, v2 and v3 alike, since it is card-based and touches no chain.
12. **Crossmint wallets as an alternative wallet layer,** next to WDK and Menta.
13. **Subsy:** to be placed once its fit is clear.

## Tier 4: later
14. **A merchant model trained on a bigger dataset,** and merchant data from a real provider (Plaid Enrich, Ntropy, MX, Spade, the card networks) with a brand-to-listed-parent table on top.
15. **Pay by selling stock,** and **opt-in portfolio sharing** for aggregate consumer insight.
16. **Setup polish:** download the model during setup, and a way to create the wallet on camera.
17. **Memory on smaller iPhones.**

## Positioning
Nest is a consumer rewards app, not an investing app: like credit-card points, except the reward is a slice of a company and no single company gets all your purchase data.

## QVAC upgrades (for a QVAC-focused demo)
- **Tool calling and MCP.** QVAC supports tool calls and MCP tools (`getMcpTools`). Let the chat agent call real tools (search the shop, note a payment, read the portfolio) instead of only extracting JSON for code to act on.
- **Delegated inference.** QVAC can serve a model from one device to another (`startRpcServer`, `discoverRpcServers`). The phone could borrow a bigger model from a peer, such as a Mac, for hard merchants, and pay for it over x402: agents paying agents for intelligence instead of for a table.
