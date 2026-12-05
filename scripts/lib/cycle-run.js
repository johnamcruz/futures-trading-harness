'use strict';

/**
 * One headless harness cycle as the runner runs it (scripts/autotrader.js): the harness's command, the cycle's
 * environment (autotrader.js childEnv: FTH_CYCLE_TRANSCRIPT, FTH_CYCLE_BARS, FTH_CYCLE_CACHED, ...), the run (the
 * transcript streamed to FTH_CYCLE_TRANSCRIPT as it goes, harness-run.js runHarness), the cycle log (cycle-log.js)
 * and the outcome the runner counts (autotrader.js cycleOutcome). The run is injected (`deps.run`), so a test drives
 * a scripted model through this same glue in place of the spawned harness.
 *
 *   runCycle(cfg, action, prompt, opts, limits, deps)   the runner's cycle result ({ ok, timedOut, result, ... })
 *     opts:   { dryRun }: print the argv only
 *     limits: { timeoutMs, context, entry, precollect } (runner.js; `entry`: the runner's entry, runner-entry.js, run after the
 *             head trader's run inside the cycle's time and before its log: ({ result, output, env, startedWall, budgetMs }) ->
 *             null | { result, entry }: the cycle's result becomes its result, and the cycle log records `entry`;
 *             `precollect`: the cycle's pre-collected reads (cycle-data.js; the runner config's cycleDataInPrompt only):
 *             (runEnv) -> cycle-data collect's result, made with the very environment the head trader's run gets, inside
 *             the cycle's time; its blocks go at the end of the prompt (autotrader.js withCycleData) and the cycle log's
 *             context records them (`precollected`, and `notCollected`). Absent: the cycle runs exactly as without it;
 *             `overlap`: phase 2 started at the head trader's OK compose (runner-entry.js overlapFor): ({ env, startedWall,
 *             budgetMs }) -> null | a handle (entry-overlap.js), made with the head trader's own environment just before
 *             its run; its polls stop when the run ends, the entry is given it (`overlap`), and every run it started
 *             that the entry didn't adopt is stopped and recorded discarded in the cycle log (`overlap`))
 *     deps:   { root, home, env, run (runHarness), onChild, out(text), err(text), appendLog(now, text),
 *               guard(killSwitchFile, when) (the workspace guard: false when it tripped; required, never defaulted
 *               open), now(), wallNow() (the wall clock in ms the cycle's timing reads: Date.now) }
 */

const path = require('path');
const { buildCommand, childEnv, scoreRun, cycleOutcome, outcomeOf, withCycleData, writeRolePrompt, claudeRolesOn, ROLES_CHECKED, ROLE_RUNS, dayKey } = require('./autotrader');
const PRIVATE = require('./private-logs');
const { harnessHome } = require('./paths');
const { roleSkills, withSkillsMissing, missingLine, reloadedLine } = require('./role-skills-record');
const CD = require('./cycle-data');
const { runHarness } = require('./harness-run');
const { writeCycleLog, stopLineText } = require('./cycle-log');
const { runTiming } = require('./cycle-timing');
const { loadConfig } = require('./trading/config');
const { roleCalls } = require('./trading/roles-ran');
const { readRoleRuns, roleRunsFile, asRoleCalls } = require('./trading/runner-roles');
const { expectedRoles, deskCheck, deskWarning } = require('./trading/desk-check');

/** One run of the harness with the cycle's environment: its result, the transcript file, the role-skills mode and the env (the cycle log reads its clock and lanes there, as the gate). */
function runOnce(cfg, argv, timeoutMs, context, deps, given = null) {
  const env = given || childEnv(cfg, deps.root, deps.env, context);
  const run = deps.run || runHarness;
  return run(argv, { cwd: path.resolve(deps.root, cfg.workdir), env, timeoutMs, liveFile: env.FTH_CYCLE_TRANSCRIPT, onChild: deps.onChild || (() => {}), ...(deps.signal ? { signal: deps.signal } : {}) })
    .then(r => ({ ...r, transcript: env.FTH_CYCLE_TRANSCRIPT || null, roleSkills: env.FTH_ROLE_SKILLS || null, headPrompt: env.FTH_HEAD_PROMPT || null, env }));
}

// The least of the cycle's limit the head trader's run keeps (config/runner.json cycle.timeoutMinMinutes, the runner's own
// floor for the head trader after its desk): the reads get only what is left above it.
const minHeadMs = () => require('./tunables').runner().cycle.timeoutMinMinutes * 60000;

