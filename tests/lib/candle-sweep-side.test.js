'use strict';

// The candle lines name the side of a candle's sweep of its previous candle, and of a touch that closed beyond a level
// (briefing.js sweepText, candleLines): "swept above the previous 15m high, closed back below it", "traded below the
// previous 3m low, closed below it", "traded above the previous 3m high, closed on it" (a close exactly on it),
// "touched overnight low (closed above it: breakout)". Every word is checked against the bar arithmetic
// (tests/fixtures/sweep-words.js) over every valid pair of candles on a small grid: with the previous candle's high and
// low in the sweep (candle-facts.js sweepField, today), with only the candle's relations listing them (a sweep recorded
// before they were carried), and with neither. The words read back (briefing-patch.js briefingInputs) to the same
// sweep, and so do the old words (old logs and prompts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const CF = require('../../scripts/lib/trading/candle-facts');
const B = require('../../scripts/lib/trading/briefing');
const P = require('../../scripts/lib/eval/briefing-patch');
const { sweepCheck } = require('../fixtures/sweep-words');
const { readBarsArg } = require('../../scripts/lib/backtest/data');
const { defaultRoundSteps } = require('../../scripts/lib/trading/round-numbers');

const TF = '15m';
const CLOSED = '2021-05-11T14:00:00.000Z';
const MODES = ['prices', 'relations', 'none'];

/** Every candle on the integer grid 0..n: l <= min(o, c), h >= max(o, c). */
function grid(n) {
  const out = [];
  for (let l = 0; l <= n; l += 1) for (let h = l; h <= n; h += 1) for (let o = l; o <= h; o += 1) for (let c = l; c <= h; c += 1) out.push({ o, h, l, c });
  return out;
}

/** The sweep as the briefing reads it back: no prices. */
const sweepOf = (c, prev) => {
  const s = CF.prevSweep(c, prev);
  return s ? { of: `previous ${TF} ${s.side === 'both' ? 'high and low' : s.side}`, closedBack: s.closedBack, closedBeyond: s.closedBeyond } : null;
};

/** The candle's summary line: `mode` 'prices' (the sweep carries the previous high and low), 'relations' (only the relations list them), 'none'. */
function lineOf(c, prev, mode) {
  const s = sweepOf(c, prev);
  const sweep = s && mode === 'prices' ? { ...s, prevHigh: prev.h, prevLow: prev.l } : s;
  const relations = mode === 'relations' ? [{ name: `previous ${TF} high`, price: prev.h, rel: 'touched', dir: null }, { name: `previous ${TF} low`, price: prev.l, rel: 'touched', dir: null }] : [];
  const cand = { closedAt: CLOSED, o: c.o, h: c.h, l: c.l, c: c.c, pattern: 'none', closeLocation: null, rangeAtr: null, volRatio: null, levels: {}, reactions: null, sweep, relations };
  return B.candleLines({ candles: { [TF]: cand }, swingTargets: { above: [], below: [] } }, () => '10:00')[0];
}

/** A briefing prompt holding one candle line, as briefing-patch.js reads it back. */
const promptOf = line => ['--- bar_briefing {"symbol":"MNQ"} as of 2021-05-11T14:03:00.000Z ---', 'Summary (MNQ 3m, 10:03 ET):', line, '',
  'Detail by timeframe:', '[m3] version m3@2021-05-11T14:03:00.000Z, valid until 10:06 ET', '  et: 10:03', '--- end of bar_briefing ---'].join('\n');

test('sweepField carries the previous candle\'s high and low', () => {
  const prev = { o: 100, h: 104, l: 98, c: 102 };
  const c = { o: 101, h: 105, l: 99, c: 104 };
  assert.deepStrictEqual(CF.sweepField(15, c, prev), { sweep: { of: 'previous 15m high', closedBack: false, closedBeyond: 'high', prevHigh: 104, prevLow: 98 } });
  assert.deepStrictEqual(CF.sweepField(15, { o: 101, h: 103, l: 99, c: 100 }, prev), { sweep: null });
  assert.deepStrictEqual(CF.sweepField(15, c, null), { sweep: null });
});

