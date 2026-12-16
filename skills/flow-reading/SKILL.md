---
name: flow-reading
description: Use when the briefing prints who traded aggressively (bars, the Tape line) - where every flow read starts.
---

# Order Flow Reading

## When to Use

- The briefing prints values the broker describes as who traded
  aggressively: the `Broker bar fields` line (`broker-bar-fields`), a
  `Level` line, the `Swings` line, the `Session path` line, the `Tape` lines.
- Price is approaching a marked level (`levels-and-reactions`): prepare the
  read before it arrives.

## How It Works

Order flow is the read at a marked level: the entry filter's flow step
(`trader-process`).
Price action confirms what we are reading from order flow. It never moves
a stop and never sizes a trade on its own. Present tense: what the bars
show, never what comes next. Thresholds are hypotheses. Every flow read
starts here; each signal's own read is its skill's.

**Only what the briefing describes exists.** A measurement that is not
printed, has no words, or is null is `unknown`, said plainly, never
assumed, never worked out from OHLCV, never guessed from a name. The
meaning of each value is the broker's words; this skill teaches how to read
what they describe against price.

**Reading order** (the entry filter's flow step; never moves a stop or
sizes a trade on its own; positive delta is not automatically bullish, nor
negative delta bearish), prepared while price approaches a marked level,
never mid-range (between levels or in the day's balance: observe, no
signal, nothing to confirm):

1. **Location**: the marked level, and why (`levels-and-reactions`). A
   signal off a marked level → no trade (a level to watch; never one found
   after).
2. **Context**: the day type and the range room (`day-context`; the gamma
   line); the running value's sign and slope (`Session path`: rising when
   above its value two quarter hours earlier). Context never upgrades a
   weak signal.
3. **Arrival**: the nets and runs into it; a big candle on a small net → a
   move without aggression.
4. **The reaction** to read at arrival, from the `Tape` line: absorbed or
   not, size refilling or pulled, the net fading or turning; on bars only,
   `exhaustion`'s swings read. A first touch with no reaction read → no fade (the
   blind fade measured worst).
5. **The signal**, or none: did price move for the volume traded?
   - aggression with progress → initiative (`momentum-and-volume`);
   - aggression taken, no progress → absorption (`absorption`);
   - aggression fading at an extension, or turning against the push →
     exhaustion, the other side stepping in (`exhaustion`);
   - weak, unknown or missing (bar volume alone too) → no signal: no trade.
6. **The plan, written before arrival** (`trade-lifecycle`): the side and
   the entry; armed, the reaction it waits for (`order-plan`).