/**
 * The cycle's reads made before its run (limits.precollect): the run's own environment, the prompt with the reads at its
 * end, the context recording them. They get the cycle's limit above the head trader's floor (minHeadMs): with none
 * left they aren't made, and reads still going when it runs out are dropped; either way the run goes with the
 * "read it yourself" line, never with less than its floor because of them (a slow broker never fails a cycle). A
 * collection that throws, or a prompt it can't go in, gives none; the section is capped (cycle-data.js capped).
 */
async function precollected(cfg, prompt, context, precollect, deps, budgetMs) {
  const runEnv = childEnv(cfg, deps.root, deps.env, context);
  let got;
  if (!(budgetMs > 0)) got = CD.skipped(`too little of the cycle's time is left above the ${minHeadMs() / 60000} min its run keeps`);
  else {
    let timer;
    const late = new Promise(resolve => { timer = setTimeout(() => resolve(CD.failed(new Error(`the reads took longer than the ${Math.round(budgetMs / 1000)} s the cycle could spare`))), budgetMs); });
    try { got = await Promise.race([Promise.resolve().then(() => precollect(runEnv)), late]); } catch (e) { got = CD.failed(e); } finally { clearTimeout(timer); }
  }
  got = CD.capped(got);
  let withData;
  try { withData = withCycleData(prompt, CD.render(got)); } catch (e) { got = { blocks: [], missing: [], note: `none given: ${e.message}` }; withData = prompt; }
  // The whole prompt is one argv string (config/runner.json prompt.maxPromptBytes): past it, the reads go and the run
  // reads them itself, never a spawn that fails on its size.
  const max = require('./tunables').runner().prompt.maxPromptBytes;
  if (withData !== prompt && Buffer.byteLength(withData) > max) {
    if (deps.err) deps.err(`[autotrader] the cycle data would take the prompt past ${max} bytes: none given, the run reads them itself\n`);
    got = { blocks: [], missing: [...(got.missing || []), ...(got.blocks || []).map(b => ({ tool: b.tool, args: b.args, why: 'the prompt would pass its size limit' }))], note: `none given: the prompt would pass ${max} bytes` };
    withData = withCycleData(prompt, CD.render(got));
    if (Buffer.byteLength(withData) > max) withData = prompt;
  }
  const missing = [...(got.missing || []), ...(got.note ? [{ why: got.note }] : [])];
  return { runEnv, prompt: withData, context: { ...(context || {}), precollected: CD.records(got), ...(missing.length ? { notCollected: missing } : {}) } };
}

