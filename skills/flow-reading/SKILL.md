---
name: flow-reading
description: Use when the briefing prints the broker's described values of who traded aggressively, on bars or the Tape line at a level - the entry filter's flow step.
---

# Order Flow Reading

## When to Use

- The briefing prints values the broker describes as who traded
  aggressively: the `Broker bar fields` line with its words
  (`broker-bar-fields`), a `Level` line's values, the `Swings` line, the
  `Tape` line at a level.
- Price is approaching or at a level (`levels-and-reactions`): you prepare
  the read before it arrives.

## How It Works

Order flow is the read at a marked level: the entry filter's flow step
(`trader-process`). Price action confirms what we are reading from order flow. It never moves a stop and never
sizes a trade on its own. Present tense: what the bars show, never
what comes next. Thresholds are hypotheses. An armed plan's flow condition
(`order-plan`) is your read written before arrival; code only compares the
broker's values with it.

**Only what the briefing describes exists.** A measurement that is not
printed, has no words, or is null is `unknown`, said plainly, never
assumed, never worked out from OHLCV, never guessed from a name. The
meaning of each value is the broker's words; this skill teaches how to read
what they describe against price.

**Where the briefing carries the values** (each field's meaning is the
broker's words, printed once on the words line):

- the `Broker bar fields` line: the last 3 bars, oldest first;
- a `Level` line: the values on the bar its state names (only while that
  bar is recent; an older one prints none), and, when the latest closed
  bar is at the level or within reach of it, on "this bar" (the entry
  candle, with how it met the level: reached it, or N ticks short);
- the `Swings` line: the values on each swing's own bar, this session's
  joined by `->`, `|` marking the session start; the latest bar stands
  apart and is not a swing;
- the `Session path` line: the first described values at each quarter
  hour of this session (the last eight when it is longer; the bar closing
  on it, labelled by its open time in ET), then the latest closed bar
  apart;
- the `Tape` line: the level price is at or approaching, its values since
  the bar opened, then the broker's words for each (below).

**The bar measurements**, each read against price (what each nets or
counts is its words):

- **Trade delta** (per bar): One bar, not a trend. With price: a net with
  the move and progress is with it; a big net and a small move is effort
  without result.
- **Cumulative delta** (the running sum of the bars' nets since a stated
  start, as the words say). Compare it only within one session, never
  across a restart or a null. In regular hours read the regular-session
  value; read the session one only when it is printed; per the broker's
  words it can be null, for whole sessions too: never assume it. With
  price: a new extreme the running value does not make is not backed.
- **Trade OFI** (one bar): size-free, so a few trades can swing it; read
  it with the bar's volume. With price: as the bar's net.
- **Quote OFI**: quotes, not trades; orders can be placed and pulled
  (spoofed). With price: a hint only; it counts when the trade measures
  agree.
- **Footprint data** (per-price summary of the bar): stacked runs, the
  run's length in price levels by the multiple the words state, and the
  bar's own POC. 3 or more in a row is stacked, unless the words state
  another convention; a take never needs a run of 3. Per bar; short runs
  are noise. With price: runs on the move's side at its level confirm it,
  and the zone they cover is a level to watch, confirmed only by price (a
  hint, never a trigger); runs against it weigh against it. The zone's
  prices are not described: never claim a per-price cell or a zero print.
- **Large buy/sell prints**: a share of the bar's volume (the words give
  the print size). The threshold is arbitrary and big orders are split, so a low share proves nothing.
  With price: a high share on the side of a move that holds is with it; at
  a level that does not move, a candidate for absorption.
- **Book imbalance**: `unknown` unless the broker's words describe it.
- **Completeness**: when the bar's flag says it is incomplete, its flow
  values are null and say nothing.

