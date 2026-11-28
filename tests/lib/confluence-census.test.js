'use strict';

// The confluence census (learning/confluence-census.js): took and passed by the count of categories voting for, in
// dollars, long and short apart; any gate variant (a minimum count, structure required) computed from the same lines.

const test = require('node:test');
const assert = require('node:assert');
const K = require('../../scripts/lib/learning/confluence-census');
const { parseConfluenceLine } = require('../../scripts/lib/trading/confluence-read');

const specOf = root => (root === 'MNQ' ? { tickSize: 0.25, tickValue: 0.5 } : null);
const conf = tail => ({ ...parseConfluenceLine(`5 Confluence: ${tail}`), symbol: 'MNQ' });
const FOUR = 'for 4, against 1, neutral 1: structure for, location for, liquidity neutral, trigger for, participation against, context for';
const FOUR_NO_STRUCT = 'for 4, against 1, neutral 1: structure neutral, location for, liquidity for, trigger for, participation against, context for';
const TWO = 'for 2, against 0, neutral 4: structure neutral, location for, liquidity neutral, trigger for, participation neutral, context neutral';

// A 10-point stop on MNQ is 40 ticks x $0.50 = $20 a contract.
const line = ({ side = 'long', decision = 'entered', R = 1, c = FOUR, size = 2, passClass, filled = true, planSize = 3 } = {}) => ({
  root: 'MNQ', side, decision, ...(passClass ? { passClass } : {}), ...(c === null ? {} : { confluence: conf(c) }),
  plan: { entry: 100, stop: side === 'long' ? 90 : 110, target: 120, size: planSize },
  outcome: { filled, R: filled ? R : null, ...(decision === 'entered' ? { size } : {}) },
});

test('byForCount: took (the filled size) and passed (the counterfactual, per contract and at the record\'s size) by for-count, long and short apart', () => {
  const r = K.byForCount([
    line({ R: 2 }), line({ R: -1 }), line({ decision: 'passed', R: -1, passClass: 'declined' }), line({ decision: 'passed', R: 1.5 }),
    line({ c: TWO, R: 1 }), line({ side: 'short', R: -1 }),
  ], { specOf });
  assert.deepStrictEqual(r.long['4'].took, { n: 2, filled: 2, unfilled: 0, open: 0, R: 1, usd: 40, usdPerContract: 20, dollarsKnown: 2 });
  assert.deepStrictEqual([r.long['4'].passed.n, r.long['4'].passed.R, r.long['4'].passed.usdPerContract, r.long['4'].passed.usd], [2, 0.5, 10, 30]);
  assert.strictEqual(r.long['2'].took.usd, 40);
  assert.strictEqual(r.short['4'].took.usd, -40);
  assert.strictEqual(r.short['2'], undefined, 'sides are never pooled');
});

test('byForCount: an unfilled counterfactual is counted, no dollars; a line without a readable count is unknown; not-the-model\'s non-trades are other', () => {
  const r = K.byForCount([
    line({ decision: 'passed', filled: false }), line({ c: null, R: 1 }), line({ c: 'strong' }),
    line({ decision: 'passed', passClass: 'vetoed', R: 1 }), line({ decision: 'refused', R: -1 }), { root: 'MNQ', side: null, decision: 'none' },
  ], { specOf });
  assert.deepStrictEqual([r.long['4'].passed.n, r.long['4'].passed.unfilled, r.long['4'].passed.usd], [1, 1, 0]);
  assert.strictEqual(r.long.unknown.took.n, 2);
  assert.deepStrictEqual([r.long['4'].other.n, r.long['4'].other.R], [2, 0]);
});

test('byForCount: an entered trade with no R (still open, or no planned risk) is open, never unfilled; an unfilled counterfactual with an R is unfilled', () => {
  const open = { ...line(), outcome: { filled: true, R: null, exitReason: 'open', size: 2 } };
  const noRisk = { ...line(), outcome: { filled: true, R: null, size: 2 } };
  const r = K.byForCount([open, noRisk, line({ R: 1 })], { specOf });
  assert.deepStrictEqual([r.long['4'].took.n, r.long['4'].took.open, r.long['4'].took.unfilled, r.long['4'].took.filled, r.long['4'].took.R], [3, 2, 0, 1, 1]);
  const unfilled = { ...line({ decision: 'passed' }), outcome: { filled: false, R: 2 } };
  const p = K.byForCount([unfilled], { specOf }).long['4'].passed;
  assert.deepStrictEqual([p.n, p.unfilled, p.open, p.filled, p.R, p.usd], [1, 1, 0, 0, 0, 0], 'filled false: never scored, whatever its R');
});

test('byForCount: no spec for the root: R only, dollars unknown (zero known)', () => {
  const r = K.byForCount([{ ...line({ R: 2 }), root: 'ZZ' }], { specOf });
  assert.deepStrictEqual([r.long['4'].took.R, r.long['4'].took.dollarsKnown, r.long['4'].took.usd], [2, 0, 0]);
});

test('passes: any N of 6, structure required, a cap on against; a rule that needs votes the line lacks is unreadable (null), never false', () => {
  assert.strictEqual(K.passes(line(), { minFor: 4 }), true);
  assert.strictEqual(K.passes(line({ c: TWO }), { minFor: 4 }), false);
  assert.strictEqual(K.passes(line(), { minFor: 4, required: ['structure'] }), true);
  assert.strictEqual(K.passes(line({ c: FOUR_NO_STRUCT }), { minFor: 4, required: ['structure'] }), false);
  assert.strictEqual(K.passes(line(), { minFor: 4, maxAgainst: 0 }), false);
  const totalsOnly = line({ c: 'for 4, against 0, neutral 2: structure, level, trigger' });
  assert.strictEqual(K.passes(totalsOnly, { minFor: 4 }), true, 'the totals decide a rule that names no category');
  assert.strictEqual(K.passes(totalsOnly, { minFor: 4, required: ['structure'] }), null);
  assert.strictEqual(K.passes(line({ c: null }), { minFor: 4 }), null);
});

test('byRule: the lines that meet the rule, fail it and cannot be read, each in dollars', () => {
  const r = K.byRule([line({ R: 2 }), line({ c: FOUR_NO_STRUCT, R: -1 }), line({ c: null, R: 1 })], { minFor: 4, required: ['structure'] }, { specOf });
  assert.strictEqual(r.meets.long.all.took.R, 2);
  assert.strictEqual(r.fails.long.all.took.R, -1);
  assert.strictEqual(r.unreadable.long.all.took.n, 1);
});
