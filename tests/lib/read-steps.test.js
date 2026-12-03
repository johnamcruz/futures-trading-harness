'use strict';

// The head plan's READ checker (the seed of the head-plan grader): a pure function over a plan's text. For each of the
// expert order flow trader's steps (trader-process, "The read") it reports whether the step's line is present and
// whether it cites a briefing fact or says `unknown`; no model call, no briefing needed.
const test = require('node:test');
const assert = require('node:assert');
const R = require('../../scripts/lib/trading/read-steps');

const GOOD = [
  'READ:',
  'Structure: 4h up, 1h up, 15m up; 3m last BOS up at 21500.00 (barsAgo 2)',
  'Levels: prior VAH 21512.00 held (3 ticks short); price above VWAP and above prior value',
  'Day: directional, efficiency 0.41, net up 1.6 ATR; Market state says trend-up, agrees',
  'Flow: delta +310 on the 10:03 bar with price up, cumulative delta rising',
  'Together: take inside bias long, the pullback held the level on buying',
  'Risk: stop 111 ticks, room 1.2R to prior RTH high',
  'unknown: no per-price volume in the briefing',
  'PLAN:',
  '1 HTF: 4h up, 1h up',
].join('\n');

test('read-steps: the steps and their order are the trader-process list', () => {
  assert.deepStrictEqual(R.STEPS.map(s => s.label), ['Structure', 'Levels', 'Day', 'Flow', 'Together', 'Risk']);
  assert.strictEqual(R.UNKNOWN_LABEL, 'unknown');
});

test('read-steps: a complete read has every line, cites a fact, ends with the unknown slot and is in order', () => {
  const g = R.gradeRead(GOOD);
  assert.strictEqual(g.header, true);
  assert.deepStrictEqual(g.missing, []);
  assert.strictEqual(g.inOrder, true);
  assert.strictEqual(g.unknownSlot, true);
  assert.strictEqual(g.complete, true);
  for (const s of R.STEPS) assert.strictEqual(g.steps[s.key].status, 'cited', s.key);
  assert.strictEqual(g.dayVsState, 'agrees');
});

test('read-steps: a missing line is missing and the read is not complete (the gap: 85% of plans had no flow line)', () => {
  const g = R.gradeRead(GOOD.replace(/^Flow:.*\n/m, ''));
  assert.deepStrictEqual(g.missing, ['flow']);
  assert.strictEqual(g.steps.flow.status, 'missing');
  assert.strictEqual(g.complete, false);
});

test('read-steps: unknown is a legitimate answer, a bare placeholder or empty line is not', () => {
  assert.strictEqual(R.gradeRead(GOOD.replace(/^Flow:.*$/m, 'Flow: unknown (the broker values are null)')).steps.flow.status, 'unknown');
  assert.strictEqual(R.gradeRead(GOOD.replace(/^Flow:.*$/m, 'Flow: <value, bar, what it says>')).steps.flow.status, 'empty');
  assert.strictEqual(R.gradeRead(GOOD.replace(/^Flow:.*$/m, 'Flow:')).steps.flow.status, 'empty');
  // prose with no fact and no unknown is a line, not a cited one
  assert.strictEqual(R.gradeRead(GOOD.replace(/^Flow:.*$/m, 'Flow: looks fine to me')).steps.flow.status, 'uncited');
  assert.strictEqual(R.gradeRead(GOOD.replace(/^Flow:.*$/m, 'Flow: unknown (the broker values are null)')).complete, true, 'an unknown step still completes the read');
  assert.strictEqual(R.gradeRead(GOOD.replace(/^Flow:.*$/m, 'Flow: looks fine to me')).complete, false);
});

test('read-steps: a line that opens with unknown stays unknown whatever words its reason uses', () => {
  const g = R.gradeRead(GOOD.replace(/^Flow:.*$/m, 'Flow: unknown, price is above the level but no values are printed'));
  assert.strictEqual(g.steps.flow.status, 'unknown');
});

