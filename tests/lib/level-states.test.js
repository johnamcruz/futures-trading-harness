'use strict';

// The level states (trading/level-states.js): a level's session so far in one named state, from completed bars and bar
// volume only. Every scenario is NQ on the 0.25 tick; a high level (21410) and its mirror (a low level) must read alike.
const test = require('node:test');
const assert = require('node:assert');
const LS = require('../../scripts/lib/trading/level-states');
const { sweeps } = require('../../scripts/lib/trading/structure-events');
const { volRatioAt } = require('../../scripts/lib/trading/candle-facts');
const { series, bar, mirror, at, stamp } = require('../fixtures/level-bars');
const T = require('../../scripts/lib/tunables');

const CFG = T.analysis().levelStates;
const P = 21410;
const CTX = { tick: 0.25, atr: 4 };
const HIGH = { name: 'prior RTH high', price: P, side: 'high' };
const LOW = { name: 'prior RTH low', price: 21390, side: 'low' };
const state = (bars, side = 'high') => LS.stateOf(bars, side === 'high' ? HIGH : LOW, CTX);
// A scenario on both sides: the high level's bars, and the same bars reflected about 21400 for the low level (21390).
const both = extra => {
  const bars = series(extra);
  return { high: state(bars, 'high'), low: state(mirror(bars, 21400), 'low') };
};
// The side that faced the level is the mirror's (a high level's high, a low level's low): compared as one.
const strip = s => Object.fromEntries(Object.entries(s).filter(([k]) => !['name', 'price', 'side', 'away'].includes(k)).map(([k, v]) => [k, k === 'nowMeet' && v.side ? { ...v, side: 'facing' } : v]));
const sameBothSides = (extra, want) => {
  const { high, low } = both(extra);
  assert.strictEqual(high.state, want);
  assert.deepStrictEqual(strip(low), strip(high), `the low level reads as the high one (${want})`);
  return high;
};

test('untouched: no bar came within touchAtr x ATR of the level', () => {
  const s = sameBothSides([bar(21400, 21402, 21398, 21401), bar(21401, 21409, 21399, 21402)], 'untouched');
  assert.strictEqual(s.span, 32);
});

test('held: touched, closed on its side, no burst', () => {
  const s = sameBothSides([bar(21406, 21409.75, 21405, 21407, 1000), bar(21407, 21408, 21405, 21406)], 'held');
  assert.strictEqual(s.short, 1, 'the closest bar was 1 tick short of 21410');
  assert.strictEqual(s.barsAgo, 1);
});

test('held-absorbed: touched with a burst, little net move, closed back: effort without result', () => {
  const s = sameBothSides([bar(21408, 21409.75, 21407, 21408.5, 3000), bar(21408.5, 21408.75, 21407, 21408)], 'held-absorbed');
  assert.strictEqual(s.burst, 3);
  assert.strictEqual(s.net, 0.13, 'net move 0.5 / ATR 4');
});

test('held-absorbed names ONE bar: the burst bar of the touch cluster, its time, index and bars ago, even when a later bar touched too', () => {
  // A burst touch (3000, closes back), then a quieter touch, then a bar off the level: the burst bar is the read's.
  const extra = [bar(21408, 21409.75, 21407, 21408.5, 3000), bar(21408.5, 21409.75, 21407, 21408, 1000), bar(21408, 21408.5, 21404, 21405)];
  const s = sameBothSides(extra, 'held-absorbed');
  assert.deepStrictEqual([s.index, s.at, s.barsAgo], [30, at(30), 2], 'index, time and ago are the burst bar\'s (32 - 30)');
});

test('a bar that touches on a burst but closes AT the level did not close back: held, not held-absorbed', () => {
  sameBothSides([bar(21409.5, 21410, 21409, 21410, 3000)], 'held');
});

test('one bar per line (H1): a swept state\'s volume and reach are the sweep bar\'s own, never a later, bigger bar\'s', () => {
  // A quiet sweep bar (8 ticks beyond), then a bigger bar further beyond (12 ticks, 3x): the line is the sweep bar's.
  const s = sameBothSides([bar(21409, 21412, 21408, 21411, 1000), bar(21411, 21413, 21410.5, 21412.5, 3000)], 'swept-accepted');
  assert.deepStrictEqual([s.index, s.ticks, s.excursionAtr, s.burst], [30, 8, 0.5, 1]);
  // Reclaimed the same way: the reclaim bar's 3x is not the sweep bar's.
  const r = sameBothSides([bar(21409, 21412, 21408, 21411, 1000), bar(21411, 21411.5, 21407, 21408, 3000)], 'swept-reclaimed');
  assert.deepStrictEqual([r.index, r.ticks, r.burst, r.reclaimBars], [30, 8, 1, 2]);
});

test('one bar per line (H1): a held state\'s short, volume and ago are its busiest touch bar\'s, never the closest other bar\'s', () => {
  // A touch AT the level on 1000, then the busier touch 1 tick short on 3000: the 3x bar's 1 tick, not the other's 0.
  const s = sameBothSides([bar(21408, 21410, 21407, 21408.5, 1000), bar(21408.5, 21409.75, 21407, 21408, 3000), bar(21408, 21408.5, 21404, 21405)], 'held-absorbed');
  assert.deepStrictEqual([s.index, s.short, s.barsAgo], [31, 1, 1]);
});

test('a burst alone is not absorption: a big net move into the level is held, not held-absorbed', () => {
  const s = sameBothSides([bar(21403, 21409.75, 21402.5, 21409.5, 3000)], 'held');
  assert.strictEqual(s.burst, 3);
  assert.ok(s.net > 0.5);
});

test('swept-reclaimed: traded beyond, a completed bar closed back inside; the push bar\'s burst and the excursion', () => {
  const s = sameBothSides([bar(21408, 21412, 21407, 21409, 2600), bar(21409, 21409.5, 21407, 21408)], 'swept-reclaimed');
  assert.deepStrictEqual([s.ticks, s.excursionAtr, s.burst, s.reclaimBars, s.barsAgo], [8, 0.5, 2.6, 1, 1]);
});

test('swept-reclaimed on the sweep bar itself (a wick): one bar', () => {
  const s = sameBothSides([bar(21408, 21412, 21407, 21409.5, 1000)], 'swept-reclaimed');
  assert.strictEqual(s.reclaimBars, 1);
  assert.strictEqual(s.barsAgo, 0);
});

