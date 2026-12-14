---
name: absorption
description: Use when bar volume pushes into a level without progress, or a climax bar ends a move (the bar read compose_check verifies). Confirmation only.
---

# Absorption

## When to Use

- Price pushes into a level on rising volume and stops progressing, or a
  very large bar ends an extended move: the bar read `compose_check`
  verifies. At the level itself the read is the tape's (`flow-reading`).

## How It Works

Confirmation only: no flow read at a marked level, no trade (`trader-process`). Bar volume alone is no signal. Thresholds are
hypotheses; a missing field is `unknown`.

Effort is volume (the last 10 bars' `V`, `m3.participation`); result is
progress (`(c-o)`, `m3.bar.rangeAtr`, whether price got past the level).

- **Absorption**: at a level (`levels-and-reactions`), volume well above
  its neighbours (hypothesis: about 1.5 times) with little progress, or
  several bars pushing into it on rising volume with no close beyond. A
  push down absorbed at support favours longs; up at resistance, shorts.
  Its entry read: `<tf> absorption at <level> up|down`.
- **Climax**: a very wide bar on very high volume after an extended move,
  often with a long wick: evidence against more of that move.
- **Not absorption**: high volume with large progress (momentum); low
  volume with little progress (no interest).

Who traded, and how aggressive, is `flow-reading`; from bars alone absorption
is a guess at who traded, never a measurement. Absorption read at the level
from the tape is `flow-reading`'s.

**Evidence**: as a mechanical confirmer, not shown to work. Outside research
(NQ 2021-25): absorption flagged from minute bars was rare and
uninformative: this bar read is no evidence and never confirms alone.

## Examples

```text
Take: a 15m rejection of prior VAL 21480.00, then 3m bars into it on V 2,400 / 2,650 / 2,900
  (about 1,100 before); (c-o) -1.25 / +0.50 / +0.75, no close below. Reads: at prior val,
  15m rejected prior val up, 3m absorption at prior val up; the Tape line's sellers absorbed (the
  signal). Filter passed -> take.
Skip: the absorption read alone, no setup read: compose_check refuses.
  Priority order (step 1): skip.
Loser: absorption at 21480.50; long at 21480.75, stop 21474.25 (6.50 pts = 26 ticks,
  $13.00 on 1 MNQ); closes through on rising volume. -26 ticks, -$13.00.
```
