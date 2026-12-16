'use strict';

// Flow-first teaching (the owner, 2026-12-14: "order flow is the cause and price action is the effect"; "Levels is the map on
// where to look"; the book's Chapter 3 decision filter): the pieces that live outside trader-process and flow-reading, each in
// its one home. premarket writes the three pre-open lines first (a cycle's prompt shows only the note's start); day-context
// owns the hypothesis update rules; trade-review grades the filter and names its three process errors; the READ carries them.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const flat = t => t.replace(/\s+/g, ' ');
const read = s => flat(fs.readFileSync(path.join(ROOT, 'skills', s, 'SKILL.md'), 'utf8'));

test('premarket: the three pre-open lines lead the note, short, and fit the prompt\'s view of it', () => {
  const t = read('premarket');
  for (const pin of [
    'First, three lines (they lead the note: a cycle\'s prompt shows only its start):',
    '`HYPOTHESIS: trend up|trend down|rotation|no opportunity, <why>`',
    '`LEVELS: <2-3 prices, what each is>` (the tradable levels; between them you observe)',
    '`INVALID: <what proves it wrong>`',
    '`no opportunity`: no levels; observe until the day changes it (`day-context`).',
  ]) assert.ok(t.includes(pin), pin);
  // The owner's chosen worked example (an order flow book, Ch. 4, "The Session Narrative"): the note STARTS with its
  // three lines, all three within the prompt's premarket view (config/runner.json prompt.planChars); context after.
  const ex = fs.readFileSync(path.join(ROOT, 'skills', 'premarket', 'SKILL.md'), 'utf8').split('## Examples')[1];
  const note = ex.slice(ex.indexOf('```text\n') + 8, ex.lastIndexOf('```'));
  const planChars = require('../../scripts/lib/tunables').runner().prompt.planChars;
  assert.ok(note.startsWith('HYPOTHESIS: '), 'the note starts with the hypothesis');
  const shown = note.slice(0, planChars);
  assert.ok(shown.indexOf('\nLEVELS: ') > 0 && shown.indexOf('\nINVALID: ') > shown.indexOf('\nLEVELS: '), 'LEVELS and INVALID within the view');
  const three = note.slice(0, note.indexOf('\n', note.indexOf('.', note.indexOf('\nINVALID: ')) ));
  assert.ok(three.length <= planChars, `the three lines: ${three.length} chars`);
  // Timing: the 18:05 ET note holds only the prior session's facts; the overnight's belong to the update before the
  // RTH open (day-context owns updates).
  assert.ok(!note.slice(0, note.indexOf('Update before the RTH open')).includes('overnight rose'), 'no overnight fact before it exists');
  assert.ok(note.includes('Update before the RTH open (`day-context`)'));
  assert.ok(flat(ex).includes('Neither level by 11:00 ET: observe, no trade.'), 'between the levels: observe');
});

test('day-context: the hypothesis is provisional; the facts change it and the tradable levels, never the filter\'s order', () => {
  const t = read('day-context');
  for (const pin of [
    'start from its HYPOTHESIS, LEVELS and INVALID lines.',
    'The hypothesis is provisional; facts change it and the tradable levels, never the entry filter\'s order (`trader-process`)',
    'a move outside the IB that returns inside: rotation (the IB edges are the levels)',
    'a level broken on above-normal RTH volume: trend that way (the broken level is one)',
    'Write `hypothesis held` or `changed: <the fact>` on the READ Day line.',
    'Absorption at an unmarked level marks a level to watch, not a trade.',
    'No plan: the briefing\'s mapped levels.',
  ]) assert.ok(t.includes(pin), pin);
  // The READ's Day slot names the hypothesis mark (trade-session holds the template).
  assert.match(fs.readFileSync(path.join(ROOT, 'skills', 'trade-session', 'SKILL.md'), 'utf8'), /\nDay: <[^>]+>, <its printed numbers>, opening type if printed; hypothesis held\|changed; /);
});

test('trade-review: the filter is graded and a well-structured loss is no mistake; its three process errors are tags', () => {
  const t = read('trade-review');
  assert.ok(t.includes('The entry filter (`trader-process`) met? Met and lost: no mistake.'));
  for (const tag of ['mistake:no-narrative', 'mistake:off-level', 'mistake:weak-flow']) assert.ok(t.includes(`\`${tag}\``), tag);
});

