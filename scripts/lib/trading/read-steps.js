'use strict';

/**
 * The head plan's READ checker (the seed of the head-plan grader): a pure function over a plan's text, no model call, no
 * briefing. The head trader writes a READ block above its PLAN (trade-session, step 3): Day, At level, Lean, then an
 * `unknown:` line (structure, levels and risk are PLAN lines 1, 3 and 7). For each line it reports whether it is present and
 * whether it cites a briefing fact or says `unknown`. It reads the text only: no gate, runner step or order path uses it,
 * and it never judges the read (a mismatch with the briefing is the later grader's, step 7 of the expert-read arc).
 *
 *   STEPS                 [{ key, label }] in the template's order (Day, At level, Lean)
 *   UNKNOWN_LABEL         'unknown': the slot for what the briefing does not show (`none` fills it)
 *   DAY_WORDS             the words the Day so far line prints (day-so-far.js), the only words the Day line may open with
 *   gradeRead(text)       { header, steps: { <key>: { status, line } }, missing, inOrder, unknownSlot, dayVsState, complete }
 *
 *   status   missing  no line with the step's label (a PLAN line is not one: the label starts the line)
 *            empty    the label alone, or the template's `<...>` placeholder left in
 *            unknown  opens with `unknown` (a legitimate answer: the briefing may not print it)
 *            uncited  a line that cites no fact: no number, or (Day) not opening with a printed day word as a whole word,
 *                     (Lean) no long, short or none with its `inside bias <side>` (or `inside the bias`; the side is long, short, none or the Bias line's `no side`, a `neutral` only with its printed `→ <side> only`) clause and a fact
 *            against  a Lean long or short that is not the stated bias's side (never counter); none is allowed against any bias
 *            cited    the line cites a number (a value, a time, a price) or, for Lean, a structure or level word
 *   complete every step present as unknown or cited (never against), in order, the Day line carrying its matches or
 *            differs clause (an unknown Day needs none), with the unknown slot filled
 *   dayVsState  'matches' | 'differs' | null: what the Day line says of the Market state line it was told to weigh
 *
 *   readOf(text)   { day: <a DAY_WORDS word | 'unknown'>, lean: <long|short|none|'unknown'> } (the carried read; cycle-log.js headRead runs it over the head's own text only)
 *
 * Only the last READ block counts (from its `READ:` header to the next `PLAN:` or `STATE:` line; lines after that are not
 * the block's); without a header every step is missing. The checker holds no flow vocabulary (flow-reading's): the At level
 * line cites by a number alone, a value on a bar.
 */

const STEPS = [
  { key: 'day', label: 'Day' },
  { key: 'level', label: 'At level' },
  { key: 'lean', label: 'Lean' },
];
const UNKNOWN_LABEL = 'unknown';
const DAY_WORDS = ['directional up', 'directional down', 'mixed up', 'mixed down', 'rotational', 'too early'];

const LEVEL_WORDS = /\b(?:BOS|CHoCH|CISD|VWAP|POC|VAH|VAL|held|held-absorbed|swept-(?:open|accepted|reclaimed)|untouched)\b/i;
const MARKS = /[*_`>\-\s]*/;
const labelRe = label => new RegExp(`^${MARKS.source}${label}${MARKS.source}:${MARKS.source}(.*)$`, 'i');

/** The lines of the last READ block, or null when there is no header. */
function blockOf(text) {
  const lines = text.split('\n');
  let at = -1;
  lines.forEach((l, i) => { if (/^[*_`#>\s]*READ[*_`\s]*:[*_`\s]*$/.test(l)) at = i; });
  if (at < 0) return null;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex(l => /^[*_`#>\s]*(?:PLAN|STATE)[*_`\s]*:/.test(l));
  return end < 0 ? rest : rest.slice(0, end);
}

