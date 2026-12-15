---
name: level_flow
description: Level break or rejection on the 15m confirmed by the broker's order flow - a 15m candle rejects or breaks a printed level on the entry rule's side and a strong flow family (trade imbalance, CVD, stacked runs) backs it, 09:36-15:42 ET, RTH within the gate's entry hours; disabled until the owner activates it; trade_lifecycle cites it then, at market, its stop beyond the candle, 2R.
version: 1
status: disabled              # inert (no scan, no prompt) until the owner activates it: one change, list it in prop_portfolio and set it active together (the training preflight refuses a listed component that is not an active cited setup)
instruments: [MNQ]            # MNQ covers a selected NQ, as any rules strategy; the broker's MNQ bars carry NQ's flow (its words)
timeframe: 3m                 # the policy's bar size (prop_portfolio trades 3m); the level event is read on the completed 15m candle
sessions: [ny]                # the scan's session; the decision window is the minute_et rules below
signal: rules
rules:                        # field(...): the broker's described bar fields (see Data); a missing or null field makes its condition false, so unknown flow never confirms
  long:
    - chain_side > 0                          # the side the shipped entry rule allows is long (chain-side.js: the 4h and 1h, never counter)
    - minute_et >= 576                        # the bar opened 09:36 ET or later
    - minute_et <= 939                        # and by 15:39 ET: the last candle it reads is 15:15-15:30, the last closing before the gate's 15:45 no-entry window
    - any:                                    # this bar closes a 15m candle: the completed candle is not the previous one yet
        - htfd_open(15) > htf_open(15)        # (on the next four bars both name the same candle, so the setup fires once;
        - htfd_open(15) < htf_open(15)        #  two candles opening at the same price give no fire, never a second one)
    - any:                                    # the level event on the completed 15m candle
        - any:                                # a rejection: traded below the level, closed back above it
            - htfd_rejected(15, prior_vah) > 0
            - htfd_rejected(15, prior_poc) > 0
            - htfd_rejected(15, prior_val) > 0
            - htfd_rejected(15, session_poc) > 0
            - htfd_rejected(15, session_val) > 0
            - htfd_rejected(15, vwap_rth) > 0
        - any:                                # a break with acceptance: closed above it with most of the body above
            - htfd_broke(15, prior_high) > 0
            - htfd_broke(15, prior_vah) > 0
            - htfd_broke(15, overnight_high) > 0
            - htfd_broke(15, ib_high) > 0
    - any:                                    # at least one strong flow family confirms the side
        - field("flow.windows.5.ofiTrade") >= 0.15            # 1 trade imbalance over the 15m candle (the last 5 bars)
        - field("flow.rthCvd") > field("flow.rthCvd")[10]     # 2 the regular-session running value rose over the last two 15m candles
        - field("flow.stackedBuy") >= 3                       # 3 a stacked buy run of 3 or more on the candle's last bar
    - field("flow.windows.5.ofiTrade") > -0.15                # the candle's trade imbalance is not decisively against (unknown: no fire)
  short:
    - chain_side < 0
    - minute_et >= 576
    - minute_et <= 939
    - any:
        - htfd_open(15) > htf_open(15)
        - htfd_open(15) < htf_open(15)
    - any:
        - any:                                # a rejection: traded above the level, closed back below it
            - htfd_rejected(15, prior_val) < 0
            - htfd_rejected(15, prior_poc) < 0
            - htfd_rejected(15, prior_vah) < 0
            - htfd_rejected(15, session_poc) < 0
            - htfd_rejected(15, session_vah) < 0
            - htfd_rejected(15, vwap_rth) < 0
        - any:                                # a break with acceptance: closed below it with most of the body below
            - htfd_broke(15, prior_low) < 0
            - htfd_broke(15, prior_val) < 0
            - htfd_broke(15, overnight_low) < 0
            - htfd_broke(15, ib_low) < 0
    - any:
        - field("flow.windows.5.ofiTrade") <= -0.15
        - field("flow.rthCvd") < field("flow.rthCvd")[10]
        - field("flow.stackedSell") >= 3
    - field("flow.windows.5.ofiTrade") < 0.15