test('swept-accepted: acceptBars closes beyond in a row up to the last bar', () => {
  const extra = [bar(21409, 21412, 21408, 21411, 1000), bar(21411, 21413, 21410.5, 21412.5), bar(21412.5, 21414, 21411, 21413)].slice(0, CFG.acceptBars);
  assert.strictEqual(extra.length, CFG.acceptBars);
  const s = sameBothSides(extra, 'swept-accepted');
  assert.deepStrictEqual([s.closesBeyond, s.ticks, s.barsAgo], [2, 8, 1], 'the sweep bar\'s 8 ticks, not the later bar\'s 12');
});

test('swept-open: closes beyond, fewer than acceptBars, none back: named, never accepted', () => {
  const s = sameBothSides([bar(21409, 21412, 21408, 21411)], 'swept-open');
  assert.strictEqual(s.closesBeyond, 1);
  assert.ok(CFG.acceptBars > 1);
});

test('the latest sweep decides: reclaimed, then swept again and accepted, reads accepted; the burst is the push\'s', () => {
  const extra = [bar(21408, 21412, 21407, 21409, 2600), bar(21409, 21409, 21407, 21408), bar(21408, 21412, 21407.5, 21411, 1500), bar(21411, 21413, 21410.5, 21412.5)];
  const s = sameBothSides(extra, 'swept-accepted');
  assert.strictEqual(s.barsAgo, 1, 'the second sweep (a bar that began from a close inside)');
});

test('a sweep beats a touch, a touch beats nothing: precedence of events', () => {
  const s = sameBothSides([bar(21408, 21409.75, 21407, 21408.5, 3000), bar(21408, 21411, 21407, 21408)], 'swept-reclaimed');
  assert.strictEqual(s.barsAgo, 0);
});

test('a late reclaim (more bars beyond than the window) is still swept-reclaimed, with the bars it took', () => {
  const extra = [bar(21409, 21412, 21408, 21411), bar(21411, 21413, 21410.5, 21412), bar(21412, 21413, 21410.5, 21412), bar(21412, 21412.5, 21408, 21409)];
  const s = sameBothSides(extra, 'swept-reclaimed');
  assert.strictEqual(s.reclaimBars, 4);
});

test('beaten before the span (every bar beyond, nothing to start from) is no state, never a guess', () => {
  const bars = series([]).map(b => ({ ...b, o: b.o + 20, h: b.h + 20, l: b.l + 20, c: b.c + 20 }));
  // The first span bar's predecessor does not exist, and every bar is beyond: null.
  assert.strictEqual(LS.stateOf(bars.slice(0, 1).concat(bars.slice(1)), { ...HIGH, price: 21410 }, CTX), null);
});

test('`since` keeps the bars that made a level out of its own reading (an overnight high is swept only after it formed)', () => {
  const bars = series([bar(21408, 21412, 21407, 21409), bar(21409, 21409, 21405, 21406)]);
  assert.strictEqual(LS.stateOf(bars, { ...HIGH, since: at(31) }, CTX).state, 'untouched', 'the sweep at bar 30 came before the level existed');
  assert.strictEqual(LS.stateOf(bars, { ...HIGH, since: at(0) }, CTX).state, 'swept-reclaimed');
  assert.strictEqual(LS.stateOf(bars, { ...HIGH, since: at(99) }, CTX), null, 'no bar after it: no state');
});

test('look-ahead: nothing after the last completed bar is read (a poisoned later bar changes nothing; volRatioAt reads 0..j)', () => {
  const bars = series([bar(21408, 21412, 21407, 21409, 2600), bar(21409, 21409.5, 21407, 21408)]);
  const poison = [...bars, { t: at(bars.length), o: 21408, h: 99999, l: 0, c: 21500, v: 9e9 }];
  assert.deepStrictEqual(state(poison.slice(0, bars.length)), state(bars));
  for (let j = 21; j < bars.length; j += 1) assert.strictEqual(volRatioAt(poison, j), volRatioAt(bars, j), `bar ${j}`);
});

test('one definition of the reclaim: sweeps() and the state agree on a reclaim within its 3 bars; a later one is the state\'s alone, with the bars it took', () => {
  for (const [closesBeyond, flagged] of [[1, true], [2, true], [3, false]]) {
    const extra = [];
    for (let k = 0; k < closesBeyond; k += 1) extra.push(bar(21409, 21412, 21408, 21411));
    extra.push(bar(21411, 21411, 21408, 21409));
    const bars = series(extra);
    const swept = sweeps(bars, [{ name: 'x', price: P, side: 'high', key: true }]);
    assert.strictEqual(swept.length === 1, flagged, `${closesBeyond} closes beyond then back`);
    const s = state(bars);
    assert.strictEqual(s.state, 'swept-reclaimed');
    assert.strictEqual(s.reclaimBars, closesBeyond + 1);
    if (flagged) assert.deepStrictEqual([swept[0].at, swept[0].back, swept[0].bars], [at(30), at(30 + closesBeyond), s.reclaimBars]);
  }
});

test('statesFor: the config\'s levels only, the nearest maxLevels to price, one per side and price; current-session extremes are not levels', () => {
  const named = [['day high', 21500], ['prior RTH high', 21410], ['prior VAH', 21410], ['overnight low', 21380], ['session high', 21420], ['1h swing low', 21300], ['prior RTH low', 21200], ['overnight high', 21450], ['VWAP (rth)', 21401]];
  const got = LS.statesFor(named, { price: 21400 });
  assert.deepStrictEqual(got.map(x => x.name), ['prior RTH high', 'overnight low', 'overnight high', '1h swing low', 'prior RTH low'].slice(0, CFG.maxLevels));
  assert.ok(got.every(x => CFG.levels[x.name] === x.side));
  assert.ok(!got.some(x => /^(day|session) /.test(x.name) || x.name === 'prior VAH'), 'the day\'s and session\'s own extremes, and a duplicate price, are out');
  assert.deepStrictEqual(LS.statesFor(named, { price: 21400, skip: n => /^overnight/.test(n) }).map(x => x.name), ['prior RTH high', '1h swing low', 'prior RTH low']);
});

test('a level\'s side comes only from the config: an unlisted name gets no state', () => {
  assert.deepStrictEqual(LS.statesFor([['round number', 21400], ['prior RTH close', 21400]], { price: 21400 }), []);
});