test('every word of a candle\'s sweep is true of the bars, on both sides, in every mode; only a sweep with no price may say "closed above it" on the level', () => {
  const cs = grid(4);
  const seen = Object.fromEntries(MODES.map(m => [m, {}]));
  for (const prev of cs) {
    for (const c of cs) {
      if (!CF.prevSweep(c, prev)) continue;
      for (const mode of MODES) {
        const line = lineOf(c, prev, mode);
        const r = sweepCheck(line, TF, c, prev, { exact: mode !== 'none' });
        assert.strictEqual(r.fault, null, `${mode} prev ${JSON.stringify(prev)} c ${JSON.stringify(c)}: ${r.fault}: ${line}`);
        assert.notStrictEqual(r.kind, 'legacy', line);
        assert.notStrictEqual(r.kind, 'none', line);
        seen[mode][r.kind] = (seen[mode][r.kind] || 0) + 1;
      }
    }
  }
  // Every shape is reached; with a price (in the sweep or the relations) the equalities all read "on".
  for (const k of ['swept', 'swept-both', 'beyond', 'on', 'on-other', 'beyond-both', 'on-both']) assert.ok(seen.prices[k] > 0 && seen.relations[k] > 0, `${k}: ${JSON.stringify(seen)}`);
  assert.deepStrictEqual(seen.prices, seen.relations);
  assert.ok(!seen.none.on && !seen.none['on-both'] && seen.none['on-other'] > 0, JSON.stringify(seen.none));
});

test('the words on each side, as the owner named them, and a close exactly on a previous extreme', () => {
  const prev = { o: 101, h: 104, l: 98, c: 102 };
  assert.match(lineOf({ o: 101, h: 105, l: 99, c: 103 }, prev, 'prices'), /; swept above the previous 15m high, closed back below it\.$/);
  assert.match(lineOf({ o: 101, h: 103, l: 97, c: 100 }, prev, 'prices'), /; swept below the previous 15m low, closed back above it\.$/);
  assert.match(lineOf({ o: 101, h: 106, l: 99, c: 105 }, prev, 'prices'), /; traded above the previous 15m high, closed above it\.$/);
  assert.match(lineOf({ o: 101, h: 103, l: 96, c: 97 }, prev, 'prices'), /; traded below the previous 15m low, closed below it\.$/);
  assert.match(lineOf({ o: 106, h: 107, l: 105, c: 106 }, prev, 'none'), /; traded above the previous 15m high, closed above it\.$/, 'a gap: strictly beyond');
  // On the level taken, the other extreme, or a both-sides extreme: "on".
  assert.match(lineOf({ o: 101, h: 105, l: 99, c: 104 }, prev, 'prices'), /; traded above the previous 15m high, closed on it\.$/);
  assert.match(lineOf({ o: 101, h: 103, l: 97, c: 98 }, prev, 'prices'), /; traded below the previous 15m low, closed on it\.$/);
  assert.match(lineOf({ o: 101, h: 105, l: 98, c: 98 }, prev, 'prices'), /; traded above the previous 15m high, closed on the previous 15m low\.$/);
  assert.match(lineOf({ o: 101, h: 104, l: 97, c: 104 }, prev, 'none'), /; traded below the previous 15m low, closed on the previous 15m high\.$/, 'provable: no price needed');
  assert.match(lineOf({ o: 101, h: 105, l: 97, c: 104 }, prev, 'prices'), /; traded beyond the previous 15m high and low, closed on its high\.$/);
  assert.match(lineOf({ o: 101, h: 105, l: 97, c: 98 }, prev, 'relations'), /; traded beyond the previous 15m high and low, closed on its low\.$/);
  // Both sides otherwise: today's words.
  assert.match(lineOf({ o: 101, h: 105, l: 97, c: 104.5 }, prev, 'prices'), /; traded beyond the previous 15m high and low, closed above its high\.$/);
  assert.match(lineOf({ o: 101, h: 105, l: 97, c: 100 }, prev, 'prices'), /; swept the previous 15m high and low, closed back inside\.$/);
  // No price at all (an old recording): the side is named, the equality can't be.
  assert.match(lineOf({ o: 101, h: 105, l: 99, c: 104 }, prev, 'none'), /; traded above the previous 15m high, closed above it\.$/);
  assert.match(lineOf({ o: 101, h: 105, l: 97, c: 104 }, prev, 'none'), /; traded beyond the previous 15m high and low, closed above its high\.$/);
});

