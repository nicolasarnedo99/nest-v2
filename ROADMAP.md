# Nest v2 roadmap

Nest v1 is the Tether version: on-device AI with QVAC, a WDK wallet, x402 payments in USD₮0 on Sepolia. v2 aims first at a demo for Circle, then at Crossmint. QVAC stays in every option; the wallet layer stays open, since Menta would bring its own component.

## Tier 1: makes it a Circle demo
1. **USDC instead of USD₮0.** EIP-3009, the signed transfer Nest already uses, came from Circle's USDC, so the switch is mostly configuration. Most x402 services take USDC on Base (earlier research counted 36,689 listed services, mostly Base USDC), so Nest could pay real ones, not only its own.
2. **Gas paid in USDC through Circle's Paymaster,** replacing Candide's sponsored gas. The user pays a few cents of USDC and nobody has to sponsor them.
3. **An "Add funds" step** from Circle's testnet USDC faucet, labelled as test funds.
4. **CCTP to move money between chains:** for example, pay on Base and invest where the stock tokens live, such as Arbitrum.

## Tier 2: stronger for any partner
5. **Real stock tokens** in place of the Sepolia seller: Robinhood Stock Tokens on Arbitrum, Ondo Global Markets or xStocks. Open questions: can a self-custody wallet buy and hold them, is there liquidity against the stablecoin, what licence or partner is needed.
6. **Privacy fixes:** keep the merchant table on the phone, batch buys once a day, then buy from fresh addresses and round amounts to fixed steps.
7. **The per-buy cap:** keep, raise or remove today's 1.00 ceiling on each savings buy.
8. **A fallback strategy when the merchant isn't listed:** category leader (today), fastest grower, or a sector ETF.
9. **Return compared with a plain round-up,** shown honestly, including when it's negative.
10. **Faster confirmations and clearer Etherscan links** (show the token transfer, not only the EntryPoint transaction).

**From Circle's current stack (researched 20 Nov 2026):**
- **Spending limits on the agent** with Circle Agent Wallets: daily or monthly USDC caps, allowlists, sanctions screening per transfer. x402 itself defines no budgets. Testnet support unconfirmed.
- **Discovery through Circle's Discovery API,** one call listing every x402 service that takes USDC, next to the ERC-8004 lookup.
- **Arc,** Circle's chain where USDC is the gas token, so no paymaster is needed; testnet funds from faucet.circle.com. A later move off Sepolia.

## Tier 3: Crossmint and the second priority
11. **Real goods through Crossmint's checkout,** replacing the demo shop. The server already gets Crossmint price quotes. Agent Checkouts (the API Menta shows off) runs in production only, with no test mode, so the demo runs a real checkout through search, cart, shipping and total, then cancels before the payment step: nothing is bought, and Crossmint bills 0.05 USD per started checkout. Built once on morty, it serves v1, v2 and v3 alike, since it is card-based and touches no chain.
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
