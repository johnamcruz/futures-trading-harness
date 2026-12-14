---
name: gex-regime
description: Only with the code's gamma line, reads gamma as liquidity and range, vanna and charm as dealer flow, walls and flip as places; never a trigger.
---

# Gamma Regime

## When to Use

- The cycle prompt carries a line the code computed from its gamma
  source (`Gamma (code, ...)`): read it before any entry.
- No such line: say nothing about gamma or dealer positioning. A sign
  or a level from the plan, a search, the news, price or memory never
  counts.

## How It Works

**What it is.** The dealers' options positioning as of the prior close.
It cannot see positions opened today (same-day expiry trades among
them), and it does not update through the day. Copy each value; never
work one out from the others.

**Gamma is liquidity, never a direction:**

- `positive (soft)`, `gamma liquidity damped`: the dealers' hedging
  trades against the move. It tends to dampen: a narrower day.
- `negative (soft)`, `gamma liquidity amplified`: it trades with the
  move. It tends to amplify: a wider day.
- `unclear`: neither.
- `implied move`: the options' one-day expected move (about one
  standard deviation, often exceeded).
- IV: the 30-day ATM IV and the slope (same-day vs 30-day) are the
  state; same-day IV is noisy near expiry, so never over-read it; skew,
  when a line prints it, is demand for downside cover, never a side;
  the intraday change drives vanna.

**The dealer flow reads (no direction shown, never the side):**

- Vanna: the `vanna` clause says what the dealers trade if IV falls or
  rises 1 point.
- Charm: the `charm` clause says what they trade per hour into the
  close at an unchanged price; it grows near the close and into expiry.
- Their direction rests on the dealer side, assumed from open interest
  unless the line says signed positioning: they are context, never a
  directional vote; a signed source would not change that until
  measured.
- Neither picks the side, triggers, or turns a read against into for.
- The intraday IV change is `unknown` unless the `Gamma intraday` line
  prints it (its vanna clause is the flow for the change so far).
  Without it, vanna's direction from the IV change is unknown: the read
  uses the exposure levels and charm only. Never infer IV from price.
- `dealer net delta`: the delta they hold hedged; its sign comes from
  the sign convention, never a direction.

**Against price now** (the `Gamma levels vs price` line; copy it):

- The side of the flip, and each wall's distance in ATR: the nearer
  wall is the first place to read.
- Toward a wall, the hedging damps the move (long gamma) or adds to it
  (short gamma): how hedging works, not a measured edge.
- Below the flip the hedging turns shorter; a large same-day share
  makes today's levels matter most until the close (hypotheses, not
  measured here).

**Places, not triggers.** The walls, the flip and the same-day strike
are levels (the `Level` lines name them). At one, read the tape and the candle as at any level
(`levels-and-reactions`, `candle-reading`). They are mapped from the
options: zones, not exact ticks.

**The vote.** One of the context reads (`confluence-counting`), inside
that one vote, never a seventh. The Standard plan's target, from entry,
against the implied move:

- against: farther than the implied move;
- else neutral (a range read never counts for).

Walls, vanna and charm never vote (not measured). Never decisive.
Never picks the side (`htf-to-ltf`); never a size, a stop or an exit
(`position-sizing`). In the plan, the vote sits in context
(`trade-plan`); the flow reads are written as read.

**Evidence** (research outside this harness, NQ, 2021-25):

- Signed dealer gamma and the IV level went with the day's range in
  every year, not its direction; the IV level carried most of it.
- The intraday gamma state did not tell continuation from reversal in
  2024-25.
- Vanna and charm exposure levels, without the intraday IV change, did
  not tell direction in 2024-25. The live IV change, vanna's real
  driver, is untested.
- The sign is soft: it depends on the dealer-sign convention assumed.

So gamma reads range and day type (`day-context`), never a forecast of
direction.

## Examples

```text
No gamma line from the code -> nothing about gamma.
implied move 180 points. Long at 21800.25, target 22000.25 (200 points)
  -> farther than the implied move: gamma against (context).
negative (soft); implied move 240 points. Short at 21650.00, target
  21530.00 (120 points) -> within it: neutral.
vanna: dealers buy about 4544 NQ contracts if IV falls 1 point; intraday
  IV change unknown -> the vanna flow is unknown; no vote, never the side.
Price at the put wall 21200 -> read the tape and the candle there; never a trigger.
```