exit:
  target_r: 2                 # the 2R mark a cited setup must carry; under prop_portfolio the rulebook's exit trails past it
risk:
  stop:
    long: close - htfd_low(15) + 0.25    # one tick (MNQ, NQ: 0.25) beyond the 15m candle's low: the rejection's wick or the break candle's low
    short: htfd_high(15) - close + 0.25
  stop_min: 3                 # at least 3.00 points (12 ticks): a closer stop is widened to it
  min_rr: 2
  max_risk_usd: 300           # the composed trade's cap, the same as trade_lifecycle's
source: the owner's playbook (2026-12-05, "a strategy that enters when a breakout or rejection of a level is confirmed by imbalance or CVD, footprint or other order-flow"); the field meanings are the broker's words (docs/BROKER-MCP-INTERFACE.md, get_server_config barFields); thresholds are hypotheses, untested
---

# Strategy: Level Flow (`level_flow`)

A printed level, a 15m candle that rejects it or breaks it with
acceptance on the entry rule's side (the 4h and 1h), and order flow at
that candle that backs the side. Present tense only: what the bars show
now at the level. It is a setup the trade lifecycle cites, never a trade
of its own: the head trader weighs it through the whole top-down flow and
composes it with `compose_check`; code takes its entry, stop and target
from here.

## When to Use

- The bar briefing's Setups line lists `level_flow long|short` (the scan
  fired on the bar that closed the 15m candle).
- You weigh it as any setup (`trade-lifecycle`, `confluence-counting`):
  take it, or pass on a decisive reason (Skip when, below).
- Status `disabled`, listed by no policy: the scan skips it, so it is in
  no briefing and nothing cites it. Activation is one change, the owner's:
  list it in `prop_portfolio` and set it `active` together; then a
  `trade_lifecycle` record cites it.

## How It Works

### Context filter

- The side is the one the entry rule allows (`chain_side`, `htf-to-ltf`'s
  side rule): each trending 4h or 1h its way, neither against; both
  ranging, the 15m trend and the declared trend its way. Never counter:
  neither side allowed, or a frame not read yet: no setup.
- The class table, the declared-trend rule and every no-entry window
  stand as they are; this setup changes none of them.

### Trigger: the level event

Read on the 15m candle that just completed (the setup frame of the
owner's chain; the earliest price evidence confirms the flow read at the
level). The scan fires once, on the
3m bar that closes that candle.

- **Rejection**: the candle traded through the level and closed back on
  the side's side (`htfd_rejected`): long at the prior VAH, POC or VAL,
  the session POC or VAL, or the RTH VWAP; short at the prior VAL, POC or
  VAH, the session POC or VAH, or the RTH VWAP (`levels-and-reactions`,
  `rejection`, `vwap-volume-profile`).
- **Break with acceptance**: the candle closed beyond the level with most
  of its body beyond (`htfd_broke`): long through the prior high, the
  prior VAH, the overnight high or the IB high; short through the prior
  low, the prior VAL, the overnight low or the IB low (`breakout`,
  `breakout-vs-fakeout`).
- A candle still forming never counts.

### Trigger: the flow confirmation

At least one strong family (1, 2 or 3: the ones in the scan) confirms the
side on that candle, and the candle's trade imbalance is not decisively
against it. Families 4, 5 and 6 are the head's reads: support or caution,
never in the scan. Each family is its
own read with its own confirm, against and unknown; what each measurement
is, and how to read it against price, is `flow-reading` (the one home of
those facts; this table only says which read counts here). A family the
broker does not print, or prints as null, is `unknown`: never guessed,
never worked out from OHLCV, and an unknown family confirms nothing.

