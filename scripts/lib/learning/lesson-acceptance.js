'use strict';

/**
 * The objective-first judge of a candidate change (a lesson set, a skill edit, a policy variant): its acceptance
 * function. The objective is passing a combine by a profitable read (docs/TRAINING.md, "Judging a lesson on the
 * combine first"), so the judge reads, in this order, and a later measure never rescues an earlier one:
 *
 *   (a) hard vetoes: a blow added on the candidate's side (its blown flags or the account's rules over its day nets,
 *       combine.js, and the paired attempts' own: the keep rule's maxChallengerBlows); risk raised (on a matched entry, a larger size or a larger initial risk, per
 *       contract or in all; an entry the baseline did not take, larger than the baseline's largest). A change of
 *       what the model reads and decides never changes a size, a stop, a trail or a target;
 *   (b) the paired combine attempts (pass rate, days to pass), through the keep rule itself (train/model-verifier.js
 *       decide, over prop/model-score.js pairRuns' results, the repo's own attempt simulator), with the attempt count;
 *   (c) net $ and the deepest drawdown of the candidate's days against the account's max loss (the account file);
 *   (d) the leading read measures: trends caught and the share of their R kept, chop avoided (replay/trend-ride.js
 *       totals): reported; a harm rejects, a gain alone is "leading only";
 *   (e) the four-outcome counts: diagnostics, reported, never decisive.
 *
 * Input: PAIRS of the two arms on the SAME full-day window (identical day sets, one window definition, practice-train
 * days only). Fail closed: unpaired, differing or duplicate days, a sealed (or reserved, or lesson-source) day, a
 * trade with no recorded initial risk (an INVALID R-ledger row, #381: never estimated), an unfinished round trip, or
 * any unreadable field refuses the whole comparison, with reasons. Pure: no file, clock or network.
 *
 * The claims ladder (every threshold is config, read through tunables.js: training.json `screen` and `keepRule`):
 *   none                  too few paired sessions (training.screen.minPairs), a veto, a harm, or a refusal: no claim
 *   no-harm-screen        no harm seen on at least that many sessions; leading measures reported; may be shown in
 *                         practice-train runs marked `screened`, never in a judging run or live
 *   improves              every window is a full-day window of at least (keepRule.minBlocks + 1) x the account's
 *                         sessions, and the keep rule keeps the candidate on the attempts (zero blows, the pooled
 *                         pass-rate interval wholly in favour, no window worse)
 *   promotable-evidence   improves, and the candidate's out-of-sample result (`oos`, from a recorded held-out look
 *                         made elsewhere: this module never reads a sealed window) passes the FROZEN promotion gate
 *                         (prop/promotion.js gateFailures; imported, never restated or relaxed here)
 *
 *   accept({ pairs, account, oos, reserved, lessonDays })   { accepted, tier, reasons, measures }
 *     pairs   [{ label, window: { from, to }, base, cand, mc?, adherence?, reads? }]; an arm is
 *             { days: [{ day, net, blown }], ledger: { rows, invalid, open } (trading/r-ledger.js buildLedger),
 *               trend?: replay/trend-ride.js summarize's totals, fourOutcomes?: read-audit's class counts { misread, 'acted-wrong', 'market-turned', 'acted-right' },
 *               window? }; mc: pairRuns(base, cand)'s result (A the baseline, B the candidate)
 *     account the account's profile (trading/accounts.js): max_loss, sessions
 *     reserved [{ from, to }] days no judging may touch (the schedule's `learning.reserved`, PR 3; absent: none)
 *     lessonDays the days the candidate's lessons were found on: a judged day among them refuses
 *   verdictText(verdict)         the report lines (scripts/lesson-accept.js prints them)
 *   TIERS, thresholds(account)   the ladder; the config numbers it reads
 */

const { rolesBetween, SEALED } = require('./splits');
const { training } = require('../tunables');
const { gateFailures } = require('../prop/promotion');
const { decide, pooledInterval } = require('../train/model-verifier');
const { round4, streamFor } = require('../prop/stats');
const combine = require('../trading/combine');

