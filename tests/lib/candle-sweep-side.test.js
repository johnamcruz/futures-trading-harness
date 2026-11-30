'use strict';

// The candle lines name the side of a candle's sweep of its previous candle, and of a touch that closed beyond a level
// (briefing.js sweepText, candleLines): "swept above the previous 15m high, closed back below it", "traded below the
// previous 3m low, closed below it", "touched overnight low (closed above it: breakout)". Every word is checked against
// the bar arithmetic over every valid pair of candles on a small grid, with the previous candle's level known (a frame
// whose relations list it) and unknown (the entry frame, which never lists its previous candle as a level). The words
// read back (briefing-patch.js briefingInputs) to the same sweep, and so does the old wording (old logs and prompts).

const test = require('node:test');
const assert = require('node:assert');
const CF = require('../../scripts/lib/trading/candle-facts');
const B = require('../../scripts/lib/trading/briefing');
const P = require('../../scripts/lib/eval/briefing-patch');

const TF = '15m';
const CLOSED = '2021-05-11T14:00:00.000Z';

/** Every candle on the integer grid 0..n: l <= min(o, c), h >= max(o, c). */
function grid(n) {
  const out = [];
  for (let l = 0; l <= n; l += 1) for (let h = l; h <= n; h += 1) for (let o = l; o <= h; o += 1) for (let c = l; c <= h; c += 1) out.push({ o, h, l, c });
  return out;
}

/** The sweep field as candle-facts.js sweepField builds it. */
const sweepOf = (c, prev) => {
  const s = CF.prevSweep(c, prev);
  return s ? { of: `previous ${TF} ${s.side === 'both' ? 'high and low' : s.side}`, closedBack: s.closedBack, closedBeyond: s.closedBeyond } : null;
};

/** The candle's summary line: `known` lists the previous candle's high and low in its relations (as a frame above the entry frame does). */
function lineOf(c, prev, known) {
  const cand = { closedAt: CLOSED, o: c.o, h: c.h, l: c.l, c: c.c, pattern: 'none', closeLocation: null, rangeAtr: null, volRatio: null, levels: {}, reactions: null,
    sweep: sweepOf(c, prev), relations: known ? [{ name: `previous ${TF} high`, price: prev.h, rel: 'touched', dir: null }, { name: `previous ${TF} low`, price: prev.l, rel: 'touched', dir: null }] : [] };
  return B.candleLines({ candles: { [TF]: cand }, swingTargets: { above: [], below: [] } }, () => '10:00')[0];
}

const OLD = /; (swept the previous 15m (?:high and low|high|low), closed back inside|traded beyond the previous 15m (?:high and low|high|low), closed (?:above its high|below its low))\./;
const SWEPT = /; swept (above|below) the previous 15m (high|low), closed back (below|above) it\./;
const BEYOND = /; traded (above|below) the previous 15m (high|low), closed (above|below) it\./;

/** A briefing prompt holding one candle line, as briefing-patch.js reads it back. */
const promptOf = line => ['--- bar_briefing {"symbol":"MNQ"} as of 2021-05-11T14:03:00.000Z ---', 'Summary (MNQ 3m, 10:03 ET):', line, '',
  'Detail by timeframe:', '[m3] version m3@2021-05-11T14:03:00.000Z, valid until 10:06 ET', '  et: 10:03', '--- end of bar_briefing ---'].join('\n');

