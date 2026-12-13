'use strict';

// canRest (scripts/lib/trading/trail.js): whether a trailed protective stop can rest with the market where it is. A
// stop at or through the market would fill at once (a market order in effect), so the live runner keeps the resting
// stop and retries the move on the next bar. MNQ: tick 0.25.

const test = require('node:test');
const assert = require('node:assert');
const { canRest } = require('../../scripts/lib/trading/trail');

test('canRest, long (a sell stop below the market): beyond the market rests; at or through it does not', () => {
  assert.strictEqual(canRest(21520, 21524, 1, 0.25), true, 'four points above the stop');
  assert.strictEqual(canRest(21520, 21520.25, 1, 0.25), true, 'one tick above the stop');
  assert.strictEqual(canRest(21520, 21520, 1, 0.25), false, 'at the stop');
  assert.strictEqual(canRest(21520, 21519.75, 1, 0.25), false, 'one tick through it');
  assert.strictEqual(canRest(21520, 21500, 1, 0.25), false, 'well through it');
});

test('canRest, short (a buy stop above the market): beyond the market rests; at or through it does not', () => {
  assert.strictEqual(canRest(14973.5, 14972, -1, 0.25), true, 'one and a half points below the stop');
  assert.strictEqual(canRest(14973.5, 14973.25, -1, 0.25), true, 'one tick below the stop');
  assert.strictEqual(canRest(14973.5, 14973.5, -1, 0.25), false, 'at the stop');
  assert.strictEqual(canRest(14973.5, 14973.75, -1, 0.25), false, 'one tick through it');
  assert.strictEqual(canRest(14973.5, 14990, -1, 0.25), false, 'well through it');
});

test('canRest snaps the stop to the tick on the safe side first (below for a long, above for a short)', () => {
  // A long's 21520.1 snaps down to 21520: the market at 21520 is then at it; at 21520.25 it is a tick beyond.
  assert.strictEqual(canRest(21520.1, 21520, 1, 0.25), false);
  assert.strictEqual(canRest(21520.1, 21520.25, 1, 0.25), true);
  // A short's 14973.3 snaps up to 14973.5: the market at 14973.5 is at it; at 14973.25 a tick beyond.
  assert.strictEqual(canRest(14973.3, 14973.5, -1, 0.25), false);
  assert.strictEqual(canRest(14973.3, 14973.25, -1, 0.25), true);
});

test('canRest is false on anything that is not a price, a tick or a side (never a move on a bad input)', () => {
  for (const [stop, price, sign, tick] of [
    [NaN, 21524, 1, 0.25], [21520, NaN, 1, 0.25], [21520, 21524, 1, NaN],
    [null, 21524, 1, 0.25], [21520, undefined, 1, 0.25], ['21520', 21524, 1, 0.25], [21520, '21524', 1, 0.25],
    [Infinity, 21524, -1, 0.25], [21520, -Infinity, 1, 0.25],
    [21520, 21524, 1, 0], [21520, 21524, 1, -0.25], [21520, 21524, 1, Infinity],
    [21520, 21524, 0, 0.25], [21520, 21524, 2, 0.25], [21520, 21524, '1', 0.25], [21520, 21524, undefined, 0.25],
  ]) assert.strictEqual(canRest(stop, price, sign, tick), false, JSON.stringify([stop, price, sign, tick]));
});
