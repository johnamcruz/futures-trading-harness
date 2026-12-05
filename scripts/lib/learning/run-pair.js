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
 *                               lesson-days.js judgeWindowsOk and lessonDay), and exactly the runs' own calendar span (refused otherwise)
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
 * Blown flags (`blownSource: 'run'`) are read from the run's own record only: every attempt record of the account (the running
 * <account>.json and the ended-*.json ones), their closes replayed through the account's rules, and the combine log's blown
 * attempts; a blown snapshot nothing dates is refused (blownOf). With no record and no log the arm carries no blownSource.
 * Regime labels: prop/trade-stream.js dayRegimes on the run's bars archive, only on a full history of complete days (regimesOf).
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
const { tradingDayKey } = require('../trading/clock');
const { DAY } = require('./splits');
const { archivedBars } = require('../session/bars-archive');
const lessonDays = require('./lesson-days');
const { round4 } = require('../prop/stats');
const combine = require('../trading/combine');
const { familyRoot } = require('../trading/contracts');

const CODES = Object.freeze(['window', 'schedule', 'unfinished', 'unbound', 'learning-run', 'hidden-outcomes', 'account', 'days', 'ledger', 'reconcile', 'regimes', 'blown', 'home', 'attempts']);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
/** The ISO date of a time (a string or ms). */
const dateOf = t => new Date(t).toISOString().split('T')[0];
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

/**
 * The attempt records of the account the run traded on: <account>.json (the running or last attempt) and every
 * <account>.ended-<time>.json (an earlier attempt, renamed when it ended). The account is the run's own: its setup record names the
 * profile it traded (`prop`); a run on another profile, a record of another account, a prop run with no record, or a record on a
 * run that declares no profile is refused, never read as "no record".
 */
function accountRecords(side, label, account) {
  let declared;
  try { declared = side.setup && side.setup.config && side.setup.config.prop ? JSON.parse(side.setup.config.prop) : null; } catch (_err) { declared = null; }
  const who = `${label} run ${side.runId}`;
  if (declared !== null && declared !== account.name) refuse('account', `${who} traded the account profile ${declared}, not ${account.name}`, { run: side.runId, declared });
  // The attempt records and the initial-risk records are the HOME's, not the run's: a home that holds more than one run can't show whose they are.
  let runsHere;
  try { runsHere = fs.readdirSync(path.join(side.home, 'replay')).filter(n => fs.existsSync(path.join(side.home, 'replay', n, 'manifest.json'))); } catch (_err) { runsHere = []; }
  if (runsHere.length > 1) refuse('home', `${who}: its home holds ${runsHere.length} runs (${runsHere.join(', ')}); its attempt and initial-risk records are the home's, so they can't be shown to be this run's: one run, one home`, { run: side.runId, runs: runsHere });
  const dir = path.join(side.home, 'combine');
  let names;
  try { names = fs.readdirSync(dir).filter(n => /\.json$/i.test(n)); } catch (_err) { names = []; }
  const mine = n => n === `${account.name}.json` || (n.startsWith(`${account.name}.ended-`) && n.endsWith('.json'));
  const other = names.filter(n => !mine(n));
  if (other.length) refuse('account', `${who} has an attempt record of another account (combine/${other[0]}), not ${account.name}`, { run: side.runId, files: other });
  const records = names.filter(mine).sort().map(n => {
    const rec = readJson(path.join(dir, n));
    if (isObj(rec) && rec.runId !== undefined && rec.runId !== side.runId) refuse('home', `${who}: combine/${n} belongs to run ${rec.runId}`, { run: side.runId, file: n });
    if (!isObj(rec) || (rec.account !== undefined && rec.account !== account.name)) refuse('account', `${who}: combine/${n} is not ${account.name}'s attempt record`, { run: side.runId, file: n });
    return rec;
  });
  if (declared === null && records.length) refuse('account', `${who} declares no account profile but has an attempt record (combine/${names.filter(mine)[0]})`, { run: side.runId });
  if (declared !== null && !records.length) refuse('account', `${who} traded ${declared} but has no attempt record (combine/${account.name}.json): its day P&L and blows can't be read from the run`, { run: side.runId });
  return records;
}

/**
 * The days the run's own records show blown: each attempt record's closes replayed through the account's rules (the first close
 * the rules end), an attempt the combine log ended as blown (its last day), and a record whose closed snapshot says blown, which
 * must be dated by its closes or the log: its last snapshot's day is not the blow day. An intraday blow the prop record never
 * closed (no close shows it, no log says it) is not in the run's record, so it is refused here, never guessed.
 */
