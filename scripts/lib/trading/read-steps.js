'use strict';

/**
 * The head plan's READ checker (the seed of the head-plan grader): a pure function over a plan's text, no model call, no
 * briefing. The head trader writes the expert flow trader's steps in a READ block, one line each in the order of
 * trader-process's "The read", then an `unknown:` line. For each step it reports whether the line is present and whether
 * it cites a briefing fact or says `unknown`. It reads the text only: no gate, runner step or order path uses it, and it
 * never judges the read (a mismatch with the briefing is the later grader's, step 7 of the expert-read arc).
 *
 *   STEPS                 [{ key, label }] in the template's order (Structure, Levels, Day, Flow, Together, Risk)
 *   UNKNOWN_LABEL         'unknown': the slot for what the briefing does not show (`none` fills it)
 *   gradeRead(text)       { header, steps: { <key>: { status, line } }, missing, inOrder, unknownSlot, dayVsState, complete }
 *
 *   status   missing  no line with the step's label (a `7 Risk:` PLAN line is not one: the label starts the line)
 *            empty    the label alone, or the template's `<...>` placeholder left in
 *            unknown  says `unknown` and cites no fact (a legitimate answer: the briefing may not print it)
 *            uncited  a line that cites no fact and does not say `unknown`
 *            cited    a number, a time, or a word the briefing prints (level state, structure, value, flow words, ...)
 *   complete every step present as unknown or cited, in order, with the unknown slot filled
 *   dayVsState  'agrees' | 'disagrees' | null: what the Day line says of the Market state line it was told to weigh
 *
 * Only the last READ block counts (from its `READ:` header to the next `PLAN:` or `STATE:` line); without a header the
 * whole text is searched, so a plan with no READ block reports every step missing.
 */

const STEPS = [
  { key: 'structure', label: 'Structure' },
  { key: 'levels', label: 'Levels' },
  { key: 'day', label: 'Day' },
  { key: 'flow', label: 'Flow' },
  { key: 'together', label: 'Together' },
  { key: 'risk', label: 'Risk' },
];
const UNKNOWN_LABEL = 'unknown';

// What a line cites: a number or time, or a word of the structure and level lines the briefing prints. The Flow line cites
// by a number alone (a value on a bar): the checker holds no flow vocabulary, which lives in flow-reading.
const FACT_WORDS = /\b(?:BOS|CHoCH|CISD|VWAP|POC|VAH|VAL|held|held-absorbed|swept-(?:open|accepted|reclaimed)|untouched|trend-up|trend-down|chop)\b/i;
const DECISION_WORDS = /\b(?:take|wait|pass)\b/i;
const MARKS = /[*_`>\-\s]*/;

const labelRe = label => new RegExp(`^${MARKS.source}${label}${MARKS.source}:${MARKS.source}(.*)$`, 'i');

/** The text of the last READ block, or null when there is no header. */
function blockOf(text) {
  const lines = text.split('\n');
  let at = -1;
  lines.forEach((l, i) => { if (/^[*_`#>\s]*READ[*_`\s]*:[*_`\s]*$/.test(l)) at = i; });
  if (at < 0) return null;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex(l => /^[*_`#>\s]*(?:PLAN|STATE)[*_`\s]*:/.test(l));
  return (end < 0 ? rest : rest.slice(0, end));
}

function statusOf(step, body) {
  const b = body.trim();
  if (!b || /^<.*>$/.test(b)) return 'empty';
  // A line that opens with `unknown` is that answer, whatever words its reason uses.
  if (/^[*_`\s]*unknown\b/i.test(b)) return 'unknown';
  const says = /\bunknown\b/i.test(b);
  const cites = /\d/.test(b) || (step.key !== 'flow' && FACT_WORDS.test(b));
  // Together is a decision: a take, wait or pass, with a fact or a number behind it
  if (step.key === 'together' && !DECISION_WORDS.test(b)) return says ? 'unknown' : 'uncited';
  if (cites) return 'cited';
  return says ? 'unknown' : 'uncited';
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
  const dayVsState = /\bdisagrees?\b/i.test(day) ? 'disagrees' : /\bagrees?\b/i.test(day) ? 'agrees' : null;
  const ok = s => steps[s.key].status === 'cited' || steps[s.key].status === 'unknown';
  return { header: block !== null, steps, missing, inOrder, unknownSlot, dayVsState, complete: STEPS.every(ok) && inOrder && unknownSlot };
}

module.exports = { STEPS, UNKNOWN_LABEL, gradeRead };
