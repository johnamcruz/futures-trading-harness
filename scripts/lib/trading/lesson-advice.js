'use strict';

/**
 * Journaled lessons are advice with their record, never rules (rules/trading/journaling.md defines it).
 *
 * Scope: a lesson counts only in its own run: written at or before `now` (a replay's clock: never a later run's or the
 * live account's lesson in the same journal). It persists across a continuous combine's attempts (the lesson from a
 * blow is the one to learn from). Fail safe: an undated lesson, or a `now` that isn't a time, is never shown.
 *
 * Its record, so it can't seal itself: since its date and up to `now`, the trades taken on its setup (the journal's
 * graded reviews, on its side when the lesson names one) and the composed plans walked forward model-free
 * (lesson-shadow.js), taken or not, on its side and its symbol: every such plan, not only those its condition names
 * (the shadow lines carry no bar facts), and labelled so. Its verdict: under config/runner.json prompt.lessonMinPlans
 * plans, provisional; past it, only a lesson with a side and a direction and NO condition (its claim is the population
 * counted) is judged: the plans' summed R supports or contradicts it ("contradicted by n=... since <date>"). A
 * conditional lesson shows the numbers labelled "condition unchecked", no verdict; so does one of no clear direction.
 * Reviewer PROSE never reaches the head or a role: a lesson's text and a review's remark can say anything (22 of the
 * 28 lessons of a real replay were exit, target or stop steers), and no text filter holds. What reaches the trader is
 * the closed vocabulary only, as tags and counts: a lesson shows its day, its record and its allowed content tags
 * (adviceText without `prose`), a mistake shows as "<tag> in N of the last M reviewed trades". The allowed tags are
 * chased, no-stop, rule-break, the entry filter's no-narrative, off-level and weak-flow, read:<name> (name from READS_ALLOWED: the STATE read's cites and the stop run),
 * decision:<x> (x from DECISIONS), each also as mistake:<form>, and the loss-streak tags (lesson form only); context is a loaded strategy's
 * setup:, a regime: word, a contract root and number-form evidence tags (n:, sample:, E:, evidence:). Any other tag
 * drops the lesson, a lesson with no content tag is dropped, a setup/regime/evidence tag with a free value is dropped
 * alone; what is dropped is counted (leftOutLessons, instincts.js leftOut). The full text (adviceText with `prose`) and the
 * text SCREEN below are for a person at a terminal only (scripts/lessons.js), labelled so.
 * Direction reads only explicit words (against: skip, avoid, stand aside, pass on, don't take, no longs/shorts, never
 * long/short; for: favour, prefer, take); "stop", "failed", "lost" are facts, not directions. A lesson that names no
 * condition the bars can check (a timeframe with a briefing fact: "15m EMA20", "3m trend up"; a session time window:
 * "before 09:45 ET", "first 15 minutes") is flagged broad.
 *
 *   lessonDay(entry)                          the calendar date (YYYY-MM-DD, ET) it was written on, or null (undated)
 *   scopedLessons(entries, { now })           the lessons in scope, oldest first, none about the exit (isExitLesson)
 *   tagClass(tag)                             'content' | 'context' | 'evidence' | null (outside the closed vocabulary)
 *   isAllowedMistake(tag)                     a mistake tag the closed vocabulary allows
 *   leftOutReason(entry)                      why a lesson does not reach the trader (a tag, or no content tag), else null
 *   screenText(text), humanReason(entry)      the human CLI's text screen (a SCREEN pattern's name) and the full reason
 *   scopedLessonsAll(entries, { now })        every lesson in scope (the human CLI)
 *   leftOutLessons(entries, { now })          how many lessons in scope scopedLessons drops
 *   sidesIn(text)                             the sides ('long'/'short') a text names, in order of first mention
 *   lessonSide(entry)                         'long' | 'short' | null (both or neither named)
 *   isBroad(entry)                            true when it names no condition the bars can check
 *   lessonDirection(entry)                    'against' | 'for' | null
 *   lessonRecord(entry, { reviews, shadow, now })  { taken: { n, wins, losses, R }, shadow: { n, ... }, status }
 *   adviceText(entry, record)                 'lesson from <day> (<record>; <status>[; broad]): advice, weigh it: <text>'
 */

const { zonedParts, MARKET_TZ } = require('./clock');
const { entryTime, reviewResult } = require('./journal');
const { specFor } = require('./contracts');
const { READ_CITES } = require('./read-cites');

