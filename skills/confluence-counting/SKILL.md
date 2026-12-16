---
name: confluence-counting
description: Trader-process step 5 - after the entry filter, six independent categories, each counted once, set the size by the reads against; never the entry.
---

# Confluence Counting

## When to Use

- Trader-process step 5: each category's vote.

## How It Works

**After the entry filter** (`trader-process`: a No is a pass before any
count). The side rule's side (never counter), the earliest price evidence
at the marked level, with compose's setup form true (a 15m rejection or
breakout there) (the entry: a limit at the last
close when you compose (the setup's own close when you compose on its
bar), filled within `valid_bars`) → call
`compose_check`. Its timing: `trader-process` step 6. Never estimate room or R:R: the briefing's "Standard
plan" line states it; OK → compose with its reads, refused → pass,
naming it.
OK → the count sets the size. In a prop attempt nothing halves: a serious factor against doesn't cut the size; the code sets the full size. The against:

- **Decisive** → pass: a 1h CHoCH against, unless the 4h and 1h both trend
  your way (context; the 4h ranging: decisive), or a hard step fails.
- Serious (2+ categories against, the setup into the other side's level,
  or a 3m close beyond the leg's 15m swing, `m3.htfLevels` `brokenAt`): in a
  prop attempt no cut, the full size; outside one, half. Closed
  back inside, it is a sweep (`breakout-vs-fakeout`): liquidity for.
- **Minor** → full size: thin volume, the first level ahead, VWAP distance (no edge in the census),
  no pullback yet, mixed reads.
- Past K from the level: missed (`flow-reading` step 7). Past `htf-to-ltf`'s late line: no setup.

**Six independent categories**, one vote each, so for + against +
neutral = 6: reads of one price move are one piece of evidence.

| Category | Its reads | Evidence |
|---|---|---|
| structure | 15m and higher BOS, CHoCH (`bos-vs-choch`), CISD; momentum, EMA, ADX, SuperTrend | unmeasured |
| location | the level, POI or FVG it reacts at | OR, value, VWAP held; IB lost |
| liquidity | a sweep taken, or liquidity as the target | a sweep alone: none |
| trigger | the setup candle's strength and close (`candle-reading`) | patterns: weak |
| participation | volume, the flow signal's strength (`flow-reading`; the signal itself is filter 3); thin is neutral | bars: none; tape: untested |
| context | VWAP side, value area, day type, session, the code's gamma line (`gex-regime`) | gamma: range, not side |

**Rules.**

- **One vote**: all its reads your way → for; all against → against;
  mixed, none or `unknown` → neutral. Labels never add: a 15m BOS, an EMA
  slope and ADX are one structure vote.
- **The pullback is neutral** (`pullback-vs-reversal`): the 15m against
  the bias; the 15m turn the bias's way ends it.
- **Not counted**: the trend rule and the 1h and 4h direction (the side
  rule; compose step bias), R:R, the window, the news.

## Examples

```text
Take: filter passed, long: sellers absorbed at VAH 21538.50; structure (15m cisd, 3m momentum: one), location, trigger, context for; liquidity, participation neutral.
  for 4, against 0, neutral 2 -> full.
Skip: long: structure (the 15m pullback): neutral; the 1h CHoCH down, the 1h ranging.
  for 2, against 0, neutral 4: decisive -> pass.
Serious: long: structure (the pullback): neutral; context, participation: against.
  for 2, against 2, neutral 2: serious -> in a prop attempt the full size (else half).
Loser: for 4, against 0, neutral 2; at VAH 21538.50 long at 21540.25, stop 21512.50
  (27.75 pts = 111 ticks, $55.50 on 1 MNQ). -111 ticks, -$55.50. `mistake:weak-flow`
```