// The Day line's `held` may lead the word (`held, directional up`): the word that follows is the Day. A leading `dropped`
// is no lead (the line then opens with no Day word): the word after it is the call just dropped, so it is no Day (the new word comes after `dropped:`, as the
// line's own clause, never as its Day). An arrow right after the word (`directional up -> mixed up`) is a change, no Day.
const HOLD_LEAD = /^[*_`\s]*held\b[\s,:;*_`-]*/i;
const ARROW = /^[*_`\s]*(?:->|→|=>)/;

/** The printed Day word that opens a Day line (after a leading `held`), else null: see the marks above. */
function dayWordOf(body) {
  const b = body.replace(HOLD_LEAD, '');
  const w = DAY_WORDS.find(x => new RegExp(`^[*_\`\\s]*${x}\\b`, 'i').test(b));
  return w && !ARROW.test(b.replace(new RegExp(`^[*_\`\\s]*${w}`, 'i'), '')) ? w : null;
}

function statusOf(step, body) {
  const b = (step.key === 'day' ? body.replace(HOLD_LEAD, '') : body).trim();
  if (!b || /^<.*>$/.test(b)) return 'empty';
  if (step.key !== 'lean' && /^[*_`\s]*unknown\b/i.test(b)) return 'unknown';
  if (step.key === 'day') return dayWordOf(b) && /\d/.test(b) ? 'cited' : 'uncited';
  if (step.key === 'lean') {
    const m = /^[*_`\s]*(long|short|none)\b[^;]*?\binside (?:the )?bias:?[\s`*_]*(long|short|neutral|none|no side(?: yet)?)\b(?:[^;,]*?(?:→|->)\s*(long|short) only)?/i.exec(b);
    if (!m || !(/\d/.test(b) || LEVEL_WORDS.test(b))) return 'uncited';
    const [lean, bias] = [m[1].toLowerCase(), (m[2].toLowerCase() === 'neutral' && m[3] ? m[3] : m[2]).toLowerCase()];
    return lean !== 'none' && lean !== bias ? 'against' : 'cited';
  }
  return /\d/.test(b) ? 'cited' : 'uncited';
}

function gradeRead(text) {
  const t = typeof text === 'string' ? text : '';
  const block = blockOf(t);
  const lines = block || [];
  const steps = {};
  const at = [];
  for (const s of STEPS) {
    const re = labelRe(s.label);
    let found = null;
    let idx = -1;
    lines.forEach((l, i) => { const m = re.exec(l); if (m && found === null) { found = m[1]; idx = i; } });
    steps[s.key] = found === null ? { status: 'missing', line: null } : { status: statusOf(s, found), line: found.trim() };
    if (idx >= 0) at.push(idx);
  }
  const slot = lines.map(l => labelRe(UNKNOWN_LABEL).exec(l)).find(Boolean);
  const unknownSlot = Boolean(slot && slot[1].trim() && !/^<.*>$/.test(slot[1].trim()));
  const missing = STEPS.filter(s => steps[s.key].status === 'missing').map(s => s.key);
  const inOrder = at.every((x, i) => i === 0 || x > at[i - 1]);
  const day = steps.day.line || '';
  const dayVsState = /\bdiffers?\b/i.test(day) ? 'differs' : /\bmatches\b/i.test(day) ? 'matches' : null;
  const ok = s => steps[s.key].status === 'cited' || steps[s.key].status === 'unknown';
  const dayClause = steps.day.status === 'unknown' || dayVsState !== null;
  return { header: block !== null, steps, missing, inOrder, unknownSlot, dayVsState, complete: STEPS.every(ok) && inOrder && unknownSlot && dayClause };
}

/**
 * The read the head carries to its next cycles (decision-history.js): from the last READ block's Day line the printed
 * word with its direction (one of DAY_WORDS, opening the line as a whole word), from its Lean line the side (long, short
 * or none); `unknown` for either when there is no block, the line is absent, a placeholder, `unknown` or opens with
 * anything else; a leading `held` is skipped (`held, directional up`: the word after it is the Day), one after the word
 * (`..., held`, `..., dropped: <change>`) is the line's own; a leading `dropped`, or an arrow after the word, is no Day. Never inferred from other text, never from a number: only what the block printed.
 */
function readOf(text) {
  const { steps } = gradeRead(text);
  const day = steps.day.line === null ? null : dayWordOf(steps.day.line);
  const lean = steps.lean.line === null ? null : /^[*_`\s]*(long|short|none)\b/i.exec(steps.lean.line);
  return { day: day || 'unknown', lean: lean ? lean[1].toLowerCase() : 'unknown' };
}

module.exports = { STEPS, UNKNOWN_LABEL, DAY_WORDS, gradeRead, readOf };
