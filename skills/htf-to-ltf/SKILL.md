---
name: htf-to-ltf
description: Use when timeframes disagree - alignment labels, the side rule (never counter), HTF levels.
---

# HTF to LTF

The bias (4h + 1h) sets the side, the setup (15m) is the entry, the entry
timing (3m) only times it (each frame's trend: `multi-timeframe-analysis`).

## When to Use

- Whenever the trigger timeframe and a higher timeframe disagree.

## How It Works

The alignment and the trend rule are the briefing's; a daily read
(premarket's) is context only, never a second alignment.

### 1. Read the alignment

From the highest timeframe down, for each side (`m15.alignment`; read
`read <side> <label>`):

| Label | Means | What to do |
|---|---|---|
| `aligned` | no timeframe against it, most with it | Priority step 4 (strategy-library); with the count for it, the opportunity |
| `pullback` | every timeframe above the lowest is with it; the lowest is against it | The 15m is pulling back: neutral in the count. The setup (15m) the bias's way ends it |
| `mixed` | timeframes disagree without a clear pullback | Priority step 4; a quiet session is a read against |
| `counter` | the highest timeframe is against it | No entry: never counter |

**The side rule** (side only; the class is the Market state line's; in
an attempt): each trending 4h or 1h your way, neither against; both ranging: the 15m and `Trend declared?` your way;
else no trade. A CHoCH against the bias is context, never a way in.
The setup is the 15m (or higher) reaction or break the
bias's way (its candle's strength and close: `candle-reading`): it
is the entry; the 3m only times the entry: the next 3m bar, no
confirming close, no 3m BOS or CISD, no 3m turn to wait for (waiting cost R), unless a
`Pullback` line prints. A 15m break far past value (RTH VWAP or EMA20
beyond about ±0.5): late, not an entry.
**Pullback** (`pullback-vs-reversal`): BOS or CISD the side's way
confirms, CHoCH or CISD against warns. Setup: the 15m turn: a live strong 15m
CISD, a 15m BOS, a 15m CHoCH back or a 15m reaction at the level, the side's way; no 3m BOS
or CISD yet: watch (the bar stays a pass; the read stays open).
Pullback entry: the first 3m BOS or CISD the side's way near value
(`Trend declared?` RTH VWAP or EMA20 within about ±0.5, + is the side's
way), next 3m bar; a 15m BOS far past value (no 3m BOS or CISD near it):
late, not an entry. In a trade, 15m BOS: hold. A CHoCH or CISD against
(3m: the watch restarts; 15m: a reversal attempt): wait.
Not in a prop attempt: the trend rule alone (both ranging, the 15m's
side; no trend anywhere, both sides).
Then the class is the one the Market state line prints after `class`;
a take needs your own STATE 4h and 1h the entry rule's way: one
trending the side's way, the other that or ranging; else pass.
`Bias:`/`Trend rule:` are the gate's floor, never your side.

### 2. Levels flow down

Levels come from the 1h and higher, the session and day (prior RTH, IB,
overnight), the VWAP and the 15m swings. A 3m swing is not a level and not
a target. It is only where the stop goes. A setup that runs straight into one: a read against. The
trail exits (`take-profit`). Where each frame's levels are: the
`timeframe-sources` skill. Each timeframe's last completed candle and the
levels it met: the `candle-reading` skill. Top down: `top-down-entry`.

## Examples

```text
4h UP, 1h UP, 15m DOWN, a Pullback line: the 15m rejected the prior VAH up at 21600.25: the
setup; the first 3m BOS or CISD up near value: the entry, the next 3m bar; target trail.
4h UP, 1h UP, no Pullback line: the 15m closed up at a 1h level: the entry, a limit at
its close, the next 3m bar; no 3m BOS or CISD to wait for.
4h UP, 1h DOWN: no side, no entry. 4h and 1h RANGE, 15m DOWN, declared short: short only.
```