test('lines: one per state, the side named (a high: above it, closed back below it; a low: the mirror), the probe bar\'s fields only when given', () => {
  const opts = { tf: '3m', level: x => x.toFixed(2) };
  const bars = series([bar(21408, 21412, 21407, 21409, 2600), bar(21409, 21409.5, 21407, 21408)]);
  const line = LS.levelStateLine(state(bars), opts);
  assert.strictEqual(line, '- Level prior RTH high 21410.00 (2 above): swept-reclaimed: the sweep bar (1 bar ago) traded 8 ticks (0.5 x 3m ATR(14)) above it, vol 2.6x; closed back below it in 1 bar.');
  // A low level's line names the mirror side (read check: "beyond" alone was read from where price sits and inverted).
  const low = { ...state(bars), side: 'low', name: 'prior RTH low' };
  assert.match(LS.levelStateLine(low, opts), /traded 8 ticks \(0\.5 x 3m ATR\(14\)\) below it, vol 2\.6x; closed back above it in 1 bar\.$/);
  assert.match(LS.levelStateLine({ ...low, state: 'swept-accepted', closesBeyond: 2 }, opts), /below it, vol 2\.6x; 2 closes below it\.$/);
  assert.match(LS.levelStateLine({ ...state(bars), state: 'swept-open', closesBeyond: 1 }, opts), /above it, vol 2\.6x; 1 close above it of \d+ needed, none back\.$/);
  assert.match(LS.levelStateLine({ ...state(bars), state: 'swept-accepted', closesBeyond: 2 }, opts), /above it, vol 2\.6x; 2 closes above it\.$/);
  assert.match(LS.levelStateLine({ ...low, state: 'swept-open', closesBeyond: 1 }, opts), /below it, vol 2\.6x; 1 close below it of \d+ needed, none back\.$/);
  // The probe bar's values (broker-fields.js describedAt) follow the line, naming that bar by its time (its own, never the line's "ago").
  const s = state(bars);
  assert.strictEqual(LS.levelStateLine(s, { ...opts, et: iso => iso.slice(11, 16), fieldsText: 'x.y 1' }), `${line.slice(0, -1)}; broker values on the ${s.at.slice(11, 16)} ET bar: x.y 1.`);
  assert.strictEqual(LS.levelStateLine(s, { ...opts, fieldsText: null }), line, 'no values: no tail');
  assert.match(LS.levelStateLine(state(series([bar(21406, 21409.75, 21405, 21407, 1000)])), opts), /held: the busiest touch bar \(this bar\) 1 tick short, vol 1x\.$/);
  const words = LS.STATES.map(w => w.split('-')[0]);
  assert.deepStrictEqual(words, ['untouched', 'held', 'held', 'swept', 'swept', 'swept']);
});

test('a reclaim older than levelStates.maxAgeBars prints no state (a stale sweep is not this bar\'s read); inside it, the state; an accepted break stays; the age is the briefing\'s own sweep look-back', () => {
  const quiet = n => Array.from({ length: n }, () => bar(21400, 21402, 21398, 21400, 1000));
  const sweep = [bar(21408, 21412, 21407, 21409, 2600), bar(21409, 21409.5, 21407, 21408)];
  const age = CFG.maxAgeBars;
  // The sweep is the first of the two; `quiet(n)` after the reclaim bar leaves barsAgo = n + 1.
  const atAge = both([...sweep, ...quiet(age - 1)]);
  assert.strictEqual(atAge.high.barsAgo, age);
  assert.deepStrictEqual([atAge.high.state, atAge.low.state], ['swept-reclaimed', 'swept-reclaimed'], 'exactly maxAgeBars ago: still printed');
  const stale = both([...sweep, ...quiet(age)]);
  assert.deepStrictEqual([stale.high, stale.low], [null, null], 'one bar older: nothing is said');
  // A break that was accepted is a standing fact, not a stale read: it is kept however long ago it began.
  const accepted = both([bar(21409, 21412, 21408, 21411), bar(21411, 21413, 21410.5, 21412), ...Array.from({ length: age + 5 }, () => bar(21412, 21413, 21411, 21412))]);
  assert.strictEqual(accepted.high.state, 'swept-accepted');
  // One value for "recent": the look-back the briefing's sweep flags already use (structure-events sweeps()).
  assert.strictEqual(CFG.maxAgeBars, T.analysis().structure.sweepBars);
});

test('levelStatesOf without an atr reads the last ATR(14) of the bars (a number), as with it given (H4)', () => {
  const { atr: atrOf } = require('../../scripts/lib/trading/indicators');
  const bars = series([bar(21408, 21409.75, 21407, 21408.5, 3000), bar(21408.5, 21408.75, 21407, 21408)]);
  const a = atrOf(bars).filter(Number.isFinite).pop();
  const got = LS.levelStatesOf(bars, [HIGH], { tick: 0.25 });
  assert.deepStrictEqual(got, LS.levelStatesOf(bars, [HIGH], { tick: 0.25, atr: a }));
  assert.ok(typeof a === 'number' && a > 0 && got[0].net !== null);
});

// F1: a sweep of exactly one tick, on 0.1-tick levels (float: 2280.5 - 2280.4 is 0.0999...) and a 0.25-tick control, both sides.
const fix = (x, d = 2) => Number(x.toFixed(d));
function oneTick(P, tick, side) {
  const s = side === 'high' ? 1 : -1;
  const at = k => fix(P + s * k * tick);
  // 30 quiet bars 5 to 15 ticks inside, then a bar that trades exactly one tick beyond and closes 3 ticks inside.
  const quiet = Array.from({ length: 30 }, () => bar(at(-10), side === 'high' ? at(-5) : at(-15), side === 'high' ? at(-15) : at(-5), at(-10), 1000));
  const probe = bar(at(-4), side === 'high' ? at(1) : at(-6), side === 'high' ? at(-6) : at(1), at(-3), 1000);
  return { bars: stamp([...quiet, probe]), level: { name: side === 'high' ? 'prior VAH' : 'prior VAL', price: P, side } };
}

test('F1: a bar exactly one tick beyond a level is a sweep, on 0.1-tick levels and on the 0.25 tick, both sides', () => {
  for (const [P, tick] of [[2280.4, 0.1], [2275.6, 0.1], [2257.9, 0.1], [5300.2, 0.1], [27455.75, 0.25]]) {
    for (const side of ['high', 'low']) {
      const { bars, level } = oneTick(P, tick, side);
      const s = LS.stateOf(bars, level, { tick, atr: 20 * tick });
      assert.strictEqual(s && s.state, 'swept-reclaimed', `${P} ${side}`);
      assert.strictEqual(s.ticks, 1, `${P} ${side}: one tick beyond`);
    }
  }
});

test('F1: a bar that comes within the touch reach reads its whole ticks short, never a float residue', () => {
  for (const [P, tick] of [[2280.4, 0.1], [5300.2, 0.1], [27455.75, 0.25]]) {
    for (const side of ['high', 'low']) {
      const s1 = side === 'high' ? 1 : -1;
      const at = k => fix(P + s1 * k * tick);
      const quiet = Array.from({ length: 30 }, () => bar(at(-10), side === 'high' ? at(-5) : at(-15), side === 'high' ? at(-15) : at(-5), at(-10), 1000));
      const touch = bar(at(-4), side === 'high' ? at(-1) : at(-6), side === 'high' ? at(-6) : at(-1), at(-3), 1000);
      const s = LS.stateOf(stamp([...quiet, touch]), { name: 'prior VAH', price: P, side }, { tick, atr: 20 * tick });
      assert.deepStrictEqual([s.state, s.short], ['held', 1], `${P} ${side}`);
    }
  }
});


