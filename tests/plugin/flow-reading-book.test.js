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
const MAV = flat(fs.readFileSync(path.join(ROOT, 'skills/momentum-and-volume/SKILL.md'), 'utf8'));
const FORECAST = /\b(?:will|would|likely|unlikely|expect\w*|going to|about to|probab\w*|predict\w*|forecasts?|comes next|leads? to|soon)\b/i;
const ACTION = /\b(?:stop|exit|size|sizing|target|trail|veto|skip|enter|entry|trigger)\b/i;

/** Where each read lives (from the part's opening words to the next part's), and the whole sentence. Pass-through moved
 * with initiative to its owner, momentum-and-volume (the owner, 2026-12-14: one skill per flow concept, flow-reading links it). */
const READS = [
  { name: 'pass-through', skill: 'momentum-and-volume', home: '**Initiative** (effort with result):', until: 'The values\' meaning',
    text: 'A close through a level on runs the move\'s way, with the next bar holding beyond and no net turning, is a level not defended: no rejection there (a hypothesis).' },
  { name: 'pullback, not a turn', skill: 'flow-reading', home: '- **Pullback, not a turn** (hypothesis):', until: '- **Failed breakout**',
    text: 'on a with-bias trend, a pullback with no stacked run against and the `Pullback` line\'s volume `falling` is no read against the side.' },
];

/** Dropped on review (2026-12-05): each stays out of the skill. */
// 'first 15 minutes' left the list on the owner's ask (2026-12-15, the book's Ch.8): runs are common in the regular open's first
// 15 minutes and vs normal reads high there; flow-reading's Footprint data says so.
const DROPPED = ['rejection on a trend day', 'rising and falling in turn', '**Balance**', 'rebalancing', 'with no stall', 'lighter volume than the impulse', 'opposite net is moderate', '- **Pass-through**'];

/** The sentence the skill holds from these opening words to its first full stop. */
const cut = (text, opening) => {
  const at = text.indexOf(opening);
  if (at < 0) return null;
  const end = text.indexOf('. ', at);
  return text.slice(at, end < 0 ? text.length : end + 1);
};
const textOf = r => (r.skill === 'flow-reading' ? SKILL : MAV);
const opening = r => r.text.split(' ').slice(0, 5).join(' ');

test('each of the two reads is in the skill whole, in its home, after that home\'s opening and before the next part', () => {
  for (const r of READS) {
    const S = textOf(r);
    assert.strictEqual(cut(S, opening(r)), r.text, r.name);
    const home = S.indexOf(r.home);
    const until = S.indexOf(r.until, home);
    assert.ok(home >= 0 && until > home, `${r.name}: home ${r.home}`);
    const at = S.indexOf(r.text);
    assert.ok(at > home && at + r.text.length <= until, `${r.name}: inside ${r.home}, before ${r.until}`);
    assert.strictEqual(S.split(opening(r)).length, 2, `${r.name}: said once`);
    assert.ok(!(r.skill === "flow-reading" ? MAV : SKILL).includes(opening(r)), `${r.name}: in its one home only`);
  }
});

test('the reads dropped on review stay out', () => {
  for (const d of DROPPED) assert.ok(!SKILL.includes(d) && !MAV.includes(d), `dropped: ${d}`);
});

test('each read is present tense, a read only: no forecast word, no stop, exit, size, trigger or veto', () => {
  for (const r of READS) {
    const s = cut(textOf(r), opening(r)) || '';
    assert.ok(s.length > 0, r.name);
    assert.doesNotMatch(s, FORECAST, `${r.name}: no forecast wording`);
    assert.doesNotMatch(s, ACTION, `${r.name}: a read, never an action`);
  }
});

test('the reads reach what the model receives: the volume analyst (full mode: embedded; index mode: embedded or in its index, one lookup away); none grows the head\'s cycle section', () => {
  const { opencodeJson } = require('../../scripts/lib/harness-sync');
  for (const mode of ['full', 'index']) {
    const prompt = flat(JSON.parse(opencodeJson(ROOT, { mode })).agent['volume-liquidity-analyst'].prompt);
    for (const r of READS) assert.ok(prompt.includes(r.text) || (mode === 'index' && prompt.includes(`- ${r.skill}: `)), `${mode}: ${r.name}`);
  }
  const SS = require('../../scripts/lib/situational-skills');
  const section = flat(SS.sectionOf(ROOT, SS.SECTIONS.flow));
  for (const r of READS) assert.ok(!section.includes(opening(r)), `head section: ${r.name}`);
});
