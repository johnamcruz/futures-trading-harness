'use strict';

/**
 * The objective-first judge of a candidate change (a lesson set, a skill edit, a policy variant): its acceptance
 * function. The objective is passing a combine by a profitable read (docs/TRAINING.md, "Judging a lesson on the
 * combine first"), so the judge reads, in this order, and a later measure never rescues an earlier one:
 *
 *   (a) hard vetoes: a blow added on the candidate's side (its blown flags or the account's rules over its day nets,
 *       combine.js, and the paired attempts' own), and each day it blows that the baseline did not (`newBlownDays`);
 *       risk raised: on a matched entry a larger size or initial risk, an entry the baseline did not take larger than
 *       the baseline's largest, a day whose summed initial risk or whose trade count exceeds the baseline's worst day
 *       (so splitting or adding trades is no free exposure). A change of what the model reads and decides never
 *       changes a size, a stop, a trail or a target. Trading a day or side the baseline sat out is allowed inside
 *       those bounds;
 *   (b) the paired combine attempts (pass rate, days to pass), through the keep rule (train/model-verifier.js decide,
 *       over prop/model-score.js pairRuns' results), with the attempt count; the attempts must be on the arms' exact days;
 *   (c) net $ (the candidate's total must not be below the baseline's: a point estimate, no interval to hide behind)
 *       and the deepest drawdown (at most lessonAcceptance.maxDrawdownWorsePctOfMll of the account's max loss worse);
 *   (d) the leading read measures (trends caught, share of their R kept, chop entries; replay/trend-ride.js totals):
 *       two or more worsened reject, one is a named cap, a gain alone is "leading only";
 *   (e) the four-outcome counts: diagnostics, reported, never decisive.
 *
 * Input: PAIRS of the two arms on the SAME full-day window. Fail closed (the whole comparison is refused, with
 * reasons): unpaired, differing, duplicate or missing days (every session of the data calendar in [from, to) must be in
 * both arms); a day net the arm's ledger rows do not sum to; a duplicate trade key; a trade with no recorded initial
 * risk (INVALID, #381: never estimated); an unfinished round trip; a window or day the schedule's judge guard refuses;
 * an attempts result on other days; an out-of-sample result with no verifiable look; any unreadable field. Pure: no
 * file, clock or network; everything with a source of truth outside the module is an injected adapter.
 *
 * The claims ladder (every threshold is config, read through tunables.js: training.json `screen`, `keepRule`, `lessonAcceptance`):
 *   none                  too few paired sessions (training.screen.minPairs), a veto, a harm, or a refusal: no claim
 *   no-harm-screen        no harm seen on at least that many sessions; may be shown in practice-train runs marked
 *                         `screened`, never in a judging run or live. Also the cap for: schedule provenance unavailable,
 *                         touched status unknown or the untouched subset too small, prior judgment count unknown, one
 *                         worsened leading measure, a thin or one-sided breadth
 *   improves              every window is a full-day window of at least (keepRule.minBlocks + 1) x the account's
 *                         sessions, the keep rule keeps the candidate on the attempts, no judged regime, side or
 *                         untouched subset is worse, and the total is up
 *   promotable-evidence   improves, and the candidate's out-of-sample result (`oos`) passes the FROZEN promotion gate
 *                         (prop/promotion.js gateFailures; imported, never restated or relaxed here). `oos` must carry
 *                         a `lookId` found in `looks` (the look ledger's lines, learning/looks.js) as a sealed look
 *
 *   accept({ pairs, account, lessons, calendar, priorJudgments, lessonDays, oos, looks })
 *       { accepted, tier, reasons, measures, byRegime, bySide, byTouched, newBlownDays, fixedBlownDays, priorJudgments, coverage }
 *     pairs   [{ label, window: { from, to }, base, cand, mc? }]; an arm is { days: [{ day, net, blown, regime? }],
 *             ledger: { rows, invalid, open } (trading/r-ledger.js buildLedger; every day's row nets sum to its day net),
 *             trend?: replay/trend-ride.js summarize's totals, fourOutcomes?: read-audit's class counts, window? };
 *             mc: pairRuns(base, cand)'s result (A the baseline, B the candidate), its starts on the arms' own days
 *     account the account's profile (trading/accounts.js)
 *     lessons the schedule adapter (PR 3's learning/lesson-days.js): { judgeWindowsOk({from,to}) -> { ok, why },
 *             touchedDays({from,to},{strength}) -> [{ day, sources }], lessonDay(day) -> 'learn'|'judge'|'never' }. The window,
 *             the touched days and each day's use come only from it: `touched` and `reserved` are NOT inputs (refused).
 *             Absent: main's assertUse('lessons') guards the window and the verdict says "schedule provenance unavailable"
 *     calendar (from, to) -> [session days] (the data calendar; default the exchange calendar, prop/splits.js hasSession)
 *     priorJudgments  how many earlier judgments these windows had (PR 5 supplies it from a ledger and caps the rounds);
 *             unknown caps at no-harm-screen; every verdict is conditional on it
 *     lessonDays  the days the candidate's lessons were found on (array or Set of ISO dates): a judged day among them refuses
 *     byTouched { touched, untouched }: sessions, blows, net, effect per subset, as relative differences only (touched days
 *             make the baseline's levels in-sample); a blow added on the untouched days or raised risk in either subset
 *             rejects; improves needs a judged untouched subset (screen.minPairs) with no negative effect
 *     byRegime / bySide: per bucket { sessions, status judged|insufficient, blows, newBlownDays, fixedBlownDays, riskRaised,
 *             net, effect }. A blow or raised risk in ANY bucket rejects. A bucket under screen.minPairs is insufficient
 *             (reported, never a pass). improves needs the gain in lessonAcceptance.minHelpedRegimes judged regimes and both sides
 *   verdictText(verdict)         the report lines (scripts/lesson-accept.js prints them)
 *   TIERS, thresholds(account)   the ladder; the config numbers it reads
 */

