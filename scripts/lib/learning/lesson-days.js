'use strict';

/**
 * Which days lessons may use (config/schedule.json learning.reserved, read through schedule.js): a lesson is LEARNED
 * (proposed by the reviewer) only from teach days, JUDGED only on the reserved judging days, and never on a day that
 * tuned something (held), a sealed or practice-validate day, or a day outside every range. A day has one answer, so the
 * learn and judge sets cannot meet. Judge days are NOT virgin: each judge range lists in `touched` what named its days
 * before (a replay, the tuning ledger, a gallery card, ...), so a judge can split touched from untouched days.
 *
 * A window is (from, to[, s]), or ([from, to][, s]), or ({ from, to }[, s]); `to` is exclusive; `s` is a schedule
 * (default: the committed one) and is honoured in every form. A window with no end throws (never a one-day window).
 *
 *   lessonDay(day[, s])               'learn' | 'judge' | 'never' for one session date
 *   lessonUse(window)                 the same for a window: one use only when every day of it is
 *   lessonDays(window)                { use, why }: the same, with the ranges the window touches
 *   judgeWindowsOk(window)            { ok, why }: ok when every day is a reserved judge day (a judging window)
 *   reservedRanges([s])               [{ name, from, to }] the LEARN and HELD ranges (not the judge ones, and not the days
 *                                     outside every range): use judgeWindowsOk or assertUse('lessons', from, to, 'judge')
 *                                     to ask whether a window may judge
 *   touchedDays(rangeName | window[, { strength: 'any' | 'strong', schedule }])   [{ day, sources }] sorted: the judge days other
 *                                     work named, from `touched` (a `window` entry, such as the ledger's, lists its weekdays);
 *                                     'strong' keeps the strong sources only; STRENGTH classifies every source in SOURCES
 *   cleanDays(window, { sessions[, schedule] })   the judge days with no STRONG touch (weak-only days are clean); `sessions`
 *                                     (the data-store session dates of the window) is required, no weekday fallback
 *   embargoRefusals(s, hours, paired) [why] judge ranges nearer than `hours` of briefing history to a teach range, or to
 *                                     the first paired-replay day (`paired`, a date): the 4h and 1h reads see that far back
 *   strengthRefusals(base[, head])    [why] a source strong in the base map that is weaker here
 *   monotonicRefusals(base, head)     [why] a later schedule may only keep or tighten the days (and never remove or downgrade a
 *                                     strong touch of a judge day): held is final (never
 *                                     teach, judge or unlisted); a teach or judge day is never unlisted (it may become
 *                                     held); teach and judge never swap; days the base left unlisted may take any use
 *
 * A reserved range is clipped to practice-train: its days outside it (the open windows may move) are no lesson day,
 * which monotonicRefusals sees as unlisted. Pure (the schedule is read, never changed); a bad date or an empty window
 * throws. splits.assertUse('lessons', from, to, 'learn' | 'judge') is the guard the lesson code and the lessons judge are
 * to call: there is NO production caller yet (PR 1b, 4, 5).
 */

const schedule = require('../schedule');

const USE_OF = Object.freeze({ teach: 'learn', judge: 'judge', held: 'never' });
/**
 * How hard a source touched a day, the one map (a test keeps it equal to the schedule's source list). STRONG: a model, a
 * skill text or a read check was put on the day (a replay, a gallery card with a model answer, a goal-regression fixture
 * run, a skill's worked example, the stage-1 quiz pilot, a study that read it). WEAK: nothing a model or a skill text read:
 * census (the gallery's candidate scoring, outcome fields), fixture (a test of code on real bars) and tuning-ledger (looks
 * that named a window; the keep replays behind them never ran on these days) and research (documents' aggregate statistics
 * over every bar of a window: no day read by a model or a skill). A later schedule may not weaken a strength
 * (strengthRefusals).
 */
const STRENGTH = Object.freeze({
  replay: 'strong', gallery: 'strong', 'goal-regression': 'strong', 'skill-example': 'strong', 'quiz-pilot': 'strong', study: 'strong',
  census: 'weak', fixture: 'weak', 'tuning-ledger': 'weak', research: 'weak',
});
const { DAY } = require('./splits');
const { HOUR } = require('../replay/schedule'); // an hour in ms
function next(d) { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); }

/** The window's first and last day, and the schedule, from the argument forms. */
function window(args, windowForm) {
  const splits = require('./splits');
  const [a, b, c] = args;
  let from = a;
  let to = b;
  let s = c;
  if (Array.isArray(a)) { [from, to] = a; s = b; } else if (a && typeof a === 'object' && !(a instanceof Date)) { ({ from, to } = a); s = b; }
  const first = splits.sessionDate(from);
  if (windowForm && (to === undefined || to === null)) throw new Error(`a window needs both ends, from and to (got from ${first} and no to); use lessonDay(day) for one day`);
  const last = to === undefined ? first : splits.lastDay(to);
  if (!(first <= last)) throw new Error(`empty range ${first}..${String(to)}`);
  return { first, last, s: s || schedule.current() };
}

