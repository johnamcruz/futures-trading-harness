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
  // The example's three lines fit the prompt's premarket view (config/runner.json prompt.planChars).
  const ex = fs.readFileSync(path.join(ROOT, 'skills', 'premarket', 'SKILL.md'), 'utf8').split('## Examples')[1];
  // The owner's chosen worked example (an order flow book, Ch. 4, "The Session Narrative"): its three lines.
  const three = flat(ex.slice(ex.indexOf('HYPOTHESIS:'), ex.indexOf('\nNeither level')));
  assert.match(three, /^HYPOTHESIS: [^.]+\. LEVELS: [^.]+\. INVALID: [^.]+\.\s*$/);
  assert.ok(three.length <= require('../../scripts/lib/tunables').runner().prompt.planChars, `${three.length} chars`);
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

// The entry audit (2026-12-14, PRICE-ACTION-ENTRY-INVENTORY PR 1): the old pin above protected takes whose reads held no
// flow at all. Levels are the map, the flow at the level is the read, price only confirms it: every worked take, in
// every skill, carries a flow read (who traded at the level) or it is no take.
const FLOW_READ = /absorb|initiative|stepp(?:ed|ing) in|exhaust|the Tape line|the flip/i;
const takesOf = text => (text.split('## Examples')[1] || '').split(/\n(?=\S)/).map(flat).filter(p => /-> take\b/.test(p));

test('every worked take in every skill carries a flow read at its level; a price-only take is none', () => {
  const bad = [];
  let n = 0;
  for (const s of fs.readdirSync(path.join(ROOT, 'skills')).filter(d => fs.existsSync(path.join(ROOT, 'skills', d, 'SKILL.md')))) {
    for (const p of takesOf(fs.readFileSync(path.join(ROOT, 'skills', s, 'SKILL.md'), 'utf8'))) { n += 1; if (!FLOW_READ.test(p)) bad.push(`${s}: ${p.slice(0, 100)}`); }
  }
  assert.ok(n >= 15, `${n} takes checked`);
  assert.deepStrictEqual(bad, []);
  // The check sees what it is for: the old price-only take fails it.
  assert.ok(!FLOW_READ.test(takesOf('## Examples\nTake: 4h, 1h up; the 15m rejected it up. Reads: 1h bos up. Filter passed -> take.\n')[0]));
});