test('G2: a bar exactly at the touch reach counts (touchAtr x ATR in ticks can land a float hair under it): 7 ticks short on 0.01 with ATR 0.7 is held', () => {
  const tick = 0.01;
  const atr = 0.7;
  assert.ok(CFG.touchAtr * atr / tick < 7, 'the reach in ticks is a hair under 7 in floats');
  const quiet = Array.from({ length: 30 }, () => bar(99.5, 99.6, 99.4, 99.5, 1000));
  const at = h => stamp([...quiet, bar(99.6, h, 99.55, 99.62, 1000)]);
  const level = { name: 'prior VAH', price: 100, side: 'high' };
  const seven = LS.stateOf(at(99.93), level, { tick, atr });
  assert.deepStrictEqual([seven.state, seven.short], ['held', 7]);
  assert.strictEqual(LS.stateOf(at(99.92), level, { tick, atr }).state, 'untouched', '8 ticks short: beyond the reach');
});

// The developing POC: a two-sided level (config side 'mid'). Price sits on one side; the states name the side, never "beyond".
// POC 21400; the bars are 30 quiet ones at 21420 (out of reach), then the scenario. `flip` reads a state on the mirrored bars.
const POC = { name: 'session POC', price: 21400, side: 'mid' };
const flip = st => st.replace(/above|below/, w => (w === 'above' ? 'below' : 'above'));
const aloft = extra => stamp([...Array.from({ length: 30 }, () => bar(21420, 21422, 21418, 21420, 1000)), ...extra]);
const midBoth = extra => {
  const bars = aloft(extra);
  return { up: LS.stateOf(bars, POC, CTX), down: LS.stateOf(mirror(bars, 21400), POC, CTX) };
};
const midSame = (extra, want, wantDown = flip(want)) => {
  const { up, down } = midBoth(extra);
  assert.strictEqual(up.state, want);
  assert.strictEqual(down.state, wantDown, 'the mirror reads as the mirrored state');
  return up;
};

test('POC untouched: no bar within reach of it', () => {
  assert.strictEqual(midSame([bar(21420, 21421, 21419, 21420)], 'untouched').side, 'mid');
});

test('POC tested-above / tested-below: a bar reached it, price holds on that side; one bar named', () => {
  const s = midSame([bar(21405, 21406, 21400.25, 21402, 2500), bar(21402, 21404, 21401, 21403)], 'tested-above');
  assert.deepStrictEqual([s.index, s.barsAgo, s.burst], [30, 1, 2.5], 'the busiest touch bar');
});

test('POC tested-on: the last close is on it', () => {
  midSame([bar(21402, 21402, 21400, 21400)], 'tested-on', 'tested-on');
});

test('POC crossed-above / crossed-below: traded through it, closes on the far side, fewer than acceptBars', () => {
  const s = midSame([bar(21385, 21386, 21380, 21381), bar(21381, 21401, 21380, 21401)], 'crossed-above');
  assert.deepStrictEqual([s.closesBeyond, s.ticks, s.barsAgo, s.crossed], [1, 4, 0, 'above']);
});

test('POC accepted-above / accepted-below: acceptBars closes on the far side in a row', () => {
  const s = midSame([bar(21385, 21386, 21380, 21381), bar(21381, 21401, 21380, 21401), bar(21401, 21404, 21400.5, 21403)], 'accepted-above');
  assert.strictEqual(s.closesBeyond, 2);
});

test('POC crossed-back: traded through it and closed back where it came from; the bars it took', () => {
  const s = midSame([bar(21385, 21386, 21380, 21381), bar(21381, 21401, 21380, 21399)], 'crossed-back', 'crossed-back');
  assert.deepStrictEqual([s.crossed, s.reclaimBars, s.barsAgo], ['above', 1, 0]);
  assert.strictEqual(LS.stateOf(mirror(aloft([bar(21385, 21386, 21380, 21381), bar(21381, 21401, 21380, 21399)]), 21400), POC, CTX).crossed, 'below');
});

test('POC: a bar that dips through it from above and closes back is crossed-back (below it); a stale crossed-back (older than maxAgeBars) prints nothing', () => {
  const s = midSame([bar(21402, 21421, 21399, 21402)], 'crossed-back', 'crossed-back');
  assert.strictEqual(s.crossed, 'below');
  const stale = [bar(21385, 21386, 21380, 21381), bar(21381, 21401, 21380, 21399), ...Array.from({ length: CFG.maxAgeBars + 1 }, () => bar(21390, 21391, 21388, 21390))];
  assert.strictEqual(LS.stateOf(aloft(stale), POC, CTX), null);
});

test('POC lines: the side named above it / below it, never "beyond"; the values follow the line', () => {
  const opts = { tf: '3m', level: x => x.toFixed(2), et: iso => iso.slice(11, 16) };
  const line = (extra, o = opts) => LS.levelStateLine(LS.stateOf(aloft(extra), POC, CTX), o);
  assert.match(line([bar(21385, 21386, 21380, 21381), bar(21381, 21401, 21380, 21401)]), /^- Level session POC 21400\.00 \(1 below\): crossed-above: the crossing bar \(this bar\) traded 4 ticks \(0\.25 x 3m ATR\(14\)\) above it, vol 1x; 1 close above it of 2 needed, none back\.$/);
  assert.match(line([bar(21385, 21386, 21380, 21381), bar(21381, 21401, 21380, 21399)]), /crossed-back: the crossing bar \(this bar\) traded .* above it, vol 1x; closed back below it in 1 bar\.$/);
  assert.match(line([bar(21385, 21386, 21380, 21381), bar(21381, 21401, 21380, 21401), bar(21401, 21404, 21400.5, 21403)]), /accepted-above: .* above it, vol 1x; 2 closes above it\.$/);
  assert.match(line([bar(21405, 21406, 21400.25, 21402)]), /tested-above: the busiest touch bar \(this bar\) came within 1 tick of it, vol 1x; price holds above it\.$/);
  assert.match(line([bar(21420, 21421, 21419, 21420)]), /untouched \(no bar within reach in 31 bars of the session\)\.$/);
  const tail = LS.levelStateLine(LS.stateOf(aloft([bar(21405, 21406, 21400.25, 21402)]), POC, CTX), { ...opts, fieldsText: 'x.y 1' });
  assert.match(tail, /; broker values on the \d\d:\d\d ET bar \(its low 1 tick short of it\): x\.y 1\.$/);
  for (const e of [[bar(21381, 21401, 21380, 21401)], [bar(21405, 21406, 21400.25, 21402)]]) assert.doesNotMatch(line(e), /beyond/);
});