test('every word of a candle\'s sweep is true of the bars, on both sides, with the level known and unknown', () => {
  const cs = grid(4);
  const seen = { swept: 0, beyond: 0, old: 0, atUnknown: 0 };
  for (const prev of cs) {
    for (const c of cs) {
      const s = CF.prevSweep(c, prev);
      if (!s) continue;
      for (const known of [true, false]) {
        const line = lineOf(c, prev, known);
        const at = `prev ${JSON.stringify(prev)} c ${JSON.stringify(c)} known ${known}: ${line}`;
        const sw = SWEPT.exec(line);
        const by = BEYOND.exec(line);
        assert.ok(Boolean(sw) + Boolean(by) + OLD.test(line) === 1, `exactly one sweep clause: ${at}`);
        if (sw) {
          seen.swept += 1;
          const up = sw[2] === 'high';
          assert.strictEqual(sw[1], up ? 'above' : 'below', at);
          assert.strictEqual(sw[3], up ? 'below' : 'above', at);
          // Swept: traded strictly beyond that side, not the other; closed back strictly inside.
          assert.ok(up ? c.h > prev.h && !(c.l < prev.l) : c.l < prev.l && !(c.h > prev.h), at);
          assert.ok(up ? c.c < prev.h : c.c > prev.l, at);
          assert.ok(c.c > prev.l && c.c < prev.h, at);
        } else if (by) {
          seen.beyond += 1;
          const up = by[2] === 'high';
          assert.strictEqual(by[1], up ? 'above' : 'below', at);
          assert.strictEqual(by[3], up ? 'above' : 'below', at);
          assert.ok(up ? c.h > prev.h && !(c.l < prev.l) : c.l < prev.l && !(c.h > prev.h), at);
          const level = up ? prev.h : prev.l;
          if (up ? c.c > level : c.c < level) continue;
          // The one case the renderer can't make true: the level unknown (the entry frame) and the close exactly on it.
          assert.ok(!known && c.c === level, `closed ${by[3]} it, but the close is ${c.c} against ${level}: ${at}`);
          seen.atUnknown += 1;
        } else {
          seen.old += 1;
          // Today's words: both sides, or a close exactly on a previous extreme the renderer can name no side of.
          const onLevel = s.closedBeyond === 'high' ? c.c === prev.h : c.c === prev.l;
          assert.ok(s.side === 'both' || (!s.closedBack && (s.closedBeyond !== s.side || (known && onLevel))), `old words only for both sides or a close on the level: ${at}`);
        }
      }
    }
  }
  assert.ok(seen.swept > 0 && seen.beyond > 0 && seen.old > 0 && seen.atUnknown > 0, JSON.stringify(seen));
});

test('the new words on each side, as the owner named them', () => {
  const prev = { o: 101, h: 104, l: 98, c: 102 };
  assert.match(lineOf({ o: 101, h: 105, l: 99, c: 103 }, prev, true), /; swept above the previous 15m high, closed back below it\.$/);
  assert.match(lineOf({ o: 101, h: 103, l: 97, c: 100 }, prev, true), /; swept below the previous 15m low, closed back above it\.$/);
  assert.match(lineOf({ o: 101, h: 106, l: 99, c: 105 }, prev, false), /; traded above the previous 15m high, closed above it\.$/);
  assert.match(lineOf({ o: 101, h: 103, l: 96, c: 97 }, prev, true), /; traded below the previous 15m low, closed below it\.$/);
  // A gap beyond the previous high (no relation to it: its range never met it) closes strictly beyond: the new words.
  assert.match(lineOf({ o: 106, h: 107, l: 105, c: 106 }, prev, false), /; traded above the previous 15m high, closed above it\.$/);
  // Both sides: today's words.
  assert.match(lineOf({ o: 101, h: 105, l: 97, c: 104.5 }, prev, true), /; traded beyond the previous 15m high and low, closed above its high\.$/);
  assert.match(lineOf({ o: 101, h: 105, l: 97, c: 100 }, prev, true), /; swept the previous 15m high and low, closed back inside\.$/);
  // A close on the previous high, the level known: today's words (no side to name); a close on the other extreme too.
  assert.match(lineOf({ o: 101, h: 105, l: 99, c: 104 }, prev, true), /; traded beyond the previous 15m high, closed above its high\.$/);
  assert.match(lineOf({ o: 101, h: 105, l: 98, c: 98 }, prev, true), /; traded beyond the previous 15m high, closed below its low\.$/);
  assert.match(lineOf({ o: 101, h: 105, l: 98, c: 98 }, prev, false), /; traded beyond the previous 15m high, closed below its low\.$/);
});

