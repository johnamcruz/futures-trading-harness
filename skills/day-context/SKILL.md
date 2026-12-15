---
name: day-context
description: Use when deciding a cycle - the premarket plan, the news, and the day so far.
---

# Day Context

## When to Use

- Every decision (`trade-session` step 3, the head-trader synthesis).

## How It Works

- **Today's premarket plan and the news** (the prompt's "premarket plan"
  and blackout lines): start from its HYPOTHESIS, LEVELS and INVALID lines.
  The hypothesis is provisional; facts change it and the tradable levels,
  never the entry filter's order (`trader-process`): a move outside the IB
  that returns inside: rotation (the IB edges are the levels); a level
  broken on above-normal RTH volume: trend that way (the broken level is
  one); INVALID true: changed. Write `hypothesis held` or `changed: <the
  fact>` on the READ Day line. Absorption at an unmarked level marks a
  level to watch, not a trade. No plan: the briefing's mapped levels. A blackout in force means no
  entries; one coming soon means a trade entered now must have room to work
  before it, or be skipped.
- **The day so far** (the prompt's "day:" line, market-snapshot `day`):
  the open against the prior day, the opening type, the initial balance
  (IB) and how far the day has extended past it, the day type, and how much
  of the average daily range (ADR) is used. Read it before choosing a setup:
  `open-drive up|down`, after any open against the prior range (`above|below
  the prior range`, `inside the prior value area`), is one-sided so far; `trend up|down` (one side
  extended 2 IBs, or 1 IB from an IB under 0.35 ADR) is traded with it
  (never faded: never counter); `normal variation up|down` (one side
  extended, less) is the label so far: `trend` once past that, `neutral`
  once the other side extends; `inside the initial balance` after an open
  `inside the prior value area` has the edges as its levels (the middle is
  a read against); `neutral` is two-sided. With 80% or
  more of the ADR used, the room left is small: say so (a read against).
- **Day so far line** (code, RTH, SO FAR): write its printed word in your read (`directional up|down`,
  `rotational`, `mixed up|down`, `too early`, `unknown`), never a paraphrase or your reading of the number. It describes the RTH morning so far (its
  bars since 09:30), never the rest: on 56 recorded days it matched the
  09:30-12:00 day, but its read of the rest of the morning was a coin flip
  (AUC 0.56/0.48/0.52/0.48 at 09:45/10:15/10:45/11:15 on 736 days out of
  sample); rotating mornings trended later about as often as not.
  Cumulative, no recency: 30 trending minutes then two hours of range
  still read `directional`; the candles and `Trend declared?` carry the
  recent bars. The read: efficiency (net move / the
  bars' summed range) x sqrt(bars), one scale all morning; from 10:00 ET (bar 10) write the printed word; its one-sided or two-sided character stands from 10:15 ET:
  - `directional up|down`: 0.75+: one-way so far: the day's character
    now is one-sided that way. Keep it while the
    word holds; `normal variation`, `inside the initial balance` or no IB
    yet never cancel it (`trend up|down` rarely prints before 12:00). Drop
    it the cycle the word turns `mixed up|down` or `rotational` (no one-sided call then).
  - `rotational`: under 0.34: two-sided so far: back and forth. RTH VWAP crosses: many
    = rotation, few = trend; corroboration, never a trigger.
  - `mixed up|down`: between: no one-sided call yet; a tilt of the Day read needs a printed fact
    (the extension past the IB, `N closes in a row above|below prior value`) and is not the day's character. The READ's `Lean:` follows the bias (`trade-session`).
  - `too early (a read from 10 bars)`: no one-sided day call yet: say `too early`.
    Reads on few bars are mostly noise.
  The day's move is the `Trend declared?` line's; range in ADR
  `today.rangeVsAdr`.
- **RTH volatility** (beside the regime's word): the last 30 min's bar
  range vs the same minutes on prior sessions (`high` 1.33x+, `low`
  0.75x-). The regime's word compares ATR(14) with its last 100 bars,
  mostly overnight early in RTH, so it reads `high` on most mornings.

## Examples

```text
trend up, 85% ADR used -> little room left: a read against
Day so far: rotational (x sqrt(bars) 0.21), RTH VWAP crosses 12 -> Day: rotational, x sqrt(bars) 0.21
Day so far: directional down (x sqrt(bars) 1.55) -> Day: directional down, x sqrt(bars) 1.55
```