const TIERS = Object.freeze(['none', 'no-harm-screen', 'improves', 'promotable-evidence']);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const num = x => typeof x === 'number' && Number.isFinite(x);
const sum = xs => xs.reduce((a, b) => a + b, 0);

class Refusal extends Error {}
const refuse = why => { throw new Refusal(why); };

const thresholds = account => {
  const t = training();
  return { screenMinSessions: t.screen.minPairs, fullDaySessions: (t.keepRule.minBlocks + 1) * Number(account && account.sessions) };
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

/** The window's refusals: outside the schedule, any sealed day, any reserved day. */
function windowChecks(window, reserved) {
  if (!isObj(window) || !ISO.test(String(window.from)) || !ISO.test(String(window.to)) || !(window.from < window.to)) refuse('no window [from, to) of session dates');
  let roles;
  try { roles = rolesBetween(window.from, window.to); } catch (err) { refuse(`the window ${window.from}..${window.to} is outside the learning schedule (${err.message})`); }
  const sealed = roles.filter(r => SEALED.includes(r));
  if (sealed.length) refuse(`the window ${window.from}..${window.to} touches sealed days (${sealed.join(', ')}): a lesson is judged on practice days only; a sealed run is a look in the ledger`);
  const open = roles.filter(r => r !== 'practice-train');
  if (open.length) refuse(`the window ${window.from}..${window.to} touches ${open.join(', ')}: the lessons' judging windows are practice-train days`);
  if (reserved !== undefined && !Array.isArray(reserved)) refuse('reserved: a list of { from, to } ranges');
  for (const r of reserved || []) {
    if (!isObj(r) || !ISO.test(String(r.from)) || !ISO.test(String(r.to))) refuse('reserved: a list of { from, to } ranges');
    if (window.from < r.to && r.from < window.to) refuse(`the window ${window.from}..${window.to} touches reserved days (${r.from}..${r.to}): no judging may read them`);
  }
}

/** A side's ledger: valid rows only; an INVALID or open round trip refuses (never estimated, never dropped). */
function ledgerOf(arm, who, dayset) {
  const l = arm && arm.ledger;
  if (!isObj(l) || !Array.isArray(l.rows) || !Array.isArray(l.invalid) || !Array.isArray(l.open)) refuse(`${who}: no R ledger (rows, invalid, open): the initial risk of every trade is needed`);
  if (l.invalid.length) refuse(`${who}: ${l.invalid.length} trade(s) with no recorded initial risk (${l.invalid[0].reason || 'invalid'}): never estimated, so nothing is judged`);
  if (l.open.length) refuse(`${who}: ${l.open.length} round trip(s) still open: the run is unfinished`);
  for (const r of l.rows) {
    const ok = isObj(r) && ISO.test(String(r.day)) && dayset.has(r.day) && typeof r.entryAt === 'string' && typeof r.side === 'string'
      && Number.isInteger(r.size) && r.size > 0 && num(r.riskPerContract) && r.riskPerContract > 0 && num(r.risk) && r.risk > 0;
    if (!ok) refuse(`${who}: a trade with no usable initial risk, size or day inside the window (${JSON.stringify(r)}): never estimated`);
  }
  return l.rows;
}

const keyOf = r => `${r.day}|${r.side}|${r.contractId ?? ''}|${r.entryAt}`;
const maxOf = (rows, k) => rows.reduce((m, r) => Math.max(m, r[k]), 0);

/** (a2): the candidate's size and initial risk against the baseline's, entry by entry, then the extra entries. */
function riskCheck(base, cand) {
  const by = new Map(base.map(r => [keyOf(r), r]));
  const bad = [];
  let matched = 0;
  const extra = [];
  for (const r of cand) {
    const b = by.get(keyOf(r));
    if (!b) { extra.push(r); continue; }
    matched += 1;
    if (r.size > b.size) bad.push(`risk raised on ${r.day} ${r.side} ${r.entryAt}: size ${r.size} against the baseline's ${b.size}`);
    else if (r.riskPerContract > b.riskPerContract || r.risk > b.risk) bad.push(`risk raised on ${r.day} ${r.side} ${r.entryAt}: initial risk $${r.risk} ($${r.riskPerContract} a contract) against the baseline's $${b.risk} ($${b.riskPerContract})`);
  }
  const largest = { size: maxOf(base, 'size'), riskPerContract: maxOf(base, 'riskPerContract'), risk: maxOf(base, 'risk') };
  if (!base.length && extra.length) bad.push(`the baseline took no trade, so the candidate's ${extra.length} entr${extra.length === 1 ? 'y has' : 'ies have'} no size or initial risk to be held to: nothing bounds them`);
  if (base.length) {
    for (const r of extra) {
      const over = ['size', 'riskPerContract', 'risk'].filter(k => r[k] > largest[k]);
      if (over.length) bad.push(`an entry the baseline did not take (${r.day} ${r.side} ${r.entryAt}) has a ${over.join(' and ')} larger than the baseline's largest (size ${largest.size}, initial risk $${largest.risk})`);
    }
  }
  return { bad, measures: { matched, extra: extra.length, base: { trades: base.length, ...largest }, cand: { trades: cand.length, size: maxOf(cand, 'size'), riskPerContract: maxOf(cand, 'riskPerContract'), risk: maxOf(cand, 'risk') } } };
}

/**
 * The blows the account's own rules count over a side's day nets in order (trading/combine.js, the one rule engine: the
 * trailing floor at each close), a fresh attempt after a blow, a pass or a timeout. A closing view: an intraday touch
 * is the attempts' own (pairRuns). The side's blown flags count too: the larger of the two is its blows.
 */
function blowsOf(days, account) {
  let s = combine.start(account);
  let engine = 0;
  for (const d of days) {
    s = combine.applyClose(s, d.net);
    if (s.status === 'blown') { engine += 1; s = combine.start(account); continue; }
    s = combine.endDay(s);
    if (s.status !== 'active') s = combine.start(account);
  }
  return Math.max(engine, days.filter(d => d.blown).length);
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

function leadingOf(pairs) {
  const t = training();
  const has = pairs.filter(p => p.base.trend !== undefined || p.cand.trend !== undefined);
  if (!has.length) return { measures: null, harm: [] };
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
  const harm = judged && c.caught < b.caught && kept(c) !== null && kept(b) !== null && kept(c) < kept(b) ? [`trends caught fewer (${c.caught} of ${c.legs} against ${b.caught}) and a smaller share of their R kept (${kept(c)} against ${kept(b)})`] : [];
  const gain = judged && c.caught >= b.caught && kept(c) !== null && kept(b) !== null && kept(c) >= kept(b) && (c.caught > b.caught || kept(c) > kept(b) || c.chop.n < b.chop.n);
  return {
    harm,
    measures: {
      judged, legs: b.legs, trendsCaught: { base: b.caught, cand: c.caught }, shareKept: { base: kept(b), cand: kept(c) },
      chopEntries: { base: b.chop.n, cand: c.chop.n }, chopR: { base: b.chop.r, cand: c.chop.r }, gain: Boolean(gain), leadingOnly: false,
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

/** One pair, validated; its days, rows and paired figures. */
function readPair(p, account, reserved, lessonDays) {
  const label = isObj(p) && p.label ? String(p.label) : 'window';
  if (!isObj(p) || !isObj(p.base) || !isObj(p.cand)) refuse(`${label}: a pair has a baseline arm and a candidate arm`);
  windowChecks(p.window, reserved);
  for (const side of ['base', 'cand']) if (p[side].window !== undefined && JSON.stringify(p[side].window) !== JSON.stringify(p.window)) refuse(`${label}: the ${side === 'base' ? 'baseline' : 'candidate'}'s window is not the pair's window: one window definition`);
  const bd = daysOf(p.base, `${label} baseline`);
  const cd = daysOf(p.cand, `${label} candidate`);
  if (bd.length !== cd.length || bd.some((d, i) => d.day !== cd[i].day)) refuse(`${label}: the two sides are not on the same days (${bd.length} and ${cd.length} session days): paired means identical day sets`);
  if (bd.some(d => !(d.day >= p.window.from && d.day < p.window.to))) refuse(`${label}: a session day outside the window ${p.window.from}..${p.window.to}`);
  const dayset = new Set(bd.map(d => d.day));
  if (Array.isArray(lessonDays)) {
    const hit = lessonDays.filter(d => dayset.has(d));
    if (hit.length) refuse(`${label}: a lesson's source day (${hit[0]}) is among the judged days: the days that taught never judge`);
  }
  const brows = ledgerOf(p.base, `${label} baseline`, dayset);
  const crows = ledgerOf(p.cand, `${label} candidate`, dayset);
  if (p.mc !== undefined) {
    const m = p.mc;
    if (!isObj(m) || !isObj(m.blows) || !isObj(m.inputs) || !Array.isArray(m.starts) || !isObj(m.diff)) refuse(`${label}: the combine attempts (pairRuns' result) are unreadable`);
    if (m.inputs.days !== bd.length) refuse(`${label}: the attempts cover ${m.inputs.days} day(s), the arms ${bd.length}: not the same days`);
    if (m.inputs.sessions !== account.sessions) refuse(`${label}: the attempts are ${m.inputs.sessions} sessions long, the account's ${account.sessions}: not the account's combine`);
  }
  return { label, p, bd, cd, brows, crows };
}

function judge(input) {
  const { pairs, oos = null, reserved, lessonDays } = input || {};
  const account = accountOf(input && input.account);
  if (!Array.isArray(pairs) || !pairs.length) refuse('no paired comparison given');
  const read = pairs.map(p => readPair(p, account, reserved, lessonDays));
  const all = new Set();
  for (const r of read) for (const d of r.bd) { if (all.has(d.day)) refuse(`${d.day} is in more than one window: windows share no day`); all.add(d.day); }
  const T = thresholds(account);
  const sessions = all.size;
  const reasons = [];
  const rejected = [];
  const measures = { sessions, windows: read.map(r => ({ label: r.label, from: r.p.window.from, to: r.p.window.to, sessions: r.bd.length })), thresholds: T };

  // (a) hard vetoes.
  const blows = { base: sum(read.map(r => blowsOf(r.bd, account))), cand: sum(read.map(r => blowsOf(r.cd, account))) };
  measures.blows = blows;
  if (blows.cand > blows.base) rejected.push(`(a) ${blows.cand - blows.base} blow(s) added on the candidate's side (${blows.cand} against ${blows.base}): a blow rejects, whatever else it gains`);
  const riskParts = read.map(r => riskCheck(r.brows, r.crows));
  const bad = riskParts.flatMap(x => x.bad);
  measures.risk = { matched: sum(riskParts.map(x => x.measures.matched)), extra: sum(riskParts.map(x => x.measures.extra)), windows: riskParts.map(x => x.measures) };
  if (bad.length) rejected.push(`(a) risk raised: ${bad[0]}${bad.length > 1 ? `; and ${bad.length - 1} more` : ''}: a lesson never changes a size, a stop, a trail or a target`);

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

  // (c) net $ and the deepest drawdown against the account's max loss.
  const bAll = read.flatMap(r => r.bd);
  const cAll = read.flatMap(r => r.cd);
  const net = { base: round4(sum(bAll.map(d => d.net))), cand: round4(sum(cAll.map(d => d.net))) };
  const dd = { base: Math.max(...read.map(r => drawdownOf(r.bd))), cand: Math.max(...read.map(r => drawdownOf(r.cd))) };
  // The candidate's mean net $ over the baseline's a day, a seeded percentile bootstrap at the keep rule's level (one block: days).
  const perDay = read.flatMap(r => r.cd.map((d, i) => d.net - r.bd[i].net));
  const iv = pooledInterval([perDay], { block: 1, reps: training().abCompare.reps, level: training().keepRule.level, rand: streamFor(1, 'lessons:net') });
  measures.net = { ...net, interval: iv };
  measures.drawdown = { ...dd, maxLoss: account.max_loss, baseShareOfMaxLoss: round4(dd.base / account.max_loss), candShareOfMaxLoss: round4(dd.cand / account.max_loss) };
  if (iv.hi !== null && iv.hi < 0) rejected.push(`(c) net $ worse over the paired days (candidate minus baseline a day: ${iv.diff} [${iv.lo}, ${iv.hi}])`);
  if (dd.cand > dd.base) rejected.push(`(c) a deeper drawdown: $${dd.cand} against the baseline's $${dd.base} (${measures.drawdown.candShareOfMaxLoss} of the account's $${account.max_loss} max loss)`);

  // (d) the leading read measures; (e) the four outcomes, diagnostics.
  const lead = leadingOf(read.map(r => r.p));
  measures.leading = lead.measures;
  rejected.push(...lead.harm.map(x => `(d) ${x}`));
  measures.fourOutcomes = fourOf(read.map(r => r.p));

  const verdict = (tier, accepted, extra = []) => {
    if (measures.leading && measures.leading.gain && tier !== 'improves' && tier !== 'promotable-evidence') { measures.leading.leadingOnly = true; extra.push('(d) trends caught, share kept or chop avoided improved: leading only, not an improvement without the attempts or the net $'); }
    return { accepted, tier, reasons: [...rejected, ...extra, ...reasons], measures };
  };
  if (rejected.length) return verdict('none', false);
  if (sessions < T.screenMinSessions) return verdict('none', false, [`no claim: ${sessions} paired session(s), under the screen's minimum of ${T.screenMinSessions}`]);
  let tier = 'no-harm-screen';
  const screen = [`no harm seen on ${sessions} paired session(s) of ${read.length} window(s): blows not up, risk not raised, net $ and drawdown not worse`];
  const short = read.filter(r => r.bd.length < T.fullDaySessions);
  if (short.length) reasons.push(`(b) ${short.map(r => `${r.label} has ${r.bd.length} day(s)`).join(', ')}, under the keep rule's ${T.fullDaySessions} day window (${training().keepRule.minBlocks + 1} x the account's ${account.sessions} sessions): at most a screen`);
  else if (diagnostic) reasons.push('(b) a diagnostic score (setup-focused): never an improvement');
  else if (kept) { tier = 'improves'; screen.push(`improves the pass rate on these windows (conditional on those days): ${kept.reasons[0]}`); }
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
  lines.push(`  (a) blows base ${m.blows.base} / candidate ${m.blows.cand}; risk: ${m.risk.matched} matched entries, ${m.risk.extra} extra`);
  lines.push(`  (b) attempts: ${m.attempts.given ? m.attempts.windows.map(w => `${w.label} ${w.attempts} real attempt(s) over ${w.days} day(s)`).join('; ') : 'not given'}${m.attempts.keepRule ? `, keep rule ${m.attempts.keepRule}` : ''}`);
  lines.push(`  (c) net $ base ${m.net.base} / candidate ${m.net.cand}; max drawdown base ${m.drawdown.base} / candidate ${m.drawdown.cand} (${f(m.drawdown.candShareOfMaxLoss)} of the max loss)`);
  if (m.leading) lines.push(`  (d) trends caught ${m.leading.trendsCaught.base} / ${m.leading.trendsCaught.cand} of ${m.leading.legs}; share kept ${f(m.leading.shareKept.base)} / ${f(m.leading.shareKept.cand)}; chop entries ${m.leading.chopEntries.base} / ${m.leading.chopEntries.cand}${m.leading.judged ? '' : ' (not judged: too few legs)'}`);
  if (m.fourOutcomes) lines.push(`  (e) four outcomes (diagnostic only) base ${JSON.stringify(m.fourOutcomes.base)} / candidate ${JSON.stringify(m.fourOutcomes.cand)}`);
  return lines.join('\n');
}

module.exports = { TIERS, thresholds, accept, verdictText };
