---
name: absorption
description: Use when aggression meets a level without progress; compose read `<tf> absorption at <level> up|down`.
---

# Absorption

## When to Use

- At a marked level, aggression trades into it and price does not
  progress (`flow-reading` step 5).
- Stating the bar read `compose_check` verifies: `<tf> absorption at <level> up|down`.

## How It Works

The flow signal at a marked level (`flow-reading` step 5); price confirms it
(step 7); off a marked level, a level to watch. The values' meaning is `flow-reading`'s.
Thresholds are hypotheses; a missing field is `unknown`.

- **Absorption** (effort without result): much traded into the level,
  little progress past it, the passive side (or a hidden order) taking it.
- `Tape` line: traded, size refilled, no progress → absorbed; size pulled
  before it trades → no defence.
- Bars only → a guess at who traded, never a measurement. Effort is volume
  (the last 10 bars' `V`, `m3.participation`); result is progress (`(c-o)`,
  `m3.bar.rangeAtr`, past the level). Volume about 1.5 times its neighbours
  with little progress, or bars pushing in on rising volume with no close
  beyond → absorption. High volume with progress: initiative
  (`momentum-and-volume`); low volume, little progress: no interest.
- At support → `up`; at resistance → `down`: `<tf> absorption at <level> up|down`
  (`compose_check` checks the candle's volume and net move at the level).
- Alone it is not an entry.

**Evidence**: flagged from minute bars it was rare and uninformative
(outside research, NQ 2021-25): never confirms alone.

## Examples

```text
Take: 1h up; prior VAL 21480.00; sellers trade into it, the bid refills, price gets 1 tick past,
  then a 3m close back above. Reads: at prior val, 15m rejected prior val up, 3m absorption at
  prior val up. Filter passed -> take.
Skip: the absorption read alone, no setup read: compose_check refuses.
  Priority order (step 1): skip.
Loser: absorption at 21480.50; long at 21480.75, stop 21474.25 (6.50 pts = 26 ticks,
  $13.00 on 1 MNQ); closes through on rising volume. -26 ticks, -$13.00.
```
