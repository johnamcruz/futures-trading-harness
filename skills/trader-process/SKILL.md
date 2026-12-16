---
name: trader-process
description: The entry filter (narrative, level, flow there; the first No ends it), the steps and the PLAN block. Every cycle.
---

# Trader Process

## When to Use

- Each cycle.

## How It Works

**The entry filter**, before every entry, in order; the first No ends
it (no trade; the next level comes):

- **Narrative**: the 4h/1h side (never counter), the Day, the pre-open
  hypothesis held or changed (`day-context`)? No: no direction.
- **Level**: price at a marked level (`premarket`'s, one the hypothesis
  made tradable, else the mapped ones)? No: between levels, observe.
- **Flow there**: a signal (`flow-reading`)? None, weak or unknown: no.

Then price confirms (`trade-session` step 3); step 8 decides.

- **Management always runs.** Managing and exiting a position, and the
  end-of-day flatten, go ahead whatever the filter or steps 1-8 say; no window or wait
  blocks an exit or a risk reduction.
- **`unknown`, never invented.** A value the briefing or a report doesn't
  give is `unknown` (or `unavailable`); quote it as printed, never invent or estimate one (an R, a slope, a tag); arithmetic the skills prescribe on printed numbers stays.

### The steps

1. **HTF.** The bias (4h + 1h) sets the side (the side rule,
   `htf-to-ltf`); never counter.
   Read: `trend-vs-range`, `htf-to-ltf`.
2. **Context.** Window, news, regime, account (phase 1's Budget,
   Attempt).
3. **Location.** The marked level (filter 2); VWAP, value, sweeps.
   Read: `levels-and-reactions`, `breakout-vs-fakeout`.
4. **Setup.** The signal (filter 3); compose's setup forms (`trade-lifecycle`'s `reads`; price action: context).
   Read: `pullback-vs-reversal`, `cisd`, `rejection`, `breakout`, `fair-value-gaps`.
5. **Confluence.** The six categories of `confluence-counting`: size.
6. **Entry.** The earliest price evidence the signal's way (`flow-reading`
   step 7) → `compose_check` now; never a later BOS, CHoCH or CISD.
   Read: `candle-reading`, `momentum-and-volume`.
7. **Risk.** Stop (`invalidation`) and target (`take-profit`) reads,
   size; R:R: the compose record's, never yours.
8. **Decision.** Filter passed, compose OK → take (a prop attempt: the full
   size; else step 5 sizes it); a filter No or refused → pass. The head trader alone:
   its STATE read off the setup's side → pass (`trade-session`, step 3).
   One reason.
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
| head trader | the PLAN, and READ (`trade-session`) |

The three market analysts never write step 2: a cached report would carry
a stale window. In a cached report, take this bar's 3m facts from the
briefing. Phase 2 writes line 2 fresh from this cycle's briefing; phase 1
writes no PLAN line.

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
4 Setup: <side, flow signal; setup forms | none>
5 Confluence: for <n>, against <n>, neutral <n>: <each category for|against|neutral>
6 Entry: <entry forms | none>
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
PLAN:
1 HTF: 4h up, 1h up, 15m up, bias long, rule LONG allowed (prevailing 4h up)
2 Context: window opening drive, entries allowed, news clear, regime range
3 Location: vwap above, value above, nearest prior RTH high above
4 Setup: long, sellers absorbed; 15m rejected prior vah up
5 Confluence: for 4, against 0, neutral 2: structure for, location for, liquidity neutral, trigger for, participation neutral, context for
6 Entry: 3m close top, 3m momentum up
7 Risk: stop 111 ticks, target 2.08R (compose_check), size 1, ahead prior RTH high 1.2R
8 Decision: take - full, compose_check OK
9 Manage: flat
STATE: 4h up | 1h up | 15m transition | frames disagree | class trend-up | cites 15m-break, 3m-break, pullback
```