const MIN_PLANS = require('../tunables').runner().prompt.lessonMinPlans; // config/runner.json

const isLesson = e => Boolean(e) && e.kind === 'lesson';
const timeOf = x => (x instanceof Date ? x.getTime() : Number.isFinite(x) ? x : NaN);
const text = e => String((e && e.text) || '').replace(/\s+/g, ' ').trim();
const tagValue = (e, prefix) => {
  const t = (Array.isArray(e && e.tags) ? e.tags : []).find(x => String(x).toLowerCase().startsWith(`${prefix}:`));
  return t ? String(t).slice(prefix.length + 1) : null;
};
const round = x => Math.round(x * 100) / 100;

// The calendar date in ET when it was written (not the trading day, which turns in the evening).
function lessonDay(entry) {
  const t = entryTime(entry);
  if (!Number.isFinite(t)) return null;
  const p = zonedParts(new Date(t), MARKET_TZ);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

// The closed vocabulary (the trade-review skill teaches it; tests/plugin/reviewer-knows-the-exit.test.js keeps them equal).
// A tag's VALUE is closed too: free words in a tag are prose by another name.
// The entry filter's process errors (trader-process): no clear narrative, an entry off a marked level, a weak or unknown flow signal.
const TAUGHT_MISTAKES = Object.freeze(['chased', 'no-stop', 'rule-break', 'no-narrative', 'off-level', 'weak-flow']);
/** The decisions a decision:<x> tag may name: entry and decision words only, none about an exit or a size. */
const DECISIONS = Object.freeze(['take', 'wait', 'pass', 're-entry', 'early-entry', 'late-entry', 'fade', 'retest', 'reclaim', 'confirm']);
/** The reads a read:<name> tag may name: the state read's own cites (read-cites.js READ_CITES, their one home) and the stop run. */
const READS_ALLOWED = Object.freeze([...Object.keys(READ_CITES), 'stop-run', 'stop-hunt']);
const EVIDENCE_TAG = /^(?:(?:n|sample):\d+|E:[+-]?\d+(?:\.\d+)?R?|evidence:(?:n=)?\d+)$/i;
const REVIEW_TAG = /^(?:result:(?:win|loss|scratch|nofill)|r:[+-]?\d+(?:\.\d+)?|by:runner|grade:[A-F])$/i;
const EVIDENCE_PREFIX = /^(?:n|sample|E|evidence):/i;
let strategyNames = null;
let strategyNamesKey = null;
let callEnv = null;
/** Runs `fn` with `env` (a tool call's own: ctx.env) as the environment strategies are loaded from; the process's otherwise. */
function withEnv(env, fn) {
  const before = callEnv;
  callEnv = env;
  try { return fn(); } finally { callEnv = before; }
}
/**
 * The names of the strategies loaded now (the loader's: strategies/ and FTH_STRATEGIES_DIRS, the call's env or the
 * process's); the only values a setup: tag may take. Cached per process and per FTH_STRATEGIES_DIRS, not refreshed within a
 * run: a strategy is edited by the user, never inside an autonomous run, and a restart reads the new set.
 */
function knownSetups() {
  const env = callEnv || process.env;
  const key = env.FTH_STRATEGIES_DIRS || '';
  if (strategyNames === null || strategyNamesKey !== key) {
    try { strategyNames = new Set(require('./strategies').loadStrategies(require('path').resolve(__dirname, '..', '..', '..'), env).strategies.map(x => x.name)); } catch (_err) { strategyNames = new Set(); }
    strategyNamesKey = key;
  }
  return strategyNames;
}
const isKnownSetup = name => knownSetups().has(String(name));
const isKnownRegime = name => require('./regime').TAGS.includes(String(name));
/**
 * 'content' (a read, a decision, a taught mistake, a loss-streak lesson), 'context' (a loaded strategy's setup, a regime
 * word, a contract root), 'evidence' (a number form), 'badvalue' (a setup:, regime: or evidence tag whose value is outside
 * its closed set: the tag is dropped and counted, the lesson stays), or null (outside the vocabulary: the lesson is dropped).
 */
function tagClass(t) {
  const s = String(t);
  const v = /^([^:]+):(.*)$/.exec(s);
  if (EVIDENCE_TAG.test(s)) return 'evidence';
  if (EVIDENCE_PREFIX.test(s)) return 'badvalue';
  if (v && /^setup$/i.test(v[1])) return isKnownSetup(v[2]) ? 'context' : 'badvalue';
  if (v && /^regime$/i.test(v[1])) return isKnownRegime(v[2]) ? 'context' : 'badvalue';
  if (specFor(s) || (/^([A-Z0-9]+):\d{4}-\d{2}$/.exec(s) && specFor(/^([A-Z0-9]+):/.exec(s)[1]))) return 'context'; // a contract root, or its dated form (NQ:2026-03)
  if (REVIEW_TAG.test(s)) return 'context'; // the runner's and the reviewer's result, R, grade and runner tags
  if (TAUGHT_MISTAKES.some(k => s.toLowerCase() === `mistake:${k}`)) return 'content';
  if (/^(?:lesson:)?loss-streak-(?:pass|stop)$/i.test(s)) return 'content';
  const r = /^(?:mistake:)?read:(.+)$/i.exec(s);
  if (r) return READS_ALLOWED.includes(r[1].toLowerCase()) ? 'content' : null;
  const d = /^(?:mistake:)?decision:(.+)$/i.exec(s);
  if (d) return DECISIONS.includes(d[1].toLowerCase()) ? 'content' : null;
  return null;
}
const isAllowedMistake = t => /^mistake:/i.test(String(t)) && tagClass(t) === 'content';
const isAllowedLessonTag = t => ['content', 'context', 'evidence'].includes(tagClass(t));

// The small, high-precision screen for a text that states an exit or size steer (one phrase per pattern, none of
// them read language: "large print size at the offer", "the move stops at the high", "a trail of lower highs").
const SCREEN = Object.freeze({
  tp: /\bTP\b/, sl: /\bSL\b/, profittarget: /\bprofit[- ]targets?\b/i, takeprofit: /\btake[- ]profit\b/i,
  targetorder: /\btarget\s+orders?\b/i, targetleg: /\btarget\s+legs?\b/i, targetworking: /\btarget\s+working\b/i, targetcancel: /\btarget\s+(?:was\s+)?cancel/i,
  keeptarget: /\bkeep\w*\s+(?:\w+\s+)?target\b/i, canceltarget: /\bcancel\w*\s+(?:\w+\s+)?target\b/i, replacetarget: /\breplac\w*\s+(?:\w+\s+)?target\b/i,
  heldtarget: /\bh[eo]ld\w*\s+to\s+the\s+target\b/i, journalexit: /\bjournal\w*\s+the\s+replacement\s+exit\b/i, replacementexit: /\breplacement\s+exits?\b/i,
  beupper: /\bto\s+BE\b/, breakeven: /\bto\s+break[- ]?even\b(?!\s+level)/i, stoploss: /\bstop[- ]?loss\b/i, stopplacement: /\bstop\s+placement\b/i,
  stoproom: /\bstop\s+(?:more\s+)?room\b/i, stoptight: /\bstop\s+\w+\s+too\s+tight\b/i, stopwide: /\bstop\s+\w+\s+too\s+wide\b/i, widerstop: /\bwider\s+stops?\b/i, tighterstop: /\btighter\s+stops?\b/i,
  raisestop: /\brais\w*\s+the\s+stop\b/i, tightenstop: /\btighten\w*\s+the\s+stop\b/i, widenstop: /\bwiden\w*\s+the\s+stop\b/i, trailstop: /\btrail\w*\s+the\s+stop\b/i,
  trailbehind: /\btrail\w*\s+behind\b/i, aimhigher: /\baim\s+higher\b/i, rtarget: /\b\d(?:\.\d)?R\s+targets?\b/i,
  closehalf: /\bclos[ei]\w*\s+(?:out\s+)?half\b/i, takehalf: /\btake\s+half\b/i, halfoff: /\bhalf\s+off\b/i, halfsize: /\bhalf\s+size\b/i,
  letwinner: /\blet\w*\s+(?:the\s+)?winners?\b/i, letitrun: /\blet\w*\s+it\s+run\b/i, winnersride: /\bwinners?\s+ride\b/i,
  addwinners: /\badd\w*\s+to\s+(?:the\s+)?winners?\b/i, pyramid: /\bpyramid/i, doubleup: /\bdouble\s+up\b/i,
  exitmarket: /\bexit\s+at\s+market\b/i, closetrade: /\bclos[ei]\w*\s+the\s+trade\b/i, getout: /\bget\s+out\s+at\b/i, bail: /\bbail\w*\s+at\b/i, cashout: /\bcash\w*\s+out\b/i,
  fewercontracts: /\bfewer\s+contracts?\b/i, downcontracts: /\bdown\s+to\s+\d+\s+contracts?\b/i, trademnq: /\btrad\w*\s+\d+\s+MNQ\b/i, tradecontracts: /\btrad\w*\s+\d+\s+contracts?\b/i,
  contractcount: /\bcontract\s+count\b/i, contractsize: /\bcontract\s+size\b/i, usesize: /\buse\s+\w+\s+size\b/i,
  tradesmaller: /\btrade\s+smaller\b/i, tradebigger: /\btrade\s+bigger\b/i, positionsize: /\bposition\s+siz/i, sizedown: /\bsiz\w*\s+down\b/i, oversized: /\bwas\s+over[- ]?sized\b/i,
  halverisk: /\bhalv\w*\s+(?:\w+\s+)?risk\b/i, lessrisk: /\brisk\w*\s+less\b/i, riskpertrade: /\brisk[- ]per[- ]trade\b/i,
  planshift: /\bplan[- ]drift\b/i, thenunderscore: /\b\w+_then_\w+\b/, targetkey: /\btarget_\w+/, trailkey: /\btrail_\w+/, exitkey: /\bexit_\w+/, lockkey: /\block_\w+/, stopkey: /\bstop_\w+/,
});
const screenText = t => { const s = String(t || ''); return Object.keys(SCREEN).find(k => SCREEN[k].test(s)) || null; };
const tagsOf = e => (Array.isArray(e && e.tags) ? e.tags : []).map(String);
/** Why a lesson does not reach the trader: a tag outside the vocabulary, or no content tag at all; else null. */
function leftOutReason(e) {
  const tags = tagsOf(e);
  const bad = tags.find(t => tagClass(t) === null); // a bad VALUE (badvalue) drops the tag, not the lesson
  if (bad) return `tag ${bad}`;
  return tags.some(t => tagClass(t) === 'content') ? null : 'no read, decision or mistake tag';
}
const isExitLesson = e => leftOutReason(e) !== null;
/** The setup:, regime: and evidence tags of an entry whose value is outside its closed set: dropped from every surface and counted. */
const badValueTags = e => tagsOf(e).filter(t => tagClass(t) === 'badvalue');
/**
 * Today's reviews as a role's pre-read shows them: no review text at all, only each review's order, its result, R, grade,
 * runner and paper tags and the closed-vocabulary tags (the loss streak and results are what phase 1 reads).
 */
function reviewTagView(entries) {
  const keep = t => /^paper$/i.test(t) || isAllowedLessonTag(t);
  return (Array.isArray(entries) ? entries : []).filter(e => e && e.kind === 'review').map(e => ({ kind: 'review', ...entryFacts(e), tags: tagsOf(e).filter(keep) }));
}

const TIMESTAMP = /^(?=.{16,40}$)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})$/;
const BROKER_ID = /^(?=.{1,24}$)[A-Z0-9]+(?:\.[A-Z0-9]+){1,5}$/;
/**
 * The facts of an entry a trader may see: its time, its contract and its order id, each only in the form of its own kind of
 * value. They are a model's to write too (journal_add takes a contractId): a contract shows only as a standard name (MNQ,
 * NQ:2026-03) or an uppercase dotted broker id up to 24 characters, an order id as an integer, a time as a timestamp;
 * anything else is left out (the entry's tags stay). The one sanitiser: the tags view of every surface uses it.
 */