const { assertUse, SEALED } = require('./splits');
const { hasSession } = require('../prop/splits');
const { training } = require('../tunables');
const { gateFailures } = require('../prop/promotion');
const { decide } = require('../train/model-verifier');
const { round4 } = require('../prop/stats');
const combine = require('../trading/combine');

const TIERS = Object.freeze(['none', 'no-harm-screen', 'improves', 'promotable-evidence']);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const num = x => typeof x === 'number' && Number.isFinite(x);
const sum = xs => xs.reduce((a, b) => a + b, 0);
const UNKNOWN = 'unknown';
const SIDES = Object.freeze(['long', 'short']);
const regimeOf = d => (typeof d.regime === 'string' && d.regime ? d.regime : UNKNOWN);
const plural = (n, one, many) => (n === 1 ? one : many);

class Refusal extends Error {}
const refuse = why => { throw new Refusal(why); };

const thresholds = account => {
  const t = training();
  return { screenMinSessions: t.screen.minPairs, fullDaySessions: (t.keepRule.minBlocks + 1) * Number(account && account.sessions), maxDrawdownWorsePctOfMll: t.lessonAcceptance.maxDrawdownWorsePctOfMll, minWorsenedToReject: t.lessonAcceptance.minWorsenedToReject };
};

function accountOf(account) {
  const pos = x => num(x) && x > 0;
  if (!isObj(account) || !pos(account.max_loss) || !Number.isInteger(account.sessions) || !(account.sessions > 0) || !pos(account.starting_balance) || !pos(account.profit_target)) {
    refuse('the account profile has no max_loss, sessions, starting_balance and profit_target (read from its account file): the drawdown, the floor and the full-day window can\'t be judged');
  }
  return account;
}

/** Days validated: [{ day, net, blown }], ISO and unique, a net that is a number, a blown flag that is a boolean. */
function daysOf(arm, who) {
  const days = arm && arm.days;
  if (!Array.isArray(days) || !days.length) refuse(`${who}: no session days`);
  const seen = new Set();
  for (const d of days) {
    if (!isObj(d) || !ISO.test(String(d.day)) || !num(d.net) || typeof d.blown !== 'boolean') refuse(`${who}: a session day without a date, a numeric net $ or a blown flag (${JSON.stringify(d)})`);
    if (seen.has(d.day)) refuse(`${who}: duplicate day ${d.day}`);
    seen.add(d.day);
  }
  return [...days].sort((a, b) => (a.day < b.day ? -1 : 1));
}

/** ISO dates from an array or Set (a lessons store's days, an adapter's list), else a refusal naming `what`. */
function dateList(x, what) {
  const list = x instanceof Set ? [...x] : x;
  if (!Array.isArray(list) || list.some(d => typeof d !== 'string' || !ISO.test(d))) refuse(`${what}: an array or Set of valid session dates (YYYY-MM-DD)`);
  return list;
}

/** The exchange calendar's sessions in [from, to): the data calendar's default. */
function exchangeSessions(from, to) {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t < Date.parse(`${to}T00:00:00Z`); t += Date.parse('1970-01-02T00:00:00Z')) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (hasSession(d)) out.push(d);
  }
  return out;
}

/** The window the schedule's judge guard allows (the adapter's judgeWindowsOk; else main's assertUse('lessons')). */
function windowChecks(window, lessons) {
  if (!isObj(window) || !ISO.test(String(window.from)) || !ISO.test(String(window.to)) || !(window.from < window.to)) refuse('no window [from, to) of session dates');
  if (lessons) {
    const r = lessons.judgeWindowsOk({ from: window.from, to: window.to });
    if (!isObj(r) || typeof r.ok !== 'boolean') refuse(`the schedule adapter gave no verdict on the window ${window.from}..${window.to}`);
    if (!r.ok) refuse(`the window ${window.from}..${window.to} is not a judging window (${r.why || 'the schedule refuses it'})`);
    return;
  }
  try { assertUse('lessons', window.from, window.to); } catch (err) { refuse(`the window ${window.from}..${window.to}: ${err.message}`); }
}

const keyOf = r => `${r.day}|${r.side}|${r.contractId ?? ''}|${r.entryAt}`;
const maxOf = (rows, k) => rows.reduce((m, r) => Math.max(m, r[k]), 0);

/** A side's ledger: valid rows only, no repeated key, each day's rows summing to its day net; else a refusal (never estimated). */
function ledgerOf(arm, who, days) {
  const l = arm && arm.ledger;
  if (!isObj(l) || !Array.isArray(l.rows) || !Array.isArray(l.invalid) || !Array.isArray(l.open)) refuse(`${who}: no R ledger (rows, invalid, open): the initial risk of every trade is needed`);
  if (l.invalid.length) refuse(`${who}: ${l.invalid.length} trade(s) with no recorded initial risk (${l.invalid[0].reason || 'invalid'}): never estimated, so nothing is judged`);
  if (l.open.length) refuse(`${who}: ${l.open.length} round trip(s) still open: the run is unfinished`);
  const dayset = new Set(days.map(d => d.day));
  const seen = new Set();
  for (const r of l.rows) {
    const ok = isObj(r) && ISO.test(String(r.day)) && dayset.has(r.day) && typeof r.entryAt === 'string' && typeof r.side === 'string' && num(r.net)
      && Number.isInteger(r.size) && r.size > 0 && num(r.riskPerContract) && r.riskPerContract > 0 && num(r.risk) && r.risk > 0;
    if (!ok) refuse(`${who}: a trade with no usable initial risk, size, net or day inside the window (${JSON.stringify(r)}): never estimated`);
    if (seen.has(keyOf(r))) refuse(`${who}: a duplicate entry (${keyOf(r)}): one trade, one row`);
    seen.add(keyOf(r));
  }
  for (const d of days) {
    const rows = round4(sum(l.rows.filter(r => r.day === d.day).map(r => r.net)));
    if (rows !== round4(d.net)) refuse(`${who}: the ledger does not reconcile with the day net on ${d.day} (its rows sum to ${rows}, the day to ${round4(d.net)})`);
  }
  return l.rows;
}

