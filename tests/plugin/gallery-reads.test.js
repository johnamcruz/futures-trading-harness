'use strict';

// Reading gaps found by scoring the model's reads against audited cards, settled once and in one place each (owner delegated the
// call, 2026-12-03). Teaching only: no gate, rulebook, stop, trail, sizing, side rule or declared-trend rule reads these skills'
// text. One pin per clause, each red on the base (the text is absent there) and mutation-checked (removing or flipping a
// clause fails its pin). flow-reading holds every order-flow fact; the others reference it. The evidence per clause is in the
// pull request, not here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = t => t.replace(/\s+/g, ' ');
const FLOW = flat(read('skills/flow-reading/SKILL.md'));
const BVF = flat(read('skills/breakout-vs-fakeout/SKILL.md'));
const ABSORB = flat(read('skills/absorption/SKILL.md'));
const TP = flat(read('skills/trader-process/SKILL.md'));
const has = (text, pin) => assert.ok(text.includes(pin), `missing: ${pin}`);

test('(1) absorption states no entry rule of its own: late entry is the gate\'s, and compose_check already refuses a close beyond the level', () => {
  assert.doesNotMatch(ABSORB, /\*\*Entry\*\*|more than 1R|wait for a return/, 'an Entry clause contradicted compose_check on both readings of "past"');
});

test('(2) a sweep-and-reclaim with the break\'s flow still printing: no signal to fade (the flow is the read), settled in flow-reading only', () => {
  has(FLOW, '**Failed breakout**: price trades through a level and closes back inside (`breakout-vs-fakeout`); the break\'s aggression fading or flipping confirms it; still printing at the close: no signal to fade, no trade.');
  // feat/flow-first: the flow is the read; price against it confirms nothing (the old Conflict line, price over flow, is gone).
  has(FLOW, 'Price against it (a close through the absorbed level, the net the break\'s way, unrecovered; no progress after initiative) confirms nothing: the signal failed, no trade.');
  assert.doesNotMatch(FLOW, /price outweighs flow, it stays failed|never a veto, and is not genuine/, 'the Conflict line says it once');
  assert.doesNotMatch(FLOW, /the aggression with the break fades or flips, and price closes back inside/, 'the old definition made fading flow part of a failed breakout');
  // Initiative's own read moved to its owner, momentum-and-volume (the owner, 2026-12-14: one skill per flow concept).
  has(flat(read('skills/momentum-and-volume/SKILL.md')), 'price progressing (closes beyond the level, else the prior bar\'s high; the mirror short)');
  assert.doesNotMatch(FLOW, /closes beyond the level or the prior bar's high/);
});

test('(3) a sweep is no reversal signal on its own; with the trend at a key level it is context, never over the 4h/1h side; the break\'s flow is only pointed to', () => {
  has(BVF, 'Read a sweep alone as no reversal signal; with the trend at a key level it is context, never over the 4h/1h side. The break\'s flow is `flow-reading`\'s.');
  assert.doesNotMatch(BVF, /no reaction at a level|no bias side/, 'a sweep is itself a rejected relation: the parenthetical loosened never-counter');
  assert.doesNotMatch(BVF, /aggress|delta|stacked|running value/i, 'no flow knowledge outside flow-reading');
});

test('(4) quote values as printed: never invent or estimate one the briefing does not print; the arithmetic the skills prescribe stays', () => {
  has(TP, 'quote it as printed, never invent or estimate one (an R, a slope, a tag); arithmetic the skills prescribe on printed numbers stays.');
  assert.doesNotMatch(TP, /never worked out/, 'it contradicted take-profit\'s points-over-stop R and the "compute only what it doesn\'t hold" lines');
  has(flat(read('skills/take-profit/SKILL.md')), 'a target\'s R is its points over the stop\'s points');
  has(flat(read('skills/bar-briefing/SKILL.md')), 'compute only what it doesn\'t hold');
  assert.doesNotMatch(FLOW + BVF + ABSORB, /quote it as printed/i);
});

test('(5) the stacked cut: 3 or more in a row unless the broker\'s words state another; a take never needs a run of 3', () => {
  has(FLOW, '3 or more in a row is stacked, unless the words state another convention; a take never needs a run of 3)');
  assert.doesNotMatch(TP + BVF + ABSORB, /stacked/i, 'the cut is said once, in flow-reading');
});

test('(6) the quote clause leans on what the briefing prints: every Price line states its 1R in points and names its timeframe (red if the renderer stops printing it)', () => {
  for (const f of ['views-MNQ-3m.txt', 'views-MNQ-1m.txt', 'views-M2K-3m.txt']) {
    const lines = read(`tests/fixtures/golden/${f}`).split('\n').filter(l => l.startsWith('- Price '));
    assert.ok(lines.length > 0, f);
    for (const l of lines) assert.match(l, /1R = [\d.]+ pts \(.*\d+m reference stop\)/, `${f}: ${l}`);
  }
  assert.match(read('tests/fixtures/golden/views-MNQ-3m.txt'), /^- Room above \(R = the 3m reference stop\): .*\([\d.]+ pts, [\d.]+R\)/m, 'the Room line: points and R');
});

test('the changed text reaches the prompts the roles run on (opencode, full and index modes), by what the model receives', () => {
  const { opencodeJson } = require('../../scripts/lib/harness-sync');
  const need = {
    'volume-liquidity-analyst': ['no signal to fade, no trade', 'quote it as printed', 'a take never needs a run of 3'],
    'fth-head-trader': ['quote it as printed'],
  };
  for (const mode of ['full', 'index']) {
    const agents = JSON.parse(opencodeJson(ROOT, { mode })).agent;
    // The head trader has a prompt of its own in index mode only (full mode: it loads its skills as its body says).
    for (const [role, pins] of Object.entries(need)) if (agents[role].prompt) for (const p of pins) assert.ok(flat(agents[role].prompt).includes(p), `${mode} ${role}: ${p}`);
    assert.ok(mode === 'full' || agents['fth-head-trader'].prompt, 'index mode: the head prompt exists');
  }
});