function entryFacts(e) {
  const x = e || {};
  const c = x.contractId;
  const contract = typeof c === 'string' && (BROKER_ID.test(c) || require('../broker/translator').isStandardName(c));
  return {
    ...(typeof x.ts === 'string' && TIMESTAMP.test(x.ts) ? { ts: x.ts } : {}),
    ...(contract ? { contractId: c } : {}),
    ...(Number.isInteger(x.orderId) ? { orderId: x.orderId } : {}),
  };
}

/** The human CLI's label: the vocabulary's reason, else the text screen's pattern (a lesson that states an exit or size steer). */
const humanReason = e => leftOutReason(e) || (screenText(text(e)) ? `text ${screenText(text(e))}` : null);

const inScope = (entries, now) => {
  const at = timeOf(now);
  return !Array.isArray(entries) || !Number.isFinite(at) ? [] : entries.filter(e => isLesson(e) && Number.isFinite(entryTime(e)) && entryTime(e) <= at);
};
function scopedLessons(entries, { now = null } = {}) {
  return inScope(entries, now).filter(e => !isExitLesson(e));
}
/** Every lesson in scope, whatever its tags (the human CLI: a person reads them all, labelled). */
const scopedLessonsAll = (entries, { now = null } = {}) => inScope(entries, now);
/** How many lessons in scope were left out for speaking about the exit or the size: counted, never silent. */
const leftOutLessons = (entries, { now = null } = {}) => inScope(entries, now).filter(isExitLesson).length;