/**
 * The candidate's risk against the baseline's. Per matched entry (the same day, side, contract and entry time): a larger
 * size, or a larger initial risk. An entry the baseline did not take: no larger a size or initial risk than the baseline's
 * largest. Per day: the candidate's summed initial risk and its trade count no more than the baseline's worst day (the
 * exposure bound). Trading a day or side the baseline sat out is allowed inside them; a baseline with no trade at all
 * bounds nothing, so any candidate trade is refused. `raised` lists the matched raises alone (what a bucket counts, once each).
 */
function riskCheck(base, cand) {
  const by = new Map(base.map(r => [keyOf(r), r]));
  const raised = [];
  const bad = [];
  let matched = 0;
  const extra = [];
  for (const r of cand) {
    const b = by.get(keyOf(r));
    if (!b) { extra.push(r); continue; }
    matched += 1;
    let why = null;
    if (r.size > b.size) why = `size ${r.size} against the baseline's ${b.size}`;
    else if (r.riskPerContract > b.riskPerContract || r.risk > b.risk) why = `initial risk $${r.risk} ($${r.riskPerContract} a contract) against the baseline's $${b.risk} ($${b.riskPerContract})`;
    if (why) { raised.push({ day: r.day, side: r.side }); bad.push(`risk raised on matched entry ${r.day} ${r.side} ${r.entryAt}: ${why}`); }
  }
  const largest = { size: maxOf(base, 'size'), riskPerContract: maxOf(base, 'riskPerContract'), risk: maxOf(base, 'risk') };
  const perDay = rows => { const m = new Map(); for (const r of rows) { const x = m.get(r.day) || { risk: 0, n: 0 }; x.risk += r.risk; x.n += 1; m.set(r.day, x); } return m; };
  const bd = perDay(base);
  const cd = perDay(cand);
  const worst = { risk: Math.max(0, ...[...bd.values()].map(x => x.risk)), n: Math.max(0, ...[...bd.values()].map(x => x.n)) };
  if (!base.length && cand.length) bad.push(`the baseline took no trade, so the candidate's ${cand.length} entr${plural(cand.length, 'y has', 'ies have')} no size, initial risk or day to be held to: nothing bounds them`);
  else {
    for (const r of extra) {
      const over = ['size', 'riskPerContract', 'risk'].filter(k => r[k] > largest[k]);
      if (over.length) bad.push(`an entry the baseline did not take (${r.day} ${r.side} ${r.entryAt}) has a ${over.join(' and ')} larger than the baseline's largest (size ${largest.size}, initial risk $${largest.risk})`);
    }
    const dayRisk = [...cd.entries()].find(([, x]) => round4(x.risk) > round4(worst.risk));
    if (dayRisk) bad.push(`risk raised: a day's initial risk $${round4(dayRisk[1].risk)} (${dayRisk[0]}) against the baseline's worst day $${round4(worst.risk)}`);
    const dayN = [...cd.entries()].find(([, x]) => x.n > worst.n);
    if (dayN) bad.push(`risk raised: ${dayN[1].n} trades a day against the baseline's busiest day of ${worst.n} (first on ${dayN[0]})`);
  }
  return { bad, raised, measures: { matched, extra: extra.length, base: { trades: base.length, ...largest, worstDayRisk: round4(worst.risk), busiestDay: worst.n }, cand: { trades: cand.length, size: maxOf(cand, 'size'), riskPerContract: maxOf(cand, 'riskPerContract'), risk: maxOf(cand, 'risk') } } };
}

/**
 * The days the account's own rules count as blown over a side's day nets in order (trading/combine.js, the one rule
 * engine: the trailing floor at each close; a fresh attempt after a blow, a pass or a timeout), with the side's own
 * blown flags. A closing view: an intraday touch is the attempts' own (pairRuns).
 */
function blownDays(days, account) {
  let s = combine.start(account);
  const out = new Set(days.filter(d => d.blown).map(d => d.day));
  for (const d of days) {
    s = combine.applyClose(s, d.net);
    if (s.status === 'blown') { out.add(d.day); s = combine.start(account); continue; }
    s = combine.endDay(s);
    if (s.status !== 'active') s = combine.start(account);
  }
  return out;
}
const minus = (a, b) => [...a].filter(d => !b.has(d)).sort();

/**
 * A bucket table over the paired days: sessions, blows of each arm, the days only the candidate / only the baseline blew,
 * risk raised on matched entries (each once), net $ of each arm and the effect (candidate minus baseline). `pick(day, rows)`
 * says which bucket(s) a day (and, for a side, its rows' sides) belongs to. Under screen.minPairs sessions: insufficient.
 */
function tableOf(read, account, buckets) {
  const min = training().screen.minPairs;
  const out = new Map();
  const slot = k => { if (!out.has(k)) out.set(k, { sessions: 0, bb: new Set(), cb: new Set(), riskRaised: 0, net: { base: 0, cand: 0 } }); return out.get(k); };
  for (const r of read) {
    const bb = blownDays(r.bd, account);
    const cb = blownDays(r.cd, account);
    const check = riskCheck(r.brows, r.crows);
    r.bd.forEach((d, i) => {
      for (const k of buckets.ofDay(d, r)) {
        const x = slot(k);
        x.sessions += 1;
        if (bb.has(d.day)) x.bb.add(d.day);
        if (cb.has(d.day)) x.cb.add(d.day);
        x.net.base += buckets.netOf(k, d, r, 'b');
        x.net.cand += buckets.netOf(k, r.cd[i], r, 'c');
      }
    });
    for (const m of check.raised) for (const k of buckets.ofRaise(m, r)) slot(k).riskRaised += 1;
  }
  return Object.fromEntries([...out.keys()].sort().map(k => {
    const x = out.get(k);
    const net = { base: round4(x.net.base), cand: round4(x.net.cand) };
    return [k, {
      sessions: x.sessions, status: x.sessions >= min ? 'judged' : 'insufficient', minSessions: min,
      blows: { base: x.bb.size, cand: x.cb.size }, newBlownDays: minus(x.cb, x.bb), fixedBlownDays: minus(x.bb, x.cb), riskRaised: x.riskRaised, net, effect: round4(net.cand - net.base),
    }];
  }));
}

