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
  assert.deepStrictEqual(two, { loosest: 21490, move: [{ id: 9, from: 21490 }, { id: 11, from: 21490 }], over: false, held: [], covered: 2, unreadable: null });
  // One already at the target (a modify that landed last bar): only the laggard moves; the floor is the laggard's.
  const lag = stopPlan([{ id: 9, price: 21518.75, size: 1 }, { id: 11, price: 21490, size: 1 }], { target: 21518.75, size: 2, sign: 1, tickSize: 0.25 });
  assert.deepStrictEqual([lag.loosest, lag.move], [21490, [{ id: 11, from: 21490 }]]);
  // A short: the loosest is the highest; a stop tighter than the target is never moved back.
  const s = stopPlan([{ id: 1, price: 14990, size: 1 }, { id: 2, price: 14970, size: 1 }], { target: 14980, size: 2, sign: -1, tickSize: 0.25 });
  assert.deepStrictEqual([s.loosest, s.move], [14990, [{ id: 1, from: 14990 }]]);
  // Less than a tick apart: nothing to move.
  assert.deepStrictEqual(stopPlan([{ id: 9, price: 21500, size: 1 }], { target: 21500.1, size: 1, sign: 1, tickSize: 0.25 }).move, []);
  // No stops: no floor, nothing to move.
  assert.deepStrictEqual(stopPlan([], { target: 21500, size: 1, sign: 1, tickSize: 0.25 }), { loosest: null, move: [], over: false, held: [], covered: 0, unreadable: null });
});

test('stopPlan, over: stops bigger than the position in total are flagged; only the tightest stops within the listed size move (the larger first at one level), the rest are held at their level', () => {
  const a = stopPlan([{ id: 9, price: 21490, size: 1 }, { id: 11, price: 21490, size: 2 }], { target: 21500, size: 2, sign: 1, tickSize: 0.25 });
  assert.deepStrictEqual(a, { loosest: 21490, move: [{ id: 11, from: 21490 }], over: true, held: [{ id: 9, from: 21490 }], covered: 3, unreadable: null });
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
  assert.deepStrictEqual(p, { loosest: 21490, move: [{ id: 9, from: 21490 }], over: true, held: [{ id: 11, from: 21490 }], covered: 3, unreadable: null });
  // A single stop bigger than the listed size: nothing fits, nothing moves; it is held (the runner defers).
  const one = stopPlan([{ id: 9, price: 21490, size: 2 }], { ...o, target: 21520, size: 1 });
  assert.deepStrictEqual(one, { loosest: 21490, move: [], over: true, held: [{ id: 9, from: 21490 }], covered: 2, unreadable: null });
  // The boundary: stops summing exactly to the listed size move; the one more contract does not.
  const three = [{ id: 9, price: 21490, size: 1 }, { id: 11, price: 21490, size: 1 }, { id: 12, price: 21490, size: 1 }];
  const t3 = stopPlan(three, { ...o, target: 21520, size: 2 });
  assert.deepStrictEqual([t3.move.map(m => m.id), t3.held.map(m => m.id)], [[9, 11], [12]]);
  // Stable across bars: two stops of 1 on listed 1, 9 moved last bar to 21520. The next target moves 9 again, never 11
  // (a loosest-first pick would move 11 and leave both tightened: 2 over a position of 1). The floor is 9's.
  const next = stopPlan([{ id: 9, price: 21520, size: 1 }, { id: 11, price: 21490, size: 1 }], { ...o, target: 21525, size: 1 });
  assert.deepStrictEqual(next, { loosest: 21520, move: [{ id: 9, from: 21520 }], over: true, held: [{ id: 11, from: 21490 }], covered: 2, unreadable: null });
  // A flat bar: 9 already at the target, nothing moves, 11 still held, the floor still 9's.
  const flat = stopPlan([{ id: 9, price: 21520, size: 1 }, { id: 11, price: 21490, size: 1 }], { ...o, target: 21520, size: 1 });
  assert.deepStrictEqual(flat, { loosest: 21520, move: [], over: true, held: [{ id: 11, from: 21490 }], covered: 2, unreadable: null });
  // A tighter stop that doesn't fit blocks every looser one (it fires first: a looser one moved past it would make more
  // fire before the listed size is out).
  const block = stopPlan([{ id: 9, price: 21495, size: 2 }, { id: 11, price: 21490, size: 1 }], { ...o, target: 21520, size: 1 });
  assert.deepStrictEqual(block, { loosest: 21490, move: [], over: true, held: [{ id: 9, from: 21495 }, { id: 11, from: 21490 }], covered: 3, unreadable: null });
  // Sizes that can't be read (a stop's or the listed one): stopPlan, unreadable (its own test).
  // A short: the tightest is the lowest.
  const s = stopPlan([{ id: 9, price: 21510, size: 2 }, { id: 11, price: 21505, size: 1 }], { sign: -1, tickSize: 0.25, target: 21480, size: 1 });
  assert.deepStrictEqual(s, { loosest: 21505, move: [{ id: 11, from: 21505 }], over: true, held: [{ id: 9, from: 21510 }], covered: 3, unreadable: null });
});

