---
name: absorption
description: Use when aggression meets a level without progress; compose read `<tf> absorption at <level> up|down`.
---

# Absorption

## When to Use

- Aggression at a marked level, no progress.

## How It Works

The flow signal at a marked level (`flow-reading` step 5); price confirms it
(step 7); off a marked level, a level to watch. The values' meaning is `flow-reading`'s.

- **Absorption** (effort without result): much traded into the level,
  little progress past it, the passive side (or a hidden order) taking it.
  It measures the result: limit size that holds traps price; the move
  after the aggression runs out is in proportion to what was contained.
- `Tape` line: traded, size refilled, no progress → absorbed; size pulled
  before it trades → no defence.
- Bars only → a guess at who traded, never a signal. Effort is volume
  (the last 10 bars' `V`, `m3.participation`); result is progress (`(c-o)`,
  `m3.bar.rangeAtr`, past the level). Volume about 1.5 times its neighbours
  with little progress, or bars pushing in on rising volume with no close
  beyond → absorption (a candidate; the signal is the Tape line's).
  Effort: `momentum-and-volume` (healthy), `exhaustion` (fading).
- **Type 1, at an extreme** (reversals): a full push into
  a prior session extreme, a value area edge, a level with memory
  stops abruptly: price does not move a tick while the buyers' net grows →
  a passive seller fills them; they run out → buyers absorbed, short (at a
  low: sellers absorbed, long). Type 1 only with the 4h/1h bias, or as the
  side rule allows with no 4h/1h trend (`htf-to-ltf`; never counter).
- **Type 2, on a pullback** (defends the bias):
  its sellers reach a mapped level (POC, value edge, VWAP); volume stays
  high, their pressure shrinks bar by bar (gradual, not abrupt like Type 1);
  the net turns neutral or slightly positive with price still at the level.
  The first bar with the buyers' pressure the bias's way → the pullback is
  over: sellers absorbed, long (mirror: short).
- **Type 3, two-sided** (a state, not a turn or continuation): two blocks
  absorb each other in a narrow range: heavy volume over 3-5 ticks, the net
  swinging both ways, the running value zigzags sideways. Inside it: observe, never a
  side (the trap); it sizes the move: act when one side is exhausted and
  the break of the range edge has volume and the net its way. Its shape:
  `compression`.
- At support → `up`; at resistance → `down`: `<tf> absorption at <level> up|down`.

**Evidence**: flagged from minute bars it was rare and uninformative
(outside research, NQ 2021-25): never confirms alone.

## Examples

```text
Take: Type 1, 4h and 1h down; prior RTH high 21560.00: buyers lift, the ask
  refills: buyers absorbed; short at 21558.25. Filter passed -> take.
Take: Type 2, 4h and 1h up; session POC 21500.00, the bars' described values: sellers' nets -420,
  -180, -30, +20 at it: sellers absorbed; the first bar nets +160: long at 21502.00. Reads: 1h
  up, at session poc, 15m rejected session poc up, 3m absorption at session poc up, stop 15m low
  21493.75, target trail. Filter passed -> take.
Take: Type 3, 4h and 1h up; two-sided under the IB high 21540.00, sellers exhausted;
  the break on 2x volume, Tape: buyers' initiative: long at 21541.75. Filter passed -> take.
Skip: the absorption read alone: compose_check refuses; priority
  order: skip.
Loser: sellers absorbed at 21480.50 (the Tape line); long at 21480.75, stop 21474.25 (6.50 pts = 26 ticks,
  $13.00 on 1 MNQ); closes through. -26 ticks, -$13.00.
```