test('the 4h sweep-only line names the side too', () => {
  const c = { t: '2026-06-15T14:00:00.000Z', closedAt: '2026-06-15T14:00:00.000Z', o: 1, h: 2, l: 0, c: 1, pattern: 'none', closeLocation: null, rangeAtr: null, volRatio: null, levels: {}, sweep: { of: 'previous 4h low', closedBack: true, closedBeyond: null } };
  const lines = B.candleLines({ candles: { '4h': c }, swingTargets: { above: [], below: [] } }, () => '10:00', undefined, '2026-06-15T18:30:00.000Z');
  assert.strictEqual(lines[0], '- 4h (closed 10:00); swept below the previous 4h low, closed back above it.');
});

test('every sweep line reads back to the sweep it says (new words), and the old words still read', () => {
  const cs = grid(4);
  let n = 0;
  for (const prev of cs) {
    for (const c of cs) {
      if (!CF.prevSweep(c, prev)) continue;
      for (const known of [true, false]) {
        const line = lineOf(c, prev, known);
        const x = P.briefingInputs(promptOf(line));
        assert.deepStrictEqual(x.candles[TF].sweep, sweepOf(c, prev), line);
        n += 1;
      }
    }
  }
  assert.ok(n > 100, String(n));
  const old = [
    ['; swept the previous 15m high, closed back inside', { of: 'previous 15m high', closedBack: true, closedBeyond: null }],
    ['; swept the previous 15m low, closed back inside', { of: 'previous 15m low', closedBack: true, closedBeyond: null }],
    ['; traded beyond the previous 15m high, closed above its high', { of: 'previous 15m high', closedBack: false, closedBeyond: 'high' }],
    ['; traded beyond the previous 15m low, closed below its low', { of: 'previous 15m low', closedBack: false, closedBeyond: 'low' }],
    ['; traded beyond the previous 15m high and low, closed below its low', { of: 'previous 15m high and low', closedBack: false, closedBeyond: 'low' }],
  ];
  for (const [text, sweep] of old) {
    const x = P.briefingInputs(promptOf(`- 15m (setup candle, closed 10:00): none${text}; rejected session POC (closed back above).`));
    assert.deepStrictEqual(x.candles[TF].sweep, sweep, text);
  }
  // A sweep-only 4h line in the new words.
  const h4 = P.briefingInputs(promptOf('- 4h (closed 10:00); swept above the previous 4h high, closed back below it.'));
  assert.deepStrictEqual(h4.candles['4h'], { closedAt: CLOSED, sweep: { of: 'previous 4h high', closedBack: true, closedBeyond: null } });
});

test('a touch that closed beyond a level names the close\'s side: above or below it, by the close against its price', () => {
  const line = (c, price) => {
    const cand = { closedAt: CLOSED, o: 100, h: 106, l: 99, c, pattern: 'none', closeLocation: null, rangeAtr: null, volRatio: null, sweep: null,
      levels: { 'overnight low': 'touched' }, reactions: { 'overnight low': 'breakout' },
      relations: price === undefined ? [] : [{ name: 'overnight low', price, rel: 'touched', dir: null }] };
    return B.candleLines({ candles: { [TF]: cand }, swingTargets: { above: [], below: [] } }, () => '10:00')[0];
  };
  // A candle that broke UP through a low: closed above it.
  assert.match(line(105, 101), /touched overnight low \(closed above it: breakout\)/);
  assert.match(line(99.5, 101), /touched overnight low \(closed below it: breakout\)/);
  // The close on the level, or no price: today's words.
  assert.match(line(101, 101), /touched overnight low \(closed beyond: breakout\)/);
  assert.match(line(105), /touched overnight low \(closed beyond: breakout\)/);
  assert.match(line(105, null), /touched overnight low \(closed beyond: breakout\)/);
});
