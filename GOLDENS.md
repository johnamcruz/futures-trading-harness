# Golden and fixture changes in feat/flow-read (for the PR description)

No decision logic, gate, sizing or exit changed; the Level lines, the swings line and the skill text are reads.

1. The `broker-bar-fields` skill's catalog line in `workspace/AGENTS.md` (description now "Use when a briefing has broker bar
   fields or swing values."): `tests/fixtures/golden/head-cycle.txt` changes only in the head prompt file's sha256 and the
   argv / `FTH_HEAD_PROMPT` lines that carry it.
2. The session profile's POC, VAH and VAL are now Level lines (config `levelStates.levels`), so every runner briefing
   that has them gains up to the nearest `maxLevels` (4 -> 6) Level lines. Changed goldens
   (`tests/fixtures/golden/views-*.txt`, `runner-replay-*-prompts.txt`, `runner-replay-premarket-unavailable.txt`): added
   `- Level session VAH|VAL|POC ...` lines only, plus, in the prompts, the two skill-text edits below. One line per
   golden that held a 4-line Level set is displaced by the 5th and 6th nearest (the `-` lines are Level lines that the
   larger set reorders; a Level line's own wording is unchanged for the old levels).
3. Skill text in the prompts: `levels-and-reactions` (the Level lines bullet names the session profile's levels and the
   POC's states; the IB line is unwrapped to pay for it, still under its byte cap 3459) and `vwap-volume-profile` (one
   sentence pointing the session profile's Level lines to the flow read), embedded in the replay prompts.
4. `tests/fixtures/prepare-off/main-outputs.json`: the same causes (every prompt carries them); regenerated from this
   branch's commit with `generate.js`; it names the branch commit and returns to main's squash commit after merge
   (the pattern of #371 / #375).
5. `tests/fixtures/config/pre-move.json` (config golden): `prompt.brokerFieldsBytes` 600 -> 1200 and
   `prompt.brokerFieldsShown` 6 -> 10 (the server's ten described fields; measured worst case 10 fields with 247-char
   words: summary line 2911 bytes, one bar's fields JSON 332); `prompt.situationalSkillBytes` 91238 -> 91360 (measured
   need of every trigger at once, +122); `levelStates.maxLevels` 4 -> 6, `levelStates.fieldBytes` 240 -> 360 (ten
   described fields on a probe bar: 229 bytes at 13-byte paths); new keys `levelStates.movingBars` (40),
   `levelStates.movingMinBars` (10), `swingValues.swings` (2), `swingValues.swingBytes` (360); `levelStates.levels` gains
   session VAH (high), VAL (low), POC (mid). Tunables `BUILT_IN` match config; no pin loosened.
6. `tests/plugin/trade-session-split.test.js`: volume-liquidity-analyst full-mode prompt cap 57211 -> 58491 (+1280: the
   skill's reading order and the profile entry read) and index mode 37139 -> 37288 (+149); every other role and the head
   trader's paths are within their bases. `tests/plugin/broker-bar-fields-skill.test.js`: skill body cap 3400 -> 4300.
7. Unchanged: `tests/fixtures/goal/*`, `no-platform-specifics*`, `PINS`.

## Review round (feat/flow-read, second commit set)

- `tests/fixtures/golden/views-*.txt`, `runner-replay-*-prompts.txt`: the Level lines now name "as it stood then (value)" when a
  developing level moved; far untouched session levels are gone and the fixed levels they displaced (prior VAL, 15m and 1h swing
  lows) are back (plain lines, unchanged wording); the flow values line no longer carries words and a words line follows it
  (golden bars with described fields only; the plain goldens have none). The `broker-bar-fields` skill text changed (reading
  order conditional on the server's words), which is in the replay prompts.
- `tests/fixtures/prepare-off/main-outputs.json`: regenerated from the branch (same causes).
- `tests/fixtures/config/pre-move.json`: `swingValues.swingBytes` is now `swingValues.lineBytes` (1300; the swings line's whole budget);
  new `levelStates.movingNearAtr` (4).
- `tests/plugin/trade-session-split.test.js`: volume analyst full-mode prompt 58491 -> 58567 (+76: the skill's reordered steps).

## Re-review round

- Goldens (`runner-replay-*-prompts.txt`, `head-cycle.txt`): only the `broker-bar-fields` skill text (step 2 and 3 wording, the
  swings example, the dropped second example) moved; the plain goldens carry no described fields, so no Level line changed
  (a Level line's "on this bar" tail needs described values, and the far-through flag only adds to lines that have them).
- `tests/fixtures/prepare-off/main-outputs.json`: regenerated from the branch (same cause).
- No config or cap changed. The swings line now keeps the latest bar apart from the chains (`latest bar (not a swing)`).
