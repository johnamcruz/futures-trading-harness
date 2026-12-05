'use strict';

/**
 * The loader of the lesson judge's input (PR 4a): two REPLAY RUN DIRECTORIES, a baseline run and a candidate run, in; the
 * judge's `pairs[]` entry (learning/lesson-acceptance.js) out. Nothing the judge reads is digested by a caller: every day net,
 * ledger row, blown flag, regime label, trend total and combine-attempt outcome comes from the runs' own files, through the
 * readers that already exist.
 *
 *   loadPair({ baseRunDir, candRunDir, window, account, label, field, env, root, deps, skipScheduleForPlumbing })
 *       { label, window, base, cand, mc?, source }  (the entry of `accept({ pairs })`)
 *       baseRunDir, candRunDir  a run dir or a run home (train/ab-compare.js readSide: the one that binds two runs)
 *       window                  { from, to } session dates, `to` exclusive: the judging window (the schedule's judge guard:
 *                               lesson-days.js judgeWindowsOk and lessonDay), and exactly the runs' own span
 *       account                 the account profile (trading/accounts.js): the runs must be on it; its sessions set the attempts
 *       field                   the one config field the arms differ in, when it is one (ab-compare.js compareSetups)
 *       deps                    { mc(sideA, sideB), regimes(runDir) -> Map day -> label } (tests; the defaults are pairRuns and
 *                               the run's bars archive read with the Monte Carlo's own day-regime function)
 *       skipScheduleForPlumbing TEST ONLY: skips the schedule's window and day guards so a plumbing check can read runs of
 *                               days the schedule would refuse; the entry then says `plumbingOnly: true`. No CLI passes it.
 *       skipBindingForPlumbing  TEST ONLY, the same: reads a pair whose setups ab-compare.js would not bind (another code digest)
 *   replaySessions(runDir, { from, to })  the session days the run's own calendar gives in [from, to): its recorded window,
 *                               its closed dates and the data gaps pinned in its manifest (replay/schedule.js decisionPoints).
 *                               Independent of the days the run did (it is the judge's `calendar`)
 *   PairRefusal                 Error with `.code` and `.details`; codes in CODES. Nothing is estimated: a run that cannot be read
 *                               whole is refused, with what is missing named.
 *
 * What a pair needs and checks (each a refusal): both runs finished, bound by their setup records and looks (bindRuns), neither a
 * learning run (learning-run.json: `learning` true, or no decision recorded) nor a look that hides outcomes; the same account on
 * both and in their combine records; a window the schedule allows; the arms on the same days, the run's recorded days equal to
 * the run's own calendar over the window; every trade with a recorded initial risk and none open (the R ledger, #381);
 * no row with a missing cost; each day's net the sum of its ledger rows (one ledger: the judge's reconcile holds by construction)
 * AND equal to the run's own account record's day P&L, to the cent; the regime label of a day the same on both arms; the
 * combine attempts' starts exactly the arms' days (the judge re-checks).
 *
 * Blown flags (`blownSource: 'run'`) are read from the run's own record only: its account record's closed status and its combine
 * log's ended attempts. With neither record the arm carries no blownSource, and the judge derives blows from the day nets alone.
 * Trend totals (the `report`'s trend-capture.json totals.ride) go in when both runs have them. The four-outcome counts are
 * left to the caller (a diagnostic, never read by a decision).
 */

const fs = require('fs');
const path = require('path');
const { bindRuns, defaultMc } = require('../train/ab-compare');
const { readRun } = require('../replay/store');
const { fillsOfRun, buildLedger } = require('../trading/r-ledger');
const { readInitialRisk } = require('../trading/initial-risk');
const { decisionPoints } = require('../replay/schedule');
const { validateConfig } = require('../autotrader');
const { readLog } = require('../replay/combine-run');
const { readCapture } = require('../replay/trend-capture');
const { dayRegimes } = require('../prop/trade-stream');
const { archivedBars } = require('../session/bars-archive');
const lessonDays = require('./lesson-days');
const { round4 } = require('../prop/stats');

