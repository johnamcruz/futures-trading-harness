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
`m3.swingValues`).

**Their meaning is the broker's.** When the broker publishes a field's
meaning, the briefing prints it: the line then reads `Broker bar fields as
the broker describes them`, each described field with its last 3 values and
the broker's words in brackets. Read those words as written; the rest are in
the JSON only. The harness states no meaning and neither does this skill. A
field with no meaning printed, in the line or the JSON, is `unknown`; so is
one that is null or missing. Never guess a meaning from a name, and never
work one out from OHLCV.

Read it against price, never alone. A field about side: state it as buyers, sellers or no read (`absorption`).
Bars that disagree, or a value near its neutral one, are no read. A `Level` line's values: the bar it names only.

**Reading order**, through the broker's words only (a field with no words
printed is `unknown`), at the level you would enter, not mid-range:

1. **The session**: the running (cumulative) value, session or regular
   hours as the words say: which side has pushed all session.
   Context for the day, never a veto alone.
2. **The entry candle**: its net aggression and any stacked runs. With your
   side = with the trade; the other way = against. A big candle on a small
   net value = a move without aggression: caution. Stacked sell runs at a
   high = the push up rejected; at a low, stacked buy runs = the push down
   rejected.
   At a `Level` line for the session VAL, VAH or POC (location,
   `vwap-volume-profile`) this is the entry read: the values on its named
   bar with your side at the level = buyers or sellers in control there;
   against it, or a big candle on small net value = not confirmed, wait.
3. **The swings line**: price against the running value across the two swings
   of a side. A higher high in price on a lower running value = not backed
   by aggression, a warning near highs; a lower low on a higher value, the
   same near lows. Both rising (or both falling) = backed.
4. **The most-traded price** of a bar or the session, where the words name
   it, tends to pull price back: a magnet, not a level to trade alone.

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
Swings: price 21500.00 then 21512.25 (a higher high); the running value 3400 then 2900.
  Not backed by aggression: a warning for a long here, not a short on its own.
Unknown: a field whose meaning the line does not print, or no Broker bar fields line: the
  read rests on price and volume.
```