/** The sides a text names, in order of first mention (the one side regex: recentTrades reads the first, a lesson both). */
const sidesIn = s => [...new Set([...String(s || '').matchAll(/\b(long|short)s?\b/gi)].map(m => m[1].toLowerCase()))];
function sideIn(s) {
  const sides = sidesIn(s);
  return sides.length === 1 ? sides[0] : null;
}
const lessonSide = entry => sideIn(text(entry));

// A condition the bars can check: a timeframe with a briefing fact about it, at most four words apart ("15m EMA20",
// "3m trend up", "15m not in a fresh CHoCH down", "15m close below"); a timeframe or a word alone is no condition.
const GAP = '(?:the|its|a|not|fresh|in|is|was|below|above|at)';
const CONDITION = new RegExp(`\\b(?:\\d{1,2}m|[14]h)\\b[\\s:,-]+(?:${GAP}\\s+){0,4}(?:trend|choch|bos|ema\\d+|vwap|supertrend|fvg|swing|structure|close\\s+(?:above|below))\\b`, 'i');
// A session time window is a condition too: "before 09:45 ET", "after 14:00", "the first 15 minutes".
const TIME_WINDOW = /\b(?:before|after|until|from)\s+\d{1,2}:\d{2}\b|\b\d{1,2}:\d{2}\s*(?:-|to)\s*\d{1,2}:\d{2}\b|\bfirst\s+\d+\s*(?:min(?:ute)?s?)\b/i;
const isBroad = entry => !CONDITION.test(text(entry)) && !TIME_WINDOW.test(text(entry));
// Any further clause narrows the claim past "all composed plans on its side": its verdict can't be read from them.
const CLAUSE = /\b(?:when|while|with|without|after|before|if|unless|during|above|below|under|until|into|once|only|except|on the|at the|in a)\b/i;
const isUnconditional = entry => isBroad(entry) && !CLAUSE.test(text(entry));

