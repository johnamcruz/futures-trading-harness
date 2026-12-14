'use strict';

// Two reads added to flow-reading from a book study (owner delegated, 2026-12-05): pass-through (in the Genuine buying
// pressure distinction) and a pullback that is not a turn. Teaching only: no gate, rulebook, stop, trail, sizing or entry code
// reads them. Each is one sentence in one home, red on the base (absent there) and mutation-checked: each is cut from the skill
// by its opening words, must equal its pin whole, and must carry no forecast or action word (the check runs on the skill's
// text, not on the pin). Neither sits in the Reading order, the part a cycle quotes to the head trader (its situational budget
// has a few bytes of room: tests/lib/skill-delivery.test.js); the head sees only the class name, through the volume analyst's
// Flow line. Three of the study's reads were dropped on review (the rejection's kind, a balance signature, the first 15
// minutes) and stay out.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const flat = t => t.replace(/\s+/g, ' ');
const SKILL = flat(fs.readFileSync(path.join(ROOT, 'skills/flow-reading/SKILL.md'), 'utf8'));
const FORECAST = /\b(?:will|would|likely|unlikely|expect\w*|going to|about to|probab\w*|predict\w*|forecasts?|comes next|leads? to|soon)\b/i;
const ACTION = /\b(?:stop|exit|size|sizing|target|trail|veto|skip|enter|entry|trigger)\b/i;

/** Where each read lives (from the part's opening words to the next part's), and the whole sentence. */
const READS = [
  { name: 'pass-through', home: '- **Genuine buying pressure**:', until: 'Selling pressure is the mirror.',
    text: 'A close through a level on runs the move\'s way, with the next bar holding beyond and no net turning, is a level not defended: no rejection read there (a hypothesis).' },
  { name: 'pullback, not a turn', home: '- **Pullback, not a turn** (hypothesis):', until: '- **Absorption**',
    text: 'on a with-bias trend, a pullback with no stacked run against and the `Pullback` line\'s volume `falling` is no read against the side.' },
];

/** Dropped on review (2026-12-05): each stays out of the skill. */
const DROPPED = ['rejection on a trend day', 'rising and falling in turn', '**Balance**', 'first 15 minutes', 'rebalancing', 'with no stall', 'lighter volume than the impulse', 'opposite net is moderate', '- **Pass-through**'];

/** The sentence the skill holds from these opening words to its first full stop. */
const cut = (text, opening) => {
  const at = text.indexOf(opening);
  if (at < 0) return null;
  const end = text.indexOf('. ', at);
  return text.slice(at, end < 0 ? text.length : end + 1);
};
const opening = r => r.text.split(' ').slice(0, 5).join(' ');

test('each of the two reads is in the skill whole, in its home, after that home\'s opening and before the next part', () => {
  for (const r of READS) {
    assert.strictEqual(cut(SKILL, opening(r)), r.text, r.name);
    const home = SKILL.indexOf(r.home);
    const until = SKILL.indexOf(r.until, home);
    assert.ok(home >= 0 && until > home, `${r.name}: home ${r.home}`);
    const at = SKILL.indexOf(r.text);
    assert.ok(at > home && at + r.text.length <= until, `${r.name}: inside ${r.home}, before ${r.until}`);
    assert.strictEqual(SKILL.split(opening(r)).length, 2, `${r.name}: said once`);
  }
});

test('the reads dropped on review stay out', () => {
  for (const d of DROPPED) assert.ok(!SKILL.includes(d), `dropped: ${d}`);
});

test('each read is present tense, a read only: no forecast word, no stop, exit, size, trigger or veto', () => {
  for (const r of READS) {
    const s = cut(SKILL, opening(r)) || '';
    assert.ok(s.length > 0, r.name);
    assert.doesNotMatch(s, FORECAST, `${r.name}: no forecast wording`);
    assert.doesNotMatch(s, ACTION, `${r.name}: a read, never an action`);
  }
});

test('the reads reach what the model receives: the volume analyst in both modes; none grows the head\'s cycle section', () => {
  const { opencodeJson } = require('../../scripts/lib/harness-sync');
  for (const mode of ['full', 'index']) {
    const prompt = flat(JSON.parse(opencodeJson(ROOT, { mode })).agent['volume-liquidity-analyst'].prompt);
    for (const r of READS) assert.ok(prompt.includes(r.text), `${mode}: ${r.name}`);
  }
  const SS = require('../../scripts/lib/situational-skills');
  const section = flat(SS.sectionOf(ROOT, SS.SECTIONS.flow));
  for (const r of READS) assert.ok(!section.includes(opening(r)), `head section: ${r.name}`);
});