const CODES = Object.freeze(['window', 'schedule', 'unfinished', 'unbound', 'learning-run', 'hidden-outcomes', 'account', 'days', 'ledger', 'reconcile', 'regimes', 'attempts']);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const cents = x => Math.round(x * 100);
const sum = xs => xs.reduce((a, b) => a + b, 0);

class PairRefusal extends Error {
  constructor(code, why, details = {}) {
    super(`${code}: ${why}`);
    this.name = 'PairRefusal';
    this.code = code;
    this.details = details;
  }
}
const refuse = (code, why, details) => { throw new PairRefusal(code, why, details); };

const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_err) { return null; } };

function windowOf(window) {
  if (!isObj(window) || !ISO.test(String(window.from)) || !ISO.test(String(window.to)) || !(window.from < window.to)) refuse('window', 'a window { from, to } of session dates, from before to (to exclusive)');
  return { from: window.from, to: window.to };
}

/** The run's own calendar over a window: the days it has decision points on (its config, its closed dates, its pinned data gaps). */
function replaySessions(runDir, { from, to }) {
  const dir = require('../train/ab-compare').readSide(runDir).runDir;
  const manifest = readJson(path.join(dir, 'manifest.json'));
  const raw = readJson(path.join(dir, 'autotrader.json'));
  if (!manifest || !raw) throw new PairRefusal('days', `${dir}: no manifest.json or autotrader.json: the run's calendar can't be derived`);
  const cfg = validateConfig(raw);
  const lo = Math.max(Date.parse(manifest.start), Date.parse(`${from}T00:00:00Z`));
  const hi = Math.min(Date.parse(manifest.end), Date.parse(`${to}T00:00:00Z`));
  if (!(lo < hi)) return [];
  const points = decisionPoints(cfg, { start: new Date(lo), end: new Date(hi), dataGaps: manifest.dataGaps || [] });
  return [...new Set(points.map(p => p.day))].filter(d => d >= from && d < to).sort();
}

/** The schedule's guard on the window; the refusal names what the schedule said. */
function windowGuard(window) {
  const r = lessonDays.judgeWindowsOk({ from: window.from, to: window.to });
  if (!r.ok) refuse('schedule', `the window ${window.from}..${window.to} is not a judging window (${r.why || 'the schedule refuses it'})`, { window });
}

/** The schedule's guard on each day the arms ran. */
function dayGuard(days) {
  const bad = days.filter(d => lessonDays.lessonDay(d) !== 'judge');
  if (bad.length) refuse('schedule', `${bad.length} day(s) are not judge days for the schedule (first ${bad[0]})`, { days: bad });
}

