'use strict';

// canRest (scripts/lib/trading/trail.js): whether a trailed protective stop can rest with the market where it is. A
// stop at or through the market would fill at once (a market order in effect), so the live runner keeps the resting
// stop and retries the move on the next bar. MNQ: tick 0.25.

const test = require('node:test');
const assert = require('node:assert');
const { canRest, restAfter, exitStop, stopPlan, quotePrice } = require('../../scripts/lib/trading/trail');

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

test('restAfter: the wanted level rests when it tightens the resting stop and can rest at the close', () => {
  // A long resting at 21490: the wanted 21520 with the close 21524 rests.
  assert.strictEqual(restAfter(21490, 21520, 21524, 1, 0.25), 21520);
  // A bar whose low went through the wanted level but closed a tick beyond it: the stop rests there (a stop can rest).
  assert.strictEqual(restAfter(21490, 21520, 21520.25, 1, 0.25), 21520);
  // Never looser: a wanted level at or behind the resting stop leaves it.
  assert.strictEqual(restAfter(21500, 21495, 21524, 1, 0.25), 21500);
  assert.strictEqual(restAfter(21500, 21500, 21524, 1, 0.25), 21500);
  // A short, mirrored.
  assert.strictEqual(restAfter(14990, 14973.5, 14972, -1, 0.25), 14973.5);
  assert.strictEqual(restAfter(14990, 14995, 14972, -1, 0.25), 14990, 'never looser');
  // Not a price: the resting stop stays.
  for (const w of [NaN, null, undefined, '21520']) assert.strictEqual(restAfter(21490, w, 21524, 1, 0.25), 21490, String(w));
});