test('stopPlan, unknown or fixed stops: an unreadable price (NaN) or a fixed stop (a trailing stop) counts for coverage, never as the floor or a move', () => {
  // A trailing stop of 1 with no level (fixed) and a stop of 1 at 21490 on a position of 1: over (2 > 1). The trailing
  // stop tightens at the broker, so it uses up the listed size: the plain stop is the floor, held, never moved.
  const a = stopPlan([{ id: 9, price: NaN, size: 1, fixed: true }, { id: 11, price: 21490, size: 1 }], { target: 21500, size: 1, sign: 1, tickSize: 0.25 });
  assert.deepStrictEqual(a, { loosest: 21490, move: [], over: true, held: [{ id: 11, from: 21490 }], covered: 2, unreadable: null });
  // A fixed stop with a level is neither moved nor the floor.
  const b = stopPlan([{ id: 9, price: 21480, size: 1, fixed: true }, { id: 11, price: 21490, size: 1 }], { target: 21500, size: 2, sign: 1, tickSize: 0.25 });
  assert.deepStrictEqual(b, { loosest: 21490, move: [{ id: 11, from: 21490 }], over: false, held: [], covered: 2, unreadable: null });
  // Only unknown prices: no floor, nothing to move, still counted for coverage.
  assert.deepStrictEqual(stopPlan([{ id: 9, price: NaN, size: 2 }], { target: 21500, size: 1, sign: 1, tickSize: 0.25 }), { loosest: null, move: [], over: true, held: [], covered: 2, unreadable: null });
});

test('stopPlan, unreadable (the review\'s round-5 F1): a stop\'s size that is not a number above 0 (missing, null, blank, NaN, 0, under 0), or a listed size that is not, moves nothing: every stop looser than the target is held, each one named', () => {
  const o = { sign: 1, tickSize: 0.25, target: 21520 };
  // Listed 1, a stop of 1 and a stop whose size can't be read: read as 0 the two would "fit" and both would move (2 stops
  // tightened over a position of 1: a flip when both fire). Nothing moves; both are held; the unreadable one is named.
  for (const size of [undefined, null, '', ' ', NaN, 'x', 0, -1, Infinity, true]) {
    const p = stopPlan([{ id: 9, price: 21490, size: 1 }, { id: 11, price: 21490, size }], { ...o, size: 1 });
    assert.deepStrictEqual(p, { loosest: 21490, move: [], over: false, held: [{ id: 9, from: 21490 }, { id: 11, from: 21490 }], covered: null, unreadable: { stops: [11], listed: false } }, String(size));
  }
  // Under the listed size too (listed 3): any stop's size that can't be read stops the plan.
  const under = stopPlan([{ id: 9, price: 21490, size: 1 }, { id: 11, price: 21490 }], { ...o, size: 3 });
  assert.deepStrictEqual([under.move, under.held.map(m => m.id), under.unreadable], [[], [9, 11], { stops: [11], listed: false }]);
  // A fixed stop (a trailing stop) or one whose price can't be read, with a size that can't be read: the same (it is
  // part of the coverage the plan reads).
  for (const odd of [{ id: 12, price: NaN, size: undefined }, { id: 12, price: 21480, size: null, fixed: true }]) {
    const p = stopPlan([{ id: 9, price: 21490, size: 1 }, odd], { ...o, size: 2 });
    assert.deepStrictEqual([p.move, p.held.map(m => m.id), p.unreadable], [[], [9], { stops: [12], listed: false }], JSON.stringify(odd));
  }
  // A numeric string is a size (the broker's JSON may quote it).
  assert.deepStrictEqual(stopPlan([{ id: 9, price: 21490, size: '1' }], { ...o, size: 1 }).move, [{ id: 9, from: 21490 }]);
  // Summed as numbers, never as text (the review's round-6 F4): listed 3, three stops of '1' is exactly covered (as text,
  // '0' + '1' + '1' + '1' would read 111 and over): all three trailed, nothing held.
  const three = stopPlan([{ id: 9, price: 21490, size: '1' }, { id: 11, price: 21485, size: '1' }, { id: 12, price: 21480, size: '1' }], { ...o, size: 3 });
  assert.deepStrictEqual(three, { loosest: 21480, move: [{ id: 9, from: 21490 }, { id: 11, from: 21485 }, { id: 12, from: 21480 }], over: false, held: [], covered: 3, unreadable: null });
  assert.deepStrictEqual(stopPlan([{ id: 9, price: 21490, size: '1' }, { id: 11, price: 21485, size: '1' }, { id: 12, price: 21480, size: '1' }], { ...o, size: '3' }).covered, 3);
  // The listed size can't be read (or is not above 0): nothing moves, every stop looser than the target held, said as
  // the listed size (never as over-coverage).
  for (const size of [undefined, null, NaN, 0, -1, 'x']) {
    const u = stopPlan([{ id: 9, price: 21490, size: 1 }], { ...o, size });
    assert.deepStrictEqual(u, { loosest: 21490, move: [], over: false, held: [{ id: 9, from: 21490 }], covered: null, unreadable: { stops: [], listed: true } }, String(size));
  }
  // Nothing looser than the target: nothing held (nothing to defer), still unreadable.
  const none = stopPlan([{ id: 9, price: 21525, size: 1 }, { id: 11, price: 21525 }], { ...o, size: 1 });
  assert.deepStrictEqual([none.move, none.held, none.unreadable], [[], [], { stops: [11], listed: false }]);
  // A short, the same.
  const s = stopPlan([{ id: 9, price: 21510, size: 1 }, { id: 11, price: 21510, size: null }], { sign: -1, tickSize: 0.25, target: 21480, size: 1 });
  assert.deepStrictEqual([s.move, s.held.map(m => m.id), s.unreadable], [[], [9, 11], { stops: [11], listed: false }]);
});

