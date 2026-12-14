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

Confirmation only: no flow read at a marked level, no trade (`trader-process`).
The values' meaning is `flow-reading`'s.

- **Absorption** (effort without result): much traded into the level,
  little progress past it, the passive side (or a hidden order) taking it.
- `Tape` line: traded, size refilled, no progress → absorbed; size pulled
  before it trades → no defence.
- Bars only → a guess at who traded, never a measurement: volume about 1.5
  times its neighbours with little progress, or bars pushing in on rising
  volume with no close beyond. High volume with progress: initiative
  (`momentum-and-volume`); low volume, little progress: no interest.
- At support → `up`; at resistance → `down`: `<tf> absorption at <level> up|down`
  (`compose_check` checks the candle's volume and net move at the level).
- Price fails to progress or reacts back → confirmed (`flow-reading` step 7);
  a close through the level → failed, no trade. Alone → no entry. Off a
  marked level → a level to watch.

**Evidence**: flagged from minute bars it was rare and uninformative
(outside research, NQ 2021-25): never confirms alone.

## Examples

```text
Take: 1h up; prior VAL 21480.00; sellers trade into it, the bid refills, price gets 1 tick past,
  then a 3m close back above. Reads: at prior val, 15m rejected prior val up, 3m absorption at
  prior val up. Filter passed -> take.
```