// A developing level carries `series`: its value as of each bar. Bar j is judged against the value standing when it opened (as of
// bar j-1), never a later one: a bar of the past is never read against a POC, VAH or VAL that only formed afterwards.
test('developing levels: each bar is judged against the level\'s value as of the bar before it (no look-ahead)', () => {
  const extra = [bar(21381, 21381, 21379, 21380), bar(21380, 21401, 21379, 21401), bar(21401, 21403, 21400.5, 21402)];
  const bars = aloft(extra);
  const last = bars.length - 1;
  // The level stood at 21400 through the crossing, then moved up to 21430 (the profile developed): the past is read at 21400.
  const series = bars.map((_, j) => (j < last ? 21400 : 21430));
  const moving = { ...POC, price: 21430, series };
  const s = LS.stateOf(bars, moving, CTX);
  assert.strictEqual(s.state, 'accepted-above', 'the crossing at 21400 stands; the later value never rereads it');
  assert.strictEqual(s.index, last - 1);
  // Read against the last value alone (a fixed 21430) the same bars are a different read: the difference is exactly the look-ahead.
  assert.notStrictEqual(LS.stateOf(bars, { ...POC, price: 21430 }, CTX).state, 'accepted-above');
  // Poison: the value as of the last bar, and values far in the future of a judged bar, change no earlier bar's read.
  for (const poison of [NaN, 1, 99999]) {
    const p = series.slice(); p[last] = poison;
    const q = LS.stateOf(bars, { ...moving, series: p }, CTX);
    assert.deepStrictEqual(strip(q), strip(s), `series[last] = ${poison} is read by no bar`);
  }
  // A value that moves under an earlier bar is read at ITS value: the same bar crossing a level that stood 30 ticks higher never crossed it.
  const high = series.map((v, j) => (j === last - 2 ? 21430 : v));
  assert.notStrictEqual(LS.stateOf(bars, { ...moving, series: high }, CTX).index, s.index);
});

test('developing levels: the window is the last movingBars bars (the first only sets the value the next is judged by)', () => {
  const quiet = Array.from({ length: CFG.movingBars + 20 }, () => bar(21420, 21422, 21418, 21420, 1000));
  const bars = stamp([...Array.from({ length: 30 }, () => bar(21420, 21422, 21418, 21420)), ...quiet]);
  const series = bars.map(() => 21400);
  const s = LS.stateOf(bars, { ...POC, series }, CTX);
  assert.deepStrictEqual([s.state, s.window, s.span], ['untouched', CFG.movingBars - 1, CFG.movingBars - 1]);
  assert.match(LS.levelStateLine(s, {}), new RegExp(`no bar within reach in the last ${CFG.movingBars - 1} bars\\)\\.$`));
  // A touch before the window is outside it.
  const early = bars.map((b, j) => (j === 40 ? { ...b, l: 21399 } : b));
  assert.strictEqual(LS.stateOf(early, { ...POC, series }, CTX).state, 'untouched');
});

test('developing one-sided levels (session VAH / VAL) read the same way: a high level swept against its own value of the time', () => {
  const extra = [bar(21398, 21399, 21397, 21398), bar(21398, 21405, 21397, 21399), bar(21399, 21400, 21397, 21398)];
  const bars = aloft(extra).map((b, j) => (j < 30 ? { ...b, o: 21390, h: 21392, l: 21388, c: 21390 } : b));
  const last = bars.length - 1;
  const VAH = { name: 'session VAH', price: 21420, side: 'high', series: bars.map((_, j) => (j < last ? 21402 : 21420)) };
  const s = LS.stateOf(bars, VAH, CTX);
  assert.strictEqual(s.state, 'swept-reclaimed', 'bar 31 traded above the 21402 that stood then and closed back below it');
  assert.strictEqual(LS.stateOf(bars, { ...VAH, price: 21420, series: undefined }, CTX).state, 'untouched', 'against the later 21420 alone it never swept');
});

test('config: the session profile levels have their names and sides (the briefing\'s own level names)', () => {
  assert.deepStrictEqual([CFG.levels['session VAH'], CFG.levels['session VAL'], CFG.levels['session POC']], ['high', 'low', 'mid']);
  assert.ok(LS.MID_STATES.includes('crossed-back') && LS.MID_STATES.includes('tested-on'));
});

