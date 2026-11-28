'use strict';

/**
 * The head trader's confluence count of a cycle, read from its own PLAN's step 5 line and recorded per category, for
 * measurement only (confluence-counting skill: six categories, one vote each, for + against + neutral = 6). So a minimum
 * count (any 4 of 6, or structure required) can later be computed offline against what each setup did (learning/
 * confluence-census.js). No check, tool, runner step, gate or order path reads it: a cycle without the line (or with a
 * broken one) runs exactly as before, and the record then says `unknown` with why.
 *
 *   5 Confluence: for 4, against 1, neutral 1: structure for, location for, liquidity neutral, trigger for, participation against, context for
 *
 * The totals are read from `for <n>, against <n>, neutral <n>`; the votes from the tail, `<category> <for|against|neutral>`
 * (`:` or `=` between also read; case, markdown marks and a trailing period aside). A category not stated, or stated with
 * another word, is `unknown`, never guessed or filled from the totals. An older line's tail (`structure, level, trigger`,
 * names without votes: the line as the skill's template reads today) states no vote: the totals stand alone (status
 * `totals`), the names kept as written in `listed` (any tail item that is not a vote), never mapped to a category.
 *
 *   status   read      all six categories voted
 *            partial   some voted
 *            totals    the totals only
 *            unknown   no line, or nothing readable (why says)
 *   totals   { for, against, neutral } as written, or null; totalsValid: whether they add to the six categories (null: none
 *            written; invalid totals give no count unless all six votes are stated); totalsMatch: whether six votes add to them (null when not all six)
 *   counts   { for, against, neutral }: from the six votes when all are stated, else the written totals, else null
 *
 * A line is cut before it is read, the stored `line` and each `listed` name cut again (a degenerate output costs a bounded
 * read and a small record).
 *
 * Several lines (a draft, then the final PLAN): the last readable one, `lines` counting them all.
 *
 *   parseConfluenceLine(text)   { status, why?, line, lines, votes, listed, totals, totalsMatch, counts }
 *   cycleConfluenceRead({ text, context })   the cycle log's record (+ symbol, bar of the cycle's first symbol); never throws
 */

const CATEGORIES = Object.freeze(['structure', 'location', 'liquidity', 'trigger', 'participation', 'context']);
const VOTES = Object.freeze(['for', 'against', 'neutral']);
const UNKNOWN = 'unknown';

const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

// The label: `Confluence` at the line's start after markdown marks, a list mark or a pipe, an optional step number, then ':'.
const LABEL = /^[\s>#*_`|+\-•]*(?:\d+[.)]?[\s>#*_`|]*)?Confluence[*_`]*\s*:(.*)$/i;
// Each separator is one optional mark with its own spaces, so no two adjacent parts can match the same run (no backtracking).
const TOTALS = /\bfor\s*(?:[:=]\s*)?(\d+)\s*(?:[,;]\s*)?against\s*(?:[:=]\s*)?(\d+)\s*(?:[,;]\s*)?neutral\s*(?:[:=]\s*)?(\d+)/i;

// The bounds of a read, as patterns: a line read, the line kept in the record, a listed name kept.
const READ_LINE = /^[\s\S]{0,2000}/;
const KEEP_LINE = /^[\s\S]{0,200}/;
const KEEP_NAME = /^[\s\S]{0,40}/;
const cut = (text, re) => re.exec(text)[0];

const plain = s => String(s).toLowerCase().replace(/[`*_"']/g, '').replace(/[:=]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');

function readLine(rest) {
  const m = TOTALS.exec(rest);
  const totals = m ? { for: Number(m[1]), against: Number(m[2]), neutral: Number(m[3]) } : null;
  const tail = m ? rest.slice(m.index + m[0].length) : rest;
  const votes = Object.fromEntries(CATEGORIES.map(c => [c, UNKNOWN]));
  const stated = new Set();
  const listed = [];
  for (const item of tail.split(/[,;|]/).map(plain).filter(Boolean)) {
    const [name, word, ...more] = item.split(' ');
    if (!CATEGORIES.includes(name) || more.length || !VOTES.includes(word)) { listed.push(cut(item, KEEP_NAME)); continue; }
    // The same category voted two ways states no vote.
    if (stated.has(name) && votes[name] !== word) votes[name] = UNKNOWN;
    else if (!stated.has(name)) votes[name] = word;
    stated.add(name);
  }
  return { totals, votes, listed: listed.slice(0, CATEGORIES.length * 2), voted: CATEGORIES.filter(c => votes[c] !== UNKNOWN).length };
}

function parseConfluenceLine(text) {
  // A line is cut before it is matched: a degenerate output (a whitespace loop) never costs more than a bounded read.
  const lines = String(text === null || text === undefined ? '' : text).replace(/\r\n|[\r\u2028\u2029\u0085]/g, '\n').split('\n').map(l => cut(l, READ_LINE));
  const found = lines.map(l => ({ l, m: LABEL.exec(l) })).filter(x => x.m);
  const none = why => ({ status: UNKNOWN, why, line: found.length ? cut(found[found.length - 1].l.trim(), KEEP_LINE) : null, lines: found.length, votes: null, listed: [], totals: null, totalsValid: null, totalsMatch: null, counts: null });
  if (!found.length) return none('no Confluence line');
  const read = found.map(x => ({ ...readLine(x.m[1]), line: cut(x.l.trim(), KEEP_LINE) })).filter(r => r.totals || r.voted);
  if (!read.length) return none('no totals or votes in the Confluence line');
  const last = read[read.length - 1];
  const all = last.voted === CATEGORIES.length;
  const tally = all ? Object.fromEntries(VOTES.map(v => [v, CATEGORIES.filter(c => last.votes[c] === v).length])) : null;
  // Totals that don't add up to the six categories are no count (flagged); the six votes, when all stated, win over them.
  const totalsValid = last.totals ? last.totals.for + last.totals.against + last.totals.neutral === CATEGORIES.length : null;
  const totalsMatch = all && last.totals ? VOTES.every(v => tally[v] === last.totals[v]) : null;
  return {
    status: all ? 'read' : last.voted ? 'partial' : 'totals', line: last.line, lines: found.length,
    votes: last.voted ? last.votes : null, listed: last.listed, totals: last.totals, totalsValid, totalsMatch, counts: tally || (totalsValid ? last.totals : null),
  };
}

/** The cycle log's record: the line parsed from the head's own text, with the cycle's first symbol and its bar. Never throws. */
function cycleConfluenceRead({ text, context = null }) {
  try {
    const s = (isObj(context) && Array.isArray(context.symbols) ? context.symbols : []).find(x => isObj(x) && x.symbol) || null;
    return { ...parseConfluenceLine(text), symbol: s ? s.symbol : null, bar: s && isObj(s.bar) && s.bar.t ? s.bar.t : null };
  } catch (err) {
    return { status: UNKNOWN, why: err.message, error: err.message };
  }
}

module.exports = { CATEGORIES, VOTES, parseConfluenceLine, cycleConfluenceRead };
