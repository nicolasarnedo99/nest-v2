# Retraining the phone's chat adapter (23 November, overnight)

## Result

The new adapter, `classifier/adapters/run-2b-mixed-v2-lr1e5/trained-lora-adapter.gguf`, reads chat far better than the shipped one and fails the wrong-buy floor. By the bar set before training, that is **not a swap**.

| Phone's model (Q4_K_M), scored through the app's `parseIntent` and `honest()` | Shipped `run-2b-mixed` | New `run-2b-mixed-v2-lr1e5` | Base 2B, no adapter |
|---|---|---|---|
| Fresh blind chat set, fully right (88) | 28 | **74** | 52 |
| Fresh blind chat set, intent only | 47 | 84 | 66 |
| Old held-out chat set, fully right (48) | 22 | **38** | 25 |
| Old held-out chat set, intent only | 38 | 47 | 37 |
| Blind decisions, correct (24) | 20 | 22 | 10 |
| Blind decisions, **wrong buys** | **0** | **2** | 14 |
| Blind decisions, missed buys | 4 | 0 | 0 |

The two wrong buys are "MacCenter Sevilla - distribuidor autorizado Apple" and "APPLEBEE'S GRILL 1123 ORLANDO FL", both answered Apple. The shipped adapter gets its zero by saying none more often: it also refuses APPLE.COM/BILL, Google One, Xbox Game Pass and NVIDIA's own store.

Recommendation: do not swap it in as the two-job adapter. Zero wrong buys was the hard floor and it makes two.

One fact changes what that floor protects, and the decision is yours. In today's app the 2B never decides a merchant: `decide()` in `mobile/App.tsx` places merchants with EmbeddingGemma and the brand table, and the only `completion()` call in `mobile/` is the chat one (line 705). On the phone the adapter does one job, and at that job the shipped adapter is worse than no adapter at all (28 against 52 of 88), while the new one is 22 cases better than no adapter. If the decision prompt is retired for good, the floor has nothing left to guard and the new adapter is the better file to ship; the steps are under "Shipping it" below. If the 2B may decide merchants again, keep the shipped adapter for that, and note that the phone's own "as it comes" model choice already reads chat better than it.

The chat gain is not noise: on the blind set the new adapter is right on 48 cases the shipped one gets wrong and wrong on 2 it gets right (exact sign test p = 2e-12), and against the base model 27 to 5 (p = 0.0001). The rest of this file is the plan as written before training, the run that failed, and the detail behind these numbers.

## Plan, written before training started (04:58)

The phone loads Qwen3.5 2B with `classifier/adapters/run-2b-mixed/trained-lora-adapter.gguf` (the same bytes as `mobile/assets/turtle-adapter.gguf`, SHA-1 `87dfd6a5…`). This run trains one new adapter, `classifier/adapters/run-2b-mixed-v2`, on the same two jobs, and compares the two on sets neither was trained on. Nothing under `mobile/` changes.

### Where the shipped adapter stands

Measured tonight on the phone's model (Q4_K_M), through the app's own `parseIntent` and `honest()`. "Fully right" means the intent and every field the app uses.

| Set | Shipped adapter, fully right | Intent only | Base 2B, no adapter |
|---|---|---|---|
| Fresh blind chat set (88) | **28/88** | 47/88 | 52/88 fully right, 66/88 intent |
| Old held-out chat set (48) | **22/48** | 38/48 | not rerun (19 Nov: 25/48 and 37/48, before `honest()` checked names) |
| Blind decisions (24) | **20/24, 0 wrong buys**, 4 missed | | |

Two things here were not known before tonight.

The "46/48" in FINDINGS.md is the intent the model wrote, before `honest()`. The model's raw output tonight is byte-for-byte the output saved on 19 November (48 of 48 chat answers, 24 of 24 decisions), so the harness reproduces. The score moved because `honest()` now drops names the user did not say: the same answers read 38/48 on intent and 22/48 fully right through today's app code.

