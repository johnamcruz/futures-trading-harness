---
name: trade-session
description: Use when running one trading cycle - /trade-session, an autonomous run's cycle, or plan-only (paper).
---

# Trade Session

One decision cycle for a symbol (default MNQ). In autonomous mode a cycle
starts after every closed bar of the configured timeframe (1 or 3 minutes),
so finish well inside one bar. Run it again for the next cycle; never loop
inside one run.

## When to Use

- The user asks to trade, or the autonomous runner starts a cycle.
- Plan-only mode (`paper`, `plan only`, or trading disabled): stop after the verdict.
  The `paper` tag on a journal entry does not stop an order; only
  `FTH_PAPER=1` (or trading disabled on the server) makes the gate refuse live
  entries. In plan-only mode never call an order tool.

## How It Works

### 0. Load the skills

Before any decision, load `trade-session` (this skill),
`multi-timeframe-analysis` and `trade-lifecycle` with the skill tool (a
rules entry: `strategy-library`, `strategy-scan`, `strategy-gate-checks`
too). The order gate refuses an entry until each is loaded (an errored load doesn't
count); one already in your prompt counts: don't reload it (no skill tool:
skill_lookup). Load `trader-process`
too: its checklist is the order you decide in. Load `htf-to-ltf` every cycle as
well: the side rule (the bias: 4h + 1h) and the alignment labels. Load
`confluence-counting` every cycle too: the count. Load the others
as a step names them.

### 1. State first

- `get_server_config`. Trading disabled → plan-only mode. The harness
  records its `maxOrderSize`: the gate refuses any entry until it has, and
  any entry over it (exits and stops are never held back by it).
- **Know the account before deciding anything**: balance, today's realized
  P&L and room to the daily limits, open positions, working orders, and, if a
  prop attempt is running, its floor, cushion, progress to the target,
  sessions left, and size budget. The autonomous prompt states the balance,
  positions, working orders, and any attempt's numbers (as read just before
  the run); it does not carry today's P&L or the room to the daily limit, so
  read `get_account_snapshot` (`remainingBeforeLimit`) every cycle that may
  enter, and the harness tool `combine_status` for an attempt. Every
  decision below (take, skip, size, manage, stand down) is made with these
  numbers.
- **A position is open**: manage it by `manage-position` (in the prompt);
  then end.
- **Fresh data or no decision**: the last closed bar in the bars file must be
  no older than one bar of its timeframe (plus a minute) at the cycle's time,
  and the file's timeframe must be the one you are trading (a scan of 1m bars
  says nothing about a 3m strategy). Stale or mismatched bars → manage open
  positions only, journal a note, end. On interactive use, check the contract
  is the front month (`search_contracts` / the roll guidance in
  `contract-roll`) before planning.
- **Flat with working orders**: the `leftover-orders` skill.
- **Flat, with an earlier entry today that has no review** (it closed or was
  cancelled between cycles): the runner reviews it next bar.
  The order gate refuses the next entry until every entry is reviewed.
- Daily stop or loss-streak cooldown in risk-manager phase 1, the prompt, or the journal → report and end.
  The gate also refuses entries after `FTH_MAX_ENTRIES_PER_DAY` (default 6)
  entries in a day; at the cap, manage and end.
- **A tool fails** (timeout, 429, 5xx, an empty reply): retry a read once
  after a few seconds; never retry an order call blindly. After a failed or
  timed-out order call, read `list_open_orders` and `get_account_snapshot`
  first: the order may have reached the exchange. `get_bars` allows 50
  requests per 30 s across all agents: use the bars file, don't refetch. If
  account state can't be read, place nothing new; report and end.
- **Bars, interactively** (no runner bars file): the harness tool
  `bars_fetch` (`{"symbol": "<SYMBOL>", "timeframe": <3 or 1>, "record": true}`)
  writes the runner's default count of closed bars to
  `<FTH_HOME>/bars-scratch/<SYMBOL>-<tf>m.json` (this harness home's own;
  use the path it returns) and records the multi-timeframe read for the gate
  (the `bar-briefing` skill). Never paste a long `get_bars` reply into a file.

### 2. Parallel read