**The tape at the level** (the `Tape` line; only a complete read prints;
each value's meaning is its words, and a key without words is unknown):

- **Traded at and near the level, by side**: the aggression into it. Much
  traded with little progress past it is effort without result; little
  traded is no test yet.
- **Progress past it from the side it came, and the window's high and
  low**: how far the push got. Aggression with progress is acceptance building (`breakout-vs-fakeout`).
- **Resting size, added, pulled, refilled**: who defends it. Size that
  refills as it trades is a passive side taking the aggression; size
  pulled before it trades is no defence. Quoted size can be pulled
  (spoofed): it counts once it rests and trades, never on display alone.
- **The largest print**: one print, its side and price, against the
  session's mean print; a hint only (big orders are split).
- **The last 30 and 60 seconds' net**: the side pressing at the level
  now; fading or turning against the push is the reaction's event.
- **Against normal** (the values the words give relative to the
  session's normal): read size and net with their normal where the words
  give one; a ratio with no baseline is unknown.

**Who is aggressive now**: buyers, sellers, or no read (near neutral,
unknown, or the bars disagree), from a described value against price,
never OHLCV. It describes this bar (an earlier NQ 1m measurement, not
re-checked here: bars with a clear one-sided reading closed that way 93%,
near-neutral ones 66%; the next bar followed 49%): never a forecast. At a
burst the side is clear but absorbed and a real push look alike on that
bar: state the side, not which; the reaction decides which.

**Reading order** (the entry filter's flow step; never moves a stop or
sizes a trade on its own; positive delta is not automatically bullish, nor
negative delta bearish), prepared while price approaches a marked level,
never mid-range (between levels or in the day's balance: observe, no
signal, nothing to confirm):

1. **Context**: the day type and the range room (`day-context`; the gamma line);
   the running value's sign and slope, from the `Session path` (rising when
   above its value two quarter hours earlier).
2. **Location**: the marked level, and why (`levels-and-reactions`).
   A signal off a marked level is no trade (never a signal first and a
   level found after); absorption there marks a level to watch.
3. **Arrival**: the nets and runs into it; a big candle on a small net is a
   move without aggression.
4. **The reaction** to read at arrival, from the `Tape` line: absorbed or
   not, size refilling or pulled (quoted size counts once it trades), the
   net fading or turning, each against normal. On bars only: the swings
   line's divergence and the flip. A first touch with no reaction read is
   no reason to fade it (the blind fade measured worst).
5. **The signal**, or none: initiative (aggression with progress: effort
   and result agree), absorption, exhaustion, or the other side stepping
   in (the net turning against the push at the level). Weak, unknown or
   missing is no signal (bar volume alone too): no trade; good context
   never upgrades it.
6. **The plan, written before arrival** (`trade-lifecycle`): the side and
   the entry; armed, the reaction it waits for (`order-plan`).
7. **Enter (or arm) on the earliest price evidence its way**: price
   leaving the level (armed: the confirm-stop off the reaction's extreme,
   `order-plan`; else the first base-bar close back across it, or beyond
   it for initiative), never a wait for a BOS, CHoCH or CISD. No 15m read
   true then (compose needs one): arm, or pass; never an untrue read. Past
   K ticks (`trade-lifecycle`'s `[chase]`): missed, pass (L12).

**The swings line**: compare a running value only between swings of this
session (null or a restart is no read). A higher high on a lower running value is a
move that value does not back, a warning near highs; a lower low on a
higher value, the same near lows. That is the delta divergence. The flip: the net turning to
the buyers after the divergence, at the level, with price confirming (the
mirror at highs), is a confirming hint for the timing.

**What to distinguish.** Aggression is the evidence; price and structure
say which it was. The `Level` line's state words are `levels-and-reactions`'.

- **Genuine buying pressure**: buyers aggressive, price makes progress
  (closes beyond the level; with no level, the prior bar's high), and
  structure holds (`bos-vs-choch`). A close through a level on runs the
  move's way, with the next bar holding beyond and no net turning, is a
  level not defended: no rejection read there (a hypothesis). Selling pressure is the mirror.
- **Pullback, not a turn** (hypothesis): on a with-bias trend, a pullback with no
  stacked run against and the `Pullback` line's volume `falling` is no
  read against the side.
- **Absorption**: aggression into a level with no progress (effort
  without result), the passive side (or a hidden order) taking it: read on the `Tape` line
  (traded, refilled, no progress); from bar volume it is `absorption`'s
  read. Confirmed when price then fails to progress or reacts back; alone it does
  not make an entry.
- **Exhaustion**: aggression spikes then fades at an extension: a new
  extreme the running value or the bar's net does not back, or the tape's
  net fading while the push stalls.
- **Failed breakout**: price trades through a level and closes back inside
  (`breakout-vs-fakeout`); the break's aggression fading or flipping
  confirms it; still printing at the close: no signal to fade, no trade.
  A failed breakdown is the mirror.

The same net can be a push or a bar absorbed. The signal is the read; price
confirms it. Price against it (a close through the absorbed level, no
progress after initiative) confirms nothing: the signal failed, no trade.

**Evidence**: as a mechanical confirmer it was not shown to work (an
earlier 26-month measurement, not re-checked here); a model reading a
stated meaning, as the signal, is untested; never an edge. Outside
research (NQ 2021-25): absorption flagged from minute bars was rare and
uninformative, and a mechanical price-only turn at levels stayed under 2R
break-even: whether the read at the level selects is untested.

## Examples

```text
Long: 4h and 1h up; the session VAL 21480.00 is the location. Price trades to 21478.50 (6 ticks
  below) and the running value there is 3350 against 2900 at the prior low 21480.25: a lower low
  on a higher value, the selling is not backed (divergence). The next bar nets +180 and closes
  21482.25 (9 ticks back above VAL): the flip, at the level, price confirms.
Tape, prepared: prior VAL 21480.00 ahead, 4h and 1h up. The Tape line (made-up values): sellers
  traded far more than buyers there, the band's volume 2.4 times normal, price got 1 tick past,
  the bid refilled, the last 30 s net turned to buyers. Read: absorbed, defended, turning.
No trade: 4h and 1h down; price at the prior POC 21500.00; a bar nets +520 and closes
  21501.00 (4 ticks up) with a stacked buy run of 4: buyers are aggressive, but a long goes against
  the bias (no narrative that way) and a short has no signal. A signal never sets the side. Quote OFI not
  printed: unknown; book imbalance and any zero print: unknown.
```
