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

test('(1) an absorption entry is at the level: price more than the briefing\'s 1R from it is not an absorption read at it, wait for a return', () => {
  has(ABSORB, '- **Entry**: at the level. Price more than the briefing\'s 1R from it (the Level line\'s distance) is not an absorption read at it: wait for a return.');
  assert.doesNotMatch(FLOW, /wait for a return/, 'said once, in absorption');
});

test('(2) a sweep-and-reclaim with the break\'s flow still printing: price outweighs flow, settled in flow-reading only', () => {
  has(FLOW, '**Failed breakout**: price trades through a level and closes back inside (`breakout-vs-fakeout`); the break\'s aggression fading or flipping confirms it. Still printing on the closing candle: price outweighs flow, it stays failed and weakens, never a veto, and is not genuine pressure.');
  assert.doesNotMatch(FLOW, /the aggression with the break fades or flips, and price closes back inside/, 'the old definition made fading flow part of a failed breakout');
  has(FLOW, 'price makes progress (closes beyond the level; with no level, the prior bar\'s high)');
  assert.doesNotMatch(FLOW, /closes beyond the level or the prior bar's high/);
});

test('(3) "a sweep alone" is exact (no reaction at a level, no bias side) and the break\'s flow is only pointed to', () => {
  has(BVF, 'Read a sweep alone (no reaction at a level, no bias side) as no reversal signal; the break\'s flow is `flow-reading`\'s.');
  assert.doesNotMatch(BVF, /aggress|delta|stacked|running value/i, 'no flow knowledge outside flow-reading');
});

test('(4) quote values as printed: an R, a distance, a slope or a tag the briefing does not print is unknown, said once in trader-process', () => {
  has(TP, 'Quote values as printed: an R, a distance, a slope or a tag it doesn\'t print is `unknown`, never worked out.');
  assert.doesNotMatch(FLOW + BVF + ABSORB, /Quote (a )?values? as printed/);
});

test('(5) the stacked cut is flow-reading\'s, in price levels, not the broker\'s; a shorter run is weaker, never a condition for a take', () => {
  has(FLOW, 'The field gives the run\'s length in price levels: 3 or more in a row is stacked (buyers lifted every offer, or sellers hit every bid); the cut is this skill\'s, not the broker\'s, and a shorter run is weaker, never a condition for a take.');
  assert.doesNotMatch(TP + BVF + ABSORB, /stacked/i, 'the cut is said once, in flow-reading');
});

test('the changed text reaches the prompts the roles run on (opencode, full and index modes), by what the model receives', () => {
  const { opencodeJson } = require('../../scripts/lib/harness-sync');
  const need = {
    'volume-liquidity-analyst': ['it stays failed and weakens', 'Quote values as printed', 'the cut is this skill\'s, not the broker\'s'],
    'fth-head-trader': ['Quote values as printed'],
  };
  for (const mode of ['full', 'index']) {
    const agents = JSON.parse(opencodeJson(ROOT, { mode })).agent;
    // The head trader has a prompt of its own in index mode only (full mode: it loads its skills as its body says).
    for (const [role, pins] of Object.entries(need)) if (agents[role].prompt) for (const p of pins) assert.ok(flat(agents[role].prompt).includes(p), `${mode} ${role}: ${p}`);
    // absorption is a looked-up skill in index mode and embedded in full mode.
    if (mode === 'full') assert.ok(flat(agents['volume-liquidity-analyst'].prompt).includes('is not an absorption read at it: wait for a return'), 'full: absorption\'s entry line');
    assert.ok(mode === 'full' || agents['fth-head-trader'].prompt, 'index mode: the head prompt exists');
  }
});
