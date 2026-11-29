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
 * (`:` or `=` between also read; case, markdown marks, a remark in brackets and a trailing period aside), or grouped as
 * confluence-counting writes them: categories, then one vote for the group (`location, trigger, context for; liquidity,
 * participation neutral`, groups apart by `;`), only when every name but the last is a bare category and the last is
 * voted; any other group is read item by item. Grouping never records a vote the line did not state: a name whose
 * bracket holds a vote is no bare name (its own vote when the bracket is exactly a vote word, or one then `:`, else
 * unknown), and with totals stated (adding to six or not) a grouping stands only when the votes it completes are their
 * tally; else the line keeps only its per-item votes, its grouped names unknown, and gives no count (`grouping: dropped`). Votes stated per item still win over totals. A category not stated, or stated with
 * another word, is `unknown`, never guessed or filled from the totals. An older line's tail (`structure, level, trigger`,
 * names without votes: the line as the skill's template reads today) states no vote: the totals stand alone (status
 * `totals`), the names kept as written in `listed` (any tail item that is not a vote), never mapped to a category.
 *
 *
 * The totals may carry their reasons in brackets, as the head trader writes them (nested brackets, `;` and `:` inside them
 * the reason's own; a bracket cut off unclosed runs to the line's end, hiding what follows):
 *
 *   5 Confluence: for 3 (structure: 15m BOS up; location: above VWAP; trigger), against 1 (liquidity: day high close), neutral 2 (participation, context)
 *
 * The counts are read from the line's depth-0 text only (a count inside a bracket is never one). Outside the counts and
 * their own brackets, another vote count (`for 1`, `4 against`) reads nothing (two counts: one may be another side's), and
 * a side (`long`, `short`) the line's Setup line does not state leaves the brackets unread (the totals and the tail's
 * stated votes read as before). The brackets give the six votes only when every
 * count's bracket names exactly that many categories plainly (bare names `,` apart, or `<category>: <reason>` items `;`
 * apart, the reason holding no vote word and no category), none twice, closed, all six, no vote stated in the tail
 * disagrees and no tail item names a category without a readable vote (`reasons: read`); else the totals alone
 * (`reasons: not read`; null with no bracket). For and against counted with no neutral is incomplete: unknown, with why.
 *
 *   status   read      all six categories voted
 *            partial   some voted
 *            totals    the totals only
 *            unknown   no line, or nothing readable (why says)
 *   totals   { for, against, neutral } as written, or null; totalsValid: whether they add to the six categories (null: none
 *            written; invalid totals give no count unless all six votes are stated); totalsMatch: whether six votes add to them (null when not all six)
 *   counts   { for, against, neutral }: from the six votes when all are stated, else the written totals, else null
 *
 * A line is cut to 2000 characters before it is read, the stored `line` to 200 and each `listed` name to 40, and only the
 * last LINES_READ labelled lines (12, two per category) are read; the trailing dots and the brackets go by a linear walk
 * (skeleton), never an end-anchored or nested pattern (a degenerate output costs a linear read and a small record).
 *
 * Several lines (a draft, then the final PLAN): the last readable one, `lines` counting them all. Its side is the first
 * word of the `4 Setup:` line above it and below the previous Confluence line (`long`, `short`; else null).
 *
 *   parseConfluenceLine(text)   { status, why?, line, lines, votes, listed, totals, totalsMatch, counts, reasons, side, setupLine }
 *   skeleton(text)              { top, groups }: the line with each outermost bracket one HOLE, and their texts
 *   cycleConfluenceRead({ text, context })   the cycle log's record (+ symbol and its bar: the cycle's one symbol, or the
 *                               one the line names; with none, unknown with why); never throws
 */

const CATEGORIES = Object.freeze(['structure', 'location', 'liquidity', 'trigger', 'participation', 'context']);
const VOTES = Object.freeze(['for', 'against', 'neutral']);
const UNKNOWN = 'unknown';

// An unknown record, the same keys as a read one.
const unknownRecord = why => ({ status: UNKNOWN, why, line: null, lines: 0, votes: null, listed: [], totals: null, totalsValid: null, totalsMatch: null, grouping: null, reasons: null, counts: null, side: null, setupLine: null });

const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