/** The reserved ranges clipped to practice-train. */
function clipped(s) {
  const train = s.learning.windows['practice-train'];
  return s.learning.reserved.map(r => ({ ...r, window: [r.window[0] < train[0] ? train[0] : r.window[0], r.window[1] > train[1] ? train[1] : r.window[1]] })).filter(r => r.window[0] < r.window[1]);
}

function classify(first, last, s) {
  const ranges = clipped(s);
  const span = `${first}..${last}`;
  const at = r => `${r.name} (${USE_OF[r.use]} days)`;
  const inside = d => ranges.find(r => d >= r.window[0] && d < r.window[1]);
  const head = inside(first);
  if (!head) return { use: 'never', why: `${span} starts in no reserved range (${first} is outside learning.reserved: practice-validate, test, final or unlisted)` };
  const use = USE_OF[head.use];
  let cursor = first;
  const touched = [];
  while (cursor <= last) {
    const r = inside(cursor);
    if (!r) return { use: 'never', why: `${span} reaches ${cursor}, in no reserved range (after ${touched.map(at).join(', ')})` };
    touched.push(r);
    if (USE_OF[r.use] !== use) return { use: 'never', why: `${span} touches ${touched.map(at).join(' then ')}: mixed` };
    cursor = r.window[1];
  }
  const why = `${span} is ${touched.map(at).join(', ')}`;
  return { use, why: use === 'never' ? `${why}: ${touched[0].reason}` : why };
}

function lessonDays(...args) {
  const { first, last, s } = window(args, true);
  return classify(first, last, s);
}

const lessonUse = (...args) => lessonDays(...args).use;

function lessonDay(day, s = schedule.current()) {
  const { first } = window([day, undefined, s], false);
  return classify(first, first, s).use;
}

function judgeWindowsOk(...args) {
  const r = lessonDays(...args);
  return { ok: r.use === 'judge', why: r.why };
}

/** The ranges no judging may touch, [{ name, from, to }] (to exclusive): the teach days and the held ones. */
const reservedRanges = (s = schedule.current()) => Object.freeze(s.learning.reserved
  .filter(r => r.use !== 'judge').map(r => Object.freeze({ name: r.name, from: r.window[0], to: r.window[1] })));

const ms = d => Date.parse(`${d}T00:00:00Z`);

function embargoRefusals(s, hours, paired) {
  const need = hours * HOUR;
  const out = [];
  const ranges = clipped(s);
  const days = g => Math.floor(g / DAY);
  for (const j of ranges.filter(r => r.use === 'judge')) {
    for (const t of ranges.filter(r => r.use === 'teach')) {
      let gap = null;
      if (t.window[1] <= j.window[0]) gap = ms(j.window[0]) - ms(t.window[1]);
      else if (j.window[1] <= t.window[0]) gap = ms(t.window[0]) - ms(j.window[1]);
      if (gap === null) out.push(`${j.name} overlaps ${t.name}: a judge day is a learn day`);
      else if (gap < need) out.push(`${j.name} is ${days(gap)} days from ${t.name}: a judge day sits within the ${hours}-hour briefing history of a learn day`);
    }
    if (paired !== undefined) {
      const gap = ms(paired) - ms(j.window[1]);
      if (gap < need) out.push(`${j.name} ends ${days(gap)} days before the first paired-replay day ${paired}: less than the ${hours}-hour briefing history`);
    }
  }
  return out;
}

function monotonicRefusals(base, head) {
  const out = [];
  const bR = clipped(base);
  const hR = clipped(head);
  const all = [...bR, ...hR];
  if (!all.length) return out;
  const lo = all.map(r => r.window[0]).sort()[0];
  const hi = all.map(r => r.window[1]).sort().at(-1);
  const find = (rs, d) => { const r = rs.find(x => d >= x.window[0] && d < x.window[1]); return r ? r.use : null; };
  const seen = new Set();
  for (let d = lo; d < hi; d = next(d)) {
    const b = find(bR, d);
    const h = find(hR, d);
    let rule = null;
    if (b === 'held' && h !== 'held') rule = 'held days are final: never teach, judge or unlisted';
    else if ((b === 'teach' || b === 'judge') && h === null) rule = `a ${b} day is never dropped (it may only become held)`;
    else if (b === 'judge' && h === 'teach') rule = 'a judge day never becomes a learn day';
    else if (b === 'teach' && h === 'judge') rule = 'a learned day never becomes a judge day';
    if (rule && !seen.has(`${b}>${h}`)) { seen.add(`${b}>${h}`); out.push(`${d} is ${b} in the base schedule and ${h || 'unlisted'} in this one: ${rule}`); }
  }
  // A strong touch is never removed or downgraded: every day a judge range of the base names with a strong source and
  // that is still a judge day in the head keeps a strong source there.
  const headStrong = new Set(touchedDays({ from: lo, to: next(hi) }, { strength: 'strong', schedule: head }).map(x => x.day));
  const lost = [];
  for (const r of bR.filter(x => x.use === 'judge')) {
    for (const x of touchedDays(r.name, { strength: 'strong', schedule: base })) {
      if (find(hR, x.day) === 'judge' && !headStrong.has(x.day)) lost.push(`${x.day} (${x.sources.join(', ')})`);
    }
  }
  if (lost.length) out.push(`${lost[0]} has a strong touch in the base schedule and none in this one (${lost.length} such days): a strong touch is never removed or downgraded to a weak source`);
  return out;
}

