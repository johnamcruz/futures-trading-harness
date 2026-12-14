# Expert reads: order flow, the book and gamma at the level, with entries at the reaction

Status: design, approved by the owner on 2026-12-13 ("fix everything so it can read the market correctly; it needs to use
gex, net delta and order flow to read the current market"; "it should read the market and take the setup if it sees it;
it needs to enter accurately, not late"). This document is the plan that the pull requests listed below are reviewed against.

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

## The work, in order

Each step is one pull request per repository, following the full process in CLAUDE.md: `npm run verify`, the goal regression,
`npm run goal:real` where entries, exits or the gate change, and an independent adversarial review before opening.

### 0. An honest replay before any result counts (replay server, then harness)

A go-deeper review on 2026-12-13 found that the replay grades timing and fills too kindly:

- **Resting limits fill on a touch, with no slippage.** A fade's limit at the level is filled whenever the 1-minute bar's low or high reaches it. Live, a touch-and-turn at the exact price often leaves a resting order unfilled in the queue. These are exactly the trades a fade at a level is made of, so arming fades would look better in replay than live.
- **Fills and touches are timed by the 1-minute bar.** A fill inside a bar is stamped at the bar's close. Seconds from the touch cannot be measured, although the store holds every trade.
- **Decision latency is charged only when a run turns it on.**

The fixes:

- A resting limit fills only when price trades through it by at least one tick, or when the volume traded at the price exceeds the size resting ahead of the order. The queue-ahead size comes from the store's depth at the moment of placing, a FIFO model.
- Fills and the first touch of a level are found in the store's trades, at tick resolution, where the store has them. Days without trades keep the bar rules and are marked.
- Every run that judges these changes charges the real decision latency on the replay clock.

### 1. Measure lateness first (harness)

- Add entry accuracy to the scorecard. For each fill:
  - its distance from the cited level and from the reaction's extreme, in ticks and in R;
  - the seconds from the first touch of the level to the fill;
  - the R left after entry (the favourable excursion before the stop).
- Run it on main over a fixed set of 2024-25 replay days. That run is the baseline. The run-pair loader and the lesson judge decide every later change; the model never grades itself.

### 2. Gamma that actually reaches the prompt (local producer, then harness)

- **The producer.** It writes the day file that the gamma line reads, and it is local tooling outside the repository. It works from the user's own options data, as of the prior close. Levels are mapped to NQ with the session's own index-to-future ratio. The file gains:
  - net delta;
  - the zero-gamma flip;
  - the call and put walls;
  - the largest same-day-expiry gamma strike;
  - the same-day-expiry share.
- **Harness changes:**
  - a test that a cycle prompt carries the line when a source exists;
  - the walls, the flip and the largest same-day strike become named levels;
  - `gex-regime` is rewritten as a read, with lessons L8 and L9 stated as its evidence.
- The data is prior-close open interest only. The skill says what it cannot see: positions opened today.
- **Gamma is liquidity, not direction (owner, 2026-12-13).** Gamma says how damped or amplified moves are, so it is range context. The directional dealer flows are vanna, the hedge that changes as implied volatility moves (falling volatility makes dealers buy back hedges, rising volatility makes them sell), and charm, the hedge that drifts with time into the close and into expiry. The day file adds vanna and charm exposure: the hedge per volatility point and the hedge drift per hour, in NQ contracts. The read pairs vanna with the live change in implied volatility. The harness has no intraday implied-volatility source yet, so that change prints as unknown until a source is chosen; choosing one is the owner's decision. Untested so far: vanna times the intraday change in implied volatility, the real driver. Exposure levels without it did not predict direction in 2024-25.

### 3. Entries armed before the touch (harness, then the replay server's fills)

The model decides; code executes. A model turn takes 25-60 s, so no read made at the reaction can enter at the reaction. The head trader writes the conditional plan while price approaches:

- the level;
- the side;
- the order type;
- the stop beyond the level;
- the invalidation;
- the expiry.

The broker holds the resting order and fills it at the touch. The model's later turns confirm, change or cancel the plan.

**Accurate and confirmed (owner, 2026-12-13).** An expert does not buy the touch blindly (lesson L4), and does not wait for the bar close either (lesson L3). They enter on the confirmation, close to the extreme. So an armed plan names its confirmation, and the entry fills only once the confirmation has happened:

- **Price confirmation: the confirming stop-entry.** After the push into the level, the stop-entry sits a few ticks beyond the reaction's first counter-swing: above it for a long at support, below it for a short at resistance. It fills only if price turns, so a level that breaks never fills it. The fill lands within a few ticks of that swing, not a bar later, and the stop sits beyond the push's extreme. The runner moves this order as the counter-swing forms. That is code following the plan's written rule, not a model turn.
- **Tape confirmation: the conditioned trigger** (after step 4). The plan names the broker-described at-level values that must hold, for example "aggression into the level absorbed, and the last 30 s delta turned". A code watcher reads the at-level summary every few seconds and places the plan's order the moment the condition holds. The model writes the condition; the code compares the broker's values with it and does no flow math. Placing the order still goes through the gate.
- **A plain resting limit at the level** is for a read already confirmed before price arrives, for example a gamma wall with absorption already seen on an earlier touch. The plan says so.

**Order flow confirms (owner, 2026-12-13).** The price turn alone is not the confirmation. A plan names the order flow that must back it, and once step 4's at-level values exist both conditions must hold:

- **Before placement.** The trailing entry is placed at the zone only while the plan's flow condition holds. For example: aggression into the level absorbed (volume traded at the level with little progress past it), size refilling, delta at the level fading or turning.
- **After placement.** It is cancelled the moment the flow turns against the plan. For example: aggression resumes through the level, size pulls, delta extends with the push.
- **At the fill.** The stop entry, trailed by the harness with modify_order a set number of ticks off the extreme, fills on the turn: the price confirmation, and it fills only after both conditions.

The model writes the flow condition in the plan from the broker's described values. The code only compares values. Until step 4 ships, armed plans are judged for timing only. Their results are not called flow-confirmed.

**A switch, not a fixture.** Flow confirmation is a config switch (`armedEntries.flowConfirm`: `off` or `on`), read the same way live and in replay, and recorded in every run's fingerprint. With it off, plans confirm on price alone: the trailed stop entry fills on the turn, and the flow stays context for the read. It is judged as arm C against arm B (price only) on the same days. It stays on only if it raises the share of trades reaching 2R, or lowers the losers, without lowering net R or missing too many entries.

**Pre-authorized plans: how a prepared order is placed with no model turn.**

1. **Arming, in a normal cycle before arrival.** The model arms the plan:
   - the level, the side and the order type;
   - the trigger rule, the stop rule and the size;
   - the invalidation and the expiry.

   Every check that needs the cycle runs at that moment: the composed-entry check, the loaded skills, and the executor's checks. The gate then records an authorization for exactly that plan. It is used once, expires with the plan, and is bound to the side, size, level, account and contract.
2. **Placing, at the touch.** Once the push extreme forms inside the level's zone, the runner's code watcher places the order the plan describes.
3. **The gate at placement.** It checks the order against the authorization term by term. It also runs every check that depends on price or time:
   - the position and the daily loss;
   - the trigger resting beyond price and within bounds of the extreme;
   - the stop beyond the extreme;
   - the chase refusal;
   - the kill switch, the session window and the news blackouts.

   No authorization, an expired or used one, or any mismatch means a refusal.

The reasoning checks move earlier in time. No check is dropped. The confirming stop-entry is its own order class, with its own fail-closed rules: the 25% drift rule, which would read a buy stop above price as a missed entry, stays as it is for limits and market orders. Its distance limits are measured from the push extreme, not the level.

**The plan records the confirmation it waited for.** The scorecard reports the confirmation lag (seconds from the extreme to the fill), the R from the extreme, and the confirmations that never came (the plan expired unfilled). A late fill (step 1) is refused or flagged, whatever its confirmation. This is how a discretionary trader works with an execution desk: the trader decides ahead, and execution is instant. A plan is stale once its expiry passes or price leaves the level's reach, and the runner cancels it.

- **The arming step.** The prepare phase gains the arming step. While price approaches a named level, the head trader may arm one resting entry:
  - a limit to fade, or a stop-entry to break;
  - a bracket stop beyond the level;
  - an expiry.
  - It is cancelled or replaced when the read changes.
- **The gate:**
  - new fail-closed rules for resting entries: stop and size required, a level cited, the distance to price bounded, one armed entry at a time, expiry required;
  - tests in `tests/lib/order-gate.test.js` and `tests/hooks/trading-hooks.test.js`;
  - no existing rule is loosened;
  - leftover resting orders are flattened by the kill switch and at the end of the day.
- **The replay server's fill model** is checked first. A limit fills only on a trade through the price or after a queue, and a stop-entry fills with slippage. A paired replay on an optimistic fill model would be fiction.
- **Flag:** this ships behind a flag that is on in replay only. Resting orders on a live account are the owner's decision.

### 4. The tape and the book at the level (live server, then replay server, then harness)

- **The live server computes a described at-level summary** for given prices since a given time:
  - volume traded at and within a few ticks of the price, by side;
  - the price progress past the level;
  - resting size at the level now;
  - pulls and refills since the touch;
  - the largest print;
  - the delta in the last 30 and 60 seconds;
  - each value also relative to the session's normal.

  It is added to `docs/BROKER-MCP-INTERFACE.md`. The meanings are the server's words; the harness does no flow math.
- **The replay server reproduces it** from its depth history, proven against the live server's golden files. Two prerequisites:
  - the replay store must keep volume by price;
  - its inferred trade side must be measured against live minutes.
- **The harness** prints a `Tape` line for the level price is at or approaching. With an armed level, the runner also wakes at the touch (no model turn) to confirm or cancel on a fixed rule the model wrote when it armed the entry.

### 5. Skills and roles, written on fields that exist

- **The expert sequence** across `flow-reading`, `absorption`, `levels-and-reactions` and the gamma skill:
  1. context: gamma, implied range, day type;
  2. location: which level, and why it matters today;
  3. arrival: how price comes in, and the aggression;
  4. the reaction: absorbed or not, refills, delta at the level;
  5. confirmation or exhaustion;
  6. arm, or stand aside.
- **Votes:** each read's vote in `confluence-counting` carries its measured evidence. The owner has decided that gamma and net delta are part of the read.
- **Roles:** the head trader loads the flow reading itself. The volume analyst becomes the tape reader for the armed level.
- **Branches:**
  - the two small current reads on `feat/flow-reading-book` are folded in;
  - `feat/use-flow-reads` is not revived: it showed no gain in the paired replay;
  - the stale branches are closed.

### One interface, the same behaviour from both servers (owner, 2026-12-13)

- **The contract.** Every new tool, field and order behaviour goes into `docs/BROKER-MCP-INTERFACE.md` and `scripts/lib/broker/interface.js` first. That covers the at-level values, a stop entry with its bracket trailed by modify_order, quotes at tick resolution at the clock, and the fill-model and stamp fields. Both servers implement the contract; neither adds a shape the other lacks.
- **Conformance.** `scripts/check-broker-mcp.js`, the harness's conformance check, is extended to the new tools and fields, and both servers must pass it.
  - Today the check only reads. An order-behaviour suite is added beside it: arm, place, modify, cancel and fill a stop entry with brackets, trailed by modify_order, run against the replay server in CI.
  - Against the live server it runs only on a practice account, with the owner's go.
- **Parity on the same input:**
  - **The vectors.** The live server's at-level values for recorded input become golden vectors in its repository. The replay server's test suite must reproduce them exactly from the same input, as the bar flow vectors already do.
  - **Recorded sessions.** A recorded live session, replayed, must give the same at-level values and the same armed decisions, which is checked in shadow mode.
- **Differences.** The only permitted differences are those the interface names: the simulated clock, data and fills. Each one is documented in the replay server's README.

### End to end: data in, read out, order placed (owner, 2026-12-13)

One end-to-end suite runs the whole chain on real stored days: the replay server, then the contract translator and the adapter, then the briefing and the prompt, then the model's read, then the plan, the gate and the order.

1. **Data is retrieved correctly.** For fixed moments on real 2021-2024 days, every value the prompt carries is checked against an independent computation from the raw source, never against the harness's own output. The values are:
   - the bars and their order-flow fields, and later the at-level values;
   - the gamma line;
   - the named levels.

   The check is written outside the code path under test: the bars from the store's minute data, the flow from the store's trade tape, the gamma line from the producer's day file. Also checked:
   - nothing after the moment is visible;
   - a missing source prints nothing.
2. **The prompt carries it.** The exact lines the model receives are asserted for each moment.
3. **The model reads it as an expert would.** The code-graded answer key for the same moments covers:
   - the gamma context, net delta's hedge direction, and the level and its kind;
   - aggression and absorption at the level, refills or pulls, and the delta turning.

   The model under test must state each correctly.
4. **The plan and the order follow.** For a moment with a known setup, the plan the model writes is armed, placed at the push, and filled or cancelled. The order the broker receives is asserted, under arm A, arm B and arm C.

This suite runs before any judged replay. Every pull request that touches a link in the chain must keep it green.

### Every step of the entry tested (owner, 2026-12-13)

The entry chain is tested one step at a time, and as a whole:

1. the plan;
2. arming, with every refusal;
3. the authorization (bound terms, expiry, voided by a loss);
4. the watcher (placement at the zone, each cancel);
5. the gate at placement, with every term and market-state check;
6. broker reply faults: lost, late, refused or errored replies, and a duplicate after a timeout;
7. the fill, the bracket, and the flatten when the fill is past invalidation;
8. management after the fill, the end of the day and the kill switch;
9. the scorecard row, including a plan that missed.

End to end, the mock trading test covers the armed flow, and one real replay day is pinned as a golden. On that day the arm, the placement, the trigger, the fill and the scorecard row are asserted. Shadow mode on the same day must make identical decisions and send no orders. The same code runs in replay and live; only the broker server behind the interface differs. A mutation check proves that every placement term is tested.

### One owner per fact (single responsibility, every step that touches a skill)

- **One owner.** Each read, rule and number has exactly one skill that owns it. Other skills name the owner (`see absorption`) and never restate it.
- **The audit.** Before step 5 starts, an audit lists every skill that speaks about each fact the expert sequence uses:
  - gamma, net delta and the walls;
  - delta, cumulative delta, the OFIs, stacked runs, large prints, the book;
  - absorption, exhaustion, acceptance, rejection;
  - the level kinds;
  - the entry types, confirmation and lateness;
  - the votes.

  It flags every duplicate and every conflict (two skills telling the model different things), and each one is resolved to a single owner.
- **The rule after that.** A pull request that adds or changes a skill checks its facts against the owners. The reviewer looks for a conflict as a finding.
- **Combinations.** A combination of reads belongs in a strategy, never in a skill (the house rule).

### Read correctness (every step that adds a line)

- **What the model receives.** A payload test asserts the exact prompt lines for a fixture moment with known values. A source that is missing, stale or from after the moment prints nothing, never a guess.
- **What the model reads.** A code-graded answer key (the recognition and context-quiz machinery) holds known facts for real moments:
  - above or below the gamma flip, the nearest wall and its distance, the dealers' hedge direction from net delta;
  - aggression into the level, absorbed or not, refills or pulls, delta at the level turned or not.

  The model's read must state each one correctly before any replay runs. The answer key is written from the broker's described values and the gamma source, never by the model.
- **All the flow:**
  - every value the broker describes reaches a skill that teaches its read against price, and the role that needs it;
  - a value with no words stays unknown;
  - a check lists each described field and fails if one is never taught.

## How it is judged

- **Entry accuracy:** step 1's metrics against the main baseline, on the same replay days.
- **Outcomes:** paired replays (run-pair loader, lesson judge) on held-out 2024-25 days, with the goal regression. Blows veto.
- **Recognition:** the context quiz stays at 20/20.
- **Then live:** forward paper trading, before any live use.