const regimeBuckets = {
  ofDay: d => [regimeOf(d)], netOf: (_k, d) => d.net,
  ofRaise: (m, r) => [regimeOf(r.bd.find(d => d.day === m.day))],
};
const sideBuckets = {
  // a side's sessions: the days either arm traded it; its net the rows' on that side
  ofDay: (d, r) => SIDES.filter(side => [...r.brows, ...r.crows].some(x => x.day === d.day && x.side === side)),
  netOf: (k, d, r, which) => sum((which === 'b' ? r.brows : r.crows).filter(x => x.day === d.day && x.side === k).map(x => x.net)),
  ofRaise: m => [m.side],
};
const touchedBuckets = set => ({
  ofDay: d => [set.has(d.day) ? 'touched' : 'untouched'], netOf: (_k, d) => d.net,
  ofRaise: m => [set.has(m.day) ? 'touched' : 'untouched'],
});
const tablesOf = (read, account) => ({ byRegime: tableOf(read, account, regimeBuckets), bySide: tableOf(read, account, sideBuckets) });
function touchedTables(read, account, set) {
  const t = tableOf(read, account, touchedBuckets(set));
  const empty = { sessions: 0, status: 'insufficient', minSessions: training().screen.minPairs, blows: { base: 0, cand: 0 }, newBlownDays: [], fixedBlownDays: [], riskRaised: 0, net: { base: 0, cand: 0 }, effect: 0 };
  return { touched: t.touched || empty, untouched: t.untouched || empty };
}

/** The deepest fall of the running net $ from its peak, in day order. */
function drawdownOf(days) {
  let bal = 0;
  let peak = 0;
  let dd = 0;
  for (const d of days) { bal += d.net; peak = Math.max(peak, bal); dd = Math.max(dd, peak - bal); }
  return round4(dd);
}

/** A trend totals block (replay/trend-ride.js summarize): the counts the leading measures read, or a refusal. */
function trendOf(t, who) {
  if (t === undefined) return null;
  const e = isObj(t) && isObj(t.entries) ? t.entries : null;
  const kind = k => (e && isObj(e[k]) && num(e[k].n) && num(e[k].r) ? e[k] : null);
  if (!isObj(t) || !num(t.legs) || !num(t.caught) || !num(t.rCaught) || !num(t.rAvailable) || !kind('counter') || !kind('none')) refuse(`${who}: trend totals without legs, caught, rCaught, rAvailable and the counter and none entries`);
  return { legs: t.legs, caught: t.caught, rCaught: t.rCaught, rAvailable: t.rAvailable, shareKept: t.rAvailable > 0 ? round4(t.rCaught / t.rAvailable) : null, chop: { n: e.counter.n + e.none.n, r: round4(e.counter.r + e.none.r) } };
}

/** The leading read measures: which of trends caught, share kept and chop entries worsened (judged on at least screen.minPairs legs). */
function leadingOf(pairs) {
  const t = training();
  const has = pairs.filter(p => p.base.trend !== undefined || p.cand.trend !== undefined);
  if (!has.length) return { measures: null, worsened: [] };
  const base = [];
  const cand = [];
  for (const p of has) {
    const b = trendOf(p.base.trend, `${p.label} baseline`);
    const c = trendOf(p.cand.trend, `${p.label} candidate`);
    if (!b || !c) refuse(`${p.label}: trend totals on one side only: the leading measures need both`);
    if (b.legs !== c.legs) refuse(`${p.label}: the two sides hold different legs (${b.legs} and ${c.legs}): not paired`);
    base.push(b); cand.push(c);
  }
  const tot = side => ({ legs: sum(side.map(x => x.legs)), caught: sum(side.map(x => x.caught)), rCaught: round4(sum(side.map(x => x.rCaught))), rAvailable: round4(sum(side.map(x => x.rAvailable))), chop: { n: sum(side.map(x => x.chop.n)), r: round4(sum(side.map(x => x.chop.r))) } });
  const b = tot(base);
  const c = tot(cand);
  const kept = x => (x.rAvailable > 0 ? round4(x.rCaught / x.rAvailable) : null);
  const judged = b.legs >= t.screen.minPairs;
  const worsened = [];
  if (judged) {
    if (c.caught < b.caught) worsened.push(`trends caught ${b.caught} to ${c.caught}`);
    if (kept(c) !== null && kept(b) !== null && kept(c) < kept(b)) worsened.push(`share kept ${kept(b)} to ${kept(c)}`);
    if (c.chop.n > b.chop.n || c.chop.r < b.chop.r) worsened.push(`chop entries ${b.chop.n} to ${c.chop.n}${c.chop.r < b.chop.r ? ` (cost ${b.chop.r} to ${c.chop.r})` : ''}`);
  }
  const gain = judged && !worsened.length && (c.caught > b.caught || kept(c) > kept(b) || c.chop.n < b.chop.n);
  return {
    worsened,
    measures: {
      judged, legs: b.legs, trendsCaught: { base: b.caught, cand: c.caught }, shareKept: { base: kept(b), cand: kept(c) },
      chopEntries: { base: b.chop.n, cand: c.chop.n }, chopR: { base: b.chop.r, cand: c.chop.r }, worsened, gain: Boolean(gain), leadingOnly: false,
    },
  };
}

