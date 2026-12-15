---
name: exhaustion
description: Use when a push fades at a level or the other side takes over.
---

# Exhaustion

## When to Use

- At a marked level or an extension, the push's aggression fades or turns
  (`flow-reading` step 5).

## How It Works

The flow signal at a marked level (`flow-reading` step 5); price confirms it
(step 7); off a marked level, a level to watch. The values' meaning is `flow-reading`'s.
Thresholds are hypotheses; a missing field is `unknown`.

- **Exhaustion**: aggression spikes then fades at an extension → a new
  extreme the running value or the bar's net does not back, or the `Tape`
  line's net fading while the push stalls.
- **A deteriorating impulse**: price rises but the net shrinks, each tick
  costs more effort (the mirror down). When the net and price decouple, a
  surface read of the number is not enough; healthy: `momentum-and-volume`.
- Bars only, a climax: a very wide bar (`m3.bar.rangeAtr`) on very high
  volume (`m3.participation`) after an extended move → evidence against
  more of that move.
- **The other side steps in**: the net turns against the push at the level.
- **The swings line**: compare a running value only between swings of this
  session (null or a restart is no read). A higher high on a lower running
  value is a move that value does not back, a warning near highs; a lower
  low on a higher value, the same near lows. That is the delta divergence.
  The flip: the net turning to the buyers after the divergence, at the
  level, with price confirming (the mirror at highs), is a confirming hint
  for the timing.
- Alone it is not an entry.

## Examples

```text
Take: 4h and 1h up; the session VAL 21480.00 is the location. Price trades to 21478.50 (6 ticks
  below), the running value 3350 against 2900 at the prior low 21480.25: a lower low on a higher
  value (divergence). The next bar nets +180 and closes 21482.00 (8 ticks back above VAL): the
  flip, price confirms. Filter passed -> take.
Skip: a climax bar mid-range, no marked level: a level to watch. Priority order (step 1): skip.
Loser: the same (divergence) and the flip at VAL 21480.00; long at 21482.00, stop 21477.00 (5.00 pts = 20 ticks,
  $10.00 on 1 MNQ); the next bar closes 21476.75 through it. -20 ticks, -$10.00.
```
