---
name: levels-and-reactions
description: Trader-process step 3 - which levels sit near price (prior day, overnight, OR/IB, VWAP, value, swings) and how price reacted there. A read, never a veto.
---

# Levels and Reactions

## When to Use

- Trader-process step 3: what is near price and how price behaved there.

## How It Works

A read, never a veto: the count decides (`confluence-counting`). Thresholds are
hypotheses; a missing field is `unknown`.

**Levels**: prior RTH `day.priorRth` high, low, close; overnight
`m3.overnight` high, low;
opening range `m3.today.openingRange` (the first 15 minutes from 09:30 ET;
null until formed); IB `m3.today` ibHigh, ibLow; VWAP `m3.vwap` rth,
session (`m3.vwap.applies`); prior value `day.priorProfile` vah, val, poc;
session value `m3.sessionProfile` vah, val, poc;
15m and 1h `m3.htfLevels` (`brokenAt` null: holds), `m3.untested1hSwings`;
the gamma line's walls, flip and same-day strike;
FVGs `m3.fvgs` (`fair-value-gaps`); round numbers: `round number` in
`m3.nearestLiquidity` (the configured step's multiples nearest price). Never the entry frame's (3m) swings, equal
highs and lows or gaps: they are structure for the stop (`m3.swings`;
(the last 4: `m3.liquidity.swingHighs`, `m3.liquidity.swingLows`);
`invalidation`), not levels.

**Stop liquidity** (stops cluster just beyond obvious levels). Equal
highs/lows: two of the last 12 confirmed swing highs (lows) within 0.1
× ATR(14) of each other (a frame's own swings from the 15m up, 2 bars
each side); the last 3 such pairs, each `taken` once
traded through. A flat top or bottom (bars side by side at the same high
or low) is no swing, so it is in neither. Targets: the next untested
liquidity pool in the trade's direction. Reversals follow a sweep,
continuations a break.

**Which matter now**: the nearest, `m3.nearestLiquidity` above and below
(points, R); for a setup, `candidate.inTheWay` and `candidate.ahead` in its own R.
Where price sits: `m3.location` priorValue, sessionValue; `m3.vwap.side`.
Hypothesis: levels a few ticks apart act as one zone. Which kind matters
(census, 15m rejections, both halves): the opening range, prior value and
RTH VWAP held (+R), the IB lost (-0.22R/-0.19R). Developing and gamma
levels are first-class, not edges (prior value: absent on 42% of trend days).
A price-only turn at prior and overnight levels stayed under 2R
break-even (21-29% vs 33.3%, NQ 2021-25); the read there is untested.

**Reactions**, on closed bars:

- rejection: traded through, closed back (`rejection`; `m3.candles`, in rules strategy-rules);
- acceptance: closes beyond that hold (`breakout-vs-fakeout`);
- sweep: `breakout-vs-fakeout` (`m3.sweeps`);
- none yet: not reached. No reaction is not a rejection.
- `Level` lines (the session profile's too): untouched, held,
  held-absorbed = effort without result, swept-*; the POC: tested, crossed,
  accepted, crossed-back (repeated crossings: balance, a chop context).

A level may be a first touch or a later one: say which, from the candles shown; else `unknown`. No call until the close; wicks are information, not signals.

## Examples

```text
Take: m3.vwap.rth 21520.50; lows 21520.75, 21519.50, 21521.00, closes back above. Read: rejection,
  3m rejected vwap rth up; the session VAH ahead, a read. For outweighs against -> take.
Skip: short at 21481.25, prior VAL 21480.00 5 ticks below, inTheWay 0.3R.
  No rejection read -> pass. That level is a read, not the reason.
Loser: rejection at prior RTH low 21402.00 (wick 21401.25); long at 21408.50, stop 21399.75
  (8.75 pts = 35 ticks, $17.50 on 1 MNQ); a close at 21398.00, acceptance below. -35 ticks, -$17.50.
```