function fourOf(pairs) {
  const keys = ['misread', 'acted-wrong', 'market-turned', 'acted-right']; // learning/read-audit.js CLASSES
  const has = pairs.filter(p => isObj(p.base.fourOutcomes) && isObj(p.cand.fourOutcomes));
  if (!has.length) return null;
  const tot = side => Object.fromEntries(keys.map(k => [k, sum(has.map(p => (num(p[side].fourOutcomes[k]) ? p[side].fourOutcomes[k] : 0)))]));
  return { base: tot('base'), cand: tot('cand'), diagnosticOnly: true };
}

/** The attempts' result (pairRuns) read against the arms: its starts are the arms' own days, one every `every`, each with a full attempt behind it. */
function mcChecks(label, m, days, account) {
  if (!isObj(m) || !isObj(m.blows) || !isObj(m.inputs) || !Array.isArray(m.starts) || !isObj(m.diff)) refuse(`${label}: the combine attempts (pairRuns' result) are unreadable`);
  if (m.inputs.days !== days.length) refuse(`${label}: the attempts cover ${m.inputs.days} day(s), the arms ${days.length}: not the same days`);
  if (m.inputs.sessions !== account.sessions) refuse(`${label}: the attempts are ${m.inputs.sessions} sessions long, the account's ${account.sessions}: not the account's combine`);
  const every = m.inputs.every === undefined ? 1 : m.inputs.every;
  if (!Number.isInteger(every) || every < 1) refuse(`${label}: the attempts' start spacing is not a whole number of days`);
  const expected = days.filter((_, i) => i < days.length - account.sessions && i % every === 0);
  if (m.starts.length !== expected.length || m.starts.some((x, i) => !isObj(x) || x.start !== expected[i])) refuse(`${label}: the attempts' start days are not the arms' days (expected ${expected.length} start(s) from ${expected[0] || 'none'}, got ${m.starts.length}): not derived from these runs`);
}

/** One pair, validated; its days, rows and paired figures. */
function readPair(p, account, lessons, lessonDays, calendar) {
  const label = isObj(p) && p.label ? String(p.label) : 'window';
  if (!isObj(p) || !isObj(p.base) || !isObj(p.cand)) refuse(`${label}: a pair has a baseline arm and a candidate arm`);
  windowChecks(p.window, lessons);
  for (const side of ['base', 'cand']) if (p[side].window !== undefined && JSON.stringify(p[side].window) !== JSON.stringify(p.window)) refuse(`${label}: the ${side === 'base' ? 'baseline' : 'candidate'}'s window is not the pair's window: one window definition`);
  const bd = daysOf(p.base, `${label} baseline`);
  const cd = daysOf(p.cand, `${label} candidate`);
  if (bd.length !== cd.length || bd.some((d, i) => d.day !== cd[i].day)) refuse(`${label}: the two sides are not on the same days (${bd.length} and ${cd.length} session days): paired means identical day sets`);
  if (bd.some(d => !(d.day >= p.window.from && d.day < p.window.to))) refuse(`${label}: a session day outside the window ${p.window.from}..${p.window.to}`);
  const cal = dateList(calendar(p.window.from, p.window.to), 'calendar');
  const have = new Set(bd.map(d => d.day));
  const onCal = new Set(cal);
  const extra = bd.filter(d => !onCal.has(d.day)).map(d => d.day);
  if (extra.length) refuse(`${label}: calendar: ${extra[0]} is not a session on the data calendar`);
  const missing = cal.filter(d => !have.has(d) && d >= p.window.from && d < p.window.to);
  if (missing.length) refuse(`${label}: calendar: ${missing.length} session(s) in the window are missing from the arms (first ${missing[0]}): a skipped day could hide a blow`);
  if (bd.some((d, i) => regimeOf(d) !== regimeOf(cd[i]))) refuse(`${label}: the two sides label a day with different regimes: one regime label per day`);
  if (lessons && typeof lessons.lessonDay === 'function') {
    for (const d of bd) { const use = lessons.lessonDay(d.day); if (use !== 'judge') refuse(`${label}: ${d.day} is a ${use} day for the schedule, not a judge day`); }
  }
  if (lessonDays) {
    const hit = lessonDays.filter(d => have.has(d));
    if (hit.length) refuse(`${label}: a lesson's source day (${hit[0]}) is among the judged days: the days that taught never judge`);
  }
  const brows = ledgerOf(p.base, `${label} baseline`, bd);
  const crows = ledgerOf(p.cand, `${label} candidate`, cd);
  if (p.mc !== undefined) mcChecks(label, p.mc, bd.map(d => d.day), account);
  return { label, p, bd, cd, brows, crows };
}

/** The touched days of a window from the adapter: [{ day, sources }], else a refusal; null when the adapter has no touchedDays. */
function touchedFrom(lessons, window) {
  if (!lessons || typeof lessons.touchedDays !== 'function') return null;
  const got = lessons.touchedDays({ from: window.from, to: window.to }, { strength: 'any' });
  if (!Array.isArray(got) || got.some(x => !isObj(x) || typeof x.day !== 'string' || !ISO.test(x.day))) refuse('touched: the schedule adapter\'s touchedDays gave no list of { day, sources }');
  return got.map(x => x.day);
}

/** An out-of-sample result's look: its lookId is a sealed look in the look ledger (the lines of learning/looks.js). */
function oosCheck(oos, looks) {
  if (!isObj(oos) || typeof oos.lookId !== 'string' || !oos.lookId) refuse('oos: no lookId: an out-of-sample result must name its recorded look');
  if (!Array.isArray(looks)) refuse('oos: no look ledger given to verify the lookId against');
  const found = looks.filter(l => isObj(l) && l.kind === 'look' && l.evaluation === oos.lookId);
  if (!found.length) refuse(`oos: no look ${oos.lookId} in the look ledger`);
  if (!found.some(l => SEALED.includes(l.role))) refuse(`oos: look ${oos.lookId} is not an out-of-sample look (its role is ${found[0].role})`);
}

