# Training

How to train the model with the replay: what to run, in what order, and how
to read what comes out. The replay is the live harness on replayed data
(`docs/OPERATING.md`, "Replay"); training adds presets, a preflight and reports on top of
it. Where a feature is phase 2's (not merged yet), this guide says so and
names its branch.

## 1. Overview

One replay, two presets: the replay config's `stage`.

- **Stage 1, learn to trade.** The model practises composing trades
  (`trade_lifecycle`) from its skills on curated setup moments, and is checked
  on held-back months.
- **Stage 2, pass prop.** The same runs, plus the account layer: account
  states (each practice day starts from a state drawn from the model's own
  30-day Monte Carlo paths), account facts and prop risk rules.

Stage 2 starts only after stage 1's exit test passes on a validate run.
Both stages use the same curated lists throughout.

The data split (`config/schedule.json`, read through
`scripts/lib/schedule.js`; see "The schedule is config" below):

| Window | Dates | Use |
| --- | --- | --- |
| practice-train | 2020-01-01 to 2024-07-01 | practice runs, the experience index |
| practice-validate | 2024-07-01 to 2025-01-01 | validate runs (`--validate`), counted |
| test | 2025 | sealed: 3 judging looks |
| final | 2026 | sealed: 1 judging look, after a test pass |

A learning run lies inside one window. A replay outside the split declares
`"learning": false`.