/** One side's own files, read once: its ledger, record and calendar. */
function readArm(side, label, { account, window, deps }) {
  const dir = side.runDir;
  const { manifest } = side;
  if (manifest.finished !== true) refuse('unfinished', `${label} run ${side.runId} is not finished`, { run: side.runId });
  const gate = side.gate;
  if (!gate) refuse('learning-run', `${label} run ${side.runId} has no learning decision (learning-run.json): it can't be shown not to be a learning run`, { run: side.runId });
  if (gate.learning === true) refuse('learning-run', `${label} run ${side.runId} is a learning run: a run that learns never judges`, { run: side.runId });
  if (gate.hideOutcomes === true) refuse('hidden-outcomes', `${label} run ${side.runId} hides its outcomes (a reasoning-fix look)`, { run: side.runId });
  const record = readJson(path.join(side.home, 'combine', `${account.name}.json`));
  if (record && record.account !== undefined && record.account !== account.name) refuse('account', `${label} run ${side.runId}'s account record is ${record.account}, not ${account.name}`, { run: side.runId });
  const ran = [...(manifest.daysDone || [])].sort();
  const calendar = replaySessions(dir, window);
  const days = ran.filter(d => d >= window.from && d < window.to);
  if (days.length !== ran.length) refuse('window', `${label} run ${side.runId} ran ${ran.length - days.length} day(s) outside the window ${window.from}..${window.to}: a pair is read on the runs' whole span`, { run: side.runId, outside: ran.filter(d => !days.includes(d)) });
  const unexpected = days.filter(d => !calendar.includes(d));
  const missing = calendar.filter(d => !days.includes(d));
  if (unexpected.length || missing.length) refuse('days', `${label} run ${side.runId}'s recorded days are not its calendar's sessions (${missing.length} missing${missing.length ? `, first ${missing[0]}` : ''}; ${unexpected.length} not a session${unexpected.length ? `, first ${unexpected[0]}` : ''})`, { run: side.runId, missing, unexpected });
  const ledger = buildLedger({ fills: fillsOfRun(readRun(dir).days), records: readInitialRisk(path.join(side.home, 'initial-risk.jsonl')) });
  if (ledger.invalid.length) refuse('ledger', `${label} run ${side.runId}: ${ledger.invalid.length} trade(s) with no usable recorded initial risk (${ledger.invalid[0].reason}): never estimated`, { run: side.runId, invalid: ledger.invalid });
  if (ledger.open.length) refuse('ledger', `${label} run ${side.runId}: ${ledger.open.length} round trip(s) still open`, { run: side.runId, open: ledger.open });
  const stray = [...new Set(ledger.rows.map(r => r.day).filter(d => !days.includes(d)))];
  if (stray.length) refuse('days', `${label} run ${side.runId} has trades on ${stray.length} day(s) it did not record (first ${stray[0]})`, { run: side.runId, days: stray });
  const costless = [...new Set(ledger.rows.filter(r => r.costMissing).map(r => r.day))];
  if (costless.length) refuse('reconcile', `${label} run ${side.runId}: the broker reported no cost for trades on ${costless.length} day(s) (${costless.slice(0, 3).join(', ')}): the day net would be without it, so it is not estimated`, { run: side.runId, days: costless, missing: 'costs' });
  // One ledger: a day's net is the sum of its rows; it must also be the run's own account record's day P&L, to the cent.
  const net = new Map(days.map(d => [d, round4(sum(ledger.rows.filter(r => r.day === d).map(r => r.net)))]));
  if (record && Array.isArray(record.days)) {
    const own = new Map(record.days.map(d => [d.day, d.pnl]));
    const off = days.filter(d => own.has(d) && cents(own.get(d)) !== cents(net.get(d))).map(d => ({ day: d, ledger: net.get(d), record: own.get(d) }));
    const absent = days.filter(d => !own.has(d) && net.get(d) !== 0);
    if (off.length || absent.length) refuse('reconcile', `${label} run ${side.runId}: the ledger does not reconcile with the run's own day P&L on ${[...off.map(x => x.day), ...absent].sort().slice(0, 3).join(', ')}${off.length + absent.length > 3 ? ' ...' : ''}: not estimated`, { run: side.runId, differs: off, absent });
  }
  const blownDays = new Set();
  if (record && isObj(record.snapshot) && isObj(record.snapshot.summary) && record.snapshot.summary.status === 'blown' && record.snapshot.day) blownDays.add(record.snapshot.day);
  const ended = readLog(dir).filter(x => x && x.kind === 'end' && x.outcome === 'blown' && Array.isArray(x.days) && x.days.length);
  for (const e of ended) blownDays.add([...e.days].sort().pop());
  const fromRun = Boolean(record) || fs.existsSync(path.join(dir, 'combine.jsonl'));
  const regimes = deps.regimes ? deps.regimes(dir) : regimesOf(dir);
  const capture = readCapture(dir);
  return {
    runDir: dir, days, ledger, net, record, fromRun, blownDays, regimes,
    trend: capture && isObj(capture.totals) && isObj(capture.totals.ride) ? capture.totals.ride : undefined,
  };
}

/** Day regime labels from the run's own bars archive, by the Monte Carlo's day-regime function; absent when it can't be read. */
function regimesOf(dir) { // the run's bars archive
  const raw = readJson(path.join(dir, 'autotrader.json')) || {};
  const symbol = Array.isArray(raw.symbols) ? raw.symbols[0] : null;
  const minutes = Number(raw.timeframe);
  if (!symbol || !(minutes > 0)) return new Map();
  try {
    const bars = archivedBars(dir).series(symbol, minutes);
    return bars.length ? dayRegimes(bars, minutes * 60000) : new Map();
  } catch (_err) {
    return new Map();
  }
}