test('stopPlan, over (the review\'s round-5 L1): a stop beyond the listed size that already stands at or past the target is not held (nothing to keep back: no deferral)', () => {
  const o = { sign: 1, tickSize: 0.25 };
  // Listed 1, two stops of 1 at 21525, the target 21520: over, 9 trailed, 11 beyond the size but not looser: none held.
  assert.deepStrictEqual(stopPlan([{ id: 9, price: 21525, size: 1 }, { id: 11, price: 21525, size: 1 }], { ...o, target: 21520, size: 1 }),
    { loosest: 21525, move: [], over: true, held: [], covered: 2, unreadable: null });
  // The room taken by a trailing stop: the plain stop at the target is not held either.
  const f = stopPlan([{ id: 8, price: NaN, size: 1, fixed: true }, { id: 9, price: 21520, size: 1 }], { ...o, target: 21520, size: 1 });
  assert.deepStrictEqual([f.over, f.move, f.held], [true, [], []]);
  // A short, the same.
  const s = stopPlan([{ id: 9, price: 21475, size: 1 }, { id: 11, price: 21475, size: 1 }], { sign: -1, tickSize: 0.25, target: 21480, size: 1 });
  assert.deepStrictEqual([s.over, s.move, s.held], [true, [], []]);
});

test('stopPlan, the same stop listed twice (the review\'s round-5 L4): one stop, once (never over-coverage, never two modifies); the same id with another price or size can\'t be read', () => {
  const o = { sign: 1, tickSize: 0.25, target: 21520 };
  const dup = stopPlan([{ id: 9, price: 21490, size: 1 }, { id: 9, price: 21490, size: 1 }], { ...o, size: 1 });
  assert.deepStrictEqual(dup, { loosest: 21490, move: [{ id: 9, from: 21490 }], over: false, held: [], covered: 1, unreadable: null });
  // An id read as a number once and a string once is one stop.
  // The whole plan: one stop of 1 (as two ids it would read over, the twin held: round-6 mutation-checked).
  assert.deepStrictEqual(stopPlan([{ id: 9, price: 21490, size: 1 }, { id: '9', price: 21490, size: 1 }], { ...o, size: 1 }), { loosest: 21490, move: [{ id: 9, from: 21490 }], over: false, held: [], covered: 1, unreadable: null });
  // Two rows of one id that disagree: unreadable, nothing moves.
  for (const other of [{ price: 21495, size: 1 }, { price: 21490, size: 2 }, { price: 21490, size: 1, fixed: true }]) {
    const p = stopPlan([{ id: 9, price: 21490, size: 1 }, { id: 9, ...other }], { ...o, size: 1 });
    assert.deepStrictEqual([p.move, p.unreadable], [[], { stops: [9], listed: false }], JSON.stringify(other));
  }
  // A stop with no id is never merged with another.
  const noId = stopPlan([{ price: 21490, size: 1 }, { price: 21490, size: 1 }], { ...o, size: 1 });
  assert.deepStrictEqual([noId.over, noId.covered], [true, 2]);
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