**Lessons use days of their own** (`learning.reserved` in the schedule,
`scripts/lib/learning/lesson-days.js`). Inside practice-train a lesson is
learned (the reviewer proposes it) only from teach days, 2021-05-24 to
2022-07-01 (287 sessions: the setup gallery's teach split, where the skills
were tuned, so a lesson learned there is judged elsewhere), and judged only on
the reserved judging days, 2023-02-01 to 2023-12-01 (two windows, 107 and 109
sessions; the keep rule's floor is 90). Everything between and after is never:
the gallery's dev and test months (2022-07 to 2023-02: its rows were never
opened, though replays and checks ran on some days), and the buffer and the 2024
paired-replay days with the rest of 2024-H1 (2023-12-01 to 2024-07-01), then
practice-validate, test and final. The embargo: the 4h and 1h reads in a
briefing look back about 21 days (504 hours, 514 with the runner's margin, `mtf` `HISTORY_HOURS`), so no judge day sits
within that of a learn day (7 months apart) or of the first paired day,
2024-01-02 (32 days); a test holds both gaps.

The judging windows are not virgin days, and no day in the open history is.
Each judge range lists in the schedule, in a machine-readable `touched` list,
what named its days before, and every source has a strength (one map,
`STRENGTH` in `lesson-days.js`, kept equal to the schedule's list of sources).
A STRONG source put a model, a skill text or a read check on the day: a replay,
a gallery card (with a model answer), a goal-regression fixture run, a skill's
worked example, the stage-1 quiz pilot, a study. A WEAK source never did:
`census` (the setup gallery's candidate scoring, outcome fields), `fixture` (a
test of code on real bars, the alignment census bars among them), `research`
(the research documents' aggregate censuses over every bar of a window; weak, not
`study`, because they read no day by itself and would otherwise mark every day
strong) and `tuning-ledger` (planned tuning looks that name a window; the keep
replays behind them never ran: each such loop's iteration is not done, and no
2023 cycle day is in their logs; the loops that finished tuned 2022-09 to
2022-11). A day with only weak touches counts as untouched. The ledger and the
research censuses name whole windows, so the counts below are day by day.
`touchedDays(range | window, { strength })` returns the days with their sources
(`'strong'` keeps the strong ones) and `cleanDays(window, { sessions })` the
judge days with no strong touch; `sessions` (the data-store session dates of the
window) is required, with no weekday fallback, so PR 2 must pass its list. The
judge takes the strong list as its `touched` and lists every source in the verdict.
A later schedule may never remove a strong touch of a judge day or relabel it to
a weak source, and a source that is strong stays strong (tests against the base
branch).
Counts (data-store sessions 107 and 109; weekdays 108 and 109, the store having
a holiday session or two that weekdays do not): `judge-1` has 37 strong-touched
sessions, 57 weak-only, 13 named by nothing, so 70 clean (no strong touch; 71 of
the weekdays); its whole window is also named by 38 planned ledger looks and the
research censuses. `judge-2` has 51 strong, 53 weak-only (36 census only, 4
fixture only, 13 both), 5 named by nothing, so 58 clean; no ledger look.
The stage-1 quiz pool (2023-03 to 2023-12), pre-registered, overlaps both
windows: once a quiz result selects skill text these days are used by it, a real
conflict. Research documents and the entry-rule alignment fixture read these
days too: the claim is that no lesson was learned from them, not that no skill
read them. What a verdict means: lessons are clean (learned only on learn days,
embargoed from the judge days), and a lesson is judged by the paired comparison
with and without it on the same skills; absolute levels are not claims. The
windows are an older regime than today's market, said on every verdict.

`lessonDay(day)` and `lessonUse(from, to)` answer `learn`, `judge` or `never`
(a window with no end is refused, never a one-day window), one answer per day, so the two sets never meet;
`assertUse('lessons', from, to, 'learn' | 'judge')` refuses any other use with the
reason; `reservedRanges()` lists the learn and held ranges, and `judgeWindowsOk(from, to)`
says whether a window may judge. A test compares
the schedule with the base branch: a changed file has a new version, the sealed
parts are identical, and (once a base has `reserved`) held days are final (never
teach, judge or unlisted), a teach or judge day is never unlisted (a judge or
teach day may become held), and teach and judge never swap; days the base left
unlisted may take any use. Known gaps, scheduled: practice and index runs on
judge or held days are not refused (`assertUse('practice' | 'index')` checks the
role only; the curated practice list and the early `s1-sonnet-01` run read these
days), and nothing calls `assertUse('lessons', ...)`, `lessonUse`,
`judgeWindowsOk`, `touchedDays` or `cleanDays` in production yet (PR 1b, 4 and 5 wire them).
Judging rounds on the two windows are to be counted and capped in PR 5, the cap
read from config. The reserved ranges are clipped to
practice-train when read, and the committed ones are tested to lie inside it.

## 2. One-time setup

Set up the harness, the replay broker and the model server as `docs/OPERATING.md`
describes ("Setup", "Replay") and `docs/BACKTESTING.md` (the bar data). Your
model and machine settings stay in your own local config, never in the repo.
The replay driver passes the account's limits (`max_contracts`, `daily_loss_limit`) to the replay broker through the variables its `brokers.json` entry names (`limits`; `mcp-configs/README.md`): change a limit in the account file, once. The size limit is the smallest `max_contracts` among the run's symbols (the broker has one size limit); an account that states none for them refuses a learning run. The preflight's `broker-limits` check confirms the broker reports them, and fails a learning run on a replay broker it cannot read.

**Curated lists.** Code scans history for setup moments, then picks seeded,
year-balanced lists:

```bash
node scripts/curated-lists.js scan --bars <NQ 3m series> --root MNQ --from 2021-04-01 --to 2024-07-01 \
  --use practice --out moments-practice.jsonl --jobs 10
node scripts/curated-lists.js scan --bars <NQ 3m series> --root MNQ --from 2024-07-01 --to 2025-01-01 \
  --use validate --out moments-validate.jsonl --jobs 10
node scripts/curated-lists.js build moments-practice.jsonl --use practice --seed 1
node scripts/curated-lists.js build moments-validate.jsonl --use validate --seed 1
node scripts/curated-lists.js show <FTH_HOME>/experience/curated-practice-<fingerprint>.json
```

The scan takes about 1.5 to 2 hours with about 10 jobs (an estimate). `build`
writes `curated-<use>-<fingerprint>.json`. The fingerprint is a hash of the
document's content: a list that changes after it was built is refused, and a
run keeps the list it pinned. Regenerate only when the code that defines a
setup changes (`scripts/lib/learning/curated-moments.js`,
`curated-lists.js`). Re-running
for any other reason gives you a different list, and your runs stop being
comparable.

- **Same bars as the replay.** Scan the lists from the same bars the replay
  broker serves the model. Today that is the replay server's CSV series:
  back-adjusted 1-minute files per root, with the 3-minute files derived from
  them. Scan the NQ 3-minute series as root MNQ: MNQ trades at NQ's prices.
- **Regenerate if the source changes.** If the replay is switched to the
  raw-price derived store, regenerate the lists from that source, so the two
  always match. The preflight's `curated-source` check compares the list's
  moments with the bars you give the run (`--bars`): a moment whose decision
  bar closed elsewhere than its entry means another series, and the run is
  refused. Give the run the bars the replay serves, so the check sees what the
  model sees.
- **History coverage.** The history starts 2021-04 (`data.start` in
  `config/schedule.json`), and no session starts before `data.sessionsFrom`
  (2021-05-24: the replay store's first bar, 2021-05-02, plus the 4h and 1h
  reads' 504-hour window), so practice-train effectively covers 2021-05-24 to
  2024-07. Before it the 4h and 1h read from a few days of candles (no EMA50:
  a range where the full history reads the trend); the replay driver, the
  training preflight, the curated-lists scan and the training loop's
  `probe.trend.from` refuse an earlier start, naming the date.
  This warm-up rule is what protects replay and training from short
  history today; the multi-timeframe read itself still reads a short window
  (a "not ready" read for a frame short of its window or its EMA50 is a
  follow-up: it needs test fixtures with three weeks of bars).

The standard trade each moment measures is a limit held the strategy's
`valid_bars` base bars after its bar's close, the plan the gate allows (the
history library measures it the same way).

**The experience index.** This is the record of the model's own past
decisions. It is built only from practice-train runs' experience logs, and
it is walk-forward: a bar is shown only the days before its session.

```bash
node scripts/experience-index.js build <run home> ... --seed 1    # -> <FTH_HOME>/experience/index-<hash>.json
node scripts/experience-index.js show <index file>
```

A curated run's moments are picked outcome-balanced, so its decisions are
weighted back to natural rates by its curated lists document: add
`--lists <curated lists file>` to the build. Without it, or for a document
built before it recorded its candidates' outcomes, they are counted but never
rated.

A run names its index in `experienceIndex` and pins it when it starts. With
no index, the run is the "without" arm.

## 3. Preflight

Before every learning replay, the training preflight checks that the run is
set up for both goals. `scripts/replay.js run` runs it before the learning
gate and refuses to start on any FAIL. Nothing is seeded and no look is
taken. You can also run it on its own:

```bash
node scripts/training-preflight.js --config replay.json --bars MNQ=<the run's 1m bars> [--validate]
```

Each check prints one line:

- **PASS**: the check holds.
- **FAIL**: the check doesn't hold. The run is refused, and the line says why.
- **WARN**: something to look at (a skill under its minimum in the curated
  list). Never refuses.
- **N/A**: the feature is on a branch not merged yet ("not available (needs
  <branch>)": the composed scorecard), or the check doesn't apply to this run
  (the head prompt on a harness other than opencode, or full role-skills mode;
  the account states on a run without them). Never refuses. Every other
  feature is merged and judged: a run without it FAILs.

The checks:

- strategy, and its `valid_bars` (1 to 5)
- the skills crosswalk
- the head prompt, its four composed reads and the lookup it lists (`candle-reading`; opencode, index mode)
- generated adapters in sync
- no web in the replay (`no-web-in-replay`): the replay step's permissions let
  no agent search or fetch the web, and the news analyst is not launched (a
  replayed date's news is on the web). It reads the user's own config each
  CLI inherits too: a shell or fetch-like MCP tool it allows, or an MCP server
  other than `broker` and `harness`, FAILs (Claude Code loads only those two in
  a replay; Codex runs with its network off and web search disabled). A custom
  command FAILs a learning run unless the replay config attests `noWeb: true`
- the facts (a sample briefing on the bars you give: 1h, 4h, 15m, 3m and 5m,
  VWAP, FVGs, briefing age)
- the curated list (its fingerprint, market, use and lists), and its source
  (its moments' entries against the run's bars; N/A with nothing to compare)
- the split window
- latency (charged on every learning run)
- practice mode
- the library display (shown only on an evaluation's arm, `--evaluation`)
- the experience index, its exit plan the run's (its decisions scored under
  the exit the run's composed trades are managed by)
- the risk record (N/A when `riskRecordDisplay` is off)
- the ledger look
- the stage (stage 2's own requirements: the account states on a
  practice-train run, the prop risk rules and the Monte Carlo)
- the composed scorecard (N/A until `fix/scorecard-composed`)
- `prop_portfolio` and its rulebook, and the rulebook's missing keys
- the account states (N/A on a run without them): the document the config
  resolved, drawn on the account `prop_portfolio` trades, from practice-train
  runs only, under the gate's loss limits now, every bucket the paths have
  given a day of the run
- the account facts: the attempt line the runner shows (from a real attempt
  record and snapshot, on the run's after-losses draw when it has one) holds
  the balance, floor, cushion, profit, the day of the attempt, the profit
  needed, the daily and soft room, today's trades, losses and streak, and
  nothing that says the state was drawn
- the Monte Carlo
- the adapter (N/A with none selected): the selected fine-tuning adapter's
  manifest is valid, current (its skills and prompt digests the harness's
  now) and validated (section 9)

The 5m facts need a 1m data lane in the runner config
(`{ "timeframe": 1, "trigger": "data" }`) and one-minute bars in `--bars`, as
live. Each start (and each resume) appends its result to the run home's
`preflight.jsonl`. A resume runs the preflight again, so give it `--bars` again.
The training loop (`scripts/train-loop.js`) runs the same preflight before each
champion run; its facts read the loop's data source (`evaluator.data`; the evaluator is `scripts/lib/train/evaluator.js`, whose
logic is in `scripts/lib/prop/`, not the retired backtester prop runs), and are
N/A ("no bars given to the loop") without one. A loop's replay config sets
`practice` like any practice-train run.

## 4. Stage 1: learn to trade

The `stage: 1` preset needs:

- a practice-train or practice-validate run;
- a curated list on practice;
- latency charged;
- the history library hidden (`libraryDisplay` off);
- the risk record hidden (`riskRecordDisplay` off);
- no `prop` attempt.

It defaults `latency` to true and `libraryDisplay` and `riskRecordDisplay` to
false. An explicit value that contradicts the preset (`"learning": false`,
`"latency": false`, `"libraryDisplay": true`, `"riskRecordDisplay": true`, or
a `prop` in stage 1) is refused, never silently changed. `stage` is part of the run's hashes.

**A practice run.** The run's window must hold every moment of the list
(its start at or before the list's first window), and lie in one window of
the split: here to just before practice-validate. A start in the bars' first
days fails the preflight's facts check (no completed 4h candle and no VWAP in
its sample briefing yet), so start once the bars have that history. The run
trades the runner's default sessions, the ones the scan used. A narrower
`sessions` leaves windows with no decision time, and the run is refused.

```json
{
  "runId": "s1-practice-01",
  "workDir": "~/fth-replays",
  "broker": "backtester",
  "stage": 1,
  "start": "2021-05-03T00:00:00Z",
  "end": "2024-06-29T00:00:00Z",
  "practice": { "mode": "setup-focus", "setupTf": 15, "quietSample": 0.15, "seed": 1 },
  "curatedList": { "file": "~/.futures-trading-harness/experience/curated-practice-<fingerprint>.json", "list": "mix" },
  "experienceIndex": "~/.futures-trading-harness/experience/index-<hash>.json",
  "autotrader": {
    "harness": "opencode", "model": "", "symbols": ["MNQ"], "account": "1", "timeframe": 3,
    "lanes": [{ "timeframe": 3, "trigger": "bar" }, { "timeframe": 1, "trigger": "data" }],
    "premarketAt": "08:00@America/New_York", "eodAt": "15:50@America/New_York"
  }
}
```

```bash
node scripts/replay.js run --config s1-practice.json --bars MNQ=<1m bars>
```

**A validate run:** the same, with a window in practice-validate that holds
the validate list (for example `"start": "2024-07-01T00:00:00Z"`,
`"end": "2024-12-31T00:00:00Z"`),
the validate list (`curated-validate-<fingerprint>.json`), `--validate` and
`--candidate <name>`, the name of the skill version being validated. Every
validate run is a look, logged in the ledger and counted.

**At the end of the run**, the replay prints:

- **Skill usage.** For each skill: used, correct, wrong, missed and outcome
  (the skill-usage report, `scripts/lib/learning/skill-usage.js`; the same
  report runs alone: `node scripts/skill-usage.js <run dir>`).
- **The scorecard summary.** Decisions, agree, disagree, unchecked.
- **R by setup.** For each setup step's skills: the decisions with an R,
  how many were entered, and their mean R.
- **The stage-1 exit test,** on a validate run only.

**The exit test** (owner-confirmed). The thresholds live in one place:
`EXIT_TEST` in `scripts/lib/replay/stage.js`.

| Test | Threshold |
| --- | --- |
| Average winner | at least 1.8R, realized |
| Expectancy | at least +0.3R per entry, and the lower bound of its interval above 0 |
| Correct-read rate | at least 0.80 of the composed decisions with every read true |
| Process adherence | at least 0.80 scorecard agreement |

Planned reward:risk (at least 2R) is printed as a sanity line, not a
criterion: `min_rr` already enforces it. The correct-read rate counts
decisions, not reads: a decision passes only when all its reads are true, so
many trivially true reads can't carry a false one.

**Pooled over the candidate's validate runs.** The test is never judged on
one run alone: each retry of a run would be a fresh chance at a false pass
(about 1 to 2% a run at zero edge). It pools the candidate's validate runs
from the ledger, the first 3 only (`VALIDATE_RUNS_PER_CANDIDATE` in
`scripts/lib/learning/looks.js`). A later run of that candidate is not read
and can't change the verdict. The runs are read from their run homes beside
this one (the same `workDir`); a counted run that isn't found makes the test
fail. A run without `--candidate` is its own candidate, so its retries never
pool and its test can't pass. A new skill version is a new candidate. Give
the candidate's runs different windows: two runs of the same days add
correlated samples, not independent ones.

Each threshold reports PASS only over at least 20 samples. That is the
experience index's `MIN_N`, the same rule a cell needs before it shows a rate.
Below 20 it reports "insufficient sample (n)", never PASS. The average winner
needs 20 winners. At the thresholds' own profile (winners 1.8R, losers 1R,
+0.3R a trade: a 46% win rate) that is about 43 entries on average and 53 to
reach it nine times in ten (61 at a 40% win rate). Plan for 50 to 60 entries
across the pooled runs, and they must be distinct: runs over the same days replay the same
moments, so each (day, moment) counts once (the report says "overlapping validate windows:
counted once"). The expectancy's
interval is the experience index's day bootstrap (90%, whole trading days
resampled), so it also needs 10 distinct days (`MIN_DAYS`). Process adherence
is N/A until the scorecard scores composed setups
(`fix/scorecard-composed`), and the test can't pass while any line is N/A.

**An A/B of a skill change.** Run two replays with the same stage, seed and
list. They differ only in the skill. Score each one
(`node scripts/replay.js scorecard <run dir>`), then compare them with the
paired test in `scripts/lib/train/paired.js` (`pairUp`, `judge`), the same
test the training loop (`scripts/train-loop.js`) applies. There is no
standalone compare command yet. Keep the change only if it is measurably
better.

**A skill edit needs the owner's OK** before it is made or kept.

### Propose–Probe–Compose

Stage-1 tuning, inside the training loop (section 6): find good skill
and desk-role edits faster without loosening the bar for keeping one. A cheap screen
first, then the strict test. The LLM proposes; code judges every step.
It is on when the loop config has a `probe` block
(`scripts/lib/train/probe-config.js`), and it needs `modelScore`:

```json
"probe": {
  "replay": "s1-practice.json",
  "windows": [{ "from": "2021-05-03", "to": "2022-09-01" }],
  "k": 4,
  "parallel": 1
}
```

`replay` is a stage-1 practice config with a curated practice list (as in
"A practice run" above), and `windows` lie in practice-train. Each window is
a run of that list, so it must hold every moment of the list (a run refuses
a list with moments outside its window): with a list over all of
practice-train, that is one window spanning the list, as here. The
windows share no session date with the keep rule's `tuningWindows` (the
config refuses an overlap): the dates edits are found and screened on never
judge them. Here the probes take 2021-05-03 to 2022-08-31, and the keep
rule's windows (section 6) lie after them. Its
`autotrader` must be the loop's (leave it out to use the loop's), so the
probes and the keep rule run the same model and runner config. Each
iteration of the loop then runs these steps (`scripts/lib/train/probe.js`):

0. **Split.** The curated moments are split by session date, by a seeded
   hash (the loop's `seed`), into a probe half and a confirm half, both in
   practice-train. Each half is written once per loop as a curated list of
   its own (`scripts/lib/train/probe-halves.js`: the source's moments of
   that half only, fingerprinted again), so a side replays only the half it
   is judged on: the champion each half, every edit the probe half, the
   combined change the confirm half. No edit's run holds a confirm moment.
   The iteration's `probe-report.json` records the seed and each half's
   dates, read from the list before any run. Give the windows enough session
   dates for both halves (a half with too few decisions shows no gain; a
   half with none is `inconclusive` and nothing is replayed).
1. **Findings.** The champion replays the probe half. Its skill-usage
   report and scorecard give the skills with the most misreads, misses and
   wrong-reason refusals (`scripts/lib/train/findings.js`). A refusal is
   credited to the skills whose reads the model composed at that bar. Each
   finding is placed on the step of the trading flow it blocks
   (`scripts/lib/train/flow.js`: bias, location, setup, entry, stop, target,
   then risk and execution, the desk's steps after the plan). The
   champion's confirm half runs only once a round has a combined change.
2. **Propose.** One proposer call (the `design-self-review` skill's probe
   prompt) writes up to `k` small, independent edits, each to one skill or
   to one desk role's body. The prompt gives the flow in order and the
   findings grouped by the step they block, and asks for the earliest
   step's fix first. Each edit targets one finding and carries a tag: the
   skill (or `agent`, the role), the finding and the edit's kind
   (rewording, example, rule or removal). A finding that names a skill or a
   role takes only that one. Code checks every edit
   (`scripts/lib/train/probe-edit.js`): one document, no new numbers
   (in digits or words, such as "three bars" or "half"), condition → action
   lines of at most 120 characters, a removal that removes, the frontmatter
   untouched, and the skill's byte cap (`scripts/lib/skill-caps.js`, the
   same caps the basics-skills test enforces) plus a small growth budget
   (`probeEdit.growBytes` in `config/training.json`): room for the rule or
   example a misread needs, even in a skill already over its cap. Only an
   edit that helps is kept, and its PR's checklist asks the reviewer to trim
   the bytes back before merging, so no role prompt grows. An edit probed before is not run again.
   A desk role (`agents/<role>.md`: the three analysts, `risk-manager` and
   `trade-executor`, never the reviewer, the researcher or the calendar
   analyst) is checked as well by `scripts/lib/train/agent-edit.js`: its
   frontmatter byte for byte (its tools, so only the executor ever holds
   order tools, and its skill lists), its "Load the skills" sentence, every
   heading, fenced block and paragraph naming a report format (VERDICT,
   FACTS, EXECUTED, ABORTED, PLAN, CYCLE RESULT, a line starting `Size:` or
   naming it, and a verdict word in code or quotes) unchanged and none added,
   no second `---` block in the body, no skill named that its lists don't hold
   (in code, as "the <name> skill", a hyphenated name written plainly, or a
   one-word name right after a load verb such as "read" or "use", so the word
   in ordinary prose never counts), no new number (in digits, words, vulgar
   fractions or roman numerals), and its body at most its size plus the
   growth budget.

   **What stays editable, and what guards it.** The judging prose is the
   role's reasoning and is editable: the risk manager's veto conditions
   (when to approve, when to veto, when to cut the size), and the
   executor's prose. No format guard protects them. A change there is held
   only by the code gates, which no edit can loosen, and by the keep rule.
   The gates are the approval cap (the order is never larger than the size
   phase 2 approved), `[min-contracts]`, the composed reads the gateway
   re-checks, and the contract match an exit needs. The edit's tree is synced (`sync-harness`), so every harness's
   adapter carries it, and it is probed, composed and kept exactly as a
   skill edit is.

   **Its question, written first.** Each edit carries the quiz question it
   teaches (`question`: the shape of a Part A question of
   `config/context-quiz.json`, `layer`, `prompt`, `text`, `rule`, `anchor`,
   `required`, `forbidden`; `scripts/lib/train/probe-question.js`), one the
   model would answer wrongly before the edit and rightly after it. It is
   metadata: the proposal's id is the edit's alone, so duplicates are found as
   before. A missing or malformed question makes the edit invalid, with the
   reason named. Its id is code's (`e-<proposal id>`), never the proposer's.
   Its `required` and `forbidden` patterns are bounded: each at most the quiz
   file's `gate.maxPatternChars` (120) characters, and written in the
   pattern grammar (`scripts/lib/train/pattern-grammar.js`, a whitelist:
   anything else is refused with the rule it breaks): literal text and
   escaped punctuation (one letter may be optional: `needs?`; no whitespace
   but the plain space, never at a group alternative's edge or beside
   `\s`, so repeats of `\s+` stay disjoint), `\b`,
   `\s`/`\s+`/`\s*` only between literal text, character classes with
   at most `?` after, groups of literal alternatives (`(a|the)`) with at
   most `?` after, `^` and `$` at the ends, at most `gate.maxOptionals`
   (3) optional parts, and at most `gate.maxGaps` (2) wildcard gaps
   `.{0,N}` (or `\w{0,N}`, `\S{1,N}`), N at most `gate.maxGapChars`
   (60), each preceded by literal text or the start and followed by literal
   text; an unbounded `.*` or `\w+`, a repeated group, a lookaround or a
   back reference never. Each `required` one also holds a literal
   word: a run of `gate.minLiteralRun` (4) letters or digits in every
   alternative, escapes, classes and optional parts not counted (a `.` or
   `\bno\b` would match any answer), and is tested on the champion's
   prompt line by line, each line cut at `gate.maxGradedLineChars` (a gap's
   bounds are no numbers the question adds). The grader fails, ungraded, any
   answer line longer than `gate.maxGradedLineChars` (1000), with the
   reason (a cut line could hide a forbidden phrase past the cut). A
   consolidation (a pure in-order deletion: an edit of kind removal, or a
   trim whose replace is its find's words in order with some left out;
   never a word added, even the document's own, never words reordered)
   teaches nothing new, so its question is optional and never asked. An
   edit whose find or replace holds a negation (one of
   the quiz file's `negations`, or a word ending in n't: added, dropped or
   moved, it flips or shifts a rule in the document's own words), or that
   adds or removes a restriction word (the quiz file's `restrictions`:
   "only", "must", "unless", ...), or that adds, removes or moves a polar
   word (the quiz file's `polar`: above/below, long/short,
   premium/discount, buy/sell, ...: each with the same neighbours on its
   line before and after), is never a consolidation, a removal too, and
   needs a question, and so does a deletion that removes a condition word
   (the quiz file's `conditions`: while, if, least, both, ...) or any word
   holding a digit ("a 1h CHoCH while the 4h and 1h agree" made "a 1h
   CHoCH", "at least 2" made "2"), which narrows or widens the rule. A pure
   deletion of a line holding any of them then has no new text to anchor a
   question in, so the gate blocks it: strict by design. An edit refused for
   its question (at the proposal or by its anchor), an inconclusive run, or
   a harness the quiz could not ask is never barred: the same edit with a
   sound question runs next round (`lessons.js` `barsReproposal`); a
   replay verdict, a quiz reject or a content refusal (the champion already
   answers it, the edit does not teach it) bars it. Patterns hold at most
   `gate.maxGroups` (3) groups, each of distinct alternatives, none a
   prefix of another.

   **The quiz gate, before any replay** (`scripts/lib/train/quiz-phase.js`,
   phases `<n>:quiz-champion` and `<n>:quiz:<id>`, files in the round's
   directory). Each valid edit's tree is quizzed with the loop's runner
   config (its replay's `autotrader`, the model the replays run; asked
   headless in a scratch harness home):
   - the question's anchor must be in the edited tree's prompt and not in
     the champion's (one the champion already holds is a question it can read
     the answer off: no edit is needed), every `required` pattern matches
     text the champion's prompt already holds (the answer's words exist, so a
     champion failure is a misreading; a phrase the edit coins is no test),
     and it adds no number the champion's prompt lacks; checked before any
     model call;
   - red/green: the question alone, `questionRuns` runs on each tree. The
     champion's share of right answers must be at most `redMaxShare` (else
     "the champion already answers the question: no edit is needed or the
     question is too easy"), the edit's at least `greenMinShare` (else "the
     edit does not teach its own question");
   - the whole quiz on the edit's tree against the champion's (the quiz
     gate below, `train/quiz-gate.js`): a `confirm` asks the flagged
     questions `confirmRuns` more times on both trees, in fresh directories,
     then decides again.

   A consolidation skips the question and red/green (`redGreen: "skipped
   (removal)"` in the report and its lessons line) and must pass the whole
   quiz under the quiz's own gate (flag, confirm on fresh runs, the exact
   test, `maxSlips`): a confirmed regression rejects it, noise within
   `maxSlips` does not (no slips at all would reject most edits that change
   nothing, on the questions' own run-to-run rates), so skills can be
   trimmed of what they repeat.

   A summary short of its runs (a run that kept failing; the runner asks an
   errored run once more; an empty reply or a harness that exits non-zero is
   an error, never a wrong answer) is retried once, then the edit is blocked:
   inconclusive is never a pass. Only a pass is replayed. A rejected or
   blocked edit is in `probe-report.json` `quiz` (per edit its verdict, why,
   regressions, flagged, slips, gains and red/green) and gets a lessons line,
   so the next proposer reads that the gate stopped it, and why: one line per refused
   probe, newest first, its id, stage and first reason, at most
   `lessons.refusedChars` (160, `config/training.json`) characters; a
   question refused at the proposal (its shape, its patterns) gets one too (and the same edit is
   not tried again). With none passing, the round ends: "no edit passed the
   quiz gate". The champion's quiz runs once a round, in a directory keyed by
   its tree and the quiz's hash, so a resumed or later round asks it nothing
   new; a crash after an edit's quiz never quizzes it again. Each verdict
   records the quiz's hash: under a changed quiz it is redone on fresh runs
   (an edit's runs are kept per quiz hash too), never read back. Only prompts the
   quiz builds can be asked: a skill's question is a `lookup` of it, the risk
   manager's `head+risk`. An edit whose target no quiz prompt holds is not
   quizzed, on both conditions (failing closed): every file it edits is an
   analyst's or the executor's `agents/<role>.md` (never the head trader's
   or the risk manager's, never a `skills/` file: a skill the head reads as
   needed is always quizzed), and every prompt the quiz, and the edit's
   question, is asked of is byte-identical on both trees. Then: no
   model call, verdict `not-quizzed` ("no quiz prompt holds this target: not
   quizzed"), replayed as before the gate (under a harness the quiz cannot
   ask too), its probe's lessons line carrying `notQuizzed`, and counted
   apart in the iteration's record (never a pass, never stopped). Every quiz ask is one
   model call charged to the loop's `limits.maxModelCalls` (the budget
   checked before each ask, so the limit stops a quiz mid-run; a resume asks,
   and charges, only the answers not yet stored). The loop config's `quizGate: false` turns the gate off, only
   explicitly: the report says so. On, the runner config must be a harness
   the quiz can ask (claude or custom). The setting is in the loop's hash: a
   loop started before the gate (or with it set otherwise) is another loop
   and does not resume; start a new `loopId`.
3. **Probe.** Each edit's tree replays the same curated moments with the
   same replay config and seed as the champion. Code pairs the two runs
   decision by decision on the probe half only
   (`scripts/lib/train/screen.js`), under one exit plan (two runs whose
   exit plans differ are refused): the correct-read rate per decision,
   process adherence, R per decision, and the target. The target rewards
   reading better, never claiming more: for a misread, only the decisions
   where the champion claimed the skill; for a miss, only those where the
   skill was relevant at the bar (a TRUE read of it pointed the side's
   way); for a wrong-reason refusal, the refusals fixed. A fix counts only
   when the decision's scorecard result got no worse. The targeted skill's
   used, correct and missed counts are shown beside them. The verdict is
   `helped`, `no effect` or `hurt`.
   A read finding is left out of the round when fewer than the screen's
   `minPairs` of the champion's probe-half decisions are in its target's
   scope (`screen.js` `targetScope`): no edit of it could show a gain, so
   no proposer slot or probe run goes to one. `probe-report.json`
   `readFindingsOmitted` names each, with the count and why.
   Probing uses practice-train only and spends no looks: its tuning look
   is logged in the loop's ledger, as every loop look is, and counts
   against no budget.
4. **Compose.** Code combines every edit that helped into one change
   (`scripts/lib/train/compose.js`). Two edits that touch the same lines:
   the larger paired gain stays and the conflict is reported. An edit that
   would break the proposal's limits (3 edits, the diff size, a byte cap)
   is left out, with the reason. The combined change is probed once more
   and judged on the confirm half only, which no edit was chosen on: no
   measure may be worse, every part's target harm included, and every
   trend and exit part's target must still gain there, so its parts can't
   cancel and a gain found by chance on the probe half doesn't carry it. A
   read part beside a trend or an exit part is judged on harm only: the
   curated confirm half is small, so its missing gain there never cancels
   a change whose trend or exit parts gained. A change of read parts alone
   still needs each one's gain.
5. **Keep.** The combined change is the iteration's one proposal and goes
   through the full keep rule (section 6), unchanged: the challenger's
   full-day tuning windows, zero blows, the pooled interval, then held-out
   judging as its own step. A kept change is a local branch and a PR body
   that lists its parts. Nothing merges, and no skill is edited on main:
   edits exist only in the probe trees and the PR. The keep rule judges
   inside the loop's iteration, which needs a panel: with `probe` on, a
   combined change reaches the keep rule only while the champion's tuning
   scorecard still holds flagged decisions not targeted before (the loop's
   panel, `maxFlagged`). Once the champion's tuning replays have run and
   nothing flagged is left, the loop stops before a round's probes ("nothing
   flagged left to work on"), however well its screen did.

**What no model's proposal edits.** Code (the order gate, the promotion
gate, the tunables, `harness-sync.js`), `config/`, `ACCOUNT.md`, `rules/`,
`commands/`, generated files and the loop's own skills are never a
document a proposal may edit. A rulebook (`accounts/<account>/RULEBOOK.md`)
is the owner's: only a proposal a person brings
(`train-loop.js import-proposal --approved-by <name>`) may edit it, and
then only to tighten it (`scripts/lib/train/rulebook-guard.js`).
`scripts/lib/train/proposal.js` refuses it in every model's proposal, the
probe round's and the single-shot proposer's alike.

**The trend pool** (`probe.trend`, optional). The curated list holds few of
the market's trend legs (a 200-moment list covers about 140 of
practice-train's thousands), so the round can also screen on the legs
themselves. Their pool is the trend-leg census (`curated-lists.js census`,
`scripts/lib/learning/leg-census.js`: every leg of practice-train by the
capture report's own detector, in one seeded, hashed order), read for the
screen period. In the loop config:

```json
"trend": {
  "replay": "s1-sessions.json",
  "census": "~/fth-train/leg-census-practice-<fingerprint>.json",
  "from": "2021-05-03",
  "to": "2022-09-01",
  "regression": { "days": ["2021-05-03", "2021-05-04", "2021-05-05", "2021-05-06"] }
}
```

`replay` is a stage-1 replay config (no curated list, no practice, no
combine or account states, no `stepWindows` or `dayAttempts`: the loop
sets those), on the loop's runner config. The pool is the census's legs of `from` to `to`,
every leg whether a curated moment marks it or not, without the regression
days. Both lie in practice-train and outside the tuning windows (the config
refuses either).

A census holds its role's split window only: `curated-lists.js census
--use practice` finds legs in practice-train's bars alone, and a census with
a leg outside practice-train (practice-validate, or a sealed test or final
day) is refused when it is built (`leg-census.js buildCensus`). A census
built before this rule may hold such legs. The loop's pool never uses them
(the screen period lies in practice-train), but rebuild it to keep sealed
days out of the file: run `census` again from the same moments and bars and
point `trend.census` at the new file. Its fingerprint changes, so a loop on
the new file is a new loop.

**Stepped windows** (`scripts/lib/train/trend-windows.js`). A trend run
steps only around each leg, not whole sessions, as a curated run steps its
list's windows. For each leg of a batch half (every census leg on a
regression day):

- **The leg window**: the decision bars from `leadBars` bars before the
  leg's start bar (`config/training.json` `trendWindows`, 4) through its
  catch window (its first `catchShare`, the span a catch counts in), clipped
  to the runner's sessions. Legs whose windows touch merge into one window.
- **Control windows**: `controlPerLeg` (1) windows a leg, of the same
  length, in the same session, sharing no bar with any census leg that day
  (the batch's or not, from its lead-in to its end, its tail past the catch
  window included) or another window, chosen by the loop's seed. They give
  the screen the entries made where there is nothing to catch.
- **Management**: a position or working order still open after a window is
  managed bar by bar until flat, and every window day's end of day runs.
- **Nothing left out silently**: a leg or control with no window (outside
  the runner's sessions, an exchange holiday, no free stretch) and a day
  with no window at all (never run) are listed in the round's
  `probe-report.json` (`trend.windows`) and in the log. A regression day the
  census holds no leg on would never run, so the config refuses it.

The run's replay config carries the windows (`stepWindows`,
`scripts/lib/replay/step-windows.js`); the driver steps them with the curated
runs' own stepping. The champion and every edit of a round step the same
windows (the same legs, seed and runner config give the same windows), one
run a day; a day's windows are a phase of their own, so the champion's run
of the same windows (the regression days every round) is reused. No look
ahead reaches the model: the windows are chosen from the census, which
read later bars to find each leg, but nothing of them reaches the runner
config, the environment or the run home. Each bar's cycle sees exactly what
a whole-session run sees at that bar; only which bars run differs. A
stepped run is never scored by the keep rule (`model-score.js` refuses it).
The trend set's runs carry the loop's `trend-set` role, which the training
preflight requires for a run with `stepWindows` (see "The loop's run roles"
below).

**A round's batch.** Each round takes the pool's next legs in the census's
order (its seeded order, its fingerprint recorded). The draw is without replacement
until the pool is used up, then reshuffled by the loop's seed, so over the
rounds every leg is screened, as often as any other. The batch splits by session date into a
probe half and a confirm half: whole days, in a seeded order, go to the
probe half until it holds `half` of the legs, and no day is in both.

**How many legs** (`config/training.json` `trendBatch`; a loop config's
`trend.batch` may set `start`, `max` and `half` for itself). Each loop starts
at `start` legs (100: 50 probe, 50 confirm). A round shows an improvement
when its combined change is confirmed on the confirm half. After
`growAfter` rounds in a row with none (2: every edit inconclusive or with
no gain, or the combined change not confirmed) at the current size, the
next batch is `growFactor` times larger (2), up to `max` (400) and the
pool. A round with nothing judged, or where every edit was clearly worse
(`hurt`), counts neither way: a rejected edit is no sign the batch is too
small. A kept change (a new champion) sets the next batch back to `start`,
so the next search starts cheap. Each round's report records the size, the
trigger (start, keep, grow, cap, restart) and why.

**The learning curve** (`scripts/lib/train/trend-curve.js`). The champion
replays each round's confirm half too, so each round has a point: the
confirm half's capture rate (with a Wilson interval at the keep rule's
level) and net R per window, as the champion after that round's keep
stands (the kept change's numbers when one was kept). The point reads only
the windows the champion stepped to their end, the screens' own guard: a
window it left early adds no leg, no R and no first try. Each point
carries its unit (`unit: "window"`), and only window points pool or judge
the plateau: a point from before the stepped windows (whole sessions, no
unit) stays in the record, flagged (`excluded`), and never pools. A loop
started before this change has whole-session rounds and a different trend
set (its loop hash differs): start it again as a new loop (a new `loopId`).
Beside it are the
round's first-try read accuracy, first-try compose OK rate and hint-rescue
rate (OK only after a hint), and, with `trend.moments` (the curated scan's
moments file), the **selection value** (`scripts/lib/train/selection.js`).
Each traded scan reaction on the confirm half carries the standard trade's
own R. Only the reactions the model could act on count: their bar closed
inside the runner's sessions (the scan covers wider hours, and a reaction
outside them could only count as passed), on a bar the run stepped. One is
taken when the model placed an entry its side within the reaction's entry
window, else passed. The value is the taken reactions' mean R
minus the passed ones'. About 0 means no selection skill, which is what a
first baseline measured; moving it above 0 on fresh batches is the target. The iteration's record holds the curve across
rounds and its pooled rate, and `train-loop.js status` prints them. Two flags report
only, and never keep or reject a change:

- **plateau**: in the last `plateauRounds` rounds (3), no round's capture
  rose beyond its interval above every earlier round's.
- **memorization**: an edit whose legs caught rose on the probe half and on
  the regression days, but whose combined change did not gain on the
  confirm half. The
probe half gives the findings and screens each edit; the confirm half judges
the combined change, which counts only if it helps there too. The champion
and every edit of a round step the same windows, one run a day, and each
screens the batch's own legs only. The round's `probe-report.json`
records the batch's index, the census's fingerprint, and each half's days
and leg ids; the lessons lines record the batch too.

- **Findings.** The champion's missed legs on the probe half
  (`scripts/lib/train/trend-findings.js`, kind `trend-blocker`) are grouped
  by the flow step that blocked them and its owner, ranked by the R they
  left (each leg's `availableR`), and come before the curated findings. Code
  ranks by that move; the proposer's line names what blocked the plan and
  how many legs, never the move, a price or an R. The owner is the skill of
  the read compose_check refused at that step, `risk-manager` for a phase-2
  veto, or `trade-executor` for an abort. A size under the rulebook's floor
  at the model's stop (`min-contracts`, phase 2's or the gate's) is the head
  trader's stop choice. It is filed under the flow step `stop` and owned by the
  skill of its plan's stop read, never by the risk manager: the floor is the
  rulebook's. The head trader's pass names no owner. A rule (the clock, the
  account's stops, news), a bar outside the session, a position already open
  and a leg lost only to the runner's own timing (its late entry, computed from
  the price against the plan, and the executor's unfilled one: no skill edit
  can change either) are never findings: those are code and the rulebook. A
  leg whose model passed a valid plan earlier, or whose late entry is only the
  first check a gate refusal names, stays a finding. The timing legs are
  counted in the round's report, apart from the learnable, no-valid-plan and
  unknown ones.
- **Exit findings** (`scripts/lib/train/exit-findings.js`, kind
  `exit-decision`). Each run's trend-capture report scores every exit and
  every stop the model tightened by what price did next on the closed bars,
  to the end of the session it exited in
  (`scripts/lib/replay/exit-scorecard.js`, post-hoc): cut a trend (price went
  `cutR` the trade's way before `rightR` against), right, unclear,
  unresolved, and late (open profit given back past the late threshold), by
  who exited: the model's market exit or tightened stop (from its transcript
  and from the gateway's records of each cycle, a trade-executor's own
  session included), the runner's trail or close, the initial stop, the
  target. The thresholds are in `config/replay.json` `exitScore`; the late
  one is never below the active policy's `lock_giveback_r` (its rulebook),
  so the runner's trail giving back what it was built to give back is never
  late. Only what the model decided is a finding: its exits that cut a trend
  (decided on an HTF bias flip apart), and its late exits (its own, or its
  hold to the initial stop before the runner's trail armed). The runner's
  trail, its close and the target are rows of the report only; an initial
  stop that then ran the trade's way is the report's stop-placement row.
  Findings rank by the R they cost with the trend findings, owned by the
  skills that decide the class, any one of which an edit may change
  (`scripts/lib/train/exit-findings.js` `OWNERS`): a cut trend by the open
  trade's read (`pullback-vs-reversal`) and the action on it
  (`manage-position`), a late exit by those and `take-profit`.
  `manage-position` has no read, so it never owns a read finding. An edit
  to any of them reaches every managed cycle: the runner embeds the skills
  a cycle's situation needs (below). Each example is the facts code read at the
  decision (`scripts/lib/trading/trade-read.js` on the bars closed by
  then), no date, price or R. The round's report counts them (`probe
  exits`). An exit finding's edit is screened on its own target
  (`scripts/lib/train/screen.js` `exitTargetTest`), with the trend set's
  harms: the trades both sides opened, paired (a curated moment both
  entered on the same side; a trend-set exit of the same root and side with
  the entries at most `exitScore.matchBars` bars apart, in a window both
  sides stepped to its end), each better or worse when its banked R moved
  by at least `exitScreen.epsR` (tighten-only, pinned)
  (`config/training.json`), decided by the screen's own McNemar test,
  `minDiscordant` and `minEffect`, and never a gain under `minPairs` pairs.
  Each pair's class change (cut, right, late) is reported, tagged by who
  exited; trades on one side only are counted as unmatched, never paired.
  An edit that turns more of the champion's runners (an MFE of at least
  `exitScreen.runnerMfeR`, its exit cut or right) from right to cut than
  from cut to right is a harm, whatever the mean. A read finding's edit
  keeps the read target. An exit finding with none of its owners in the
  tree takes no edit. The trend set's exits pair only when their scores
  name their trades: a loop whose champion runs were scored before that
  (started on older code) gets no gain from them, so an exit edit needs a
  loop started on this code; until then the round shows no exit finding
  (`trend.exitFindings` in `probe-report.json` says why), so no proposer
  slot or probe run is spent on one. A trend set with no window both sides
  finished, or none of the champion's trend trades matched by the edit's,
  is no gain either, its reason stated. The read
  itself is held to an acceptance check (`tests/lib/read-mechanical.test.js`,
  `scripts/lib/replay/read-mechanical.js`): applied to the letter on a real
  trend it keeps at least what the runner's 15m structure trail keeps, and
  weakening is rare on that trend's bars.
- **Learnable legs only** (`scripts/lib/train/trend-facts.js`). After the
  probe half's champion runs, code works out each missed leg's facts at its
  entry-able bars: the trade cycles of its catch window, less those a rule
  blocked. The briefing at each bar is rebuilt from the run's own bars, as
  the skill-usage report rebuilds it. A frame the rebuild can't make though
  the run had it (the 5m without the run's 1m bars) is `unknown`. Its reads
  are never counted, and neither is an `at` read when it is the frame above
  the base: the check would fall back past it to a higher candle. Where the
  run recorded a compose_check call on the bar, its reads are checked again:
  if the record and the rebuild disagree, the bar is `unknown`. The model's
  own OK record that way (passed on, vetoed, late, refused at the gate,
  unfilled) shows a plan passed whatever the rebuild, unless the floor
  refused it. At each bar code says whether a valid with-trend plan existed:
  the window allows entries, the trend rule allows the side (not only as a
  reversal), and the standard plan or a combination of the reads TRUE on the
  leg's side (compose-hints' candidates) passes compose_check and the plan
  (R:R, room, the stop floor). Under a prop attempt a size must fit by the
  entry's own size chain (`prop/size-translate.js`): the policy's budget plan
  at the budget and room that cycle's attempt line stated, at the full
  multiplier (an upper bound on the verdict's). Then comes the composed
  strategy's `risk.max_risk_usd` at the contract's all-in risk (`capsOf`,
  `allInRisk`), and the floor on the capped size (`minContractsRefusal`). A
  leg with a valid plan at any bar is learnable and can be a finding. A leg
  every bar of which was known, with none, had no valid plan at the time: a
  correct pass, counted, never a finding. A bar with a missing frame and no
  valid plan on its known reads is not known: the missing reads might have
  made one. Any other leg's facts are unknown, also counted. `probe-report.json` (`trend.missed`), the round's log and
  `train-loop.js status` give the three counts.
- **The base rate.** A valid plan exists on most bars, legs or not, so a
  leg's verified reads alone would teach over-trading. Code runs the same
  plan check on the champion's control-window bars (no leg), each side on
  its own, as a leg bar is checked on its leg's side: like with like.
  `probe-report.json` (`trend.baseRate`) and `status` give the share of
  control bar-sides with a valid plan, and how those plans did on the
  session's later bars (won, lost, undecided by its end), beside the share
  of the missed legs' entry bars. The proposer also reads those control
  plans split by setup type (the setup read's kind and level, no timeframe,
  side or number), labelled as from this round's control windows (small n):
  the most common `setupTypes` types with at least `setupMinN` plans each,
  the rest folded into "other" (`config/training.json` `trendFindings`).
  Every outcome is the round's own replay's, never a census's. The proposer reads them all. It also reads up to `examples` control bars, a day each in
  turn, where a valid plan existed and lost: its stop was hit before its
  minimum R:R mark on the run's later bars that session, the stop first when
  one bar holds both. They are labelled "valid plan, it lost: what tells
  these apart from the legs?". The probe prompt says an edit must tell the
  legs from the losers, never just enter more.
- **The skills each cycle's situation needs** (`scripts/lib/situational-skills.js`).
  One table maps each fact of the account and the bar briefing to the
  skills that own it (from the crosswalk), by decision stage, in a trader's
  reading order: management (an open position or a working entry:
  `manage-position`, `pullback-vs-reversal`, `take-profit`), then the
  context: bias (`daily-bias`, the trend rule's filter, `session-timing`
  when the window refuses entries, and the "Declared yet?" part of
  `trend-vs-range` for the Trend declared? line), location (a key level, a
  sweep, VWAP), flow (the Reading order part of `flow-reading`), structure
  (`pullback-vs-reversal`, the last structure break) and, in a prop attempt,
  the account's room (`prop-challenge-pacing`), then what a listed setup
  needs: the setup, its entry, its risk and target. The prompt text follows
  the same order. A budget or prompt limit that cannot hold all drops the
  tail (the risk, entry and setup skills first), named on the "Also relevant
  now" line, so the context is kept before them. A skill the order gate
  requires (`candle-reading`) is reserved first, above the soft budget,
  wherever it sits.
  The runner embeds each skill whole, read from its file, in the
  cycle's prompt, never one the prompt already holds, within a byte budget
  (`config/runner.json` `prompt.situationalSkillBytes`) filled in that
  order, and within what the prompt's own limit (`prompt.maxPromptBytes`:
  one argv string) leaves beside the prompt and the cycle data; past it a
  skill is named on an "Also relevant now" line. The cycle
  record lists the stages, skills, bytes and the skills named. The order
  gate counts them as loaded only on the runner's attestation for that
  cycle (`FTH_CYCLE_SKILLS`, `scripts/lib/cycle-skills-attest.js`). The
  Setups-to-check line now lists a compression break (at its key level when
  its box sits at one) and a 15m or 1h CISD tradeable now (its OTE touched
  or bounced, or freshly confirmed; its displacement kind, status and swept
  level named; an engulfing one first) on a side the trend rule allows,
  beside the setup moment's reactions; a 3m or 5m CISD only times an entry. `node scripts/skill-coverage.js`
  prints how every skill reaches the model.
- **Every listed setup composed or skipped with a reason**
  (`scripts/lib/setup-skips.js`). A cycle that composes none of a listed
  setup writes `SKIP "<read>": <the deciding fact>` before its result line
  (`autonomous-trading` step 6). The cycle record keeps `setupSkips`; one
  with neither a compose call nor a reason is a process miss, logged and
  counted in the report ("Setups listed"), never a refusal. A missed leg's
  example in the trend findings shows the stated skip reason the leg's way,
  scrubbed as what was said.
- **What the proposer sees.** Each trend finding lists up to `examples`
  of its legs (`config/training.json` `trendFindings`), the costliest
  first, each clipped to `exampleChars` at a clause boundary. Each example
  gives the side, what the model said (its CYCLE RESULT line, clipped to
  `saidChars`; the runner's own words labelled "the runner") and, for a
  refused plan, its reads. Then it gives the passing plan's reads, or why
  none passed. It never gives the whole list of TRUE reads, and code never
  parses what was said: the proposer reads it beside the plan that passed
  and sees for itself where they part. A leg is owned by the earliest step where
  a read the model composed the leg's way was not verified, and that read's
  skill; a no-plan leg (it composed none) has no owner. A parser of the model's stated
  claims was tried and dropped: out of sample it was wrong about a third of
  the time.
- **No leak.** The examples name reads by timeframe and level name only:
  dates, months, weekdays, clock times, prices, numbers (digits, words,
  fractions), ids, `#` tags and account names are removed. Tests scan the
  proposer's prompt for the legs' dates and prices. The facts are worked out
  after the run, outside the run home: the capture in the run's folder is
  unchanged, and no trading prompt or tool requires the module. The trading
  model never sees them.
- **The screen** (`scripts/lib/train/trend-screen.js`). Its units are the
  stepped windows. Legs are paired by id: caught or not, a one-sided McNemar
  test. A catch counts as fixed only when its window's net R got no worse,
  so catching more by trading more and losing more never gains. Net R is per
  window: each round trip goes to the window it was opened in (by its
  opening fill's time), so a trade opened in a leg window and closed during
  the next window, while managing, or at the day's end of day stays the leg
  window's; one whose opening isn't known goes to the window its close
  followed. The control windows carry the entries made where there was no
  leg. Harms are fewer legs caught, net R per window worse (on at least
  `minPairs` windows), first tries worse and a blow. These use the `SCREEN`
  thresholds above, and they mean what they meant per session: a looser
  rule's losses show on the control windows as they showed on the days with
  nothing to catch. On the regression days fewer of the champion's legs
  caught, net, is a harm. They never show a gain.
- **Finished windows only.** A window pairs only when both runs stepped it
  to its end: a record at or after its last bar, at least one trade cycle
  on its own bars (the day's end of day reaching it is not enough), and its
  last cycle not failed. A window a run left early (a call limit, a crash,
  failed cycles) holds fewer bars than the other side's. A bar skipped
  because a cycle was still running (latency charged: live, bars pass while
  the model works) is part of the result, not a reason to drop the window:
  each window records its skipped decision times and whether a leg's start
  or catch bar was among them, and the iteration's record and `status` give
  each side's share of skipped bars (`skipped bars: champion ..., <edit>
  ..., combined ...`), so a slower edit is visible. Its missed legs already
  count against it in capture. Its legs, net R and first tries count neither as a miss nor as a
  catch: they are dropped. Each side's report gives the batch legs its
  captures found, the legs paired, and the windows dropped and why.
- **Contract rolls are unverified.** Leg ids are `day|side|start` and never
  a price, so a constant back-adjustment offset leaves them as they are. On
  a roll day, though, a back-adjusted roll gap could shift a leg's start, and
  pairing across a roll has not been checked against a run that spans one.
  Until one does, each side's report flags the sessions in the front
  contract's expiry month or the month after its roll (`rollMonth`, from
  the run home's contract day files).
- **First-try reasoning** (`scripts/lib/train/first-try.js`). compose_check
  answers a refusal with HINT lines that say what is true on the bar, so a
  final OK can hide whether the model read the bar itself. For each
  decision point (the compose record's root, bar and side), the first record
  by time is the first try, and every later one is after a hint. The first
  try gives its reads verified or not, whether it was OK, and the flow steps
  it failed. The point is hint-rescued when the first try was refused and a
  later one was OK. Paired on the same points, an edit whose first tries are
  all verified on fewer points, significantly under the loop's decision
  rule (`decisionRule`: at least `minDiscordant` changed points, p at most
  `alpha`), is `hurt`, even if it catches more legs. First tries never make
  a gain on their own.
- **Both sets judge every edit.** A harm on either hurts. The gain is the
  target set's: the trend batch's legs for a trend finding, the curated
  target for any other. The combined change must keep every trend part's
  gain on the confirm half, and every curated part's.

**The cost.** A run steps a leg's window and its control windows, not the
leg's whole session: on the 3-minute morning session (about 50 cycles a
session), a leg's window is about 10 cycles, plus its control window's
when one fits, the day's end of day and any management. On that session
most control windows find no free stretch: the census's legs, each from
its lead-in to its end, cover most of the morning (in the dry run below
about four in five were left out, each listed in the report). The
champion steps each
round's windows, both halves (a day's same windows, such as the regression
days', are reused), then every edit steps the probe half's windows and the
regression days, on top of its curated half, and the combined change the
confirm half's. A model-free dry run of a 50-leg batch (25 probe legs on 25
days, 24 confirm on 24, 4 regression days, three edits and the combined
change) stepped 2,319 trend cycles in all: 658 for the champion, 425 for each
edit, 386 for the combined change. The same days in whole sessions are 8,466
cycles, and the earlier whole-session screen of a 100-leg batch was 15,096.
The keep rule's runs are unchanged (full days, the strict judge): about 5,300
cycles a tuning window a side. A smaller `batch` costs less and screens with
fewer legs (the `SCREEN` thresholds: at least four changed legs and a tenth
of the pairs, net); the batch grows only when rounds show nothing.

**The iteration's record.** Each iteration writes
`<iteration dir>/iteration-report.json` (`scripts/lib/train/iteration-report.js`):
the findings with their steps, what was proposed (and refused), each
edit's screen verdict and n, the combined change and its confirm verdict,
the keep rule's verdict, the combined change's deltas on the confirm half
(net reads, process and target decisions fixed, R per decision; with a
trend set the legs caught, fixed and broken, each side's capture rate and
the net R per window), and the cycles each side's runs recorded. `train-loop.js status` prints it as one
line per iteration.

**The screen's thresholds** are `SCREEN` in `scripts/lib/train/screen.js`,
the one place:

| Setting | Value | Meaning |
| --- | --- | --- |
| `gainAlpha` | 0.1 | a gain on the target: one-sided McNemar p at most this |
| `harmAlpha` | 0.2 | a harm on any measure: p at most this (quick to call a harm) |
| `minDiscordant` | 4 | the discordant decisions a gain or a harm needs |
| `minPairs` | 10 | the paired decisions R per decision needs before it can show a harm |
| `minEffect` | 0.10 | a gain's size: fixed minus broken, as a share of the target's paired decisions |

A gain needs a practical size (`minEffect`: at least a tenth of the target's
paired decisions improved, net) and significance (`gainAlpha`, with at
least `minDiscordant` changed decisions). Noise at small n is the test's to
catch: 3 fixed and 0 broken never passes (under `minDiscordant`), 4 and 0
on 30 pairs does (p 0.0625, effect 0.13), 8 and 0 on 80 does (p about
0.004), and 5 fixed and 1 broken on 40 has the size (0.10) but not the
significance (p about 0.22). The screen requires both a practical size and
significance, and the strict keep rule is the real gate.

The screen is permissive: it only filters noise. Passing it keeps nothing.
The keep rule stays strict and unchanged.

**The lessons record** (`<loop dir>/lessons.jsonl`,
`scripts/lib/train/lessons.js`) is append-only and written by code. Each
probed edit (and each combined change) gets one line: the skill, the
edit's kind, the finding, the paired measures, the verdict, n, the split
seed and the half it was judged on. A combined change that went to the
keep rule gets one more line with the keep rule's verdict (its tuning
windows are practice-train), so a screen `helped` that the keep rule
rejected shows as such in the summary, on the change and on its parts. The
proposer reads a short, capped summary of it in the next round, for
example "a, rewording (misread): helped 3 of 4, no effect 1, hurt 0 (n per
probe: 12, 9, 15, 20)". It is evidence only, labelled with its sample
sizes. It holds practice-train lines only: a line on any other window is
refused, and no validate, test or final outcome is ever in it.

**Cost.** K probes multiply model time. The champion replays the probe
half once per loop, and the confirm half once, when a round first has a
combined change. Each round then replays one half k + 1 times: each of the
k edits the probe half, the combined change the confirm half. That is about
(k + 1) / 2 times the model time of one practice run of the list a round,
on top of the keep rule's runs. The keep
rule's champion runs (its full-day tuning windows, the costliest part) run
once, and only when a round first has a combined change to judge: rounds
whose probes pass nothing never pay for them. Probes
run one after another by default (`parallel: 1`). `parallel` above 1 is
refused unless `probe.replay` sets `latency: false`: a replay that
charges each cycle's real time would charge probes queued at the model
server more than the champion's probe run, which runs alone. Today that
combination is blocked too: a probe run is a learning run the loop
preflights, and the preflight's latency check refuses a learning run with
latency off (except a pinned resume). So parallel probes can't run until
that conflict is resolved (a separate issue); keep `parallel: 1`.

### The trend curriculum

The probe round learns in two stages, set by the loop config's
`probe.curriculum` (`scripts/lib/train/curriculum.js`):

- **Stage 1, `"trend"`: master trends first** (detection, entry, exit).
  The round replays the trend set only (`probe.trend`, required): each
  round's batch legs' stepped windows, their control windows, and the
  regression days. `probe.replay` and `probe.windows` are left out (the
  config refuses them): no curated list is split, written or replayed.
  The findings are the trend set's own: the trend-blocker and exit findings
  of the champion's trend probe half, and the read findings from those same
  trend runs' decisions (their skill usage, scorecard and compose records).
  A read finding is kept only when at least `minPairs` of those decisions
  are in its target's scope (`screen.js` `targetScope`), as on curated
  runs; the others are left out and listed in the round's
  `probe-report.json` (`readFindingsOmitted`). Each edit is screened on the
  trend measures (legs caught, the exit target, the read target for a read
  finding), with every harm check: the trend set's net R per window (the
  control windows carry the entries made where there was nothing to catch),
  first tries and blows, the regression days, and the reads, process and R
  per decision of its trend runs. The combined change is judged on the
  trend confirm half alone. An exit edit's trades pair once, by their
  scored exits (`screen.js` `exitTargetTest` `onlyTrend`), never also by
  the same runs' entered moments. A round skips the curated runs (in the
  2026-10 loops, the costliest part of a round and the fewest relevant
  moments a half).
- **Stage 2, `"all"` (the default): learn on all days.** Today's round:
  the curated windows and, with `probe.trend`, the trend set beside them.
  A config without the key, or with `"all"`, is the same loop (the same
  hash, the same round).

The keep rule (section 6: `model-verifier.js` on the loop's full tuning
windows, with model scoring) is the same under both. A curriculum is the
loop config's: switching it is a new loop (a new `loopId`), never mid-loop
(the loop's state refuses a changed config). `train-loop.js plan` prints
the curriculum and what each round replays.

```json
"probe": {
  "curriculum": "trend",
  "k": 4,
  "trend": { "replay": "s1-trend.json", "census": "census.json", "from": "2021-05-03", "to": "2022-09-01", "regression": { "days": ["2021-05-04"] } }
}
```

**The mastery read.** Each round's record (`iteration-report.json`,
`mastery`) and `train-loop.js status` ("Mastery read") give, on the confirm
half (held-out trend legs: no edit was screened on them), the champion's
and the combined change's: legs caught (caught of the legs in finished
windows), R caught / R available, the control windows' false-start share,
the keep rule's combine pass rate, and two counts that are not the same
thing:

- **the keep rule's combine pass rate**: the share of the combined
  change's real combine attempts (each as long as the account's combine,
  e.g. 30 sessions) that passed, the keep rule's primary measure,
  pooled over the keep rule's tuning windows, read
  from its archive entry (`model.windows[].challenger`); n/a when the keep
  rule did not judge it. Every rolling start counts, and neighbouring
  starts overlap (they share most of their sessions), so the read prints
  the effective sample size beside it: "N of M rolling starts, ess K
  independent" (K: the starts that share no session, summed over the
  windows);
- **the keep rule's combine blows**: the combined change's blows over the
  keep rule's real attempts and resampled paths on the tuning windows
  (`model-verifier.js` rule (a)), read from its archive entry; only a
  combined change the keep rule judged has them (n/a otherwise);
- **floor breaches in the trend runs**: the trend runs' own scorecard
  decisions at or past the account's floor. Each trend run trades a fresh
  attempt a day, never a combine, so this is not a blow count.

A false start is a trade that lost and whose best R never rose
above `config/training.json` `trendReport.falseStartPeakR` (0.5); the share
is of the trades opened in finished control windows whose R and peak are
known.

**Risk and return** (diagnostics). Beside the read, the record
(`mastery.risk`) and status ("Risk and return") give each side's risk and
return on the trend confirm half's trades and, when the keep rule judged
the combined change, on the keep rule's runs (the champion's and the
change's tuning replays): n, expectancy (mean R a trade), win rate,
average win and loss, payoff ratio, profit factor, max drawdown in R on
the trade sequence, the longest losing streak, Sortino and Sharpe
(`scripts/lib/train/risk-stats.js`). R is each trade's as the scorecard
records it: the broker's round-trip R when it sends one, else P&L over
the initial risk before fees; a win here is R > 0, which can differ from
the scorecard's net result. All are per trade, not annualized; a ratio with fewer than 2
trades, no loss or no spread reads n/a. No screen, keep rule, promotion
or prompt reads them: the combine pass rate with 0 blows still decides.

**Losses, break-even and chop** (diagnostics,
`scripts/lib/train/loss-diagnostics.js`). Beside them, the record
(`mastery.loss`) and status ("Losses, break-even and chop") give, per side
on the trend confirm half:

- **losers past -1R**: of the losing round trips (the exit scorecard's),
  how many closed below -1R by more than one tick in R (`trendReport.loserToleranceR`,
  0.05R, when the tick is unknown), their share, the worst loser's R, and
  each one's cause from its fill (in R on the stop the trade held, as the
  trade's R is measured: `exit-scorecard.js` `fill`): stop
  slippage (filled past the stop, its bar opening inside it), a gap
  through the stop (its bar opened past it), a stop beyond the initial
  risk (moved away), an exit not at the stop, or unknown when the fill
  can't tell (never guessed). In a replay, stop slippage and a gap come
  from the bar-granular fill model, judged on the base bar's open: they
  are not broker slippage. The fill bar is the base bar holding the exit
  time (its start up to, not including, the next bar's): a fill stamped
  exactly on a bar boundary is judged on the later bar's open, so gap and
  slippage can be misjudged there; no bar holding it reads unknown;
- **win rate vs break-even**: with the average loss as one unit, the
  break-even win rate is (1 - z) / (1 + payoff), z the share of scratches
  (R 0, counted in the win rate's n): the win rate at zero expectancy (1 /
  (1 + payoff) with none). The actual win rate, the margin in percentage
  points, and "below break-even" when it is negative (n/a without a win
  and a loss);
- **chop drag by entry kind**: each filled entry's R, win rate, false-start
  share (as above, on its round trip's peak R; n/a with no peak known) and trend legs caught (distinct legs entered their
  way), split by the reaction of its setup candle at its level and by key
  level or not (the setup moments' key levels and FVG edges). The reaction
  is the briefing's for the compose record's first rejection, break or
  sweep read, at the record's bar, rebuilt from the run's own bars
  (`entry-reaction.js`; none: no such read; not recorded: no compose record
  joined; unknown: the briefing can't say, with the coverage said). A
  frame built from one-minute bars (5m, gaps) needs them on the run's own
  price basis: runs archive no one-minute bars today and the loop's data
  file is back-adjusted (refused), so those reads are unknown until runs
  archive their one-minute bars. A bucket under
  `trendReport.smallN` (30) entries says "small n, no conclusion";
- **exits**: the exit scorecard's cut-a-trend (R left) and late (R given
  back past the lock) totals on the side's own exits, and the probe
  half's beside them.

Report only, like the risk: no screen, keep rule, promotion or prompt
imports them (a test keeps it so).

**The mastery bar** (set 2026-10-29 and confirmed by the owner, before
the first trend-curriculum round's result; the owner switches the stage;
text, never code). Stage 1
is mastered when, on held-out trend legs, two kept rounds in a row each
show:

- legs caught at least 35%;
- R caught / R available at least 40%;
- the 30-session combine pass rate at least 40%, from the keep rule's
  model-scoring Monte Carlo (the share of attempts that pass, read from the
  keep rule's verdict for the combined change);
- the control-window false-start share not rising;
- 0 blows in the keep rule's combine.

The final pass's criteria (R caught at least 12%, false-start share under
40%, 0 dead trend sessions, the run-1 window passing plus a fresh window,
0 blows) are separate, and still judge the whole stack afterwards.

Moving from stage 1 to stage 2 stays the owner's decision. The bar is
the owner's judgement, not code: no config key or check holds its numbers.
The mastery read prints the measures; it decides nothing and never
switches the curriculum.

### Trend capture

`node scripts/replay.js report` writes `trend-capture.json` beside
`report.md` (`scripts/lib/replay/trend-capture.js`): every trend leg in the
run's sessions (a zigzag on the base bars, `config/replay.json`
`trendCapture.minMoveAtr` times the session's mean true range), whether an
entry the leg's way filled in its first `catchShare`, and for a missed leg
one line per decision cycle with its first blocker by flow step (bias,
location, setup, entry, stop, target, then risk and execution) and who
blocked it (compose_check, phase 2, the gate, the executor, the head
trader, a rule). It reads outcomes, so it is analysis after the run only,
never shown to the model. The curated lists can take the same legs
(`curated-lists.js build --legs-bars`): a moment at a leg's start its way
is a trend moment, and each leg's first moment is chosen first.

**Trend catch & ride.** Catching a trend is half of it; riding it is the
other. The same report measures both (`scripts/lib/replay/trend-ride.js`,
its `MEASURES` the one list of definitions), from fills and closed bars
only, after the run, never shown to the model. Each caught leg, in points
of the leg's own move (from its start to its extreme, a short's counted
down):

- `entryLag`: (entry fill − leg start) / leg points: 0 the leg's start, 1
  its extreme.
- `captureShare`: (exit fill − entry fill) / leg points: the share of the
  whole leg the trade banked. Not capped: negative on a loss, and more than
  was left when the trade rode on past the detector's extreme.
- `rideShare`: (exit − entry) / (leg extreme − entry): of what was left
  after the entry, the share kept (not capped; none when the entry was at
  or past the extreme).
- `peakR`: the best R reached while open, the round trip's `mfeR` when the
  broker sends it, else the closed bars held (opened at or after the entry
  fill, closed before the exit: the exit's own bar may make its high after
  a stop filled in it) at the trade's risk; never below the exit's own R. `givebackR` = `peakR` − the trade's R.
- A trade still open at the run's end is caught and `open`, with no exit
  measure.

The totals (`totals.ride`): the legs (the trends that happened), the caught
ones and the catch rate, also by leg size (the leg's points over its
threshold, bucketed by `trendCapture.sizeEdges`, `[2, 4]`: 1–2×, 2–4×, 4×+,
so the big trends show; a given leg without its session's scale is
`unknown`, so the training loop, whose census legs carry no scale, has no
size split); the median and mean of each measure over the caught legs; the
R the caught legs banked against the available R of every leg (R caught /
R available; the available R is at the planned stop, the banked at the
trade's own); and the run's filled entries by kind: in-trend (inside a leg
its way, its start bar to its extreme bar's close), counter (inside one the
other way only) or none, each with its R, so the false entries show (a
training-loop run classifies them against every census leg of its day, its
windows' own and the others). The
replay report prints them as a "Trend catch & ride" block. The training
loop's round report carries the same totals for the champion's confirm and
probe halves, each edit's probe half and the combined change's confirm half
(their finished windows only, as the learning curve), and `train-loop.js
status` prints them under the round's line. Nothing judges by them: no
screen, keep rule or prompt reads them.

**Entry accuracy** (`scripts/lib/replay/entry-accuracy.js`,
docs/EXPERT-READS.md step 1). Each filled entry in `trend-capture.json`
carries `accuracy`; `totals.accuracy` sums them for the run.

- **Distance from the level.** The fill's distance from the level its
  plan cited, from structured fields only, of the reads whose check is
  true (a failed read is skipped, never cited). The sources, in order:
  1. the compose record's location `at` read: its accepted price (its
     check's `matched`, the one price inside the bar or near and met;
     never `value`, the first price listed, which the gate reads), else
     the one price its level name ends in;
  2. a setup level read (a relation, absorption, box, sweep or `at`)
     whose level name ends in its price ("15m swing low 21480");
  3. a location level read of those kinds, the same way;
  4. in either step, a candle relation on a gap's edge ("15m fvg low")
     cites the one price after the edge's name at the end of its check's
     fact.

  An `at` read with no single accepted price cites none and ends the
  search. A number in free text ("200 EMA", a why) is never one, and a
  name with two prices cites none. A plan that cites no priced level has
  none.
- **Distance from the extreme.** The fill's distance from the reaction's
  extreme. Distances are in ticks and in R; positive means past the
  reference in the trade's direction.
- **Time since the touch.** The seconds from the start of the current
  touch episode to the fill. An episode starts at a touch after price was
  more than `late.awayTicks` away from the level, so repeated VWAP or POC
  touches do not count as one old touch. The seconds from the session's
  first touch and from the latest touch are kept as diagnostics. Each is
  timed from the touch bar's close, so it is a lower bound, short by at
  most one bar. These lags are diagnostics, never part of LATE. The
  touch, the episode and these lags are always read on the run's base
  bars: an episode's boundaries depend on the bars' resolution (a
  two-minute excursion away from the level can sit inside a 3m bar that
  stays near it), so they are one yardstick per run.
- **What the fill had seen.** The bars that closed by the fill. A fill
  inside a bar counts that bar only as far as is knowable by the fill:
  its open and the fill's own price, never its high or low, which may have
  come after. On a boundary the bar opening at the fill is after it.
- **R left after entry.** As managed (the round trip's best excursion),
  and to the stop: the bars from the one opening at the fill, until the
  held stop or the session's end. Pessimistic like the replay's same-bar
  rule: when the fill's own bar reaches the stop (the bar holding a fill
  inside it; for a boundary stamp, the bar ending at it), it is 0. The
  record doesn't say which kind of fill a boundary stamp is, so a market
  fill at a bar's open is judged on the bar before it too.
- **LATE.** The fill is more than `late.ticks` past the level: distance
  only. The time since the touch was dropped from it: on the base 3m
  episodes of 134 entries of 2024 replays, entries more than 600 s after
  the episode's start reached 2R before the stop as often as those
  sooner (35% against 29%), so time did not separate the outcomes.
- **CROWDED.** A separate flag, never part of LATE: under
  `crowded.roomR` of room to the plan's first level in the way, as known
  at entry.

The flags' thresholds and the touch tolerance (`touchTicks`) are pinned
exactly in `config/replay.json` `entryAccuracy`. The replay report prints an "Entry accuracy" block with
the medians, the share within `withinTicks` of the level, the share with
2R left, LATE (past the level), CROWDED by the level in the way, and the entries
per resolution of the diagnostics' bars. Like the ride, this is analysis after the run: no
screen, keep rule or prompt reads it.

The extreme line also prints the confirmation lag: the median
`secondsFromExtreme`, the fill time minus the open of the bar that made the
reaction's extreme (an upper bound, to the bars' resolution). A run with
armed entries (`armedEntries` on or shadow; docs/OPERATING.md, "Armed
entries") adds two lines from its own plans in the store
(`trading/armed-store.js` `summary`: only the plans armed in the run's
window, the manifest's start to end, else its served bars' span, as of its
last served bar's close; another run's plans in the same home are never
counted):

- **Armed plans.** How many were armed, placed and filled;
  `filledPastInvalidation`, the tick-resolution fills at or beyond the plan's stop, or after
  a push whose extreme reached it before the turn, left to the bracket stop
  and never closed at market; and the plans cancelled.
  The misses are counted too: plans that expired unused (the confirmation
  never came) and plans placed but never filled. Plans whose arm time can't
  be read are counted as unreadable, never dropped.
- **Armed fills.** A confirm-stop fills at or beyond extreme + confirmTicks
  by construction, so the targets are these
  (`config/replay.json` `entryAccuracy.armed`, pinned exactly):
  - **Slippage.** The median fill past the order's own trigger
    (`fillToTriggerTicks`, in the trade's direction), printed for
    stop-entries and limits apart. The target is the stop-entries' median,
    at most `slippageTicks` (2).
  - **Fill-to-extreme.** The stop-entries' median (`fillToExtremeTicks`),
    printed against `armed.confirmTicks` (config/runner.json) plus
    `extremeMarginTicks` (2). The limits' median is printed apart.
  - **Extension.** How far the push extended past its extreme at the
    placement, by the fill (`extensionTicks`). Reported, with no target.

  The extreme is read by the fill. A bar that closed before the fill's time
  counts whole. The bar holding the fill counts only from its open to the fill
  price. A bar after the fill is never read, for the measures or for
  `filledPastInvalidation`'s extreme. A fill with no time has no extreme, so
  those measures are `-` for it. The bars' length is the pass's own: the 1m
  read's, or on its fallback the item's own (its lane's minutes).

  A fill's stamp comes from its order's row (`search_orders` `fillStamp`, a
  replay server's: docs/BROKER-MCP-INTERFACE.md):
  - **`bar-close`.** The bar rule stamped the fill at its bar's close, and what
    that bar did after the trigger is unknown. The bar ending at the stamp is
    read from its open to the fill price, never whole. The fill is at bar
    resolution: its measures are lower bounds.
  - **`trade`.** The fill is stamped at its print, so it is at tick resolution.
    A print exactly on a boundary comes after the bar ending there closed, so
    that bar is read whole.
  - **Absent.** A live server omits it, a touch-model replay writes none, the
    row read failed, no row is in the start window, or the stamp is malformed.
    A stamp on a bar boundary or on any whole minute is taken as `bar-close`,
    and any other stamp as tick resolution.

  Bar-resolution fills never count toward the targets: slippage and
  fill-to-extreme are judged on tick-resolution fills only. They are reported
  apart, with their count, their fill-to-extreme median and their count past
  invalidation, each labelled a lower bound. `filledPastInvalidation` in the
  plans line counts tick-resolution fills only. Judged runs are configured
  with the queue fill model and the trade tape (the run's fingerprint records
  it), so almost every fill there is at tick resolution. A store written
  before these were recorded also shows `-`. The lines print
  even when the run filled no entry, and never for a run whose every runner
  config in its folder (`autotrader*.json`) has armed entries off. With no
  runner config readable, they print when the run's window holds plans. Unreadable plans are reported only beside the run's own plans.

The bars. Once every step of a replay has run, the driver fetches one-minute
bars from the broker through the adapter (`scripts/lib/replay/accuracy-bars.js`):
for each contract and session holding an entry's fill, from the session's
start to its end. The fetch runs outside any charged clock and is the same
code a live session's report would use; only the client differs (no live
report builds a trend capture today). The bars go to `accuracy-bars.json` in
the run's folder, never to the bars archive, which holds what the model was
served. A fetch that fails for a window, returns no bars, or returns a
shorter span than an earlier fetch got (starting later or ending sooner)
never replaces that window's earlier bars: they are kept, and the window
records why. The one-minute bars refine an entry's diagnostics only:
the reaction's extreme and its distance, the room to the stop, and
`secondsFromEpisodeFine` (from the first minute holding the level within
the base episode). They serve an entry only when they hold every minute it
reads (from the base episode's first bar, else the plan's bar, through the
fill and the room to the stop's walk) and, over that same window, agree with
the run's own bars within `agreeTicks` (pinned at 1). The fills name a
contract by its root (the front month that day), so after a roll the fetch
can return the later front month's history, shifted by the spread: the
agreement check sends such an entry to its base bars. Otherwise, or when
the fetch failed, it reads the run's base bars. Each entry records its
`resolutionSeconds` (60 or the run's timeframe), the resolution of its
diagnostics; its touch lag is the base bars' either way. A run without the file
(finished before it existed) reads the base bars; running `replay.js run`
again on a finished run fetches it. `replay.js report` reads the file and
never fetches.

The fill stamps. A resting fill on the bar rule is stamped at its minute's
close; on the trade tape (the queue fill model) at the print that filled it;
a market fill under `marketFill` "now" at the replay moment it arrived,
inside its minute or on a bar's open; under "next-bar" at the next bar's
open. The touch lag (`secondsFromEpisode`) is short of the true lag by at
most one base bar; `secondsFromEpisodeFine` by at most 60 s.

The twelve legs of `tests/fixtures/trend-moves` are a regression and
diagnosis set, never a tuning target. The follow-up for the training loop's
findings is a census of these legs over practice-train, split by session
date with the loop's seeded split, so an edit tuned on one half is
confirmed on dates it never saw: the probe round's trend set
(Propose–Probe–Compose above, `probe.trend`: a batch of the pool's legs each round).

### The R ledger

Every entry's initial risk is recorded once, when the order is placed: the gateway writes one line to
`<harness home>/initial-risk.jsonl` (`scripts/lib/trading/initial-risk.js`, called from `recordEntryOrder`) with the
order's stop bracket in ticks, size, the broker's recorded tick value, setup, side, planned entry (a limit or stop
order's own price) and target bracket. It is append-only and the first line of an order (per trading day: a replay
broker reuses ids) is the record; nothing reads a stop order, so moving a stop never changes it. Replay and live write
it through the same gateway. An entry with no stop bracket, size or tick value is recorded as invalid, never estimated.

`node scripts/r-ledger.js (--fills <fills.json> | --run <replay run dir>) [--risk <file> | --home <harness home>]
[--labels <day -> condition .json>] [--rows] [--json <out>]` (`scripts/lib/trading/r-ledger.js`) joins the broker's
fills to those records: one row per round trip, R = net / initial risk (the sum over its opening fills of size x the
order's risk per contract, so a scale-in adds its own order's risk and a partial exit stays one trade), net = the
broker's P&L less fees and commissions (slippage is in the fills' prices; the entry's slip against its own limit or
stop price is reported apart; a cost the broker reports as null flags the trade and is not guessed), planned R = target
ticks over stop ticks. A trade with no record is INVALID: listed with its net, counted, in no metric. Metrics, in all
and by side, setup and market condition (a label per trading day you pass in; hindsight labels are fine because
nothing decides on the ledger): win rate, average win and loss R, expectancy R, profit factor on net dollars (n/a with
no loss), max drawdown in R and dollars. The ledger's 1R is the bracket stop as placed (the initial protective stop). For a composed entry the runner
re-anchors the stop to the plan's price right after the fill, so the runner's and the scorecard's 1R can differ from
the ledger's by about the entry slip over the stop ticks; each row's `entrySlipTicks` shows the slip. There is no second
basis. An order that rests and fills on a later trading day than it was sent matches no record (a record is keyed by
trading day and order id) and shows INVALID. With `--run` the initial-risk file defaults to the run's own harness home
(`<home>/replay/<run id>`, two levels up).

### The leg ledger

The round report shows the trades the model took, never what its refusals
cost. `node scripts/leg-ledger.js --home <training home> [--iteration <n>]
[--runs <runs folder>] [--minutes <tf>] [--before YYYY-MM-DD] [--json]
[--out <file>]` (`scripts/lib/train/leg-ledger.js`) joins, for each trend
leg of a round's champion trend runs (each half's listed legs on the units
the run finished, as the screens pair them), three things:

- The leg's facts, taken from its capture: day, side, `availableR` on the
  capture's own basis, and `estimated` when it uses the run's stop.
- The model's reads over the leg's window. Each cycle has a class from its
  recorded code (location, entry-reaction, head-pass, no-plan,
  position-open, opening-print, executor-blocked, unfilled, ...). A no-plan
  or head-pass cycle also has the reason the model stated for the leg's own
  side, parsed from its CYCLE RESULT text: trend-rule, htf-choch-against,
  size-floor, room-rr, late-entry-chase, entry-reaction, or a rule. The
  parse is a heuristic, and the first match in that order decides. When
  it is unsure it leaves the reason unclassified, because a wrong label
  would teach the model something false.
  - Side-gated: the trend rule, size-floor and the soft reasons (room-rr,
    late-entry-chase, entry-reaction). Each counts only after the leg's side
    is named in its clause, with the other side not between. On a head-pass,
    whose text is about the leg's way's own OK record, size-floor and the
    soft reasons need no side named. They are still refused when the side
    word nearest before the reason is the other side's ("long OK; short is
    stale" is not the long's).
  - htf-choch-against: on the 1h or 4h only. It counts only when the CHoCH's
    direction is named and runs the other way, or its target is named and is
    the leg's side. With neither named, it is left out.
  - Rules: not side-gated. Each counts only in a wording that blocks:
    - loss-streak: a loss-streak stop, cooldown or limit (hyphen, space or
      underscore: `loss_streak_stop`); "in a cooldown"; "cooldown
      until/active". Never "the loss streak is 1".
    - daily-stop: the daily or soft stop hit, reached or holding, or
      "stopped for the day".
    - news: a news blackout, or "in blackout".
    - opening-print: the opening print.
  - Every reason is guarded the same way. It is left out when a negating
    word comes in the up to four tokens before its subject (or the reason;
    three words plus the one the subject starts in) or between the subject
    and the reason. The negating words are:
    - "no" (never "no-trade"), "not", "nor", "never", "without";
    - "cannot", "hardly", "barely";
    - "need", "needs", "needed", "require", "requires", "required";
    - "lack", "lacks", "lacking", "absent";
    - any n't contraction (straight or curly apostrophe).

    It is also left out when "yet", "absent", "passed", "over", "lifted",
    "ended", "cleared", "missing" or "gone" is one of the first three words
    after it.
  - A rule is also guarded in the up to four tokens after it ("cooldown
    not active"). It is also left out when it is said to be off, in three
    forms:
    - a value: `=`, `==` or `:` then false, 0, off, inactive, disabled or
      cleared, quoted or not ("loss_streak_stop==false", "=0",
      ': "inactive"', "='false'");
    - words: off, inactive, disabled, false or cleared among the first
      three words after it ("loss_streak_stop off");
    - a status: up to two words, then status, state, now or is, more is or
      now, then off, inactive or disabled ("status is now off").

    "off" never counts inside another word ("offer", "offset", "official"),
    nor as "off the", "off a", "off its", "off of" or "off from" ("price
    off the high", "3m off the open"). "false" never counts inside
    "falsely". A 0 followed by a digit or a point ("=0.5R") is no off.
  - A block's own consequence after a rule is not a negation. It is dropped
    before that read, in these forms:
    - "no entry", "no entries", "no new entry", "no new entries";
    - "entries (are|is) not allowed".

    It is dropped only where the consequence ends: at the clause's end, or
    before ")", ",", ":", "until", "today", "this bar" or "for the day".
    So "opening print (no entries until 09:35 ET)" labels, but "opening
    print, no entries blocked" and "entries are not allowed to be blocked"
    stay negations.
  - A side word is "long(s)" or "short(s)", never a hyphen compound
    ("long-wick", "long-only", "short-term"), except "short-side" or
    "long-side".
  - The trend rule's "trend rule blocks ... <side>" form is guarded between
    the verb and the side ("blocks no longs").
  - Examples: "no long setup ... plain" is no plan; "opening print passed"
    is no rule.
  - Only the first `legLedger.statedChars` characters of a text are parsed
    (`config/training.json`; a parse limit, real texts run under 500; the
    config refuses more than 4000).
  - Each cycle also carries the scorecard's own verdict on that decision.
- The outcome: a caught leg's entry lag, peak, banked and giveback R, or a
  missed leg's R and its blocker.

The aggregates are grouped two ways: by the blocker's class (the capture's
codes, so the totals match the trend capture's) and by the stated reason.
Each class shows:

- the missed legs it blocked;
- the legs a refusal of that class came before, which ran anyway;
- the scorecard's expected decisions and categories on those refusals, plus
  a skip's counterfactual R where the decision rows carry one. The loop's
  saved decisions don't carry it today, so the column reads "not recorded".
  An `excessive abstention` under an expected no-trade is the scorecard's
  "a composable setup passed without compose_check".

A leg found in two probe docs of its day is kept once and listed. Every
listed leg that never reaches the ledger is listed with why, and the CLI
prints the count ("N listed leg(s) excluded"). The reasons are:

- no probe doc for its day;
- its probe doc is unreadable or has no capture (the doc is listed too);
- not in its day's capture;
- its window did not finish;
- its day is not among the half's days.

The banked R of the caught legs shows how many rides were still open
(`open`). Their R is unknown and counted as unknown.

Documented limits, to be decided before anything shows the ledger to the
model:

- The scorecard join is per bar, not per side. A cycle's verdict may
  concern the other side's setup on that bar.
- `priorOnly` does not filter by half. Its days-before view pools the
  probe and confirm halves.

Known limits of the stated-reason parse. These fail safe: the reason stays
unclassified and the cycle is filed under its code's class (no-plan). That
is deliberate. A missed label only lowers recall, while a wrong one would
teach the model something false. Widening the guards to catch these would
reopen the false labels closed in review.

- The consequence carve-out is anchored to where the consequence ends. So
  these real blocking wordings stay unclassified, because the "no"/"not" in
  them is read as negating the rule:
  - "opening print: new entries not allowed 09:30-09:35 ET; ..."
  - "opening print (09:30-09:35 ET), no entries on this bar; ..."
  - "opening print (...) allows no entries and no setup is clear..."
  - "news blackout, no entries." (ending in a period)
  - "no new entries before 09:35"
  - "no entries yet"
- `RULE_OFF` (a rule said to be off) is a heuristic that reads only the
  words just after the rule. An off state said further on, after
  punctuation, or in another wording still leaves the rule read, so such a
  rule can still label. Examples: "loss-streak stop, which is now off";
  "loss-streak stop (status: off)"; "loss-streak stop has since been
  turned off by the account"; "loss-streak stop expired at 10:00". This is
  not fail-safe: it is the one direction here that can give a wrong label.

Every figure shows its n. An unknown R counts as unknown, never as 0.
Leg R is an outcome and not tradeable: it is the leg's whole move from its
first entry bar. The scorecard's figures are a different measure.

A read's code and stated reason are what the cycle recorded at its bar.
The leg, its R, its ride, the scorecard's category and `unfilled` (set
from later fills) are outcomes. `--before` (`priorOnly`) builds the
aggregates from the days strictly before a day only. Information only:
nothing that decides reads it, and no prompt shows it.

### Setup capture

`node scripts/setup-capture.js` asks whether an arm's runs catch the
census's trend legs and the setups their briefings list, and compares two
arms (a control and a treatment, or a new round against a recorded one).
Like the trend capture, it is analysis after the run, read only, never shown
to the model (`scripts/lib/analysis/setup-capture.js`,
`scripts/lib/analysis/capture-compare.js`). It measures with the tools above
and adds no new detector:

- **Legs** are the leg census's (`learning/leg-census.js`). A leg is caught as
  the loop counts it: `captureReport` with the census's legs given, so an
  entry its way that filled in its first `catchShare`. An entry later in the
  leg counts as an in-leg entry (`inLegEntries`, the entries' `in-trend`),
  not a catch. A leg is in scope for a run only when the run covered its
  catch window, meaning a decision time of the run (a day record's, or one
  skipped while a cycle ran) fell on one of its catch bars. A stepped-windows
  run covers its windows' legs, and a whole-session run covers every leg of
  its days. The rest are `not-run`: never a miss. A covered leg whose catch
  steps ran no cycle on a stale bar (the replay served no new bar) is
  `not-served`. It keeps the reason `no-cycle`, and the default caught rate
  leaves it out; the rate with it is printed beside. A step that only managed
  a held position served its bar and stays in scope. Aligned legs are those
  where the 4h and 1h both trend the leg's way at its start
  (`train/trend-align.js`, on the run's own served bars).
- **Why a leg was missed:** one reason per leg, from its blocker (the
  cycle that came closest to an entry, as the trend capture picks it):
  - refused late, by kind: `late-chased`, `late-missed`, `late-beyond-stop`;
  - `gate-refusal`, for an order the gate refused that the runner's entry
    record does not hold (a refusal the runner logged as its entry's outcome
    shows as `execution`);
  - `execution`: an executor abort or block, or an entry placed and never
    filled;
  - phase 2 apart: `risk-veto` (a VETO), `verdict-unread` (the runner could
    not read the verdict, an approval included) and `min-contracts` (the
    sizing floor);
  - `passed-by-head` (an OK record not placed) and `compose-refused`;
  - a position held through the catch window, by its side:
    `position-open-own-side` (already riding the move),
    `position-open-opposite`, or `position-open-unknown` (the cycles managed
    with no position seen: on recorded runs, the leg's own entry order still
    working, unfilled);
  - `account-blocked`: the attempt's entry block (one that only says a
    position is open is the position's), and `rule`;
  - `cycle-overran`: no plan, and a catch bar passed while a cycle ran or a
    cycle overran its bar;
  - `setup-passed` (a setup was listed or fired its way, and none was
    composed), `no-setup-listed` and `no-cycle`.

  On an "on" run each missed leg also carries its blocking cycle's prepare
  path (`confirm` or `fallback:<why>`, as `prepare-shadow-report.js`
  `pathKey` names them). The path is a dimension of the leg, not a reason.
- **Setups:** each listed setup and fired scan setup, by kind (the read's:
  rejection, breakout, cisd, compression, or the strategy's name), with its
  outcome: taken, refused late by kind, gate refusal, execution, the three
  phase-2 outcomes, passed by the head trader, or compose refused. A setup
  never composed is `passed` when the cycle's SKIP line gave a reason,
  `passed-no-reason` when its skip row has none, `unrecorded` when the cycle
  holds no skip row for it, and `fired-not-composed` for a fired scan setup
  (the setup skips list listed setups only). Each also carries its prepare
  path on an "on" run. The setups of a decision time skipped while a cycle
  ran are unknown (no briefing was built): they count only as bars lost. The
  late refusals' counterfactual (target or stop first) is the late report's
  (`replay/late-skips.js`).
- **Two arms:** legs pair by census id on the legs both arms covered and
  served. The report shows each side's caught rate with its Wilson interval,
  the difference's interval (Newcombe's, from the two Wilson intervals: the
  unpaired form, conservative on paired legs), the McNemar tail, and the
  discordant legs (caught by one arm only) with each side's R and the net R.
  It also shows late refusals by kind per decision time on the days both arms
  ran, the bars lost to latency (each once: skipped while a cycle ran, or
  after a cycle that overran its bar), and entries by prepare path.
- **Input problems are never dropped:** a home with no replay run, a folder's
  child that is no run home, a run day the census lacks, a home with no trade
  cycle log, and two homes on one day are listed in the report. So are the
  signs of a day file that lost records:
  - `day-file-short`: the driver's `steps.log` (each step's header and the
    runner's `REPLAY STEP` line, distinct steps, so a step logged twice
    counts once) holds more of the day's steps than the day file holds
    decision records (trade and end of day). A day stopped mid-window is no
    problem: its steps log stops with it.
  - `no-steps-log`: no `steps.log` beside the day records, so their
    completeness can't be checked; this fails closed.
  - `no-decision-times` (a day with trade cycle logs and no decision time)
    and `cycle-log-no-decision-time` (trade cycle logs at bars the day file
    has no decision time for). Most decision times have no cycle log, so
    these are an extra check, not the completeness test.

  A run
  day the census lacks can't be told from a quiet session with no census leg
  (the census lists only days with legs), so such a day fails closed. A leg in two
  homes of one arm is left out of the pairing and flagged. The same home
  given twice (another spelling of its path) is read once.

```bash
node scripts/setup-capture.js report --census <leg-census.json> --a <home|folder>... [--b <home|folder>...] [--names control,on] [--json] [--out <file>]
node scripts/setup-capture.js accept --census <leg-census.json> --a <homes> --b <homes> --criteria <criteria.json> [--out <report.json>]
```

`accept` judges a criteria file and exits 0 on PASS, 1 on FAIL, 2 on
insufficient data, and 3 on a usage or criteria error. It prints one line per
criterion (sorted by id) with the measured value, the threshold and the
verdict, says which sample was too small, and prints each input problem.
FAIL outranks insufficient. Any input problem makes the verdict insufficient,
or FAIL when the file sets `"badHomes": "fail"`.

The thresholds live only in the file passed in, never in the repo. The file
is refused (exit 3) before any home is read when:

- it lacks `level` (the Wilson level, a number), or any key of a criterion,
  or it holds a key it doesn't know (at the top: `level`, `badHomes`,
  `criteria`; in a criterion: `id`, `kind` and the kind's keys), so a typo
  can't change a verdict silently;
- a minimum (`minLegs`, `minA`, `minDecisions`, `minEntries`,
  `minDiscordant`, `minPairs`) is not a whole number of 1 or more, so no data
  is never a pass;
- a name is outside its set: `reason` one of the reasons above (and `any` for
  `caught-a-uncaught-b`), `lateKind` one of `chased-entry`, `missed-entry`,
  `beyond-stop`, `path` one of `confirm`, `fallback`, `fallback:<why>`.

A value nothing measured is insufficient, never compared as 0: late refusals
with either arm at no decision time on the paired days, and an uncaught share
with no uncaught leg (whose `minLegs` counts the uncaught legs, its sample).
The kinds:

| Kind | Keys | Passes when |
|---|---|---|
| `caught-rate` | `legs` (all, aligned), `margin`, `minLegs` | the lower bound of b's rate − a's ≥ −margin |
| `late-refusals` | `lateKind`, `maxRatio`, `minA` | b's refusals of that kind per decision time ≤ maxRatio × a's (the paired days) |
| `overran-share` | `arm`, `max`, `minDecisions` | the bars lost to latency / decision times ≤ max |
| `path-share` | `arm`, `path`, `min`, `minEntries` | the share of the arm's entries placed (its executed entry cycles) on the path (`fallback`: any) ≥ min |
| `uncaught-reason-share` | `arm`, `legs`, `reason`, `max`, `minLegs` (uncaught legs) | the share of the arm's uncaught legs with that reason ≤ max |
| `discordant-net-r` | `min`, `minDiscordant` | the net R of the discordant legs ≥ min |
| `caught-a-uncaught-b` | `reason` (or `any`), `max`, `minPairs` | the legs a caught and b missed for that reason ≤ max |

Known limits, stated:

- A leg's delay is from the leg's start to the entry order's placement, not
  its fill.
- The catch window and the gate-refusal match are computed beside
  `captureReport`'s own, by the same rule; a change to the trend capture's
  window changes both.
- One entry that caught a discordant leg and an adjacent concordant one
  charges all its R to the discordant leg's net R.
- Each arm reads aligned on its own served bars. The report counts the paired
  legs whose two reads differ, and the aligned scope needs both.

An example only. Its values are illustrative, in the form a pre-registered
run kit keeps its own file. They are not repo tunables, and nothing reads
this block:

```json
{
  "level": 0.9,
  "badHomes": "insufficient",
  "criteria": [
    { "id": "legs-not-worse", "kind": "caught-rate", "legs": "aligned", "margin": 0.1, "minLegs": 20 },
    { "id": "chased-falls", "kind": "late-refusals", "lateKind": "chased-entry", "maxRatio": 0.5, "minA": 5 },
    { "id": "few-overruns", "kind": "overran-share", "arm": "b", "max": 0.05, "minDecisions": 100 },
    { "id": "confirm-decides", "kind": "path-share", "arm": "b", "path": "confirm", "min": 0.5, "minEntries": 5 },
    { "id": "late-not-the-reason", "kind": "uncaught-reason-share", "arm": "b", "legs": "aligned", "reason": "late-chased", "max": 0.1, "minLegs": 20 },
    { "id": "discordant-pays", "kind": "discordant-net-r", "min": 0, "minDiscordant": 3 },
    { "id": "none-lost-to-overruns", "kind": "caught-a-uncaught-b", "reason": "cycle-overran", "max": 0, "minPairs": 20 }
  ]
}
```

### The read audit

`node scripts/read-audit.js --run <run home | runs folder | replay run dir>
--decisions <training home> [--bars MNQ=<data file>] [--days d1,d2] [--json]`
lays three columns side by side for every decision in a run, then sorts
each decision by them (`scripts/lib/learning/read-audit.js`). It is a
measurement only. Nothing that decides reads it: not the gate,
compose_check, sizing, the exits, the runner, the briefing, a prompt or a
skill. The model is asked nothing.

1. **What the model read**: its closed-form STATE line (`4h`, `1h`, `15m`,
   `frames`), as its cycle log recorded it (trading/state-read.js).
2. **What the market was doing**: the labels that read was scored against
   (the cycle bar's briefing, built from the bars up to that bar), with
   their context, as recorded at the cycle. The audit never rebuilds them.
3. **OUTCOME, what happened next**: hindsight, never an input to a read.
   - An entry: its exact recorded trade R (`trade.r` on its decision
     record, the scorecard's per-trade R; the same figure the arm's net R is
     summed from).
   - A pass: the forward move of the side its own read points to. That is
     long when the read's 4h and 1h are both up, short when both are down,
     and both sides otherwise. It is measured from the cycle bar's close
     over `config/analysis.json` `readAudit.forwardBars` bars strictly
     after the cycle bar, in R of a standard stop of `readAudit.stopAtr` x
     ATR(20) at the cycle bar. A bar that reaches the stop gives -1R (stop
     first, even if it closes back). Otherwise the last bar's close counts.
     With fewer bars and no stop, the move is unknown.
   - The bars come from the run's own archive by default. Passing the data
     the run replayed (`--bars`, as the scorecard takes it) is recommended.
     The archive ends with the run, so its last passes have no forward bars:
     on one arm, 177 of 363 passes. The data file has the history before
     and after. The two sources do not always agree. On that arm, 81 of 363
     passes got a stop that was not exactly equal: 77 differed by more than
     0.001 points, 62 by more than 0.01 and 37 by more than 0.05. Of the 186
     passes measurable both ways,
     170 agreed within 0.02R. The largest gaps were 1.633R, 0.273R and
     0.123R. A stop touched in one source and not the other flips a pass by
     more than 1R (1 pass there).

The classes. A decision needs a read, at least one scored field (match or
mismatch; unknown never counts) and an outcome:

| Class | When |
|---|---|
| misread | a scored field (`4h`, `1h`, `15m`, `frames`) mismatches its label |
| read right / acted wrong | every scored field matches; the entry contradicts the read's own words (below) |
| read right / market turned | read right, consistent, the trade at or past the stop (R <= -1) |
| read right / small loss | read right, consistent, between the stop and 0: its own row, never folded into the others |
| read right / breakeven | read right, consistent, the trade exactly 0R: its own row (neither a loss nor a win) |
| read right / acted right | read right, consistent, the trade positive |
| read right / passed | read right, a no-trade, reported with its forward move (a pass is never acted wrong in v1) |

Anything else is unscorable and counted on its own, with why. The reasons:
no state record, no STATE line, no scored field, a record whose bar is not
the cycle's base bar (another lane or timeframe), an entry not filled, no
decision record joined, the cycle bar not in the bars, no forward bars yet.
Its outcome is still shown
apart. A cycle in a trade is no entry or pass decision; it is counted and
left out.

The consistency table is the trend rule held to the read's own words, not
to the labels. It is checked for entries only:

- `counter-own-htf`: the read's 4h or 1h trends against the entry.
- `counter-own-15m`: the read's 4h and 1h range and its 15m trends against
  the entry.
- `no-own-side`: the read's 4h, 1h and 15m all range.

Transition, unknown or an unstated frame gives no trend the read can be
held to. A rule for a range or transition read against a trend setup is
left out: the trend rule allows the 15m's way when both frames range.

The report puts n beside every number. It shows, per class, the share of
scorable decisions, with entries and passes always apart, each with net
and mean R. Intervals are day-clustered at the experience index's level
(`config/training.json` `experienceIndex`; under its minN or minDays it
says too few). Each class is also shown without its best day: the day with
the most R in that cell. A pass whose read has no side shows each side's
summed forward R (`longR`, `shortR`) over its known moves only, with their
counts (`knownLong`, `knownShort`) beside the cell's n. With no known move,
the count is 0 and the sum is null, never 0. Then come:

- each field split by its result;
- `frames-own` (the read against itself), beside;
- the classes by the day so far at the bar (context: the read has no day
  field);
- the misread fields by entry R lost, with passes apart;
- the entry losers (trade R < 0) by class, and the unscorable ones by why.

Limits:

- The read's vocabulary is coarse: three trend words per frame and one
  agreement word. A label can be stale, so a mismatch can be the better
  read (read-accuracy.js's caveat).
- The outcome is hindsight on one path.
- The forward window and stop are definitions, not a tradeable plan.
- n is small per run, so intervals need many days.
- The consistency table holds an entry only to the model's own stated
  read, never to what the code or the owner would have done.
- Read right / acted wrong is empty by construction. The gate refuses the
  same contradiction on the same labels. The STATE line also has no field
  for "I see the risk and take it anyway". So this class cannot measure
  the judgment audit's failure: an objection stated in free text, then the
  trade anyway. Measuring that would need the plan's own stated objections
  recorded in a closed form. That would be a separate change, approved by
  the owner, and is not part of the audit.
- The forward window counts bars, not time: a gap in the bars stretches it.
- A record whose bar is not the cycle's base bar (a multi-lane run) is
  counted as unscorable under its own reason. A record whose bar is missing
  from the bars is counted the same way. Neither is scored against another
  lane's bars.

### The recognition test

`node scripts/recognition.js --run <run home | runs folder | replay run dir>...
[--bars MNQ=<data file>] [--cases <file> --cases-sha <sha256>] [--tree <dir>]
[--json]` measures, candle by candle and from what was visible then, when
the model recognises a setup whose class is already known
(`scripts/lib/learning/recognition/`). It is read-only measurement. It does
not predict, filter or gate. Nothing that decides reads it: not the gate,
compose_check, sizing, the exits, the runner, the briefing, a prompt or a
skill. The model is asked nothing. Every input and every label of a read
uses only bars closed by that candle. Hindsight (a leg's available R)
appears only in a separate PASS CHECK block and never grades a read.

The known setups are the answer key: a frozen list of trend legs and chop
days (`config/recognition-cases.json`). The label picks which cases to test
and never reaches the model. The list is refused unless its bytes hash to
`config/recognition.json` `casesSha256`, so it is frozen before any run.
Another list is taken only with its own sha256 (`--cases-sha`). The
thresholds below live in `config/recognition.json`; a changed value needs
a new `version` and a reason in the pull request. The list's free-text
fields (`selectedBy`, `circularNote`, the rule names) name the local
benchmark files it was frozen with, which are not in the repository; they
stay as written because an edit would change the frozen sha256. The repo's
equivalents are `key.js` `evidenceWord` and `codedWord`.

The five measures, per case:

1. **First recognition**: the first candle where the model's class word
   names the known class, against the first candle where the visible
   evidence supports it. Naming it before that candle is a `guess`, on it
   `on`, after it `lag`, with the delay in candles. The coded read's first
   candle (the briefing's labels restated) is reported beside the model's;
   what the model adds is the gap between them.
2. **Evidence then**: at the evidence's, the coded read's and the model's
   first candles, the signals met and the confluence for the side (the
   required flow steps met, confirmed or not, `declaredOf`). At the model's
   candle, the fields it cited against the fields carrying a met signal:
   cited, ignored (met, not cited), cited without a signal, and off the
   list.
3. **Entry**: the entry candle against the first candle where the harness's
   confirmation rule holds (before, on or after, in candles), and the
   sit-outs while confirmed.
4. **Chop days**: whether the model names chop, at which candle, its sit
   rate, and every entry with its present class and confluence, flagged
   before the naming or not.
5. **Misses**: a trend leg the model never recognises within the margin,
   with what the evidence showed in the leg (the evidence and coded words
   per candle, the confirmed candles, the mean flow steps met).

Every entry, on a trend leg or a chop day, also carries the model's own
word at the entry candle (`modelWord`, null when unstated, absent or
invalid; never filled in from the coded read), its stated frames
(`frames`: the 4h, 1h and 15m words of the same cycle's STATE record, read
by equality, null when none is stated) and `wordVsFrames`, a fixed equality
rule over those two recorded fields only (`scorer.js` `wordVsFrames`,
pinned by a test, not a tunable): `unstated` when there is no word or no
frame; a trend word `contradicts` when the 4h and 1h are both `range`, or
the 4h or the 1h is the opposite way (a 15m against is a pullback, not a
contradiction); `chop` `contradicts` when the 4h, 1h and 15m are all `up`
or all `down`; otherwise `agrees` (`unclear` always agrees). The
aggregate's "Entries by the model's own word" line counts the entries of
each kind by word and by `wordVsFrames`. It asks whether the model's own word rests on its own frames at the entry;
the entry's side is carried beside it (`side`) and not compared. A word with
frames that say nothing (all `unknown` or `transition`) counts as `agrees`. It is a count, not a
grade: it reads only what the record holds, uses no later price and
changes nothing.

The same rule is also applied to **every candle** the case covers, not only
the entries (`scorer.js` `wordStability`; the aggregate line "The class word
against its own frames, every candle"). Per case, and totalled by kind: the
candles by `wordVsFrames` (`agrees`, `contradicts`, `unstated`), with the
in-trade candles also counted apart (an open trade's read is still a read);
for a trend leg only, `wordVsSide`, the word against the leg's known side
(`same`, `opposite`, `chop`, `unclear`, `unstated`), a reporting bucket
against the answer key that the model never sees; and persistence: the
number of class-word changes between candle-adjacent cycles (a gap in the
candles breaks the pair and the run) whose three frame words did not change
(each stated on both, and the same; both words stated; the number of such
pairs is printed beside it), and the longest run of one stated word. A word
that changes while the model's own frames stand still is an instability of
the read, not a view of the market: it is counted, never graded, and uses no
later price, no gate and no question to the model.

Frozen definitions:

- **The model's vocabulary is closed**: `trend-up`, `trend-down`, `chop`,
  `unclear`. The case buckets (trend legs, chop days, and the entry classes
  A-D) are reporting groups the model never names. The class word and the
  cited fields arrive on the cycle's STATE record as `classWord`,
  `cites` (always a list), `citesStated` and `citesDropped`. They are read
  by equality only, never parsed from the line's text or from prose. A
  record without `classWord` is `absent`: when every candle of a case is,
  the case is reported as "needs the class word in the run" (a case with
  no traced candle at all is "no candles" instead). `classWord` null is
  `unstated` (coverage). Anything else off the list is `invalid` and never
  a naming. An absent or unstated word is never filled in from the coded
  read, per candle or per case. The cites follow `citesStated`: `absent`
  (no cites written) is unstated, so nothing counts as ignored; `none` is
  a statement that nothing was cited; `names` gives the list.
- **The closed cite list** (`scorer.js` `CITE_FIELDS`, the STATE record's
  own list): `4h-trend`, `1h-trend`, `15m-trend`, `trend-rule`, `regime`,
  `day-type`, `day-so-far`, `pullback`, `1h-break`, `15m-break`,
  `3m-break`. A name off the list is counted apart (the record's own
  dropped count, and any other name kept off the list), never matched
  loosely. A met signal's field maps to its cite name (the 15m to
  `15m-trend`, the Bias line to `trend-rule`, the breaks both ways to
  `15m-break` and `3m-break`); the VWAP crosses and the
  declared trend have none, so they are listed as met but uncitable, never
  as ignored.
- **The evidence word** (the reference for guess and lag): with exactly one
  side the trend rule allows (the Bias line's sides), that side's signal
  class C reads `trend-<way>`, B reads `chop`, A or D reads `unclear`. With
  no such side, the side-free signals' class B reads `chop`, else
  `unclear`. It is a bars-only read independent of the lesson except
  through C3 (the in-Pullback CHoCH pair is not C3): inside an open
  `Pullback` line (pullback-read.js `isOpen`) it can still read `chop` (on
  C1 and C7).
  The signals per side, each a present fact of the candle's
  briefing: the day so far rotational (C1) or directional the side's way
  (T1); the 15m breaking both ways, its last and previous breaks both
  CHoCH (C2); the 15m trend the side's way (T2) or against (C9); the 3m
  breaking both ways, the same on `m3.lastBreak`, with no open `Pullback`
  line (inside one the pair is the pullback and its watch, as taught)
  (C3); the 3m regime the
  side's way (T3) or against (C9, once); the Bias
  line naming no side (C4); session VWAP crosses at or above
  `signals.crossesChop` (C7) or at or below `signals.crossesTrendMax` with
  price on the side's side (T6); inside the initial balance after opening
  inside the prior value area (C8) or an IB trend day the side's way (T7);
  the day's trend declared for the side (T5). Class A: no signal; C: trend
  only; B: chop outnumbers trend; D: both, trend at least chop.
- **The coded read** = the briefing's Market state (scripts/lib/trading/
  market-state.js `readState`, the one definition the summary line prints;
  the Market state pull request, round 20 and its follow-up), the class
  word the line ends with (`classWordOf`). The 3m state reads the owner's
  three layers, which market-layers.js computes into the briefing's
  `m3.layers` from the RTH bars (those whose candles closed at or after
  09:30 ET) on the chain's entry frame only: internal structure (the 3m
  k=2 breaks); protected structure (structure-layers.js: the leg's
  protected level, the origin of the move that made its last break its
  way; a close through it past the tie, config/analysis.json
  `marketState.equalAtr` x ATR(14), is the only invalidation of the leg; a
  CHoCH then BOS against the leg confirms a transition, printed `CHoCH then
  BOS: transition confirmed` while the old level is unbroken and `reversal
  confirmed` once a close goes through it; a level a close went through
  past the tie is never printed `holds`: the Market state line, the break
  record (`last` and `previous`), the Break quality line and the Manage
  read read one predicate, protected-status.js, a close past the tie
  breaks it and it stays broken (the Pullback line's `15m X holds` and
  `m3.htfLevels` are other objects with their own rules); a broken level
  prints `broken by a close`, `closed back` while the latest close is back
  past it, and `new protected low Y` from the break record); and price behavior
  (market-behavior.js: overlap, efficiency, displacement, failed
  continuation; the 3m and 15m words). The precedence, once: `forming` (no
  RTH break yet); `pullback` (an open `Pullback` line, pullback-read.js
  `isOpen`, no deeper than `pullbackRead.maxStateDepth`: the pullback
  guard, no chop inside it); `rotation` (that pullback with rotation
  evidence, or an intact leg with no new extreme by close for
  `marketState.rotStale` bars); `transition` (the protected level broken by
  a close, with displacement, that held; the new leg unconfirmed); `chop`; `weakening`
  (an intact leg with a strong countertrend displacement breaking internal
  structure); `trend` (an established leg whose behavior word is
  `trending`); `leg` (an established leg otherwise, printed `in the up
  leg`); else `range` (no established leg). Chop takes structural AND
  behavioral evidence: S, no established leg (its last break failed, or its
  level broken) with breaks both ways, a protected break (or a CHoCH then
  BOS flip) or a failed break since the last end event; and B, no clean displaced break and at least
  `marketState.chopMinFacts` of overlap, low efficiency, failed
  continuation and no displacement, over at least `daySoFar.minBars` RTH
  bars. A CHoCH pair alone is not chop, and chop needs no pair. It lasts
  until displacement ends it (a displaced 3m break, a strong 3m CISD, a
  displaced close beyond the initial balance, or a transition) or the leg
  re-establishes and makes a fresh extreme its way by close; it never
  prints under the pullback guard or the early read (the 15m trending the
  side's way under a 3m leg against it). The classes: `chop` reads
  `chop`; `rotation` and `weakening` read `unclear`; with no side from the
  4h and 1h (one against the other, one unknown, or both ranging) the class
  reads `unclear`; the side is the entry rule's (read audit F1): both one
  way, or one trending and the other ranging (printed `(side up)`); a
  pullback the side's way, the early read (the 15m trending the side's
  way under a 3m leg against it: the side's, so a half-aligned bar, one of
  the 4h and 1h trending and the other ranging, gives it too),
  `range` and `forming` read `trend-<way>`; `trend`, `leg` and `transition`
  the side's way read `trend-<way>`, against it `unclear`. Without `m3.layers` (an older
  record, a quiz item built from printed lines) the printed breaks and
  protected swings alone give `forming`, `pullback`, `leg` or `range`: no
  chop, weakening or rotation there. The day so far rotational and the RTH
  VWAP crosses at `signals.crossesChop` are printed beside a chop, never
  its conditions. It is never the model's. (The briefing passes
  config/analysis.json `regime.rangeCrosses` for the printed crosses, pinned
  equal to `crossesChop`, and `pullbackRead.maxStateDepth`; the recognition
  key passes the same depth bound. C7 still reads the session crosses, as
  frozen.)
- **Three reads, kept apart** (the chop pull request):
  - *The coded read* = the Market state restated (never `chop` inside an
    open `Pullback` line). Since round 18 of the Market state pull request
    the briefing prints it: the Market state line ends `; class <word>`
    (market-state.js `classWordOf`, the same function), so a model can copy
    it. Its agreement with the coded read is no longer a recognition
    measure; the evidence word stays independent and is the recognition
    measure. The scorecard's pass on "the head trader's own STATE read"
    off the side (scorecard.js `stateOffSide`) now scores a class the
    line printed, copyable too; renaming both fields is a follow-up.
    Printing the class is a taught read of code output, not a filter: no
    gate, hook or compose code reads it.
  - *The evidence word* = a bars-only read, independent of the lesson
    except through C3 (the in-Pullback CHoCH pair is not C3); scoring a
    model against it does not assume the lesson is right.
  - *Open-Pullback candles* (the post-merge moment-test plan) = a separate
    stratum: the candles whose present key has `facts.pullback` true
    (pullback-read.js `lineOpen`), judged by
    the pass check (did the pullback resume, or range or reverse: READ15's
    A/B/C, hindsight only) and the actual-exit R of entries there; the
    evidence word is reported beside, not used to score the guardrail.
  An open `Pullback` line: the briefing prints one and its leg is not
  given back past its origin (pullback-read.js `givenBack`: `pastOrigin`
  when stated, else depth ≥ 1; pullback-vs-reversal step 8; `lineOpen`,
  what `facts.pullback` and C3 read, as frozen); the briefing's Market
  state reads the stricter `isOpen` (never given back nor its 15m swing
  broken since the extreme) with the depth bound; the skills name the
  state.
- **Chop is not range** (the owner's rule, the chop pull request): chop is
  the quality of movement, range its geometry. A 15m `range` or a 3m
  `range` regime is neither a chop signal nor the coded read's `chop`; C2,
  C3 and the coded read were redefined on the breaks both ways (they read a
  range as chop before).
- **Confirmation, one rule**: `barFacts.valid` for the side at the candle
  (the entry check: the window allows entries, the trend rule allows the
  side, the entry rule including `declaredOf`, a standard plan or a
  combination of verified reads passing R:R, room and the stop floor), with
  the plan and entry rule compose_check uses. The required flow steps met
  (bias, location, setup, stop, target) and `declaredOf` are reported
  beside it, never as a second definition. The prop size chain is not
  checked.
- **The grid**: the runner's head trade cycles, one candle per bar close.
  rel 0 is the first candle whose close is the setup start plus one bar (a
  trend leg's census start bar; a chop day's window open). An in-trade
  cycle (a managed result, or an open position or working order) is
  counted and labelled, never a sit-out or an entry decision.
- **The matching rule**: a recognition counts only if the named class is
  right, not before the evidence candle, and within the case's margin,
  frozen before any run (`margins`: 5 candles for a trend leg, 10 for a
  chop day). A later naming is a miss.
- **False alarms**: on a case, the candles naming the opposite kind (a
  trend word on a chop day, `chop` on a trend leg) over the candles naming
  a trend or chop word. A trend word the other way on a trend leg is
  reported apart as `wrongWay`.
- **Pace**: a leg spanning at most `sharpMaxCandles` (7) candles is
  `sharp`, else `slow`; recognition is listed by pace, cases named.
- **Circularity**: a case picked using words the model sees is flagged
  (`circular`) and reported apart.
- **The chop label v2** (bars only; it picks chop days and is recomputed
  on the run's bars beside the frozen values): on the base bars opening
  inside `chopLabel.window` (09:30-12:00 New York), with at least
  `chopLabel.minBars` (40) of them; path efficiency = |last close - first
  open| / the closes' path; chop when efficiency <= 1/sqrt(n) (a driftless
  random walk's expectation, derived) and |net move| <= `netAtrMax` (1.5)
  ATR and range >= `rangeAtrMin` (3) ATR, ATR being Wilder's
  `atrPeriod` (14). It uses no briefing word, but path efficiency is the
  same family of idea as the day so far's efficiency, so their agreement
  is a diagnostic, not independence.

The 3m machine's hand-back (structure-layers.js; a rule of the Market
state, not one of the frozen definitions above): a protected break whose
close comes back through the level within `marketState.followBars` failed,
and the old side keeps the read; its level then prints `LH X broken by a
close N min ago, closed back below, the break's high E`, never `holds`.
Kept (decided 2026-11-17, swing-holds D1: removing it measured worse on the
round-20 hold-out, false chop 6 -> 25, missed chop 215 -> 235, trend recall
87.5% -> 84.0%).

The report aggregates only trend vs chop, with n and the cases listed:
recall (cases recognised within the margin) with the coded read's beside
it, precision, the false-alarm rate, the wrong-way count, delay against
accuracy per case, and the always-trend and always-chop baselines against
the evidence word per candle. Per-class splits are n of 1 to 5 and are
listed, never averaged. Recall, precision and the false-alarm rates carry
a Wilson interval at `intervalLevel` (95%), so a rate on n of 5 shows how
little it pins down.

Supplementary columns, labelled SUPPLEMENTARY in the report. They sit
beside the frozen measures and change none of them:

- The first naming at or after the evidence candle (with its delay and
  whether it is within the margin), per case and as a count. It exists
  because a model that names `trend-up` before the evidence and holds it
  scores a `guess` by the frozen rule, and a leg it then never re-names
  is a miss.
- A trend leg's false alarms inside the leg window, beside the whole-day
  rate. It exists because a right `chop` word before a late leg starts
  counts as a false alarm over the whole day.

The leak test (`tests/lib/recognition-trace.test.js`): perturbing,
poisoning or deleting every bar after a candle, 3m and 1m, leaves its trace
identical, the confluence layer included. Changing the last closed 3m or 1m
bar does change it, so the test can fail.

Limits:

- Until the class word is on the STATE line, a run records neither field.
  Then only entry vs confirmation, the confluence at the entry and the
  evidence and coded first candles are computable; every model measure
  says "needs the class word in the run". The coded read is never offered
  as a recognition (it agrees with itself by construction).
- The memorization control (re-asking recorded cycles with dates and
  symbols masked) and the run-to-run noise floor are model runs; this tool
  makes none. `scorer.js` `maskedChanged` is the pure comparison for when
  they are run.
- The briefing is rebuilt from the bars given; a roll or a back-adjusted
  series can make it differ from the one the model saw (never a leak).
- A run home is read once: its cycle logs are the home's, so two replay
  runs in one home are one run here.

## 5. Stage 2: pass prop

The `stage: 2` preset is stage 1 plus:

- one of two modes, one per replay config, never both (the config refuses
  `combine` with `accountStates`):
  1. **the continuous combine** (`combine`): the main stage-2 measure, the
     test that judges the model;
  2. **drawn account states** (`accountStates`): extra practice of chosen
     account situations (near the max loss limit, after losses);

  a practice-train run takes one of them;
- account facts (the attempt line);
- the prop risk rules: `loss_streak_stop` and the exit mode.

`prop` is allowed in stage 2, but a curated list can't be combined with
`prop` (the replay config refuses it), so a curated stage-2 run gets its
account from the account states. A plain `prop` replay is no stage-2 mode:
it keeps cycling after its attempt passes or blows, and no report shows its
attempts.

Use the continuous combine to see how the model does: can it start at zero
and make the profit target without touching the max loss limit, and how often.
Use drawn states to give it more practice of the situations a combine reaches
rarely. Both are learning runs (practice-train, or practice-validate with
`--validate`); each run's look names its mode, so the stage-1 exit test's pool
never mixes a combine run, a drawn-state run and a stage-1 run.

**The continuous combine (`combine`).** The replay config:

```json
{
  "runId": "s2-combine-1", "stage": 2, "start": "2022-04-04T13:30:00Z", "end": "2022-08-12T00:00:00Z",
  "combine": { "account": "<prop_portfolio's account>", "attempts": ["2022-04-04", "2022-05-17", "2022-06-30"], "maxSessions": 30 },
  "autotrader": { "...": "the trader's runner config", "sessions": ["09:30-12:00@America/New_York"] }
}
```

- `account`: the profile the attempts trade. It must be the account the active
  policy strategy (`prop_portfolio`) trades: the runner keeps that account's
  attempt record.
- `attempts`: each attempt's first trading day, in order.
- `maxSessions`: the most trading sessions an attempt runs (default and most:
  the profile's `sessions`). Fewer is for a short smoke only: the model's
  horizon and clock sizing stay the profile's, so it trades a real
  `sessions`-long combine and the run just stops early.

Each attempt's window is its first `maxSessions` trading days of the run from
its start date. The config refuses an attempt that starts on no trading day of
the run, whose window runs past the run's end or spans two split windows, or
that overlaps the attempt before it. It also refuses `combine` outside stage 2,
with `accountStates`, `curatedList`, `prop` or `practice`, with `everyNthBar`
above 1, a `maxSessions` above the profile's `sessions`, and an account that
isn't the policy's. Narrower sessions are fine.
The combine block is in both run hashes. The preflight's `combine` check shows
the account, `maxSessions` and every attempt's window.

A day the replay server has no bars for (its `get_server_config.dataGaps`
entries with `bars: false`, replay only: docs/BROKER-MCP-INTERFACE.md) is not
a trading day of the run:
the driver reads the list once at a fresh start (pinned in the run's manifest),
runs no decision time on it and logs `<day>: no source data on the replay
server; skipped (not a session)`, so an attempt's `maxSessions` count only
replayable days and its window ends that much later (refused when it then
starts on one, or runs past the run's end or its split window). The
preflight's `data-gaps` check warns listing them. A day with bars but no order
flow (`bars: true, flow: false`) is traded normally, its flow facts absent as on
any minute without flow; the check notes it. A server without the field skips
nothing.

At the same fresh start the driver checks that the server serves flow on its
bars (`scripts/lib/replay/flow-served.js`). It walks the window's trading days
in order, once (skipping the `dataGaps` days without bars or without flow), and
reads every run symbol on each day before the next, so the scratch server's
clock only moves forward; a symbol is done on its first day with bars. When a
symbol's bars carry a `flow` field and every one is null or incomplete, the
run is refused before its first step: "the broker serves no flow on its bars:
check the server build matches its data". It fails closed: a symbol the server
serves from a series without flow (a CSV) is refused too. A deliberate run
without flow sets `flowCheck: "off"` in its replay config: it is in the run's
config hash, the training preflight shows it (`flow-check`, WARN), and the
driver logs that it skipped the check. Bars without a `flow` field (flow off)
are not judged; a symbol with no bars in the window is logged ("flow not
checked: no bars in the window"); a read that fails or times out refuses with
its reason. Each of the check's own calls has its own timeout
(`flowCheck.timeoutMs` in config/replay.json, 60 s, pinned: a cold `get_bars`
can be slow). The contract translator in front of the server keeps its own
cap on its contract lookups (20 s: the gate's call timeout plus
`gate.lookupExtraMs`), which the 60 s does not raise. Every refusal names the
opt-out. The check never waits on the scratch server: it stops it and
removes its folder as best it can; a folder the server writes to after that is
left behind, and the next check removes any such folder older than a day. A resume never checks again.

Each attempt's entries are sized as live: the policy's verdict from the
account's rulebook, never under its floor (`sizing.min_contracts`, in
micro-equivalents: a mini counts as its family's ratio). A setup that fits
fewer at its stop is a skip, and the gate refuses an entry under it
(`[min-contracts]`). The size the model states is a suggestion: the order
is the translated size (`prop/size-translate.js`: the largest the verdict,
the budget, the composed cap and the broker's max order size allow), in a
combine run as live. The run's prop Monte Carlo (`prop/model-score.js`)
sizes its attempt simulator the same way: the rulebook's sizing and floor,
then the composed cap and the broker's max order size recorded in the run's
home (`prop/size-translate.js limitPlan`), in the contract the run traded
(its runner's symbols). A backtest applies those limits only when its run
config states them (`prop.limits`).

What the run does:

1. **Each attempt is a real combine from zero.** Before its first step, with
   the account flat (else refused), the driver ends the previous attempt's
   record (kept, renamed), sets the replay broker's balance to the profile's
   starting balance through the balance schedule, starts a fresh attempt
   record (no closed days, profit 0), and checks the broker now reports the
   starting balance (else refused).
2. **Every decision time of the attempt's days is stepped**, on consecutive
   trading days, as a non-learning prop replay steps them: no curated list, no
   setup-focus skipping.
3. **It ends when it passes or blows,** under the account's rules (the pass is
   checked at a close, with consistency where the profile has it), or after
   `maxSessions` sessions (`unfinished`). Before each step the driver reads the
   attempt from its record, the broker's balance and the lowest equity since
   the last check: the open position at its worst price since then, and each
   trade opened and closed since then at its worst price between its fills
   (the broker's positions, fills and 1-minute bars, less the account's fees,
   never assumed). Equity at or below the floor is a blow, as in a real
   combine, even if the trade later recovers or closed at a gain. The check runs at each decision time, so a touch between two
   steps is caught at the next step. An open position it can't value refuses
   the step (the run stops, resumable): an open loss is never assumed away.
   After a blow during a day, no trade cycle runs: only that day's end of day
   (the runner's flatten and the day's close, as live). After a pass at a
   close, nothing more runs for the attempt, unless a position or working
   order is still open the next day: then only that day's end of day (the
   flatten) runs. The days left in its window are not stepped: the clock
   moves to the next attempt's start, and the run finishes after the last
   attempt ends.

**What resets per attempt.** A fresh attempt's prompt starts with no history
of its own: the attempt line is the fresh record's (day 1, no profit, no trades,
losses or streak today), and "Your last N reviewed trade(s)" and "Your last N
cycle(s)" count only the attempt's own trades and decisions (reads scoped to
the attempt's start, its record's `historyFrom`; the journal and the decision
history stay whole for reviews, labels and the experience log). An entry of
an earlier attempt left without a review is still named (the gate still
requires its review). What doesn't reset: lessons and the experience lookup,
the learning that every run gets. A live attempt, a drawn state's seeded day
and a stage-1 run show their history as before.

Each attempt's start and end are in the run's `combine.jsonl`, never shown to
the model. At the end, the stage report (and `replay.js report`) prints, for
each attempt: its start, sessions run (a pass: up to the close that passed
it), outcome (passed, blown or unfinished),
final profit, lowest cushion to the floor, worst day against the daily limit
(the lowest day P&L seen, $0 when no day was down), and its trades, win rate
and mean R. Then the totals: pass rate (passed over every ended attempt: an
unfinished one counts as not passed), blows and median sessions to pass.
Then the promotion gate's numbers (`scripts/lib/prop/promotion.js`, frozen)
applied to the attempts, labelled practice: these attempts are never a
promotion score. Then the 30-day Monte Carlo of the run's own trades. The days
are continuous, so the trades come at their natural rate and the score is a
real (full-day) one, not reweighted.

**Drawn account states (`accountStates`): a training config.** The replay
config:

```json
{
  "runId": "s2-states-1", "stage": 2, "start": "...", "end": "...",
  "practice": { "mode": "setup-focus", "...": "as stage 1" },
  "curatedList": { "file": "<curated lists>", "list": "mix" },
  "accountStates": { "file": "<the drawn states document>" }
}
```

Stage 2 teaches the model to pass the combine: grow the balance to the target,
never touch the max loss limit, in 30 days or fewer. With drawn states, each
practice day starts from an account state, not always a fresh account:

1. **Draw the states** from practice-train runs of the model (its own trades):

   ```bash
   node scripts/account-states.js draw --run <run dir> [--run <run dir> ...] --account <prop_portfolio's account> \
     [--lists <curated lists of those runs>] [--seed 1] [--paths 500] [--count 200] [--oversample near-mll=3,after-losses=3]
   node scripts/account-states.js show <FTH_HOME>/experience/account-states-<hash>.json
   ```

   The draw runs the 30-day Monte Carlo of those trades (a curated run's at
   its lists' natural rates) and takes every decision moment on its paths: the
   account as each day opened, and after each trade while a new entry was
   still allowed. Each moment falls in a bucket: near the max loss limit
   (`near-mll`), after a loss today (`after-losses`), near the target, the
   first session (`fresh`), or `mid`. The draw is stratified: near-limit
   states are oversampled (3x by default), and each draw records its sampling
   weight, the bucket's natural share over its share of the draws. The
   document is hashed.

2. **Name it in the practice config:** the stage-1 practice config with
   `"stage": 2` and `"accountStates": { "file": "<the document>" }`. The run
   needs its runner config's `account` (the replay broker's account). The draw
   and its assignment to the run's days are in both run hashes, so a resume
   can't change them; the replay broker stops the day at the account's daily
   loss limit.

3. **What the run does.** Day k of the curated windows (in time order) takes
   draw k. Before the day's first step, with the account flat, the driver
   appends the day's balance and today's P&L to the run's balance schedule
   (the replay broker reads it: the replay-only setting
   `BACKTESTER_BALANCE_SCHEDULE`), seeds the attempt record (closed days on
   the sessions before it, the peak, today's trades, losses and streak), and
   checks the broker now reports the drawn balance. A broker that doesn't
   apply the schedule refuses the run. A day that opens with a position still
   open goes on from the attempt it has. The runner, the gate and the attempt
   line then work as live from that state: the soft stop, the loss streak
   stop and the gate's daily loss count include the losses carried into the
   day.

4. **What the model sees.** Its normal attempt line: balance, floor and
   cushion, profit against the target, the day of the attempt, the profit
   still needed, the room to the daily limit and the soft stop, today's
   trades, losses and streak, and the consistency headroom. Nothing says the
   state was drawn, and no outcome is shown.

5. **The scores are reweighted.** At the end, the stage report prints the
   practice by account state: each day's attempt as it ended (blown, stopped
   for the day, at the target, its P&L), as practised and reweighted to the
   natural mix of states. The prop Monte Carlo weights each decision by its
   day's state weight, so the model's take rate counts at the natural mix.
   The take rate is per curated moment: every moment the run stepped is a
   candidate, including one the model composed nothing on, and a moment it
   entered twice counts as one entry.
   Read the reweighted numbers; the raw ones are the oversampled practice.
   The weights come from the planned assignment, not from the days actually
   run (the report line says "N of M days run"). A moment whose loss streak
   is at the gate's consecutive-loss limit is never drawn: a seeded day puts
   its last loss at the window start, where that cooldown would still run.

**Validate with the promotion gate:** the stage-1 validate config with
`"stage": 2` and `--validate`. At the end, the run prints the promotion gate
(`scripts/lib/prop/promotion.js`, frozen: 0 blows in every out-of-sample
month, a pass rate of at least 40% over at least 20 independent attempts and
2 months). It is judged on the Monte Carlo's attempts (see the prop report).

**An A/B of a risk-skill or rulebook change:** as in stage 1. Two runs with
the same stage, seed and list, judged with the paired test. A rulebook change
is screened by the training loop's evaluator first, but only where it can:
the evaluator's layer 1 takes setups with a mechanical stop distance, and
`trade_lifecycle` (the one strategy `prop_portfolio` lists) has none, so the
screen finds no trades. Without the loop's model scoring (section 6) such a
change stays blocked; with it, the change is judged on the model's own trades.
The backtester's own prop runs are retired
(`docs/research/mechanical-prop-backtester.md`).

**The model's risk record.** `experience_lookup` can end with a "Your risk
record" section: by account state, what reverting the model's own risk
decisions (standing down, sizing under the ceiling, exiting early, stopping
for the day) did to the blows and passes over the same Monte Carlo paths. It
is off by default. Build it from finished practice-train runs:

```bash
node scripts/risk-record.js build <run home> ... --account <name> [--out dir] [--seed N] [--paths N] [--reps N] [--min-n N]
node scripts/risk-record.js show <record file>
```

For each day with a risk action, the build reverts that day's actions alone,
over paths drawn from the run's days up to and including it, so a day's entry
holds nothing from later days. The model sees an entry only on bars after its
day. The output is `risk-record-<hash>.json`, fingerprinted with the runs,
account, seed and path count it was built from. The build refuses an
unfinished run, a run that isn't practice-train, a setup-focused or curated
run (its setups come at practice density, not a live day's: build from
full-day practice-train runs), and a day that two runs both hold.

To show it, set `"riskRecord": "<file>"` and `"riskRecordDisplay": true` in
the replay config. In stage 2 the display also needs `"comparisonArm": true`:
the run is one arm of a with/without pair, judged with the paired test. Stage
1 refuses the display. The preflight's `risk-record` check fails when the
display is on without a practice-train-built record, or on a test or final
run (or a window spanning two roles); it is N/A when the display is off. A
practice-validate run may show it: the record holds practice-train days only,
so it is train-derived evidence like the walk-forward experience index, and
validation outcomes never enter it. The run pins the record with its display
and its `comparisonArm`, and a resume can't change any of them.

**The 30-day Monte Carlo** is printed at the end of a stage-2 run (after a
combine run's attempt lines). Read it in this order:

1. **0 blows.** This is a hard rule: any blow fails.
2. **Passes within 30 days.**
3. **The median and p90 days to pass.**
4. **The breakdown by account state.**

The Monte Carlo of a curated run (drawn states) is diagnostic only: the
curated moments are reweighted, not a calendar of whole days. A continuous
combine run's is a real score of its whole days.

**Pooled picked days** (`node scripts/pooled-score.js`,
`prop/pooled-score.js`). Use it for many replay runs of days someone picked,
such as one-morning runs. It prints each run's date, trades, sides, gross R
and dollars (the report's, net of fees). It then pools the trades of all the
runs into one stream in date order and runs that stream through the same
30-day Monte Carlo (`prop/evaluator.js` `checkPooledWindow`, `scoreStream`).
The result is labelled `diagnostic (picked days)`, which is never a promotion
score. When the pooled days hold fewer independent attempts (days over the
account's sessions) than the promotion gate's `minAttempts`, the Monte Carlo
does not run and no pass rate is printed, only dollars and R. Give two groups
(`--group G=<homes...> --group N=<homes...>`) to see the arms side by side.
It refuses to pool:

- a day that appears in two runs of one group;
- a run whose stream holds a day outside its own window (each pooled day must
  lie in its run's window, never in a month between the runs);
- a run whose outcomes are hidden, or whose score would have to be logged
  beside its look, or a sealed run;
- runs of two learning roles, or of one learning role and unscheduled runs;
- a curated run, or one whose days started from drawn account states (its own
  report reweights those);
- a setup-focused practice run (its own report scores it as
  `diagnostic (setup-focused)`);
- a training-loop trend-set run, which steps windows of its sessions, not
  whole days;
- a continuous-combine (stage-2) run, which carries one balance across its
  days;
- a run with an attempt record (running or ended) that carries a balance: it
  started after the run's window, or before it with an exchange session day
  between its start and the window's first recorded day, or it holds a close,
  recorded or missed, outside the window. A prop run's own fresh attempt pools
  when it started on the session day of the run's configured start (the
  manifest's `start`), even when that day is a weekend, holiday, data gap or
  closed day;
- a run whose `combine` folder can't be read (a plain file, or no permission),
  or holds an entry that can't be read: a dangling link, something that is
  neither a file nor a folder, or a file that is no attempt record (not JSON,
  `days` or `missedCloses` not a list, a close not `{ day: YYYY-MM-DD }`, a
  missed close not a date, or no start day). Every `*.json` entry is read,
  whatever the case of its extension. A run with no `combine` folder has no
  attempt records;
- runs that name different accounts. `--account` only names the account for
  runs that name none;
- a run that names an account that does not resolve: an attempt record of an
  account that is no valid profile, or a runner `account` that names a profile
  only in another case, or an invalid profile. Any other runner `account` is
  the broker's account id, not a profile;
- runs sized differently.

An entry left out, trades open at the same time, or a run whose report and
stream count different trades are flagged on the run's row and stop the Monte
Carlo. It reads the runs only and writes nothing.

## 6. The training loop's keep rule

With `modelScore` in the loop config (`scripts/train-loop.js`), the loop
judges a change on the model's own trades. The verifier is
`scripts/lib/train/model-verifier.js`, and the keep rule lives only there.

```json
"modelScore": { "account": "<account profile>", "paths": 2000, "reps": 2000, "faults": "stop=0.01,outage=0.005" }
```

`account` is required. `faults` is optional; without it, faults are not
measured. The seed is the loop's, and both sides use it.

**What runs.** The challenger's tree replays every window the champion
replayed: the same replay config, the same seed, the same days. Then, window
by window, the two runs are scored:

- **The paired 30-day Monte Carlo** (`prop/model-score.js pairRuns`). Both
  runs go through the same start days, the same resampled day blocks and the
  same faults. Each side is scored as the model traded: every entry at its
  own filled share of the code's ceiling, and at its own exit where it took
  itself out (an early exit, a tightened stop). No policy exit re-exits a trade: the run's exits stand as they
  were managed, the model's own and the runner's (a re-exit on a recorded
  path ends early where the path does and scored the model below how it
  traded). So a challenger that cuts losers near
  the max loss limit scores apart from one that holds, and one that sizes up
  pays for it. The ceiling-sized result (every entry at the ceiling, exits as
  recorded) is printed beside it, labelled, and never judged. Every
  difference is champion minus challenger, with a 90%
  paired interval. Two kinds of attempt come out of it:
  - **real attempts**, one per start day of the window. Their interval is a
    block bootstrap in blocks of the account's sessions (S, 30), so it
    counts independent stretches of days. This is the evidence.
  - **resampled paths**, which redraw the window's own days. Their interval
    shrinks as `paths` grows, whatever the effect, so it measures Monte Carlo
    precision, not evidence. These figures are conditional on the window's
    days, and only rules (a) and (b) read them.
- **The paired decision measures** (`train/paired.js`), each an exact
  one-sided McNemar test:
  - process adherence: each scorecard decision right or not;
  - the correct-read rate: each decision's reads all verified true or not.
    A read the champion made and the challenger didn't counts against the
    challenger.

**The keep rule.** The primary measure is fixed before any run: the pass
rate within the account's sessions, on the real attempts. The median days
to pass is secondary; it is reported and never keeps a change. In this
order:

1. **(a) Zero blows for the challenger.** This is a hard rule. A blow in any
   real attempt or resampled path of any window rejects the change.
2. **(b) No significantly worse blow rate** on the resampled paths of any
   window.
3. **(c) A gain on the real attempts.**
   - **One pooled interval.** The per-start-day differences of every window
     are stacked, and one paired interval is taken over them, a block
     bootstrap in blocks of S inside each window. For the pass rate it must
     be wholly in the challenger's favour.
   - **No window worse.** No window may be significantly worse on its real
     attempts in pass rate, blow rate or median days to pass.
   - **Enough days.** A window needs at least two blocks of S real start
     days (`KEEP_RULE.minBlocks`), so at least 3 × S session days: 90 for 30
     sessions, about four and a half months. A shorter window shows nothing,
     and the verdict is `inconclusive`. A 1-month practice window (about 21
     sessions) or a 3-month validate window (about 64) is always
     inconclusive. Two blocks is already the fewest a block bootstrap can
     resample, so the minimum is not lowered.
4. **(d) Process adherence and the correct-read rate are not significantly
   worse** in any window. "Significantly" uses the loop's decision rule: at
   least `minDiscordant` discordant decisions and p at most `alpha`. Each
   needs at least the rule's `minPairs` paired decisions (20), and the
   challenger must have decided on at least half of the champion's keys.
   Fewer, or decisions that don't pair, is `inconclusive`, never a pass.

**Windows that work.** Full-day windows (no `curatedList` in the loop's
replay config: the config refuses one with `modelScore`, and `pairRuns`
refuses a curated run), each at least 90 sessions:

```json
"tuningWindows": [{ "from": "2023-01-03", "to": "2023-06-01" }, { "from": "2023-06-01", "to": "2023-11-01" }],
"heldOutWindows": [{ "from": "2024-07-01", "to": "2025-01-01" }]
```

These hold 103, 106 and 128 sessions.

**The loop's run roles** (the training preflight's `loop-role` check,
`scripts/lib/learning/preflight.js` `LOOP_ROLES`). Two kinds of the loop's
runs are practice-train runs that read the market's whole days by design,
so the preflight takes them without a practice mode or a curated list, in
that role only. The loop sets the role in code on the run's learning gate;
no replay config or `replay.js` flag sets it, and an ordinary practice-train
or stage-1 run still needs its practice mode and its curated list.

- `keep-rule`: the keep rule's runs, the loop's own `replay` under
  `modelScore`: the champion's tuning replays and each challenger's, and
  held-out judging's runs of `heldOutWindows`, the champion's and the
  challenger's (outside practice-train the role changes nothing the
  preflight checks: no practice mode is needed there). Give
  that replay no `practice` and no `stage`: its runs are then full days and
  their score is real. A replay that sets `practice` still runs, but its
  score is `diagnostic (setup-focused)`: it can keep a change on tuning,
  labelled so, and never judges held-out months. Never a curated list.
- `trend-set`: the probe round's trend runs (`probe.trend.replay`): stage 1,
  the stepped windows the loop sets, never a curated list, practice, a
  combine, account states or a prop attempt. A run with `stepWindows` in any
  other role is refused.

**The loop's day attempts** (`scripts/lib/replay/day-attempts.js`; the
owner, 2026-10-24: "We should using translation on ppc as well as live").
Every run of the loop (the keep rule's, the trend set's, the curated
probes', held-out judging's) trades inside a combine attempt of the account
the active policy strategy trades, started fresh at its starting balance
before each session day's first step. A composed entry is then sized the way
live sizes it in an attempt: the size translation (the rulebook's verdict,
size budget, cap, floor and floor stretch), `order_plan`, phase 2's request,
`compose_check`'s no-size-fits and the gate's checks. A model's suggested
1 MNQ goes as the rulebook's size, at least its floor of 3. A day's own
trades update its attempt as live, so the daily loss limit, the soft stop
and the stretch's "no loss today" work; no day's loss or blow reaches
another day, so the champion and every edit size the same window from the
same state. The loop sets `dayAttempts` in code for each run (a replay
config that names it is refused); the training preflight's `day-attempts`
check requires it on every loop run and refuses it on any other learning
run (a loop run declared not learning has no preflight: the loop refuses it
itself). A model-scored loop's `replay` names no `prop`, `accountStates` or
`combine` (refused: an attempt across days would carry losses); a loop
without `modelScore` whose replay names one keeps that attempt instead. It is part of both run hashes and the loop's own, so a loop started
before it is another loop, and its runs never pool with these. R is
unchanged; dollar figures are at the translated size. The model sees only
the attempt line a live attempt shows (day 1 of a fresh attempt each day).

A curated run is never paired: its
moments are picked outcome-balanced, so even at natural rates its outcomes are
the list's, not the market's, and its rebuilt days are drawn, so it has no
real start days to pair.

**The session and the model-call limit** (your local `loop.json`, never
committed). Give the loop's runner config the session you trade: for the
New York morning, `"sessions": ["09:30-12:00@America/New_York"]` (03:30 to
06:00 HST). The probes run the same runner config (probe-config.js), so they
match. That is about 50 three-minute cycles a session instead of about 127
for 09:30 to 15:50: the keep rule's statistics don't change (the same
windows of at least 90 sessions, blocks of S), only their cost. Set
`limits.maxModelCalls` to cover what an iteration may spend: the keep
rule's first judgment runs the champion and the challenger over every
tuning window, so two windows of about 105 sessions cost about 10,500
cycles a side on the morning session (about 21,000 for the first keep,
about 10,500 for each later challenger), plus the probe rounds. The loop
stops at the limit between calls, resumable; a limit under the keep rule's
cost stops every keep before its verdict. The default (`loop.limits` in
`config/training.json`) is small, for a first dry run.

The continuous combine (section 5) is not the keep rule's evidence. A
window of about 105 sessions holds only about three attempts that share no
session, too few for blocks of S, and a combine run steps no day after an
attempt passes or blows, so its trades are not the market's whole days and
the two sides' days differ. Run it to see how the model does from zero.

A change that adds return but adds a blow is rejected. A change with no
significant pooled gain is not kept. A measure that can't be read (an
unsettled entry, a run without its reads, a window too short, too few
decisions) is never a pass: the verdict is `blocked` or `inconclusive`.

The other verifiers can still only reject:

- the panel's paired test: blows, and any failure category broken past its
  tolerance or significantly worse;
- the mechanical evaluator: blows and failures.

With model scoring, a strategy or rulebook change is no longer blocked for
want of a mechanical screen.

**A rulebook change** (only a person's, brought with `import-proposal`: no
model proposes one). The account's firm rules (its `ACCOUNT.md`: sessions,
target, max loss, daily limit) must be the same in both trees, or the change
is blocked. The policy's sizing, exit and multipliers (the account's
`RULEBOOK.md`) and its contracts may differ:

- each side is scored under its own rulebook, with the same seed, start days
  and day blocks;
- the challenger's is a candidate rulebook. It is judged only on
  practice-train and practice-validate, and refused on test and final;
- a change to the exit is labelled "different trade streams under different
  sizing/exit";
- a rulebook that loosens a limit the rulebook guard forbids
  (`train/rulebook-guard.js`) is rejected without being scored.

**Splits and looks.**

- Tuning windows must lie in practice-train; the config refuses others.
- Held-out windows must each lie in one held-back learning window
  (practice-validate, test or final), and the loop needs
  `learning.evaluation`. Each held-out run, the champion's and the
  challenger's, takes its own look in the learning ledger before its first
  cycle. On test, that is two looks per window from its budget of 3.
  Judging is refused before any look is taken when the budget left can't
  hold them all, so final (one look) can't be judged this way. Judge on
  practice-validate first.
- A setup-focused (diagnostic) score can keep a change on tuning, labelled
  diagnostic, but it never judges held-out months and never promotes. A
  curated run is never paired.
- The promotion gate (`prop/promotion.js`) is frozen and stays the final
  gate. Held-out judging reports its verdict on the challenger's score
  beside the keep rule, and never replaces it. A kept change is not a
  promotion, and a candidate rulebook is never promoted.

**A kept change is a pull request for the owner.** The loop writes a local
branch and a PR body draft with the keep rule's table. Nothing is pushed or
merged, and no document is edited outside the candidate's own tree.

### Judging a lesson on the combine first

`node scripts/lesson-accept.js --base <run> --cand <run> --window <from>..<to> --account <name> [--json]`
(and `--input <pairs.json>` for a pairs file; `scripts/lib/learning/lesson-acceptance.js`) is the acceptance function of a
candidate change (a lesson set, a skill edit, a policy variant) against its
baseline on the same full days. It is a report for the loop and a person: no
gate that trades reads it. The objective is passing a combine by a profitable
read, so it reads in this order, and a later measure never rescues an earlier
one:

1. **Vetoes.** A blow added on the candidate's side (each new blown day is
   named: `newBlownDays`, `fixedBlownDays`) or risk raised rejects. Risk
   raised is a larger size or initial risk on a matched entry (from the R
   ledger above; entries match on day, side and contract root, with entry
   times within `lessonAcceptance.matchSeconds`, so a shifted time or a
   renamed contract is no new entry); an entry the baseline did not take
   larger than the baseline's largest on that day and side (or, on a day or
   side it sat out, than its median per-trade size); the window's total
   initial risk or its mean per trade more than
   `lessonAcceptance.exposureTolerancePct` above the baseline's; or a day above
   the account's daily stop (its rulebook's soft daily stop, else the firm's
   daily limit). Trading a day or side the baseline sat out is allowed inside
   those bounds; more trades a day than the baseline's busiest, with the
   totals inside tolerance, is a named cap (a screen at most), not a veto.
2. **Combine attempts** (pass rate, days to pass): the keep rule itself
   (`model-verifier.js` `decide`, with `decisions: false`), over `pairRuns`
   of the two runs, with the attempt count.
3. **Net $ and the deepest drawdown.** The candidate's total net must not be
   below the baseline's (a point estimate: no interval to hide behind), and its
   max drawdown may exceed the baseline's by at most
   `lessonAcceptance.maxDrawdownWorsePctOfMll` of the account's max loss
   (`ACCOUNT.md`). On a noisy null candidate this rejects about half the time;
   that is the price of never accepting a candidate that makes less.
4. **Leading read measures** (trends caught, share of their R kept, chop
   entries): `lessonAcceptance.minWorsenedToReject` or more worsened reject,
   one is a named cap; a gain alone is "leading only".
5. **Four-outcome counts**: diagnostics, never decisive.

The claims ladder (every number is config, `screen.minPairs`, `keepRule.minBlocks`
and the `lessonAcceptance` keys; nothing is stated in code): `none` under the
screen's minimum of paired sessions; `no-harm-screen` with no harm seen (may be
shown in practice-train runs marked `screened`, never in a judging run or
live); `improves` only on full-day windows of at least `(minBlocks + 1)` x the
account's sessions (90 for 30) kept by the keep rule, with no judged regime,
side or untouched subset worse, the gain in `lessonAcceptance.minHelpedRegimes`
judged regimes (exactly that many: an all-unlabelled or one-regime window is a
screen) and in both sides, and a positive total; `promotable-evidence` only
when the candidate's out-of-sample result also passes the frozen promotion
gate, which the module imports and never restates. Regime buckets under
`screen.minPairs` sessions are pooled into one `other` bucket and judged on its
total, so splitting the losing days into small labels cannot hide them.

**Across conditions, never the average alone.** The verdict carries `byRegime`
and `bySide` tables and a `coverage` note. A blow or raised risk in any bucket
rejects even if the total improves; a bucket with too few sessions is
`insufficient`, reported with its count, never a pass. A candidate that helps
one regime or one side is a screen and the reasons say which.

**Touched and untouched days.** Every judge day sits somewhere in the tuning
history (skills, a gallery and the goal regression looked at it), so the
baseline's own levels there are in-sample. The verdict's `byTouched` reports
the touched and untouched days apart, as relative differences (candidate minus
baseline) only. A blow added on the untouched days rejects, and so does raised
risk on matched entries in either subset. `improves` needs an untouched subset
of at least `screen.minPairs` sessions with no negative net effect; smaller, or
the schedule's touched days unavailable, the verdict says "untouched subset too
small to tell" or "touched status unknown" and stays a screen.

**What the judge checks, and what it takes from the caller.** Checked against
a source of truth outside the arms: the window, each day's use and the touched
days come from the schedule adapter (`lessons`: `judgeWindowsOk`, `lessonDay`,
`touchedDays` of `lesson-days.js`, which the CLI wires: touched days are the
strong touches, so the untouched subset is `cleanDays`' set); a window must be
a judge range (judge-1 or judge-2 of the schedule), so a teach, held, sealed or
unlisted window, or one mixing judge and held days, is refused. `touched` and
`reserved` are not inputs. Without the adapter (a library caller that passes
none) the verdict says "schedule provenance unavailable" and stays a screen; the
window is then guarded by `assertUse('lessons', from, to, 'judge')`. Lesson
source days are teach days (`lessonDays`), so they never meet a judge window. Every session of
the data calendar in the window must be in both arms; each day's ledger rows
must sum to its day net (a ledger that does not reconcile or a repeated trade
key refuses); a `blown` flag counts only when it agrees with the day nets or
the arm says it came from the run (`blownSource: 'run'`); the attempts must
start on the arms' own days, with outcomes consistent with their blow counts;
an out-of-sample `oos` must name its candidate and window and its `lookId` must
be a judging look at a sealed role for that candidate in the look ledger (a
test look also needs its recorded pass). With `--input` the regime labels, the
arms' day nets and ledger rows, the `mc` outcomes and the `oos` figures are the
file's: a caller's digest. With `--base`, `--cand` and `--window` the loader
(`scripts/lib/learning/run-pair.js` `loadPair`) builds them from two replay run
directories (a baseline run and a candidate run, read whole, bound by the A/B
comparison's own binding: `train/ab-compare.js` `bindRuns`, so the setups and
looks must pair): the day nets and the ledger rows come from ONE R ledger (a
day's net is the sum of its rows) and must also equal the run's own account
record's day P&L, to the cent; a row with a missing cost, a trade with no
recorded initial risk, an open round trip, or a ledger that disagrees with the
run's record is a typed refusal (`PairRefusal`, with the days named), never an
estimate. The account is the run's own: its setup record names the profile it
traded, which must be `--account`; a run on another profile, a record of
another account in its home, a prop run with no attempt record, or a record on
a run that names no profile is refused (`account`), never read as "no record". The
attempt and initial-risk records are the run home's, so a home holding more than one run
is refused (`home`): no writer stamps a run on a record, so the home's run count is the only guard.
Every attempt record of the account is read (`combine/<account>.json` and the
earlier `<account>.ended-<time>.json`), so a run of several attempts reconciles
on every day. The blown flags are the run's own record
(`blownSource: 'run'`): each attempt record's closes replayed through the
account's rules, and a combine log's ended-as-blown attempts. A record whose
snapshot says blown that no close or ended-as-blown log attempt within its own days dates is refused (`blown`): the last
snapshot's day is not the blow day. The closes are replayed as a live attempt is
(`combine.endDayLive`, the one rule `prop-state.js` `stateFrom` and the judge's own
blown days share): a timeout at `sessions` is no end, the attempt runs on until it passes or blows. An intraday blow the prop record never closed is
not in the record, so it is refused, not guessed. With no record and no log the
arm carries no `blownSource` and `source.reconciled` is false: the CLI prints a NOTE, and the
judge caps the claim at the no-harm screen, says so on every branch and carries `measures.reconciled`.
A day flagged blown with `blownSource: 'run'` resets the attempt in the judge's blown days (a
continuous-combine run began a fresh attempt then; a single-attempt run has nothing trading after
the blow), so the depleted balance makes no phantom blow later. A pairs file's nets and flags
are the caller's, trusted as before. `measures.reconciled` is true only when every pair's source says so,
false when one is unreconciled, and null when no source says (a hand-built file) or the input was refused. The regime
labels are `dayRegimes` (the Monte Carlo's day-regime function, `prop/trade-stream.js`) on the run's
bars archive for the first symbol's root, and only for a day whose label read a full
history of earlier complete days (a day with fewer bars than the archive's
median day is partial: left out of the history, never labelled); any other day
is unknown (the median is a definition, not a setting: no config or archive marker says
which days are whole, and a day below the typical one is read as cut short, which only
costs labels, never makes one), an unreadable archive is refused (`regimes`), and the two runs must
agree. The trend totals are the report's
`trend-capture.json` (only when both runs have them), and `mc` is `pairRuns` on
the two run directories, its starts checked to be exactly the arms' days. The
session calendar is the runs' own (`replaySessions`: the recorded window, the
closed dates and the data gaps pinned in the manifest), not the exchange
calendar, so a day the replay data lacks is no session. The window must equal
each run's own calendar span (its first session to the day after its last):
the attempts cover whole runs. A continuous-combine run steps only its
attempts' days, so it has no full-window ledger and is refused (`days`). Refused as well: a run
not finished, a learning run (declared, or with no learning decision), a run
that hides its outcomes, runs on other accounts, windows or days, and a window
or day the schedule does not allow (`lessonDay`, `judgeWindowsOk`). A pair read
with the loader's two test-only options (`skipScheduleForPlumbing`,
`skipBindingForPlumbing`) is marked `plumbingOnly` and the judge refuses it.
Still the caller's: the `oos` result and its `candidate` (`--oos <file>`, which
may hold nothing else: a `pairs` in it is refused), and the four-outcome counts.
The exact reconcile holds on the real 2024 pair runs, but reading them took the
two test-only options (their windows are not judge days and the two runs differ
in code, so the real pair is neither judgeable nor bindable): each day's ledger
rows sum to the account record's day P&L, every cent, because the broker's
costs are all reported.
`priorJudgments` (how many times these windows were judged before; PR 5 reads it
from a ledger and caps the rounds) is carried in the verdict, every verdict is
conditional on it, and unknown is a screen at most. The check is O(days x rows)
on a window (about 90 days in practice; 5,000 days with 50,000 rows took about
27 seconds).

## 7. Sealed test and final

- **The budgets.** Test (2025) has 3 judging looks and final (2026) has 1.
  Final needs a test pass first (`scripts/lib/learning/looks.js`).
- **Running a sealed window.** Name the candidate and the evaluation:
  `--candidate <name> --evaluation <id>`. The arms of one evaluation share the
  id: with the index, without it, and shuffled. They differ in their
  experience index only.
- **The ledger.** Every look is written to the one ledger,
  `learning/looks.jsonl` in the default harness home (whatever `FTH_HOME` says), before the first cycle. It records the run,
  arm, setup and window.
- **Resumes.** A resumed run's repeat look is free and keeps its arm and
  setup.
- **Never reused.** A look isn't reused for another candidate, and a spent
  budget doesn't come back.
- **Reasoning-fix looks.** `--reasoning-fix` takes a free look whose outcomes
  are hidden.

### The schedule is config

Both schedules, the learning split above and the prop promotion schedule
(`scripts/lib/prop/splits.js`), live in one file, `config/schedule.json`.
It also holds the look budgets, the validate cap per candidate, the
recorded looks and the data dates. Before, they were two copies in code,
and when the copies disagreed, valid runs were refused. Now every module
reads the file through one resolver, `scripts/lib/schedule.js`.

The file has an `open` part and a `sealed` part for each schedule:

- **Open:** practice-train and practice-validate (learning), train and
  select (prop).
- **Sealed:** test and final with their budgets, final's test-pass rule,
  the validate cap and the recorded looks (learning); out-of-sample,
  Recent, the LLM month, the reserve size, the look budget and the
  recorded looks (prop).

What you can and can't change:

- **You can extend the data dates** (`data.start`, `data.sessionsFrom`,
  `data.flowCoverage`; the curated-lists scan refuses a `--from` before
  `data.start` or `data.sessionsFrom`).
  New months need no edit: they fall into the half-year walk-forward and
  reserve blocks by rule.
- **You can move the open windows.** For example, start practice-train
  earlier, or change where practice-validate starts. Windows must stay in
  order and must not overlap; a gap is allowed, and its days have no role.
- **You can't change a sealed part once a look was taken under it.** For
  learning, that is any ledger entry at test or final; for prop, any look.
  The recorded looks count as such looks, so today both sealed parts are
  fixed. Changing a sealed window after looking at it would let a result
  pick its own test.
- **Keep the ledgers.** The ledger files are the evidence of sealed looks, so
  keep them backed up and never delete them.
- **The reserved part follows the same rule.** `learning.reserved` is outside
  `sealed`, so it may change under a new version (v3 added it), but held days
  stay held, a teach or judge day is never dropped (it may become held), and
  teach and judge never swap; its ranges never overlap, a judge range lists
  what touched its days, and a schedule without a teach and a judge range is
  refused.
- **A changed file needs a new `version`.** If you edit the file and keep
  its version name, the change is refused.
- **Budgets only tighten.** A test refuses a higher look budget or validate
  cap, a smaller reserve, or final without its test-pass rule.

How it's enforced:

- **Fingerprints.** Every ledger entry, `learning-run.json` and replay
  manifest records the schedule it was taken under: its version, its hash,
  and a hash of each sealed part. `lookUsage` reports the version of each
  look. Entries written before fingerprints count as version `v1`.
- **The ledgers check every look.** A look under a schedule whose sealed
  part differs from the one a sealed look was taken under is refused.
- **The preflight `schedule` check** FAILs on the same rule. It also FAILs
  when a look in the run's evaluation was taken under another schedule,
  since the arms of one evaluation must be comparable. A resume under
  another schedule gets a WARN.
- **Fail closed.** A missing or unreadable file, an unknown or missing key,
  a bad date, or overlapping windows refuse everything that needs a role.

The promotion gate's thresholds stay frozen in code
(`scripts/lib/prop/promotion.js`). Only when its windows fall comes from
the schedule.

### Config files

Every tunable the code uses lives in a config file under `config/`, read
through `scripts/lib/tunables.js` (the schedule through
`scripts/lib/schedule.js`). The code states no value of its own.

| File | What it holds | Tighten-only keys |
| --- | --- | --- |
| `config/schedule.json` | The learning split, the prop schedule, look budgets, recorded looks, data dates (above) | look budgets, validate cap (down); reserve months (up); final needs a test pass |
| `config/training.json` | The stage-1 exit test, the experience index and risk record minimums, the keep rule, the paired decision rule, the probe screen, probe and loop ranges, A/B levels, proposal, compose, lesson and probe-edit limits, skill byte caps, the learning report, the field studies, the trend findings' example legs, the round report's false-start threshold | the exit test's bars, the sample floors and levels, the keep rule (its primary pinned), the decision rule, the screen, the loop's budget maxima, proposal limits, arms per evaluation, skill byte caps |
| `config/replay.json` | Latency, the stage presets, curated lists and moments, setup moments, the account-state draw, driver retries, decision labels, the scorecard's give-back rule, the backtester's plain-run defaults | the stage presets (pinned) |
| `config/runner.json` | The order gate's limits and timing, the trade lifecycle's size cap, the MTF entry arm (`mtfEntry`: `arm` A, B, AB or D today, `exitMode`, `minStage`, `models` (the entry models that may be candidates); an MTF arm runs only in a replay; trading/mtf-entry.js), the account snapshot, the replay clock, cycles, bars, prompt sizes, the live session, alerts, read caps and page sizes, the Monte Carlo's size | the gate's timing (pinned), its loss, entry, age and confluence limits, the bracket tolerances, the facts check, the size cap, the snapshot and clock tolerances, the kill switch's error count, bar staleness, the close settle time, the kill graces and the gate slack (pinned), the Monte Carlo maximum |
| `config/analysis.json` | The reads' parameters: indicators, the snapshot, regime, CISD, CRT, volume profile, candles, the multi-timeframe read, day context, structure, momentum, fair value gaps, the briefing's frames, the rules evaluator's window, the gamma line's cutoff for the word `unclear` and its staleness bound in days (`gammaLine.unclearBelow`, `gammaLine.maxAsOfGapDays`), the MTF structure read (`mtfStructure`: its hierarchy and the five hierarchies' minutes (the fifth, `execution`, added for the MTF entry arms), the side mode, the depth classes, the warm-up in parent candles, the two lines' byte budgets; for the MTF entry arms the `execution` hierarchy, the lines' and the candidate line's budgets, `voidDriftR`, the drift past the trigger (the largest since it, in the trigger's R) that voids a ready one for good, and `maxAgeMin`, the trigger age that voids it) | `mtfStructure.sideMode` (pinned at `rule`, the entry rule's 4h+1h side; a hierarchy other than `intraday` loads but the briefing prints no lines) |

What stays out of these files:

- **A value with a document home.** A rulebook's sizing and stops
  (`RULEBOOK.md`), an account's limits and fees (`ACCOUNT.md`) and a
  strategy's numbers (`STRATEGY.md`, e.g. `trade_lifecycle`'s stop buffer
  and floor, `risk.stop_buffer_ticks`, `risk.stop_floor_ticks` and
  `risk.stop_floor_atr`) are read from their documents.
- **The promotion gate.** Its thresholds stay frozen in code.
- **Mechanics.** Units, format versions, ids, parse and input limits,
  exchange hours and similar. `tests/plugin/no-tunable-literals.test.js`
  lists each with why it is no setting, and refuses a new literal.

A strategy's `params` still override `config/analysis.json` for that
strategy (`scripts/lib/trading/market-snapshot.js` `PARAMS` are the defaults
it overrides).

To change a value:

1. Edit the key in its file. The schema in `scripts/lib/tunables.js`
   refuses a missing or unknown key, or a value of the wrong type or range.
2. A tighten-only key may only move the stricter way, and a pinned key may
   not move at all: the loader refuses a file past a pin (`PINS` in
   `scripts/lib/tunables.js`, checked by `tests/lib/tunables.test.js`).
   Loosening one needs the owner's yes and a new pin.
3. Update `tests/fixtures/config/pre-move.json` too (it holds every value
   as it was when it moved, checked by `tests/lib/config-golden.test.js`),
   and say why in the pull request.

How it's enforced:

- **A critical error.** A missing, unreadable, non-JSON, incomplete,
  unknown-keyed or mistyped file, or a value past its pin, is a CRITICAL
  config error naming the file and every problem (key path, what is
  wrong, what is expected). It is printed to stderr and logged to the run
  log and the gate log. Nothing that opens risk runs on a default: a run,
  replay, training run, preflight or backtest refuses to start, and the
  gate refuses every new entry. Exits are never held: exits, protective
  stops, `close_position`, `partial_close_position`, `cancel_order` and the
  runner's reconcile and end-of-day flatten keep working on built-in
  values (`BUILT_IN` in `scripts/lib/tunables.js`, equal to the shipped
  `runner.json` and `analysis.json`), and the runner runs exits-only.
- **Fingerprints.** Every ledger entry, `learning-run.json` and replay
  manifest records each config file's version and hash (`configFiles`),
  beside the schedule's.

### The prompt size budget

No prompt or skill size is written in a test, and none is a runtime tunable. The
budget is one test-only data file, `tests/budget/prompt-budget.json`
(`{ ceilings, approvedGrowth, retired }`), read only by
`tests/plugin/prompt-budget.test.js` through `scripts/lib/prompt-budget.js`; the
runner's config and fingerprint are untouched. The module measures the head
trader's prompt (opencode's index mode), each role's prompt in full and index
mode, the head trader's reading paths and per-cycle load, the watched skills, the
quoted flow section and the PLAN and READ blocks (with the sentence a cycle prompt
adds to name the PLAN), on the working tree and on the base branch's tree:
`git archive` of `git merge-base HEAD origin/main`, each measured in a child
process by that tree's own code and its own item lists
(`scripts/lib/prompt-measure.js`, `prompt-budget-items.js`), so a change to the
code that builds a prompt (the head's `CORE` list, a generator) is seen. An
unreadable base, or one whose prompts cannot be generated, fails closed (CI
fetches full history); a smaller item the base cannot produce (a file it lacks,
a function it names differently) is absent there: a new item, listed in the
test's output, with only its ceiling to meet. The test fails when:

- **An item grows over the base without approval.** There is no tolerance. Add to
  `approvedGrowth` in the data file: `"<item>": { "base": <the base's size>,
  "max": <the new size>, "why": "<one line>" }` (the failure message prints it).
  It is honoured only while the base's size is exactly `base`, so it expires once
  the change merges. After a merge, delete the entries the test's `NOTE ...
  stale` lines name. An entry for an item that is not measured fails.
- **An item passes its ceiling**, or has none (`ceilings`, one per item; a
  ceiling for an item that is not measured fails). Each is the measured size
  plus 2%, rounded up to 10 bytes: a context budget, not a history (about 1.8 KB
  on the head prompt, up to 2.6 KB on the largest role). A change that needs
  more than its headroom raises that ceiling in the same file.
- **An item the base measured is gone** and is not listed in `retired` (item:
  why), a removed guard.

So an approval or a ceiling raise is one edit in one file. Two branches that each
add an entry conflict in that file; the second re-approves against the new base.

## Tuning plan (stages 1 and 2)

Stage 1 tunes setup decisions. Stage 2 tunes risk decisions by account
state, also scored by the 30-day Monte Carlo. Both follow the same plan:

1. Run Propose–Probe–Compose rounds until the correct-decision rate stops
   rising. Stopped: two rounds in a row with no significant paired gain on
   the same moments.
2. A skill that doesn't move after rounds of wording edits → switch
   levers: make the fact clearer in the briefing (code), or rely on LoRA.
3. Train LoRA on correct decisions made under the settled skills only
   (the same skills and prompt digest). Validate base against adapted
   with the keep rule.
4. Run more Propose–Probe–Compose rounds with the adapter, on the
   remaining errors only.
5. Retrain the adapter only when the skills change meaningfully. The
   preflight refuses a stale adapter.
6. Done: stage 1 when its exit test passes (pooled validate runs); stage 2
   when the promotion gate passes on validate. Then the sealed 2025 test,
   then 2026.

Track per round: the correct-decision rate overall and per skill, with
correct passes and correct entries reported apart.

The LoRA steps are the LoRA section's (branch `feat/lora-ready`, not merged
yet).

### The context quiz

A regression for the model's reading of its own prompts: 20 questions, each an
agreed rule (the bias, levels, setup, entry, stop, exit, size, the phase-2
approval), asked of the head trader's prompt (with the risk manager's for the
sizing ones) as the runner builds it, plus 5 with a Bias or Size line from the
briefing (Part B). The questions, their keys (required and forbidden terms on
the ANSWER line, a forbidden term counting only when it isn't negated) and the
pass bar are `config/context-quiz.json`: every question correct on all K runs
(K 5), none answered both ways, Part B 5 of 5. An ANSWER line is the label
(`ANSWER` or `FINAL ANSWER`) with its colon. A free-text question, asked
answer first, passes only when every labelled answer line of the reply
passes (a colon, or a space and a dash or an em dash, after the label); a closed-choice
question is graded on its last ANSWER line (a reply that corrects itself is
graded on its correction). A reply whose answer lines disagree is counted
per question (`split`); the count never changes the grade. A closed-choice question asks the reason first and the answer
last: its phrase choices lettered A-F and answered by letter (or the letter
with that choice's text, or the text), choices the question defines as labels
(F1-F4) by label; answered first, the model wrote a choice its own reasoning
then rejected.

Run it after any skill, rule, agent or briefing-text change, and before a
practice round:

```bash
node scripts/context-quiz.js run --config <your runner config.json> --out <dir outside the repo>
node scripts/context-quiz.js compare <the base's dir> <dir>
node scripts/context-quiz.js gate <the base's dir> <dir> [--confirm <the base's confirm dir> <confirm dir>]
```

`gate` holds an edited tree's quiz against the base's, as a proposed skill edit
must pass it before any replay (`train/quiz-gate.js`, its thresholds the quiz
file's `gate`). The training loop's probe round runs the same gate on every
edit, between its checks and its replay (`train/quiz-phase.js`; Propose–Probe–Compose,
step 2), with the same runner (`scripts/lib/eval/quiz-run.js`, which the CLI's
`run` also uses), plus the edit's own question red/green: the quiz file's
`gate` also holds `redMaxShare` (0.4: the champion's share of right answers to
it, at most), `greenMinShare` (0.8: the edit's, at least), `questionRuns` (5
runs a side), `maxPatternChars` (120: the longest pattern a proposer may
write), `maxGaps` (2), `maxGapChars` (60) and `maxOptionals` (3) (the
pattern grammar's limits), `maxGradedLineChars` (1000: a longer answer line
fails, ungraded) and `minLiteralRun` (4: the literal run of letters or digits each of its
required patterns must hold). In `run` (by hand too), an empty reply, or a harness that exits
non-zero, is recorded as an error and not graded; nothing else about `run`
changed (each run is asked once, as before). With 53 questions at K runs each, a plain per-question drop rule
falsely rejects an unchanged edit (30 to 80% at 3 runs), so: any question whose
share of passing answers drops by `flagDrop` or more is FLAGGED; a flagged
question is asked `confirmRuns` more times on both trees (`run --only <ids> --k
<confirmRuns>` into a new directory each), and it is a regression only when
those confirm runs alone (the flag selected on noise, so the first runs are not
reused) are worse by an exact one-sided test at `alpha` shared out over the
flagged questions, and the pooled runs are worse by `flagDrop`; a smaller drop of
a stable question (one the base answered on every run) is a slip, and more than
`maxSlips` of them (or a flagged stable one that did not confirm) rejects. A
seeded Monte Carlo in the tests pins the rates (53 questions, K 5, `confirmRuns`
10; 4000 trials): an unchanged edit is rejected about 1% of the time on a stable
quiz and on a deliberately flaky one; one stable question broken from 1.0 to 0.3
is caught 93%, 1.0 to 0.6 about a third, a flaky question (0.8) dropped to 0
99%, three questions to 0.7 about 14%, eight to 0.6 about 60%. Mild or broad
damage is often not caught: the gate is a filter, not a verdict. Those rates
were measured at 53 questions. At 95 (87 + 8 in Part B, feat/pullback-concept)
`maxSlips` is 9 and the test asserts its bounds at five seeds (600 trials each):
0.7-1.0% (stable) and 2.0-5.2% (flaky) false rejects, a broken stable question
caught 90.5-92.7%, a flaky one dropped to 0 97.3-98.7%. At 8 the flaky mix
rejected 8.7-10.8% at most seeds (one seed's 5.3% was the draw), with the same
detection. At 106 (98 + 8, feat/chop-read) 9 rejected 6.0-7.8% on the flaky mix,
over its 6% bound; `maxSlips` is 10: 0.7-1.5% (stable) and 3.2-4.2% (flaky)
false rejects, a broken stable question caught 91.5-93.0%, a flaky one dropped to
0 97.7-99.7%, the same detection as at 9. A flagged
flaky question that does not confirm is not a slip (it has no baseline to lose).
Summaries, the confirm runs' too, must carry the quiz
hash they were graded with (`grade` writes it), equal to the current quiz's; a
missing or unreadable summary, a quiz file that does not load, a different K,
fewer runs than the quiz file's K (or than `confirmRuns` for a confirm) or a
corrupt row is inconclusive, never a pass; a confirmed regression or too many
slips still rejects beside such a problem. Exit 0 pass, 1 reject, 2
inconclusive, 3 a confirm run is needed, 4 usage. The quiz only filters (a
perfect score is necessary, not sufficient: the trades decide); it saves the
hours of a replay for an edit that already makes the model read a rule worse.

It calls the model the runner config names (no tools, no project settings, no
session kept), so it never runs in CI. CI checks it offline: every question's
anchor (the phrase of the skills that states its rule) must be in the prompt it
is asked against (tests/plugin/context-quiz.test.js). A changed key or question
is explained in the pull request, as a golden is.

### The goal regression

A regression for the strategy, on every pull request that changes more than documents, with real market data
and a mock model: does the change break the goal, in the owner's order (0
blows; a 30-session combine pass rate of 40% or more; more of the trends' R
caught)? It runs the harness's own code and compares with the committed
baseline (`tests/fixtures/goal/baseline.json`).

**The CI fixture** (`tests/fixtures/goal/bars.json.gz`, about 0.5 MB): a
small slice of real NQ 3m bars from the open learning window, never a
sealed one. 30 sessions in 6 blocks of 5 consecutive sessions, 3 per half
(half A before `goalRegression.split`, half B from it), drawn by a seed with
8 trend days per half; and the five move days (`goalRegression.moveDays`) as
blocks of their own. Each block carries the 514 hours before its first
session, so the 4h and 1h reads see what live sees. Every session is
labelled in the fixture, with why: trend (a PPC trend-set leg, the census
detector with the 4h and 1h aligned) or non-trend (no such leg; the
mechanical tier's day: a fakeout, or no trade). Rebuild it with
`node scripts/goal-fixture.js --bars <NQ 3m bars file> --symbol MNQ`, then
`node scripts/goal-check.js baseline --write --new-fixture --why "<why>"`
and tier 2's `--write` and `--write-moves`.

**Synthetic days** (`scripts/lib/eval/goal-synth.js`, built in memory, no
data file): only what real days can't give cleanly: a fakeout that must end
at -1R, a quiet day whose right answer is no trade, a composed limit entry
(a 15m level break listed with no cited fire: the limit at the last close
when composed fills, its bracket, the exit; since the setup is the entry
its first trade is an earlier 15m rejection at the setup's close), a
VWAP-break day (below: its listed VWAP break is never taken; since the setup is the entry, its
valid 15m rejection at the prior RTH high trades at the setup close),
two floor days (a listed break whose stop, the reaction candle's low, is
closer than D13's floor: the tick term binding on one, its cash open gapped
over the prior session's levels so its approach breaks none, the ATR term on
the other) and the blow path (ten sessions whose reversal gaps through the stop: the
shipped sizing never risks the floor on it, a broken size does). Their
shapes are config, pinned exactly with the rest of the yardstick.

**Tier 1** (`tests/plugin/goal-regression.test.js`, in `npm test`, about
10 s; `node scripts/goal-check.js run` prints the table): mechanical entries
only. On the entry rule's side per bar (the RULEBOOK's `entry`,
chain-side.js), the 15m CHoCH, BOS, compression break and strong CISD at its
OTE and momentum_continuation's scan; compose's entry timing as shipped, the
locked stop and D13's floor, the target where live arms the exit (the
plan's own: `trade-lifecycle.js` planTargetOf, compose's rule on the
briefing built at the decision bar from the closed bars up to it, the first
named level at `min_rr` or more, else the 2R mark as `target 2r` and
`target trail` plan it; momentum_continuation its own 2R), the exit
(limitOutcome with the policy's composed exit, its lock and trail armed at
that target, as the runner arms them at the gate's stamp of it); one position at a time as live decides it, after sizing at
the account's own state (a plan the account can't size never holds the
slot): the trades, mean R, R caught of the trend legs' R available, the
false-start share and the drawdown on what the half's sessions take in
order (attempts back to back), and a seeded 30-session combine Monte Carlo
on the account's rulebook sizing, each path at its own state; and the blow
path's blows. It fails on one more blow, or a pass
rate, mean R or R caught below main's less its tighten-only tolerance, or
one trend leg fewer caught (a count, no tolerance)
(`goalRegression.tolerance`: tight, since every number is deterministic).
R caught's denominator (each trend leg's R available) is in units of the
median risk of the trades taken, so the share isn't comparable across stop
widths: a change in which trades are taken can raise it while catching
fewer legs, which is why the legs caught are gated beside it. The
blow path's trades and mean R are checked only on a fixture change (it
never softens); on the same fixture only its blows are gated. A drop in
its trades is excused only by a pinned owner allowance
(`BLOW_PATH_ALLOWANCES` in `scripts/lib/eval/goal-check.js`: exactly one,
2026-10-31, 11 to 10 trades when its gap went from 100 to 105 ticks, the
shipped sizing skipping an entry near the floor), and only with no blow
more and a mean R at or below the base's; a milder mean R never is.
The fixture's draw, the Monte Carlo and tier 2's days are pinned exactly.
Its mutation checks (`tests/goal/tier1.goal.js`) prove it fails on a worse
exit, a stricter entry rule, a broken size on the blow path, a minimum size
no stop fits and a stop floor that refuses structure stops.

**Tier 2** (`npm run goal:full` locally; in CI its own jobs, below): the live
path (the runner, the briefing, compose_check, phase 2, the gate and the mock
exchange as a replay broker) with a deterministic mock model that follows
the plan (the Bias line's side, the first setup the briefing lists,
compose_check, phase 2's `VERDICT: APPROVE - size n`, hold), on 6 of the
slice's days (4 trend, 2 non-trend), entries in the session's first
`tier2.entryMinutes`. It orders at the earliest the runner allows: no model
delay is modelled. Each trade's path is traced (bias, setup, compose,
phase 2, gate, order, fill, bracket, each trail move, exit, end of day) and
every lost or changed trade against main's is named by its break (the
briefing didn't list it, compose refused, phase 2 unreadable or vetoed, the
gate refused, the order's timing, a fill difference, the exit). Its sums
are the blows, the trades, the total R and the fills: the share of the
days with a mechanical first entry whose first planned entry filled, the
mock's or the mechanical's (a trade filled that day by the end of the
mechanical entry's setup-frame span), so one trade replacing another is no
lost fill (the owner, 2026-10-31: the mock entering at the setup close
earlier, one position at a time then refusing the mechanical entry), and a
day where nothing filled by then is one. Each day is
held to its label: no day blows; a non-trend day has no entry or a loss of
at most `tier2.maxLossR`; a trend day main caught stays caught. Its self-tests
inject each goal-breaking issue and must see it fail (`tier2-breaks`: a
dropped setup line, a compose refusal, a phase-2 parse failure, a gate
refusal, an order past the record's life, the order a bar late (a
3m-confirmation-style delay), a trail behind a stale swing); the broker-fault
days (`tier2-faults`: a lost reply, a late fill, a fill reported late past
the gate's own reads, a refused or errored stop move, a partial fill) must
stay protected (a late fill at every pass: its bracket stop rests from the
fill), never refuse an exit (the runner never cancelling the working stop)
and never double the position; the move goldens (`tests/fixtures/goal/move-scenarios.json`)
pin every layer of the five real legs and the synthetic fakeout and quiet
day, and hold trend days caught and ridden (at least two on main, so a
capture loss fails). The negative probes (`tier2-probes`) send what the gate
must refuse and assert each refusal by its tag: an entry against the Bias
line before any verdict, a 3m setup, the side against the record, a size
above the verdict and below the floor, no bracket stop, a second position,
the stop loosened (the gate's entry rule turned off must fail them). The
state days (`tier2-states`) start the attempt with a low cushion and near
the target: each size is main's exactly, the floor near the target, smaller
with the cushion low (a looser cushion share or no near-target floor must
fail them). The floor days (`tier2-floor`) must see compose_check refuse
the stop under D13's floor and never widen it (the record's stop the named
level less the buffer), the tick term binding on one day and the ATR term
on the other, and no trade (a floor of 4 ticks, or no ATR term, must each
let its day's stop through and trade). The sizing check
(`scripts/lib/eval/goal-sizing.js`, on every main and move day) recomputes
each entry from the day's own facts (the attempt's closed days, the day's
fills): the fill is the rulebook's plan at the trade's stop and that
moment's account state (the rule: the most the composed cap fits all in, or
the healthy cap while healthy when on; lowered by the budget, the room, the
broker's max and near the target; the stretch while healthy), or phase 2's
recorded cut; its dollar risk all in is within the cap, or is exactly the
floor within the stretch while healthy; it is at least the
floor in micro-equivalents; every "no size fits" or translation skip is a
real no-fit; and the simulator (the policy's own `contracts` mode, as tier 1,
the training Monte Carlo and the studies size) sizes and skips the same
entries within the same bounds. Its self-test (`tier2-breaks`: the sizing
before 2026-10-30, budget first, where a stop the cap prices out of one
mini sized nothing) must fail it on main's wide-stop days. Sizes are exact everywhere: a changed size is refused by
`tier2-run.js --write` unless said why (`--sizes-why`). The full traces
are written outside the repository.

**In CI** (`.github/workflows/ci.yml`) the goal regression runs as parallel
jobs on every pull request that changes more than documents (a change to
documents only skips them: `scripts/ci-scope.js`), so its wall time is about its slowest job's:
`goal-part`, a matrix of tier 2's main days in shards (`FTH_GOAL_SHARD=k/n`:
every n-th day of its days and the move days; enough shards that each plays
one round of `tier2.parallel` days) and one job for each other
`tests/goal/*.goal.js` file (tier 1's mutation checks, the breaks, the faults,
the probes, the states, the floor days); then `goal-full`, the one check to
mark required, which needs every part, fails unless all passed (a change to
documents only skips the parts, and it passes without them), and judges
the shards' results as one run (`tests/goal/tier2-aggregate.js`: every shard
once, every day once, the sums against main's baseline, every move day
against its golden). `tests/plugin/process.test.js` keeps the matrix whole.

**The local real run** (`npm run goal:real`): the same tiers on a larger
fixture whose bars come from the replay broker's MCP server
(`node scripts/goal-fixture.js --replay-config <replay config.json> --symbol MNQ`:
the adapter's history, the replay server's clock moved chunk by chunk, a
fresh run after a contract roll; or `--broker <name>` for a live broker,
read only, no clock), kept with
its baseline and move goldens under the harness home, never the repository.
Without it the run skips, saying how to build it. A pull request touching
entries, exits, sizing, the gate or the runner states its `goal:real`
result against main.

**Its limits.** Tier 1 is mechanical: it measures the code's entries, never
the model's judgment; its setups are the 15m primitives the studies
measured, not the briefing's key-level reactions, so a change there moves
tier 2, not tier 1; its target is the plan's by compose's rule, so where a
model would choose `target trail` over a named level ahead (the hint's first
choice on a side the entry rule allows) tier 1 arms at the named level
instead: the named-level path, not the model's choice. The briefing it
reads holds no round-number levels (their steps are the user's local
config), no fine bars, and only the fixture's warm-up of history (the
multi-timeframe read's window, `mtf.js` HISTORY_HOURS) where live keeps
more. Tier 2's mock follows
the plan; it shows the path works, not what the model decides. A composed
limit at the last close is marketable at once, so a limit that expires
unfilled is only the order-latency self-test's (the order sent after the
record's life). D13's floor binds only on the two synthetic floor days
(every real day's stop is wider). The
CI slice is small (30 sessions; a pass rate's sampling error is large):
it guards against regressions, it is no estimate of the pass rate. Skill
text, prompts and the model's reading are the context quiz's and the PPC
rounds'. Two findings stay out of scope here, each its own pull request: "Setups to check" quotes the VWAP's name with its
brackets ("15m broke VWAP (rth) up"), which compose_check doesn't verify
(the listed-vwap day, whose check holds that setup untaken); and tier 1's limitOutcome exit and the runner's
live trail give different R on the same trade. A baseline only rises: `goal-check.js baseline --write` (and
tier 2's `node tests/goal/tier2-run.js --write`) refuse a worse one, the
test holds the committed baseline to the base branch's, and a new fixture
starts over only with its change recorded (`--new-fixture --why "<why>"`).
A lower baseline of the same fixture comes only from an owner-approved
reset (`goal-check.js baseline --write --reset --why "<why>"`), recorded in
the baseline (`reset`: why, the gated metrics it replaces, the fixture,
when): the test accepts it once, on the branch that brings it (new against
the base's, replacing exactly the base's numbers, never a blow more, and
pinned in `APPROVED_RESETS` in `scripts/lib/eval/goal-check.js` by the hash
of the numbers it replaces and its why); once merged it is the base's own,
and a later lowering fails unless a new reset is pinned there (a code change
the review sees). The one pinned reset is the owner-approved one of
2026-10-30 (the corrected tool: one position at a time after sizing).

## 8. Rules that keep it honest

- **No outcomes shown to the model.** It sees only its own record (the
  walk-forward experience index), never a run's results or labels.
- **Latency charged.** Each cycle's real time runs on the replay clock, as
  live: orders go, fill and expire at the bar plus the cycle's time, and a
  compose record holds `valid_bars` base bars.
- **Library hidden.** The history library is hidden unless the run is a
  library comparison arm: `libraryDisplay` on an evaluation's arm (a run naming
  `--evaluation`; a practice-train run names none, so it never shows it).
- **Walk-forward index.** It is built from practice-train only.
- **Resumes can't change settings.** A resume keeps the run's role, look, arm,
  pins and list. Start another runId to change them.
- **Practice equals live.** The same runner, agents, skills, gate and
  briefing. Only the data, the clock and the fills are simulated.

## 9. Fine-tuning on verified decisions (after stage 2)

When stage 2 is done, the local model can be fine-tuned with a LoRA adapter on
the decisions the code verified correct. Everything for it is in place, and
nothing uses it until then. `adapters/README.md` explains how to build, judge
and use an adapter. In short:

1. **Label by process, never by outcome**
   (`scripts/lib/learning/decision-label.js`).
   - **A take** is correct only if every claimed read is verified true, the
     scorecard grades it right, its R:R is at least `min_rr`, its risk is at
     most `max_risk_usd`, no gate or risk rule refused it, and (stage 2) the
     account state is known to leave room.
   - **A pass** is correct when a mechanical rule says no trade (a step of
     the priority order, or no setup found), or when the account state calls
     for standing down. compose_check refusing the model's own plans is not
     enough.
   - **A risk action** is correct when it fits the rules for that account
     state.

   A losing trade made by the process is correct; a winning trade made
   against it is not. Everything else is `incorrect` or `unverifiable`, with
   its reason, and is never trained on.
2. **Sample.** `node scripts/decision-dataset.js sample` re-runs each curated
   practice-train moment K times with sampling on. It reuses the decision-point
   replay, seeds each sample and records which sample produced which decision.
   The sampling settings come from a local file.
3. **Build.** `node scripts/decision-dataset.js build` writes the correct
   decisions as model-agnostic chat JSONL:
   - the exact prompts the head trader saw, then its whole turn with its
     tool calls and their results (format version 2), from opencode's or
     Claude Code's run records (a resumed or forked Claude Code session gives
     none: its history isn't recorded); a subagent's turns only when
     `--roles` names it and the code verified its claims (today only a
     risk-manager reply whose fact check is all true);
   - a coverage report: examples per skill, read type, kind and role, and
     the GAPS (skills under the spec's `coverage` floor);
   - never a failed, timed-out or interrupted cycle;
   - balanced by `adapters/spec.json`;
   - deduplicated and fingerprinted, with its source runs;
   - only examples made under the harness's skills, prompt and code digests
     now (the stale ones dropped and counted; `--include-digest` keeps others
     by name, marked), under one exit plan;
   - a warning, and a refusal past half, when the sampled repeats of moments
     all answered the same.

   Train comes from practice-train only and validate from practice-validate
   only; test and final are refused. Each example is tagged stage 1 (no
   account state) or stage 2 (account state plus risk action).

   **Structure reads** (`node scripts/structure-read-dataset.js`; the
   `adapters/README.md` section of that name) are a second, separate
   dataset under the same split and digest rules: a recorded bar briefing
   and a fixed instruction, answered by a model's answer only when every
   field verifies against the briefing's own facts, else by the code's
   answer (`source: code`).
4. **Train in two steps** (`adapters/spec.json`): step 1 on stage-1 data
   alone, then step 2 on stage-2 data with the spec's slice of stage-1 data
   mixed back in. The template is `adapters/<base>/train.example.sh`; the
   weights stay local.
5. **Record the manifest** (`node scripts/adapter.js init`): the harness
   commit, the skills, prompt and code digests, the dataset fingerprint, the
   base model, the training settings, step 2's parent (the step-1 manifest's
   tag and path) and the validation result.
6. **Judge it on practice-validate**:
   - step 1 by the stage-1 exit test;
   - step 2 by the full keep rule of section 6 (`model-verifier.js decide`,
     the pair as one held-out window): `kept` passes, `inconclusive` stays
     pending, anything else fails; zero blows on real attempts and resampled
     paths alike, and a resampled-only gain never passes.

   The evaluation is two replays of the same windows and seed, base and
   adapted. The adapted run's runner config declares the adapter
   (`"adapter": "<manifest>"`). The declared adapter is in both run hashes by
   its manifest's digest, so the pair differs in that one field: compare them
   with `node scripts/ab-compare.js <base> <adapted> --field adapter`, and
   record the result with `node scripts/adapter.js validated <manifest>
   --base <run dir> --adapted <run dir>`, which derives it from that
   comparison and records its evidence (the runs, their setup record
   digests, a hash over the record).
7. **Use it.** The live preflight refuses a declared adapter that is
   pending, failed, stale, invalid or not backed by its evidence. The
   training preflight's `adapter` check:
   - is N/A with no adapter selected;
   - FAILs on a missing or invalid manifest;
   - FAILs on a stale adapter (its skills, prompt or code digest isn't the
     harness's now);
   - FAILs on a missing or failed validation, or a passed one not backed by
     its evidence (a hand edit);
   - FAILs on a step-2 adapter whose parent is missing, changed, or not
     passed with its evidence;
   - FAILs on a pending validation outside practice-validate.

`adapters/` is the one folder that may name a model.

## Reviewer prose and the learning loop: what is guarded, and what is not

What the harness enforces: the reviewers' words never reach the head or a role through the harness's own surfaces.

- A lesson or mistake shows as tags and counts from a closed vocabulary (`scripts/lib/trading/lesson-advice.js`; taught once in the
  `trade-review` skill, steps 6 and 7): `read:<name>` from the state read's cites and the stop run, `decision:<x>` from a short list of
  entry words, a loaded strategy's `setup:`, a regime word, number-form evidence. Anything else is dropped and counted ("Not shown").
- The risk manager's pre-read of the day's reviews is their tags only (`reviewTagView`).
- `lessons.js` is in no Claude Code or Qwen Code tool grant. `scripts/lessons.js` (a person's view: the full text) prints the
  tags-and-counts view instead when `FTH_AUTONOMOUS=1` is set. That is a speed bump, not a guard: the variable is the runner's child
  environment, and a shell can drop it (`env -u FTH_AUTONOMOUS`, `FTH_AUTONOMOUS= node ...`), or a user's `~/.codex/config.toml`
  `shell_environment_policy` may never pass it. Codex has a shell (sandbox workspace-write) and NO guard here: it can run the
  script with the variable dropped and `cat` the journal and the logs.
- The gateway shows a trading run the journal as tags and counts too (`scripts/lib/trading/journal-view.js`, in `scripts/mcp-gateway.js`; only
  when `FTH_AUTONOMOUS=1` and not the runner's own gateway: `childEnv` removes `FTH_RUNNER_GATEWAY` from every run, whatever the user's
  environment or `.env` says). The view is an allow-list by kind, the kind written exactly. The server-written kinds (`order_placed`,
  `order_blocked`, `order_sent`) pass raw: the runner and the gate read them. `plan`, `entry`, `exit` and `note` pass raw only when written
  in the current trading day (the head's own plan of today; the clock is the gateway's, a replay's own, waited for), and an earlier day's
  are rebuilt as tags. Every other kind (`review`, `lesson`, a kind in other case or with odd characters, none) is rebuilt from its time,
  contract and order id and its closed-vocabulary tags (`lesson-advice.js`: the same functions every other surface uses): the text, the data and
  every free tag are gone. A contract shows only as a standard name or an uppercase dotted broker id, an order id as an integer, a time as a timestamp
  (`entryFacts`, used by `reviewTagView` too). A lesson the vocabulary drops is counted in a closing `lessons-left-out` entry, and a reply that cannot be read as
  entries is an error that shows none. The runner's own reviews (`by:runner`) are cut the same way: the tag is a model's to write, and their
  facts are in their `result:`, `r:` and `setup:` tags. The reply is rebuilt as `{ content }` alone (no `structuredContent`, `_meta` or sibling
  key). `reconcile` (the head's `scripts/reconcile.js`, the reviewer's `reconcile` tool) reads the journal through the same view. The view is
  applied to the messages that come from the server only. The gateway also rewrites the sentences in which
  the broker servers tell the head to start with raw lessons and reviews (their instructions, the `journal_read` description, the session
  prompt, the guide), by pattern: any other text is left as it is. A person's own session (no `FTH_AUTONOMOUS`) sees the server's reply as it is.
- The end-of-day run's transcript (the trade-reviewer's output, its journal reads, its lessons), its live stream and the reason of its result
  line are kept under `<FTH_HOME>/private/` (`scripts/lib/private-logs.js`; the directory is the owner's alone), under no Read grant (the grants read
  `<FTH_HOME>/logs/`): `logs/autotrader-<day>.log`, `logs/cycles-<day>.jsonl`, `logs/events-<day>.jsonl` and `logs/cycles/<day>/<time>-eod.json`
  keep that run's header, summary, prompt, context and its outcome word only. The trade and manage cycles' records and the cycles index stay in `logs/`: the
  trade-review and runner-logs skills and the replay readers read them. The grants are not narrowed by file (opencode checks a file's parent
  directory). Files written to `logs/` before this change still hold prose and are not migrated.

Not closed. Until then reviewer prose can reach a trader or a role by these routes:

- A model's free prose in a plan or a note of the current trading day: the head's own plan of today passes, and nothing in the journal says who
  wrote an entry, so a `note` the trade-reviewer writes during the trading day shows as words to the head of the same day (one the end-of-day run
  writes is an earlier day's to the next head).
- The Codex shell is not gated: it can read `<FTH_HOME>/private/`, the logs and the journal file with `cat`, and run `scripts/lessons.js`
  with `FTH_AUTONOMOUS` dropped. Codex's MCP traffic does go through the gateway.
- The trade-reviewer is not off the desk (only `strategy-researcher` is): a head can launch it, and its output block (a one-line why,
  "Lessons written") is prose. That output is in the transcript of the cycle that launched it (`logs/cycles/*/*-trade.json`, the runner log,
  both under the grants); only the end-of-day run's transcript is private.
- The risk manager's report can paraphrase text into the desk, the report cache and a trade cycle's record (`*-trade.json`); what it reads of
  reviews through `journal_read` is tags only now, its step 4 stays as the mitigation for any prose it meets.
- The live transcript file of a running cycle (`FTH_CYCLE_TRANSCRIPT`, under `logs/`) holds the run's stream while it runs, and `logs/events-*`
  the runner's events: both read by the grants.
- A broker server that adds its own text to a reply, in a field the gateway's patterns do not know, shows it as it is.

## 10. Troubleshooting

| Message | Meaning |
| --- | --- |
| `training preflight refused the run` | A preflight check failed. Its `FAIL` line says which and why. |
| `FAIL facts: no bar data for MNQ` | Give the run's bars: `--bars MNQ=<file>`. |
| `5m candle (not whole 3m bars; no 1m bars configured)` | Add a 1m data lane to the runner config and give one-minute bars. |
| `FAIL practice-mode: a practice-train run sets its practice mode` | Add `practice` to the replay config. |
| `<key>: ... contradicts stage 1 (learn to trade)` | Remove the key, or change the stage. |
| `practice-validate months need the validate flag (--validate)` | A validate run needs `--validate`. |
| `test is sealed: name the candidate it judges (--candidate) and the evaluation id its arms share (--evaluation)` | A sealed window needs a judging look. |
| `look refused: final: candidate ... has no test pass` | Final comes only after a test pass. |
| `a resume keeps it (start another runId to change it)` | The config changed under a started run. |
| `FAIL facts: no bar data for MNQ` on a resume | A resume runs the preflight again: give it the bars again (`--bars MNQ=<file>`). |
| `PASS latency: pinned: a resume of a run started before latency was charged` | A run started before the setting keeps its pinned clock on resume; a new run charges it. |
| `index refused (leakage)` | The index was built from runs outside practice-train. |
| `curatedList: runs through setup-focused practice; set practice too` | A curated run needs `practice`. |
| `a validate curated list runs on practice-validate, not on this practice-train run` | You used the wrong list for the window. |
| `libraryDisplay: shows the pinned history library; name it (setupLibrary)` | The display needs a library to show. |
| `FAIL curated-source: ... disagree with the run's bars` | The list was scanned from another series than the run's bars: scan it from the bars the replay serves. |
| `FAIL library-display: libraryDisplay is on, but the run is no library comparison arm` | Show the library only on an evaluation's arm (`--evaluation`). |
| `riskRecordDisplay: true in stage 2 (pass prop) only on a run declared a comparison arm` | Add `"comparisonArm": true`, or turn the display off. |
| `FAIL risk-record: ... the risk record is shown on practice-train and practice-validate only` | Show the risk record only on practice-train or practice-validate runs, not test or final. |
