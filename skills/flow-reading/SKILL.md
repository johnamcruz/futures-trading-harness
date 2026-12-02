---
name: flow-reading
description: Use when the briefing prints the broker's described values of who traded aggressively (delta, pressure, runs, big prints) against price. Never a trigger.
---

# Order Flow Reading

## When to Use

- The briefing prints values the broker describes as who traded
  aggressively: the `Broker bar fields` line with its words
  (`broker-bar-fields`), a `Level` line's values, the `Swings` line.
- Price is at a level (`levels-and-reactions`) and you ask whether
  aggression backs the move, or a push stalls (`breakout-vs-fakeout`).

## How It Works

Order flow is a read: context for the count, never a setup and never an
entry trigger. Its vote is one participation vote (`confluence-counting`).
Present tense: what the bars show, never what comes next. Thresholds are
hypotheses.

**Only what the briefing describes exists.** A measurement that is not
printed, has no words, or is null is `unknown`, said plainly, never
assumed, never worked out from OHLCV, never guessed from a name.

**Where the briefing carries the values** (each field's meaning is the
broker's words, printed once on the words line):

- the `Broker bar fields` line: the last 3 bars, oldest first;
- a `Level` line: the values on the bar its state names, and, when the
  latest closed bar is at or through the level, on "this bar" (the entry
  candle, with how it met the level);
- the `Swings` line: the values on each swing's own bar, this session's
  joined by `->`, `|` marking the session start; the latest bar stands
  apart and is not a swing.
- the `Session path` line: the first described values at each quarter
  hour since the session start (the bar closing on it, labelled by its
  open time in ET), then the latest closed bar apart.

**The measurements**, each read against price:

- **Trade delta** (per bar): buyer-initiated minus seller-initiated
  traded volume in one bar. One bar, not a trend; each trade's side is
  inferred by a rule the broker states. With price: a net with the move
  and progress is with it; a big net and a small move is effort without
  result.
- **Cumulative delta** (the running sum of the bars' nets since a stated
  start; the session one from the session open, the regular-session one
  from the regular open, given only in regular hours). Compare it only
  within one session, never across a restart or a null. In regular hours
  read the regular-session value; read the session one only when it is
  printed, as it stays null for whole sessions when an unsided print
  sits in its sum: never assume it. With price: a new extreme the
  running value does not make is not backed.
- **Trade OFI** (net over total traded, one bar, -1 to 1): size-free, so
  a few trades can swing it; read it with the bar's volume. With price:
  as the bar's net.
- **Quote OFI** (the net change in the best bid and ask queue sizes over
  the bar): quotes, not trades; orders can be placed and pulled (spoofed),
  and how updates sharing a time stamp are grouped is the server's own
  choice, not validated against live. With price: a hint only; it counts
  when the trade measures agree.
- **Footprint data** (per-price summary of the bar): stacked runs, the
  longest run of consecutive price levels where one side's aggression
  beats the other's a tick across by the multiple the words state, and
  the bar's own POC (the price with the bar's most volume). Per bar;
  short runs are noise. With price: runs on the move's side at its level
  are with it; runs against it are against the trade.
- **Large buy/sell prints**: served as raw volumes, shown as a share of
  the bar's volume (the words give the print size). The threshold is
  arbitrary and big orders are split, so a low share proves nothing.
  With price: a high share on the side of a move that holds is with it;
  at a level that does not move, a candidate for absorption.
- **Book imbalance**: not provided (the book is not a verified
  reconstruction): always `unknown`.
- **Completeness**: when the bar's flag says it is incomplete, its flow
  values are null and say nothing.

**Who is aggressive now**: buyers, sellers, or no read (near neutral,
unknown, or the bars disagree), from a described value against price,
never OHLCV. It describes this bar (NQ 1m: bars with a clear one-sided
reading closed that way 93%, near-neutral ones 66%; the next bar followed
49%): never a forecast. At a burst the side is clear but absorbed and a
real push look alike on that bar: state the side, not which; it never
delays a valid setup.

**Reading order**, each step only where the words describe what it needs,
at a level, never mid-range (mid-range, away from a mapped level, or in
the day's balance: no flow read, nothing to confirm):

1. **The session**: the running value's sign and slope say which side
   has pushed since its start. The `Session path` line is its path a
   quarter hour apart: rising when above its value two quarter hours
   earlier (falling: below). Context for the day.
2. **Location, then timing** (`vwap-volume-profile`: the session VAL, VAH
   or POC `Level` line is the location). On the candle at the level: its
   net turning to your side as the pullback's aggression fades, with runs
   on your side, is with the trade; a candle that moves away from the
   level on a small net is not the timing; a big candle on a small net is
   a move without aggression. Runs against you at the level are against
   the trade.
3. **The swings line**: compare a running value only between swings of
   this session (null or a restart is no read); per-bar values there are
   context for each swing, not a trend. A higher high on a lower running
   value is a move that value does not back, a warning near highs; a
   lower low on a higher value, the same near lows.
4. **The POC's states**: accepted above or below with the running value
   moving the same way is one side holding there; crossed-back or repeated
   crossings is balance, a chop context.

**What to distinguish.** Aggression is the evidence; price and structure
say which it was.

- **Genuine buying pressure**: buyers aggressive, price makes progress
  (closes beyond the level or the prior bar's high), and structure holds
  (`bos-vs-choch`). Selling pressure is the mirror.
- **Absorption**: aggression into a level with no progress (effort
  without result; `absorption` has the volume read); the passive side
  takes it. Confirmed when the next bar fails to progress or reacts back;
  alone it is no entry: wait for the other side to take over and price to
  close through local structure (`bos-vs-choch`).
- **Exhaustion**: aggression spikes then fades at an extension: a new
  extreme the running value or the bar's net does not back, while the
  move's follow-through shrinks.
- **Failed breakout**: price trades through a level, the aggression with
  the break fades or flips, and price closes back inside
  (`breakout-vs-fakeout`). A failed breakdown is the mirror.
- **Aggression with no price movement**: absorption or a hidden opposite
  order. Wait for the reaction; it gives no direction by itself.

**Rules.**

- Positive delta is not automatically bullish, nor negative delta bearish:
  the same net can be a push or a bar absorbed. No flow reading is a
  conclusion until price behaviour and structure agree.
- Conflict: price and structure outweigh flow. It adds to the count or
  subtracts from it, or is a note; it never overrules a decisive against
  and never starts a trade.

**Evidence**: as a mechanical confirmer it was not shown to work (26
months); a model reading a stated meaning is untested; a context read,
never an edge.

## Examples

```text
Support: MNQ 3m, low 21480.00 tested; the bar's net -420 (sellers), closes 21481.25, up 5 ticks;
  the next bar net -90 and closes 21483.50. Aggression with sellers did not make progress:
  absorption at 21480.00, confirmed by the next bar. Participation FOR a long here.
Failed: price 21510.50, 2 ticks over the 21510.00 high; net +310 on the break, then +40, and the
  bar closes 21508.75. The break's aggression faded and price closed back inside: failed
  breakout, a read against longs there (a sweep: breakout-vs-fakeout).
Swings: highs 21500.00 -> 21512.25 (a higher high); the running value 3400 -> 2900.
  A move that value does not back: a warning for a long here, not a short on its own.
Unknown: a value with no words, a null running value, quote OFI not printed: unknown. Book
  imbalance: not provided. A net +500 mid-range at 21496.00, no level: no flow read.
```