test('the structure skills are confirmation: none presents a CISD, BOS or CHoCH as the setup, the entry or a wait', () => {
  for (const s of ['cisd', 'bos-vs-choch', 'candle-reading', 'rejection', 'breakout', 'compression', 'fair-value-gaps', 'fib-retracement', 'momentum-and-volume', 'pullback-vs-reversal', 'breakout-vs-fakeout']) {
    const t = read(s);
    assert.ok(t.includes('Confirmation only: no flow read at a marked level, no trade (`trader-process`)'), s);
    assert.doesNotMatch(t, /the setup and the entry|is the setup read;|Priority order(?::[^.]*)? -> take|The count for -> take|For outweighs against -> take/, s);
  }
  // A take in an example names the filter passed (the signal at the level), never the count or the priority order alone.
  for (const s of ['rejection', 'levels-and-reactions', 'bos-vs-choch', 'candle-reading', 'fair-value-gaps', 'fib-retracement', 'absorption', 'exhaustion']) assert.match(read(s), /Filter passed -> take\./, s);
});

// The entry audit (2026-12-14): the old pin above protected takes whose reads held no flow at all. Levels are the map,
// the flow at the level is the read, price only confirms it. Every worked entry (a Take, "-> take", "-> enter", "-> full",
// a PLAN deciding take) carries a flow read at its level from the broker's described values: absorbed, exhaustion, the
// other side stepping in, the flip or divergence, or initiative read on the Tape line or the nets; bar volume alone (a
// volume multiple beside "initiative") is no signal. Every Loser carries that read (a well-structured trade that lost:
// no mistake) or names its process error with trade-review's tag.
// A positive read names who traded and what they did (the re-review: a bare keyword, or a negated or empty read such as
// "nothing absorbed", "no exhaustion" or "unknown", is no read).
const NEGATED = /\b(?:no|nothing|not|never|without|unknown)\b[^.;,]*?(?:absorb\w*|exhaust\w*|stepp(?:ed|ing) in|flip|divergence|initiative)|(?:absorb\w*|exhaust\w*|initiative|stepp(?:ed|ing) in|flip|divergence)\??\s*[:,–-]?\s*(?:none|no|not|unknown)\b[^.;,]*|(?:absorb\w*|exhaust\w*|initiative|stepp(?:ed|ing) in|flip|divergence)\s*\((?:unknown|none|not printed|unprinted)\)|\bif\b[^.;]*?(?:absorb\w*|exhaust\w*|initiative|stepp(?:ed|ing) in|flip|divergence)[^.;]*;\s*(?:none|nothing|no read) (?:printed|seen|shown)/gi;
const SIGNAL = /\b(?:buyers|sellers)\W{0,2}\s?(?:absorbed|stepped in|exhausted)|\b(?:buyers|sellers) trade into it[^.]*absorbed|\bthe flip\b|\(divergence\)|a (?:lower low on a higher|higher high on a lower) (?:running )?value/i;
// Initiative counts only as the Tape's (or the nets') own read of who traded: "Tape: buyers' initiative", "the Tape line shows
// buyers' initiative"; "the Tape line" beside bar volume, with the initiative said of the bar, is none.
const INITIATIVE = /(?:the Tape line|\bTape)(?: shows| at [^:;]{1,30})?:? (?:buyers|sellers)'? initiative|\bnets [+-]?\d[^.;]*(?:buyers|sellers)'? initiative/i;

