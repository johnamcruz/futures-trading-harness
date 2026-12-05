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
entry trigger. It never moves a stop and never sizes a trade on its own; its
vote counts in `confluence-counting`. A cited setup that a level event triggers
may require flow to confirm it; flow against it then means that setup is not
confirmed, never a veto of another setup. Present tense: what the bars show,
never what comes next. Thresholds are hypotheses.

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
  apart.

**The measurements**, each read against price:

- **Trade delta** (per bar): buyer-initiated minus seller-initiated
  traded volume in one bar. One bar, not a trend. With price: a net with
  the move and progress is with it; a big net and a small move is effort
  without result.
- **Cumulative delta** (the running sum of the bars' nets since a stated
  start; the session one from the session open, the regular-session one
  from the regular open, as the words say). Compare it only within one
  session, never across a restart or a null. In regular hours read the
  regular-session value; read the session one only when it is printed; per
  the broker's words it can be null, for whole sessions too: never assume it. With price: a new
  extreme the running value does not make is not backed.
- **Trade OFI** (net over total traded, one bar): size-free, so a few
  trades can swing it; read it with the bar's volume. With price: as the
  bar's net.
- **Quote OFI** (the net change in the best bid and ask queue sizes over
  the bar): quotes, not trades; orders can be placed and pulled
  (spoofed). With price: a hint only; it counts when the trade measures
  agree.
- **Footprint data** (per-price summary of the bar): stacked runs, the
  longest run of consecutive price levels where one side's aggression
  beats the other's a tick across (per the broker's words, the ask against the
  bid one tick below) by the multiple the words state, and the bar's own POC
  (the price with the bar's most volume). The field gives the run's
  length in price levels: 3 or more in a row is stacked (buyers lifted every offer, or
  sellers hit every bid), unless the broker's words state another convention; a take
  never needs a run of 3. Per bar; short runs are noise. With price: runs
  on the move's side at its level confirm it, and the zone they cover is a
  level to watch, confirmed only by price (a hint, never a trigger); runs
  against it weigh against it. The zone's prices are not described, so they are in the
  bar JSON only; the briefing lines carry no per-price cells and no zero print (0 on one
  side of a level): never claim one.
- **Large buy/sell prints**: shown as a share of the bar's volume (the
  words give the print size). The threshold is arbitrary and big orders
  are split, so a low share proves nothing. With price: a high share on
  the side of a move that holds is with it; at a level that does not move,
  a candidate for absorption.
- **Book imbalance**: `unknown` unless the broker's words describe it; a
  value in a bar's JSON without words stays `unknown`.
- **Completeness**: when the bar's flag says it is incomplete, its flow
  values are null and say nothing.

**Who is aggressive now**: buyers, sellers, or no read (near neutral,
unknown, or the bars disagree), from a described value against price,
never OHLCV. It describes this bar (an earlier NQ 1m measurement, not
re-checked here: bars with a clear one-sided reading closed that way 93%,
near-neutral ones 66%; the next bar followed 49%): never a forecast. At a
burst the side is clear but absorbed and a real push look alike on that
bar: state the side, not which; it never delays a valid setup.

**Reading order** (a read, never a trigger and never a veto, never moves a
stop or sizes a trade on its own; positive delta is not automatically bullish, nor
negative delta bearish), each step
only where the words describe what it needs, at a level, never mid-range
(mid-range, away from a mapped level, or in the day's balance: no flow
read, nothing to confirm):

1. **The session**: the running value's sign and slope say which side
   has pushed since its start. The `Session path` line is its path a
   quarter hour apart: rising when above its value two quarter hours
   earlier (falling: below). Context for the day.
2. **Location, then timing** (`vwap-volume-profile`: the session VAL, VAH
   or POC `Level` line is the location). On the candle at the level: its
   net turning to your side as the pullback's aggression fades, with runs
   on your side, confirms the timing; a candle that moves away from the
   level on a small net confirms little, and one thin candle's net, even
   against the move, is one hint, never a reason to skip a valid setup (a
   close up on net selling is consistent with sellers absorbed: state the
   side, not which). A big candle on a small net is a move without
   aggression. Runs against you at the level weaken the confirmation.