async function runCycle(cfg, action, prompt, opts, limits = {}, deps = {}) {
  const { timeoutMs = cfg.cycleTimeoutMinutes * 60000, entry: entryHook = null, precollect = null, overlap: overlapHook = null, onLog = null, confirm = null, measureLate = false } = limits;
  let { context = null } = limits;
  // The workspace guard is the caller's to give: a missing one would let a run that changed the instructions go on.
  if (typeof deps.guard !== 'function') throw new Error('cycle-run: deps.guard (the workspace guard) is required');
  const { guard } = deps;
  const env = deps.env || process.env;
  const out = deps.out || (() => {});
  const err = deps.err || (() => {});
  // prepareAhead "on" (`confirm`, runner.js: { session, base, suffix, timeoutMs, composed }): the head trader's run at
  // this close is the confirm, a fork of the prepare's session, within its own bound and above the head trader's floor
  // (so the full head trader can still run). None left, or a base its env would not carry: the full head trader runs
  // instead (the old path, its own prompt and env), the confirm's outcome in the result only.
  const prompt0 = prompt;
  const fallBack = async (outcome, ms = 0, lim = {}) => {
    const { late, ...r } = await runCycle(cfg, action, prompt0, opts, { ...limits, ...lim, confirm: null, measureLate: true }, deps);
    return { ...r, confirm: { outcome, ms, fellBack: true, late: late || [] } };
  };
  const confirmMs = confirm ? Math.min(confirm.timeoutMs, timeoutMs - minHeadMs()) : 0;
  if (confirm && !(confirmMs > 0)) return fallBack('no-time');
  if (confirm) {
    context = { ...(context || {}), confirmBase: confirm.base };
    if (childEnv(cfg, deps.root, env, context).FTH_CONFIRM_BASE !== confirm.base) return fallBack('no-base');
  }
  if (confirm && !(opts && opts.dryRun) && typeof precollect !== 'function') prompt = `${prompt}${confirm.suffix}`;
  const now = (deps.now || (() => new Date()))();
  const argOpts = confirm ? { confirm: confirm.session } : {};
  let argv = buildCommand(cfg, prompt, deps.root, env, argOpts);
  if (opts && opts.dryRun) {
    out(`${JSON.stringify(argv)}\n`);
    return { ok: true, timedOut: false };
  }
  const killSwitchFile = loadConfig(env).killSwitchFile;
  if (!guard(killSwitchFile, 'between runs') && action !== 'eod') return { ok: false, timedOut: false };
  out(`[autotrader] ${now.toISOString()} ${action}: ${argv[0]} ...\n`);
  const wallNow = deps.wallNow || Date.now;
  const startedMs = wallNow();
  // This machine's opt-in only (cycleDataInPrompt): the cycle's reads made first, in its time, with the run's own environment.
  // (The confirm: its reads with the at-close facts first, then the plan's line and the rule, after them.)
  const pre = typeof precollect === 'function' ? await precollected(cfg, prompt, context, precollect, { ...deps, env }, (confirm ? confirmMs : timeoutMs - minHeadMs())) : null;
  if (pre) {
    prompt = confirm ? `${pre.prompt}${confirm.suffix}` : pre.prompt;
    context = pre.context;
    argv = buildCommand(cfg, prompt, deps.root, env, argOpts);
  }
  // The run gets what is left of the cycle's limit after the reads (none made: the whole limit, as without them).
  // (Never under its floor because of them: a deadline's lag aside, as the runner's desk leaves it.)
  const runEnv = pre ? pre.runEnv : childEnv(cfg, deps.root, env, context);
  // Phase 2 started at the head trader's OK compose (runner-entry.js overlapFor), only where the entry is the runner's:
  // its handle polls while the run goes, and stops polling when it ends. One that can't be made: none (the entry runs
  // phase 2 after the run, as without it).
  let overlap = null;
  if (typeof overlapHook === 'function' && typeof entryHook === 'function') {
    try { overlap = overlapHook({ env: runEnv, startedWall: startedMs, budgetMs: Math.max(0, timeoutMs - (wallNow() - startedMs)) }) || null; } catch (e) { err(`[autotrader] phase 2 can't start at the compose (${e.message}): it runs after the head trader's run\n`); }
  }
  let res;
  // The run's spawn and end (wall): a confirm's own turn is timed from them (cycle-timing.js confirmTurn). Read only for
  // a confirm (any other run reads the clock exactly as before).
  const spawnMs = confirm ? wallNow() : null;
  let runEndMs = null;
  const runMs = confirm ?(pre ? Math.max(0, confirmMs - (wallNow() - startedMs)) : confirmMs) : pre ? Math.max(timeoutMs - (wallNow() - startedMs), Math.min(minHeadMs(), timeoutMs)) : timeoutMs;
  try {
    res = await runOnce(cfg, argv, runMs, context, { ...deps, env }, runEnv);
    if (confirm) runEndMs = wallNow();
  } finally {
    if (overlap) overlap.halt();
  }
  // The confirm erred or timed out before a compose (none recorded at this close since it started): the full head trader
  // runs with what is left of the cycle's limit, exactly as without prepare ahead. One that composed never runs it again.
  let composedFirst = false;
  if (confirm) { try { composedFirst = Boolean(confirm.composed()); } catch (_err) { composedFirst = true; } }
  if (confirm && (!res.ok || res.timedOut) && !composedFirst) {
    if (overlap) overlap.finish('the confirm failed before a compose: the full head trader runs');
    // Its run's own lookups files (keyed by its transcript; the cycle log that would remove them is the fallback's).
    for (const file of [require('./trading/skill-lookups').lookupsFile, require('./learning/experience-lookups').lookupsFile]) {
      try { require('fs').unlinkSync(file(res.transcript)); } catch (_err) { /* none */ }
    }
    const ms = Math.max(0, wallNow() - startedMs);
    // What it did, kept (no cycle log of its own): its tool calls and the end of its output, capped, in its record and
    // the day log, before the full head trader's run.
    const outcome = res.timedOut ? 'timeout' : 'error';
    const output = typeof res.stdout === 'string' && res.stdout ? res.stdout : (res.output || '');
    const tail = output.slice(-require('./tunables').runner().prepare.confirmTailChars);
    let tools;
    try { tools = require('./cycle-log').toolCalls(output).map(c => c.name).filter(Boolean); } catch (_err) { tools = []; }
    if (deps.appendLog) deps.appendLog(now, `\n===== ${now.toISOString()} ${action} the confirm (failed before a compose: ${outcome}; the full head trader runs)\n$ ${argv.map(a => JSON.stringify(a)).join(' ')}\n${tail}\n`);
    const r = await fallBack(outcome, ms, { timeoutMs: Math.max(0, timeoutMs - ms) });
    return { ...r, confirm: { ...r.confirm, tools, tail } };
  }
  // The result as scored (autotrader.js scoreRun: a `blocked` with no order call is no-trade), the agent's own kept.
  const scored = scoreRun(res, { action, harness: cfg.harness });
  const { reportedResult, resultNote } = scored;
  let { result } = scored;
  // The runner's entry (runner-entry.js) after a head trader's run that finished, within what is left of the cycle's
  // limit, and never once the kill switch is on: its result is the cycle's, its time the cycle's.
  let entry = null;
  // Why a phase-2 run started at the compose is dropped, when the entry adopts none (entry-overlap.js finish).
  let dropWhy = 'the head trader\'s run failed or timed out';
  if (typeof entryHook === 'function' && res.ok && !res.timedOut) {
    if (!guard(killSwitchFile, 'before the runner\'s entry')) { entry = { outcome: 'not-run', why: 'the kill switch is on' }; dropWhy = 'the kill switch is on'; }
    else {
      try {
        const e = await entryHook({ result, output: typeof res.stdout === 'string' ? res.stdout : (res.output || ''), env: res.env || {}, startedWall: startedMs, budgetMs: Math.max(0, timeoutMs - (wallNow() - startedMs)), ...(overlap ? { overlap } : {}) });
        if (e) { entry = e.entry || null; if (typeof e.result === 'string' && e.result) result = e.result; }
        dropWhy = e ? 'the entry did not adopt it' : `the head trader did not end planned (${outcomeOf(result) || 'no result'})`;
      } catch (e2) {
        err(`[autotrader] the runner's entry failed (${e2.message}): no order\n`);
        entry = { outcome: 'error', why: e2.message };
        dropWhy = 'the runner\'s entry failed';
      }
    }
  }
  // Every phase-2 run started at the compose that the entry didn't adopt: stopped, no order from it, recorded discarded.
  const overlapRuns = overlap ? overlap.finish(dropWhy) : [];
  // The entry's roles that ran without some of their skills (role-skills-record.js): its record says so, as the desk's.
  if (entry && Array.isArray(entry.ran)) entry = { ...entry, ...withSkillsMissing(entry.ran) };
  // One runner log line a cycle when any role the runner ran lacked a skill (detection only: no report is refused).
  for (const [what, rec] of [['desk', context && context.desk], ['entry', entry]]) {
    if (rec && rec.skillsMissing) err(`[autotrader] ${missingLine(rec.skillsMissing, what)}\n`);
    // With roleSkillsInPrompt: a role that loaded a skill its prompt addition holds may not have seen the file.
    if (rec && rec.skillsReloaded && claudeRolesOn(cfg)) err(`[autotrader] ${reloadedLine(rec.skillsReloaded, what)}\n`);
  }
  const endedMs = wallNow();
  // When it acted against its bar (cycle-timing.js): measurement only.
  // The runner's desk ran before this run (runner.js): its time counts in the cycle's (context.desk.ms).
  const deskMs = context && context.desk && Number.isFinite(context.desk.ms) ? context.desk.ms : 0;
  const timing = runTiming({ res, cfg, context, env, startedMs: startedMs - deskMs, endedMs, now, result });
  // Did the desk run (desk-check.js)? Only where the transcript shows the roles' calls (ROLES_CHECKED). The roster less
  // the roles served from the cache; a role ran when the runner's record (runner-roles.js) or the transcript has it.
  const ranByRunner = readRoleRuns(roleRunsFile(res.env || {}));
  const desk = ROLES_CHECKED.has(cfg.harness) ? deskCheck({
    expected: expectedRoles({ action, cycle: cfg.cycle, manageOnly: Boolean(context && context.manageOnly), paper: Boolean(cfg.paper), cachedRoles: (context && context.cachedRoles) || [] }),
    calls: [...asRoleCalls(ranByRunner).calls, ...roleCalls(res.output).calls],
    failed: [...((timing && timing.roles) || []).filter(r => r && r.ok === false).map(r => r.role), ...ranByRunner.filter(r => !r.ok).map(r => r.role)],
    decided: Boolean(res.ok) && !res.timedOut && outcomeOf(result) !== 'blocked',
  }) : null;
  // What the model saw and did: the prompt, every tool call, skills loaded, orders sent (logs/cycles/).
  const { summary, file: cycleFile, lookups } = writeCycleLog(deps.home, { at: now, action, harness: cfg.harness, prompt, context, argv, output: res.output, result, reportedResult, resultNote, ok: res.ok, timedOut: res.timedOut, durationMs: Date.now() - now.getTime(), transcript: res.transcript, roleSkills: res.roleSkills, headPrompt: res.headPrompt, env: res.env || null, timing, desk, entry, ...(overlapRuns.length ? { overlap: overlapRuns } : {}) });
  // Prepare ahead's shadow (runner.js, prepareAhead "shadow" only): told where the cycle's record is, to add its `prepare`
  // field once the shadow work after the cycle is done (cycle-log.js amendCycleLog). Absent: as before.
  if (typeof onLog === 'function') { try { onLog(cycleFile); } catch (_err) { /* the shadow's record only */ } }
  out(`[autotrader] cycle log ${cycleFile}: skills ${summary.skills.join(', ') || 'none seen'}; ${Object.entries(summary.tools).map(([k, n]) => `${k} x${n}`).join(', ') || 'no tool calls seen'}\n`);
  const deskWarn = deskWarning(desk);
  if (deskWarn) err(`[autotrader] ${deskWarn}\n`);
  if (summary.missingSkills.length) err(`[autotrader] an entry was sent without loading ${summary.missingSkills.join(', ')}\n`);
  // A listed setup neither composed nor skipped with a reason (setup-skips.js): a process miss, logged, never refused.
  const unexplained = require('./setup-skips').misses(summary.setupSkips);
  if (unexplained.length) err(`[autotrader] process miss: listed setup(s) neither composed nor skipped with a reason: ${unexplained.map(s => `"${s.setup}"`).join(', ')}\n`);
  // An end-of-day run's output holds the reviewers' words: the runner's log (logs/, read by the trading runs) keeps its header
  // only, the output goes under <home>/private/ (private-logs.js).
  const head = `\n===== ${now.toISOString()} ${action} ${cfg.harness}\n$ ${argv.map(a => JSON.stringify(a)).join(' ')}\n`;
  if (PRIVATE.keepsPrivate(action)) {
    const kept = PRIVATE.appendPrivate(deps.home, `autotrader-${dayKey(now)}.log`, `${head}${res.output}\n`);
    if (deps.appendLog) deps.appendLog(now, `${head}${kept ? PRIVATE.MOVED : 'the output of this run is not kept (the private log could not be written)'}\n`);
  } else if (deps.appendLog) deps.appendLog(now, `${head}${res.output}\n`);
  // An end-of-day run reaches the runner (its events, its log lines, its terminal) by its outcome word alone: its reason is the
  // reviewers' words (private-logs.js; the full line is in the run's private record).
  const shown = PRIVATE.keepsPrivate(action) ? { result: PRIVATE.outcomeLine(result), reportedResult: reportedResult ? PRIVATE.outcomeLine(reportedResult) : undefined, resultNote: undefined } : { result, reportedResult, resultNote };
  out(`[autotrader] ${shown.result}\n`);
  const intact = guard(killSwitchFile, `during a ${action} run`);
  // End of day did its job if the run succeeded; the guard's verdict is in the kill switch.
  // lookups: the cycle's skill_lookup records, for the report cache (runner-wiring.js record).
  // A cached phase 1 the gateway refused this cycle ([phase1-cache], its gate log): the report cache drops it, so the next
  // cycle runs phase 1 fresh (runner-wiring.js reportCacheFor record).
  const phase1Refused = phase1RefusedIn(res.env, startedMs, wallNow());
  // "on" only (a confirm, or the full run it fell back to): the late-entry refusals of this cycle's orders, by kind.
  const late = confirm || measureLate ? lateKindsIn(res.env, startedMs, wallNow()) : null;
  // ("on": `ms` the whole cycle's run with its entry; the turn apart: spawn to its compose's result or its pass, its
  // run's end, and the reads before its spawn.)
  const turn = confirm ? confirmTurnOf(res, spawnMs, runEndMs) : null;
  const confirmed = confirm ? { confirm: { outcome: res.ok && !res.timedOut ? 'done' : res.timedOut ? 'timeout' : 'error', ms: Math.max(0, endedMs - startedMs), fellBack: false, late, ...turn, readsMs: Math.max(0, spawnMs - startedMs) } } : measureLate ? { late } : {};
  // The managed cycle's STOP line: only the STOP-led lines of the head's own text (cycle-log.js stopLineText), from its
  // stdout (a stderr chunk can tear a stream line in the mixed output), as the runner's entry reads it.
  const stopText = action === 'eod' ? null : stopLineText(typeof res.stdout === 'string' && res.stdout ? res.stdout : res.output || '');
  // The cycle's modify_order calls, for the STOP line's record. Only the trade-executor holds order-writing tools, so the
  // count needs the subagents' calls in the head's stream: Claude Code's stream carries them (parent_tool_use_id); the
  // other harnesses' head streams are not known to, so their count is unknown (null), never a 0 after a real modify.
  const modifyOrders = cfg.harness === 'claude' ? Object.entries(summary.tools || {}).filter(([name]) => /modify_order$/.test(name)).reduce((n, [, k]) => n + k, 0) : null;
  return { ...cycleOutcome(res, { result: shown.result, intact, action, lookups, reportedResult: shown.reportedResult, resultNote: shown.resultNote }), ...(stopText === null ? {} : { stopText, modifyOrders }), ...(phase1Refused ? { phase1Refused: true } : {}), ...confirmed };
}