**Every cycle, first:** the bar briefing (`bar_briefing {"symbol": "<SYMBOL>"}`,
the `bar-briefing` skill): this bar's analysis by timeframe, computed once by
the runner (the multi-timeframe read with the alignment per side, the trend
rule, the setups to check, the snapshot's levels, VWAP,
participation and liquidity, the session window), each part with its version
and how long it holds. Read it once per role and reuse it: no role re-runs
`market_snapshot`, `mtf_read` or `strategies_scan` for what it holds. Without a current briefing (interactively, or when the tool says none or old), the multi-timeframe read on the bars file
(`mtf_read` with the bars file, the `timeframe-sources` skill). **The trend rule is enforced (never counter):** no entry against a
trending 4h or 1h, any setup, whatever CHoCH; both ranging, none against
the 15m (in an attempt the side rule, `htf-to-ltf`). In autonomous runs the
prompt states the recorded rule; interactively, `bars_fetch` with `record`
(or `mtf_read` with `record` and `symbol`) records it (the gate refuses
entries unless the recorded bar closed less than 15 minutes ago: fetch
fresh bars, re-recording an old file doesn't help). Put the read for the side in the plan entry. A policy's
ceiling is never an order.

**The trigger is checked too.** A composed entry's is this bar's compose
record (`trade-lifecycle`). A rules strategy's (none active): the scan's
`candidate` on that side, on a bar that closed at most 3 bars of its own
timeframe ago and never more than 45 minutes ago (3 min on 1m, 9 min on 3m), per the
signal record (interactively, `strategies_scan` with `record: true`); enter
only on the strategy that fired.

**Lean cycle** (the prompt says "lean"): the `lean-cycle` skill.

**Full cycle** (default): read the `role-round` skill (the roles, their
reports, `[roles-ran]`; an analyst on its own timeframe: `runner-lanes`).

### 3. Head-trader synthesis (you)

Decide top-down in the `trader-process` skill's order (HTF, context,
location, setup, confluence, entry, risk, decision, management) and write
its PLAN block before your result line; the checks below fill its lines.
It orders the thinking and adds no filter.

Above its PLAN, the READ block: an expert flow trader's read of what the
PLAN lacks (structure, levels and risk are PLAN lines 1, 3 and 7; the
decision is line 8). Each line cites what the briefing prints, or
`unknown`; present tense, never a forecast.

```text
READ:
Day: <directional up|directional down|mixed up|mixed down|rotational|too early|unknown>, <its printed numbers>, opening type if printed; Market state class <class>, <matches|differs>; held|dropped: <change>
At level: <flow value, its bar, against price | unknown>
Lean: <long|short|none> inside bias <side>, <why>
unknown: <what the briefing does not show | none>
```

Day is your own read of the day from `Day so far`, in its printed word
(`day-context`). The `Market state` line is evidence for the Day read only,
not the answer; say when its class differs. A differing Day is recorded and
acted on by nothing: no table row, no abstention (a printed pullback inside
`trend-up` or `trend-down` with a `rotational` Day so far is expected, and
the class stays the printed one). It never replaces the printed class in STATE and changes no
row of the table below. At level: the broker's values at the level in
play, against price (`flow-reading`); never a trigger or a veto. Lean is
toward the setup, never the decision: `compose_check` and PLAN line 8
decide, inside the 4h/1h bias; never counter.
Your last cycles may show today's last READ Day (`day <word>`): a past conclusion, never a fact. Check `Day so far` now; keep it only while that printed word holds, and end the Day line with `held` or `dropped: <the printed change>`; no prior read: omit the mark.
Bias `<side> only`: `inside bias <side>` or none. `no side`/`no side yet`: `Lean: none inside bias none, <fact>`. The Trend rule says what may enter.

Last line of the PLAN block, every PLAN, an open trade's too: the frames
are your own read from the bars and facts, not the labels copied (a label
its last break or candle contradicts can be a `transition`,
`trend-vs-range`); the class is the `Market state` line's; read it first,
write it last; it is recorded; no code decides from it:
`STATE: 4h <f> | 1h <f> | 15m <f> | frames <agree|disagree> | class <c> | cites <names>`,
`<f>` is `up`, `down`, `range`, `transition` or `unknown`; `<c>`, the
market now at this candle, is `trend-up`, `trend-down`, `chop` or
`unclear`, the one the `Market state` line prints; `<names>`, the facts it rests on, comma list, from `4h-trend`,
`1h-trend`, `15m-trend`, `trend-rule`, `regime`, `day-type`, `day-so-far`,
`pullback`, `1h-break`, `15m-break`, `3m-break`; `none` when none supports
it. No other words.

A `Pullback` line printed: your PLAN's `4 Setup` line is the read chain:
side; 15m pullback; 15m turn (strong CISD, BOS, CHoCH back or reaction at the level; a weak
CISD is no turn); 3m (BOS or
CISD, near value or not); verdict (strong setup: enter, watch or wait)
(`pullback-vs-reversal`). The setup is the 15m turn: a live strong 15m CISD, a
15m BOS, a 15m CHoCH back or a 15m reaction at the level, the side's way; a live strong 15m
CISD on the CISD line is the turn even when the last 15m candle line shows
no pattern; a 15m BOS far past
value (no 3m BOS or CISD near it): late, not an entry. Close to the level
is the read: `long; 15m pullback to 21500.00 (stopped at 21502.25, no
touch); 15m turn: rejected the RTH VWAP up, long-wick; 3m: CISD up, near
value; strong setup: enter`: no exact touch, no named candle: no wait;
a 15m rejection of the RTH VWAP or a 15m swing inside the zone (within
about 0.25 × the 15m ATR of the broken level) is the reaction.

