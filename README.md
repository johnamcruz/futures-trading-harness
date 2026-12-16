# Futures Trading Harness

An LLM-agnostic futures trading harness built to read the market the way an
order flow trader does: the levels are the map, the orders traded at a level
are the read, and price structure confirms it. A reasoning model reads the
facts code computes and checks, and places orders only through a
fail-closed order gate in front of a broker MCP server. An autonomous runner
drives it on a schedule, a replay driver runs the same harness over history,
and a learning loop improves the skills and rulebook toward passing a
prop-firm combine without blowing the account.

It runs on Claude Code, Codex, Qwen Code or opencode, with any model those
CLIs can drive. The harness names no broker, firm or model.

> [!WARNING]
> This software lets an AI place real orders on your account. Futures trading
> involves substantial risk of loss, and AI models make mistakes. Start with
> trading disabled on the broker server and `"paper": true` (`autotrader.paper`
> in the runner config), then a practice
> account, micro contracts and size 1. You are responsible for every order
> placed.

## The idea: order flow is the cause, price is the effect

Price moves because orders move it. Aggressive buyers lifting offers, or
sellers hitting bids, push price; resting orders absorb that push or step
aside. A candle, a break of structure or a trend is what is left after
that fight. Reading only the candles reads the effect, and it reads it late:
by the time the structure confirms, most of the move is gone.

That sets the order a trader on the tape reads in, and the order this harness
is being built toward:

1. **Where** trading matters: the levels (the volume profile's value area
   and point of control, the prior session's and overnight highs and lows,
   the gamma walls and flip).
2. **What the orders do there** (the cause): is the aggression into the
   level absorbed, does it run out, does the other side step in, does price
   make progress for the volume traded?
3. **What price shows** (the effect): the structure that confirms it on the
   3m, 15m and the higher timeframes.
4. **Plan before the touch, never chase:** the entry is a resting limit prepared at the level while price approaches; a missed fill is a pass, never a late entry.

**The entry filter.** The skills read in that order. Before every entry the
head trader runs the entry filter (`skills/trader-process`): a clear
narrative (the 4h and 1h side, the day so far, and the pre-open hypothesis
`premarket` writes and `day-context` updates), price at a marked level, and a
flow signal there (`skills/flow-reading`). The first No is no trade, and
unknown flow is no signal. The entry is a resting limit at the level, placed
while the flow read holds and cancelled when it turns. A BOS, CHoCH or CISD is
narrative and management, never the entry, and an entry more than K ticks
from the level (`armed.chaseTicks`) is a miss.

The edge isn't a prediction and isn't a mechanical signal. It is the model
reading what the orders are doing at a level, now, and acting on it: getting
into the moves that run, sitting out chop, and holding a trend with the
trailing stop. The aim is a model that trades profitably and passes a
30-session prop-firm combine consistently, with zero blown accounts.

## How the model reads the market

Each read states what is true at this candle, and each read leads to an
action. The skills teach the reads; the briefing prints the facts they rest
on, computed and checked by code.

### 1. Where: the levels

The briefing prints the levels (the prior session's and the developing
session's value area and point of control, the prior RTH high, low and close,
the overnight high and low, the opening range and initial balance, VWAP), and
a `Level` state for the six nearest of the ones `config/analysis.json` lists
(the value area edges, the session's point of control, the prior RTH and
overnight highs and lows, the 15m and 1h swings, and the gamma levels):
what the session's
completed bars did there. The gamma line adds the dealers' walls, flip and largest same-day
strike as further places to read (`skills/gex-regime`, from your own gamma
files, `FTH_GAMMA_DIR`). A level is a place to read, never a trigger.

### 2. The cause: order flow at the level