// The label: `Confluence` at the line's start after markdown marks, a list mark or a pipe, an optional step number, then ':'.
const LABEL = /^[\s>#*_`|+\-•]*(?:\d+[.)]?[\s>#*_`|]*)?Confluence[*_`]*\s*:(.*)$/i;
// Read on the line's skeleton (skeleton below: each bracket one HOLE), so a count's reason in brackets sits between its
// number and the next count, and a count inside a bracket is never read. Each separator is one optional mark with its own
// spaces, so no two adjacent parts can match the same run (no backtracking).
const HOLE = '\uE000';
const TOTALS = /\bfor\s*(?:[:=]\s*)?(\d+)\s*(\uE000\s*)?(?:[,;]\s*)?against\s*(?:[:=]\s*)?(\d+)\s*(\uE000\s*)?(?:[,;]\s*)?neutral\s*(?:[:=]\s*)?(\d+)(\s*\uE000)?/i;
// Any other vote count at depth 0, either order (`for 1`, `4 against`; a number glued to a unit, `1h`, `0.5R`, is no count):
// a line counting twice (one per side) reads neither.
const COUNT = /\b(?:for|against|neutral)\s*(?::\s*)?\d+(?![\w.])|(?<![\w.])\d+\s*(?:for|against|neutral)\b/i;
// A side named at depth 0 (`long-wick` is no side); one the Setup line does not state reads nothing.
const SIDE_WORD = /\b(long|short)\b(?!-)/gi;
// For and against counted, no neutral: incomplete (said in why), never filled from the six.
const NO_NEUTRAL = /\bfor\s*(?:[:=]\s*)?\d+\s*(?:\uE000\s*)?(?:[,;]\s*)?against\s*(?:[:=]\s*)?\d+/i;

// The bounds of a read, as patterns: a line read, the line kept in the record, a listed name kept.
const READ_LINE = /^[\s\S]{0,2000}/;
const KEEP_LINE = /^[\s\S]{0,200}/;
const KEEP_NAME = /^[\s\S]{0,40}/;
const cut = (text, re) => re.exec(text)[0];

// The trailing dots and spaces go by a walk from the end, never an end-anchored pattern (which backtracks on `. . . x`).
const isTrail = ch => ch === '.' || ch === ' ';
const plainItem = s => trimmed(String(s).toLowerCase().replace(/[`*_"']/g, '').replace(/[:=]/g, ' ').replace(/\s+/g, ' '));
function trimmed(t) {
  let end = t.length;
  while (end > 0 && isTrail(t[end - 1])) end -= 1;
  let start = 0;
  while (start < end && t[start] === ' ') start += 1;
  return t.slice(start, end);
}

/**
 * The line by bracket depth, one linear walk: each outermost bracket becomes one HOLE in `top` and its text (nested
 * brackets kept whole) a group; one never closed (a cut line, `(…`) runs to the end, `closed: false`; a `)` with none
 * open is text. A HOLE in the input is dropped first, so only a bracket makes one.
 */
function skeleton(text) {
  const s = String(text).split(HOLE).join('');
  const top = [];
  const groups = [];
  let depth = 0;
  let start = 0;
  let run = 0;
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '(') {
      if (depth === 0) { top.push(s.slice(run, i)); start = i + 1; }
      depth += 1;
    } else if (s[i] === ')' && depth > 0) {
      depth -= 1;
      if (depth === 0) { groups.push({ text: s.slice(start, i), closed: true }); top.push(HOLE); run = i + 1; }
    }
  }
  if (depth > 0) { groups.push({ text: s.slice(start), closed: false }); top.push(HOLE); } else top.push(s.slice(run));
  return { top: top.join(''), groups };
}

// A count's bracket names its categories when, item by item (`;` apart, nested brackets the reason's own), each is
// `<category>: <reason>` (whose reason, nested brackets too, holds no vote word and no category) or bare categories `,` apart; any
// other item or a cut bracket: null (the bracket is a reason, not votes; a category named twice, bracketVotes refuses).
const LABELLED = /^([a-z-]+)\s*:/;
const clean = s => trimmed(s.toLowerCase().replace(/[`*_"']/g, '').replace(/\s+/g, ' ').replace(/^ /, ''));
const isLabel = p => { const m = LABELLED.exec(p); return Boolean(m) && CATEGORIES.includes(m[1]); };
const namesAVote = text => text.toLowerCase().split(/[^a-z]+/).some(w => VOTES.includes(w) || CATEGORIES.includes(w));
function namesIn(group) {
  if (!group.closed) return null;
  const names = [];
  const inner = skeleton(group.text);
  let k = 0;
  for (const seg of inner.top.split(';')) {
    const holes = seg.split(HOLE).length - 1;
    const nested = inner.groups.slice(k, k + holes).map(x => x.text).join(' ');
    k += holes;
    const pieces = seg.split(',').map(clean);
    if (pieces.every(p => !p)) continue;
    if (isLabel(pieces[0])) {
      const label = LABELLED.exec(pieces[0]);
      if (namesAVote(`${pieces[0].slice(label[0].length)} ${pieces.slice(1).join(' ')} ${nested}`)) return null;
      names.push(label[1]);
      continue;
    }
    if (!pieces.every(p => CATEGORIES.includes(p))) return null;
    names.push(...pieces);
  }
  return names;
}

// The six votes from the counts' brackets: only when each bracket names exactly its count's categories (none for a 0
// without one), none twice, all six; else null. The same rule as the grouped form: never a vote the line did not state.
function bracketVotes(totals, own) {
  const votes = new Map();
  for (const [i, v] of VOTES.entries()) {
    const names = own[i] ? namesIn(own[i]) : [];
    if (!names || names.length !== totals[v]) return null;
    for (const n of names) {
      if (votes.has(n)) return null;
      votes.set(n, v);
    }
  }
  return CATEGORIES.every(c => votes.has(c)) ? Object.fromEntries(CATEGORIES.map(c => [c, votes.get(c)])) : null;
}

// A remark in brackets (`structure (15m cisd, 3m momentum: one) for`) is no item: its commas and colons are its own.
// A remark is the item's own vote only as exactly a vote word, or a vote word then `:` (`location (against)`,
// `structure (neutral: the pullback)`), marked `@<vote>`; any other remark holding a vote word (`(for now)`) marks the
// item `@?` (unknown), as does a cut one (remarkOf). Either way the item is no bare name, so it never takes a group's vote.
const REMARK_VOTE = /^\s*(for|against|neutral)\s*(?::[\s\S]*)?$/i;
const remarkMark = inside => {
  const own = REMARK_VOTE.exec(inside.replace(/[`*_"']/g, ''));
  if (own) return ` @${own[1].toLowerCase()} `;
  return plainItem(inside).split(/[ ,;()]+/).some(w => VOTES.includes(w)) ? ' @? ' : ' ';
};

// One vote: `<category> <vote>` (or its remark's `@<vote>`, agreeing); a bare category: `<category>`; else null.
const voteOf = item => {
  const [name, ...words] = item.split(' ');
  if (!CATEGORIES.includes(name)) return null;
  const marks = words.filter(w => w[0] === '@').map(w => w.slice(1));
  const rest = words.filter(w => w[0] !== '@');
  if (rest.length > 1 || (rest.length && !VOTES.includes(rest[0]))) return null;
  const said = [...marks, ...rest];
  if (!said.length) return { name, word: null };
  return said.every(w => w === said[0]) && VOTES.includes(said[0]) ? { name, word: said[0] } : null;
};

// A group (the items between `;`) is grouped when every item but its last is a bare category and its last is a vote:
// all take that vote (`location, trigger, context for`), marked inferred. Any other group is read item by item, bare names listed.
function groupVotes(items) {
  const read = items.map(voteOf);
  const last = read[read.length - 1];
  const grouped = items.length > 1 && last && last.word && read.slice(0, -1).every(v => v && v.word === null);
  if (grouped) return items.map((item, i) => ({ item, vote: { name: read[i].name, word: last.word }, inferred: i < items.length - 1 }));
  return items.map((item, i) => ({ item, vote: read[i] && read[i].word ? read[i] : null, inferred: false }));
}

const sumOf = t => t.for + t.against + t.neutral;
// A listed item as written: a remark's mark shown as its vote in brackets (`(against)`, `(?)`), cut.
const shown = item => cut(item.replace(/@(\S*)/g, '($1)'), KEEP_NAME);

// A remark in the tail: a closed bracket read as remarkMark reads it (a vote word in a nested bracket counts too), a cut one unknown.
const remarkOf = g => (g.closed ? remarkMark(g.text) : ' @? ');

function readLine(rest) {
  const { top, groups } = skeleton(rest);
  const m = TOTALS.exec(top);
  const at = m ? m.index + m[0].length : 0;
  let g = m ? top.slice(0, m.index).split(HOLE).length - 1 : 0;
  const own = m ? [m[2], m[4], m[6]].map(h => (h ? groups[g++] : null)) : null;
  // The line outside the counts and their own brackets, any other bracket in full: another count or a side named there
  // may be another side's count.
  const expand = (part, from) => part.split(HOLE).map((p, i) => (i ? `(${groups[from + i - 1].text}) ${p}` : p)).join('');
  const outside = m ? `${expand(top.slice(0, m.index), 0)} ${expand(top.slice(at), g)}` : expand(top, 0);
  const sides = [...outside.matchAll(SIDE_WORD)].map(x => x[1].toLowerCase());
  if (m && COUNT.test(outside)) return { totals: null, votes: null, grouping: null, reasons: null, why: 'two counts in the line: neither read', listed: [], voted: 0, sides };
  const totals = m ? { for: Number(m[1]), against: Number(m[3]), neutral: Number(m[5]) } : null;
  const tail = top.slice(at).split(HOLE).map((part, i) => (i ? remarkOf(groups[g++]) + part : part)).join('');
  const entries = [];
  const listed = [];
  const unvoted = [];
  for (const group of tail.split(/[;|]/)) {
    for (const e of groupVotes(group.split(',').map(plainItem).filter(Boolean))) {
      if (e.vote) entries.push(e); else { listed.push(shown(e.item)); unvoted.push(e.item); }
    }
  }
  // The same category voted two ways states no vote.
  const tallyOf = list => {
    const votes = Object.fromEntries(CATEGORIES.map(c => [c, UNKNOWN]));
    const stated = new Set();
    for (const { vote } of list) {
      if (stated.has(vote.name) && votes[vote.name] !== vote.word) votes[vote.name] = UNKNOWN;
      else if (!stated.has(vote.name)) votes[vote.name] = vote.word;
      stated.add(vote.name);
    }
    return votes;
  };
  let votes = tallyOf(entries);
  // With totals stated, a grouping stands only when the votes it completes are their tally (six, so all six voted; totals
  // not adding to six never match); else the line keeps only the votes it stated per item, its grouped names listed,
  // and gives no count: the stated totals are never overridden by an inferred vote.
  const guessed = entries.filter(e => e.inferred);
  let grouping = guessed.length ? 'kept' : null;
  if (guessed.length && totals && !VOTES.every(v => CATEGORIES.filter(c => votes[c] === v).length === totals[v])) {
    grouping = 'dropped';
    votes = tallyOf(entries.filter(e => !e.inferred));
    for (const e of guessed) { listed.push(shown(e.item)); unvoted.push(e.item); }
  }
  // The counts' brackets give the six votes only as bracketVotes reads them, and only when no vote stated in the tail
  // says otherwise (a stated vote wins; one disagreeing leaves the brackets unread), and no tail item names a category
  // without a readable vote (`location (for now)`, a bare name, a dropped grouping's names).
  let reasons = null;
  const stated = votes;
  if (own && own.some(Boolean)) {
    const said = bracketVotes(totals, own);
    const unclear = unvoted.some(item => CATEGORIES.includes(item.split(' ')[0]));
    reasons = said && !unclear && CATEGORIES.every(c => votes[c] === UNKNOWN || votes[c] === said[c]) ? 'read' : 'not read';
    if (reasons === 'read') votes = said;
  }
  const why = !totals && NO_NEUTRAL.test(top) ? 'for and against counted, no neutral: the totals are incomplete' : null;
  return { totals, votes, stated, grouping, reasons, why, sides, listed: listed.slice(0, CATEGORIES.length * 2), voted: CATEGORIES.filter(c => votes[c] !== UNKNOWN).length };
}

// The PLAN's step 4 line, its numbered label only: `4 Setup: <side, the setup reads | none>`. The side is its first
// word before a delimiter (a space, comma, semicolon or the line's end); prose starting `Setup:` gives none.
const SETUP = /^[\s>#*_`|+\-\u2022]*4[.)]?[\s>#*_`|]*Setup[*_`]*\s*:(.*)$/i;
const SIDE = /^(long|short)(?:[ ,;]|$)/;
// Only the last labelled lines are read (a draft or two, then the final PLAN): two per category.
const LINES_READ = CATEGORIES.length + CATEGORIES.length;

/** The Setup line between the previous Confluence line (index prev) and this one (index i): { side, text }, or nulls. */
function setupAbove(lines, i, prev) {
  for (let k = i - 1; k > prev; k -= 1) {
    const s = SETUP.exec(lines[k]);
    if (!s) continue;
    const w = SIDE.exec(plainItem(s[1]));
    return { side: w ? w[1] : null, text: cut(lines[k].trim(), KEEP_LINE) };
  }
  return { side: null, text: null };
}

function parseConfluenceLine(text) {
  // A line is cut before it is matched: a degenerate output (a whitespace loop) never costs more than a bounded read.
  const lines = String(text === null || text === undefined ? '' : text).replace(/\r\n|[\r\u2028\u2029\u0085]/g, '\n').split('\n').map(l => cut(l, READ_LINE));
  const found = lines.map((l, i) => ({ l, i, m: LABEL.exec(l) })).filter(x => x.m);
  const none = why => ({ ...unknownRecord(why), line: found.length ? cut(found[found.length - 1].l.trim(), KEEP_LINE) : null, lines: found.length });
  if (!found.length) return none('no Confluence line');
  const from = found.length > LINES_READ ? found.length - LINES_READ : 0;
  const all = found.slice(from).map((x, j) => ({ ...readLine(x.m[1]), line: cut(x.l.trim(), KEEP_LINE), at: from + j }));
  const read = all.filter(r => r.totals || r.voted);
  if (!read.length) return none(all[all.length - 1].why || 'no totals or votes in the Confluence line');
  const final = read[read.length - 1];
  const setup = setupAbove(lines, found[final.at].i, final.at > 0 ? found[final.at - 1].i : -1);
  // A side named in the line that its Setup line does not state: its brackets may be another side's, so they give no
  // votes (the totals and the votes stated in the tail are read as before).
  const otherSide = final.reasons === 'read' && final.sides.some(x => x !== setup.side);
  const last = otherSide ? { ...final, votes: final.stated, reasons: 'not read', why: 'the line names a side its Setup line does not state: the brackets give no votes', voted: CATEGORIES.filter(c => final.stated[c] !== UNKNOWN).length } : final;
  const six = last.voted === CATEGORIES.length;
  const tally = six ? Object.fromEntries(VOTES.map(v => [v, CATEGORIES.filter(c => last.votes[c] === v).length])) : null;
  // Totals that don't add up to the six categories are no count (flagged); the six votes, when all stated, win over them.
  const totalsValid = last.totals ? sumOf(last.totals) === CATEGORIES.length : null;
  const totalsMatch = six && last.totals ? VOTES.every(v => tally[v] === last.totals[v]) : null;
  const dropped = last.grouping === 'dropped';
  return {
    status: six ? 'read' : last.voted ? 'partial' : 'totals', ...(dropped ? { why: 'the grouped votes do not add to the totals: no count' } : last.why ? { why: last.why } : {}), line: last.line, lines: found.length,
    votes: last.voted ? last.votes : null, listed: last.listed, totals: last.totals, totalsValid, totalsMatch, grouping: last.grouping, reasons: last.reasons,
    counts: dropped ? null : tally || (totalsValid ? last.totals : null), side: setup.side, setupLine: setup.text,
  };
}

// The words of a line, as a symbol is written (`MNQ`, `NQ:2026-03`), upper-cased.
const wordsOf = text => new Set(String(text || '').toUpperCase().split(/[^A-Z0-9:-]+/).filter(Boolean));

/**
 * The cycle log's record: the line parsed from the head's own text, with the symbol it is about and that symbol's bar.
 * The cycle's one symbol is the line's; with several, the one its Setup or Confluence line names (exactly one), else
 * none: the record is then `unknown` with why (the parse's status kept as `parsed`, no votes or counts), so the votes
 * ride no record rather than a guessed one. Never throws.
 */
function cycleConfluenceRead({ text, context = null }) {
  try {
    const r = parseConfluenceLine(text);
    const syms = (isObj(context) && Array.isArray(context.symbols) ? context.symbols : []).filter(x => isObj(x) && typeof x.symbol === 'string' && x.symbol);
    const words = wordsOf(`${r.setupLine || ''} ${r.line || ''}`);
    const named = syms.filter(x => words.has(x.symbol.toUpperCase()));
    const s = syms.length === 1 ? syms[0] : named.length === 1 ? named[0] : null;
    const bar = s && isObj(s.bar) && s.bar.t ? s.bar.t : null;
    if (s || r.status === UNKNOWN) return { ...r, symbol: s ? s.symbol : null, bar };
    const why = syms.length ? 'several symbols in the cycle and the line names none of them' : 'the cycle names no symbol';
    return { ...r, status: UNKNOWN, parsed: r.status, why, votes: null, counts: null, symbol: null, bar: null };
  } catch (err) {
    return { ...unknownRecord(err.message), error: err.message, symbol: null, bar: null };
  }
}

module.exports = { CATEGORIES, VOTES, LINES_READ, HOLE, plainItem, skeleton, parseConfluenceLine, cycleConfluenceRead };