**Flow in the decision** (`flow-reading`): the plan entry says how the
volume analyst's `Flow:` line supports or contradicts the proposed trade, in
the skill's categories (the value, its bar, what it says, against price and
structure). Its vote and weight: `confluence-counting`. A measurement the report
lists as `unknown` or unreliable stays `unknown`, said in the plan entry.

**The decision follows your STATE read** (the head trader's own, the last
line of its PLAN; taught: the gate and `compose_check` do not read it):

- Write the class the `Market state` line prints after `class`; your own
  4h/1h/15m reads stay in STATE. No other row, picture or frame read
  changes it. When your frames differ, say why in the PLAN. Your 15m
  `range` or `transition` is a frame read: it feeds the setup, not the
  class.

| class printed | action |
|---|---|
| `trend-up`, `trend-down` | setups the side's way (what the line prints picks the setup, below) |
| `chop` | sit out |
| `unclear` | no trend trade, never counter |

Under a trend class, the setup by what the line prints (a pullback
printed first; else its state word):

- A pullback their way (`pullback (long leg` with `trend-up`, `short leg`
  with down, or "15m up: a pullback in the 15m trend", down the mirror):
  wait for the 15m turn (a live strong 15m CISD, a 15m BOS, a 15m CHoCH
  back or a 15m reaction at the level); enter on the first 3m BOS or CISD
  the side's way near value (a 3m CISD is the entry as a 3m BOS is, even
  after a 3m CHoCH against; `pullback-vs-reversal` steps 4-7). Small
  overlapping candles inside a printed pullback are a pause, not chop; the
  class stays the line's.
- `forming`: no setup yet: wait for the first RTH 3m break.
- `range`: setups at the range edge or on a breakout, the side's way
  only, a range day too; a range is not chop.
- `trend`, their way: setups the side's way. `in the up leg` (down the
  mirror) the same.
- `transition`, their way: wait for the first 3m break the side's way.

Chop ends when the line's state word is no longer `chop` (code's rule:
a displaced 3m break or a displaced 3m CISD, a displaced close beyond
the IB (complete at 10:30), or the protected level broken with
displacement). The trend and chop definitions, for reference only:
`trend-vs-range`.

- A take: `class` on its side (`trend-up` long, `trend-down` short), your
  4h and 1h per entry rule (`htf-to-ltf`).
- `compose_check` still runs first (its record is the evidence the pass is
  scored on). Then `chop`, `unclear`, or a trend class your 4h and 1h
  don't allow (`trend-down`, 4h and 1h `range`) → pass, naming that
  read (your step 8, not a decisive against).

- **The priority order** (the `strategy-library` skill, "The priority order"):
  the rule for every setup, a policy ceiling too. Apply its steps in order.
- **Compose first** (`confluence-counting`): the side rule's side, the
  setup (15m) at a key level closed → `compose_check`, never your own
  R:R. OK → take: in a prop attempt the full ceiling size; pass only on a
  decisive against, or your own STATE read off the setup's side (above).
  Not in a prop attempt: the `position-sizing` skill.
- **Every decision**: read the `setup-judgment` and `day-context` skills;
  before an entry, `trade-plan` too (the order gate refuses an entry until
  `setup-judgment` and `trade-plan` were read). An open trade: `manage-position`.
- No setup (no candidate, no `compose_check` OK), a failed skip rule, or an event within 15 minutes
  → **no trade**: journal a short `note` with the reason
  and what would change it, and end.
- Runner runs the entry (prompt says): OK → `planned`, skip 4-6.

### 4. Plan

The `trade-plan` skill: the plan entry, the exit, ticks, and `order_plan`.

### 5. Verdict

`risk-manager` phase 2 with the plan. `VETO` → journal a note, end. In
plan-only mode, report the plan and verdict and end. Its report ends with a
`FACTS:` line (the briefing facts its verdict rests on); hand it on with the
verdict line, unchanged.

### 6. Execute

On `APPROVE`, hand the plan and verdict line to `trade-executor`. If the order
gate, the MCP gateway, or the server blocks it, report the block and end.
Never retry around a block.

After placing: the `entry-outcome` skill.

### 7. Report

Decision, plan, verdict, execution result, protective stop status, and what
to watch next. After the position closes, run trade-review.

## Examples

```text
READ:
Day: directional up, efficiency 0.82, RTH VWAP crosses 1; Market state class trend-up, matches
At level: net buying 310 on the 10:03 bar, price up with it
Lean: long inside bias long, the pullback held prior VAH
unknown: no per-price volume
```

```text
Cycle 10:21 ET MNQ: flat. Structure long (high), trend long (medium), volume
long (rel-vol 1.6x), no events until 14:00. compose_check long OK. Plan (numbers
from the record): limit long 21540.25, stop 21512.50 (111 ticks = $55.50),
target trail (the 2R mark 21595.75, 222 ticks, arms it), 1 MNQ.
Verdict APPROVE. Executed with stop and target brackets, stop working.
```