function armOf(a) {
  const days = a.days.map(d => ({ day: d, net: a.net.get(d), blown: a.blownDays.has(d), ...(a.regimes.get(d) ? { regime: a.regimes.get(d) } : {}) }));
  return { days, ledger: a.ledger, ...(a.fromRun ? { blownSource: 'run' } : {}), ...(a.trend !== undefined ? { trend: a.trend } : {}) };
}

function loadPair({ baseRunDir, candRunDir, window, account, label = null, field = null, env = process.env, root = null, deps = {}, skipScheduleForPlumbing = false, skipBindingForPlumbing = false } = {}) {
  const w = windowOf(window);
  if (!skipScheduleForPlumbing) windowGuard(w);
  if (!isObj(account) || typeof account.name !== 'string' || !(Number(account.sessions) > 0)) refuse('account', 'the account profile (accounts/<name>/ACCOUNT.md) the runs were traded on');
  const bound = bindRuns(baseRunDir, candRunDir, { field, env });
  const early = bound.refusals.filter(r => /not finished/.test(r));
  if (early.length) refuse('unfinished', early.join('; '), { refusals: early });
  const base = readArm(bound.a, 'baseline', { account, window: w, deps });
  const cand = readArm(bound.b, 'candidate', { account, window: w, deps });
  if (bound.refusals.length && !skipBindingForPlumbing) refuse('unbound', `the two runs are not a pair: ${bound.refusals.join('; ')}`, { refusals: bound.refusals, differs: bound.setups.differs });
  if (bound.looks.hide && !skipBindingForPlumbing) refuse('hidden-outcomes', 'a run of the pair hides its outcomes (a reasoning-fix look)');
  if (base.record && cand.record && base.record.startDay !== cand.record.startDay) refuse('account', `the runs' account records start on ${base.record.startDay} and ${cand.record.startDay}`);
  if (base.days.join() !== cand.days.join()) refuse('days', `the two runs are not on the same days (${base.days.length} and ${cand.days.length}): paired means identical day sets`, { base: base.days, cand: cand.days });
  if (!skipScheduleForPlumbing) dayGuard(base.days);
  const differing = base.days.filter(d => (base.regimes.get(d) || null) !== (cand.regimes.get(d) || null));
  if (differing.length) refuse('regimes', `the runs label ${differing.length} day(s) with different regimes (first ${differing[0]}): one regime label per day`, { days: differing });
  const name = label || `${w.from}..${w.to}`;
  const pair = { label: name, window: w, base: armOf(base), cand: armOf(cand) };
  if (base.trend !== undefined && cand.trend === undefined) delete pair.base.trend;
  if (cand.trend !== undefined && base.trend === undefined) delete pair.cand.trend;
  if (deps.mc !== false) {
    let mc;
    try { mc = (deps.mc || defaultMc({ root, env, account: account.name }))(bound.a, bound.b); } catch (err) { refuse('attempts', `the combine attempts can't be scored (${String((err && err.message) || err).split('\n')[0]})`); }
    if (mc) {
      const every = isObj(mc.inputs) && mc.inputs.every !== undefined ? mc.inputs.every : 1;
      const want = base.days.filter((_, i) => i < base.days.length - account.sessions && i % every === 0);
      if (!isObj(mc.runs) || mc.runs.a !== bound.a.runId || mc.runs.b !== bound.b.runId) refuse('attempts', 'the combine attempts are not of these two runs (baseline first)');
      if (!Array.isArray(mc.starts) || mc.starts.length !== want.length || mc.starts.some((x, i) => !isObj(x) || x.start !== want[i])) refuse('attempts', 'the combine attempts do not start on exactly the runs\' days', { want });
      pair.mc = mc;
    }
  }
  pair.source = { base: bound.a.runId, cand: bound.b.runId, differs: bound.setups.differs, reconciled: Boolean(base.record && cand.record), calendar: 'the run\'s own (replaySessions)', ...(skipScheduleForPlumbing || skipBindingForPlumbing ? { plumbingOnly: true } : {}) };
  return pair;
}

module.exports = { loadPair, replaySessions, PairRefusal, CODES };