function blownOf(records, log, account, label, run) {
  const out = new Set();
  const logged = log.filter(x => x && x.kind === 'end' && x.outcome === 'blown' && Array.isArray(x.days) && x.days.length);
  for (const rec of records) {
    const closes = Array.isArray(rec.days) ? rec.days : [];
    let s = combine.start(account);
    let found = null;
    for (const d of closes) {
      s = combine.applyClose(s, d.pnl);
      if (s.status === 'blown') { found = d.day; break; }
      s = combine.endDayLive(s); // the live rule: no timeout at `sessions` (prop-state.js stateFrom)
      if (s.status !== 'active') break;
    }
    if (found) out.add(found);
    const snap = isObj(rec.snapshot) && isObj(rec.snapshot.summary) ? rec.snapshot.summary.status : null;
    if (snap === 'blown' && !found) {
      // Dated by an ended-as-blown attempt of the log whose days are this record's own days, else refused.
      const own = new Set(closes.map(d => d.day));
      const mine = logged.filter(e => e.days.every(d => own.has(d)));
      if (!mine.length) refuse('blown', `${label} run ${run}: an attempt record says blown but no close of it shows the blow and no ended attempt of the combine log lies within its days: the blow day can't be dated (an intraday blow the record never closed is not shown by it)`, { run });
    }
  }
  for (const e of logged) out.add([...e.days].sort().pop());
  return out;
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
  const records = accountRecords(side, label, account);
  const ran = [...(manifest.daysDone || [])].sort();
  const span = replaySessions(dir, { from: dateOf(manifest.start), to: dateOf(manifest.end) });
  const afterSpan = span.length ? dateOf(Date.parse(span[span.length - 1]) + DAY) : '?';
  if (!span.length || window.from !== span[0] || window.to !== afterSpan) refuse('window', `${label} run ${side.runId}'s own calendar runs ${span[0]}..${afterSpan}, not the window ${window.from}..${window.to}: a pair is read on the runs' whole span, which is what the attempts cover`, { run: side.runId, span: [span[0], span[span.length - 1]] });
  const calendar = span;
  const days = ran.filter(d => d >= window.from && d < window.to);
  if (days.length !== ran.length) refuse('window', `${label} run ${side.runId} ran ${ran.length - days.length} day(s) outside the window ${window.from}..${window.to}: a pair is read on the runs' whole span`, { run: side.runId, outside: ran.filter(d => !days.includes(d)) });
  const unexpected = days.filter(d => !calendar.includes(d));
  const missing = calendar.filter(d => !days.includes(d));
  const stepped = fs.existsSync(path.join(dir, 'combine.jsonl'));
  if (unexpected.length || missing.length) refuse('days', `${label} run ${side.runId}'s recorded days are not its calendar's sessions (${missing.length} missing${missing.length ? `, first ${missing[0]}` : ''}; ${unexpected.length} not a session${unexpected.length ? `, first ${unexpected[0]}` : ''})${stepped && missing.length ? ': a continuous-combine run steps only its attempts\' days, so it has no full-window ledger to pair' : ''}`, { run: side.runId, missing, unexpected, combineRun: stepped });
  const ledger = buildLedger({ fills: fillsOfRun(readRun(dir).days), records: readInitialRisk(path.join(side.home, 'initial-risk.jsonl')) });
  if (ledger.invalid.length) refuse('ledger', `${label} run ${side.runId}: ${ledger.invalid.length} trade(s) with no usable recorded initial risk (${ledger.invalid[0].reason}): never estimated`, { run: side.runId, invalid: ledger.invalid });
  if (ledger.open.length) refuse('ledger', `${label} run ${side.runId}: ${ledger.open.length} round trip(s) still open`, { run: side.runId, open: ledger.open });
  const stray = [...new Set(ledger.rows.map(r => r.day).filter(d => !days.includes(d)))];
  if (stray.length) refuse('days', `${label} run ${side.runId} has trades on ${stray.length} day(s) it did not record (first ${stray[0]})`, { run: side.runId, days: stray });
  const costless = [...new Set(ledger.rows.filter(r => r.costMissing).map(r => r.day))];
  if (costless.length) refuse('reconcile', `${label} run ${side.runId}: the broker reported no cost for trades on ${costless.length} day(s) (first ${costless[0]}): the day net would be without it, so it is not estimated`, { run: side.runId, days: costless, missing: 'costs' });
  // One ledger: a day's net is the sum of its rows; it must also be the run's own account record's day P&L, to the cent.
  const net = new Map(days.map(d => [d, round4(sum(ledger.rows.filter(r => r.day === d).map(r => r.net)))]));
  const own = new Map();
  for (const rec of records) for (const d of Array.isArray(rec.days) ? rec.days : []) own.set(d.day, round4((own.get(d.day) || 0) + d.pnl));
  const reconciled = records.length > 0;
  if (reconciled) {
    const off = days.filter(d => own.has(d) && cents(own.get(d)) !== cents(net.get(d))).map(d => ({ day: d, ledger: net.get(d), record: own.get(d) }));
    const absent = days.filter(d => !own.has(d) && net.get(d) !== 0);
    if (off.length || absent.length) refuse('reconcile', `${label} run ${side.runId}: the ledger does not reconcile with the run's own day P&L on ${off.length + absent.length} day(s), first ${[...off.map(x => x.day), ...absent].sort()[0]}: not estimated`, { run: side.runId, differs: off, absent });
  }
  const blownDays = blownOf(records, readLog(dir), account, label, side.runId);
  const fromRun = reconciled || fs.existsSync(path.join(dir, 'combine.jsonl'));
  const regimes = deps.regimes ? deps.regimes(dir) : regimesOf(dir, label, side.runId);
  const capture = readCapture(dir);
  return {
    runDir: dir, days, ledger, net, records, reconciled, fromRun, blownDays, regimes,
    trend: capture && isObj(capture.totals) && isObj(capture.totals.ride) ? capture.totals.ride : undefined,
  };
}