function judge(input) {
  const inp = isObj(input) ? input : {};
  for (const k of ['touched', 'reserved']) if (inp[k] !== undefined) refuse(`${k} is not an input: it comes from the schedule adapter (lessons), never from the caller`);
  const { pairs, oos = null, looks, lessonDays: rawLessonDays } = inp;
  const lessons = isObj(inp.lessons) ? inp.lessons : null;
  if (inp.lessons !== undefined && inp.lessons !== null && !lessons) refuse('lessons: the schedule adapter must be an object');
  if (lessons && typeof lessons.judgeWindowsOk !== 'function') refuse('lessons: the schedule adapter has no judgeWindowsOk(window)');
  const calendar = inp.calendar === undefined ? exchangeSessions : inp.calendar;
  if (typeof calendar !== 'function') refuse('calendar: a function (from, to) -> session days');
  const lessonDays = rawLessonDays === undefined || rawLessonDays === null ? null : dateList(rawLessonDays, 'lessonDays');
  let prior = null;
  if (inp.priorJudgments !== undefined) {
    if (!Number.isInteger(inp.priorJudgments) || inp.priorJudgments < 0) refuse('priorJudgments: a whole number of earlier judgments of these windows (0 or more)');
    prior = inp.priorJudgments;
  }
  const account = accountOf(inp.account);
  if (!Array.isArray(pairs) || !pairs.length) refuse('no paired comparison given');
  const read = pairs.map(p => readPair(p, account, lessons, lessonDays, calendar));
  const all = new Set();
  for (const r of read) for (const d of r.bd) { if (all.has(d.day)) refuse(`${d.day} is in more than one window: windows share no day`); all.add(d.day); }
  let touchedSet = null;
  if (lessons) {
    const lists = read.map(r => touchedFrom(lessons, r.p.window));
    if (lists.every(l => l !== null)) touchedSet = new Set(lists.flat());
  }
  if (oos !== null) oosCheck(oos, looks);
  const T = thresholds(account);
  const sessions = all.size;
  const reasons = [];
  const rejected = [];
  const caps = [];
  const measures = { sessions, windows: read.map(r => ({ label: r.label, from: r.p.window.from, to: r.p.window.to, sessions: r.bd.length })), thresholds: T };

  // (a) hard vetoes: blows (total and per day), risk.
  const bbDays = new Set(read.flatMap(r => [...blownDays(r.bd, account)]));
  const cbDays = new Set(read.flatMap(r => [...blownDays(r.cd, account)]));
  const blows = { base: bbDays.size, cand: cbDays.size };
  const newBlownDays = minus(cbDays, bbDays);
  const fixedBlownDays = minus(bbDays, cbDays);
  measures.blows = blows;
  if (newBlownDays.length) rejected.push(`(a) new blown day(s) ${newBlownDays.join(', ')}: ${blows.cand} blow(s) against the baseline's ${blows.base}; the candidate blows a day the baseline did not, whatever else it gains`);
  const riskParts = read.map(r => riskCheck(r.brows, r.crows));
  const bad = riskParts.flatMap(x => x.bad);
  measures.risk = { matched: sum(riskParts.map(x => x.measures.matched)), extra: sum(riskParts.map(x => x.measures.extra)), windows: riskParts.map(x => x.measures) };
  if (bad.length) rejected.push(`(a) risk raised: ${bad[0].replace(/^risk raised:? ?/, '')}${bad.length > 1 ? `; and ${bad.length - 1} more` : ''}: a lesson never changes a size, a stop, a trail or a target`);

  // (b) the paired combine attempts, through the keep rule (the decision counts are diagnostics here).
  const withMc = read.filter(r => r.p.mc !== undefined);
  measures.attempts = { given: withMc.length === read.length, windows: withMc.map(r => ({ label: r.label, attempts: r.p.mc.starts.length, days: r.p.mc.inputs.days, sessions: r.p.mc.inputs.sessions })), pooled: null, keepRule: null };
  let kept = null;
  let diagnostic = false;
  if (withMc.length === read.length) {
    const v = decide(read.map(r => ({ label: r.label, mc: r.p.mc })), { decisions: false });
    measures.attempts.pooled = v.pooled;
    measures.attempts.keepRule = v.verdict;
    diagnostic = v.diagnostic;
    if (v.verdict === 'rejected' && !v.pooled) rejected.push(...v.reasons.map(x => `(b) the keep rule: ${x}`));
    else if (v.verdict === 'kept') kept = v;
    else reasons.push(`(b) the keep rule on the attempts is ${v.verdict === 'rejected' ? 'not in favour' : 'inconclusive'}: ${v.reasons.join('; ')}`);
  } else if (withMc.length) refuse('the combine attempts are given for some windows and not others');
  else reasons.push('(b) combine attempts not given: the pass rate and days to pass are not read, so nothing above a screen');

  // (c) net $ (non-inferiority on the point estimate) and the deepest drawdown against the account's max loss.
  const net = { base: round4(sum(read.flatMap(r => r.bd).map(d => d.net))), cand: round4(sum(read.flatMap(r => r.cd).map(d => d.net))) };
  const dd = { base: Math.max(...read.map(r => drawdownOf(r.bd))), cand: Math.max(...read.map(r => drawdownOf(r.cd))) };
  const allowedWorse = round4((account.max_loss * T.maxDrawdownWorsePctOfMll) / 100);
  measures.net = { ...net, effect: round4(net.cand - net.base) };
  measures.drawdown = { ...dd, maxLoss: account.max_loss, allowedWorse, baseShareOfMaxLoss: round4(dd.base / account.max_loss), candShareOfMaxLoss: round4(dd.cand / account.max_loss) };
  if (net.cand < net.base) rejected.push(`(c) net $ below the baseline's (${net.cand} against ${net.base}): the candidate must not make less`);
  if (dd.cand > dd.base + allowedWorse) rejected.push(`(c) a deeper drawdown: $${dd.cand} against the baseline's $${dd.base} (more than the allowed $${allowedWorse}, ${T.maxDrawdownWorsePctOfMll}% of the account's $${account.max_loss} max loss)`);

  // (d) the leading read measures; (e) the four outcomes, diagnostics.
  const lead = leadingOf(read.map(r => r.p));
  measures.leading = lead.measures;
  if (lead.worsened.length >= T.minWorsenedToReject) rejected.push(`(d) leading measures worsened: ${lead.worsened.join(', ')}: two or more worse is a harm`);
  else if (lead.worsened.length === 1) caps.push(`(d) one leading measure worsened: ${lead.worsened[0]}: at most a screen`);
  measures.fourOutcomes = fourOf(read.map(r => r.p));

  // The per-regime and per-side tables: a blow or raised risk in any bucket rejects, whatever the total does.
  const tables = tablesOf(read, account);
  const buckets = [...Object.entries(tables.byRegime).map(([k, v]) => [`regime ${k}`, v]), ...Object.entries(tables.bySide).map(([k, v]) => [`side ${k}`, v])];
  for (const [name, b] of buckets) {
    if (b.blows.cand > b.blows.base) rejected.push(`(a) blows up in ${name} (${b.blows.cand} against ${b.blows.base}, ${b.sessions} session(s)): a bucket where blows rise rejects, even if the total improves`);
    if (b.riskRaised) rejected.push(`(a) risk raised in ${name} (${b.riskRaised} matched entr${plural(b.riskRaised, 'y', 'ies')}): a bucket where risk rises rejects`);
  }
  const judgedIn = t => Object.entries(t).filter(([, v]) => v.status === 'judged');
  const coverage = {
    regimes: { judged: judgedIn(tables.byRegime).map(([k]) => k), insufficient: Object.entries(tables.byRegime).filter(([, v]) => v.status !== 'judged').map(([k, v]) => ({ regime: k, sessions: v.sessions })) },
    sides: { judged: judgedIn(tables.bySide).map(([k]) => k), insufficient: Object.entries(tables.bySide).filter(([, v]) => v.status !== 'judged').map(([k, v]) => ({ side: k, sessions: v.sessions })) },
    era: { windows: measures.windows.map(w => `${w.from}..${w.to}`), schedule: lessons ? 'adapter' : 'unavailable' },
  };
  // Touched and untouched days apart: a blow added on the untouched days rejects, and so does raised risk in either subset.
  const byTouched = touchedSet ? touchedTables(read, account, touchedSet) : null;
  if (byTouched) {
    const u = byTouched.untouched;
    if (u.newBlownDays.length) rejected.push(`(a) ${u.newBlownDays.length} blow(s) added on untouched days (${u.blows.cand} against ${u.blows.base}): the days nothing was tuned on reject a blow, whatever the total`);
    for (const k of ['touched', 'untouched']) if (byTouched[k].riskRaised) rejected.push(`(a) risk raised on ${k} days (${byTouched[k].riskRaised} matched entr${plural(byTouched[k].riskRaised, 'y', 'ies')})`);
  }
  coverage.touched = byTouched ? { status: 'given', touchedSessions: byTouched.touched.sessions, untouchedSessions: byTouched.untouched.sessions } : { status: 'unknown' };
  measures.byRegime = tables.byRegime;
  measures.bySide = tables.bySide;
  measures.byTouched = byTouched;
  measures.coverage = coverage;
  measures.newBlownDays = newBlownDays;
  measures.fixedBlownDays = fixedBlownDays;
  const verdict = (tier, accepted, extra = []) => {
    if (measures.leading && measures.leading.gain && tier !== 'improves' && tier !== 'promotable-evidence') { measures.leading.leadingOnly = true; extra.push('(d) trends caught, share kept or chop avoided improved: leading only, not an improvement without the attempts or the net $'); }
    return { accepted, tier, reasons: [...rejected, ...extra, ...reasons], measures, byRegime: tables.byRegime, bySide: tables.bySide, byTouched, newBlownDays, fixedBlownDays, priorJudgments: prior, coverage };
  };
  if (rejected.length) return verdict('none', false);
  if (sessions < T.screenMinSessions) return verdict('none', false, [`no claim: ${sessions} paired session(s), under the screen's minimum of ${T.screenMinSessions}`]);
  let tier = 'no-harm-screen';
  // Breadth and provenance: improves needs a non-negative effect in every judged bucket and the gain in at least minHelpedRegimes regimes and both sides.
  const breadth = [...caps];
  const need = Math.min(training().lessonAcceptance.minHelpedRegimes, judgedIn(tables.byRegime).length);
  for (const [dim, t] of [['regime', tables.byRegime], ['side', tables.bySide]]) {
    const j = judgedIn(t);
    const neg = j.filter(([, v]) => v.effect < 0).map(([k, v]) => `${k} ${v.effect}`);
    if (neg.length) breadth.push(`net $ is worse in ${dim} ${neg.join(', ')}`);
    const helped = j.filter(([, v]) => v.effect > 0).map(([k]) => k);
    if (dim === 'regime' && j.length && helped.length < need) breadth.push(`it helps ${helped.length ? `only ${helped.join(', ')}` : 'no judged regime'} (${j.length} judged)`);
    if (dim === 'side') {
      if (j.length < SIDES.length) breadth.push(`a side is not judged (${SIDES.filter(k => !j.some(([n]) => n === k)).map(k => `${k} ${t[k] ? t[k].sessions : 0} session(s)`).join(', ')}): it must work long and short`);
      else if (helped.length < SIDES.length) breadth.push(`it helps only ${helped.join(', ') || 'neither side'}: it must work long and short`);
    }
  }
  if (!(net.cand > net.base)) breadth.push('the total net $ is not positive against the baseline');
  if (!lessons) breadth.push('schedule provenance unavailable (no schedule adapter): the window, the touched days and each day\'s use were not checked against the schedule');
  if (!byTouched) breadth.push('touched status unknown (no touched days from the schedule): every judge day may be in-sample');
  else if (byTouched.untouched.status !== 'judged') breadth.push(`untouched subset too small to tell (${byTouched.untouched.sessions} session(s), under ${byTouched.untouched.minSessions})`);
  else if (byTouched.untouched.effect < 0) breadth.push(`net $ is worse on the untouched days (${byTouched.untouched.effect})`);
  if (prior === null) breadth.push('prior judgment count unknown: every verdict is conditional on how many times these windows were judged before');
  const screen = [
    ...(byTouched ? ['touched days make the baseline\'s levels in-sample: only relative differences (candidate minus baseline) are reported, never absolute pass rate or dollars as a result'] : []),
    ...(prior !== null ? [`conditional on ${prior} prior judgment(s) of these windows (rounds are capped in PR 5): each judgment spends the windows a little`] : []),
    `no harm seen on ${sessions} paired session(s) of ${read.length} window(s): blows not up, risk not raised, net $ not below the baseline's, drawdown within ${T.maxDrawdownWorsePctOfMll}% of the max loss of the baseline's`,
  ];
  const short = read.filter(r => r.bd.length < T.fullDaySessions);
  if (short.length) reasons.push(`(b) ${short.map(r => `${r.label} has ${r.bd.length} day(s)`).join(', ')}, under the keep rule's ${T.fullDaySessions} day window (${training().keepRule.minBlocks + 1} x the account's ${account.sessions} sessions): at most a screen`);
  else if (diagnostic) reasons.push('(b) a diagnostic score (setup-focused): never an improvement');
  else if (kept && breadth.length) reasons.push(`(b) the attempts keep the candidate, but ${breadth.join('; ')}: at most a screen`);
  else if (kept) { tier = 'improves'; screen.push(`improves the pass rate on these windows (conditional on those days): ${kept.reasons[0]}`); }
  if (tier === 'no-harm-screen' && !kept) reasons.push(...breadth.filter(x => !reasons.some(r => r.includes(x))));
  if (tier === 'improves' && oos !== null) {
    const fails = gateFailures(oos);
    if (fails.length) reasons.push(`promotion gate: ${fails.join('; ')}`);
    else { tier = 'promotable-evidence'; screen.push('the out-of-sample result passes the frozen promotion gate'); }
  } else if (oos !== null) reasons.push('the promotion gate is read only after improves');
  return verdict(tier, true, screen);
}

