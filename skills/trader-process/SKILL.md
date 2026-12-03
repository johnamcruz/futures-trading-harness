---
name: trader-process
description: Top-down trade thinking (HTF first) and its PLAN block. It adds no filter; a valid setup is the trade. Every cycle.
---

# Trader Process

## When to Use

- Each cycle; each role for its steps.

## How It Works

It adds no filter and no veto:

- **A valid setup is the trade** (`confluence-counting`); only a
  decisive against, the head trader's own STATE read off the setup's
  side (step 8), the hard steps and the gate's end a plan early.
- **A setup is a combination of reads** you state, step by step, and
  `compose_check` verifies (`trade-lifecycle`); no one read makes a trade.
- **Management always runs.** Managing and exiting a position, and the
  end-of-day flatten, go ahead whatever steps 1-8 say; no window or wait
  blocks an exit or a risk reduction.
- **`unknown`, never invented.** A value the briefing or a report doesn't
  give is `unknown` (or `unavailable`); never estimate one.

### The steps

1. **HTF.** The bias (4h + 1h) sets the side (the side rule,
   `htf-to-ltf`); never counter.
   Read: `trend-vs-range`, `htf-to-ltf`.
2. **Context.** Window, news, regime, account (phase 1's Budget,
   Attempt).
3. **Location.** Price vs VWAP, value, nearest levels, sweeps.
   Read: `levels-and-reactions`, `breakout-vs-fakeout`.
4. **Setup.** The setup reads (`trade-lifecycle`), on the side rule's
   side (`htf-to-ltf`).
   Read: `pullback-vs-reversal`, `cisd`; setups: `rejection`, `breakout`, `fair-value-gaps`.
5. **Confluence.** The six categories of `confluence-counting`.
6. **Entry.** The setup is the entry, on the next 3m bar; no
   confirming close or 3m turn to wait for (unless a `Pullback` line is printed: `pullback-vs-reversal`) → `compose_check` now.
   Read: `candle-reading`, `momentum-and-volume`.
7. **Risk.** Stop (`invalidation`) and target (`take-profit`) reads,
   size; R:R: the compose record's, never yours.
8. **Decision.** Compose OK → take (a prop attempt: the full
   size; else step 5 sizes it); refused → pass. The head trader alone:
   its own STATE read, the last line of its PLAN, off the setup's side →
   pass (`trade-session`, step 3). One reason.
9. **Management.** What invalidates the trade; its exit
   (`manage-position`). Never loosen the stop. Read: `invalidation`.

### Roles

| Role | Steps |
|---|---|
| market-structure-analyst | 1, 3, 4 |
| trend-momentum-analyst | 1, 4 |
| volume-liquidity-analyst | 3, 5 |
| news-calendar-analyst | 2 (news) |
| risk-manager | 2, 5, 7, 8 (phase 2) |
| head trader | the READ, the whole PLAN |

The three market analysts never write step 2: a cached report would carry
a stale window. In a cached report, take this bar's 3m facts from the
briefing. Phase 2 writes line 2 fresh from this cycle's briefing; phase 1
writes no PLAN line.

### The read

Before a setup the head trader writes an expert flow trader's read: a READ
block above its PLAN, one line per step, in this order. Each cites what the
briefing prints, or `unknown`. Present tense, never a forecast.

```text
READ:
Structure: <4h, 1h, 15m, 3m trends, last BOS or CHoCH>
Levels: <Level state words, session and prior POC/VAH/VAL, vwap>
Day: <balanced|directional|unknown>, <facts>; Market state says <class>, <agrees|disagrees>
Flow: <value, its bar, against price | unknown>
Together: <take|wait|pass> inside bias <side>, <the read>
Risk: <stop, room, size>
unknown: <what the briefing does not show | none>
```

The Day line is your own read from `Day so far` (`day-context`); the
`Market state` line is evidence, not the answer; say when it differs. Flow
is never a trigger or a veto (`flow-reading`). Together stays inside the
4h/1h bias; never counter.

### The PLAN block

Your reasoning, not a claim list. If your role's instructions give a
fact-claim line, state facts only there, in its forms. Fields are the
briefing's (`m3`, `m15`, `h1`): on your own timeframe's briefing `m3` is
its `bar`; `rule`, `vwap`, `location` are the runner's; `nearestLiquidity`,
the briefing's of the lane trading.

```text
PLAN:
1 HTF: 4h <h1.h4.trend>, 1h <h1.h1.trend>, 15m <m15.frame.trend>, bias <long|short|neutral>, rule <m3.trendRule>
2 Context: window <m3.window>, entries <m3.windowEntries>, news <clear|blackout: m3.news.inBlackout>, regime <m3.regime.primary>, account <phase 1 Budget, Attempt>
3 Location: vwap <m3.vwap.side>, value <m3.location.priorValue>, nearest <m3.nearestLiquidity>
4 Setup: <side, the setup reads | none>
5 Confluence: for <n>, against <n>, neutral <n>: <the six categories, each for|against|neutral>
6 Entry: <the entry reads | none>
7 Risk: stop <ticks>, target <R> (compose_check), size <n>, ahead <level R|none>
8 Decision: <take|pass> - <full|the failed step>, <one main reason>
9 Manage: <flat | invalidation, exit>
STATE: 4h <f> | 1h <f> | 15m <f> | frames <agree|disagree> | class <c> | cites <names>
```

No level ahead (a null `inTheWay`) with a stop is `none`, not
`unknown`. The cycle result's reason is line 8's. The STATE line is the head trader's, the
last line of its PLAN, the same every cycle (`trade-session`, step 3 has its words).

Scorecard failures, by step: wrong-side entry 1, 4; bad size 7; early
close 9; excessive abstention 8 (a pass on the head trader's own STATE
read after an OK compose_check, named in its reason: unchecked, judged by
hand); wrong stated reason the false line's; risk-rule rejection 2, 7.

## Examples

```text
READ:
Structure: 4h up, 1h up, 15m up; 3m last BOS up at 21500.00
Levels: prior VAH 21512.00 held; vwap above, value above
Day: directional, efficiency 0.41, net up 1.6 ATR; Market state says trend-up, agrees
Flow: net buying 310 on the 10:03 bar, price up with it
Together: take inside bias long, the pullback held the level
Risk: stop 111 ticks, room 1.2R, size 1
unknown: no per-price volume
```

```text
PLAN:
1 HTF: 4h up, 1h up, 15m up, bias long, rule LONG allowed (prevailing 4h up)
2 Context: window opening drive, entries allowed, news clear, regime range, account unknown
3 Location: vwap above, value above, nearest prior RTH high above
4 Setup: long, 15m rejected prior vah up
5 Confluence: for 4, against 0, neutral 2: structure for, location for, liquidity neutral, trigger for, participation neutral, context for
6 Entry: 3m close top, 3m momentum up
7 Risk: stop 111 ticks, target 2.08R (compose_check), size 1, ahead prior RTH high 1.2R
8 Decision: take - full, compose_check OK
9 Manage: flat
STATE: 4h up | 1h up | 15m transition | frames disagree | class trend-up | cites 15m-break, 3m-break, pullback
```
