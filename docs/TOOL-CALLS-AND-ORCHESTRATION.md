# Tool calls and orchestration

The design of the two layers every model action passes through: the **tool-call
layer** (one pipeline of rules every tool call runs through) and the
**orchestration layer** (code that runs multi-role steps, such as the desk).
Owner-approved on 2026-10-16. It is the target design: the build order below
says what exists today and what each PR adds. It follows the ECC architecture
([HARNESS-DESIGN.md](HARNESS-DESIGN.md), CLAUDE.md): the rules and the
workflows are canonical documents, generated into each harness's own format,
with their logic in small tested modules.

## Why

The harness drives a small local model. In the PPC runs of 2026-10-16 its
failures were in two places:

- **Tool calls.** It invented a `task_id`, called tools by the skills' bare
  names, repeated a refused call 386 times, shortened file paths, and took a
  launch that returned for a role's report.
- **Orchestration.** Asked to launch its desk of roles, the head trader skipped
  them in most cycles. It analysed alone, or decided with no tool call at all.

Each fix (#229, #232, #234, #235, and #236, still open) answered one failure where it was
cheapest. They ended up in four places with no shared record, result format
or error format, and orchestration still depended on the model choosing to
orchestrate. This design replaces the patches with two layers. It borrows from
the DeepSeek harness (`deepseek-ai/deepseek-harness`), whose robustness comes
from strict contracts and from not asking the model to orchestrate when code can.

## The tool-call layer

### Rules are hooks

Today `hooks/hooks.json` holds the order gate (`PreToolUse` on the order tools),
session start and the stop reminder, and the opencode-specific rules live in
`scripts/opencode-plugin.js` and `scripts/lib/opencode.js`. In this design every
rule is a canonical entry in `hooks/hooks.json`:

- an event: `PreToolUse` (before a call), `PostToolUse` (after a call that
  returned), or `PostToolUseFailure` (after a call that failed);
- a matcher (the tool names it applies to);
- a thin script that runs it through `scripts/hooks/run-with-flags.js`.

A rule's logic lives in `scripts/lib/toolcall/`, one small tested module per
rule, listed in one registry. All rules share one record shape:

```text
{ id, event, matcher, failClosed, check(call, log) -> ok | repair(args) | refuse(why, route) | note(text) }
```

The `hooks.json` entry and the module are one rule. The entry is what each harness
reads: an event, a matcher, and the dispatcher `scripts/hooks/toolcall.js <event>`
through `run-with-flags.js`. The dispatcher loads the registry and runs every rule
whose event and matcher fit the call. Harnesses whose hooks start a process per call
(Claude Code) run the dispatcher, keep the per-call state in the call log file, and
pay a process start per call, as the order gate does today; it stays small and fast,
within the hook timeout. Harnesses with an in-process plugin (opencode) run the same
registry in-process.

| Outcome | Effect |
|---|---|
| `ok` | The call goes on. |
| `repair` | The call's arguments are changed before it runs (an invented `task_id` dropped). |
| `refuse` | The call doesn't run. The model reads `[rule-id] <why>. Route: <the exact next call>`. |
| `note` | Advisory text added after a result (the repeat reminder). |

### The pipeline

Every call passes these stages in order, as in the DeepSeek harness's tool
execution pipeline:

1. **Normalise the name.** A skill's bare name (`compose_check`) maps to the tool
   meant (`harness_compose_check`). Where the harness can't reroute the call,
   the answer names it.
2. **Normalise the arguments.** Repairs that keep the intent, such as dropping
   a `task_id` that names no session.
3. **Validate** against the tool's schema: the harness tools server's own
   validation (`harness-tools/validate.js`, after its repair) for our tools,
   and the harness's own schema checks for its built-ins.
4. **Policy.** Denied roles, desk preconditions. A refusal is final: no later
   rule can turn it into an allowance.
5. **Execute.**
6. **Classify** the result as `ok`, `error` or `refused`, a closed set. MCP
   tools are classified inside our own MCP servers (the harness tools server
   and the gateway), which know the outcome. It is never inferred from timing.
7. **Guards.** Repeated identical calls, per-role step caps, timeouts.
8. **Present.** One formatter, so every refusal reads the same way and names
   the route.

### One call log

`scripts/lib/toolcall/call-log.js` records each call per session: tool,
canonical arguments, outcome, time, and the launch it belongs to. It is a
file under the harness home, written append-only, so a dispatcher process per
call and an in-process plugin both read and write it. The live
rules read it, and so do `roles-ran.js` and `desk-check.js`, so the gate's
view and the live view can't disagree.

### Generated adapters

The rules are written once and run the same in every harness:

| Harness | How it runs the rules |
|---|---|
| Claude Code | Its native hooks, from `hooks/hooks.json` |
| opencode | `scripts/opencode-plugin.js`, hand-written today, becomes generated by `node scripts/sync-harness.js`: it loads `hooks/hooks.json` and runs the matching rules on `tool.execute.before` (`PreToolUse`) and `tool.execute.after` (`PostToolUse`). Failures of MCP tools come from the servers' classification, because opencode's after hook doesn't run for them. |
| Qwen Code, Codex | Their hooks where they have them. Where they don't, the repair and guard rules don't run there: only the MCP servers' own checks and the order gate (in its hook or the gateway) do. |

### What opencode can't host

These limits are measured against opencode v1.19's source:

- A call to an unknown name goes to its built-in `invalid` tool. The rule can
  answer it, but can't run the call meant; the model issues it again.
- An MCP tool that fails throws inside opencode's wrapper, so the after hook
  doesn't run. That is why MCP failures are classified in our servers.
- No scheduler control. opencode decides parallelism and order within a step.

### Invariants

- **The order gate and the gateway stay authoritative and fail closed.** The
  layer only adds refusals before them, never allowances. Nothing disables the
  gate when `FTH_AUTONOMOUS=1`.
- **No rule refuses a risk-reducing action:** an exit, a stop, a cancel, a
  partial close, or the end-of-day flatten. A rule that can refuse never
  matches those tools. A contract test checks every refusing rule's matcher
  against the broker interface's order and exit tools.
- **Fail-closed is per rule.** A rule that can refuse an entry or the step
  before it (`compose_check`, `place_order`) declares `failClosed: true`, and a
  throw refuses, as the order gate does (`FAIL_CLOSED_HOOKS` in
  `run-with-flags.js`). Every other rule fails open: a throw is logged, and the
  call goes on. An advisory `note` that throws adds nothing.
- **Every rule has a measured trigger rate** (refusals per rule id in the cycle
  log). A rule that stops firing is deleted, so the pipeline doesn't grow
  patches forever.

## The orchestration layer

### Workflows are documents

A multi-role step is a canonical document,
`workflows/<name>/WORKFLOW.md`, like a strategy or an account. Its frontmatter
decides the steps: the phases, the roles in each, how many run at once, how
many retries, which named request builder each role gets, and which named
acceptance checks a result must pass. The builders and checks are code (a
registry in `scripts/lib/orchestrate/`, as a strategy's `signal` names code).
Its body explains the workflow for people. A tested loader
(`scripts/lib/orchestrate/workflows.js`) reads and validates it and refuses an
invalid one, as `strategies.js` does. As with strategies:

- every shipped workflow is validated by its test in `npm test`, which `npm run verify` runs, and by
  `node scripts/workflows.js validate`;
- the Layout in `CLAUDE.md` names `workflows/`;
- the ECC architecture test covers the loader and its CLI.

`sync-harness` generates nothing from a workflow: the runner reads it, and no
model is given it to follow.

A phase may declare `orders: true`: it runs the one role that holds order
tools (`trade-executor`), only as the last phase, alone, with `retries: 0`. No
other phase runs that role.

```yaml
name: desk
phases:
  - name: desk
    parallel: [market-structure-analyst, trend-momentum-analyst, volume-liquidity-analyst, risk-manager]
    request: desk            # the request built in code for each role (orchestrate/requests.js)
    accept: [read-data, report-shape]
    retries: 1
```

### The engine

`scripts/lib/orchestrate/`, after the DeepSeek harness's workflow engine:

| Primitive | What it does |
|---|---|
| `agent(role, request, { retries, timeoutMs })` | One role's run. It returns an envelope `{ ok, role, text, attempts, ms, stop, why }`, with `stop` one of `completed`, `failed`, `timed_out`, `cancelled` or `invalid`. It never rejects: a failed child is a result the workflow decides about. |
| `parallel(tasks, { concurrency })` | The tasks at once, at most `concurrency` at a time (config: the model server's concurrency). |
| `phase(name)`, `log(text)` | Named steps and notes, recorded in the cycle log. |

- **Cancellation.** One signal per run, shared with the cycle's deadline. Every
  child is stopped and awaited on every path.
- **Attribution.** Every child carries `{ cycle, phase, role, seq }` in the
  cycle log, with its transcript, its data reads and its result.
- **Misuse is loud.** An unknown role, a bad option or a missing engine is an
  error, not a result.
- **The engine interface:** `engine.run(role, request, signal) -> { ok,
  timedOut, output, transcript }` (`cycle-run.js runRole`), on every harness
  that runs one role as a headless run of its own with that role's tools
  (`autotrader.js ROLE_RUNS`). Claude Code: `claude -p <request> --agent
  futures-trading-harness:<role>`, the session taking that role's prompt,
  tools and model, its `--allowedTools` the role's own tools (none wider than
  the head trader's), its `--disallowedTools` adding the subagent tool and the
  order tools it doesn't hold (only the trade-executor holds them), with the
  head trader's lock-down otherwise (`--plugin-dir`, stream-json, `dontAsk`,
  a replay's strict MCP config, `childEnv`). opencode: `opencode run --agent
  <role>`; for it, the desk's roles are `mode: "all"`, because opencode runs a
  subagent that way as its default agent instead. Each run is read the same
  way, `{ text, tools }` (`transcript.js claudeRunResult`, `opencode.js
  runResult`), tools named `<server>_<tool>`, with its lookups from its own
  transcript. Codex and Qwen Code have no headless run of a named role that
  holds its tools: there the head trader launches the desk, phase 2 and the
  trade-executor in its session, as before. Claude Code's stream-json doesn't
  time the head trader's own launches, so the gate can't order a phase 2 it
  launched itself against the runner's record (`autotrader.js
  TIMED_LAUNCHES`): there the runner runs the desk only in a cycle whose entry
  it may run (below), and drops a desk it couldn't complete, record and
  reports, so the head trader runs its whole desk, as before. Where the
  machine opts in (the runner config's `deskOnManagedCycles: true`, absent
  by default, as is `deskConcurrency`), it also runs
  the desk in a managed cycle: one that started with a position or working
  order open in the account read. Such a cycle manages only: the runner sets
  `FTH_CYCLE_MANAGE=1` for the head trader's run, and the order gate (hook
  and gateway) refuses every entry, add or reversal in it (`[managed-cycle]`,
  a hard check). Exits, stop moves, closes and cancels are risk-reducing and
  return before it, as always. A desk complete from the runner's record or
  the report cache is kept, record and reports, and the head trader's prompt
  gives the reports with no roster and says the cycle manages
  (`autotrader.js MANAGED_DESK_TEXT`); a desk it couldn't complete is
  dropped, as above, and the prompt says no entry this cycle beside the
  roster. The desk there gets at most half the cycle's time, so the head
  trader's own management waits at most that long; the runner's own per-bar
  position management (its trail, target and exit: `stop_moved` and
  `position_closed` by the runner) is independent of the desk and doesn't
  wait for it. Nothing above the interface names a harness.

### The desk, the first workflow

1. The report cache serves what it can. The desk workflow runs the rest of the
   desk: the three analysts and risk-manager phase 1, in parallel (up to
   `config/runner.json` `desk.concurrency` at once, four today, so the
   whole desk runs in one wave on Claude Code; a harness's own default,
   `desk.harnessConcurrency`, is 2 for opencode, whose local model server
   answers fewer requests at once; the machine's `deskConcurrency` may lower
   either), each with the request built in code. Running at once
   changes nothing a role reads: every role runs with the cycle's own
   context (its bars file, its clock, its bar), so each analyst reads this
   cycle's bar briefing, never another cycle's.
2. A report counts only if its run read data (a broker call, a file read, or a
   market or account tool, not a skill or past-decision lookup), has its
   role's report shape, and, in index mode, looked up every skill the bar
   requires of its role (`lookups`: the requirement is the gate's own, and the
   request names the skills). A role that fails is run again once; then it is
   recorded missing, a process failure for that cycle, and not given to the
   head trader, which launches it itself (on a harness that times its launches;
   on Claude Code the whole desk is dropped, as above).
3. The reports reach the head trader in its prompt, beside the cached ones.
   The order gate learns of them from the runner's role record
   (`FTH_CYCLE_ROLES`, `scripts/lib/trading/runner-roles.js`): one line per
   role the runner ran this cycle, with the run's wall-clock start and end,
   its report, the skills it looked up naming its role, and whether it
   counted. `roles-ran.js` merges these runs into the transcript's calls, so
   they are judged by the same rules: the same ordering (phase 2 starts after
   phase 1 and every analyst ended), the same verdict and veto reading, the
   same index-mode lookups, and a recorded `trade-executor` run ends the
   round as a launch does. A missing or unreadable record adds nothing (fails
   closed). Only reports genuinely served from the cache go through
   `FTH_CYCLE_CACHED` and `FTH_CYCLE_CACHED_LOOKUPS`. The record lives under
   the harness home's `logs/` (mode 0600), the cycle log reads it for the
   desk check, and the runner deletes it when the cycle ends.
4. The head trader keeps the judgment: synthesis and `compose_check`. Where
   the runner runs the entry (below), phase 2 and the trade-executor are its;
   elsewhere the head trader runs them, as before.
5. The cycle log records which skills each role the runner ran had, on every
   harness (`scripts/lib/role-skills-record.js`): each run of the desk record
   (`context.desk.results`) and the entry record (`entry.ran`) carries
   `skills` { `expected` (its `role-skills`), `embedded` (those its prompt
   holds whole: Claude Code's role prompt file under the machine's
   `roleSkillsInPrompt`, or opencode's role prompt), `loaded` (on Claude Code
   a Skill call of its own session answered without an error, a `skill_lookup`
   whose reply is the skill, or a Skill call its own session's tool-call log
   shows completed; never a subagent's, the head trader's or another role's),
   `had`, `missing`, `reloaded` (loaded although embedded) }; the cycle's
   summary line keeps the entry's per role (`entry.skills`). Either record has
   `skillsMissing` and `skillsReloaded` `{ role: [skills] }` when any role has
   any; the runner logs one line a cycle for each (`desk: roles ran without
   their skills: ...`; the reloaded one only with `roleSkillsInPrompt`, a sign
   the prompt addition wasn't seen). It is detection only: no check reads it
   and no report is refused for it. With `roleSkillsInPrompt`
   (Claude Code, absent by default) each such role's run gets its
   `role-skills` in full and its `role-index` one line each in a fixed file
   (`--append-system-prompt-file`, `scripts/lib/role-prompt.js`, opencode's
   index-mode selection), so `missing` is empty.

Two of the machine's opt-in keys (the runner config's, Claude Code only;
absent, the requests and checks are byte for byte as above) change how the
desk's data and reports are delivered, never what a role is told or checked
against:

- `cycleDataInPrompt` (the head trader's key, for the desk too): before the
  roles run, the runner makes each role's every-cycle reads, as its agent body
  names them, in the cycle's store (`scripts/lib/cycle-data.js` `createStore`,
  `collectDesk`). Analysts get `bar_briefing`, market structure also gets
  `strategies_list`, and volume and liquidity also gets `get_quote`. An
  analyst on its own timeframe (the cycle's `frames`) also gets its
  timeframe's briefing, first: that is its primary read. Phase 1
  gets `get_server_config`, `list_accounts`, `get_account_snapshot`, its two
  `journal_read`s (today's reviews, since the trading day's start, and the
  recent lessons) and `combine_status`. Each read is made once a cycle
  (the analysts' shared briefing once), with the environment the roles' runs
  get. Each role's request ends with exactly the text each tool returned,
  and a line for each read not made ("read it yourself"). The store is
  the runner's, in memory, one per cycle: no session writes it and no tool
  serves from it. The head trader's reads take the same entries, but the
  account's reads are made again for it, since they change with fills. A
  reader of another cycle never takes from it. A read that failed is tried
  again by the next reader in the cycle.
  `read-data` then also counts a role that called no data tool when the
  runner's own record for that role (`collectedFor`, from the workflow's
  context built in code) says its primary read was made whole and is in its
  request: an analyst's briefing, served as this cycle's (for one on its own
  timeframe, that timeframe's, the one holding at the cycle's start), or phase
  1's account snapshot. Another role's record, a failed read, another bar's briefing or a
  block dropped by the size cap gives no credit; nothing parses the blocks.
  Each read has a kind: `preload` (only `strategies_list`, which depends on
  neither the closing bar, the clock, the account nor the journal) or `close`.
  The store's `preload` is the seam for a later preloader between cycles; it
  never makes a `close` read before the bar closes.
- `deskBriefReports`: each desk request adds one instruction: write only the
  report block, in the role's own output format, with no preamble or
  narration. Every consumer of a desk report (these checks, the report cache's
  Data-line versions and phase 1's Attempt line, the head trader's prompt,
  the gate's credit from the runner's record) reads only that block.

The model no longer decides whether the desk runs; it is complete by
construction. The multi-agent design is kept: the same roles, their own
skills, their own analysis.

### The entry, the second workflow

`workflows/entry/WORKFLOW.md`, run by `scripts/lib/runner-entry.js` (wired by
`runner-wiring.js entryFor`), inside the cycle's time (`cycle-run.js`: after the
head trader's run, before the cycle log; per role `config/runner.json`
`entry.timeoutMinutes`, never past the cycle's limit).

1. **When.** A one-symbol full trade cycle on a harness that runs a role on
   its own (Claude Code, opencode), not manage-only or paper, with the
   runner's desk wired, that started flat with no working
   orders (the account read before the desk; unknown is not flat), and whose
   desk is complete in the runner's record or the report cache. A data lane
   (`trigger: data`) never cycles, so a 3m lane with a 1m data lane is still
   one item per cycle and runs it; two trading lanes closing together run
   the old way. (The
   trade-executor is a session of its own: a role the head trader launched
   itself is only in its transcript, which the executor's gate doesn't read.)
   Then the head trader's prompt says the route, its run gets
   `FTH_CYCLE_ENTRY=1`, and the tool-call rule `entry-route` refuses its own
   launch of the trade-executor, and of the risk manager unless phase 1 is
   still owed (`FTH_CYCLE_DESK`), naming the route: "call compose_check; when it
   is OK, end with CYCLE RESULT: planned; the runner runs risk-manager phase 2
   and the trade-executor". It matches only role launches and fails closed
   (such a cycle has nothing to exit). Any other cycle: as before.
2. **The decision.** The head trader ends `CYCLE RESULT: planned` after an OK
   `compose_check`. The runner takes the latest compose record on the cycle's
   bar (`lifecycle-gate.js recordsAt`); not OK, or none, or a planned line whose
   side (or stated size) isn't the record's, is a process failure: logged,
   nothing runs, the head trader's line kept. It records the head trader's loaded skills, derived in
   code from its transcript (`skills-loaded.js skillsInTranscript`), in the
   role record (`runner-roles.js appendHeadSkills`): the gate counts them for
   the executor's run of the runner's own (`skills-loaded`, `skills-at-entry`),
   never for a hook's own transcript. Claude Code's order hook in that run
   (an autonomous run with `FTH_CYCLE_ID` and its own `FTH_CYCLE_TRANSCRIPT`)
   judges on the run's streamed transcript and the record, as the gateway does
   (`check-order.js hookTranscript`): its session file holds none of the head
   trader's loads.
3. **`review`.** Risk-manager phase 2 on the record (the `review` request: the
   record, the desk's reports with phase 1's, the cycle's bars file and the
   `order_plan` call to check it with), the cycle's own context (bars, lanes,
   start). Accepted on `read-data`, `verdict-facts` (a verdict and its FACTS
   line, by the gate's own readers) and `lookups`; retried once. Recorded with
   its wall-clock times, so the gate orders it after phase 1 and the analysts.

   **Phase 2 starts at the compose** (owner-approved "A: a faster pipeline";
   `config/runner.json` `entry.overlapPhase2`, where the desk runs two or
   more roles at once). All of phase 2's inputs exist once `compose_check`
   says OK, so the runner does not wait for the head trader's run to end:
   while it runs, the runner reads the bar's compose records every
   `entry.overlapPollMs` (`runner-entry.js overlapFor`,
   `entry-overlap.js`), and on the latest OK record it starts phase 2's run
   with the request it would build then. A newer record (the head trader
   composed again) or a latest record that is not OK stops that run,
   recorded `superseded` in the cycle log, and, for a new OK record, starts
   another. While the kill switch is on, no early run starts and a running
   one is stopped. When the head trader's run ends:

   - `planned` on that record: the early run is the phase's first attempt
     only if everything it judged is unchanged. The record's id, its bar,
     side and size, the bar briefing's as-of time, the bars file's content
     hash (`entrySnapshot`), and the request built now byte for byte must all
     match. Then it is recorded with its own (earlier) start, which is still
     after the desk ended, so the gate's ordering (phase 2 after phase 1 and
     every analyst) holds unchanged.
   - Anything else (another record, a stale bar or briefing, changed bars,
     reports or lookups, the head trader not ending `planned`, its run failing
     or timing out, the kill switch): the early run is stopped and recorded
     `discarded` in the cycle log (`overlap`), never in the role record, so
     the gate never sees it. With `planned`, phase 2 then runs fresh on the
     final record, as without the overlap; nothing is ordered unless that
     fresh phase 2 approves.
   - An adopted run that failed or timed out is retried fresh once (the
     workflow's retry); failing again, there is no order.

   - Nothing the head trader reads changes while its run goes on. In a prop
     attempt the early run's policy verdicts (its own `order_plan`, and the
     runner's size step for its request) go to a stage of that run's
     (`trading/verdict-stage.js`, `FTH_VERDICT_STAGE`, never inherited),
     read back only by that run. Adopted, the stage is promoted to the real
     verdicts file in one write once the run settles, before the order is
     built (`prop-state.js promoteVerdicts`); dropped, the stage goes with
     it. The gate reads the real file as today.

   A phase-2 approval of one record never authorizes another.
4. **Between the phases, in code.** Anything but APPROVE stops the entry (a
   VETO is the cycle's no-trade with its line). The reading is the gate's
   (`roles-ran.js verdictOf`): "verdict" or "decision" decides only where it
   starts its line (after list markers, numbering, quotes, markup and the labels
   plan, step, final, phase, risk, overall); mid-line it never approves and
   refuses only when it states a refusal (`Sizing verdict: skip`, `My decision
   here: skip`, `decision pass`, a refusal later in its sentence); other prose ("the verdict's size") decides
   nothing. The size is the smallest the approving VERDICT line's `size <n>`
   and the Size line state (`approvedSize`): a Size line opening with a word is
   prose that binds only by its cuts, and any count in it under the binding
   size, or a share with no cut to read, is no trade (owner-approved 2026-10-24).
   One restatement first (owner-approved 2026-10-24: never lose an approved
   setup to the reading; `trading/phase2-restate.js`): a report whose approving
   VERDICT line the reading still refuses (`approvalReadAsVeto`, or no size
   `approvedSize` can read) is restated once. Never a real veto (a VERDICT line
   whose decision refuses, beside an approving one or not, or a line starting
   with a veto: `verdictLineRefuses`; a negated veto word on an approving
   VERDICT line, "no veto needed", is restated, decided in review
   2026-10-24; so is a prose sentence that only holds the word mid-line,
   "The verdict cuts nothing: no pacing rule holds" or "a full verdict, not a
   skipped one", when nothing else in the rest of that line or the next line
   refuses and its "no" or "not" is a negated noun phrase: the strict reading
   still calls the report a veto, only the restatement can approve it),
   no approving VERDICT line, a failed run, an approval
   that read fine, or a report that stated no size (a Size line of 0, none,
   n/a; no VERDICT size). The bound is every size the report stated, the
   smallest (`restateCeiling`: the VERDICT size, each number-led Size line and
   its cuts, each prose Size line's cuts, a spelled size after "to" anywhere
   on a Size line; an unmade cut lowers nothing). No
   harness here resumes a role's session, so it is a fresh phase-2 run given
   its first report (`requests.js restate`: what couldn't be read, in the
   report's words; the two lines `Size: <n>` and its VERDICT line, or its VETO
   line). The answer is read by the same readers: a veto is the cycle's veto;
   unreadable, or a failed run, leaves the first report's outcome. Approved,
   its size is at most the bound, and the role record gets the decisive record
   after the first report: the answer, `Size: <the bound>` and the first
   report's FACTS block whole (from its first FACTS line to its end, only its
   approving VERDICT line and Size lines stating a size out; any other
   VERDICT- or Size-led line in it, "Size: vwap above": no restatement), read
   again as one approval of exactly that
   size. Its facts (decided in review, 2026-10-24): the first report must have
   one FACTS line, be about the order's symbol (no other cycle symbol named
   without it), and the decisive record's fact items must equal the first
   report's, item for item; the runner may move the block last (a report that
   put FACTS before its VERDICT line), never drop, add or edit a fact. So the
   gate's `roles-ran`, `phase2-facts` and `phase2-size` (the latest phase-2
   call, the hook and the gateway alike) read the bound and the same facts.
   The executor and the journal get a VERDICT line stating the bound. Its time
   is the entry's (the budget; a replay's charged clock), and the late-entry
   check follows it. `config/runner.json` `entry.phase2RestateRetries` (1; 0
   turns it off; at most 1). The entry record's `restated` ({ kind, why,
   ceiling, outcome, size }), the cycle log's line, and the replay report's
   count of restatements by outcome (approved: rescued). The order comes from
   `order_plan`'s own operation (`harness-tools/order-plan.js` ->
   `trading/lifecycle-order.js composedOrder`; in a prop attempt the policy
   verdict it records), so its rationale and brackets are what
   `composed-reads` checks. The journal plan for the bar (`kind: plan`,
   `contractId`) goes through the broker adapter (`journalAdd`); the gate's
   `plan-required` takes, in a runner's cycle, only a plan written since the
   cycle bar's close (a composed entry: its record's bar, never another lane's).
   A record that expired first is its own outcome, `expired`. Just before the
   executor, no late entry: the newest closed 1-minute bar's price against the
   plan in R (the share of its risk moved toward the stop, the same for a long
   and a short; over `gate.lateEntryDriftShare` it is the outcome `late`,
   logged with the plan's prices and the price: the entry record's `late`);
   the gateway checks it again on the broker's bar at the order
   (`account-gate.js freshEntryPrice`).
5. **`execute`.** The trade-executor with those exact arguments and phase 2's
   decisive VERDICT line (the `execute` request; `roles-ran.js decisiveLine`,
   the line the approval and its size were read from, never a heading that
   names a verdict), `orders: true` and `retries: 0`: only
   a workflow's last phase may run the order role, once. Accepted on
   `order-sent` (its `place_order` completed, or it reported the refusal). Its
   own run has its own transcript; the gate reads the role record
   (`FTH_CYCLE_ROLES`) for the roles and phase 2's facts, the cycle's bars
   (`FTH_CYCLE_BARS`) for the record, and its orders carry the cycle's id
   (`FTH_CYCLE_ID`). Recorded: it ends the round.
6. **After the order.** The runner reads the account and open orders through
   the adapter: executed (a position on the family, the entry working unfilled:
   an open or pending order on its own contract, side and type, or the
   gateway's record of this record's entry), blocked (the gate's refusal of a `place_order` in its
   log, the hook's or the gateway's, by the tool each logs, or the executor's
   BLOCKED or ABORTED first line, or a call that completed with nothing on the
   account read; a `place_order` the gate let through this cycle wins over a
   refusal before or after it, the refused retry logged, except the gateway's
   allowed record and its order tracker's refusal of the same call, one
   refusal), unknown (the gate let it through and its reply never came; or the
   order went and the account couldn't be read, whatever the executor reports;
   or a `place_order` call with no reply and no gate decision of it: reported
   `executed`, possibly placed), or a no-trade naming the
   failed run. A lost or late reply sends no second entry; the next cycles manage and exit it as
   any position. The cycle log records the outcome and its timing (`entry`:
   ms from the bar's close to the head trader's planned and to the order sent,
   the gate log's allowed decision of this cycle's order, or for an expired
   record to the refusal, and each role's ms), phase 2's facts
   (`factCheck`) and the desk check from the record; the decision history reads
   a veto from it.

### Prepare ahead (designed, being built)

[PREPARE-AHEAD.md](PREPARE-AHEAD.md) moves the head trader's reasoning for
the next close into the bar before it: a prepare turn on closed bars, then a
short confirm at the close, with the desk, phase 2, the executor and the gate
as above. Its first part, the prepare briefing's "Possible at the next close"
section (`scripts/lib/trading/next-close.js`), exists, and so does its shadow
mode (`prepareAhead: "shadow"`, `scripts/lib/prepare-shadow.js`): the prepare
and a shadow confirm run after the cycle, with the head trader's argv and a
narrower `--allowedTools`, and decide nothing.

### The gamma line (the day's range context)

The cycle prompt carries, next to the news line, one line the code computes from
the user's own gamma source (`scripts/lib/trading/gamma-line.js`; the runner's
injectable `gamma`, wired in `runner-wiring.js` as `news` is). The `gex-regime`
skill reads that line and nothing else: with no line it does not apply. The skill
reads it as the day's range context, one read inside the context vote
(`confluence-counting`); nothing in the code votes, sizes, gates or exits on it, and no
gate, risk, sizing, entry or exit code reads the source or the flag below (a test scans `scripts/` and `hooks/`: the
source only in `runner-wiring.js` and `gamma-line.js`; a `.gamma` property read,
or a `gamma` destructuring, only in the briefing that sets the flag and the
trigger that reads it, plus the option plumbing of the runner, the prompt and the
briefing builder).

The source is a directory, `FTH_GAMMA_DIR` (the user's local config, never
committed, no default; unset or missing: no line, never an error to the cycle),
of per-day files `<YYYY-MM-DD>.json`:

```json
{ "day": "2026-03-04", "asOf": "2026-03-03",
  "instruments": { "NQ": { "net": -3100, "gross": 10000, "flip": 21650, "callWall": 21900, "putWall": 21200,
    "sameDayStrike": 21500, "sameDayShare": 0.15, "netDelta": 338859, "gammaPer1pct": -8987, "impliedMove": 187 } } }
```

The levels are in the instrument's own points, `net` and `gross` plain numbers,
`asOf` the prior trading day. The key is the cycle symbol's mini root (`MNQ`
reads `NQ`, `MES` reads `ES`). `flip` is optional (omitted: the line says
`flip none`); every other field is required. The word is the code's:
`net < 0` and `|net| / gross >=` the cutoff prints `negative (soft)`, `net > 0`
and the same `positive (soft)`, below it `unclear`; the cutoff is
`gammaLine.unclearBelow` in `config/analysis.json`. Anything missing or off prints
no line at all (never "unknown"): a file that is unreadable or malformed; a `day`
that is not the cycle's New York date; an `asOf` that is not before it (the
look-ahead guard) or is more than `gammaLine.maxAsOfGapDays` days before it; a
field that is not a finite number, a `gross` that is not above 0, a `|net|` above
`gross`, a level (`callWall`, `putWall`, a given `flip`) that is not above 0; a
root with no contract spec. The line, on the contract's tick, ends with the
pointer to the skill: `Gamma (code, as of prior close 2026-03-03; levels in NQ
points): negative (soft); net/gross 0.31; flip 21650; call wall 21900; put wall
21200. Read gex-regime before an entry.` With several symbols each line carries its symbol
first.

The producer's optional fields print after the walls, each only when present
(absent or null: not printed; present and off: no line, as a required field):
`sameDayStrike` (points, above 0; the largest same-day-expiry gamma strike) with
`sameDayShare` (0 to 1, printed only beside the strike); `netDelta` (the dealers'
net delta, in contracts of the root); `gammaPer1pct` (the dealers' hedging per 1%
move, in contracts, with net's sign or 0, else no line: gamma printed as liquidity,
damped or amplified, never a direction; on an unclear day its size only);
`vannaPer1vol` (the dealers' delta change per +1 IV point, in contracts: printed as
what they trade if IV falls or rises); `charmPerHour` (their delta change per RTH
hour at an unchanged price: printed as what they trade into the close);
`vannaSameDayPer1vol` and `charmSameDayPerHour` (checked, not printed);
`impliedMove` (points, above 0); `atmIv30d`, `sameDayIv` (vol points, above 0) and
`ivSlope` (same-day minus 30-day). With all of them: `...; put wall 21200; same-day
strike 21500 (same-day share 0.15 of gross gamma); dealer net delta +338859 NQ
contracts (held hedged; its sign is the convention's, not a direction); gamma
liquidity amplified: dealers short gamma, they buy 8987 NQ contracts per 1% rise and
sell as many per 1% fall; vanna (no direction shown, never the side): if IV falls 1 point, dealers buy about 4544 NQ
contracts; if it rises, they sell as many; charm (no direction shown, never the side; its size depends on the time model): at an unchanged price dealers buy
about 211 NQ contracts per hour into the close; implied move 187 points; IV 30-day
ATM 16.3, same-day ATM 14.1 (slope -2.2 points); intraday IV change unknown. Read
gex-regime before an entry.`

The file may say where the dealer side comes from: `"positioning": "unsigned-oi"`
(assumed from open interest under its `convention`; the line ends `dealer side
assumed from open interest (convention c_ntm0), not measured`), or `"positioning":
"signed"` with `"positioningSource"` (an identifier of its provenance: letters,
digits and `. : / - _`, at most 64; the line ends `dealer side from signed
positioning (source <id>)`). It may also leave it out,
as an older file does, and then nothing is said. Any other value, or `signed` without
a provenance, prints no line. No signed source exists today; the slot is for one.

The intraday line is optional everywhere (the mock, the replay and any run without
an intraday feed have none: nothing prints, the day line says `intraday IV change
unknown`, and the preflight reports `gamma intraday: not available` as one ok row).
The producer's intraday mode writes `<FTH_GAMMA_DIR>/intraday/<YYYY-MM-DD>.json`:

```json
{ "day": "2026-03-04", "at": "2026-03-04T14:58:00.000Z",
  "instruments": { "NQ": { "atmIv30d": 17.12, "sameDayIv": 15.2,
    "ivChange": { "sinceClose": -0.4, "last5m": -0.1, "last15m": -0.3 },
    "vannaHedge": 1818, "charmToClose": 950 } } }
```

IV in vol points; `vannaHedge` the contracts the dealers trade for the change since
the prior close and `charmToClose` what they trade from `at` to the close at an
unchanged price (both above 0: buy). It prints only beside a day line, only for the
cycle's date, with `at` not after the cycle (no look-ahead) and at most
`gammaLine.intradayMaxAgeMin` minutes old: `Gamma intraday (code, at 09:58 ET): 30-day
ATM IV 17.1 (-0.4 since the prior close; -0.1 in 5 min; -0.3 in 15 min); same-day ATM
IV 15.2; vanna (no direction shown, never the side): for that change dealers buy about 1818 NQ contracts; charm: by the
close at an unchanged price dealers buy about 950 NQ contracts.` The day line then
says `intraday IV change on the intraday line`.

The walls, the flip and the same-day strike are also named levels (`call wall`,
`put wall`, `gamma flip`, `same-day gamma strike`; each read from either side,
`levelStates.levels` in `config/analysis.json`): they join the runner's briefing's
level states only, so a `Level` line shows price meeting them. They never enter the
levels the room, the standard plan or the candidates are computed from (a test pins
the briefing identical but for the level states and the line below). The summary also
prints them against price now, computed at the source (`trading/gamma-levels.js`):
`- Gamma levels vs price (code, ATR(14) of these bars): price above the gamma flip 21650
by 1 ATR; call wall 21900 4 ATR above; put wall 21200 10 ATR below; same-day gamma
strike 21500 4 ATR below; nearest wall: the call wall.`

The file is the cycle's New York calendar date. An evening cycle (after 18:00 ET)
therefore still reads that day's file, as of the session before: the next day's
file needs the next morning's open interest, so nothing newer exists. A Sunday
evening cycle has no file and prints no line until midnight.

Before a run, `trading/gamma-coverage.js` checks the source for each session day (the
same `gammaFor` read, at noon ET of the day): the line prints, no session lies
between `asOf` and the day (by the closed dates and the source's own day files), and
`netDelta`, `gammaPer1pct`, `impliedMove`, `vannaPer1vol`, `charmPerHour` and
`atmIv30d` are present (a missing
flip or same-day strike is counted, not refused: the data has none that day). The
preflight checks today's session and fails with no source or a missing day; every
replay checks each of its days before the first step and refuses a missing one when a
source is set (with none it warns). `FTH_GAMMA_OPTIONAL=1` turns each refusal into a
warning.

When a line is printed the briefing's `m3` carries a flag, `m3.gamma = true` (a
boolean, never the word; left out of the detail, and only on the runner's own
briefing). The gate's situational table (`skills-loaded.js`, trigger `gamma`,
`factsOnly`) then requires the head trader to have read `gex-regime` before an
entry, in the harnesses whose gate enforces situational skills (index mode); in
the others, which the gate cannot enforce it on, the line's own pointer is the
instruction. With no line nothing changes, and unreadable cycle facts add no
requirement. The head prompt does not list it (the pointer is on the line). The
flag and the line are two reads of the same file through the same `gammaFor`, at
the cycle's clock: the flag and the levels at the briefing step (`gammaRead`), the line at the
prompt build; a test pins that they agree on every case it covers (a file changed
between the two reads could make them differ). A replay reads the same variable through the driver unchanged, and
the replay clock's date picks the file, so a replayed morning reads only that
day's file.

## What each earlier fix becomes

| Fix | Becomes |
|---|---|
| #229 drop an invented `task_id` | A `PreToolUse` repair rule |
| #232 role step cap | Kept: the guard in each role's generated config |
| #232 bars-path hint | Kept in the harness tools server (the route in the error) |
| #234 tool-name hint | A `PreToolUse` rule on opencode's `invalid` tool |
| #234 repeat guard | A `PostToolUse` note rule plus a `PreToolUse` refusal, on the call log |
| #231 desk log | Kept; it reads the call log and the desk workflow's results |
| #235 desk precondition | A backstop rule; with the desk workflow nothing is left for it to wait for |
| #236 data-read check (open) | The desk workflow's `read-data` acceptance check; #236 is closed unmerged when the desk workflow lands |

## Build order

Orchestration first (the owner's order: the desk is the failure that costs most),
then tool calling. Each step is its own PR, with its tests:

1. **The orchestration engine and its loader**, plus `workflows/desk/WORKFLOW.md`
   and `node scripts/workflows.js validate`.
2. **Wiring the desk into the runner** (after the report cache, before the head
   trader's prompt), and the desk's roles as `mode: "all"`.
3. **The rules registry, the dispatcher and the generated opencode adapter**,
   with today's rules ported and their behaviour unchanged (refusal texts
   pinned), and the contract tests (matchers against the order and exit tools,
   fail-closed per rule).
4. **Classification of MCP failures** in the harness tools server and the
   gateway, and the call log.
5. **Deleting the rules the desk makes unnecessary**, and closing #236. (Each patch
   that becomes a rule in step 3 is deleted from its old place in that same PR: one
   way of doing each thing.)

## Tests

- **Unit.** Each rule and stage. The normalisers and the argument canonicaliser
  are idempotent. The engine's envelopes, retries, concurrency and
  cancellation. The workflow loader refuses invalid documents.
- **Contract.** Every rule has an id, an event, a matcher and a route in its
  refusal. No refusing rule refuses a risk-reducing action. The generated
  opencode adapter runs exactly the rules `hooks.json` declares.
- **e2e.** The scripted model drives the real pipeline and runner: an invented
  `task_id`, a bare tool name, a repeated failure, the desk run by the runner
  (four reports in the head trader's prompt, the gate counting them), a role
  that reads nothing (retried, then recorded missing), and an entry that still
  needs phase 2.
- **Live smoke.** Five cycles before a long run:
  - the desk complete in every cycle;
  - refusals per rule id;
  - failed calls per cycle;
  - minutes per cycle;
  - the `compose_check` rate.