const flowRead = p => { const q = p.replace(NEGATED, ''); return SIGNAL.test(q) || INITIATIVE.test(q); };
// A 15m close as the entry is none (the 15m read is context: htf-to-ltf); nor is the 15m turn "the trigger".
const ENTRY_15M = /\b15m\b(?:(?!\. )[^;])*?\b(?:close[sd]?|closed)\b(?:(?!\. )[^;])*?:\s*(?:the )?(?:confirmation and )?entry\b|\bthe entry(?: is)?(?::| on| at)? (?:on |at )?the 15m (?:candle(?:'s)? )?close\b|\bthe 15m (?:candle(?:'s)? )?close (?:\d{5}\.\d\d )?is the entry\b|\b(?:enter|entry|take it|long|short|buy|sell)(?: it)? (?:on|at) the 15m (?:candle(?:'s)? )?close\b|\bon the 15m close \d{5}\.\d\d, the entry\b|\bit is the entry \(step 6\)/i;
const TRIGGER_15M = /\b15m (?:turn|read|close|reaction|rejection|breakout|BOS|CHoCH|CISD|candle)\b[^.]*?(?<!never |not |never the |not the )\b(?:the trigger|triggers|is our trigger)\b|\bthe trigger(?: is|:) the 15m\b|\btrigger (?:on|at) the 15m\b/i;
const TAG = /`mistake:(?:no-narrative|off-level|weak-flow)`/;
// An entry is a Take or any line that enters: "-> take|enter|full", "-> long|short" (not a position report), "the entry",
// "may be taken", "confirm" (a prepared plan); a skip, pass, wait or loser line is not one.
const ENTRY = /^Take:|-> (?:take|enter|full)\b|-> (?:long|short)\b(?! \d)|\bthe entry(?:[:,]| is\b)|\bmay be taken\b|\b[Cc]onfirm(?:[:,]| \()/;
const NOT_ENTRY = /^(?:Skip|Pass|Wait|Pause|Open|Chop|Serious|Loser):|-> (?:pass|skip|wait)\b|: skip\b|\b(?:below|above|toward|from) the entry\b/;
const blocksOf = text => (text.split('## Examples')[1] || '').split(/\n(?=\S)/).map(flat);
const SKILL_DIRS = () => fs.readdirSync(path.join(ROOT, 'skills')).filter(d => fs.existsSync(path.join(ROOT, 'skills', d, 'SKILL.md')));
const raw = s => fs.readFileSync(path.join(ROOT, 'skills', s, 'SKILL.md'), 'utf8');

/** The examples that break the rule, from each skill's text. */
function examplesProblems(texts) {
  const bad = [];
  let entries = 0;
  let losers = 0;
  for (const [s, text] of Object.entries(texts)) {
    for (const p of blocksOf(text)) {
      if (/^Loser:/.test(p)) { losers += 1; if (!flowRead(p) && !TAG.test(p)) bad.push(`${s}: loser without a flow read or a process-error tag: ${p.slice(0, 90)}`); continue; }
      if (ENTRY.test(p) && !NOT_ENTRY.test(p) && ENTRY_15M.test(p)) bad.push(`${s}: a 15m close as the entry: ${p.slice(0, 90)}`);
      if (ENTRY.test(p) && !NOT_ENTRY.test(p)) { entries += 1; if (!flowRead(p)) bad.push(`${s}: entry without a flow read at its level: ${p.slice(0, 90)}`); }
    }
    { const body = flat(text).replace(/\b(?:never|not)\b(?:(?!\band\b|\s[-–—]\s)[^.;:,])*?15m(?:(?!\band\b|\s[-–—]\s)[^.;:,])*/gi, ''); if (ENTRY_15M.test(body)) bad.push(`${s}: a 15m close as the entry (in its text): ${body.match(ENTRY_15M)[0].slice(0, 80)}`); }
    if (TRIGGER_15M.test(flat(text))) bad.push(`${s}: the 15m read as the trigger: ${flat(text).match(TRIGGER_15M)[0].slice(0, 80)}`);
    // A PLAN example deciding take: its fence carries the flow read (trader-process's line 4).
    for (const fence of text.split('```text').slice(1).map(x => flat(x.split('```')[0]))) {
      if (/\b8 Decision: take\b/.test(fence)) { entries += 1; if (!flowRead(fence)) bad.push(`${s}: a PLAN deciding take without a flow read`); }
    }
  }
  return { bad, entries, losers };
}

test('every worked entry and every Loser in every skill: a flow read at its level from the described values (bar volume alone is none), or a Loser\'s process-error tag', () => {
  const texts = Object.fromEntries(SKILL_DIRS().map(s => [s, raw(s)]));
  const { bad, entries, losers } = examplesProblems(texts);
  assert.ok(entries >= 20 && losers >= 15, `${entries} entries, ${losers} losers checked`);
  assert.deepStrictEqual(bad, []);
  // The checks see what they are for (mutations): a price-only take, a take on bar volume alone, an untagged price-only
  // Loser and a PLAN deciding take on price alone each fail; a tagged Loser passes.
  const FENCE = "`".repeat(3);
  const one = x => examplesProblems({ x: `## Examples\n\n${FENCE}text\n${x}\n${FENCE}\n` }).bad.length;
  assert.strictEqual(one('Take: 4h, 1h up; the 15m rejected it up. Reads: 1h bos up. Filter passed -> take.'), 1);
  assert.strictEqual(one('Take: close top third; vol 1.8x at the IB high: momentum up, buyers\' initiative. Filter passed -> take.'), 1);
  assert.strictEqual(one('Loser: long at 21503.25, stop 21499.00; it stalled: -17 ticks, -$8.50.'), 1);
  assert.strictEqual(one('Loser: long at 21503.25, stop 21499.00; it stalled: -17 ticks, -$8.50. `mistake:weak-flow`'), 0);
  assert.strictEqual(one('PLAN:\n4 Setup: long, 15m rejected prior vah up\n8 Decision: take - full, compose_check OK'), 1);
  // A negated or bare read is none; the new entry forms are caught.
  assert.strictEqual(one('Take: at the prior VAL 21480.00 nothing absorbed, no exhaustion; the 15m rejected it. Filter passed -> take.'), 1);
  assert.strictEqual(one('Take: at the prior VAL 21480.00, absorbed; the 15m rejected it. Filter passed -> take.'), 1);
  assert.strictEqual(one('A 15m rejection of the prior RTH high with the 4h and 1h down -> may be taken.'), 1);
  assert.strictEqual(one('- The briefing lists "15m rejected prior vah up" at the close: confirm, compose_check with the forms true at the close.'), 1);
  // The re-review's mutations: a negation after the keyword, the Tape line beside bar volume, a 15m close as the entry,
  // the 15m turn as the trigger.
  assert.strictEqual(one('Take: at the prior VAL 21480.00, sellers absorbed? none seen; the 15m rejected it. Filter passed -> take.'), 1);
  assert.strictEqual(one('Take: at the IB high, vol 1.8x, the Tape line; buyers\' initiative on the bar. Filter passed -> take.'), 1);
  assert.ok(one('Take: at the prior VAH 21535.00: on the 15m close a wick to 21512.75, close 21536.75, sellers absorbed there: the entry, a limit. Filter passed -> take.') >= 1);
  assert.ok(examplesProblems({ x: 'Text: the 15m turn is the trigger for the long.\n## Examples\n' }).bad.length === 1);
  // The final review's mutations (F5): each widened form is caught.
  for (const x of ['Text: the 15m turn triggers the long.', 'Text: the trigger is the 15m turn.', 'Text: the 15m BOS is the trigger.', 'Text: the 15m close is our trigger.', 'Text: the trigger: the 15m turn.', 'Text: a 15m rejection is the trigger.', 'Text: trigger on the 15m close.']) assert.ok(examplesProblems({ x: x + '\n## Examples\n' }).bad.length >= 1, x);
  // The last review: a 15m close as the entry anywhere in a skill's text fails, its own negated wording allowed.
  for (const x of ['Text: the entry: the 15m close.', 'Text: entry at the 15m close.', 'Text: take it on the 15m close.', 'Text: enter on the 15m candle close.', 'Text: the entry is the 15m candle\'s close.', 'Text: long on the 15m close.', 'Text: a 15m rejection the bias\'s way; it is the entry (step 6).']) assert.ok(examplesProblems({ x: x + '\n## Examples\n' }).bad.length >= 1, x);
  assert.strictEqual(examplesProblems({ x: 'Text: never a 15m close as the entry; the entry is never on the 15m close.\n## Examples\n' }).bad.length, 0);
  // The negation strip stops at a colon or a comma: a negated lead-in never hides the entry after it.
  for (const x of ['Text: Do not wait: enter on the 15m close.', 'Text: Not a CHoCH: the entry is the 15m close.', 'Text: Never chase - enter on the 15m close.', 'Text: Not a sweep and the entry is the 15m close.']) assert.ok(examplesProblems({ x: x + '\n## Examples\n' }).bad.length >= 1, x);
  for (const x of ['Take: at the prior VAH 21535.00 sellers absorbed; the entry is on the 15m close. Filter passed -> take.', 'Take: at the prior VAH 21535.00 sellers absorbed; the 15m close 21536.75 is the entry. Filter passed -> take.',
    'Take: at the prior VAH 21535.00 sellers absorbed; enter at the 15m close. Filter passed -> take.', 'Take: at the prior VAH 21535.00 sellers absorbed; on the 15m close 21536.75, the entry. Filter passed -> take.']) assert.ok(one(x) >= 1, x);
  for (const x of ['Take: at the prior VAL 21480.00, sellers absorbed (unknown); the 15m rejected it. Filter passed -> take.', 'Take: at the prior VAL 21480.00, if sellers absorbed it would be a long; none printed. Filter passed -> take.']) assert.strictEqual(one(x), 1, x);
});

// K (armed.chaseTicks, config/runner.json): past K ticks from the level is a missed entry, so every worked entry sits within K
// of its cited level. Each example stating an entry price is listed (its level and entry as the text gives them) or
// excused by its own id (skill and opening words), with the reason; a new example stating an entry price fails until it is.
const K_EXAMPLES = [
  ['breakout', 'Take', 21385.00, 21383.25], ['breakout', 'Loser', 21614.75, 21616.50],
  ['breakout-vs-fakeout', 'Take', 21615.00, 21616.50],
  ['candle-reading', 'Take', 21615.00, 21613.25], ['candle-reading', 'Loser', 21480.00, 21481.50],
  ['cisd', 'Take', 21520.50, 21522.25], ['cisd', 'Take', 21480.00, 21481.75], ['cisd', 'Loser', 21402.25, 21403.75],
  ['compression', 'Take', 27422.00, 27423.75], ['compression', 'Loser', 27079.75, 27081.50],
  ['exhaustion', 'Take', 21480.00, 21482.00], ['exhaustion', 'Loser', 21480.00, 21482.00],
  ['fib-retracement', 'Take', 21498.00, 21500.00],
  ['levels-and-reactions', 'Take', 21520.50, 21521.00], ['levels-and-reactions', 'Loser', 21402.00, 21403.75],
  ['pullback-vs-reversal', 'Take', 21500.00, 21501.50], ['pullback-vs-reversal', 'Loser', 21500.00, 21501.75],
  ['rejection', 'Take', 21535.00, 21536.75], ['rejection', 'Loser', 21535.00, 21536.75],
  ['absorption', 'Take', 21560.00, 21558.25], ['absorption', 'Take', 21500.00, 21502.00], ['absorption', 'Take', 21540.00, 21541.75],
  ['absorption', 'Loser', 21480.50, 21480.75],
  ['invalidation', 'Take', 21538.50, 21540.25], ['invalidation', 'Loser', 21538.50, 21540.25],
  ['confluence-counting', 'Loser', 21538.50, 21540.25],
  ['htf-to-ltf', '4h UP, 1h UP, no Pullback line', 21650.00, 21651.50],
];
// Excused, one example each: [skill, its opening words, why].
const K_EXCUSED = [
  ['invalidation', 'Skip: long at 21540.25', 'a skip: the stop under the floor, no entry'],
  ['fair-value-gaps', 'Loser: long at 21503.25', 'no level price beside the entry (the gap edge ahead is the target): a weak-flow mistake'],
  ['fib-retracement', 'Loser: long at 21494.75', 'enters inside the zone, no level price beside it: an anticipation mistake (weak-flow)'],
  ['momentum-and-volume', 'Loser: momentum up', 'no level price (a weak-flow mistake)'],
  ['trend-vs-range', 'Loser: not yet declared', 'no level price (a no-narrative mistake)'],
  ['bos-vs-choch', 'Loser: 4h up, 1h ranging', 'a counter-trend short, no level price (a no-narrative mistake)'],
  ['breakout-vs-fakeout', 'Loser: read acceptance', 'no level price beside the entry (a weak-flow mistake)'],
  ['momentum-and-volume', 'Take: bar H 21510.00', 'the IB high is named, not priced; the bar is the read'],
];
const ENTRY_PRICE = /\bclose, (\d{5}\.\d\d)|\b(?:long|short) at (\d{5}\.\d\d)|\blimit (?:at )?(\d{5}\.\d\d)|\bclose[sd]? (?:back above |back below )?(\d{5}\.\d\d)|\bclosed (\d{5}\.\d\d)|, (\d{5}\.\d\d)(?: \([^)]*\))? -> enter|\bpast it within K \((\d{5}\.\d\d)/;
function kProblems(texts, K) {
  const bad = [];
  for (const [s, kind, level, entry] of K_EXAMPLES) {
    const p = (texts[s] ? blocksOf(texts[s]) : []).find(b => b.startsWith(kind) && b.includes(level.toFixed(2)) && b.includes(entry.toFixed(2)));
    if (!p) { bad.push(`${s} ${kind}: ${level.toFixed(2)} and ${entry.toFixed(2)} are not in one example`); continue; }
    if (!Number.isInteger(level / 0.25) || !Number.isInteger(entry / 0.25)) bad.push(`${s}: not tick prices`);
    const ticks = Math.round(Math.abs(entry - level) / 0.25);
    if (ticks > K) bad.push(`${s} ${kind}: ${ticks} ticks from ${level.toFixed(2)}, past K=${K}`);
  }
  for (const [s, text] of Object.entries(texts)) {
    for (const p of blocksOf(text)) {
      if (!/^(?:Take|Loser|Skip|Close|Down)\b|^4h UP, 1h UP/.test(p) || !ENTRY_PRICE.test(p)) continue;
      if (/^Skip:/.test(p) && !K_EXCUSED.some(([x, o]) => x === s && p.startsWith(o))) continue;
      const listed = K_EXAMPLES.some(([x, kind, level, entry]) => x === s && p.startsWith(kind) && p.includes(level.toFixed(2)) && p.includes(entry.toFixed(2)));
      const excused = K_EXCUSED.some(([x, o]) => x === s && p.startsWith(o));
      if (!listed && !excused) bad.push(`${s}: an entry example with no K check: ${p.slice(0, 70)}`);
    }
  }
  return bad;
}
test('K: every worked entry sits within armed.chaseTicks of its cited level (tick-correct); every entry example is checked or excused by its own id', () => {
  const K = require('../../scripts/lib/tunables').runner().armed.chaseTicks;
  const texts = Object.fromEntries(SKILL_DIRS().map(s => [s, raw(s)]));
  assert.deepStrictEqual(kProblems(texts, K), []);
  // Each excuse names one example: exactly one block of its skill starts with its words.
  for (const [s, o, why] of K_EXCUSED) assert.strictEqual(why && blocksOf(texts[s]).filter(b => b.startsWith(o)).length, 1, `excused ${s} "${o}": one example`);
  // An entry price written "close, <price>" is caught too (mutation).
  const FENCE2 = '`'.repeat(3);
  const closeComma = { ...texts, cisd: texts.cisd.replace(FENCE2 + 'text\n', FENCE2 + 'text\nTake: at the prior VAL 21480.00 sellers absorbed; close, 21490.00. Filter passed -> take.\n') };
  assert.ok(kProblems(closeComma, K).some(p => /^cisd: an entry example with no K check/.test(p)), '"close, <price>" is caught');
  // The reviewer's mutation: a 40-tick take added to cisd fails (it is checked by no entry, so it is caught).
  const FENCE = '```';
  const mutated = { ...texts, cisd: texts.cisd.replace(FENCE + 'text\n', FENCE + 'text\nTake: at the prior VAL 21480.00 sellers absorbed; long at 21490.00. Filter passed -> take.\n') };
  assert.ok(kProblems(mutated, K).some(p => /^cisd: an entry example with no K check/.test(p)), 'an unchecked entry example is caught');
  assert.ok(Math.round(Math.abs(21490.00 - 21480.00) / 0.25) > K);
});

// The re-review (F1): one wording for the 15m read in every home that states it, so no home lets the model wait for a
// structure close or trigger on the 15m read.
const READ_15M = "The 15m confirmation is narrative context and, until the entry-check code change, compose_check's precondition in a prop attempt; it never triggers the entry. Once it is true, the entry is the flow signal at the marked level with the earliest price evidence: no further structure close to wait for.";
test('the 15m read: one owner (htf-to-ltf; the README, a doc, quotes it), one-line pointers elsewhere; pullback-vs-reversal\'s turn is context and its entries a flow signal', () => {
  for (const f of ['skills/htf-to-ltf/SKILL.md', 'README.md']) {
    const t = flat(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    assert.ok(t.includes(READ_15M.replace(/\.$/, '')), f);
  }
  // Single responsibility: no other skill restates it; trade-lifecycle points to its owner.
  for (const s of SKILL_DIRS().filter(x => x !== 'htf-to-ltf')) assert.ok(!flat(raw(s)).includes('compose_check\'s precondition in a prop attempt; it never triggers the entry'), s);
  assert.ok(read('trade-lifecycle').includes('the 15m form and the entry are `htf-to-ltf`\'s'));
  assert.ok(read('prepare-ahead').includes('The flow read at the marked level (`flow-reading`; the entry filter: `trader-process`) decides'));
  const pvr = read('pullback-vs-reversal');
  assert.ok(pvr.includes('attempt: nothing to take until a new 15m turn (compose\'s precondition) and a flow signal at a marked level'), 'step 8: the 15m turn is a precondition, the flow signal decides');
  for (const p of blocksOf(fs.readFileSync(path.join(ROOT, 'skills', 'pullback-vs-reversal', 'SKILL.md'), 'utf8')).filter(b => /-> enter\b/.test(b))) {
    assert.match(p, /15m turn: [^;]*\(context\)/, `the 15m turn is context: ${p.slice(0, 60)}`);
    assert.ok(flowRead(p), p.slice(0, 60));
  }
});

test('mtf-entry says at its top that its 3m triggers are replay-only legacy, scheduled for deletion, never a live entry (the re-review F8)', () => {
  const t = read('mtf-entry');
  const top = t.slice(0, t.indexOf('## How It Works'));
  assert.ok(top.includes('Replay-only legacy, scheduled for deletion: its 3m triggers are never a live entry; enter only by the entry filter (`trader-process`).'));
});

// The direction convention (the final review F3): "sellers absorbed" is the sellers' aggression absorbed, a LONG signal;
// "buyers absorbed" a SHORT one. Active "sellers absorb" is the sellers absorbing (a short); initiative and stepping in
// are the named side's own. Every worked entry's and every quiz item's flow read agrees with its side.
const CLAIMS = [
  // Active: who absorbed whose aggression ("sellers absorbed the buying": sellers passive, a short).
  [/\b(buyers|sellers) absorbed the (?:buying|selling|buyers|sellers)\b/gi, who => (who === 'buyers' ? 'long' : 'short')],
  [/\b(buyers|sellers) absorb(?:s|ing)?\b/gi, who => (who === 'buyers' ? 'long' : 'short')],
  // Passive: whose aggression was absorbed ("sellers absorbed", "sellers were absorbed": a long).
  [/\b(buyers|sellers)\W{0,2}\s?(?:were |being )?absorbed\b(?! the (?:buying|selling|buyers|sellers)\b)/gi, who => (who === 'sellers' ? 'long' : 'short')],
  [/\b(buyers|sellers)'? initiative\b/gi, who => (who === 'buyers' ? 'long' : 'short')],
  [/\b(buyers|sellers) stepp(?:ed|ing) in\b/gi, who => (who === 'buyers' ? 'long' : 'short')],
];
const hasClaim = s => CLAIMS.some(([re]) => new RegExp(re.source, 'i').test(s));
const only = (l, s) => (l === s ? null : (l ? 'long' : 'short'));
/** The side a text states: long or short (one of them only), else its reads' direction (up/down in a read or a Bias line). */
function sideOf(raw) {
  // A side named only to refuse it ("no short", "never long") is not the example's side.
  const s = raw.replace(/\b(?:no|never|not)\s+(?:a\s+)?(?:long|short)s?\b/gi, '');
  const words = only(/\blong\b/i.test(s), /\bshort\b/i.test(s));
  if (words) return words;
  const dirs = [...s.matchAll(/\b(?:rejected|broke|cisd|bos|choch|momentum|compression break|absorption at [a-z0-9 ]+?)\b[^.;\x60]*?\b(up|down)\b/gi)].map(m => m[1].toLowerCase());
  const reads = only(dirs.includes('up'), dirs.includes('down'));
  if (reads) return reads;
  return only(/\b(?:4h|1h)(?: and 1h)? up\b|\b4h,? 1h up\b|\bbias long\b/i.test(s), /\b(?:4h|1h)(?: and 1h)? down\b|\b4h,? 1h down\b|\bbias short\b/i.test(s));
}
const conflicts = (text, side) => {
  const seen = [];
  let rest = text;
  for (const [re, to] of CLAIMS) for (const m of rest.matchAll(re)) seen.push([m[0], to(m[1].toLowerCase())]);
  // The active "absorbed the buying" also matches the passive's start: drop that double read.
  const active = new Set(seen.filter(([w]) => / the (?:buying|selling|buyers|sellers)$/i.test(w)).map(([w]) => w.replace(/ the (?:buying|selling|buyers|sellers)$/i, '')));
  return seen.filter(([w]) => !active.has(w)).filter(([, s]) => s !== side).map(([w]) => w);
};
function directionProblems(skills, items) {
  const bad = [];
  for (const [s, text] of Object.entries(skills)) {
    // Entries and Losers (a Loser's read is checked for its side too).
    for (const p of blocksOf(text).filter(x => ((ENTRY.test(x) && !NOT_ENTRY.test(x)) || /^Loser:/.test(x)) && hasClaim(x))) {
      const side = sideOf(p);
      if (!side) { bad.push(`${s}: an entry with a flow read and no side stated: ${p.slice(0, 60)}`); continue; }
      for (const w of conflicts(p, side)) bad.push(`${s}: "${w}" on a ${side}: ${p.slice(0, 60)}`);
    }
  }
  for (const q of items) {
    if (!hasClaim(q.text || '')) continue;
    const side = sideOf(`${q.rule || ''} ${q.answer || ''}`) || sideOf(q.text || '');
    if (!side) { bad.push(`${q.id}: a flow read and no side stated`); continue; }
    for (const w of conflicts(q.text || '', side)) bad.push(`${q.id}: "${w}" on a ${side}`);
  }
  return bad;
}
test('the direction convention fails closed: every flow-bearing worked entry and quiz item states its side, and its flow read agrees (sellers absorbed: long; buyers absorbed: short)', () => {
  const skills = Object.fromEntries(SKILL_DIRS().map(s => [s, raw(s)]));
  const quiz = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'context-quiz.json'), 'utf8'));
  const fixtures = fs.readdirSync(path.join(ROOT, 'tests', 'fixtures', 'quiz')).filter(x => x.endsWith('.json')).map(x => JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'quiz', x), 'utf8')));
  const items = [...quiz.questions, ...(quiz.partB || []), ...fixtures.flatMap(j => j.questions || j.items || (Array.isArray(j) ? j : []))];
  assert.ok(items.length > 150, `${items.length} items`);
  assert.deepStrictEqual(directionProblems(skills, items), []);
  // Mutations: a long take on "buyers absorbed"; q36 (short) on "sellers absorbed"; q40 (long) flipped; htf-to-ltf's
  // initiative flipped; an unsided flow item; the active and "were absorbed" forms.
  const flipTake = { ...skills, rejection: skills.rejection.replace('sellers\n  absorbed there: the entry', 'buyers\n  absorbed there: the entry') };
  assert.ok(directionProblems(flipTake, []).some(p => p.startsWith('rejection:')), 'a long take on buyers absorbed');
  const q36 = items.find(x => x.id === 'q36');
  assert.ok(directionProblems({}, [{ ...q36, text: q36.text.replace('buyers absorbed', 'sellers absorbed') }]).length > 0, 'q36 flipped');
  const q40 = items.find(x => x.id === 'q40');
  assert.ok(directionProblems({}, [{ ...q40, text: q40.text.replace('sellers absorbed', 'buyers absorbed') }]).length > 0, 'q40 flipped');
  const htf = { 'htf-to-ltf': skills['htf-to-ltf'].replace("buyers' initiative", "sellers' initiative") };
  assert.ok(directionProblems(htf, []).some(p => p.startsWith('htf-to-ltf:')), 'htf-to-ltf initiative flipped');
  assert.ok(directionProblems({}, [{ id: 'x', text: 'At the level sellers absorbed. Which way?', rule: 'read it' }]).length === 1, 'unsided fails');
  assert.ok(directionProblems({}, [{ id: 'y', text: 'At the high sellers absorbed the buying.', rule: 'a long' }]).length === 1, 'active absorbed the buying: a short');
  assert.ok(directionProblems({}, [{ id: 'z', text: 'At the low sellers were absorbed.', rule: 'a short' }]).length === 1, 'were absorbed: a long');
  // A Loser's read is checked; "<side> absorbed the <other side>" is active.
  const flipLoser = { rejection: skills.rejection.replace('as context, sellers absorbed: long at', 'as context, buyers absorbed: long at') };
  assert.ok(directionProblems(flipLoser, []).some(p => p.startsWith('rejection:')), 'a long Loser on buyers absorbed');
  assert.ok(directionProblems({}, [{ id: 'w', text: 'At the high sellers absorbed the buyers.', rule: 'a long' }]).length === 1, 'sellers absorbed the buyers: a short');
  assert.strictEqual(directionProblems({}, [{ id: 'v', text: 'At the low buyers absorbed the sellers.', rule: 'a long' }]).length, 0, 'buyers absorbed the sellers: a long');
});