function accept(input) {
  try { return judge(input); } catch (err) {
    return { accepted: false, tier: 'none', reasons: [`${err instanceof Refusal ? 'refused' : 'refused (unreadable input)'}: ${err.message}`], measures: { refused: true } };
  }
}

/** The verdict's report lines: the tier, then every reason, then the figures in the order judged. */
function verdictText(v) {
  const m = v.measures || {};
  const lines = [`${v.accepted ? 'ACCEPTED' : 'NOT ACCEPTED'}: tier ${v.tier}`, ...v.reasons.map(r => `  - ${r}`)];
  if (m.refused) return lines.join('\n');
  const f = x => (x === null || x === undefined ? '-' : String(x));
  lines.push(`  sessions ${m.sessions} (${m.windows.map(w => `${w.label} ${w.from}..${w.to}`).join('; ')})`);
  lines.push(`  (a) blows base ${m.blows.base} / candidate ${m.blows.cand}${m.newBlownDays.length ? ` (new blown days ${m.newBlownDays.join(', ')})` : ''}${m.fixedBlownDays.length ? ` (fixed ${m.fixedBlownDays.join(', ')})` : ''}; risk: ${m.risk.matched} matched entries, ${m.risk.extra} extra`);
  lines.push(`  (b) attempts: ${m.attempts.given ? m.attempts.windows.map(w => `${w.label} ${w.attempts} real attempt(s) over ${w.days} day(s)`).join('; ') : 'not given'}${m.attempts.keepRule ? `, keep rule ${m.attempts.keepRule}` : ''}`);
  lines.push(`  (c) net $ base ${m.net.base} / candidate ${m.net.cand}; max drawdown base ${m.drawdown.base} / candidate ${m.drawdown.cand} (${f(m.drawdown.candShareOfMaxLoss)} of the max loss)`);
  if (m.leading) lines.push(`  (d) trends caught ${m.leading.trendsCaught.base} / ${m.leading.trendsCaught.cand} of ${m.leading.legs}; share kept ${f(m.leading.shareKept.base)} / ${f(m.leading.shareKept.cand)}; chop entries ${m.leading.chopEntries.base} / ${m.leading.chopEntries.cand}${m.leading.judged ? '' : ' (not judged: too few legs)'}`);
  if (m.byTouched) lines.push(`  (touched) touched ${m.byTouched.touched.sessions} session(s), effect ${m.byTouched.touched.effect}; untouched ${m.byTouched.untouched.sessions} session(s) (${m.byTouched.untouched.status}), effect ${m.byTouched.untouched.effect}, blows ${m.byTouched.untouched.blows.base} / ${m.byTouched.untouched.blows.cand}; levels on touched days are in-sample`);
  else lines.push('  (touched) status unknown: no touched days from the schedule');
  lines.push(`  (judgments) prior judgments of these windows: ${v.priorJudgments === null ? 'unknown' : v.priorJudgments}; schedule ${m.coverage.era.schedule}`);
  if (m.fourOutcomes) lines.push(`  (e) four outcomes (diagnostic only) base ${JSON.stringify(m.fourOutcomes.base)} / candidate ${JSON.stringify(m.fourOutcomes.cand)}`);
  return lines.join('\n');
}

module.exports = { TIERS, thresholds, accept, verdictText };