test('restAfter, the through case: the close at or through the wanted level moves the stop to the nearest level that rests (one tick beyond the close), never the old one', () => {
  // A long resting at 21490 wants 21520; the bar closed at 21520 (at it) or 21519 (through it): the stop goes a tick
  // under the close, 21519.75 or 21518.75, not left at 21490 and not at the unrestable 21520.
  assert.strictEqual(restAfter(21490, 21520, 21520, 1, 0.25), 21519.75, 'the close at it');
  assert.strictEqual(restAfter(21490, 21520, 21519, 1, 0.25), 21518.75, 'the close through it');
  // Off the grid: snapped on the safe side (down for a long).
  assert.strictEqual(restAfter(21490, 21520, 21519.1, 1, 0.25), 21518.75);
  // A short resting at 14990 wants 14973.5; closed at 14973.5 or 14980: a tick over the close.
  assert.strictEqual(restAfter(14990, 14973.5, 14973.5, -1, 0.25), 14973.75);
  assert.strictEqual(restAfter(14990, 14973.5, 14980, -1, 0.25), 14980.25);
  // Never looser than the resting stop: the close a tick from (or through) the resting stop leaves it where it is.
  assert.strictEqual(restAfter(21490, 21520, 21490.25, 1, 0.25), 21490, 'a tick under the close is the resting stop');
  assert.strictEqual(restAfter(21490, 21520, 21489, 1, 0.25), 21490, 'the close through the resting stop');
  assert.strictEqual(restAfter(14990, 14973.5, 14990, -1, 0.25), 14990);
  // Every level it gives can rest at the close (never at or through the market: no market order in effect).
  for (const [r, w, c, sg] of [[21490, 21520, 21520, 1], [21490, 21520, 21500, 1], [14990, 14973.5, 14985.5, -1]]) {
    const got = restAfter(r, w, c, sg, 0.25);
    assert.strictEqual(canRest(got, c, sg, 0.25), true, JSON.stringify([r, w, c, sg, got]));
  }
  // The bar went through the wanted level (`through`, the step's close: the trail says out) but closed beyond it: a tick
  // beyond the close, tighter than the level it went through (never left there, a market close's stand-in).
  assert.strictEqual(restAfter(21490, 21520, 21524, 1, 0.25, true), 21523.75);
  assert.strictEqual(restAfter(14990, 14973.5, 14972, -1, 0.25, true), 14972.25);
  assert.strictEqual(restAfter(21490, 21520, 21519, 1, 0.25, true), 21518.75, 'closed through it too: the same nearest level');
  assert.strictEqual(restAfter(21490, 21520, 21490, 1, 0.25, true), 21490, 'never looser than the resting stop');
  assert.strictEqual(restAfter(21520, 21510, 21524, 1, 0.25, true), 21520, 'a wanted level that tightens nothing moves nothing');
  // In ticks (the prop simulator's units: tick 1, side +1).
  assert.strictEqual(restAfter(-120, 60, 40, 1, 1), 39);
  assert.strictEqual(restAfter(-120, 60, 70, 1, 1), 60);
  assert.strictEqual(restAfter(-120, 60, 70, 1, 1, true), 69);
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

test('stopPlan: every protective stop looser than the target moves to it; the loosest is the resting floor', () => {
  // Position 2 long, two stops of 1 at 21490 (the review's case): both move to 21518.75.
  const two = stopPlan([{ id: 9, price: 21490, size: 1 }, { id: 11, price: 21490, size: 1 }], { target: 21518.75, size: 2, sign: 1, tickSize: 0.25 });
  assert.deepStrictEqual(two, { loosest: 21490, move: [{ id: 9, from: 21490 }, { id: 11, from: 21490 }], over: false, held: [] });
  // One already at the target (a modify that landed last bar): only the laggard moves; the floor is the laggard's.
  const lag = stopPlan([{ id: 9, price: 21518.75, size: 1 }, { id: 11, price: 21490, size: 1 }], { target: 21518.75, size: 2, sign: 1, tickSize: 0.25 });
  assert.deepStrictEqual([lag.loosest, lag.move], [21490, [{ id: 11, from: 21490 }]]);
  // A short: the loosest is the highest; a stop tighter than the target is never moved back.
  const s = stopPlan([{ id: 1, price: 14990, size: 1 }, { id: 2, price: 14970, size: 1 }], { target: 14980, size: 2, sign: -1, tickSize: 0.25 });
  assert.deepStrictEqual([s.loosest, s.move], [14990, [{ id: 1, from: 14990 }]]);
  // Less than a tick apart: nothing to move.
  assert.deepStrictEqual(stopPlan([{ id: 9, price: 21500, size: 1 }], { target: 21500.1, size: 1, sign: 1, tickSize: 0.25 }).move, []);
  // No stops: no floor, nothing to move.
  assert.deepStrictEqual(stopPlan([], { target: 21500, size: 1, sign: 1, tickSize: 0.25 }), { loosest: null, move: [], over: false, held: [] });
});

test('stopPlan, over: stops bigger than the position in total are flagged; only the tightest stops within the listed size move (the larger first at one level), the rest are held at their level', () => {
  const a = stopPlan([{ id: 9, price: 21490, size: 1 }, { id: 11, price: 21490, size: 2 }], { target: 21500, size: 2, sign: 1, tickSize: 0.25 });
  assert.deepStrictEqual(a, { loosest: 21490, move: [{ id: 11, from: 21490 }], over: true, held: [{ id: 9, from: 21490 }] });
  assert.strictEqual(stopPlan([{ id: 9, price: 21490, size: 2 }], { target: 21500, size: 1, sign: 1, tickSize: 0.25 }).over, true);
  // Exactly covered, or under: not over.
  assert.strictEqual(stopPlan([{ id: 9, price: 21490, size: 1 }, { id: 11, price: 21490, size: 1 }], { target: 21500, size: 2, sign: 1, tickSize: 0.25 }).over, false);
  assert.strictEqual(stopPlan([{ id: 9, price: 21490, size: 1 }], { target: 21500, size: 3, sign: 1, tickSize: 0.25 }).over, false);
});

test('stopPlan, over (the review\'s round-4 F1): the stops the trail moves sum to at most the listed size, the same stops bar after bar (the tightest first), never the excess', () => {
  const o = { sign: 1, tickSize: 0.25 };
  // Listed 1, stops of 1 and 2 (late-fill evidence that over-counts may show 2): only the stop of 1 moves (F2: size <
  // shown < total).
  const p = stopPlan([{ id: 9, price: 21490, size: 1 }, { id: 11, price: 21490, size: 2 }], { ...o, target: 21520, size: 1 });
  assert.deepStrictEqual(p, { loosest: 21490, move: [{ id: 9, from: 21490 }], over: true, held: [{ id: 11, from: 21490 }] });
  // A single stop bigger than the listed size: nothing fits, nothing moves; it is held (the runner defers).
  const one = stopPlan([{ id: 9, price: 21490, size: 2 }], { ...o, target: 21520, size: 1 });
  assert.deepStrictEqual(one, { loosest: 21490, move: [], over: true, held: [{ id: 9, from: 21490 }] });
  // The boundary: stops summing exactly to the listed size move; the one more contract does not.
  const three = [{ id: 9, price: 21490, size: 1 }, { id: 11, price: 21490, size: 1 }, { id: 12, price: 21490, size: 1 }];
  const t3 = stopPlan(three, { ...o, target: 21520, size: 2 });
  assert.deepStrictEqual([t3.move.map(m => m.id), t3.held.map(m => m.id)], [[9, 11], [12]]);
  // Stable across bars: two stops of 1 on listed 1, 9 moved last bar to 21520. The next target moves 9 again, never 11
  // (a loosest-first pick would move 11 and leave both tightened: 2 over a position of 1). The floor is 9's.
  const next = stopPlan([{ id: 9, price: 21520, size: 1 }, { id: 11, price: 21490, size: 1 }], { ...o, target: 21525, size: 1 });
  assert.deepStrictEqual(next, { loosest: 21520, move: [{ id: 9, from: 21520 }], over: true, held: [{ id: 11, from: 21490 }] });
  // A flat bar: 9 already at the target, nothing moves, 11 still held, the floor still 9's.
  const flat = stopPlan([{ id: 9, price: 21520, size: 1 }, { id: 11, price: 21490, size: 1 }], { ...o, target: 21520, size: 1 });
  assert.deepStrictEqual(flat, { loosest: 21520, move: [], over: true, held: [{ id: 11, from: 21490 }] });
  // A tighter stop that doesn't fit blocks every looser one (it fires first: a looser one moved past it would make more
  // fire before the listed size is out).
  const block = stopPlan([{ id: 9, price: 21495, size: 2 }, { id: 11, price: 21490, size: 1 }], { ...o, target: 21520, size: 1 });
  assert.deepStrictEqual(block, { loosest: 21490, move: [], over: true, held: [{ id: 9, from: 21495 }, { id: 11, from: 21490 }] });
  // A stop whose size can't be read never fits.
  const nan = stopPlan([{ id: 9, price: 21495, size: NaN }, { id: 11, price: 21490, size: 2 }], { ...o, target: 21520, size: 1 });
  assert.deepStrictEqual([nan.move, nan.held.map(m => m.id)], [[], [9, 11]]);
  // A size of 0 or less never fits (a negative one would make room for the rest).
  for (const size of [0, -1]) {
    const neg = stopPlan([{ id: 9, price: 21495, size }, { id: 11, price: 21490, size: 2 }], { ...o, target: 21520, size: 1 });
    assert.deepStrictEqual([neg.move, neg.held.map(m => m.id)], [[], [9, 11]], String(size));
  }
  // The listed size can't be read (or reads 0): nothing fits, nothing moves, every stop looser than the target held.
  for (const size of [undefined, NaN, 0, 'x']) {
    const u = stopPlan([{ id: 9, price: 21490, size: 1 }], { ...o, target: 21520, size });
    assert.deepStrictEqual(u, { loosest: 21490, move: [], over: true, held: [{ id: 9, from: 21490 }] }, String(size));
  }
  // A short: the tightest is the lowest.
  const s = stopPlan([{ id: 9, price: 21510, size: 2 }, { id: 11, price: 21505, size: 1 }], { sign: -1, tickSize: 0.25, target: 21480, size: 1 });
  assert.deepStrictEqual(s, { loosest: 21505, move: [{ id: 11, from: 21505 }], over: true, held: [{ id: 9, from: 21510 }] });
});

test('stopPlan, unknown or fixed stops: an unreadable price (NaN) or a fixed stop (a trailing stop) counts for coverage, never as the floor or a move', () => {
  // A trailing stop of 1 with no level (fixed) and a stop of 1 at 21490 on a position of 1: over (2 > 1). The trailing
  // stop tightens at the broker, so it uses up the listed size: the plain stop is the floor, held, never moved.
  const a = stopPlan([{ id: 9, price: NaN, size: 1, fixed: true }, { id: 11, price: 21490, size: 1 }], { target: 21500, size: 1, sign: 1, tickSize: 0.25 });
  assert.deepStrictEqual(a, { loosest: 21490, move: [], over: true, held: [{ id: 11, from: 21490 }] });
  // A fixed stop with a level is neither moved nor the floor.
  const b = stopPlan([{ id: 9, price: 21480, size: 1, fixed: true }, { id: 11, price: 21490, size: 1 }], { target: 21500, size: 2, sign: 1, tickSize: 0.25 });
  assert.deepStrictEqual(b, { loosest: 21490, move: [{ id: 11, from: 21490 }], over: false, held: [] });
  // Only unknown prices: no floor, nothing to move, still counted for coverage.
  assert.deepStrictEqual(stopPlan([{ id: 9, price: NaN, size: 2 }], { target: 21500, size: 1, sign: 1, tickSize: 0.25 }), { loosest: null, move: [], over: true, held: [] });
});

test('quotePrice: the protective side of a fresh quote (a long\'s bid, a short\'s ask), else its last; null when none is a price', () => {
  assert.strictEqual(quotePrice({ bid: 21510.25, ask: 21510.5, last: 21510.5 }, 1), 21510.25);
  assert.strictEqual(quotePrice({ bid: 21510.25, ask: 21510.5, last: 21510.25 }, -1), 21510.5);
  assert.strictEqual(quotePrice({ bid: null, ask: null, last: 21510 }, 1), 21510);
  assert.strictEqual(quotePrice({ bid: 0, ask: NaN, last: 21510 }, -1), 21510);
  assert.strictEqual(quotePrice({ bid: null, ask: null, last: null }, 1), null);
  assert.strictEqual(quotePrice(null, 1), null);
  assert.strictEqual(quotePrice({ bid: 21510 }, 0), null);
});

test('quotePrice, bounded by the close: a quote beyond the close on the market side (a stale feed) never sets the stop through the market', () => {
  // A long: the lower of the bid and the close; a short: the higher of the ask and the close.
  assert.strictEqual(quotePrice({ bid: 21530, ask: 21530.25, last: 21530 }, 1, 21519), 21519);
  assert.strictEqual(quotePrice({ bid: 21516.5, ask: 21516.75, last: 21516.75 }, 1, 21519), 21516.5);
  assert.strictEqual(quotePrice({ bid: 21469.75, ask: 21470, last: 21470 }, -1, 21481), 21481);
  assert.strictEqual(quotePrice({ bid: 21483, ask: 21483.25, last: 21483 }, -1, 21481), 21483.25);
  // No close given (or not a price): the quote as before; no quote: null (the caller uses the close).
  assert.strictEqual(quotePrice({ bid: 21530 }, 1, NaN), 21530);
  assert.strictEqual(quotePrice({ bid: null, ask: null, last: null }, 1, 21519), null);
});