// A developing level moves: the state is judged against the value each bar saw, so the line names that value when it is not the one
// printed at its head (the sweep "above it" is above the level as it stood then, never read against the value now).
test('a developing level that has moved: every state names the value it was judged against ("as it stood then"), and reads as the fixed level did', () => {
  const stood = 21410; // the value the bars were judged against; the head prints 21415 (it moved up 5 points since)
  const cases = {
    held: [bar(21406, 21409.75, 21405, 21407, 1000)],
    'held-absorbed': [bar(21408, 21409.75, 21407, 21408.5, 3000), bar(21408.5, 21408.75, 21407, 21408)],
    'swept-reclaimed': [bar(21408, 21412, 21407, 21409, 2600), bar(21409, 21409.5, 21407, 21408)],
    'swept-accepted': [bar(21408, 21412, 21407, 21411), bar(21411, 21413, 21410.5, 21412)],
    'swept-open': [bar(21408, 21412, 21407, 21411)],
  };
  for (const [want, extra] of Object.entries(cases)) {
    const bars = series(extra);
    const fixed = LS.stateOf(bars, HIGH, CTX);
    const moved = LS.stateOf(bars, { ...HIGH, price: 21415, series: bars.map(() => stood) }, CTX);
    assert.strictEqual(moved.state, want);
    assert.strictEqual(fixed.state, want);
    assert.strictEqual(moved.then, stood, `${want}: the value judged against`);
    assert.ok(!('then' in fixed), 'a fixed level has no "then"');
    const line = LS.levelStateLine(moved, { tf: '3m', level: x => x.toFixed(2) });
    assert.match(line, /^- Level prior RTH high 21415\.00 \(/, want);
    assert.match(line, /as it stood then \(21410\.00\)/, want);
    assert.doesNotMatch(LS.levelStateLine(fixed, { tf: '3m', level: x => x.toFixed(2) }), /as it stood then/);
  }
  // The mirror: a low level.
  const low = LS.stateOf(mirror(series(cases['swept-reclaimed']), 21400), { ...LOW, price: 21385, series: series([]).map(() => 21390) }, CTX);
  assert.strictEqual(low.state, 'swept-reclaimed');
  assert.match(LS.levelStateLine(low, { level: x => x.toFixed(2) }), /below it as it stood then \(21390\.00\)/);
});

test('a developing POC that has moved: every state names the value it was judged against', () => {
  const stood = 21400;
  const cases = {
    'tested-above': [bar(21405, 21406, 21400.25, 21402, 2500)],
    'crossed-above': [bar(21385, 21386, 21380, 21381), bar(21381, 21401, 21380, 21401)],
    'accepted-above': [bar(21385, 21386, 21380, 21381), bar(21381, 21401, 21380, 21401), bar(21401, 21404, 21400.5, 21403)],
    'crossed-back': [bar(21385, 21386, 21380, 21381), bar(21381, 21401, 21380, 21399)],
  };
  for (const [want, extra] of Object.entries(cases)) {
    const bars = aloft(extra);
    const moved = LS.stateOf(bars, { ...POC, price: 21410, series: bars.map(() => stood) }, CTX);
    assert.strictEqual(moved.state, want);
    assert.strictEqual(moved.then, stood);
    assert.match(LS.levelStateLine(moved, { level: x => x.toFixed(2) }), /as it stood then \(21400\.00\)/, want);
    assert.ok(!('then' in LS.stateOf(bars, POC, CTX)));
  }
});

test('at the level now: the latest closed bar at or through it is flagged, an entry candle away from it is not (every state, both kinds)', () => {
  const at0 = s => s.atNow === true && s.nowIndex === 30;
  assert.ok(at0(state(series([bar(21406, 21409.75, 21405, 21407)]))), 'a touch on the last bar');
  assert.ok(at0(state(series([bar(21408, 21412, 21407, 21409)]))), 'a sweep on the last bar');
  const earlier = state(series([bar(21408, 21412, 21407, 21409), bar(21400, 21402, 21398, 21400)]));
  assert.ok(!earlier.atNow, 'the last bar is away from it');
  assert.ok(at0(LS.stateOf(aloft([bar(21405, 21406, 21400.25, 21402)]), POC, CTX)), 'a POC test on the last bar');
  assert.ok(!LS.stateOf(aloft([bar(21405, 21406, 21400.25, 21402), bar(21410, 21412, 21408, 21410)]), POC, CTX).atNow, 'a POC left behind');
  assert.ok(!('atNow' in LS.stateOf(aloft([bar(21420, 21421, 21419, 21420)]), POC, CTX)), 'untouched: never at it');
});

test('POC: a bar through it both ways with the bar before closing ON it takes the longer reach (the tie-break)', () => {
  const up = [bar(21402, 21402, 21400, 21400), bar(21400, 21404, 21399.5, 21403)]; // prev close on 21400; reach up 16 ticks, down 2
  const s = LS.stateOf(aloft(up), POC, CTX);
  assert.strictEqual(s.crossed, 'above');
  assert.ok(s.ticks > 2);
  const down = [bar(21402, 21402, 21400, 21400), bar(21400, 21400.5, 21396, 21397)];
  assert.strictEqual(LS.stateOf(aloft(down), POC, CTX).crossed, 'below');
});

test('statesFor: on one price a fixed level stands and a developing one gives way; far untouched developing levels take no slot (nearestStatesOf)', () => {
  const named = [['session VAL', 21400], ['15m swing low', 21400], ['prior RTH high', 21410], ['session POC', 21450], ['prior RTH low', 21200]];
  const got = LS.statesFor(named, { price: 21405, moving: n => /^session/.test(n), all: true });
  assert.deepStrictEqual(got.map(x => x.name), ['15m swing low', 'prior RTH high', 'session POC', 'prior RTH low'].filter(n => got.some(x => x.name === n)));
  assert.ok(!got.some(x => x.name === 'session VAL'), 'the swing low is the level at 21400');
  // A far untouched developing level is skipped in the nearest list; the next nearest level takes its place.
  const quiet = Array.from({ length: 40 }, () => bar(21420, 21422, 21418, 21420));
  const bars = stamp(quiet);
  const lv = [
    { name: 'session POC', price: 21330, side: 'mid', series: bars.map(() => 21330) },
    { name: 'prior RTH high', price: 21500, side: 'high' },
  ];
  const out = LS.nearestStatesOf(bars, lv, { tick: 0.25, atr: 4, isMoving: n => n === 'session POC' });
  assert.deepStrictEqual(out.map(x => x.name), ['prior RTH high'], '90 points away at ATR 4: beyond movingNearAtr');
  const near = LS.nearestStatesOf(bars, [{ ...lv[0], price: 21410, series: bars.map(() => 21410) }, lv[1]], { tick: 0.25, atr: 4, isMoving: n => n === 'session POC' });
  assert.deepStrictEqual(near.map(x => x.name), ['session POC', 'prior RTH high'], 'within the near rule it prints even untouched');
});

test('at the level now means the last bar\'s range reaches it within the touch reach: a bar far through a level is not flagged, one whose range touches it is', () => {
  // High level 21410: a last bar entirely above it (low 21418, 32 ticks over, ATR 4) is past it, not at it.
  const far = state(series([bar(21408, 21412, 21407, 21411), bar(21420, 21430, 21418, 21425)]));
  assert.ok(!far.atNow && !('nowIndex' in far), 'a bar far through the level');
  // The same bar, low back inside the reach: flagged.
  assert.ok(state(series([bar(21408, 21412, 21407, 21411), bar(21420, 21430, 21410.25, 21425)])).atNow, 'its range reaches the level');
  assert.ok(state(series([bar(21408, 21412, 21407, 21411), bar(21412, 21413, 21410, 21412)])).atNow, 'a low on the level');
  // The mirror: a low level 21390, last bar entirely below it.
  const lowFar = LS.stateOf(mirror(series([bar(21408, 21412, 21407, 21411), bar(21420, 21430, 21418, 21425)]), 21400), LOW, CTX);
  assert.ok(!lowFar.atNow);
  assert.ok(LS.stateOf(mirror(series([bar(21408, 21412, 21407, 21411), bar(21420, 21430, 21410.25, 21425)]), 21400), LOW, CTX).atNow);
});

test('closes counted against each bar\'s own value of a moved level say so ("as it stood at each bar"); a fixed level\'s count does not', () => {
  const extra = [bar(21408, 21412, 21407, 21411), bar(21411, 21413, 21410.5, 21412)];
  const bars = series(extra);
  const last = bars.length - 1;
  // The level stood at 21410 through the sweep and the closes, then moved to 21430 (printed): the count is the bars' own.
  const moved = LS.stateOf(bars, { ...HIGH, price: 21430, series: bars.map((_, j) => (j < last ? 21410 : 21430)) }, CTX);
  assert.strictEqual(moved.state, 'swept-accepted');
  assert.strictEqual(moved.closesAsStood, true);
  assert.match(LS.levelStateLine(moved, { level: x => x.toFixed(2) }), /2 closes above it as it stood at each bar\./);
  const fixed = LS.stateOf(bars, HIGH, CTX);
  assert.ok(!('closesAsStood' in fixed));
  assert.doesNotMatch(LS.levelStateLine(fixed, { level: x => x.toFixed(2) }), /as it stood at each bar/);
  // A moved level whose values never differed from the printed one over the counted bars: the plain wording.
  const still = LS.stateOf(bars, { ...HIGH, series: bars.map(() => 21410) }, CTX);
  assert.ok(!('closesAsStood' in still));
  // The POC's counts and the crossed-back bars say it too.
  const pb = aloft([bar(21385, 21386, 21380, 21381), bar(21381, 21401, 21380, 21401), bar(21401, 21404, 21400.5, 21403)]);
  const pl = pb.length - 1;
  const poc = LS.stateOf(pb, { ...POC, price: 21420, series: pb.map((_, j) => (j < pl ? 21400 : 21420)) }, CTX);
  assert.strictEqual(poc.state, 'accepted-above');
  assert.match(LS.levelStateLine(poc, { level: x => x.toFixed(2) }), /2 closes above it as it stood at each bar\./);
});

// How the latest bar met the level, from the arithmetic that sets the "at the level now" flag: a bar inside the touch reach but short of the
// level must not read as a touch (a read check on a replay: the line said "on this bar" for a bar whose high was 6 ticks short).
test('the latest bar\'s meeting with the level is stated: reached it, or its high / low N ticks short of it (one-sided levels, both sides, and the POC)', () => {
  const opts = { tf: '3m', level: x => x.toFixed(2), et: iso => iso.slice(11, 16), nowText: 'x.y 1', nowAt: '2026-04-27T14:00:00.000Z' };
  const line = s => LS.levelStateLine(s, opts);
  // High level 21410 (tol 1.6 ticks at ATR 4): the last bar's high 21409.75 is 1 tick short and inside the reach.
  const one = state(series([bar(21408, 21409.75, 21407, 21408.5)]));
  assert.deepStrictEqual([one.atNow, one.nowMeet], [true, { side: 'high', ticks: 1 }]);
  assert.match(line(one), /on this bar \(14:00 ET; its high 1 tick short of it\): x\.y 1\.$/);
  // Touching the level exactly, and through it: it reached it.
  assert.deepStrictEqual(state(series([bar(21408, 21410, 21407, 21409)])).nowMeet, { reached: true });
  assert.deepStrictEqual(state(series([bar(21408, 21412, 21407, 21409)])).nowMeet, { reached: true });
  assert.match(line(state(series([bar(21408, 21412, 21407, 21409)]))), /on this bar \(14:00 ET; it reached it\): x\.y 1\.$/);
  // The tolerance edge: 1.6 ticks = 1 whole tick short counts, 2 ticks short does not (not at the level now).
  assert.ok(state(series([bar(21408, 21409.75, 21407, 21408)])).atNow);
  assert.ok(!state(series([bar(21408, 21409.5, 21407, 21408)])).atNow, '2 ticks short is outside the reach');
  // A low level 21390: the side that faced it is the low; the mirror of the above.
  const lowOne = LS.stateOf(mirror(series([bar(21408, 21409.75, 21407, 21408.5)]), 21400), LOW, CTX);
  assert.deepStrictEqual([lowOne.atNow, lowOne.nowMeet], [true, { side: 'low', ticks: 1 }]);
  assert.match(line(lowOne), /\(14:00 ET; its low 1 tick short of it\)/);
  assert.deepStrictEqual(LS.stateOf(mirror(series([bar(21408, 21412, 21407, 21409)]), 21400), LOW, CTX).nowMeet, { reached: true });
  // The far-through rule stays: a bar far past the level is not at it, so no meeting is stated.
  const far = state(series([bar(21408, 21412, 21407, 21411), bar(21420, 21430, 21418, 21425)]));
  assert.ok(!far.atNow && !('nowMeet' in far));
  // The POC (two-sided): bar above it with its low 1 tick above, below it with its high 1 tick below, and through it.
  const above = LS.stateOf(aloft([bar(21402, 21405, 21400.25, 21403)]), POC, CTX);
  assert.deepStrictEqual([above.atNow, above.nowMeet], [true, { side: 'low', ticks: 1 }]);
  assert.match(LS.levelStateLine(above, opts), /its low 1 tick short of it/);
  const below = LS.stateOf(mirror(aloft([bar(21402, 21405, 21400.25, 21403)]), 21400), POC, CTX);
  assert.deepStrictEqual(below.nowMeet, { side: 'high', ticks: 1 });
  assert.deepStrictEqual(LS.stateOf(aloft([bar(21405, 21406, 21399, 21402)]), POC, CTX).nowMeet, { reached: true });
  // The state's own bar is the latest bar: its values say how it met the level too.
  const own = LS.stateOf(aloft([bar(21402, 21405, 21400.25, 21403)]), POC, CTX);
  assert.match(LS.levelStateLine(own, { ...opts, fieldsText: 'x.y 2', nowText: null, nowAt: null }), /broker values on the \d\d:\d\d ET bar \(its low 1 tick short of it\): x\.y 2\.$/);
});

test('POC tested: "reached it" only when the busiest touch bar\'s range includes the level, else "came within N ticks of it" (both sides)', () => {
  const opts = { level: x => x.toFixed(2) };
  const word = extra => LS.levelStateLine(LS.stateOf(aloft(extra), POC, CTX), opts);
  // Above the POC: the low 1 tick over it is short; the low on it, or under it, reached it.
  assert.match(word([bar(21405, 21406, 21400.25, 21402)]), /tested-above: the busiest touch bar \(this bar\) came within 1 tick of it, vol 1x; price holds above it\./);
  assert.match(word([bar(21405, 21406, 21400.25, 21402)]), /^((?!reached it).)*$/);
  assert.match(word([bar(21405, 21406, 21400, 21402)]), /tested-above: the busiest touch bar \(this bar\) reached it/);
  // Below: the high 1 tick under it is short, the high on it reached it (the mirror).
  const below = e => LS.levelStateLine(LS.stateOf(mirror(aloft(e), 21400), POC, CTX), opts);
  assert.match(below([bar(21405, 21406, 21400.25, 21402)]), /tested-below: the busiest touch bar \(this bar\) came within 1 tick of it/);
  assert.match(below([bar(21405, 21406, 21400, 21402)]), /tested-below: .* reached it/);
  // Short by the whole reach (1.6 ticks at ATR 4 is 1 whole tick): never "N ticks" without a plural; the record carries the count.
  const s = LS.stateOf(aloft([bar(21405, 21406, 21400.25, 21402)]), POC, CTX);
  assert.strictEqual(s.touchShort, 1);
  assert.ok(!('touchShort' in LS.stateOf(aloft([bar(21405, 21406, 21400, 21402)]), POC, CTX)));
  // The busiest bar, not the latest, is the one judged: an earlier bar that reached it, a later one short of it.
  const mixed = LS.stateOf(aloft([bar(21402, 21404, 21399.5, 21403, 3000), bar(21403, 21405, 21400.25, 21404)]), POC, CTX);
  assert.strictEqual(mixed.barsAgo, 1);
  assert.ok(!('touchShort' in mixed), 'the busiest touch bar reached it');
  // tested-on (the last close on the level) says it the same way.
  assert.match(LS.levelStateLine(LS.stateOf(aloft([bar(21402, 21402, 21400, 21400)]), POC, CTX), opts), /tested-on: the busiest touch bar \(this bar\) reached it/);
});

test('a developing level: the latest bar\'s meeting names the value it was judged against when that is not the printed one ("as it stood then")', () => {
  const opts = { tf: '3m', level: x => x.toFixed(2), et: iso => iso.slice(11, 16), nowText: 'x.y 1', nowAt: '2026-04-27T14:00:00.000Z' };
  // High level: printed 21415 now, 21410 as of the bar before the last (the value that bar was judged against).
  const mk = (extra, price, stood) => {
    const bars = series(extra);
    const last = bars.length - 1;
    return LS.stateOf(bars, { ...HIGH, price, series: bars.map((_, j) => (j < last ? stood : price)) }, CTX);
  };
  // The bar's range includes 21410 (as it stood) though the printed 21415 is above its high: reached, as it stood then.
  const reached = mk([bar(21408, 21412, 21407, 21409)], 21415, 21410);
  assert.deepStrictEqual([reached.nowMeet, reached.nowThen], [{ reached: true }, 21410]);
  assert.match(LS.levelStateLine(reached, opts), /on this bar \(14:00 ET; it reached it as it stood then \(21410\.00\)\): x\.y 1\.$/);
  // Printed 21410 now, 21410.25 as it stood: the high 21410 is 1 tick short of the value it was judged against.
  const short = mk([bar(21408, 21410, 21407, 21409)], 21410, 21410.25);
  assert.deepStrictEqual([short.nowMeet, short.nowThen], [{ side: 'high', ticks: 1 }, 21410.25]);
  assert.match(LS.levelStateLine(short, opts), /\(14:00 ET; its high 1 tick short of it as it stood then \(21410\.25\)\)/);
  // A level that has not moved (or by under a tick) says nothing more.
  const still = mk([bar(21408, 21412, 21407, 21409)], 21410, 21410);
  assert.ok(!('nowThen' in still));
  assert.doesNotMatch(LS.levelStateLine(still, opts), /as it stood then/);
  // The mirror: a low level (printed 21385 now, 21390 as it stood).
  const lowBars = mirror(series([bar(21408, 21412, 21407, 21409)]), 21400);
  const lastLow = lowBars.length - 1;
  const low = LS.stateOf(lowBars, { ...LOW, price: 21385, series: lowBars.map((_, j) => (j < lastLow ? 21390 : 21385)) }, CTX);
  assert.deepStrictEqual([low.nowMeet, low.nowThen], [{ reached: true }, 21390]);
  assert.match(LS.levelStateLine(low, opts), /it reached it as it stood then \(21390\.00\)/);
  // The POC: both cases.
  const pb = aloft([bar(21402, 21405, 21399, 21403)]);
  const pl = pb.length - 1;
  const poc = LS.stateOf(pb, { ...POC, price: 21420, series: pb.map((_, j) => (j < pl ? 21400 : 21420)) }, CTX);
  assert.deepStrictEqual([poc.nowMeet, poc.nowThen], [{ reached: true }, 21400]);
  assert.match(LS.levelStateLine(poc, opts), /it reached it as it stood then \(21400\.00\)/);
  const ps = aloft([bar(21402, 21405, 21400.25, 21403)]);
  const pocShort = LS.stateOf(ps, { ...POC, price: 21400.5, series: ps.map((_, j) => (j < ps.length - 1 ? 21400 : 21400.5)) }, CTX);
  assert.match(LS.levelStateLine(pocShort, opts), /its low 1 tick short of it as it stood then \(21400\.00\)/);
});

test('closestTicks: how near the bars from `from` on came to a price, in whole ticks (0: a bar traded through or at it); null without bars', () => {
  const bar = (h, l) => ({ t: '2026-10-07T14:00:00.000Z', o: l, h, l, c: h, v: 1 });
  const bars = [bar(110, 100), bar(105, 101), bar(104, 102)];
  assert.strictEqual(LS.closestTicks(bars, 107, 0.25, 1), 8, 'the 105 high, 2 points short: 8 ticks (the first bar, 110, is before `from`)');
  assert.strictEqual(LS.closestTicks(bars, 107, 0.25, 0), 0, 'the first bar traded through it');
  assert.strictEqual(LS.closestTicks(bars, 100.5, 0.25, 1), 2, 'from below: the 101 low');
  assert.strictEqual(LS.closestTicks(bars, 104, 0.25, 2), 0, 'at the high: reached');
  assert.strictEqual(LS.closestTicks(bars, 104, 0.25, 3), null, 'no bar from `from`');
  assert.strictEqual(LS.closestTicks(bars, NaN, 0.25, 0), null);
  assert.strictEqual(LS.closestTicks(bars, 104, 0, 0), null, 'no tick');
});

test('nearestStatesOf: a level with no state (beaten before its span) takes no slot; the next nearest level prints in its place', () => {
  // Every bar trades above a high level at 21410 (low 21418): beaten before the span, so no state, and no line.
  const bars = stamp(Array.from({ length: 30 }, () => bar(21420, 21422, 21418, 21420)));
  const beaten = { name: 'prior POC', price: 21410, side: 'high' };
  assert.strictEqual(LS.stateOf(bars, beaten, { tick: 0.25, atr: 4 }), null);
  const far = Array.from({ length: CFG.maxLevels }, (_, k) => ({ name: 'prior RTH high', price: 21500 + k, side: 'high' }));
  const out = LS.nearestStatesOf(bars, [beaten, ...far], { tick: 0.25, atr: 4 });
  assert.strictEqual(out.length, CFG.maxLevels, 'every slot printed: the beaten level took none');
  assert.deepStrictEqual(out.map(x => x.price), far.map(x => x.price));
});