test('read-steps: the unknown: slot is required, and `none` fills it', () => {
  const noSlot = R.gradeRead(GOOD.replace(/^unknown:.*\n/m, ''));
  assert.strictEqual(noSlot.unknownSlot, false);
  assert.strictEqual(noSlot.complete, false);
  assert.strictEqual(R.gradeRead(GOOD.replace(/^unknown:.*$/m, 'unknown: none')).unknownSlot, true);
  assert.strictEqual(R.gradeRead(GOOD.replace(/^unknown:.*$/m, 'unknown:')).unknownSlot, false);
});

test('read-steps: lines out of order are reported', () => {
  const lines = GOOD.split('\n');
  [lines[3], lines[4]] = [lines[4], lines[3]];
  const g = R.gradeRead(lines.join('\n'));
  assert.strictEqual(g.inOrder, false);
  assert.strictEqual(g.complete, false);
});

test('read-steps: the Day line says whether the Market state line agrees; none stated is null', () => {
  assert.strictEqual(R.gradeRead(GOOD.replace(', agrees', ', disagrees: Day so far shows rotation')).dayVsState, 'disagrees');
  assert.strictEqual(R.gradeRead(GOOD.replace('; Market state says trend-up, agrees', '')).dayVsState, null);
});

test('read-steps: markdown marks and bullets around a label are read; numbered PLAN lines are not read steps', () => {
  const marked = GOOD.replace('Flow: ', '- **Flow:** ').replace('Risk: ', '* __Risk:__ ');
  const g = R.gradeRead(marked);
  assert.strictEqual(g.steps.flow.status, 'cited');
  assert.strictEqual(g.steps.risk.status, 'cited');
  const plan = R.gradeRead('PLAN:\n1 HTF: 4h up\n7 Risk: stop 111 ticks\n8 Decision: take');
  assert.strictEqual(plan.header, false);
  assert.strictEqual(plan.steps.risk.status, 'missing');
});

test('read-steps: lines with no READ header are not a read: every step missing, never complete', () => {
  const g = R.gradeRead(GOOD.split('\n').slice(1, 8).join('\n'));
  assert.strictEqual(g.header, false);
  assert.strictEqual(g.missing.length, R.STEPS.length);
  assert.strictEqual(g.unknownSlot, false);
  assert.strictEqual(g.complete, false);
});

test('read-steps: each step needs a fact; prose with none is uncited, and the flow line cites by a number, not a word list', () => {
  const swap = (label, text) => R.gradeRead(GOOD.replace(new RegExp(`^${label}:.*$`, 'm'), `${label}: ${text}`));
  assert.strictEqual(swap('Structure', 'trending nicely').steps.structure.status, 'uncited');
  assert.strictEqual(swap('Levels', 'near some level').steps.levels.status, 'uncited');
  assert.strictEqual(swap('Day', 'a good day').steps.day.status, 'uncited');
  assert.strictEqual(swap('Flow', 'buyers are in control and price is above').steps.flow.status, 'uncited');
  assert.strictEqual(swap('Risk', 'fine').steps.risk.status, 'uncited');
  assert.strictEqual(swap('Levels', 'prior VAH held').steps.levels.status, 'cited');
  // the Together line is a decision: a take, wait or pass, with a fact behind it
  assert.strictEqual(swap('Together', 'looks good, prior VAH held').steps.together.status, 'uncited');
  assert.strictEqual(swap('Together', 'take inside bias long').steps.together.status, 'uncited');
  assert.strictEqual(swap('Together', 'wait inside bias long, the 15m turn is not in (no BOS)').steps.together.status, 'cited');
});

test('read-steps: no header, empty or non-string input never throws and is not complete', () => {
  for (const x of ['', null, undefined, 42, {}]) {
    const g = R.gradeRead(x);
    assert.strictEqual(g.complete, false);
    assert.strictEqual(g.missing.length, R.STEPS.length);
  }
});

test('read-steps: only the last READ block counts, and lines after PLAN: are not read steps', () => {
  const after = `${GOOD}\nFlow: delta +5 on the 10:06 bar\n`;
  assert.strictEqual(R.gradeRead(after).steps.flow.line.includes('+310'), true, 'a Flow: after PLAN: is not the READ block');
});