/**
 * Day regime labels from the run's own bars archive, by the Monte Carlo's day-regime function (prop/trade-stream.js dayRegimes: a
 * day's range against its earlier days'), on the first symbol's root as the model stream reads it (model-stream.js). A day is
 * labelled only when the label read a full history of earlier COMPLETE days (a day with fewer bars than the archive's median day is
 * partial: left out of the history and never labelled); any other day has no label (unknown). An archive that can't be read is a
 * refusal. No archive, no bars: no labels.
 */
function regimesOf(dir, label, run) {
  const raw = readJson(path.join(dir, 'autotrader.json')) || {};
  const symbols = Array.isArray(raw.symbols) ? raw.symbols : [];
  const root = symbols[0] ? familyRoot(symbols[0]) : null;
  const minutes = Number(raw.timeframe);
  if (!root || !(minutes > 0)) return new Map();
  const archive = archivedBars(dir);
  const bad = Object.entries(archive.errors);
  if (bad.length) refuse('regimes', `${label} run ${run}: its bars archive can't be read (${bad[0][1]}): the day regimes would be partial`, { run, errors: archive.errors });
  const byMs = new Map();
  for (const sym of new Set([...symbols.filter(x => familyRoot(x) === root), root])) for (const b of archive.series(sym, minutes)) if (!byMs.has(b.ms)) byMs.set(b.ms, b);
  const bars = [...byMs.values()].sort((a, b) => a.ms - b.ms);
  // The bar length is the smallest gap between consecutive bars of the series (no unit literal; a series of one bar has none).
  const gaps = bars.slice(1).map((b, i) => b.ms - bars[i].ms).filter(g => g > 0);
  if (!gaps.length) return new Map();
  const tfMs = Math.min(...gaps);
  const counts = new Map();
  for (const b of bars) { const k = tradingDayKey(new Date(b.ms + tfMs)); counts.set(k, (counts.get(k) || 0) + 1); }
  const sorted = [...counts.values()].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const complete = new Set([...counts].filter(([, n]) => n >= median).map(([k]) => k));
  const all = dayRegimes(bars.filter(b => complete.has(tradingDayKey(new Date(b.ms + tfMs)))), tfMs);
  const top = Math.max(...all.depth.values());
  // The lookback is the depth the history saturates at: reached by two days at least, else the history was too short to tell.
  const full = [...all.depth.values()].filter(d => d === top).length > 1;
  return new Map(full ? [...all].filter(([k]) => all.depth.get(k) === top) : []);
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
  const startOf = a => a.records.map(r => r.startDay).sort()[0];
  if (base.records.length && cand.records.length && startOf(base) !== startOf(cand)) refuse('account', `the runs' account records start on ${startOf(base)} and ${startOf(cand)}`);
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
  pair.source = { base: bound.a.runId, cand: bound.b.runId, differs: bound.setups.differs, reconciled: base.reconciled && cand.reconciled, calendar: 'the run\'s own (replaySessions)', ...(skipScheduleForPlumbing || skipBindingForPlumbing ? { plumbingOnly: true } : {}) };
  return pair;
}

module.exports = { loadPair, replaySessions, PairRefusal, CODES };