test('a sweep its own prices contradict (a hand-edited or corrupt record) keeps today\'s words: no side is guessed', () => {
  const line = (sweep, c) => B.candleLines({ candles: { [TF]: { closedAt: CLOSED, o: 101, h: 105, l: 97, c, pattern: 'none', closeLocation: null, rangeAtr: null, volRatio: null, levels: {}, reactions: null, sweep } }, swingTargets: { above: [], below: [] } }, () => '10:00')[0];
  const of = 'previous 15m high';
  // Closed beyond the low, by the record, yet the close is above the previous low.
  assert.match(line({ of, closedBack: false, closedBeyond: 'low', prevHigh: 104, prevLow: 98 }, 100), /; traded beyond the previous 15m high, closed below its low\.$/);
  // Closed beyond the high, by the record, yet the close is under it.
  assert.match(line({ of, closedBack: false, closedBeyond: 'high', prevHigh: 104, prevLow: 98 }, 103), /; traded beyond the previous 15m high, closed above its high\.$/);
  // No side it closed beyond at all.
  const none = line({ of, closedBack: false, closedBeyond: null, prevHigh: 104, prevLow: 98 }, 104);
  assert.ok(!/null|undefined| on /.test(none), none);
  assert.match(none, /; traded beyond the previous 15m high, closed below its low\.$/);
  for (const c of [98, 104]) assert.match(line({ of, closedBack: false, closedBeyond: null, prevHigh: 104, prevLow: 98 }, c), /; traded beyond the previous 15m high, closed below its low\.$/, String(c));
});

test('the 4h sweep-only line names the side too', () => {
  const c = { t: '2026-06-15T14:00:00.000Z', closedAt: '2026-06-15T14:00:00.000Z', o: 1, h: 2, l: 0, c: 1, pattern: 'none', closeLocation: null, rangeAtr: null, volRatio: null, levels: {}, sweep: { of: 'previous 4h low', closedBack: true, closedBeyond: null } };
  const lines = B.candleLines({ candles: { '4h': c }, swingTargets: { above: [], below: [] } }, () => '10:00', undefined, '2026-06-15T18:30:00.000Z');
  assert.strictEqual(lines[0], '- 4h (closed 10:00); swept below the previous 4h low, closed back above it.');
});

