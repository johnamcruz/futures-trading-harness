'use strict';

/**
 * The confluence census: of the setups that passed compose_check, what each did by its confluence count, so a minimum
 * count (any 4 of 6, or structure required) can be measured against dollars before anything gates on it. Reads the
 * experience log's lines (experience-log.js), each carrying the head trader's `confluence` record (trading/
 * confluence-read.js) and its outcome. Measurement only: nothing that decides reads this.
 *
 * A line is `took` (entered: the real round trip), `passed` (the model's own pass: its counterfactual on the bars after
 * it), or `other` (not taken for a reason that wasn't its choice: a veto, a refusal, an unfilled order, a runner skip;
 * counted apart, never in either). A counterfactual that never filled (R null, or filled false) is counted as `unfilled`
 * and adds no dollars; an entered trade with no R (still open, or no planned risk) is `open`: filled, unscored. Dollars are the outcome's R x the record's stop in ticks x the tick value, per contract (`usdPerContract`,
 * comparable between took and passed) and at the size (`usd`: the contracts filled for a trade, the record's suggested
 * size for a pass). Long and short are never pooled.
 *
 *   countOf(line, rule)        the line's { for, against, neutral } (confluence.counts), or null (unknown)
 *   byForCount(lines, { specOf, rule })   { long: { <for>|unknown: bucket }, short: { ... } }; bucket: { took, passed, other }
 *                              each { n, filled, unfilled, R, usd, usdPerContract } (sums; null dollars unknown)
 *   passes(line, rule)         whether a line meets a rule: { minFor, required: [categories voted for], maxAgainst }
 *                              (a rule over the six votes; unknown when the line has no votes it needs) -> true | false | null
 *   byRule(lines, rule, opts)  the same buckets for lines meeting the rule, those failing it and those it can't read
 *
 * `specOf(root)` -> { tickSize, tickValue } (the broker's recorded specs: trading/broker-specs.js liveSpecs), or null:
 * dollars are then null.
 */

const { CATEGORIES } = require('../trading/confluence-read');
const { ownPass } = require('./pass-class');

const num = x => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const UNKNOWN = 'unknown';

/** The line's counts, or null when the cycle's confluence is unknown (no line, or nothing readable). */
function countOf(line) {
  const c = isObj(line) && isObj(line.confluence) ? line.confluence : null;
  const k = c && isObj(c.counts) ? c.counts : null;
  return k && [k.for, k.against, k.neutral].every(x => Number.isInteger(x)) ? k : null;
}

/** The line's six votes, or null unless the line states a vote for each of them. */
function votesOf(line) {
  const v = isObj(line) && isObj(line.confluence) && isObj(line.confluence.votes) ? line.confluence.votes : null;
  return v && CATEGORIES.every(c => ['for', 'against', 'neutral'].includes(v[c])) ? v : null;
}

const empty = () => ({ n: 0, filled: 0, unfilled: 0, open: 0, R: 0, usd: 0, usdPerContract: 0, dollarsKnown: 0 });
const OPEN = Object.freeze({ open: true });

/**
 * The line's { R, usd, usdPerContract } at the outcome; null for one that never filled (a counterfactual with no fill, or
 * filled false whatever its R); OPEN for an entered trade with no R (still open, or no planned risk): filled, unscored.
 */
function resultOf(line, specOf) {
  const o = isObj(line.outcome) ? line.outcome : null;
  const R = o ? num(o.R) : null;
  if (o && o.filled === false) return null;
  if (R === null) return line.decision === 'entered' ? OPEN : null;
  const p = isObj(line.plan) ? line.plan : {};
  const spec = typeof specOf === 'function' ? specOf(line.root) : null;
  const tick = spec ? num(spec.tickSize) : null;
  const tv = spec ? num(spec.tickValue) : null;
  const stop = num(p.stop);
  const entry = num(p.entry);
  const ticks = tick > 0 && stop !== null && entry !== null ? Math.abs(entry - stop) / tick : null;
  const perContract = ticks !== null && tv > 0 ? R * ticks * tv : null;
  const size = line.decision === 'entered' && o ? num(o.size) : num(p.size);
  return { R, usdPerContract: perContract, usd: perContract !== null && size !== null ? perContract * size : null };
}

function add(bucket, res) {
  bucket.n += 1;
  if (!res) { bucket.unfilled += 1; return; }
  if (res === OPEN) { bucket.open += 1; return; }
  bucket.filled += 1;
  bucket.R += res.R;
  if (res.usd !== null) { bucket.usd += res.usd; bucket.usdPerContract += res.usdPerContract; bucket.dollarsKnown += 1; }
}

const round = x => Math.round(x * 100) / 100;
const finish = b => ({ ...b, R: round(b.R), usd: round(b.usd), usdPerContract: round(b.usdPerContract) });

/** Which side of the census a line is on: took, passed (the model's own), or other; null for a line that isn't a decision of a record. */
function kindOf(line) {
  if (!isObj(line) || !['long', 'short'].includes(line.side)) return null;
  if (line.decision === 'entered') return 'took';
  if (line.decision === 'passed' && ownPass(line)) return 'passed';
  return line.decision === 'passed' || line.decision === 'refused' ? 'other' : null;
}

function tally(lines, keyOf, specOf) {
  const out = { long: {}, short: {} };
  for (const line of lines) {
    const kind = kindOf(line);
    if (!kind) continue;
    const key = keyOf(line);
    const side = out[line.side];
    side[key] = side[key] || { took: empty(), passed: empty(), other: empty() };
    add(side[key][kind], resultOf(line, specOf));
  }
  for (const side of Object.values(out)) for (const b of Object.values(side)) for (const k of Object.keys(b)) b[k] = finish(b[k]);
  return out;
}

/** The census by the count of categories voting for: long and short apart; `unknown` for a line with no readable count. */
function byForCount(lines, { specOf = null } = {}) {
  return tally(lines, l => { const c = countOf(l); return c ? String(c.for) : UNKNOWN; }, specOf);
}

/** Whether a line's votes meet a rule { minFor, required: [categories that must vote for], maxAgainst }: true, false, or null when unreadable. */
function passes(line, rule = {}) {
  const v = votesOf(line);
  const c = countOf(line);
  const required = Array.isArray(rule.required) ? rule.required : [];
  // The totals alone decide a rule that needs no category (any 4 of 6); a category rule needs all six votes.
  if (required.length || !c) { if (!v) return null; }
  const k = v ? { for: CATEGORIES.filter(x => v[x] === 'for').length, against: CATEGORIES.filter(x => v[x] === 'against').length } : c;
  if (Number.isInteger(rule.minFor) && k.for < rule.minFor) return false;
  if (Number.isInteger(rule.maxAgainst) && k.against > rule.maxAgainst) return false;
  return required.every(x => v[x] === 'for');
}

/** The census of the lines that meet the rule, those that fail it and those it can't read (no votes). */
function byRule(lines, rule, { specOf = null } = {}) {
  const part = want => lines.filter(l => passes(l, rule) === want);
  return { meets: tally(part(true), () => 'all', specOf), fails: tally(part(false), () => 'all', specOf), unreadable: tally(part(null), () => 'all', specOf) };
}

module.exports = { countOf, votesOf, byForCount, passes, byRule, kindOf };
