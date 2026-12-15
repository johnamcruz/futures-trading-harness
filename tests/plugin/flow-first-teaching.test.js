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
const SIGNAL = /absorbed|exhaust|stepp(?:ed|ing) in|the flip|divergence/i;
const INITIATIVE = /initiative/i;
const DESCRIBED = /the Tape line|\bTape:|\bnets [+-]?\d/i;
const flowRead = p => SIGNAL.test(p) || (INITIATIVE.test(p) && DESCRIBED.test(p));
const TAG = /`mistake:(?:no-narrative|off-level|weak-flow)`/;
const ENTRY = /^Take:|-> take\b|-> enter\b|-> full\b/;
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
      if (ENTRY.test(p)) { entries += 1; if (!flowRead(p)) bad.push(`${s}: entry without a flow read at its level: ${p.slice(0, 90)}`); }
    }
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
});

// K (armed.chaseTicks, config/runner.json): past K ticks from the level is a missed entry, so every worked entry sits within K
// of its cited level. Each entry example with both prices stated is listed here, its level and its entry as the text gives
// them; the list is complete (every Take or Loser stating a level price and an entry price is in it or excused).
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
  ['absorption', 'Loser', 21480.50, 21480.75],
];
test('K: every worked entry sits within armed.chaseTicks of its cited level (tick-correct); past K is a miss', () => {
  const K = require('../../scripts/lib/tunables').runner().armed.chaseTicks;
  for (const [s, kind, level, entry] of K_EXAMPLES) {
    const p = blocksOf(raw(s)).filter(b => b.startsWith(`${kind}:`)).find(b => b.includes(level.toFixed(2)) && b.includes(entry.toFixed(2)));
    assert.ok(p, `${s} ${kind}: ${level.toFixed(2)} and ${entry.toFixed(2)} are in one example`);
    const ticks = Math.round(Math.abs(entry - level) / 0.25);
    assert.ok(Number.isInteger(level / 0.25) && Number.isInteger(entry / 0.25), `${s}: tick prices`);
    assert.ok(ticks <= K, `${s} ${kind}: ${ticks} ticks from ${level.toFixed(2)}, past K=${K}`);
  }
  // Every entry example stating an entry ("long at", "short at", "limit", "closes"/"close" a price) is listed or excused.
  const EXCUSED = {
    'invalidation': 'a stop example: its level is the 15m low, not an entry level',
    'confluence-counting': 'a size example: no level price',
    'fair-value-gaps': 'its Loser states no level price (the gap edge ahead is the target)',
    'fib-retracement': 'its Loser enters inside the zone (no level price stated beside it)',
    'momentum-and-volume': 'no level price (the IB high is named, not priced)',
    'trend-vs-range': 'no level price',
    'bos-vs-choch': 'its Loser is a counter-trend short (`mistake:no-narrative`), no level price',
    'breakout-vs-fakeout': 'its Loser states no level price',
    'absorption': 'its Take states no entry price',
    'pullback-vs-reversal': 'the other entries state no entry price',
    'cisd': 'listed',
  };
  for (const s of SKILL_DIRS()) {
    for (const p of blocksOf(raw(s)).filter(b => /^(Take|Loser):/.test(b) && /\b(?:long|short) at \d{5}\.\d\d|\blimit (?:at )?\d{5}\.\d\d|\bcloses? \d{5}\.\d\d/.test(b))) {
      const listed = K_EXAMPLES.some(([x, kind, , entry]) => x === s && p.startsWith(`${kind}:`) && p.includes(entry.toFixed(2)));
      assert.ok(listed || EXCUSED[s], `${s}: an entry example not in K_EXAMPLES: ${p.slice(0, 80)}`);
    }
  }
  // The check sees what it is for: 9 ticks is past K.
  assert.ok(Math.round(Math.abs(21482.25 - 21480.00) / 0.25) > K);
});