/** A confirm's own turn (cycle-timing.js confirmTurn) from its run's stream and line times; nulls when unreadable. */
function confirmTurnOf(res, spawnMs, runEndMs) {
  const lineTimes = Array.isArray(res.lineTimes) ? res.lineTimes : null;
  try {
    return require('./cycle-timing').confirmTurn({ text: lineTimes ? res.stdout : res.output, lineTimes, spawnMs, runEndMs });
  } catch (_err) {
    return { turnMs: null, turnTo: null, composes: null, runMs: null };
  }
}

/** The late-entry refusals (late-entry.js kinds) in the cycle's gate log between fromMs and toMs (cycle-log.js gateOrders). */
function lateKindsIn(env, fromMs, toMs) {
  if (!env) return [];
  const slack = require('./tunables').runner().session.gateSlackMs;
  try {
    return require('./cycle-log').gateOrders(env, fromMs, toMs + slack).flatMap(e => (Array.isArray(e.violations) ? e.violations : []).filter(v => v && v.check === 'late-entry').map(v => (v.late && v.late.kind) || 'unknown'));
  } catch (_err) {
    return [];
  }
}

/** The cycle's gate log holds a [phase1-cache] refusal (its place_order records, cycle-log.js gateOrders), from `fromMs` on. */
function phase1RefusedIn(env, fromMs, toMs) {
  if (!env) return false;
  const slack = require('./tunables').runner().session.gateSlackMs;
  try {
    return require('./cycle-log').gateOrders(env, fromMs, toMs + slack).some(e => Array.isArray(e.violations) && e.violations.some(v => v && v.check === 'phase1-cache'));
  } catch (_err) {
    return false;
  }
}

