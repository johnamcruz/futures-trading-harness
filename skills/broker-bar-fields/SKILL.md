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
through untouched and gives them no meaning. Without the broker's
words the line lists each field by its dotted path with its value on each of
the last 3 bars, oldest first (`null`: that bar had no value); the JSON
(`bar_briefing` with `json`) has them in full as `m3.brokerFields`.

**Their meaning is the broker's.** When the broker publishes a field's
meaning, the briefing prints it: the line then reads `Broker bar fields as
the broker describes them`, each described field with its last 3 values
(shown as the broker says: a ratio of two of its values rounded), and the
next line gives the broker's words. Read those words as written; the rest
are in the JSON only. The harness states no meaning and neither does this
skill. A field with no meaning printed, in the line or the JSON, is
`unknown`; so is one that is null or missing. Never guess a meaning from a
name, and never work one out from OHLCV.

Reading the values that say who traded aggressively: `flow-reading`.

## Examples

```text
Described: `Broker bar fields as the broker describes them` lists a.b 0.5/null/0.3; the words
  line says what a.b measures: those words are its meaning, and the null bar has no value.
Unknown: a field whose meaning the line does not print, or no Broker bar fields line.
```