// Against a setup, by explicit words only: "skip", "avoid", "stand aside", "pass on", "don't take", "no longs", "never
// long"; for one: "favour", "prefer", "take" (not after a negation). "stop", "failed", "lost" are facts about trades,
// not directions: anything else gives no direction. A negated avoid-word ("don't skip") gives none either.
const NEG = "(?:don'?t|do not|never|no|rarely)";
const AVOID = '(?:skip|avoid|stand aside|pass on)';
const AGAINST = new RegExp(`\\b(?:${AVOID}|${NEG}(?:\\s+\\w+)?\\s+(?:tak(?:e|es|ing)|favou?r|prefer)\\w*|${NEG}\\s+(?:longs?|shorts?)|never\\s+(?:go\\s+)?(?:long|short))\\b`, 'i');
const NEGATED = new RegExp(`\\b${NEG}\\s+(?:\\w+\\s+)?${AVOID}\\b`, 'i');
const FOR = new RegExp(`(?<!${NEG}\\s(?:\\w+\\s)?)\\b(?:favou?r\\w*|prefer\\w*|tak(?:e|es|ing))\\b`, 'i');
function lessonDirection(entry) {
  if (NEGATED.test(text(entry))) return null;
  const a = AGAINST.test(text(entry));
  const f = FOR.test(text(entry));
  return a === f ? null : a ? 'against' : 'for';
}

const tally = rs => ({ n: rs.length, wins: rs.filter(r => r > 0).length, losses: rs.filter(r => r < 0).length, R: round(rs.reduce((a, b) => a + b, 0)) });