/**
 * One desk role's run, as the runner's orchestration engine runs it (orchestrate/engine.js; the desk workflow): the
 * role as its own harness run (`buildCommand`'s `agent`), with the cycle's environment (its bars, cached roles, the
 * transcript live), within `timeoutMs`. Its result for the engine: { ok, timedOut, output, transcript, text, tools,
 * lookups, skills, usage } (`text` its final message, `tools` the tools it completed, `lookups` the skills it looked up naming its
 * role: what the order gate credits its report with, in the runner's role record, runner-roles.js; `usage` its
 * prompt-cache use on Claude Code, transcript.js claudeRunUsage, measurement only). Only on a harness
 * that runs a role on its own (autotrader.js ROLE_RUNS), each read the same way (runResultOf); any other throws.
 * `signal` (optional): aborted, the run is stopped (harness-run.js) and its result is not ok.
 */
async function runRole(cfg, role, request, { timeoutMs, context = null, signal = null } = {}, deps = {}) {
  if (!ROLE_RUNS.has(cfg.harness)) throw new Error(`cycle-run: the runner runs a role on its own on ${[...ROLE_RUNS].join(' and ')} only (harness ${cfg.harness}: its head trader launches its roles)`);
  const env = deps.env || process.env;
  // The run is the role's (`roleRun`): the head trader's prompt addition is never attested for it (autotrader.js).
  const roleContext = { ...(context || {}), roleRun: role };
  const runEnv = childEnv(cfg, deps.root, env, roleContext);
  // roleSkillsInPrompt (this machine's opt-in, Claude Code): the role's prompt addition written for its argv (role-prompt.js).
  // One that can't be built or written (an unwritable home, a malformed agent file): this role's run fails, saying why.
  let added;
  let argv;
  try {
    added = writeRolePrompt(cfg, deps.root, runEnv, role);
    argv = buildCommand(cfg, request, deps.root, runEnv, { agent: role });
  } catch (e) {
    if (!claudeRolesOn(cfg)) throw e;
    throw new Error(`role-prompt: ${role}'s prompt addition (roleSkillsInPrompt) can't be built or written: ${e.message}`, { cause: e });
  }
  const res = await runOnce(cfg, argv, timeoutMs, roleContext, { ...deps, env, ...(signal ? { signal } : {}) });
  const { text, tools } = runResultOf(cfg.harness, typeof res.stdout === 'string' ? res.stdout : res.output);
  let lookups;
  try {
    const { readLookups, lookupsFile } = require('./trading/skill-lookups');
    // Its own lookups naming its role (a lookup naming another role is no lookup of this one's, as in the gate's rule).
    lookups = [...new Set(readLookups(res.transcript).filter(r => r && r.role === role).map(r => r.skill).filter(s => typeof s === 'string'))].sort();
    try { require('fs').unlinkSync(lookupsFile(res.transcript)); } catch (_err) { /* none */ }
  } catch (_err) { lookups = []; }
  // Which skills it had (role-skills-record.js), for the cycle log's desk and entry records: detection only.
  const skills = roleSkills({ root: deps.root, role, output: typeof res.stdout === 'string' ? res.stdout : (res.output || ''), home: harnessHome(runEnv), embedded: embeddedFor(cfg, deps.root, role, added) });
  // Its prompt-cache use (Claude Code's result event; measurement only), for the cycle log's desk and entry records.
  const usage = cfg.harness === 'claude' ? require('./transcript').claudeRunUsage(typeof res.stdout === 'string' ? res.stdout : res.output) : null;
  return { ok: Boolean(res.ok), timedOut: Boolean(res.timedOut), output: res.output || '', transcript: res.transcript || null, text, tools, lookups, skills, ...(usage ? { usage } : {}) };
}

