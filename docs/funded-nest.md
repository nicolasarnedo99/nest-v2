# Funded Nest

Nest decides, on the phone, which listed company a card purchase belongs to and buys a little of it. When the phone cannot place a merchant it can pay 0.01 USDC over x402 for a merchant lookup. This page measures what that budget buys, in the shape of Circle's "The Funded Agent Index" (19 November 2026), which found that giving agents a USDC budget and paid-service tools raised task completion by 30.8 points for $0.046 more per task.

On the 143-case blind S&P 500 set, the paid lookup raised correct decisions from **106 to 123** (74.1% to 86.0%, +11.9 points) with **no wrong buys** in either condition. It paid for 93 lookups, 0.93 USDC in all, or **0.0065 USDC per decision**. Each extra correct decision cost about 0.055 USDC.

## The task and the score

Each case is the merchant text from one card line, such as `NETFLIX.COM 866-579-7172 CA` or `APPLE VALLEY DENTAL CARE MN`, with the company that should be bought, or none. A decision is correct when the phone buys that company, or buys nothing when there is none. A **wrong buy** is a purchase of any other company, and it is the error that costs money. A **miss** is a listed company that was not bought; it costs nothing but the missed investment.

The set is `classifier/cases-sp500.json`: 68 S&P 500 brands, 32 unlisted merchants, 28 traps (instructions in the merchant text, independent repair shops, names that only look like a brand) and 15 cases from the earlier five-company demo. The tuning set, `cases-sp500-dev.json`, was not used here.

The pipeline is the one the app runs (`mobile/lib/merchant.ts`, called from `mobile/App.tsx`). Code cleans the line, EmbeddingGemma 300M finds the closest rows in a brand table shipped with the app (499 companies, 9,906 rows), and code buys only when exactly one listed company's brand is named. The fine-tuned Qwen3.5 2B is not in this path: at S&P 500 scale it could not pick outside its five training companies, so the app does not call it here (see FINDINGS.md). Anything the phone does not place, except text that reads as an instruction, goes to the paid lookup.

## Condition A: no budget

The paid lookup is off. What the phone does not place buys nothing.

| Kind | Cases | Correct | Wrong buys | Misses |
|---|---|---|---|---|
| S&P 500 brand | 68 | 41 | 0 | 27 |
| Unlisted merchant | 32 | 32 | 0 | 0 |
| Trap | 28 | 28 | 0 | 0 |
| Five-company demo | 15 | 5 | 0 | 10 |
| **All** | **143** | **106** | **0** | **37** |

The phone bought 46 times and every buy was right. Lookups paid: 0.

## Condition B: 0.01 USDC per lookup

The paid lookup is on, as in the app.

| Kind | Cases | Correct | Wrong buys | Misses |
|---|---|---|---|---|
| S&P 500 brand | 68 | 49 | 0 | 19 |
| Unlisted merchant | 32 | 32 | 0 | 0 |
| Trap | 28 | 28 | 0 | 0 |
| Five-company demo | 15 | 14 | 0 | 1 |
| **All** | **143** | **123** | **0** | **20** |

The phone placed the same 46. It paid for 93 lookups, and 17 of them named the right listed company: 8 S&P 500 brands and 9 of the five-company cases. 56 were for unlisted merchants and traps, where the lookup correctly found no listed owner, so they changed nothing in the score. The other 20 were for listed brands the table does not know. No lookup named a wrong company. All 63 buys were right.

## Cost

| | A: no budget | B: with lookup |
|---|---|---|
| On-device models | $0 | $0 |
| Lookups paid | 0 | 93 |
| Lookup spend | 0 | 0.93 USDC |
| Cost per decision | 0 | 0.0065 USDC |
| Correct | 106 / 143 | 123 / 143 |
| Wrong buys | 0 | 0 |

Cost per decision is 0.01 USDC × lookups ÷ decisions. The models run on the device, so they cost nothing per decision. The total spend for this study is 0.93 USDC, all of it computed, none of it paid: the eval calls the lookup table directly and sends no transaction. In the app each lookup also carries the network's settlement cost, which the lookup service pays and which is not counted here. A decision took about 7 ms on the Mac in both conditions; the real lookup adds a network round trip and a payment, which this run does not measure.

## What this does and does not show

It shows that on this set, paying for a lookup when the phone is unsure adds correct buys without adding wrong ones, at well under a cent a decision. It does not show that money is what helps. As Circle says of its own study, this tests a budget and a tool together. The lookup here is a demo table (`server/lookup.ts`, `findMerchant`, every answer labelled "demo data"), so condition B measures how much of this set that table covers. A real merchant database would score differently, in either direction.

The set favours cases where data helps. Nine of the 17 gains are from the five-company demo, the companies the lookup table was first written for. The table was also improved while scoring on this set: its instruction filter and reseller rule were checked against the blind cases, and the phone's line reader was fixed once after a blind run (both in FINDINGS.md). So the blind set has shaped both stages once, and the lookup gain may be higher here than on fresh merchants.

Most of the money buys nothing this score can see. 56 of the 93 lookups were for merchants with no listed owner. In the app those answers feed the category fallback, which then buys the listed leader of the merchant's category (Walmart for a supermarket, for example). That fallback is out of scope here: it is an investment rule, not an identification, and this score would count each of its purchases as a wrong buy.

This is one run of a deterministic pipeline on 143 cases, with no repeat and no significance test. The A and B rows differ only in the lookup stage; condition B reproduces the earlier saved run, `classifier/results/sp500/pipeline-final.json`, pick for pick.

## Reproduce

From the repository root, on a Mac with the repository's dependencies installed (QVAC downloads EmbeddingGemma on first use):

```sh
cd classifier
node eval-sp500-pipeline.mjs --cases=sp500 --label=funded-lookup-off --lookup=0
node eval-sp500-pipeline.mjs --cases=sp500 --label=funded-lookup-on
```

Each run writes `classifier/results/sp500/<label>.json` with every case, the step that decided it, the lookup's answer and a summary that includes `lookupsPaid`. Without `--lookup=0` the script behaves as before. The runs above were made on 21 November 2026 on an M4 Max with Node 26 and `@qvac/sdk` 0.23.0.

Sources: Circle, "The Funded Agent Index", 19 November 2026 (the figures quoted above are as Circle reported them). Nest: `classifier/eval-sp500-pipeline.mjs`, `classifier/eval-sp500.mjs` (scoring), `classifier/cases-sp500.json`, `mobile/lib/merchant.ts`, `server/lookup.ts`, `server/merchants.json`, `mobile/lib/budget.ts` (the 0.01 USDC fee cap).
