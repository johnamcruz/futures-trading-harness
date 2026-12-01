'use strict';

// The developing session profile's levels as each bar saw them (trading/moving-levels.js): each bar's value is the profile as of that
// bar (bars 0..j only), never the current one; none until the session is movingMinBars bars old.
const test = require('node:test');
const assert = require('node:assert');
const M = require('../../scripts/lib/trading/moving-levels');
const { sessionProfileAt } = require('../../scripts/lib/trading/market-snapshot');
const { spanStart } = require('../../scripts/lib/trading/level-states');
const { normalizeBars } = require('../../scripts/lib/trading/indicators');
const T = require('../../scripts/lib/tunables');
const G = require('../fixtures/golden-bars');

const CFG = T.analysis().levelStates;
const ALL = normalizeBars(G.served(G.broker(G.load(G.SERIES.find(s => s.label === 'MNQ 3m')))));
const age = n => n - spanStart(ALL.slice(0, n));
const opts = (bars, extra = {}) => ({ sessionFrom: bars.length ? spanStart(bars) : 0, window: CFG.movingBars, minBars: CFG.movingMinBars, ...extra });
const at = a => ALL.findIndex((_, i) => i > 100 && age(i + 1) === a) + 1;

test('the names: the three developing levels, each its profile value; nothing else is moving', () => {
  assert.deepStrictEqual(Object.keys(M.MOVING_KEYS), ['session VAH', 'session VAL', 'session POC']);
  assert.ok(M.isMoving('session POC') && !M.isMoving('prior VAL') && !M.isMoving('toString'));
});

test('each bar of the window carries the profile as of THAT bar (never the current one): the series moves, and equals the profile cut at the bar', () => {
  const n = at(CFG.movingMinBars + 60);
  const bars = ALL.slice(0, n);
  for (const name of Object.keys(M.MOVING_KEYS)) {
    const key = M.MOVING_KEYS[name];
    const s = M.movingSeriesOf(bars, name, opts(bars));
    const from = Math.max(spanStart(bars), n - CFG.movingBars);
    assert.strictEqual(s.length, n);
    assert.ok(s.slice(0, from).every(x => x === undefined), 'nothing before the window');
    for (let j = from; j < n; j += 1) assert.strictEqual(s[j], sessionProfileAt(bars.slice(0, j + 1), j)[key], `${name} bar ${j}`);
    assert.ok(new Set(s.slice(from)).size > 1, `${name} developed over the window (a constant series would be the look-ahead)`);
    assert.notStrictEqual(s[from], s[n - 1], `${name}: the first bar's value is not the current one`);
  }
});

test('the formatter puts every value on the contract\'s tick', () => {
  const bars = ALL.slice(0, at(CFG.movingMinBars + 30));
  const s = M.movingSeriesOf(bars, 'session POC', opts(bars, { level: x => Math.round(x / 0.25) * 0.25 }));
  assert.ok(s.filter(x => x !== undefined && x !== null).every(x => Math.abs(x / 0.25 - Math.round(x / 0.25)) < 1e-9));
});

test('a session under movingMinBars bars old has no series; a bar of the window that young has no value', () => {
  assert.strictEqual(M.movingSeriesOf(ALL.slice(0, at(CFG.movingMinBars - 1)), 'session VAL', opts(ALL.slice(0, at(CFG.movingMinBars - 1)))), null);
  const n = at(CFG.movingMinBars + 3);
  const s = M.movingSeriesOf(ALL.slice(0, n), 'session VAL', opts(ALL.slice(0, n)));
  const start = spanStart(ALL.slice(0, n));
  for (let j = start; j < start + CFG.movingMinBars; j += 1) assert.ok(s[j] === null || s[j] === undefined, `bar ${j - start} of the session`);
  assert.ok(Number.isFinite(s[n - 1]));
  assert.strictEqual(M.movingSeriesOf(ALL.slice(0, n), 'prior VAL', opts(ALL.slice(0, n))), null, 'a fixed level has none');
  assert.strictEqual(M.movingSeriesOf([], 'session VAL', opts([], { sessionFrom: 0 })), null);
});
