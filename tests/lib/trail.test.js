'use strict';

// canRest (scripts/lib/trading/trail.js): whether a trailed protective stop can rest with the market where it is. A
// stop at or through the market would fill at once (a market order in effect), so the live runner keeps the resting
// stop and retries the move on the next bar. MNQ: tick 0.25.

const test = require('node:test');
const assert = require('node:assert');
const { canRest, restAfter, exitStop } = require('../../scripts/lib/trading/trail');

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

test('restAfter: the wanted level rests when it tightens the resting stop and can rest at the close; else the resting stop stays (the move waits)', () => {
  // A long resting at 21490: the wanted 21520 with the close 21524 rests; closing at 21520 or 21519 (at or through it), it waits.
  assert.strictEqual(restAfter(21490, 21520, 21524, 1, 0.25), 21520);
  assert.strictEqual(restAfter(21490, 21520, 21520, 1, 0.25), 21490, 'the close at it: waits');
  assert.strictEqual(restAfter(21490, 21520, 21519, 1, 0.25), 21490, 'the close through it: waits');
  // A bar whose low went through the wanted level but closed a tick beyond it: the stop rests there (a stop can rest).
  assert.strictEqual(restAfter(21490, 21520, 21520.25, 1, 0.25), 21520);
  // Never looser: a wanted level at or behind the resting stop leaves it.
  assert.strictEqual(restAfter(21500, 21495, 21524, 1, 0.25), 21500);
  assert.strictEqual(restAfter(21500, 21500, 21524, 1, 0.25), 21500);
  // A short, mirrored.
  assert.strictEqual(restAfter(14990, 14973.5, 14972, -1, 0.25), 14973.5);
  assert.strictEqual(restAfter(14990, 14973.5, 14973.5, -1, 0.25), 14990);
  assert.strictEqual(restAfter(14990, 14995, 14972, -1, 0.25), 14990, 'never looser');
  // Not a price: the resting stop stays.
  for (const w of [NaN, null, undefined, '21520']) assert.strictEqual(restAfter(21490, w, 21524, 1, 0.25), 21490, String(w));
});

test('exitStop: one tick beyond the price on the losing side, snapped on the safe side, and it always rests at that price', () => {
  assert.strictEqual(exitStop(21500, 1, 0.25), 21499.75);
  assert.strictEqual(exitStop(21500, -1, 0.25), 21500.25);
  // Off the grid: snapped away from the market (down for a long, up for a short).
  assert.strictEqual(exitStop(21500.1, 1, 0.25), 21499.75);
  assert.strictEqual(exitStop(21500.1, -1, 0.25), 21500.5);
  for (const [px, sign] of [[21500, 1], [21500, -1], [21500.1, 1], [21500.1, -1], [4999.75, 1], [4999.75, -1]]) {
    assert.strictEqual(canRest(exitStop(px, sign, 0.25), px, sign, 0.25), true, `${px} ${sign}`);
  }
  // Not a price: no level (nothing is sent).
  assert.strictEqual(exitStop(NaN, 1, 0.25), null);
  assert.strictEqual(exitStop(21500, 0, 0.25), null);
  assert.strictEqual(exitStop(21500, 1, 0), null);
});