3. **The swings line**: compare a running value only between swings of
   this session (null or a restart is no read); per-bar values there are
   context for each swing, not a trend. A higher high on a lower running
   value is a move that value does not back, a warning near highs; a
   lower low on a higher value, the same near lows. That is the delta
   divergence: price makes a lower low, the selling behind it does not.
   The flip: the net turning to the buyers after the divergence, at the
   level, with price confirming (the mirror at highs), is a confirming
   hint for the timing.
4. **The POC's states**: accepted above or below with the running value
   moving the same way is one side holding there; crossed-back or repeated
   crossings is balance, a chop context.

**What to distinguish.** Aggression is the evidence; price and structure
say which it was.

- **Genuine buying pressure**: buyers aggressive, price makes progress
  (closes beyond the level; with no level, the prior bar's high), and structure holds
  (`bos-vs-choch`). Selling pressure is the mirror.
- **Absorption**: aggression into a level with no progress (effort
  without result; `absorption` has the volume read); the passive side
  takes it. Confirmed when the next bar fails to progress or reacts back;
  alone it does not make an entry: the other side takes over and price
  closes through local structure (`bos-vs-choch`).
- **Exhaustion**: aggression spikes then fades at an extension: a new
  extreme the running value or the bar's net does not back, while the
  move's follow-through shrinks.
- **Failed breakout**: price trades through a level and closes back inside
  (`breakout-vs-fakeout`); the break's aggression fading or flipping confirms it.
  If the break's aggression still prints on the closing candle, the Conflict rule
  holds: the breakout stays failed, its read weakened, not genuine pressure. A failed breakdown is the mirror.
- **Aggression with no price movement**: absorption or a hidden opposite
  order. The reaction decides; it gives no direction by itself.

**Rules.**

- Positive delta is not automatically bullish, nor negative delta bearish:
  the same net can be a push or a bar absorbed. No flow reading is a
  conclusion until price behaviour and structure agree.
- Conflict: price and structure outweigh flow. It confirms, weakens or is
  a note: never a veto, never a trigger.

**Putting it together** (one procedure; each step is the section named):

1. Location first: a level from structure or the session profile (a swing,
   POC, VAH, VAL; `levels-and-reactions`, `vwap-volume-profile`).
2. What price did there, from the `Level` line's state word: accepted
   (the accepted states: closes beyond it, holding) or rejected (swept-reclaimed
   or crossed-back: traded beyond it, closed back inside).
3. What flow shows there, from the reading order and the measurements: the
   running value, the bar's net, runs, large prints, quote pressure as a
   hint; each only if printed.
4. Classify with the distinctions above.
5. The flip: a flow change after the divergence, at the level, confirmed
   by price and on the 4h and 1h bias side, is a confirming hint for the
   timing; flow alone never makes an entry.
6. Conflicts: price and structure outweigh flow (the rules).
7. Say plainly what is missing or unreliable: `unknown`.

**Evidence**: as a mechanical confirmer it was not shown to work (an
earlier 26-month measurement, not re-checked here); a model reading a
stated meaning is untested; a context read, never an edge.

## Examples

```text
Long: 4h and 1h up; the session VAL 21480.00 is the location. Price trades to 21478.50 (6 ticks
  below) and the running value there is 3350 against 2900 at the prior low 21480.25: a lower low
  on a higher value, the selling is not backed (divergence). The next bar nets +180 and closes
  21482.25 (9 ticks back above VAL): the flip, at the level, price confirms. A confirming hint for
  the timing; compose_check still decides.
Short (the mirror): 4h and 1h down; the prior RTH high 21550.00. Price trades to 21551.75 (7 ticks
  above) and the running value there is 4100 against 4600 at the prior high 21550.25: a higher high
  on a lower value, the buying is not backed. The next bar nets -210 and closes 21548.50 (6 ticks
  back below): the flip. A confirming hint for a short.
Take, flow thin: 4h and 1h up, a with-bias long setup at the session POC 21500.00; the bar
  closes 21502.50 (10 ticks above) on a net of -240: price rose against the selling, consistent
  with sellers absorbed. One thin candle is one neutral or weakening hint, not a veto: the setup
  stands.
No trade from flow: 4h and 1h down; price at the prior POC 21500.00; a bar nets +520 and closes
  21501.00 (4 ticks up) with a stacked buy run of 4: buyers are aggressive, but a long goes against
  the bias and a short has no setup. Flow changes neither the side nor the decision. Quote OFI not
  printed: unknown; book imbalance and any zero print: unknown.
```
