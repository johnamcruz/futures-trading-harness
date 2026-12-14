---
name: order-plan
description: Use when reading order_plan's numbers, or arming a plan at a level.
---

# Order Plan

## When to Use

- Planning or checking an order's stop, ticks, size and $ risk.
- Arming an entry at a level (`trade-lifecycle` says when).

## How It Works

| Tool | Arguments | What it returns | Script (people) |
|---|---|---|---|
| `order_plan` | `bars`, `symbol`, `strategy`, `side`, `accountId`? | a calculator for the order of a trade you chose (strategy and side are yours; it never picks, ranks, or advises): when that strategy is a candidate on that side on the last closed bar (or, for a policy strategy, its live ceiling), one line showing its working (entry reference, the stop and target in points and whole ticks, prices on the tick with a long's stop below the entry and a short's above, how the size was derived, $ risk) and the exact `place_order` arguments as JSON; refused, with the reason, when it isn't a candidate now, its rules fired the other side, the bars aren't the strategy's timeframe, their last bar closes more than a minute after the harness clock or is older than the gate's signal age, (a policy strategy) the ceiling is for another bar than the last closed one or than the last bar recorded for its timeframe (the gate's check), or the broker's tick specs for the contract aren't recorded yet (`search_contracts` / `get_contract` for it first, then call it again). It places nothing | `strategies.js plan <bars> --symbol MNQ --strategy <name> --side long [--account-id 7]` |

Its working includes the risk per contract. Never supply tick numbers of your
own. Round a stop away from the entry and a target toward it; bracket ticks =
`ceil(distance / tickSize)`, the same numbers in the rationale and the
brackets.

**Arming a plan** (armed entries on), written while price approaches the
cited level: state it on `compose_check`'s `arm` for this bar and side.
The record keeps it, and the order built from it (the runner's `planned`
entry's, or `order_plan`'s) carries the arm.

- **The order**: the composed `place_order` arguments with `customTag`
  `fth-arm:confirm-stop` (the default: once the push into the level makes
  its extreme, the runner places a stop-entry a few ticks off it; it fills
  only if price turns, and a break seen on a closed bar cancels it), or
  `fth-arm:limit` with `confirmed: <the read>` ending the rationale (a plain
  limit at the level, for a read confirmed before arrival, such as
  absorption seen on an earlier touch; only near price).
- **Not sent**: the gateway records the plan; the runner places it at the
  reaction, no model turn. One live per account and contract family.
- **Code sets the rest**: the stop and target are the record's (the
  existing stop rules, never widened); the invalidation is `arm.invalidation`
  (default the record's stop), the expiry `arm.expiresInMin` (default and
  most `armed.maxExpiryMin`). A plan stale or past its invalidation is cancelled.
- **The flow condition** (only when the run's flowConfirm is on; off, one
  stated is refused; on, one is required): `arm.flowCondition`, and
  optionally `arm.flowAgainst`, each a list of `{ "field", "op", "value" }`.
  `field` is a key the `Tape` words describe, `op` one of `>` `>=` `<`
  `<=` `==` `!=`. They read the values at your cited level since the arm,
  which grow with the window: prefer the against-normal values. The order
  is placed only when every `flowCondition` entry holds; a working one is
  cancelled once every `flowAgainst` entry holds. Write your reaction read
  (`flow-reading`) as the condition; its numbers are yours, never a fixed
  rule. A broker with no described level values refuses it.
- **Refused**: `[armed] ...` (the plan can't be armed, one already live, no
  compose record), or `[chase]`.

**Evidence** (docs/EXPERT-READS.md L12, 2024 replay entries): a fill within 8 ticks of the
level reached 2R about twice as often as a later one; a blind first-touch
fade was the worst trade measured. So the order is prepared near the level
and waits for the reaction (a confirming stop sits off the push's extreme,
which can be more than K ticks, `config/runner.json` `armed.chaseTicks`, from the level).

## Examples

```text
order_plan {"bars": "/home/u/.futures-trading-harness/bars/MNQ-3m.json", "symbol": "MNQ", "strategy": "<name>", "side": "long", "accountId": 7}
→ <name> long: 1 MNQ at market (entry ref 21503.25) | stop 21498.00, below the entry: 5.25 pts = 21 ticks ($10.50/MNQ contract), stopLossBracket.ticks 21 | target 21513.75 (2R): 42 ticks, takeProfitBracket.ticks 42 | risk $10.50 = 1 x 21 ticks x $0.50/tick (before fees) | size 1: the minimum; no account budget sizes a rules strategy (position-sizing: size 1 until the setup has 30+ reviewed trades)
  place_order arguments: {"accountId":7,"contractId":"MNQ","side":"buy","type":"market","size":1,"stopLossBracket":{"ticks":21,"type":"stop"},"takeProfitBracket":{"ticks":42,"type":"limit"},"rationale":"setup:<name> long at market from 21503.25 (the signal bar's close), stop 21498.00 (21 ticks), target 21513.75 (42 ticks), 1 MNQ risks $10.50"}
arm (made-up values): compose_check's arm {"kind":"confirm-stop",
  "flowCondition":[{"field":"<a key the Tape words describe>","op":">=","value":1.5}]}
→ the order carries fth-arm:confirm-stop: armed, not sent; the runner places the stop-entry at the reaction once the condition holds.
```