| Family | Confirms a rejection | Confirms a break | Against | Unknown | In the scan |
|---|---|---|---|---|---|
| 1. Trade imbalance / delta at the level | the candle's net turns the side's way at the level (`flow.windows.5.ofiTrade` at or beyond 0.15 the side's way) | the break candle's net is the side's way (same field) | the candle's net at or beyond 0.15 the other way: no fire | the window null (any of its bars incomplete): no fire | confirm and against |
| 2. CVD / running delta: participation or divergence | the running value turns the side's way at the level, or diverges (a new extreme it does not back on the other side) | the running value moves with the break (`flow.rthCvd` past its value two candles ago, the side's way) | the running value moving the other way through the break: not backed | null, before the regular open, or across a restart: unknown | confirm (rising or falling) |
| 3. Footprint: stacked runs, absorption and refill, the bar's POC, a high-volume node | a stacked run of 3 or more on the side's side at the level; absorption or refill: aggression the other way into the level with no progress, then the side takes over; the bar's POC or a high-volume node holding at the level | a stacked run of 3 or more the side's way on the break | a stacked run of 3 or more against at the level | null or "unavailable": unknown | confirm (`flow.stackedBuy` / `flow.stackedSell` on the candle's last bar); absorption, refill, the bar's POC and the node are the head's read (refill and per-price cells are not printed: unknown) |
| 4. Quote OFI | a hint only: counts when family 1 or 2 agrees | the same | a hint only, never against alone | null (a minute with no valid book): unknown | not in the scan (it never confirms alone) |
| 5. Book imbalance / depth (optional) | resting size on the side's side where price rejects: a named support | resting size behind the break: a named support | resting size the other way: a named caution, never a veto | `unknown` unless the broker's words describe it; today the broker describes no book field, so it is unknown | not in the scan |
| 6. Large prints | a high share of large prints on the side's side at a level that holds | a high share on the break's side as it holds | a high share the other way at a level that does not move: a candidate for absorption, weigh it | null: unknown | not in the scan (the head's read, from the printed shares) |

The strong families, 1, 2 and 3, are the scan's; 4, 5 and 6 support or
caution in the head's read.
"Against" here means this setup is not confirmed: pass this setup. It
never moves a stop, never sizes a trade and never refuses another setup
(flow against this setup is no veto of another).

While disabled this strategy is inert: no scan, no briefing line, so its
use of flow as a required confirmation reaches no agent. `flow-reading`
today makes the flow signal at a marked level the entry filter's third step; activation adds to it, in
the same change (with its prompt-size approvedGrowth), one sentence: a
cited setup that a level event triggers may require flow to confirm it,
and flow against it then means that setup is not confirmed, never a veto
of another setup.

### Data

- The fields the scan reads are ones the broker puts on its bars:
  `flow.rthCvd`, `flow.stackedBuy` and `flow.stackedSell` have the
  broker's words (`get_server_config`'s `barFields`; the briefing prints
  them on the `Broker bar fields` line).
  `flow.windows.5.ofiTrade` is the trade imbalance over the last 5 bars
  taken together: buyer- minus seller-initiated volume over their sum
  across the 5 bars, -1 to 1 (the broker's 3- and 5-bar windows setting,
  mcp-configs/brokers.json); null unless all 5 bars are complete. The
  window itself has no words, so the briefing shows it only in the scan's
  values beside the setup. On 3m bars
  the 5-bar window is the 15m candle when the scan fires on its last bar.
- When the bar's `flow.complete` is false its values are null: no
  confirmation, no fire.
- Book imbalance is not read here: the live broker describes no book
  field, and the book is the data with the weakest match between live and
  replay. It stays `unknown` until the broker describes it.

### Entry, stop, targets

- Compose it (`compose_check`), one read per step: your bias (the side
  rule's, e.g. `4h up`), where price is (location: the level, e.g. `at
  prior VAH`), the setup `level_flow fired up` (short: `down`), the entry
  read, the stop `stop 15m low <the candle's low>` (short: high), the
  target `target 2r` (the 2R mark that arms the trail, not the exit).
- Code's plan: at market from the candle's close; its own stop one tick
  beyond the 15m candle's extreme (the rejection's wick, or the break
  candle's far end), widened to at least 12 ticks (`stop_min`), and like
  every composed stop refused under compose's floor; the 2R mark arms the
  trail. The brackets are ticks from the fill. Past 2R the rulebook's
  exit trails it (`target_then_trail`).
- Size: the rulebook's (in an attempt `order_plan` translates yours; the
  3-contract floor, the $300 cap); no size fits: skip.
- One position at a time (the policy's rule).

### Skip when

- A strong family (1, 2 or 3) is decisively against at the level: the
  setup is not confirmed.
- Every family is `unknown`: no confirmation (the scan does not fire).
- The day reads chop, rotational or against the side (`trend-vs-range`,
  `confluence-counting`'s decisive reasons, the class table): pass.
- A level the bars have crossed back and forth this session (balance at
  the level): no read, nothing to confirm (`flow-reading`).
- The news, the windows, a refusal from `compose_check`.

### Track record

None: a new setup, untested on any data. The thresholds (0.15, 3)
are hypotheses. An earlier measurement found flow as a mechanical
confirmer did not show an edge (`flow-reading`, Evidence); this setup is
judged only on held-out days, after the owner activates it.

## Examples

```text
Long rejection, MNQ. 4h and 1h up (chain_side long). The prior VAH is 21480.00.
The 15m candle 10:00-10:15 ET: O 21486.00 H 21491.50 L 21476.25 C 21489.75: it
traded 15 ticks below the VAH and closed 39 ticks back above it: rejected up.
On the 3m bar 10:12-10:15 (it closes the candle): flow.windows.5.ofiTrade 0.22
(family 1 confirms, and it is not against), flow.rthCvd 4350 against 3600 ten
bars back (family 2 confirms), flow.stackedBuy 3 (family 3 confirms).
level_flow long fires (large prints, if printed, are the head's read).
Stop 21489.75 - 21476.25 + 0.25 = 13.75 pts = 55 ticks: 21476.00, one tick under
the candle's low ($27.50 an MNQ). Target 2R = 110 ticks = 27.50 pts: 21517.25.
compose_check reads: "4h up", "vwap above", "level_flow fired up",
"3m close top", "stop 15m low 21476.25", "target 2r" (the same forms the
test checks on a real fired bar) -> entry market from 21489.75, stop 55 ticks,
target 110 ticks. 10 MNQ risk $275.00 at the stop.

Short break with acceptance, MNQ. 4h and 1h down. The prior low is 21402.00.
The 15m candle 10:30-10:45 ET: O 21403.50 H 21405.00 L 21390.50 C 21391.75: the
body is 11.75 pts, 10.25 of it below the level: broke down.
On its last 3m bar: flow.windows.5.ofiTrade -0.31 (family 1 confirms),
flow.stackedSell 4 (family 3 confirms). level_flow short fires.
Stop 21405.00 - 21391.75 + 0.25 = 13.50 pts = 54 ticks: 21405.25, one tick above
the candle's high ($27.00 an MNQ). Target 2R = 108 ticks = 27.00 pts: 21364.75.
11 MNQ risk $297.00 at the stop.

No fire, unknown: the same long rejection with flow.complete false on the
closing bar: every flow value is null, nothing confirms, the scan does not fire.

No fire, against: the same long rejection with flow.windows.5.ofiTrade -0.20
and flow.stackedBuy 3: the candle's trade imbalance is decisively against
(family 1), so the setup is not confirmed.

A tight candle: a long rejection candle whose low is 1.75 pts under its close:
2.00 pts, under the 3.00 minimum: the stop is 12 ticks, $6.00 an MNQ.
```
