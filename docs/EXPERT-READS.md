# Expert reads: order flow, the book and gamma at the level, with entries at the reaction

Status: design, approved by the owner on 2026-12-13 ("fix everything so it can read the market correctly; it needs to use
gex, net delta and order flow to read the current market"; "it should read the market and take the setup if it sees it;
it needs to enter accurately, not late"). This document is the plan that the pull requests listed below are reviewed against.

**Where each step lives.** Only the steps marked built are code; every other step below is the plan, written as what it
will do.

- Step 0, an honest replay (built, in review): the replay server's honest-fills pull request (and the harness changes beside it).
- Step 1, measuring lateness (built, merged in #401): the entry-accuracy pull request (entry accuracy in the trend capture and the
  replay report).
- Step 2, gamma in the prompt (built, in review): the gamma pull request; its section below stays in the plan voice until it merges.
- Step 3, armed entries (built, in review): the armed-entries pull request, described in "The pre-authorized plan" under
  step 3; the rest of step 3's section stays in the plan voice.
- Step 4, the tape and the book at the level (built, in review): the at-level flow pull requests, one per server and one in
  the harness (`get_level_flow` in the interface, the `Tape` line, arm C's flow condition); its section below stays in the
  plan voice until it merges.
- Step 5, skills and roles (built, in review): the skills pull request (this branch: the expert sequence, the `Tape` read,
  the prepared plan, one owner per fact); its section below stays in the plan voice until it merges.

## The problem, measured

An entry today lands, at the earliest, one 3m bar close after the reaction starts. After that close the runner waits 2 s, then the
head trader's turn takes about 25-60 s. Nothing places a resting order at a level before price reaches it: prepare-ahead
has no order tool, and a composed entry is a limit at the close or a market order. The reads have the same problem:

- flow reaches the model only as bar summaries;
- the depth of book never reaches it, although the live server keeps it;
- the gamma line has never appeared in a replay prompt, because no producer writes its source.

Rewriting the skills cannot fix any of this. The data and the timing come first.

## What the outside research taught (attempts 1-29, 2021-2025 NQ, binding on this design)

Each lesson below is evidence the design must respect. None is a rule the model applies mechanically.

| # | Lesson | Consequence here |
|---|---|---|
| L1 | Before costs, price at a level touch is a fair bet. Crossing the spread plus fees was the whole loss | Entries rest at the level (a limit to fade, a stop-entry to break) and are placed before the touch. Every fill is scored for cost |
| L2 | The side at a touch, read from bars, was a coin flip across 19 model attempts | No read is a standing direction. Standing aside is a valid, recorded outcome. `level_flow` stays disabled (a hand rule read at the 15m close) |
| L3 | Late entries spend the move. Acceptance reads entered a median 30 minutes after the touch with 1.6R already gone; 78% of reactions made 2R from the extreme, only 32% after our entry | The order is armed before the touch. The skills teach that the read happens while price approaches, not after the bar closes. Entry lateness is measured |
| L4 | Fading the first touch with no evidence of absorption was the worst trade measured in every year and every split | A fade needs the reaction read (aggression absorbed, size refilling, price not progressing) before it is armed |
| L5 | Breaking with the push at the touch worked in one trend year (2022) and lost in 2024 | No standing preference for breakouts. The day's context decides |
| L6 | Prior-session value-area levels are absent on 42% of trend days (median 1 touch vs 5 on other days) | Developing levels (opening range, initial balance, VWAP, developing POC) and the gamma levels are first-class locations |
| L7 | Absorption flagged from minute bars was rare and uninformative; a "divergence" flag was true 98.5% of the time | Absorption and refills are read from the tape and the book at the level, from fields the broker computes, never inferred from bar volume |
| L8 | The day's range is predictable at the open from the implied-volatility level and signed dealer gamma, in every year 2021-25. Direction is not | Gamma and implied volatility are read as range and day-type context: how far a move can travel, and whether a 2R target is realistic today |
| L9 | Intraday dealer-gamma state did not tell continuation from reversal in 2024-25 (hedging matched the tape only in 2021-22) | The gamma skill says plainly that the sign has not predicted follow vs fade recently. Walls and the flip are places to read, not forecasts |
| L10 | Flow measured against today's normal beats raw size; quoted size can be pulled (spoofing) | Flow and book fields are read relative to the session's own baseline. Book size counts only once it has rested |
| L11 | Waiting for a bar close after the touch cost money, but entering blind at the touch also lost. In 2024, entries after the first 1-3 minutes did better than at the touch | The entry is at the reaction's EVENT (a sweep absorbed, delta flipping at the level, size refilling): early, but on evidence. The armed order's condition is the read; the fill is the touch or the event |
| L12 | Entry distance decides the outcome. 2024 replay entries, scored by distance from the cited level: at every cut K from 4 to 24 ticks, fills within K reached 2R before the stop 39-41% of the time (n 60-90), fills beyond K 20-26% (n 45-75): about twice as often | K = 8 (`entryAccuracy.late.ticks`, and `armed.chaseTicks`) is the yardstick every later entry change is judged on, fixed before any run so a looser K can't be shopped for. With `armedEntries` on (or shadow), an entry more than K past its level is refused (`[chase]`, `scripts/lib/trading/order-gate.js:496`): arm at the level or pass. With it off, this rule refuses nothing, and the replay report flags the entry LATE |
| L13 | A mechanical turn at a level does not pay on its own. 2021-2024 NQ 1m, prior RTH and overnight highs and lows, one long and one short plan per level per day (3993 plans), armed at the first 09:30-15:30 ET close 9-80 ticks off the level, 30 min expiry; the shipped `watchStep` on each closed 1m bar places a stop-entry at the push extreme +- N once, never moved; outcome 2R before price trades back through the zone edge + 1 tick (a bar reaching both counts as a loss). The 2R-first share of fills by N: 2 20.9%, 4 23.5%, 6 26.8%, 8 29.1%, 12 28.9%, 16 28.8%; per year at 8: 2021 33.3%, 2022 25.9%, 2023 31.5%, 2024 22.6%. Break-even at 2R is 33.3% | `confirmTicks` = 8 (pinned exact, owner 2026-12-13): the share rises to 8 and is flat above. No N reaches break-even, so the turn alone is timing, not an edge: the read (flow at the level, the day's context) must carry the trade, and arm C tests whether flow confirmation does. 1m bars understate the triggers a tick-level placement catches |

## The work, in order

Each step is one pull request per repository, following the full process in CLAUDE.md: `npm run verify`, the goal regression,
`npm run goal:real` where entries, exits or the gate change, and an independent adversarial review before opening.

### 0. An honest replay before any result counts (replay server, then harness)

A go-deeper review on 2026-12-13 found that the replay, before step 0, graded timing and fills too kindly:

- **Resting limits filled on a touch, with no slippage.** A fade's limit at the level was filled whenever the 1-minute bar's low or high reached it. Live, a touch-and-turn at the exact price often leaves a resting order unfilled in the queue. These are exactly the trades a fade at a level is made of, so arming fades would have looked better in replay than live.
- **Fills and touches were timed by the 1-minute bar.** A fill inside a bar was stamped at the bar's close. Seconds from the touch could not be measured, although the store holds every trade.
- **Decision latency.** It is on by default for a learning run (`latency` unset). `resolveReplay` accepts `latency: false` (a run with a training stage refuses it: both stage presets refuse false, config/replay.json `stages`), and the training preflight then fails a learning run with it off, except on a pinned resume (a run started before latency was charged keeps its clock). The training loop's `probe.parallel` above 1 requires `probe.replay.latency: false` (train/probe-config.js), but a probe run is a learning run the loop preflights (train/loop.js windowRuns), so the preflight's latency check refuses it: as the code reads today, parallel probes can't run.

The fixes:

- A resting limit fills only when price trades through it by at least one tick, or when the volume traded at the price exceeds the size resting ahead of the order. The queue-ahead size comes from the store's depth at the moment of placing, a FIFO model.
- Fills and the first touch of a level are found in the store's trades, at tick resolution, where the store has them. Days without trades keep the bar rules and are marked.
- Every run that judges these changes charges the real decision latency on the replay clock.

### 1. Measure lateness first (harness)

- Add entry accuracy to the trend capture and the replay report. For each fill:
  - its distance from the cited level and from the reaction's extreme, in ticks and in R;
  - the seconds from the first touch of the level to the fill;
  - the R left after entry (the favourable excursion before the stop).
- It is to be run on main over a fixed set of 2024-25 replay days, and that run will be the baseline. The run-pair loader and the lesson judge will decide every later change; the model never grades itself.

### 2. Gamma that actually reaches the prompt (local producer, then harness)

- **The producer.** It is to write the day file that the gamma line reads, as local tooling outside the repository, from the user's own options data, as of the prior close. Levels will be mapped to NQ with the session's own index-to-future ratio. The file will gain:
  - net delta;
  - the zero-gamma flip;
  - the call and put walls;
  - the largest same-day-expiry gamma strike;
  - the same-day-expiry share.
- **Harness changes (planned):**
  - a test that a cycle prompt carries the line when a source exists;
  - the walls, the flip and the largest same-day strike are to become named levels;
  - `gex-regime` is to be rewritten as a read, with lessons L8 and L9 stated as its evidence.
- The data is prior-close open interest only. The skill says what it cannot see: positions opened today.
- **Gamma is liquidity, not direction (owner, 2026-12-13).** Gamma says how damped or amplified moves are, so it is range context. The directional dealer flows are vanna, the hedge that changes as implied volatility moves (falling volatility makes dealers buy back hedges, rising volatility makes them sell), and charm, the hedge that drifts with time into the close and into expiry. The day file adds vanna and charm exposure: the hedge per volatility point and the hedge drift per hour, in NQ contracts. The read pairs vanna with the live change in implied volatility. The harness has no intraday implied-volatility source yet, so that change prints as unknown until a source is chosen; choosing one is the owner's decision. Untested so far: vanna times the intraday change in implied volatility, the real driver. Exposure levels without it did not predict direction in 2024-25.

### 3. Entries armed before the touch (harness, then the replay server's fills)

The model will decide and code will execute. A model turn takes 25-60 s, so no read made at the reaction can enter at the reaction. The head trader is to write the conditional plan while price approaches:

- the level;
- the side;
- the order type;
- the stop beyond the level;
- the invalidation;
- the expiry.

The broker will hold the resting order and fill it at the touch. The model's later turns will confirm, change or cancel the plan.

**Accurate and confirmed (owner, 2026-12-13).** An expert does not buy the touch blindly (lesson L4), and does not wait for the bar close either (lesson L3). They enter on the confirmation, close to the extreme. So an armed plan will name its confirmation, and the entry will fill only once the confirmation has happened:

- **Price confirmation: the confirming stop-entry.** After the push into the level, the stop-entry will sit a few ticks beyond the reaction's first counter-swing: above it for a long at support, below it for a short at resistance. It will fill only if price turns, so a level that breaks never fills it. The fill will land within a few ticks of that swing, not a bar later, and the stop will sit beyond the push's extreme. The runner is to move this order as the counter-swing forms: code following the plan's written rule, not a model turn.
- **Tape confirmation: the conditioned trigger** (after step 4). The plan will name the broker-described at-level values that must hold, for example "aggression into the level absorbed, and the last 30 s delta turned". A code watcher is to read the at-level summary every few seconds and place the plan's order the moment the condition holds. The model will write the condition; the code will compare the broker's values with it and do no flow math. Placing the order will still go through the gate.
- **A plain resting limit at the level** is to be used for a read already confirmed before price arrives, for example a gamma wall with absorption already seen on an earlier touch. The plan will say so.

**Order flow confirms (owner, 2026-12-13).** The price turn alone is not the confirmation. A plan will name the order flow that must back it, and once step 4's at-level values exist both conditions will have to hold:

- **Before placement.** The trailing entry will be placed at the zone only while the plan's flow condition holds. For example: aggression into the level absorbed (volume traded at the level with little progress past it), size refilling, delta at the level fading or turning.
- **After placement.** It will be cancelled the moment the flow turns against the plan. For example: aggression resumes through the level, size pulls, delta extends with the push.
- **At the fill.** The stop entry, trailed by the harness with modify_order a set number of ticks off the extreme, will fill on the turn: the price confirmation, and only after both conditions.

The model will write the flow condition in the plan from the broker's described values; the code will only compare values. Until step 4 ships, armed plans will be judged for timing only, and their results not called flow-confirmed.

**A switch, not a fixture.** Flow confirmation is a config switch (`armedEntries.flowConfirm`: `off` or `on`), read the same way live and in replay, and recorded in every run's fingerprint. With it off, plans confirm on price alone: the stop-entry off the push's extreme fills on the turn, and the flow stays context for the read. With it on, nothing arms until step 4's at-level values exist. It will be judged as arm C against arm B (price only) on the same days, and kept on only if it raises the share of trades reaching 2R, or lowers the losers, without lowering net R or missing too many entries.

**Pre-authorized plans: how a prepared order is placed with no model turn.**

1. **Arming, in a normal cycle before arrival.** The model will arm the plan:
   - the level, the side and the order type;
   - the trigger rule, the stop rule and the size;
   - the invalidation and the expiry.

   Every check that needs the cycle will run at that moment: the composed-entry check, the loaded skills, and the executor's checks. The gate will then record an authorization for exactly that plan, used once, expiring with the plan, and bound to the side, size, level, account and contract.
2. **Placing, at the touch.** Once the push extreme forms inside the level's zone, the runner's code watcher will place the order the plan describes.
3. **The gate at placement.** It will check the order against the authorization term by term, and run every check that depends on price or time:
   - the position and the daily loss;
   - the trigger resting beyond price and within bounds of the extreme;
   - the stop beyond the extreme;
   - the chase refusal;
   - the kill switch, the session window and the news blackouts.

   No authorization, an expired or used one, or any mismatch will mean a refusal.

The reasoning checks will move earlier in time; no check is to be dropped. The confirming stop-entry is to be its own order class, with its own fail-closed rules: the 25% drift rule, which would read a buy stop above price as a missed entry, stays as it is for limits and market orders. Its distance limits will be measured from the push extreme, not the level.

**The plan records the confirmation it waited for.** The trend capture and the replay report will show the confirmation lag (seconds from the extreme to the fill), the R from the extreme, and the confirmations that never came (the plan expired unfilled). Entry accuracy (step 1) is analysis only in step 1's pull request: it refuses and flags no order. Whether a late fill is to be refused or flagged at the gate is for this step to decide, on step 1's measurements. This is how a discretionary trader works with an execution desk: the trader decides ahead, and execution is instant. A plan will be stale once its expiry passes or price leaves the level's reach, and the runner will cancel it.

- **The arming step.** The prepare phase will gain the arming step. While price approaches a named level, the head trader may arm one resting entry:
  - a limit to fade, or a stop-entry to break;
  - a bracket stop beyond the level;
  - an expiry.
  - It will be cancelled or replaced when the read changes.
- **The gate:**
  - new fail-closed rules for resting entries: stop and size required, a level cited, the distance to price bounded, one armed entry at a time, expiry required;
  - tests in `tests/lib/order-gate.test.js` and `tests/hooks/trading-hooks.test.js`;
  - no existing rule is loosened;
  - leftover resting orders will be flattened by the kill switch and at the end of the day.
- **The replay server's fill model** is checked first (step 0): a limit fills only on a trade through the price or after a queue, and a stop-entry fills with slippage. A paired replay on an optimistic fill model would be fiction.
- **Flag:** this will ship behind a flag that is on in replay only. Resting orders on a live account are the owner's decision.

#### The pre-authorized plan: why nothing is loosened

A model turn takes 25-60 s, so the order placed at the reaction cannot wait for a
cycle. The plan is authorized before arrival, and code places it at the reaction.
This subsection is what step 3's pull request built; where the plan above differs (a
stop-entry trailed by modify_order, a flag on in replay only), this subsection holds.

- **At the arm, in a normal cycle.** The head trader states the plan:
  - the cited level, the side and the kind (confirming stop-entry, or a
    plain limit with the read that confirmed it);
  - the size from position sizing, and the stop from the existing stop rules
    (unchanged: the owner locked stop placement on 2026-10-28);
  - the invalidation and the expiry.

  Every check that needs the cycle runs then: compose_check, the skills
  loaded, phase 2, and the executor's checks. The gate records one
  authorization for exactly that plan (`trading/armed-entry.js` `authorize`,
  `trading/armed-store.js`). It is single use, one per account and family,
  dead at its expiry, and bound to the account, contract family, side, size,
  kind, level, stop and target. A trade closed or a loss taken after the arm
  (a broker fill included) voids it.
- **At the touch, by code.** The runner's watcher places the order the plan
  describes once the push's extreme has formed inside the level's zone
  (`watchStep`): a plain stop order (stop-market) at the extreme plus
  `confirmTicks` (8, pinned exact: owner, 2026-12-13, on the 2021-2024
  table, lesson L13), with the plan's stop and target as its broker bracket
  (owner, 2026-12-13: no broker trailing stop). It is placed once and never
  moved. It is only cancelled: at the expiry, when price crosses the
  invalidation or the plan's stop, when the push leaves the zone (the level
  broke), on the kill switch, and outside the sessions. A trigger at or
  through the market is refused (wait, or miss): nothing on this path sends a
  market order. A fill past the plan's stop is left to its bracket stop and
  counted (`filledPastInvalidation`, tick-resolution fills; bar-resolution ones
  apart, as a lower bound). A plain limit at the level, for a read
  confirmed before arrival, arms only within `limitReachTicks` (8) of price and
  is placed at once.
- **At the placement, the gate checks it whole.**
  - Every term must equal the authorization (`placementProblems`).
  - Every price- and time-dependent rule runs then: position, daily loss,
    kill switch, session window, news blackouts, the trigger beyond price, the
    trigger within K of the extreme, the plan's stop beyond the extreme (else
    refused, never widened), the invalidation not crossed, and the chase
    refusal.
  - No authorization, a used or expired one, or any mismatch: refused.