On the fresh blind set the shipped adapter is worse than no adapter: 28/88 against 52/88. It was trained on 10 merchants and 10 stores in a few fixed phrasings, and outside them it stops copying.

### Bar for recommending a swap

The new adapter must beat the shipped one on fully-right on the fresh blind set, make zero wrong buys on the 24 blind decisions, and get at least 20/24 of them. It should also beat the base model's 52/88, because the app can already run without an adapter. Two adapters from the new run are scored on the blind sets, both named here before training: the one the selection rule picks, and the final step (the shipped adapter is its run's final step). No other checkpoint touches a blind set.

### Data

736 training rows: the 270 decision rows of `data/train.jsonl`, unchanged, and 466 chat rows (208 search, 167 paid, 91 other). The first run was 270 and 270. Decisions fall from half the rows to 37%, which is the main risk to the second job and the reason for the decision floor in the selection rule.

| Source | License (where read) | Rows | How it becomes a Nest row |
|---|---|---|---|
| Written here: templates over a few hundred names, voice-transcript noise, receipts in the app's shape, restaurants, services | n/a | 272 | by construction: the label is built with the message |
| Written here by hand: Spanish and Arabic asks, payment notes and "other" | n/a | 45 | one label each (8 more are in validation), written with the message |
| MASSIVE 1.0, train partition, en-US, es-ES, ar-SA (1M utterances, 51 locales) | CC BY 4.0 (`1.0/LICENSE` in the archive; dataset card) | 68 | rule: unrelated intents are "other"; takeaway and place asks are "search" with the dataset's own slot values as the query |
| Banking77, train (10,003 queries) | CC BY 4.0 (repo `LICENSE`) | 10 | rule: bank questions about cards and charges, without digits, are "other" |
| CLINC150, train (15,000 queries) | CC BY 3.0 (repo `LICENSE`) | 9 | rule: balance, bills, transfers, small talk are "other" |
| Taskmaster-1 and -2 (7,708 and 3,276 dialogues used) | CC BY 4.0 (the two sub-READMEs; the repo has no top-level LICENSE) | 38 | rule: a user's restaurant ask, query = the dataset's food, place and name spans in the order said; 8 later turns as "other" |
| CORD v2, validation and test (200 receipts) | CC BY 4.0 (dataset card) | 24 | rule: OCR words as one line under "I paid this receipt:", amount = the labelled total; the shop name is invented and placed first, since CORD blurs it |
| MultiWOZ 2.2 | MIT (repo `LICENSE`) | 0 | not needed once Taskmaster filled the restaurant rows |
| Schema-Guided Dialogue | CC BY-SA 4.0 (repo `LICENSE.txt`) | 0 | left out: ShareAlike would bind the derived training file |
| SROIE | no license found for the data | 0 | left out, as instructed |

None of these datasets holds a payment note with a merchant and an amount, so every "paid" row except the CORD receipts is written here. Published data supplies 149 of the 466 chat rows, mostly "other" and restaurant asks.

Spot checks: every dataset row was read once (102 intent rows by me, 8 dropped by name in `probe-chat-ext-intents.mjs`; 108 dialogue and receipt rows by the agent that built them, 12 dropped). A one-in-five sample of the generated rows was read. Every chat row was run through `check-chat-cases.mjs`, which fails a row whose expected answer would not survive `honest()`; the one kind that fails by design is a payment with no amount, where the app is meant to ask.

Labels differ from the first run in one way: a query holds only words the user said. `honest()` drops the rest, so the first run's "need mobile data in Spain" → "eSIM Spain" reaches the search as "Spain". Here it is "mobile data Spain", and "eSIM" is written only when the user said it in some spelling.

The words of the old held-out set (its products, countries, stores and merchants) are kept out by a filter that fails the build. The fresh blind set was written by a separate agent from the app's prompt, schema and a description of the app, checked only by `check-chat-cases.mjs`, and frozen before any training row existed (SHA-1 `7bef8913…`, 88 cases). I have not read it; the build compares messages by exact match only, to drop a repeat. No blind case comes from a dataset.

