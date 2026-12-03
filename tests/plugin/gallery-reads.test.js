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

test('(1) an absorption entry is at the level: a close more than 1R past it (printed Level distance, printed 1R) is not absorption at it; an unprinted distance is unknown; no wait the gate lacks', () => {
  has(ABSORB, '- **Entry**: at the level. A close more than 1R past it (the Level line\'s distance; the printed 1R names its timeframe) is not absorption at it; a distance the briefing doesn\'t print is `unknown`.');
  assert.doesNotMatch(ABSORB, /wait for a return/, 'compose_check has no such condition');
  assert.doesNotMatch(FLOW, /not absorption at it/, 'said once, in absorption');
});

test('(2) a sweep-and-reclaim with the break\'s flow still printing: the Conflict rule holds, settled in flow-reading only', () => {
  has(FLOW, '**Failed breakout**: price trades through a level and closes back inside (`breakout-vs-fakeout`); the break\'s aggression fading or flipping confirms it. Still printing on the closing candle: the Conflict rule holds, so the breakout stays failed, weakened, and is not genuine pressure.');
  has(FLOW, '- Conflict: price and structure outweigh flow.');
  assert.doesNotMatch(FLOW, /price outweighs flow, it stays failed/, 'the Conflict line says it once');
  assert.doesNotMatch(FLOW, /the aggression with the break fades or flips, and price closes back inside/, 'the old definition made fading flow part of a failed breakout');
  has(FLOW, 'price makes progress (closes beyond the level; with no level, the prior bar\'s high)');
  assert.doesNotMatch(FLOW, /closes beyond the level or the prior bar's high/);
});

test('(3) a sweep is no reversal signal on its own; with the trend at a key level it is a read, never over the 4h/1h side; the break\'s flow is only pointed to', () => {
  has(BVF, 'Read a sweep alone as no reversal signal; with the trend at a key level it is a read, never over the 4h/1h side. The break\'s flow is `flow-reading`\'s.');
  assert.doesNotMatch(BVF, /no reaction at a level|no bias side/, 'a sweep is itself a rejected relation: the parenthetical loosened never-counter');
  assert.doesNotMatch(BVF, /aggress|delta|stacked|running value/i, 'no flow knowledge outside flow-reading');
});

test('(4) quote values as printed: never invent or estimate one the briefing does not print; the arithmetic the skills prescribe stays', () => {
  has(TP, 'Quote values as printed; never invent or estimate one the briefing doesn\'t print (an R, a slope, a tag). Arithmetic the skills prescribe on printed numbers stays.');
  assert.doesNotMatch(TP, /never worked out/, 'it contradicted take-profit\'s points-over-stop R and the "compute only what it doesn\'t hold" lines');
  has(flat(read('skills/take-profit/SKILL.md')), 'a target\'s R is its points over the stop\'s points');
  has(flat(read('skills/bar-briefing/SKILL.md')), 'compute only what it doesn\'t hold');
  assert.doesNotMatch(FLOW + BVF + ABSORB, /Quote (a )?values? as printed/);
});

test('(5) the stacked cut: 3 or more in a row unless the broker\'s words state another; a take never needs a run of 3; a shorter run adds no weight', () => {
  has(FLOW, 'The field gives the run\'s length in price levels: 3 or more in a row is stacked (buyers lifted every offer, or sellers hit every bid), unless the broker\'s words state another convention; a take never needs a run of 3, and a shorter run adds no weight.');
  assert.doesNotMatch(TP + BVF + ABSORB, /stacked/i, 'the cut is said once, in flow-reading');
});

test('(6) the clauses lean on what the briefing prints: a Level line distance in points and a 1R = X pts line naming its timeframe (red if the renderer stops printing them)', () => {
  const view = read('tests/fixtures/golden/views-MNQ-3m.txt');
  assert.match(view, /^- Price [\d.]+\. 1R = [\d.]+ pts \(.*3m reference stop\)/m, 'the printed 1R, with its timeframe');
  assert.match(view, /^- Level .* \([\d.]+ (above|below)\): /m, 'the Level line\'s distance in points');
  assert.match(view, /^- Room above \(R = the 3m reference stop\): .*\([\d.]+ pts, [\d.]+R\)/m, 'the Room line: points and R');
});

test('the changed text reaches the prompts the roles run on (opencode, full and index modes), by what the model receives', () => {
  const { opencodeJson } = require('../../scripts/lib/harness-sync');
  const need = {
    'volume-liquidity-analyst': ['the breakout stays failed', 'Quote values as printed', 'a take never needs a run of 3'],
    'fth-head-trader': ['Quote values as printed'],
  };
  for (const mode of ['full', 'index']) {
    const agents = JSON.parse(opencodeJson(ROOT, { mode })).agent;
    // The head trader has a prompt of its own in index mode only (full mode: it loads its skills as its body says).
    for (const [role, pins] of Object.entries(need)) if (agents[role].prompt) for (const p of pins) assert.ok(flat(agents[role].prompt).includes(p), `${mode} ${role}: ${p}`);
    // absorption is a looked-up skill in index mode and embedded in full mode.
    if (mode === 'full') assert.ok(flat(agents['volume-liquidity-analyst'].prompt).includes('is not absorption at it'), 'full: absorption\'s entry line');
    assert.ok(mode === 'full' || agents['fth-head-trader'].prompt, 'index mode: the head prompt exists');
  }
});