The order flow measurements come from the broker MCP server, which computes
them from its market data and puts them on its bars, with its own words for
what each value means. The harness computes none of it and passes it through
untouched ([docs/ORDER-FLOW.md](docs/ORDER-FLOW.md)). The model reads the
values the server describes: the `Broker bar fields` line, and, on a level's
`Level` line, the values of the bar that probed it (when the server describes
its fields), and, when the server serves the optional at-level read, a `Tape at
<level>` line: the trades and the book at that price.

[skills/flow-reading](skills/flow-reading/SKILL.md) is the one skill that
teaches what they mean against price. It follows one sequence at every
marked level, drawn from a professional order-flow method:

- **Context first.** Who owns the move: a trend with a prior impulse of
  stacked imbalances and cumulative delta building steadily, or a rotational
  day at an overextended extreme. The narrative decides whether the read is a
  continuation or a fade.
- **Approach.** On a pullback, selling delta shrinking bar by bar into the
  level, on low volume, is healthy; delta holding or growing means the
  pressure is renewing.
- **Absorption.** Volume high against recent bars, a narrow range, no new
  lows, delta shrinking while price holds, and the bid refilling at the
  level on the tape. Traded size far above the visible size, refilled, is the
  strongest form (an iceberg). Price stalling on low volume is not absorption:
  it is an absence of interest.
- **Trigger.** The first turn: a stacked imbalance the trade's way just past
  the absorption, with delta turned. Absorption without a trigger is
  information, not a trade.
- **Stacked imbalances.** Read with their context: an initiation stack breaks
  a mapped level after compression with cumulative delta behind it; a
  climax stack comes after a long run with the leg's biggest delta and
  volume; a vacuum stack has a high ratio on thin volume. The stack's price
  zone, its weakest level ratio and the bar's volume against recent bars are
  printed. The entry is never the stack candle: it is the pullback to the
  zone, on low volume.
- **Walls and spikes.** Resting size counts only with trades behind it; size
  added and pulled is not support. A spike of volume and delta is judged by
  what follows it: conviction holds, forced flow (stops, a squeeze) gives the
  move back.

A measurement the briefing doesn't print is `unknown`, said plainly and never
guessed from the candles. The flow signal at a marked level is the entry
filter's third step (`skills/trader-process`): no signal, no trade; the
confluence count reads only its strength, for the size
(`skills/confluence-counting`).

**Gamma and net delta.** The gamma line is read as liquidity and range: where
dealers' hedging damps or extends a move. Vanna and charm (the dealer flow for
an IV change and into the close), net delta, the IV level and the implied move
are context. Its measured evidence, outside this harness: dealer gamma went
with the day's range, not its direction. It never picks the side, sizes, stops
or exits. The preflight fails without the day's gamma file unless
`FTH_GAMMA_OPTIONAL=1`.

### 3. The effect: what price shows

Structure confirms what the orders did. The higher timeframes give the side,
the 3m market state says what the market is doing, and the 15m and 3m turns
are narrative; the entry is a resting limit at the level once the flow read there holds.

