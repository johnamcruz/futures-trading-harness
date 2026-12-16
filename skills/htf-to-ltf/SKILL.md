---
name: htf-to-ltf
description: Use when timeframes disagree - alignment labels, the side rule (never counter), HTF levels.
---

# HTF to LTF

The bias (4h + 1h) sets the side, the flow at a marked level is the read,
the earliest price evidence its way the entry (`trader-process`; each frame's trend: `multi-timeframe-analysis`).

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
| `aligned` | no timeframe against it, most with it | Priority step 4 (strategy-library); with a signal at a marked level, the opportunity |
| `pullback` | every timeframe above the lowest is with it; the lowest is against it | The 15m is pulling back: neutral in the count. Read the flow at the level it pulls into |
| `mixed` | timeframes disagree without a clear pullback | Priority step 4; a quiet session is a read against |
| `counter` | the highest timeframe is against it | No entry: never counter |

**The side rule** (side only; the class is the Market state line's; in
an attempt): each trending 4h or 1h your way, neither against; both ranging: the 15m and `Trend declared?` your way;
else no trade. A CHoCH against the bias is context, never a way in.
The 15m confirmation is narrative context and, until the entry-check code change,
compose_check's precondition in a prop attempt; it never triggers the entry.
Once it is true, the entry is the flow signal at the marked level with the
earliest price evidence: no further structure close to wait for. No 3m BOS,
CISD or turn either (waiting cost R). A 15m break far past
value (RTH VWAP or EMA20 beyond about ±0.5): late, not an entry.
**Pullback** (`pullback-vs-reversal`): BOS or CISD the side's way
confirms the narrative, CHoCH or CISD against warns. In a trade, 15m BOS: hold. A
CHoCH or CISD against (3m: the watch restarts; 15m: a reversal attempt): wait.
Not in a prop attempt: the trend rule alone (both ranging, the 15m's
side; no trend anywhere, both sides).
Then the class is the one the Market state line prints after `class`;
a take needs your own STATE 4h and 1h the entry rule's way: one
trending the side's way, the other that or ranging; else pass.
`Bias:`/`Trend rule:` are the gate's floor, never your side.
A form: a compose_check `reads` string; price action is context, never the read.

### 2. Levels flow down

Levels come from the 1h and higher, the session and day (prior RTH, IB,
overnight), the VWAP and the 15m swings. A 3m swing is not a level and not
a target. It is only where the stop goes. A setup that runs straight into one: a read against. The
trail exits (`take-profit`). Where each frame's levels are: the
`timeframe-sources` skill. Each timeframe's last completed candle and the
levels it met: the `candle-reading` skill. Top down: `top-down-entry`.

## Examples

```text
4h UP, 1h UP, 15m DOWN, a Pullback line: at the prior VAH 21600.25 sellers absorbed (the
  signal), the 15m confirmation true (`15m rejected prior vah up`); the entry: a limit at the level; target trail.
4h UP, 1h UP, no Pullback line: at the prior RTH high 21650.00 the Tape line: buyers' initiative,
  the 15m confirmation true (`15m broke prior rth high up`); the entry: a buy limit 21651.50 (6 ticks past).
4h UP, 1h DOWN: no side, no entry. 4h and 1h RANGE, 15m DOWN, declared short: short only.
```