test('every sweep line reads back to the sweep it says, in every mode, and the old words still read', () => {
  const cs = grid(4);
  let n = 0;
  for (const prev of cs) {
    for (const c of cs) {
      if (!CF.prevSweep(c, prev)) continue;
      for (const mode of MODES) {
        const line = lineOf(c, prev, mode);
        assert.deepStrictEqual(P.briefingInputs(promptOf(line)).candles[TF].sweep, sweepOf(c, prev), line);
        n += 1;
      }
    }
  }
  assert.ok(n > 100, String(n));
  const words = [
    ['; swept the previous 15m high, closed back inside', { of: 'previous 15m high', closedBack: true, closedBeyond: null }],
    ['; swept the previous 15m low, closed back inside', { of: 'previous 15m low', closedBack: true, closedBeyond: null }],
    ['; traded beyond the previous 15m high, closed above its high', { of: 'previous 15m high', closedBack: false, closedBeyond: 'high' }],
    ['; traded beyond the previous 15m low, closed below its low', { of: 'previous 15m low', closedBack: false, closedBeyond: 'low' }],
    ['; traded beyond the previous 15m high, closed below its low', { of: 'previous 15m high', closedBack: false, closedBeyond: 'low' }],
    ['; traded beyond the previous 15m high and low, closed below its low', { of: 'previous 15m high and low', closedBack: false, closedBeyond: 'low' }],
    ['; traded above the previous 15m high, closed on it', { of: 'previous 15m high', closedBack: false, closedBeyond: 'high' }],
    ['; traded below the previous 15m low, closed on it', { of: 'previous 15m low', closedBack: false, closedBeyond: 'low' }],
    ['; traded above the previous 15m high, closed on the previous 15m low', { of: 'previous 15m high', closedBack: false, closedBeyond: 'low' }],
    ['; traded beyond the previous 15m high and low, closed on its high', { of: 'previous 15m high and low', closedBack: false, closedBeyond: 'high' }],
  ];
  for (const [text, sweep] of words) {
    const x = P.briefingInputs(promptOf(`- 15m (setup candle, closed 10:00): none${text}; rejected session POC (closed back above).`));
    assert.deepStrictEqual(x.candles[TF].sweep, sweep, text);
  }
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

// The same words through the whole pipeline on real bars (buildBriefing, renderBriefing): each frame's sweep clause
// checked against its candle and the previous one as completedSeries builds them.
const MINUTES = { '3m': 3, '15m': 15, '1h': 60, '4h': 240 };

/** Every frame's sweep words in the rendered briefing of `bars` checked against the candles; counts per kind. */
function checkBriefing(bars, seen) {
  const brief = B.buildBriefing({ symbol: 'NQ', bars, minutes: 3, roundSteps: defaultRoundSteps() });
  const lines = B.renderBriefing(brief, { now: new Date(brief.closedAt) }).split('\n');
  for (const [tf, cand] of Object.entries(brief.sections.m3.data.candles)) {
    if (!cand || cand.unavailable || !(tf in MINUTES)) continue;
    const line = lines.find(l => l.startsWith(`- ${tf} (`));
    if (!line) continue; // an event frame's line out of its hour
    const s = CF.completedSeries(bars, MINUTES[tf], 3);
    const j = s.candles.findIndex(x => x.t === cand.t);
    if (j < 1) continue;
    const r = sweepCheck(line, tf, s.candles[j], s.candles[j - 1]);
    assert.strictEqual(r.fault, null, `${tf} ${cand.t}: ${r.fault}: ${line}`);
    seen[r.kind] = (seen[r.kind] || 0) + 1;
  }
}

test('real bars: every frame\'s sweep words are true of its candle and the previous one, exactly', () => {
  const bars = readBarsArg(path.join(__dirname, '..', 'fixtures', 'parity', 'NQ-3m.csv'));
  const seen = {};
  for (let i = 300; i < bars.length; i += 7) checkBriefing(bars.slice(0, i + 1), seen);
  assert.ok(seen.swept > 10 && seen.beyond > 10 && !seen.legacy, JSON.stringify(seen));
});

test('a close exactly on the previous high reads "closed on it" on every frame, the entry frame too', () => {
  // Quiet 3m bars from 100; then a 15m candle (five bars) trading to 103 and closing on 102, then the next 15m candle
  // trading to 104 and closing exactly on 103, its previous high; its last 3m bar trades above the bar before it and
  // closes exactly on that bar's high.
  const start = Date.parse('2026-06-16T13:30:00Z');
  const bars = [];
  const add = (o, h, l, c) => bars.push({ t: new Date(start + bars.length * 3 * 60000).toISOString(), o, h, l, c, v: 100 });
  for (let k = 0; k < 40; k += 1) add(100, 100.5, 99.5, 100);
  [[100, 101, 99.75, 100.75], [100.75, 102, 100.5, 101.75], [101.75, 103, 101.5, 102.5], [102.5, 102.75, 101.75, 102], [102, 102.5, 101.75, 102]].forEach(b => add(...b));
  [[102, 102.75, 101.75, 102.5], [102.5, 103.5, 102.25, 103.25], [103.25, 104, 102.75, 103], [103, 103, 102.5, 102.75], [102.75, 103.5, 102.5, 103]].forEach(b => add(...b));
  const brief = B.buildBriefing({ symbol: 'NQ', bars, minutes: 3, roundSteps: defaultRoundSteps() });
  const m = brief.sections.m3.data.candles;
  const lines = B.renderBriefing(brief, { now: new Date(brief.closedAt) }).split('\n');
  assert.deepStrictEqual([m['15m'].c, m['15m'].sweep], [103, { of: 'previous 15m high', closedBack: false, closedBeyond: 'high', prevHigh: 103, prevLow: 99.75 }]);
  assert.match(lines.find(l => l.startsWith('- 15m (')), /; traded above the previous 15m high, closed on it[.;]/);
  assert.deepStrictEqual([m['3m'].c, m['3m'].sweep], [103, { of: 'previous 3m high', closedBack: false, closedBeyond: 'high', prevHigh: 103, prevLow: 102.5 }]);
  assert.match(lines.find(l => l.startsWith('- 3m (')), /; traded above the previous 3m high, closed on it[.;]/);
  const seen = {};
  checkBriefing(bars, seen);
  assert.strictEqual(seen.on, 2, JSON.stringify(seen));
});