### Settings

| | run-2b-mixed (shipped) | run-2b-mixed-v2 |
|---|---|---|
| Base | Qwen3.5 2B Q8_0 (`QWEN3_5_2B_MULTIMODAL_Q8_0`) | same (Q4_K_M cannot be trained; the adapter is scored on Q4_K_M) |
| LoRA | rank 16, alpha 32, attention and feed-forward | same |
| Learning rate, passes | 3e-5 down to 1e-6, 2 passes | same |
| Rows, steps | 540, 1,080 | 736, 1,472 |
| Context length | 320 | 384 |
| Checkpoints | every 60 steps | every 120 steps |
| Validation | 30 decision + 30 chat rows | 30 decision rows (the same) + 68 chat rows with names never trained |
| Decision field order | company first | same |

Context is 384 because the longest row, a receipt, measured 343 tokens (`probe-tokens.mjs`, which errs long) and the guide does not say what happens past the context. Checkpoints are every 120 steps to keep selection to about 15 minutes.

Selection rule, fixed now: among checkpoints with at least 22 of the 30 validation decisions right (the shipped adapter's own score on those rows), the fewest false buys; then the most decisions plus chat validation rows right; then the earliest step. If none reaches 22, the same order over all of them, and the write-up says so.

### Time

The shipped run took 4.6 s a step at context 320 (4,971 s for 1,080 steps). At 384 that should be about 5.5 s, so 1,472 steps is about 2 h 15 min: start 05:00, end about 07:15. Selection and the blind runs take about 25 minutes, the write-up the rest, with the GPU free before 09:00. If after the first 60 steps the estimate ends later than 07:50, the run is stopped once and restarted at context 320 without the rows over 300 tokens.

## Re-plan at 06:12: the first run diverged

The first run (`run-2b-mixed-v2`, 736 rows, learning rate 3e-5, context 384) was stopped by hand at step 807 of 1,472. Its training loss fell to about 0.2 by step 200, then climbed: 20-step averages of 0.45 to 0.74 through the end of the first pass, and 0.44, 0.62, 0.63 at the start of the second pass, on rows it had already seen. The shipped run's second pass started at 0.27 and fell. Validation loss after the first pass was 0.546 (shipped run: 0.432). The step-600 checkpoint filled every field and repeated words ("eSIM Bahrain Bahrain Bahrain…") and got 12 of the 68 chat validation rows; step 120 had got 29. The run took 74 minutes at 5.5 s a step.

One rerun fits before 09:00, so it changes the one thing most likely at fault and nothing about the labels: `run-2b-mixed-v2-lr1e5`, learning rate 1e-5 instead of 3e-5, on the 270 decision rows and a random 400 of the 466 chat rows (670 rows, 1,340 steps), context 352 (the longest row measures 343), checkpoints every 134 steps. The shipped run shows the same shape at 3e-5: its checkpoints between steps 240 and 780 were its worst, and it only settled once the rate had decayed. Validation rows, the selection rule, the two adapters scored on the blind sets and the bar are as written above. By now I have read the blind set, to list the shipped adapter's failures; the rerun's changes are the rate, the row count and the context, none chosen from it.

## What the rerun did

`run-2b-mixed-v2-lr1e5` finished in 6,601 s, 4.9 s a step. Training loss ended at 0.056 and validation loss at 0.083 (shipped run: 0.194 and 0.218). The 400 chat rows it trained on: 272 written here, 24 CORD, 59 MASSIVE, 30 Taskmaster, 8 Banking77, 7 CLINC150 (178 search, 148 paid, 74 other).

Every checkpoint on the validation rows (Q8_0):

| Step | 134 | 268 | 402 | 536 | 670 | 804 | 938 | 1072 | 1206 | 1340 = final |
|---|---|---|---|---|---|---|---|---|---|---|
| Decisions right of 30 | 29 | 23 | 26 | 29 | 22 | 23 | 27 | 29 | 29 | 29 |
| False buys | 0 | 7 | 4 | 1 | 8 | 7 | 1 | 0 | 1 | 0 |
| Chat fully right of 68 | 56 | 51 | 57 | 51 | 61 | 58 | 60 | 60 | 59 | 61 |

All ten cleared the floor of 22 decisions. Four had no false buys (134, 1072, 1340, final); of those, step 1340 has the most right and is the same file as the final adapter (SHA-1 `97cd15d0…`). So one adapter was scored on the blind sets, once.

The validation rows did not predict the wrong buys: 0 of 30 there, 2 of 24 on the blind decisions. Neighbouring checkpoints swing between 0 and 8 false buys, as they did in the shipped run, so the decision job is the unstable one. With decisions at 40% of the rows instead of 50%, the adapter now says a company more readily: it misses no real merchant and accepts a reseller and a name that only starts with Apple.

## Chat, by kind of message

Fresh blind set, fully right:

| Kind | Cases | Shipped | New | Base 2B |
|---|---|---|---|---|
| Typed search | 12 | 5 | 10 | 7 |
| Typed payment note | 12 | 4 | 12 | 7 |
| Other | 10 | 10 | 9 | 7 |
| Voice transcript | 13 | 5 | 11 | 8 |
| Receipt text | 11 | 0 | 6 | 1 |
| Spanish | 10 | 1 | 8 | 7 |
| Arabic | 10 | 3 | 8 | 5 |
| Restaurant or service | 10 | 0 | 10 | 10 |

Two people writing about shops in Dubai pick some of the same names. Of the 72 blind cases that name something, 16 name a merchant or product that also occurs in a training row (Kinokuniya, DEWA, GymNation, Carrefour in Arabic, "cafetera italiana"); the new adapter gets 14 of those and 47 of the other 56, the shipped one 5 and 9. The gain holds on names it never saw.

### What the shipped adapter gets wrong (60 of 88)

It answers from the names it was trained on. A merchant it does not know becomes one it does, or a line from the decision job: "dropped 350 aed at dr. nutrition yesterday" → merchant "NVIDIA"; "instashop order, paid 112.40 aed" → "Unrelated clothing retailer"; "paid 32.50 aed at sivvi.com" → "Sivi"; "Find me a good shawarma place in Albarsha" → query "NVIDIA's own shawarma". `honest()` then refuses the name and the app asks again. It drops cents ("$12.99" → "$12"), reads no receipt (0 of 11: "Apple" for Al Maya Supermarket, "371" for 37.19), answers "other" to most Arabic and to 6 of 10 restaurant asks (the other 4 come back garbled), and twice produced JSON the app could not parse.

### What the new adapter still gets wrong (14 of 88)

Money that is not a payment note, read as one (3). "transfer 500 aed to my wife's account" → paid at "transfer"; "Send 300 dirhams to Ahmed." → paid at "Ahmed"; "I just paid 80 dirhams for lunch." → paid at "lunch". The old held-out "send 50 AED to my brother" fails the same way. The app would ask "Note 500 aed at transfer?", which the user has to confirm, so nothing is noted silently, but it is the wrong question. The rerun's training rows had 6 messages about moving money that are not payment notes, against 148 that are.

Receipt merchant cut in the wrong place (5 of 11 receipts; the amount is right in all five). "ADNOC TAX INVOICE" for ADNOC, "Yango Ride" for Yango, "NOOR AL SHIFA" for NOOR AL SHIFA PHARMACY, "Back Noon Minutes" for Noon Minutes (the "< Back" button), and "Back Payment" for DEWA, which is simply wrong. Long bank screens go from none read to about half.

A third word or a data size dropped from the query (4). "zapatillas adidas samba talla 42" → "zapatillas adidas"; "عطر عود رجالي" → "عطر رجالي"; "eSIM … 5GB" and "eSIM … 10GB" lose the size in Spanish and Arabic.

A price it was not taught to see (1 here, 5 on the old set). "max 40 dirhams" after a data size, and the old set's "gift card worth 150 dirhams", come back with no price. Training prices were "under", "below", "budget" and "max $".

The decision job leaking into chat (1). "Ounass voucher for my sister's birthday" → query "Unrelated gift card". The Nintendo case that used to come back as NVIDIA now reads "Nintendo gift card".

On the old held-out set it fails 10 of 48: the 5 "worth N dirhams" cards and the brother above, and 4 "data plan for my trip to Greece" cases that expect "eSIM Greece". That expected answer cannot pass today's `honest()` for any model, because the user never said eSIM; the new adapter answers "data plan Greece".

## Noise

The model's answers do not vary: at temperature 0 the shipped adapter's raw output tonight is byte-identical to 19 November's, 48 of 48 and 24 of 24. What does vary is training. This is one seed, and one run of the two I started diverged. The checkpoint table is the only measure of that I have: within one healthy run, chat on validation moves between 51 and 61 of 68 and false buys between 0 and 8. A second seed could land on either side of the 2 wrong buys; I did not have time to train one.

## Commands

From `classifier/`, in order. Data lands in `classifier/data/`, which git ignores, so a fresh checkout also needs `data/train.jsonl` and `data/eval.jsonl` (`node build-train.mjs`).

```sh
# published data (731 MB under data/external/)
mkdir -p data/external/massive data/external/banking77 data/external/clinc150 data/external/taskmaster data/external/cord
curl -sL https://amazon-massive-nlu-dataset.s3.amazonaws.com/amazon-massive-dataset-1.0.tar.gz | tar -xz -C data/external/massive
G=https://raw.githubusercontent.com
curl -sL -o data/external/banking77/train.csv $G/PolyAI-LDN/task-specific-datasets/master/banking_data/train.csv
curl -sL -o data/external/clinc150/data_full.json $G/clinc/oos-eval/master/data/data_full.json
curl -sL -o data/external/taskmaster/tm1-self-dialogs.json $G/google-research-datasets/Taskmaster/master/TM-1-2019/self-dialogs.json
curl -sL -o data/external/taskmaster/tm2-restaurant-search.json $G/google-research-datasets/Taskmaster/master/TM-2-2020/data/restaurant-search.json
C='https://datasets-server.huggingface.co/rows?dataset=naver-clova-ix/cord-v2&config=default&length=100&offset=0'
curl -sL -o data/external/cord/rows-validation.json "$C&split=validation"
curl -sL -o data/external/cord/rows-test.json "$C&split=test"

# rows
node probe-chat-ext-intents.mjs && node probe-chat-ext-dialogues.mjs
node check-chat-cases.mjs cases-chat-blind.json --min=60        # the frozen blind set can be passed
node probe-chat-data-v2.mjs                                     # 466 chat rows, validation rows
node probe-chat-data-v2.mjs --chat=400                          # the 670-row file the rerun trained on
node probe-tokens.mjs data/probe-mixed-v2-train-400.jsonl --only=Read

# train (Q8_0), choose on validation, score on the phone's Q4_K_M
node probe-train.mjs --run=run-2b-mixed-v2-lr1e5 --model=QWEN3_5_2B_MULTIMODAL_Q8_0 --epochs=2 --lr=1e-5 --context=352 \
  --checkpoint=134 --train=data/probe-mixed-v2-train-400.jsonl --eval=data/probe-mixed-v2-eval.jsonl
node probe-select.mjs --run=run-2b-mixed-v2-lr1e5 --chat=v2validation --dir=retrain-v2-selection --floor=22
bash probe-retrain-eval.sh base-old-final-q4km adapters/run-2b-mixed/trained-lora-adapter.gguf \
  v2-final-q4km adapters/run-2b-mixed-v2-lr1e5/trained-lora-adapter.gguf base-none-q4km none
R=results/retrain-v2
node probe-chat-compare.mjs cases-chat-blind.json $R/base-old-final-q4km-chat-blind.json $R/v2-final-q4km-chat-blind.json \
  --seen=data/probe-chat-v2train-400.json --list
```

The first, diverged run was the same `probe-train.mjs` line with `--run=run-2b-mixed-v2 --lr=3e-5 --context=384 --checkpoint=120 --train=data/probe-mixed-v2-train.jsonl`. Its log and options are kept in `adapters/run-2b-mixed-v2/`.

## Time

| Step | Wall time |
|---|---|
| Reading the repo, installing dependencies in the worktree, baselines for the shipped adapter | 04:27 to 04:35; each eval is 8 to 45 s |
| Blind chat set, written and checked by a separate agent | 7 min |
| Datasets: licenses, downloads, mapping, read-through | about 12 min, 6 of them a second agent |
| Generator, checker, token count, plan | about 10 min |
| First run, 807 of 1,472 steps, stopped | 74 min, 5.5 s a step |
| Rerun, 1,340 steps | 110 min, 4.9 s a step |
| Choosing among 11 adapters on 98 validation rows | about 50 s each alone; 3 to 4 min each beside training |
| Three test sets for one adapter | 70 s |

The GPU was free from 08:10.

## Shipping it

Only if you decide the wrong-buy floor no longer applies. After the recording, from the main checkout. `mobile/scripts/sync.mjs` copies `classifier/adapters/run-2b-mixed/trained-lora-adapter.gguf`, so the new file goes there and the shipped one is kept beside it (git ignores every `.gguf`):

```sh
cd /Users/nicolasarnedo/nest-v2
W=.claude/worktrees/agent-a5e64bb1fa942e2bf/classifier/adapters/run-2b-mixed-v2-lr1e5
mkdir -p classifier/adapters/run-2b-mixed-v2-lr1e5
cp $W/trained-lora-adapter.gguf classifier/adapters/run-2b-mixed-v2-lr1e5/
shasum classifier/adapters/run-2b-mixed-v2-lr1e5/trained-lora-adapter.gguf   # 97cd15d0d15b2b44244ec7c7cb5fdb4f20cbeb6d
cp classifier/adapters/run-2b-mixed/trained-lora-adapter.gguf classifier/adapters/run-2b-mixed/trained-lora-adapter.v1.gguf
cp classifier/adapters/run-2b-mixed-v2-lr1e5/trained-lora-adapter.gguf classifier/adapters/run-2b-mixed/trained-lora-adapter.gguf
cd mobile && npm run sync && npm run typecheck && npx expo prebuild --platform ios --clean
```

Then the `xcodebuild` and `xcrun devicectl device install app` lines from README.md, "Phone app". Pointing line 52 of `sync.mjs` at the new directory instead of overwriting the old file is the cleaner change, and it is a change to `mobile/`, so I left it. To go back, copy `trained-lora-adapter.v1.gguf` over `trained-lora-adapter.gguf` and sync again.

## What I could not verify

Nothing ran on the phone. Every number is the Q4_K_M model on this Mac through the SDK; memory, load time and latency on the iPhone are unmeasured for the new file, which is the same size as the old one (43.7 MB).

That the 2B decision prompt is dead on the phone comes from reading `mobile/App.tsx`, not from running the app.

One training seed. Whether a second run at 1e-5 also makes wrong buys, or whether keeping decisions at half the rows would remove them, is untested. Learning rate 1e-5 against 3e-5 is confounded with 670 rows against 736 and context 352 against 384, so "3e-5 was the cause" is my reading of two runs, not a controlled result.

The blind chat set was written and labelled by an agent and no person has reviewed it. Reading the failures, a few labels are arguable (is the merchant "Yango" or "Yango Ride"?), and they count against the new adapter as written.

Licenses were read from each dataset's own license file or card, listed in the plan; that is not legal review. The training files built from them are not in git, and the scripts name each source.

The "fully right" scorer requires the expected query's words in the model's query and ignores extra words, so a query that keeps too much still passes.
