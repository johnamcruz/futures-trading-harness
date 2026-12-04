---
name: trade-review
description: Use after every closed or cancelled entry (the gate blocks the next entry until it is reviewed) and at end of session - review against plan, write lessons.
---

# Trade Review

## When to Use

- After every closed (or cancelled, unfilled) entry: the gate holds
  the next entry until then.
- End of session: distil 1–3 lessons.

## How It Works

1. **Gather facts.** `search_trades` for the fills (P&L is on the closing fill;
   fees are separate), `search_orders` for what was placed and modified, and
   `journal_read {kind:"plan"}` / `{kind:"order_placed"}` for the plan and
   rationale.
2. **Look back before grading:**
   - **What you saw when you entered.** Autonomous: the cycle that placed
     the entry in `<FTH_HOME>/logs/cycles-<day>.jsonl` (match its time and
     `orders`), then its record in `logs/cycles/<day>/`: the prompt (the last
     10 bars, what fired and its confluence, the trend rule, your last 10
     decisions) and what you did. Interactive: the plan entry. Then the bars
     after the entry (the harness tool `bars_fetch` with `name`: "review", or the runner's file): was the read wrong,
     or the execution?
   - **Your recent trades.** The harness tool `lessons` (the instincts the
     reviews add up to: repeated mistakes, setup counts, lessons with their
     record) and `journal_read {kind:"review", tag:"setup:<name>"}` for this
     setup's last reviews. If the same
     `mistake:*` tag appears twice in the last 10 trades, write the lesson
     **now** (with the trades as evidence), not at end of day.
3. **Compute.** Risk $ = |fill − stop held| ÷ tickSize × tickValue × size
   (after `[protect]`, the plan's; the round trip's `r` uses the
   bracket's). R = net P&L ÷ risk. MAE <= 0, MFE >= 0 (R) from `get_bars` over
   the hold: MAE near -1R on a win = poor entry; high MFE on a loss = good
   setup, wasted exit; MAE near 0, MFE >= 2R = clean trend setup.
4. **The runner's exit is the plan.** The end-of-day prompt states it ("The
   runner's exit this run ..."; the head passes it to you; without it, the
   runner's log names each leg it cancelled). What the runner does to the stop
   and the target by that plan is not the model's drift: no `mistake:` tag
   and no remark for it. `mistake:plan-drift` is for a stop or target the
   model itself moved or cancelled (its own order in the journal or the cycle
   record).
5. **Grade the process (A–F)** independently of the result:
   - Was the trigger real (the plan's condition actually happened)?
   - Entry at the planned price ± slippage? Stop placed at the exchange at once?
   - Managed per the plan (no widened stop, no early panic exit, no moved target)?
   - Size per the position-sizing rules?
6. **Write the review** with `journal_add {kind:"review", contractId, orderId, text, tags}`
   (on the runner's, `by:runner`: no `result:` or `r:` unless the fills contradict it):
   - text: plan vs. actual, R, grade, what to repeat or change.
   - tags: exactly one of `result:win | result:loss | result:scratch (|R| < 0.2) |
     result:nofill`; `setup:<name>`; `regime:<primary>` (from the plan); the
     symbol; `r:<R net of fees>` (e.g. `r:-1.11`); any `mistake:<kind>`
     (`mistake:chased`, `mistake:no-stop`, `mistake:moved-stop`,
     `mistake:early-exit`, `mistake:oversize`, `mistake:rule-break`).
   The `lessons` tool turns these tags into instincts (the cycle line shows
   them only where no composed strategy runs): without them a review teaches
   nothing.
7. **Lessons** (end of session) with `journal_add {kind:"lesson", tags}`:
   advice about a read or a take/wait/pass decision, its sample in trades
   and days, and its condition in the briefing's own words. Never about the
   exit, target, trail, stop or size (the harness drops such a lesson), and
   no per-regime expectancy as a lesson (the counts are the instincts'). No
   lesson from a single trade unless it's a rule break.
8. Also review blocked orders: the server's (`order_blocked` journal
   entries) and the harness gate's (`<FTH_HOME>/logs/gate-log.jsonl`, FTH_HOME defaulting to `~/.futures-trading-harness`, with the
   checks that refused each). A block means the plan or sizing was wrong
   before a guardrail had to say so.

## Examples

```text
review: "Composed long MNQ: 1h up, at prior vah, 15m rejected prior vah up.
Plan: limit 21538.50, stop 21512.50 (104 ticks), target 21598.00, 1 contract, $52.00 risk.
Filled 21538.50. Stopped at 21512.50 after the 1h closed back below the VAH: 104 ticks =
$52.00 + $0.74 fees = $52.74 net loss, R = -52.74 / 52.00 = -1.01. Process B: reads true,
but the 15m candle's volume was 0.6x."
tags: ["result:loss", "setup:trade_lifecycle", "MNQ", "regime:trend-up", "r:-1.01"]

lesson: "trade_lifecycle 15m rejection on 15m volume under 1x: 1W/5L over 6 trades."
tags: ["setup:trade_lifecycle", "MNQ"]
```