| Step | Read | Action |
|---|---|---|
| Side | The 4h and the 1h both trend one way. | Trade only that way; never counter it. |
| Market | The briefing's `Market state` line: what the 3m market is doing, computed once by code from the owner's three layers on the RTH bars: internal structure (the 3m breaks), protected structure (the leg's protected level, `HL` or `LH`: a close through it is the only invalidation of the leg; a CHoCH then BOS against it is a confirmed transition, a reversal once that level is closed through) and price behavior (overlap, efficiency, displacement, failed continuation). The states: forming before the first RTH break; pullback (the pullback guard: no chop inside it); rotation; transition; chop, which takes structural AND behavioral evidence (a CHoCH pair alone is not enough) and lasts until displacement ends it or the leg re-establishes with a fresh extreme its way; weakening; trend; in the leg; else range. The 4h and 1h sit beside it, then the class code computes (`; class trend-up`). A BOS is continuation; a CHoCH is a potential reversal. A read, not a filter: no gate reads it. | The class word is the one the line prints, and only it: `chop` → `chop`, sit out; `(not aligned)` → `unclear`, no trade; `rotation` or `weakening` → `unclear`, wait; a pullback their way, `range`, or a trend, leg or transition their way → their trend class, setups their way (a pullback: read the flow at the level it pulls into); `forming` → their trend class, no setup yet; a trend, leg or transition against them → `unclear`, no trade. |
| Setup | A flow signal the side's way at a marked level (`flow-reading`). The 15m pullback turning (a live strong 15m CISD, a 15m BOS, a 15m CHoCH back, or a 15m reaction at the level): The 15m confirmation is narrative context and, until the entry-check code change, compose_check's precondition in a prop attempt; it never triggers the entry. Once it is true, the entry is the flow signal at the marked level, a resting limit within K of it: no further structure close to wait for. | No signal at a marked level: no trade. |
| Entry | A resting limit at the level, placed while the flow read holds, cancelled when it turns (with the flow condition on; else it expires), while compose's 15m form is true. | More than K ticks from the level is a miss: pass. Never a chase. |
| Manage | A later 15m BOS the side's way. | Hold. |
| Manage | A 15m CHoCH or CISD against. | This pullback failed. Flat: wait for the next marked level and a flow signal there. In a trade: `manage-position` acts. Never counter. |

A CISD the side's way reads like a BOS; a CISD against reads like a CHoCH. A
CISD confirmed by an engulfing or displacement candle is the strong form.

The model states its read as one chain, for example: "4h and 1h up; 15m
pulling back to the broken level; 15m CISD up confirmed by a bullish
engulfing candle; 3m BOS up near VWAP: a strong setup, enter."

The state table is in
[skills/trade-session](skills/trade-session/SKILL.md) (step 3), the state's code in
`scripts/lib/trading/market-state.js`, and the
owner's chop definition in [skills/trend-vs-range](skills/trend-vs-range/SKILL.md).
The full pullback sequence is in
[skills/pullback-vs-reversal](skills/pullback-vs-reversal/SKILL.md), and the
evidence behind it is in
[docs/research/pullback-read-evidence.md](docs/research/pullback-read-evidence.md).

That evidence is why price structure is read as the effect, not the edge.
Entry rules tested on their own came out about break-even or worse. Beyond
how deep a pullback already is, no single fact visible at it separated the
pullbacks that resumed from the ones that ranged or reversed, and a
mechanical turn at a level won 21-29% of the time against a 33% break-even
([docs/EXPERT-READS.md](docs/EXPERT-READS.md), L13). The read at the level
(the orders there, and the day's context) has to carry the trade.

### The desk and the head trader's READ

Every full cycle the runner runs the desk in parallel before any decision
([workflows/desk](workflows/desk/WORKFLOW.md)): the market-structure,
trend-momentum and volume-liquidity analysts and the risk manager, each a
role in [agents/](agents/) (the risk manager's first phase; its second
reviews the plan). Then the head trader writes its READ above its plan:

```text
READ:
Day: the day's character in its printed word, and whether it held
At level: the broker's flow values at the level in play, against price | unknown
Lean: long, short or none, inside the 4h/1h bias, and why
unknown: what the briefing does not show
```

The READ orders the thinking; it is not a trigger or a veto.
`compose_check` checks every read in the plan against the briefing's facts,
and only the `trade-executor` role can place an order.

### 4. Plan before the touch, never chase

Entering late was measured to cost: at every cut from 4 to 24 ticks from the
cited level, fills within it reached 2R before the stop 39-41% of the time,
fills beyond it 20-26%
([docs/EXPERT-READS.md](docs/EXPERT-READS.md), L12). A model turn takes tens
of seconds, too slow to place an order at the reaction. So the model can arm
a plan while price approaches a level: the level, the side, the stop beyond
it, when to cancel and an expiry. The runner places a resting limit at the level (with the flow condition on, only while it holds, cancelled once its flow-against holds), and the order gate checks it whole. It is a switch in the runner config,
`armedEntries`: off (the default), on, or shadow (every step runs, nothing is
sent). With it on, an entry citing a level that is priced more than 8 ticks
past it is refused (`[chase]`): pass. Three arms compare on the
same days: A off, B on without the flow condition, and C on with order flow
at the level confirming (`flowConfirm`); C arms only when the broker
serves its optional at-level read (`get_level_flow`: the trades and the book
at given prices, shown as a `Tape at <level>` line).

Every replay records how far each entry that cites a priced level filled
from it, and flags it LATE past 8 ticks.

Whether the reading earns is what the replays measure.

**How improvement is measured:** by how well the model reads.

- **A context quiz:** questions on the agreed rules (bias, levels, setup,
  entry, stop, exit, size), free-text and closed-choice, many with a trap
  answer, asked several times.
- **The recognition test:** real trend legs and chop days, candle by candle.
  Does the model name the trend early, enter through the pullback read, and
  sit out chop?
- **Entry accuracy:** how far each filled entry is from its level, and how
  much room it had left.
- **Replays:** the full harness over history, with a 30-session combine
  Monte Carlo.

Every skill change goes through tests written first and an independent
adversarial review before it merges.

## The strategy

The harness ships one active strategy stack, written as documents in
[strategies/](strategies/README.md):

| Strategy | What it is |
|---|---|
| `trade_lifecycle` | The model's own trade: it composes bias, location, setup, entry, stop and target from its skills as one record, and code checks every read in it before the order can go ([docs/COMPOSED-ENTRY.md](docs/COMPOSED-ENTRY.md)). |
| `momentum_continuation` | A rules strategy (a closed 3m momentum candle the prevailing trend's way, in the morning window). It never trades on its own: a composed record may cite it as a setup, and the entry filter (a flow signal at a marked level) applies to it as to any setup. |
| `level_flow` | A rules strategy: a 15m candle rejects or breaks a printed level (value area, point of control, VWAP and others) on the allowed side, and a strong order-flow reading from the broker backs it. Shipped disabled: inert until the owner lists and activates it. |
| `prop_portfolio` | The account layer: a policy strategy that sizes each composed trade within the account's budget (or skips it) and exits it by the account's rulebook. |

What the trade looks like:

- **Style:** trend following on index futures (Nasdaq, S&P, Dow, Russell, in
  micro or mini form; the selected contract trades).
- **When:** whenever price reaches a marked level, within the gate's entry
  hours (no entries 09:30-09:35 and 15:45-16:00 ET: `noEntryWindows` in
  `config/runner.json`): the level is the filter, not the clock. The runner's clock and the gate set the hours, and
  everything is flat before the session closes.
- **Side:** never against a trending 4h or 1h. A trade against it is a pass.
- **Entry:** only through the entry filter (a narrative, a marked level, a
  flow signal there), with a resting limit at the level, placed while the flow read holds, cancelled when it turns (with the flow condition on; else it expires; armed before the touch when armed entries are on), composed only while a closed 15m setup form is true. More than K ticks from the level is a miss.
  Never a chase.
- **Stop:** where the trend idea is wrong, beyond the reaction's swing.
- **Exit:** the stop and the target are set when the trade goes on. Once the
  target is reached, the stop locks at a level the rulebook sets below the target (room for an
  ordinary pullback, so only part of the target is locked) and trails
  behind the latest confirmed 15m swing, so a trend that keeps running is
  held.
- **Selective:** a setup through the filter is still a pass when its reward to risk is under 2:1,
  when the reads don't all check true, or when the account's state says to
  wait.

The model reasons and proposes. Code checks every read, sizes the trade and
refuses anything outside the rules ([Safety](#safety)).

## The account: a prop-firm combine

The goal is a combine pass: reach the profit target before the loss limits
are touched. An account is a document in [accounts/](accounts/) (the firm's
rules as numbers) and its rulebook beside it (the numbers the policy trades
with, and which rules code enforces and which the skills teach). The shipped
100K profile has:

- a profit target and a trailing max loss: the floor trails the highest
  end-of-day balance and locks at the starting balance, and a blow is equity
  at or below the floor at any moment;
- a daily loss limit that stops the day;
- a consistency rule: the best day may be at most a set share of the total
  profit;
- a 30-session window the evaluation uses (not a firm rule).

Verify the numbers against the firm's current rules before trading.

Inside those limits:

- **Risk per trade:** the composed trade's cap is $300 all in (in its
  strategy document). The size is the most contracts that cap fits; the
  rulebook's cushion rules only lower it, and near the loss floor they shrink
  it so a stop at its price does not reach the floor.
- **Floor and stretch:** when the cap fits fewer contracts than the minimum
  size, the rulebook allows exactly the minimum, up to a set dollar amount
  all in, while the attempt is healthy.
- **Stops on the day:** a soft daily stop and a losing-streak stop end new
  entries for the day. Exits are never blocked.
- **One position at a time**, shared across the instruments.

Where the numbers live: the firm's limits in the account, sizing, exit and
the soft stops in its rulebook, the per-trade cap and minimum reward to risk
in the strategy documents, and the gate's entry limits in `config/runner.json`.
The runner, the gate and the simulator all read them from there.

## How results are judged

- **By the account's rules, in dollars:** zero blown accounts first, then the
  pass rate over 30 sessions.
- **On held-out days:** a result counts when it holds on days the model and
  its skills were not tuned on, in paired replays of the same days.
- **Replay before live:** live trading follows a consistent replay pass and
  the runbook in [docs/LIVE-DRY-RUN.md](docs/LIVE-DRY-RUN.md).

The plain-language tour is [docs/HOW-IT-TRADES.md](docs/HOW-IT-TRADES.md),
with the evidence behind the reads.

## How it works

```text
 skills (agents/, skills/, strategies/)     what the model knows and how it reasons
        │
 briefing facts                              levels, the broker's order flow, gamma, bars, session, account
        │
 trade_lifecycle / compose_check             the model composes a trade from skills; code checks its reads
        │
 order gate                                  hook + MCP gateway; fails closed, enforces strategy and account rules
        │
 broker MCP server                           one interface; live and replay servers are swapped in config
        │
 runner (scripts/autotrader.js)              cycles on a clock, end of day flatten, kill switch
        │
 replay (scripts/replay.js)                  the same runner on historical data and a simulated clock and fills
        │
 learning loop (scripts/train-loop.js)       scorecards and paired re-runs; a change is kept only if it measurably helps
```

- **Skills and agents** are canonical documents; adapters for each CLI are
  generated from them (`node scripts/sync-harness.js`).
- **Briefing facts** put computed, checked facts in front of the model, so it
  reasons from data and not from what it remembers. Order flow is the broker
  server's own measurement, passed through untouched.
- **`trade_lifecycle` and `compose_check`** are the harness tools the model
  uses to compose a trade and to have its reads checked against the facts.
- **The order gate** refuses an order that breaks a strategy or account rule
  (see [Safety](#safety)).
- **The broker MCP interface** ([docs/BROKER-MCP-INTERFACE.md](docs/BROKER-MCP-INTERFACE.md))
  is the only way the harness touches a broker.
- **Replay** is the live harness on replayed data: only the data, the clock
  and the fills are simulated.

How it trades, in plain language: [docs/HOW-IT-TRADES.md](docs/HOW-IT-TRADES.md). The design in full:
[docs/HARNESS-DESIGN.md](docs/HARNESS-DESIGN.md) and [docs/OPERATING.md](docs/OPERATING.md). How every tool call and
multi-role step is run: [docs/TOOL-CALLS-AND-ORCHESTRATION.md](docs/TOOL-CALLS-AND-ORCHESTRATION.md).

## Requirements

- Node.js 22 or newer (`.nvmrc`). There are no runtime dependencies.
- One supported CLI: Claude Code, Codex, Qwen Code or opencode.
- A broker MCP server for live trading, and a replay broker server plus bar
  data for replay. Which servers are configured is in
  `mcp-configs/brokers.json`.
- Optionally, a local model server, if you run a local model through your CLI.
  Model settings stay in your own CLI config, never in this repo.

## Quick start

1. Clone and install the dev tools:

   ```bash
   git clone https://github.com/johnamcruz/futures-trading-harness
   cd futures-trading-harness
   npm install
   ```

2. Install the harness into your CLI(s). `--entry` is the built entry point of
   the broker server you use (build it from that server's own repo). Add
   `--dry-run` first to see the plan without writing anything:

   ```bash
   node scripts/install.js --target claude,codex,qwen,opencode --entry /abs/path/to/broker-server/entry.js --dry-run
   node scripts/install.js --target claude --entry /abs/path/to/broker-server/entry.js
   ```

   The installer prints the remaining native commands for each CLI (plugin
   install, MCP registration). Details per CLI: [docs/OPERATING.md](docs/OPERATING.md#setup).

3. Configure the broker. `mcp-configs/brokers.json` names the broker servers
   and the default one; override or add brokers in
   `~/.futures-trading-harness/brokers.json`, or pick one with `FTH_BROKER`.
   Put the server's credentials in `~/.futures-trading-harness/.env`, never in
   the repo:

   ```bash
   mkdir -p ~/.futures-trading-harness
   cp .env.example ~/.futures-trading-harness/.env && chmod 600 ~/.futures-trading-harness/.env
   node scripts/check-broker-mcp.js -- <the broker server command>   # checks a server against the interface
   ```

   See [mcp-configs/README.md](mcp-configs/README.md).

4. Check the setup. This is the full regression (tests, lint, generated files,
   strategies, secrets) and needs no broker:

   ```bash
   npm run verify
   ```

5. Run a replay. A replay never touches a real account: the replay broker
   server serves your own historical bars (getting the server and the bar data:
   [docs/OPERATING.md](docs/OPERATING.md#replay) and
   [docs/BACKTESTING.md](docs/BACKTESTING.md)). Copy the example config, set the
   replay broker, window, `runId` and `workDir`, list the decision times, then
   run:

   ```bash
   cp mcp-configs/replay.example.json replay.json
   node scripts/replay.js points --config replay.json    # the decision times, nothing run
   node scripts/replay.js run --config replay.json       # run, or resume after the last decision time done
   node scripts/replay.js report <run home>/replay/<runId>
   ```

6. Run the training preflight before a learning replay. It checks that the
   run is set up correctly and prints one PASS, FAIL, WARN or N/A line per
   check (a FAIL means `replay.js run` would refuse to start):

   ```bash
   node scripts/training-preflight.js --config replay.json --bars MNQ=<1m bars file>
   ```

7. Go on: [Common tasks](#common-tasks), then [docs/TRAINING.md](docs/TRAINING.md)
   for the training order and [docs/LIVE-DRY-RUN.md](docs/LIVE-DRY-RUN.md) before any live money.

## Common tasks

| Task | Command | Read |
|---|---|---|
| Trade in replay | `node scripts/replay.js run --config replay.json` | [docs/OPERATING.md](docs/OPERATING.md#replay) |
| Train stage 1 (learn to trade) and stage 2 (pass prop) | `"stage": 1` or `2` in the replay config, then `replay.js run`; `node scripts/train-loop.js plan\|run\|status --config <loop.json>` | [docs/TRAINING.md](docs/TRAINING.md) |
| Skill usage of a run | `node scripts/skill-usage.js <run dir>` | [docs/TRAINING.md](docs/TRAINING.md) |
| Scorecard of a run (each decision against the priority order) | `node scripts/replay.js scorecard <run dir>` | [docs/TRAINING.md](docs/TRAINING.md) |
| 30-day Monte Carlo (printed at the end of a stage-2 run) | `node scripts/replay.js report <run dir>` | [docs/TRAINING.md](docs/TRAINING.md#5-stage-2-pass-prop) |
| A/B compare two runs | `node scripts/ab-compare.js <runA home> <runB home>` | [docs/AB-COMPARE.md](docs/AB-COMPARE.md) |
| Judge a candidate change against its baseline (a report: a blow added or risk raised rejects it) | `node scripts/lesson-accept.js --base <run> --cand <run> --window <from>..<to> --account <name>` | [docs/TRAINING.md](docs/TRAINING.md) |
| Audit a run's reads | `node scripts/read-audit.js --run <run>` | [docs/TRAINING.md](docs/TRAINING.md) |
| Context quiz (questions on the agreed rules, with trap answers) | `node scripts/context-quiz.js run --config <runner config> --out <dir>` | [docs/TRAINING.md](docs/TRAINING.md) |
| Goal regression (tier 2, and the local real-data run) | `npm run goal:full`, `npm run goal:real` | [docs/TRAINING.md](docs/TRAINING.md) |
| Backtest a strategy on bar files | `node scripts/backtest.js --config <backtest.json>` | [docs/BACKTESTING.md](docs/BACKTESTING.md) |
| Check each CLI headless | `node scripts/check-headless.js` | [docs/OPERATING.md](docs/OPERATING.md#setup) |
| Live dry run (preflight, then the runner) | `node scripts/preflight.js --config ~/autotrader.json`, then `node scripts/autotrader.js --config ~/autotrader.json --dry-run` | [docs/LIVE-DRY-RUN.md](docs/LIVE-DRY-RUN.md) |
| Add a strategy | copy `strategies/_template/` | [CONTRIBUTING.md](CONTRIBUTING.md) |
| Regenerate the CLI adapters after editing agents, skills, commands or rules | `node scripts/sync-harness.js` | [CLAUDE.md](CLAUDE.md) |

## Safety

- **The order gate fails closed.** It runs as a hook and in the MCP gateway
  (the gateway is authoritative). An order that breaks a strategy, session,
  size or account rule is refused, and if the gate cannot decide, it refuses.
  It cannot be turned off in autonomous mode.
- **Exits are never held.** The gate refuses entries that break a rule, never a close or a
  stop that reduces risk.
- **Live trading needs explicit setup.** Start in replay and paper mode, run
  the live preflight, and follow [docs/LIVE-DRY-RUN.md](docs/LIVE-DRY-RUN.md).
  One runner trades a broker account at a time.
- **Credentials never get committed.** They live in
  `~/.futures-trading-harness/.env`. `npm run check:secrets` (also in CI) fails
  on any env file or credential in tracked files, and `npm run hooks:install`
  adds a pre-commit check.

## Repository layout

| Folder | What is in it |
|---|---|
| `agents/` | Canonical roles (analysts, risk manager, the one order-writing executor, reviewer) |
| `skills/` | Know-how and workflows, one `SKILL.md` each |
| `commands/` | Thin shims that start a skill |
| `rules/` | Always-on rules |
| `hooks/` | Hook definitions, including the order gate |
| `strategies/` | Strategies as `STRATEGY.md` documents |
| `accounts/` | Prop account profiles and rulebooks, as documents |
| `mcp-configs/` | Broker links and example configs |
| `scripts/` | CLIs, hooks and `scripts/lib/` (the tested logic) |
| `workspace/`, `qwen-extension/`, `.codex/` | Generated adapters; never edit by hand |
| `docs/` | Design, training, broker interface and runbooks |
| `tests/` | `node:test` unit, wiring and end-to-end tests |

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) and [CLAUDE.md](CLAUDE.md) (the
architecture rules). Before any pull request, run `npm run verify` and get an
adversarial review of the whole diff from someone other than its author. The
pull request says what was run and what the review found.

## License

MIT. See [LICENSE](LICENSE).
