---
name: broker-bar-fields
description: Use when a briefing has broker bar fields - what the line prints for a field the broker adds to its bars, and what is unknown.
---

# Broker Bar Fields

## When to Use

- The briefing has a `Broker bar fields` line (`m3.brokerFields`).

## How It Works

**What they are.** The broker computes them; the harness passes them
through untouched and gives them no meaning. Without its words each
prints by its dotted path, last 3 bars oldest first.

**Their meaning is the broker's.** With its words the line reads
`Broker bar fields as the broker describes them`, the words on the next
line; the rest are not printed. The harness states no meaning and neither
does this skill. A field with no meaning printed is `unknown`. Never
guess a meaning from a name, and never work one out from OHLCV.

**Unknown** is `unknown (<why>)` (`null`: the words say when), on its
point, once per field, or once before the points (`[unknown = <why>]:`);
`all N described fields unknown (<why>)`: every field on every bar, one
shared why; `none on these bars`: none served, what was left out named. A `Level` line: one
bar's values, shared head once.

Reading the values that say who traded aggressively: `flow-reading`.

## Examples

```text
Described: a.b 0.5/unknown (null)/unknown (null); a.c unknown (null); a Level
  line's a.{b 0.5; unknown (null): c} is one bar's. The words give each meaning.
Many points: a.b [unknown = null]: unknown/unknown/unknown/0.5.
```
