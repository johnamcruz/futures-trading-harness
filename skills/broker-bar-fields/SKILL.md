---
name: broker-bar-fields
description: Use when a briefing has broker bar fields - what the line prints for a field the broker adds to its bars, and what is unknown.
---

# Broker Bar Fields

## When to Use

- The briefing's summary has a `Broker bar fields` line: fields the
  broker added to its last 3 bars (`m3.brokerFields`).

## How It Works

**What they are.** The broker computes them; the harness passes them
through untouched and gives them no meaning. Without its words, each
field prints by its dotted path on the last 3 bars, oldest first (in full
in the JSON, `m3.brokerFields`).

**Their meaning is the broker's.** When the broker publishes a field's
meaning, the briefing prints it: the line then reads `Broker bar fields as
the broker describes them`, each described field with its last 3 values
(as the broker says), and the next line gives the broker's words. Read those words as written; the rest are not printed.
The harness states no meaning and neither does this skill. A field with
no meaning printed is `unknown`. Never guess a meaning from a name, and
never work one out from OHLCV.

**Unknown** prints `unknown (<why>)`: once for a field unknown on every
bar, else per bar, or `unknown` with the why once after (`null`: the
words say when).
A `Level` line gives one bar's values with their shared head once.

Reading the values that say who traded aggressively: `flow-reading`.

## Examples

```text
Described: a.b 0.5/unknown (null)/unknown (null); a.c unknown (null); a Level
  line's a.{b 0.5; unknown (null): c} is one bar's. The words give each meaning.
```