/** The composed plans after `since` on `side` (any when null) and `roots` (any when empty), one open at a time per side. */
function plansSince(shadow, since, side, roots = []) {
  const busy = {};
  const out = [];
  for (const x of [...(shadow || [])].sort((a, b) => Date.parse(a.entryTime || a.at) - Date.parse(b.entryTime || b.at))) {
    const t = Date.parse(x.entryTime || '');
    if (!Number.isFinite(x.R) || !Number.isFinite(t) || Date.parse(x.at) < since || (side && x.side !== side)) continue;
    if (roots.length && !roots.includes(String(x.root || ''))) continue;
    if (busy[x.side] && t < busy[x.side]) continue;
    busy[x.side] = Date.parse(x.exitTime);
    out.push(x.R);
  }
  return out;
}

function lessonRecord(entry, { reviews = [], shadow = [], now = null } = {}) {
  const since = entryTime(entry);
  const until = Number.isFinite(timeOf(now)) ? timeOf(now) : -Infinity; // no clock: nothing counts
  const side = lessonSide(entry);
  const setup = tagValue(entry, 'setup');
  // Its symbol tags (as the journaling rule tags it: "MNQ"): only a tag that names a contract root (contracts.js) or a
  // symbol the plans are of, so a tag like "ORB" or "RTH" never filters every plan out.
  const known = new Set((shadow || []).map(x => String(x.root || '')));
  const roots = (Array.isArray(entry && entry.tags) ? entry.tags : []).map(String).filter(t => known.has(t) || (t === t.toUpperCase() && specFor(t)));
  const rOf = r => { const v = Number(tagValue(r, 'r')); return Number.isFinite(v) ? v : reviewResult(r) === 'win' ? 1 : reviewResult(r) === 'loss' ? -1 : 0; };
  const inScope = r => entryTime(r) >= since && entryTime(r) <= until;
  const taken = (reviews || []).filter(r => inScope(r) && (!setup || tagValue(r, 'setup') === setup) && (!side || sideIn(text(r)) === side)).map(rOf);
  const plans = tally(plansSince((shadow || []).filter(x => Date.parse(x.exitTime) <= until), since, side, roots));
  // A verdict only where the counted population is the lesson's claim: a side, a direction, and no condition.
  const dir = side && isUnconditional(entry) ? lessonDirection(entry) : null;
  const backed = dir === 'against' ? plans.R <= 0 : plans.R > 0;
  const status = plans.n < MIN_PLANS ? 'provisional'
    : !dir ? 'no verdict' : backed ? `supported by n=${plans.n}` : `contradicted by n=${plans.n} since ${lessonDay(entry)}`;
  return { taken: tally(taken), shadow: plans, side, status };
}

const recText = (label, t) => `${label} n=${t.n}${t.n ? `, ${t.wins}W/${t.losses}L, ${t.R >= 0 ? '+' : ''}${t.R}R` : ''}`;

/**
 * A lesson as the trader or a role reads it: its day, its record, and its content tags, never its words. With `prose` (the
 * human CLI only) the reviewer's text follows, "advice, weigh it: <text>".
 */
function adviceText(entry, record = null, { prose = false } = {}) {
  const rec = record || lessonRecord(entry);
  const broad = isBroad(entry) ? '; broad: names no condition the bars can check' : '';
  const plans = `all composed ${rec.side ? `${rec.side}s` : 'plans'} since`;
  const head = `lesson from ${lessonDay(entry) || 'an unknown day'} (${recText('taken since', rec.taken)}; ${recText(plans, rec.shadow)}${isUnconditional(entry) ? '' : ', condition unchecked'}; ${rec.status}${broad})`;
  return prose ? `${head}: advice, weigh it: ${text(entry)}` : `${head}: ${tagsOf(entry).filter(t => tagClass(t) === 'content').join(', ')}`;
}

module.exports = { lessonDay, scopedLessons, scopedLessonsAll, leftOutLessons, leftOutReason, humanReason, isExitLesson, tagClass, isAllowedMistake, isAllowedLessonTag, isKnownSetup, isKnownRegime, badValueTags, withEnv, reviewTagView, entryFacts, screenText, SCREEN, TAUGHT_MISTAKES, DECISIONS, READS_ALLOWED, sidesIn, lessonSide, lessonDirection, isBroad, lessonRecord, adviceText };
