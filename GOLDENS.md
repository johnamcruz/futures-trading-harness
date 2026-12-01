# Golden and fixture changes in feat/flow-read (for the PR description)

Cause of every change: the `broker-bar-fields` skill's catalog line in `workspace/AGENTS.md` (its `description` changed:
"Use when a briefing has broker bar fields or swing values."), which is part of the head trader's prompt and the
cycle transcripts. No decision logic, gate, sizing or exit changed.

- `tests/fixtures/golden/head-cycle.txt`: only the head prompt file's sha256 (and the argv / `FTH_HEAD_PROMPT` lines that
  carry it) changed, in each harness and cycle kind. No other line moved. Regenerated with `FTH_UPDATE_SNAPSHOTS=1`.
- `tests/fixtures/prepare-off/main-outputs.json`: the same cause (the AGENTS.md line is in every prompt: transcript and
  state hashes, +21 chars each). Regenerated from this branch's commit with `generate.js`; it names the branch commit and
  returns to main's squash commit after merge (the pattern of #371 / #375).
- `tests/fixtures/config/pre-move.json` (config golden): `prompt.brokerFieldsBytes` 600 -> 1200 and
  `prompt.brokerFieldsShown` 6 -> 10 (owner-approved display of ten described fields); new keys `swingValues.swings` (2) and
  `swingValues.swingBytes` (520). Tunables `BUILT_IN` match config.
- `tests/plugin/trade-session-split.test.js`: volume-liquidity-analyst full-mode prompt cap 57211 -> 58068 (+857, the
  skill's reading order); index mode and the head trader's per-path loads are within their bases.
- `tests/plugin/broker-bar-fields-skill.test.js`: skill body cap 3400 -> 4200 (measured 4132 -> under 4200 after edits).
- No change to `tests/fixtures/goal/*`, `no-platform-specifics*`, `PINS`, or any other golden.