/**
 * One prepare or shadow confirm (prepare-ahead.js, the runner's shadow mode; Claude Code only): the head trader's argv
 * narrowed (autotrader.js buildCommand `prepare`; the confirm `--resume <resume> --fork-session`), in the head trader's
 * workspace, with its own environment (childEnv `prepare`: FTH_PREPARE, the session record's file `sessionFile`, its own
 * transcript; never the cycle's id, entry or roles), within `timeoutMs`, stopped by `signal`. Its result: { ok, timedOut,
 * text (its final message), sessionId, transcript (Claude Code's session file, from the SessionStart record), source,
 * usage, ms (the wall time it took: measurement only) }. The session: the SessionStart hook's record, else the stream's.
 */
async function runPrepare(cfg, kind, prompt, { timeoutMs, context = null, resume = null, signal = null, sessionFile = null } = {}, deps = {}) {
  if (cfg.harness !== 'claude') throw new Error(`cycle-run: prepare ahead runs on Claude Code only (harness ${cfg.harness})`);
  const PA = require('./prepare-ahead');
  const env = deps.env || process.env;
  const ctx = { ...(context || {}), prepare: kind, ...(sessionFile ? { prepareSession: sessionFile } : {}) };
  const runEnv = childEnv(cfg, deps.root, env, ctx);
  // Its gate log must be the shadow's own (childEnv routes it for a prepare or a confirm): a context that keeps the live
  // log (a role's) is refused before anything runs, so the live gate log is never reset below.
  if (runEnv.FTH_GATE_LOG !== PA.shadowGateLog(harnessHome(env))) throw new Error(`cycle-run: a prepare or a confirm writes only the shadow's own gate log (${PA.shadowGateLog(harnessHome(env))}), not ${runEnv.FTH_GATE_LOG || 'none'}`);
  // Never through a link: the shadow's gate log, or its prepare/ folder, pointing elsewhere (the live log) is refused
  // before anything runs, so the reset below can only empty the shadow's own file.
  for (const p of [path.dirname(runEnv.FTH_GATE_LOG), runEnv.FTH_GATE_LOG]) {
    let st;
    try { st = require('fs').lstatSync(p); } catch (_err) { st = null; }
    if (st && st.isSymbolicLink()) throw new Error(`cycle-run: the shadow's gate log path ${p} is a link: refused (it is reset each run)`);
  }
  const argv = buildCommand(cfg, prompt, deps.root, runEnv, { prepare: kind, resume, effort: require('./tunables').runner().prepare.effort });
  const wallNow = deps.wallNow || Date.now;
  // The shadow's gate log (childEnv routes it): reset for each run, so it never grows without bound and holds this run's
  // refusals only (each run's count is in its record).
  const gateLines = () => { try { return require('fs').readFileSync(runEnv.FTH_GATE_LOG, 'utf8').split('\n').filter(Boolean).length; } catch (_err) { return 0; } };
  try { require('fs').mkdirSync(path.dirname(runEnv.FTH_GATE_LOG), { recursive: true }); require('fs').writeFileSync(runEnv.FTH_GATE_LOG, ''); } catch (_err) { /* counted from what is there */ }
  const gate0 = gateLines();
  const t0 = wallNow();
  const res = await runOnce(cfg, argv, timeoutMs, ctx, { ...deps, env, ...(signal ? { signal } : {}) }, runEnv);
  const ms = Math.max(0, wallNow() - t0);
  const output = typeof res.stdout === 'string' ? res.stdout : (res.output || '');
  const T = require('./transcript');
  const { text } = T.claudeRunResult(output);
  // Its skill lookups' file (keyed by its own transcript): never a cycle's.
  for (const file of [require('./trading/skill-lookups').lookupsFile, require('./learning/experience-lookups').lookupsFile]) {
    try { require('fs').unlinkSync(file(res.transcript)); } catch (_err) { /* none */ }
  }
  const rec = sessionFile ? PA.readSession(sessionFile) : null;
  const streamed = T.documents(output).map(e => (e && typeof e.session_id === 'string' ? e.session_id : null)).find(Boolean) || null;
  // What it tried and was refused: the CLI's permission denials (its result event, dontAsk) and the gate's refusals.
  const denied = T.documents(output).filter(e => e && e.type === 'result' && Array.isArray(e.permission_denials)).flatMap(e => e.permission_denials.map(d => (d && d.tool_name) || null)).filter(Boolean);
  // Spawn to init: from the spawn to the stream's first line (the CLI's start, its MCP servers), measurement only.
  const initMs = Array.isArray(res.lineTimes) && Number.isFinite(res.lineTimes[0]) ? Math.max(0, res.lineTimes[0] - t0) : null;
  // Every forbidden attempt, from its own transcript (a hook's refusal comes before the CLI's denial, so is not among them).
  const forbidden = PA.forbiddenIn(output, String(argv[argv.indexOf('--allowedTools') + 1] || '').split(','));
  return { ok: Boolean(res.ok), timedOut: Boolean(res.timedOut), text: text || '', sessionId: rec ? rec.sessionId : streamed, transcript: rec ? rec.transcript : null, source: rec ? rec.source : null, usage: T.claudeRunUsage(output), ms, initMs, denied, forbidden, gateRefusals: Math.max(0, gateLines() - gate0) };
}

/** The skills a role's prompt held whole: its prompt addition (Claude Code, roleSkillsInPrompt), or opencode's role prompt; else none. */
function embeddedFor(cfg, root, role, added) {
  const { embeddedSkills } = require('./head-prompt');
  if (added) return embeddedSkills(added.text, root);
  if (cfg.harness !== 'opencode') return [];
  try {
    const conf = JSON.parse(require('fs').readFileSync(path.join(path.resolve(root, cfg.workdir), 'opencode.json'), 'utf8'));
    const a = conf && conf.agent && conf.agent[role];
    return a && typeof a.prompt === 'string' ? embeddedSkills(a.prompt, root) : [];
  } catch (_err) {
    return [];
  }
}

/** A role's run as the engine reads it, { text, tools }: Claude Code's stream-json (transcript.js), opencode's events (opencode.js). */
const runResultOf = (harness, output) => (harness === 'claude' ? require('./transcript').claudeRunResult(output) : require('./opencode').runResult(output));

module.exports = { runCycle, runOnce, runRole, runPrepare, runResultOf, phase1RefusedIn };