/** Sources strong in the base that are weak or missing in the head (a strength is only ever kept or raised). */
function strengthRefusals(baseMap, headMap = STRENGTH) {
  return Object.entries(baseMap).filter(([k, v]) => v === 'strong' && headMap[k] !== 'strong').map(([k]) => `source ${k} is strong in the base and ${headMap[k] || 'missing'} here: a strength is never lowered`);
}

/** The last argument as options when it is a plain { strength, schedule } object (not a { from, to } window). */
const OPTION_KEYS = Object.freeze(['strength', 'schedule', 'sessions']);
function takeOptions(args) {
  const last = args.at(-1);
  const plain = last && typeof last === 'object' && !Array.isArray(last) && !(last instanceof Date);
  if (!plain || !(args.length > 1) || 'from' in last || 'to' in last) return { opts: {}, rest: args };
  if ('learning' in last) throw new Error('a schedule goes in the options, { schedule }, not as a positional argument');
  const bad = Object.keys(last).filter(k => !OPTION_KEYS.includes(k));
  if (bad.length) throw new Error(`unknown option ${bad.join(', ')} (${OPTION_KEYS.join(', ')})`);
  return { opts: last, rest: args.slice(0, -1) };
}

/** A window from the forms, with the schedule from the options. */
function windowOf(rest, schedule_) {
  const [a] = rest;
  const form = Array.isArray(a) || (a && typeof a === 'object' && !(a instanceof Date)) ? [a, schedule_] : [rest[0], rest[1], schedule_];
  return window(form, true);
}

function touchedDays(...args) {
  const { opts, rest } = takeOptions(args);
  const strength = opts.strength === undefined ? 'any' : opts.strength;
  if (strength !== 'any' && strength !== 'strong') throw new Error(`strength: strong or any, not ${JSON.stringify(strength)}`);
  const s = opts.schedule || schedule.current();
  const [first] = rest;
  let w;
  let names = null;
  if (typeof first === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(first)) {
    const r = s.learning.reserved.find(x => x.name === first);
    if (!r) throw new Error(`no reserved range "${first}" (${s.learning.reserved.map(x => x.name).join(', ')})`);
    names = [r];
    w = { first: r.window[0], last: r.window[1] };
  } else {
    w = windowOf(rest, s);
  }
  const rows = new Map();
  const add = (day, src) => {
    if (strength === 'strong' && STRENGTH[src] !== 'strong') return;
    const r = rows.get(day) || { day, sources: [] };
    if (!r.sources.includes(src)) r.sources.push(src);
    rows.set(day, r);
  };
  const inW = d => d >= w.first && (names ? d < w.last : d <= w.last);
  for (const r of names || s.learning.reserved) {
    for (const e of r.touched || []) {
      if (e.days) for (const d of e.days) { if (inW(d)) add(d, e.source); }
      else for (let d = e.window[0]; d < e.window[1]; d = next(d)) { if (inW(d) && schedule.isWeekday(d)) add(d, e.source); }
    }
  }
  return [...rows.values()].sort((x, y) => (x.day < y.day ? -1 : 1));
}

/**
 * The judge days of a window with no STRONG touch (a weak-only day is clean), sorted. `opts.sessions` is required: the
 * caller's data-store session dates for the window (this module holds no calendar, so there is no weekday fallback);
 * every one must be a weekday session date inside the window.
 */
function cleanDays(...args) {
  const { opts, rest } = takeOptions(args);
  const s = opts.schedule || schedule.current();
  const w = windowOf(rest, s);
  if (!Array.isArray(opts.sessions)) throw new Error('cleanDays needs { sessions }: the data-store session dates of the window (no weekday fallback)');
  const splits = require('./splits');
  for (const d of opts.sessions) {
    let day;
    try { day = splits.sessionDate(d); } catch (_e) { day = null; }
    if (typeof d !== 'string' || day !== d) throw new Error(`sessions: ${JSON.stringify(d)} is not a session date YYYY-MM-DD`);
    if (!schedule.isWeekday(d)) throw new Error(`sessions: ${d} is not a weekday`);
    if (d < w.first || d > w.last) throw new Error(`sessions: ${d} is outside the window ${w.first}..${w.last}`);
  }
  const strong = new Set(touchedDays({ from: w.first, to: next(w.last) }, { strength: 'strong', schedule: s }).map(x => x.day));
  return [...opts.sessions].filter(d => !strong.has(d) && classify(d, d, s).use === 'judge').sort();
}

module.exports = { lessonUse, lessonDay, lessonDays, judgeWindowsOk, reservedRanges, touchedDays, cleanDays, embargoRefusals, monotonicRefusals, strengthRefusals, STRENGTH, SOURCES: schedule.SOURCES };
