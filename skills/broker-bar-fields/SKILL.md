---
name: broker-bar-fields
description: Use when a briefing has broker bar fields or swing values.
---

# Broker Bar Fields

## When to Use

- The briefing's summary has a `Broker bar fields` line: fields the
  broker added to its last 3 bars (`m3.brokerFields`).
- A `Broker values at the last` line: the same fields on each swing's own
  bar, highs then lows, oldest first (the words are on the fields line).
- Weighing whether a price-action read has more behind it than price and
  volume show.

## How It Works

A read, never a veto and never a setup: the priority order
(strategy-library) decides take, skip and size; the gate and the rulebook
are untouched. Thresholds are hypotheses; a missing field is `unknown`.

**What they are.** The broker computes them; the harness passes them
through untouched and gives them no meaning. Without the broker's
words the line lists each field by its dotted path with its value on each of
the last 3 bars, oldest first (`null`: that bar had no value); the JSON
(`bar_briefing` with `json`) has them in full as `m3.brokerFields` (and
`m3.swingValues`, the swings line).

**Their meaning is the broker's.** When the broker publishes a field's
meaning, the briefing prints it: the line then reads `Broker bar fields as
the broker describes them`, each described field with its last 3 values, and
the next line gives the broker's words. Read those words as written; the
rest are in the JSON only. The harness states no meaning and neither does
this skill. A field with no meaning printed, in the line or the JSON, is
`unknown`; so is one that is null or missing. Never guess a meaning from a
name, and never work one out from OHLCV.

Read it against price, never alone. A field about side: state it as buyers, sellers or no read (`absorption`).
Bars that disagree, or a value near its neutral one, are no read. A `Level` line's values: the bar it names, and this bar's when price is at the level.

**Reading order**, each step only where the broker's words describe what it
needs (else `unknown`), at the level, not mid-range:

1. **The session**: where the words give a running sum since a stated
   start, its sign and slope say which side has pushed since then; in
   regular hours the regular-session one, else the session one. Context
   for the day, never a veto alone.
2. **Location, then timing** (`vwap-volume-profile`: the session VAL, VAH
   or POC `Level` line is the location). On the candle at the level, where
   the words give a per-bar net and stacked runs: the net turning to your
   side after the pullback's fades, with runs on your side, is with the
   trade; a candle that moves away from the level on a small net is not
   the entry; a big candle on a small net is a move without aggression.
   Runs against you at the level are against the trade.
3. **The swings line**: compare a running value only between swings of this
   session (`|` marks the start; null or a restart is no read). A higher
   high on a lower value is a move that value does not back, a warning near
   highs; a lower low on a higher value, the same near lows.
4. **The POC's states**: accepted above or below with the running value
   moving the same way is one side holding there; crossed-back or repeated
   crossings is balance, a chop context.

**One vote, in context.** It weighs with structure and levels as a context
read. It is one participation vote, never decisive (`confluence-counting`,
with volume): FOR when it confirms the read's side, AGAINST when it is
against it, neutral otherwise. It never makes a setup, never moves a stop
and never sizes a trade.

**Evidence**: as a mechanical confirmer it was not shown to work (26
months); a model reading a stated meaning is untested; a context read,
never an edge.

## Examples

```text
With: a long read at the opening range high; the entry candle's stacked buy runs and net
  value point up, price rose 6.25 pts. Item 5 FOR.
Against: a short read at prior VAL; the entry candle's net value is up while the closes
  hold 21480.00 / 21480.50 / 21480.25. Item 5 AGAINST the short.
Swings: price 21500.00 -> 21512.25 -> now 21515 (higher highs); the running value 3400 -> 2900.
  A move that value does not back: a warning for a long here, not a short on its own.
Unknown: a field whose meaning the line does not print, or no Broker bar fields line: the
  read rests on price and volume.
```