- **Why nothing is loosened.** The reasoning checks moved earlier in time and
  bind the exact plan; every market-state check still runs at the placement.
  A placement can only execute a plan the full cycle approved, at a price the
  plan's own rule computes from the tape, and only while the market still
  allows it.
- **What K measures.** For a limit or market entry, K (8 ticks) is the
  distance from the cited level (the chase refusal, `[chase]`). For a
  confirm-stop, the trigger sits `armed.confirmTicks` off the push extreme
  (and at most `armed.triggerFromExtremeTicks` from it), so it fills at or
  beyond extreme + confirmTicks by construction. Its accuracy targets
  (`config/replay.json` `entryAccuracy.armed`, pinned exactly) are these:
  - the stop-entries' median slippage past their own trigger
    (`fillToTriggerTicks`), at most 2 ticks, with the limits' printed apart;
  - the stop-entries' median fill-to-extreme by the fill
    (`fillToExtremeTicks`; a bar after the fill is never read), against
    confirmTicks plus 2;
  - the push's extension past its extreme at the placement
    (`extensionTicks`), reported with no target.

  R from the extreme is a diagnostic.
- **Flag, same code everywhere.** `armedEntries` in the runner config: `off`
  (the default), `on`, or `shadow` (every step runs, the gateway sends
  nothing), or `{ "mode", "flowConfirm" }`: arm A off, arm B on with
  `flowConfirm` off (price confirms alone), arm C on with `flowConfirm` on
  (refused until step 4's at-level values exist). Both are in the run's
  fingerprint. It is read the same live and in a replay; no code path differs by
  environment. Turning it on for a live account is the owner's choice;
  preflight states the mode for every run and leads with a warning when it is
  on against a live broker.

### 4. The tape and the book at the level (live server, then replay server, then harness)

- **The live server is to compute a described at-level summary** for given prices since a given time:
  - volume traded at and within a few ticks of the price, by side;
  - the price progress past the level;
  - resting size at the level now;
  - pulls and refills since the touch;
  - the largest print;
  - the delta in the last 30 and 60 seconds;
  - each value also relative to the session's normal.

  It will be added to `docs/BROKER-MCP-INTERFACE.md`. The meanings will be the server's words; the harness does no flow math.
- **The replay server is to reproduce it** from its depth history, proven against the live server's golden files. Two prerequisites:
  - the replay store must keep volume by price;
  - its inferred trade side must be measured against live minutes.
- **The harness** will print a `Tape` line under each marked level within reach of price, over the level's last bars (no trades near it, or unknown with the reason, when that is what the read says). With an armed level, the runner will also wake at the touch (no model turn) to confirm or cancel on a fixed rule the model wrote when it armed the entry.

### 5. Skills and roles, written on fields that exist

- **The expert sequence** (planned) across `flow-reading`, `absorption`, `levels-and-reactions` and the gamma skill:
  1. context: gamma, implied range, day type;
  2. location: which level, and why it matters today;
  3. arrival: how price comes in, and the aggression;
  4. the reaction: absorbed or not, refills, delta at the level;
  5. confirmation or exhaustion;
  6. arm, or stand aside.
- **Votes:** each read's vote in `confluence-counting` will carry its measured evidence. The owner has decided that gamma and net delta are part of the read.
- **Roles:** the head trader will load the flow reading itself, and the volume analyst will become the tape reader for the armed level.
- **Branches:**
  - the two small current reads on `feat/flow-reading-book` are to be folded in;
  - `feat/use-flow-reads` is not to be revived: it showed no gain in the paired replay;
  - the stale branches are to be closed.

### One interface, the same behaviour from both servers (owner, 2026-12-13)

- **The contract.** Every new tool, field and order behaviour is to go into `docs/BROKER-MCP-INTERFACE.md` and `scripts/lib/broker/interface.js` first. That covers the at-level values, a stop entry with its bracket trailed by modify_order, quotes at tick resolution at the clock, and the fill-model and stamp fields. Both servers will implement the contract; neither is to add a shape the other lacks.
- **Conformance.** `scripts/check-broker-mcp.js`, the harness's conformance check, is to be extended to the new tools and fields, and both servers will have to pass it.
  - Today the check only reads. An order-behaviour suite is to be added beside it: arm, place, modify, cancel and fill a stop entry with brackets, trailed by modify_order, run against the replay server in CI.
  - Against the live server it will run only on a practice account, with the owner's go.
- **Parity on the same input:**
  - **The vectors.** The live server's at-level values for recorded input are to become golden vectors in its repository. The replay server's test suite will have to reproduce them exactly from the same input, as the bar flow vectors already do.
  - **Recorded sessions.** A recorded live session, replayed, will have to give the same at-level values and the same armed decisions, checked in shadow mode.
- **Differences.** The only permitted differences are those the interface names: the simulated clock, data and fills. Each one is documented in the replay server's README.

### End to end: data in, read out, order placed (owner, 2026-12-13)

One end-to-end suite is to run the whole chain on real stored days: the replay server, then the contract translator and the adapter, then the briefing and the prompt, then the model's read, then the plan, the gate and the order.

1. **Data is retrieved correctly.** For fixed moments on real 2021-2024 days, every value the prompt carries will be checked against an independent computation from the raw source, never against the harness's own output. The values are:
   - the bars and their order-flow fields, and later the at-level values;
   - the gamma line;
   - the named levels.

   The check will be written outside the code path under test: the bars from the store's minute data, the flow from the store's trade tape, the gamma line from the producer's day file. Also to be checked:
   - nothing after the moment is visible;
   - a missing source prints nothing.
2. **The prompt carries it.** The exact lines the model receives will be asserted for each moment.
3. **The model reads it as an expert would.** The code-graded answer key for the same moments will cover:
   - the gamma context, net delta's hedge direction, and the level and its kind;
   - aggression and absorption at the level, refills or pulls, and the delta turning.

   The model under test will have to state each correctly.
4. **The plan and the order follow.** For a moment with a known setup, the plan the model writes will be armed, placed at the push, and filled or cancelled. The order the broker receives will be asserted, under arm A, arm B and arm C.

This suite is to run before any judged replay. Every pull request that touches a link in the chain will have to keep it green.

### Every step of the entry tested (owner, 2026-12-13)

The entry chain is to be tested one step at a time, and as a whole:

1. the plan;
2. arming, with every refusal;
3. the authorization (bound terms, expiry, voided by a loss);
4. the watcher (placement at the zone, each cancel);
5. the gate at placement, with every term and market-state check;
6. broker reply faults: lost, late, refused or errored replies, and a duplicate after a timeout;
7. the fill, the bracket, and the flatten when the fill is past invalidation;
8. management after the fill, the end of the day and the kill switch;
9. the trend capture's and the replay report's row, including a plan that missed.

End to end, the mock trading test will cover the armed flow, and one real replay day will be pinned as a golden. On that day the arm, the placement, the trigger, the fill and the report row will be asserted. Shadow mode on the same day will have to make identical decisions and send no orders. The same code will run in replay and live; only the broker server behind the interface differs. A mutation check will prove that every placement term is tested.

### One owner per fact (single responsibility, every step that touches a skill)

- **One owner.** Each read, rule and number has exactly one skill that owns it. Other skills name the owner (`see absorption`) and never restate it.
- **The audit.** Before step 5 starts, an audit is to list every skill that speaks about each fact the expert sequence uses:
  - gamma, net delta and the walls;
  - delta, cumulative delta, the OFIs, stacked runs, large prints, the book;
  - absorption, exhaustion, acceptance, rejection;
  - the level kinds;
  - the entry types, confirmation and lateness;
  - the votes.

  It will flag every duplicate and every conflict (two skills telling the model different things), and each one will be resolved to a single owner.
- **The rule after that.** A pull request that adds or changes a skill checks its facts against the owners. The reviewer looks for a conflict as a finding.
- **Combinations.** A combination of reads belongs in a strategy, never in a skill (the house rule).

### Read correctness (every step that adds a line)

- **What the model receives.** A payload test is to assert the exact prompt lines for a fixture moment with known values. A source that is missing, stale or from after the moment prints nothing, never a guess.
- **What the model reads.** A code-graded answer key (the recognition and context-quiz machinery) will hold known facts for real moments:
  - above or below the gamma flip, the nearest wall and its distance, the dealers' hedge direction from net delta;
  - aggression into the level, absorbed or not, refills or pulls, delta at the level turned or not.

  The model's read will have to state each one correctly before any replay runs. The answer key is to be written from the broker's described values and the gamma source, never by the model.
- **All the flow:**
  - every value the broker describes is to reach a skill that teaches its read against price, and the role that needs it;
  - a value with no words stays unknown;
  - a check is to list each described field and fail if one is never taught.

## How it is judged

- **Entry accuracy:** step 1's metrics against the main baseline, on the same replay days.
- **Outcomes:** paired replays (run-pair loader, lesson judge) on held-out 2024-25 days, with the goal regression. Blows veto.
- **Recognition:** the context quiz stays at 20/20.
- **Then live:** forward paper trading, before any live use.