7. **Enter with a resting limit at the level** (within K ticks), placed while the flow read holds, cancelled when it turns (with the flow condition on, `order-plan`; else it expires); never a market or stop entry, never a wait for a BOS,
   CHoCH or CISD. No 15m form true then (compose needs one): pass; never
   an untrue form. Past K ticks
   (`trade-lifecycle`'s `[chase]`): missed, pass (L12).

**Who is aggressive now**: buyers, sellers, or no read (near neutral,
unknown, or the bars disagree), from a described value against price. It
describes this bar, never a forecast (an earlier NQ 1m measurement, not
re-checked here: one-sided bars closed that way 93%, near-neutral ones
66%; the next bar followed 49%). At a burst, absorbed and a real push look
alike: state the side, not which; the reaction decides which. Price against it (a close through the absorbed level, the net the break's way, unrecovered; no progress after initiative) confirms nothing: the signal failed, no trade.

- **Approach, absorption, trigger** at a marked level (`absorption`; NQ points; "vs recent": the field, else the printed bars' `V`, its limits too; "strong": its ratio where described, else any run):
  - context: compression into the level, the running value tilting its way;
    for continuation, a trend with an owner (an earlier stacked run, the
    running value rising steadily, not vertical; no run and a flat or diverging running value, both printed: on air, no continuation; the run unprinted: the running value and the 15m structure (`pullback-vs-reversal`) decide);
  - approach: a pullback, the push's net shrinking bar by bar, volume low
    vs recent (fast: better); an attack at an extreme, loaded net, runs its way: watch;
  - absorption: volume high vs recent, a narrow range, no new extreme,
    the net shrinking, then neutral or slightly its way while price holds, the running value flattening,
    the defender refilling on the Tape (clearest: a big-net bar piercing, closing back): watch, no read yet;
  - trigger: the first bar with a clear net turned (small: none), a strong run past the absorption range, volume over the absorption bars', the running value turning: the read
    (price confirms: a far-third close past the prior bar); plan a
    limit at the level once it prints. No trigger: no read here (step 5 stands);
  - after a run through the level, held on the pullback if: volume low
    vs recent (under half the run bar's), no run
    against, no close past the stack zone's far edge, the net turning
    back; heavy volume, run and net against: a counterattack;
  - a 3-5 point pierce closing back, no run against: a sweep, not a
    failure;
  - not this: low volume, no progress; a V turn without 2-3 heavy bars
    held in 3-5 points; a break with none before; a high ratio on low volume (a vacuum); a climax (`exhaustion`);
  - trend day: continuation; rotational or spent day at an extreme: a fade.
- **Pullback, not a turn** (hypothesis): on a with-bias trend, a pullback
  with no stacked run against and the `Pullback` line's volume `falling` is
  no read against the side.
- **Failed breakout**: price trades through a level and closes back inside
  (`breakout-vs-fakeout`); the break's aggression fading or flipping
  confirms it; still printing at the close: no signal to fade, no trade.
  A failed breakdown is the mirror.
- **After a stop** at a level and side: no new read there today.

**Where the values are** (each field's meaning: the broker's words, printed
once): `Broker bar fields`, the last 3 bars, oldest first; a `Level` line,
the bar its state names (while recent) and "this bar" when the latest
closed bar is at or within reach of the level; `Swings`, each swing's own
bar, `->` joining this session's, `|` its start, the latest bar apart;
`Session path`, the first values at each quarter hour (the last eight),
the latest bar apart; `Tape`, each marked level in reach over its window
(`no trades near`: no test), then the words.

**The bar measurements** (no words on the line: unknown):

- **Trade delta** (per bar): one bar's net, not a trend. With price: net
  and progress the same way → with the move; a big net on a small move →
  `absorption`.
- **Cumulative delta** (the running sum of the bars' nets since a stated
  start, as the words say): compare it only within one session, never
  across a restart or a null; in regular hours the regular-session value;
  it can be null, for whole sessions too. With price: a new extreme it does
  not make → `exhaustion`; rising while price stays flat → pressure
  absorbed in the range (`absorption`).
- **Trade OFI** (one bar): size-free, so a few trades can swing it; read it
  with the bar's volume. With price: as the bar's net.
- **Quote OFI**: quotes, not trades; orders can be placed and pulled
  (spoofed). With price: a hint only; it counts when the trade measures
  agree.
- **Footprint data** (per-price summary of the bar): stacked runs (3 or
  more in a row is stacked, unless the words state another convention; a
  take never needs a run of 3) and the bar's own POC; short runs are noise.
  Each run is the broker's flag at its words' fixed ratio (an
  imbalance: the diagonal); its weakest level's ratio: 4 or more strong, under 4 weak. Judge a run
  by its volume and volume vs normal together, with the bar's volume
  and net and the Tape: a run on a dozen contracts is noise; one on
  hundreds, high vs normal, at a marked level is read. Vs normal is
  against the session so far: it reads high early (runs are common at the open: weigh them by volume and context) and on few baseline minutes;
  weigh it by that. Real when price displaced in proportion
  (`momentum-and-volume`). With price: runs the move's way at its level confirm it; runs against weigh against. No per-price cell is described: never claim one or a
  zero print.
- **The stack zone** (a run's low to high): context
  for the marked level the run broke (Approach, absorption, trigger),
  never a level or a read on its own bar.
- **Volume vs recent**: 1.5 or more, urgency; under, none. Null early in the session: unknown; at the regular open it reads high (thin overnight bars).
- **Large buy/sell prints**: a share of the bar's volume (the words give
  the print size). Big orders are split, so a low share proves nothing.
  With price: a high share with a move that holds is with it; at a level
  that does not move, `absorption`.
- **Book imbalance**: `unknown` unless the broker's words describe it.
- **Completeness**: an incomplete bar's flow values are null and say
  nothing.

**The tape at the level** (each `Tape` line; a failed read: `unknown`):

- **Traded at and near the level, by side**: the aggression into it;
  little traded is no test yet.
- **Progress past it from the side it came, and the window's high and
  low**: how far the push got; with aggression, acceptance building
  (`breakout-vs-fakeout`).
- **Resting size, added, pulled, refilled**: who defends it; it counts once
  it rests and trades, never on display alone (spoofed; pulled: no support, any cause).
- **The largest print**: one print, its side and price, against the
  session's mean print; a hint only.
- **The last 30 and 60 seconds' net**: the side pressing now; fading or
  turning against the push is the reaction's event.
- **Against normal**: over the normal its words name (`its normal:`,
  as served).

**Evidence**: as a mechanical confirmer not shown to work (an earlier
26-month measurement, not re-checked here); reading a stated meaning as the
signal is untested; never an edge. A mechanical price-only turn at levels
stayed under 2R break-even (outside research, NQ 2021-25).

## Examples

```text
No trade: 4h and 1h down; at the prior POC 21500.00 a bar nets +520 and closes 21501.00 (4 ticks
  up) on a stacked buy run of 4: buyers aggressive, but a long is against the bias and a short
  has no signal. A signal never sets the side. Quote OFI not printed: unknown.
```
