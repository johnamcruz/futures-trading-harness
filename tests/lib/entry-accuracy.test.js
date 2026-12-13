'use strict';

// Entry accuracy (scripts/lib/replay/entry-accuracy.js): the level a plan cited, the first touch, the reaction's extreme,
// the R left, the LATE flag, and the run's aggregates. Post-run analysis only, on hand-built bars (MNQ, tick 0.25).

const test = require('node:test');
const assert = require('node:assert');
const EA = require('../../scripts/lib/replay/entry-accuracy');

const MIN = 60000;
const T0 = Date.parse('2026-04-23T13:30:00Z'); // 09:30 ET
const SESSION = '09:30-12:00@America/New_York';
// The logic's own parameters (a shorter T than config's 600 s keeps the bars few); the config's are checked apart.
const PARAMS = { withinTicks: 8, leftR: 2, touchTicks: 0, late: { ticks: 8, seconds: 180, awayTicks: 16 }, crowded: { roomR: 2 } };
/** One-minute bars from [low, high] pairs, from 09:30 ET. */
const bars = ranges => ranges.map(([l, h], i) => ({ t: new Date(T0 + i * MIN).toISOString(), o: l, h, l, c: h }));
const at = (step, kind, extra) => ({ step, kind, form: '', ...extra });
const record = (reads, plan = {}) => ({ id: 'r1', bar: new Date(T0).toISOString(), reads, plan: { tick: 0.25, ...plan } });

test('entry accuracy: the frozen config is the module\'s PARAMS', () => {
  const cfg = require('../../scripts/lib/tunables').replay().entryAccuracy;
  assert.deepStrictEqual(EA.PARAMS, cfg);
  // The rulings: K 8 ticks, T 600 s (a stale reaction), a new episode after 16 ticks away, crowded under 2R.
  assert.deepStrictEqual([cfg.late.ticks, cfg.late.seconds, cfg.late.awayTicks, cfg.crowded.roomR], [8, 600, 16, 2]);
  assert.ok(Object.isFrozen(EA.PARAMS.late));
});

test('entry accuracy: citedLevel takes the location "at" price first, then a setup level read, never the stop or the level in the way', () => {
  const at1 = at('location', 'at', { form: 'at day low', value: 21490.5 });
  const rel = at('setup', 'relation', { form: '15m rejected 15m swing low 21480 up', value: 'rejected up' });
  const stop = at('stop', 'stop', { form: 'stop 15m low 21470', value: 21470 });
  assert.deepStrictEqual(EA.citedLevel(record([stop, rel, at1])), { price: 21490.5, source: 'location:at:value' });
  assert.deepStrictEqual(EA.citedLevel(record([stop, rel])), { price: 21480, source: 'setup:relation:form' });
  // A candle relation naming its level only in its fact (a gap edge): that fact's one price; two prices: none.
  const fvg = at('setup', 'relation', { form: '15m rejected 15m fvg high up', value: 'rejected up', fact: 'the 15m candle rejected up 15m fvg high 21485.25' });
  assert.deepStrictEqual(EA.citedLevel(record([fvg])), { price: 21485.25, source: 'setup:relation:fact' });
  assert.strictEqual(EA.citedLevel(record([{ ...fvg, fact: 'between 21480 and 21490' }])), null);
  // A timeframe or a ratio is never a price; a momentum plan cites no level; the stop and the way are never one.
  const mom = at('entry', 'momentum', { form: '3m momentum up', value: '3.47 ATR, 3.72x, top' });
  assert.strictEqual(EA.citedLevel(record([mom, stop], { inTheWay: { name: 'day high', price: 21530 } })), null);
  assert.strictEqual(EA.citedLevel(null), null);
});

test('entry accuracy: firstTouch is the first bar in the window holding the level, within the tolerance', () => {
  const b = bars([[21500, 21510], [21495, 21505], [21489, 21499], [21485, 21495]]);
  assert.strictEqual(EA.firstTouch(b, { level: 21490, fromMs: T0, toMs: T0 + 3 * MIN }).at, b[2].t);
  assert.strictEqual(EA.firstTouch(b, { level: 21490, fromMs: T0, toMs: T0 + MIN }), null, 'not by the window\'s end');
  assert.strictEqual(EA.firstTouch(b, { level: 21494, fromMs: T0 + 3 * MIN, toMs: T0 + 3 * MIN }).at, b[3].t, 'never before the window');
  assert.strictEqual(EA.firstTouch(b, { level: 21494, fromMs: T0, toMs: T0 + MIN, tolerance: 1 }).at, b[1].t);
  assert.strictEqual(EA.firstTouch(b, { level: null, fromMs: T0, toMs: Infinity }), null);
});

test('entry accuracy: a long filled 6 ticks above the support it cited, 4 minutes after the first touch: late on time, not on price', () => {
  // Price falls to the level 21490 at bar 2 (09:32), turns at 21488 (bar 3), the long fills at 21491.5 inside bar 6 (09:36:02).
  const b = bars([[21500, 21510], [21495, 21505], [21489, 21499], [21488, 21493], [21489, 21494], [21490, 21495], [21491, 21496], [21494, 21512], [21505, 21515]]);
  const rec = record([at('location', 'at', { form: 'at day low', value: 21490 })], { inTheWay: { name: 'day high', price: 21530 } });
  const fillMs = T0 + 6 * MIN + 2000;
  const a = EA.entryAccuracy({ side: 'long', fill: 21491.5, fillMs, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, sessionEndMs: T0 + 150 * MIN, mfeR: 2.3, params: PARAMS });
  assert.deepStrictEqual(a.level, { price: 21490, source: 'location:at:value' });
  assert.deepStrictEqual([a.levelTicks, a.levelR], [6, 0.15], 'positive: past the level the trade\'s way');
  // One episode (price never left by more than 16 ticks, 4 points): it began at the session's first touch.
  assert.deepStrictEqual([a.touchAt, a.episodeAt, a.secondsFromEpisode, a.secondsFromTouch, a.secondsFromLastTouch, a.resolutionSeconds], [b[2].t, b[2].t, 242, 242, 62, 60], 'the latest touch: bar 5 (09:35)');
  // The reaction's extreme: the lowest low from the episode's start through the exit's bar (21488, bar 3), before the fill's bar.
  assert.deepStrictEqual([a.extreme, a.extremeWhen, a.extremeTicks, a.extremeR], [21488, 'before', 14, 0.35]);
  // Left: as managed (the round trip's mfeR), and to the stop on the bars after the fill's (best high 21515: 2.35R).
  assert.deepStrictEqual([a.leftR, a.leftToStopR, a.roomR, a.roomLevel, a.crowded], [2.3, 2.35, 3.85, 'day high', false]);
  assert.deepStrictEqual([a.late, a.lateWhy], [true, ['after-touch']]);
});

test('entry accuracy: the extreme is the reaction\'s by the fill, never the trade\'s later adverse move (that is adverseR)', () => {
  // Support 21490: the push makes 21488 (bar 1), the long fills at 21492 in bar 2; afterwards price dips to 21484 (bar 3).
  const b = bars([[21489, 21495], [21488, 21493], [21490, 21494], [21484, 21491], [21486, 21500]]);
  const rec = record([at('location', 'at', { value: 21490 })]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21492, fillMs: T0 + 2 * MIN + 5000, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, mfeR: 0.8, maeR: 0.8, params: PARAMS });
  assert.deepStrictEqual([a.extreme, a.extremeWhen, a.extremeTicks, a.extremeR, a.adverseR], [21488, 'before', 16, 0.4, 0.8]);
});

test('entry accuracy: a short is signed its own way; a fill better than the level is negative; the stop ends the room to the stop', () => {
  // Resistance 21510; the short fills at 21511 (4 ticks better than the level, above it) in bar 1, the first touch.
  const b = bars([[21500, 21508], [21505, 21512], [21495, 21509], [21490, 21500], [21499, 21522], [21480, 21490]]);
  const rec = record([at('setup', 'relation', { form: '1m rejected 21510 down' })], { inTheWay: { name: 'day low', price: 21500 } });
  const a = EA.entryAccuracy({ side: 'short', fill: 21511, fillMs: T0 + MIN + 30000, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, sessionEndMs: T0 + 150 * MIN, mfeR: null, params: PARAMS });
  assert.deepStrictEqual([a.levelTicks, a.levelR, a.secondsFromTouch], [-4, -0.1, 30]);
  // Open: the extreme runs to the fill's bar only: 21512, in it.
  assert.deepStrictEqual([a.extreme, a.extremeWhen, a.extremeTicks], [21512, 'fill bar', 4]);
  // To the stop (21521): bars 2, 3 reach 21490 (2.1R), bar 4 takes the stop; bar 5's 21480 is never counted.
  assert.deepStrictEqual([a.leftR, a.leftToStopR], [null, 2.1]);
  // Room to the day low 21500: 1.1R, under 2R: CROWDED, its own flag; on time (4 ticks better, 30 s in): not LATE.
  assert.deepStrictEqual([a.roomR, a.roomLevel, a.crowded, a.late, a.lateWhy], [1.1, 'day low', true, false, []]);
});

test('entry accuracy: no level cited is unmeasured (late null), never on time; no room named is not crowded (null); the extreme from the plan\'s bar', () => {
  const b = bars([[21500, 21510], [21495, 21505], [21499, 21515]]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21500, fillMs: T0 + 2 * MIN, riskPts: 8, tick: 0.25, record: record([at('entry', 'momentum', { form: '3m momentum up' })]), bars: b, stepMs: MIN, sessionStartMs: T0, mfeR: 0.5, params: PARAMS });
  assert.deepStrictEqual([a.level, a.levelTicks, a.touchAt, a.secondsFromEpisode, a.roomR, a.late, a.lateWhy, a.crowded], [null, null, null, null, null, null, [], null]);
  assert.deepStrictEqual([a.extreme, a.extremeWhen, a.extremeTicks], [21495, 'before', 20]);
  // The fill's own bar is never read for the room to the stop (its high may have come before the fill): no bar after it.
  assert.strictEqual(a.leftToStopR, null);
  // A level the fill came before (a resting order ahead of the touch): no touch, priced only.
  const ahead = EA.entryAccuracy({ side: 'long', fill: 21494, fillMs: T0 + MIN + 1000, riskPts: 8, tick: 0.25, record: record([at('location', 'at', { value: 21480 })]), bars: b, stepMs: MIN, sessionStartMs: T0, params: PARAMS });
  assert.deepStrictEqual([ahead.levelTicks, ahead.touchAt, ahead.secondsFromEpisode, ahead.late, ahead.lateWhy], [56, null, null, true, ['past-level']]);
});

test('entry accuracy: the thresholds are strict (> ticks, > seconds, < room): exactly at each is on time and not crowded', () => {
  const b = bars([[21490, 21492], [21491, 21493], [21491, 21494], [21492, 21495]]);
  const rec = record([at('location', 'at', { value: 21490 })], { inTheWay: { name: 'x', price: 21512 } });
  const a = EA.entryAccuracy({ side: 'long', fill: 21492, fillMs: T0 + 3 * MIN, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, params: PARAMS });
  assert.deepStrictEqual([a.levelTicks, a.secondsFromEpisode, a.roomR, a.late, a.crowded], [8, 180, 2, false, false]);
  const b2 = EA.entryAccuracy({ side: 'long', fill: 21492.25, fillMs: T0 + 3 * MIN + 1000, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, params: PARAMS });
  assert.deepStrictEqual([b2.late, b2.lateWhy, b2.crowded], [true, ['past-level', 'after-touch'], true]);
});

test('entry accuracy: a new touch episode starts when price comes back after being away more than awayTicks; the lag runs from it', () => {
  // VWAP 21490: touched at 09:30, away (bar 2 wholly 5+ points above, past 16 ticks), back at bar 4; filled in bar 5.
  const b = bars([[21486, 21494], [21489, 21493], [21495.25, 21500], [21492, 21499], [21488, 21495], [21490, 21496]]);
  const rec = record([at('location', 'at', { form: 'at vwap', value: 21490 })]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21491, fillMs: T0 + 5 * MIN + 10000, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, params: PARAMS });
  assert.deepStrictEqual([a.touchAt, a.episodeAt, a.secondsFromTouch, a.secondsFromEpisode, a.secondsFromLastTouch], [b[0].t, b[4].t, 310, 70, 10]);
  assert.deepStrictEqual([a.late, a.lateWhy], [false, []], 'on time from the current episode, though 5 minutes after the first touch');
  // The reaction's extreme from the episode's start: 21488 (bar 4), never the first episode's 21486.
  assert.deepStrictEqual([a.extreme, a.extremeWhen], [21488, 'before']);
  // Away by no more than awayTicks (bar 2 only 4 points above with a wider threshold) is the same episode.
  const wide = EA.entryAccuracy({ side: 'long', fill: 21491, fillMs: T0 + 5 * MIN + 10000, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, params: { ...PARAMS, late: { ...PARAMS.late, awayTicks: 40 } } });
  assert.deepStrictEqual([wide.episodeAt, wide.secondsFromEpisode, wide.lateWhy], [b[0].t, 310, ['after-touch']]);
  assert.deepStrictEqual(EA.episodeStart(b, { level: 21490, fromMs: T0, toMs: T0 + 3 * MIN, away: 4 }).at, b[0].t, 'not back yet by bar 3');
  assert.strictEqual(EA.episodeStart(b, { level: null, fromMs: T0, toMs: Infinity, away: 4 }), null);
});

test('entry accuracy: a touch before the session window is not this session\'s first touch', () => {
  const b = bars([[21485, 21495], [21500, 21505], [21489, 21499], [21495, 21500]]);
  const rec = record([at('location', 'at', { value: 21490 })]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21496, fillMs: T0 + 3 * MIN + 5000, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0 + MIN, params: PARAMS });
  assert.deepStrictEqual([a.touchAt, a.episodeAt, a.secondsFromTouch, a.secondsFromEpisode], [b[2].t, b[2].t, 65, 65]);
});

test('entry accuracy: sessionBounds gives the window holding a moment, else the last one that ended before it', () => {
  const bounds = EA.sessionBounds(SESSION);
  const end = T0 + 150 * MIN;
  assert.deepStrictEqual(bounds(T0 + 37 * MIN + 1234), { start: T0, end });
  assert.deepStrictEqual(bounds(end + 30 * MIN), { start: T0, end });
  assert.deepStrictEqual(EA.sessionBounds('')(T0), { start: null, end: null });
});

test('entry accuracy: summarize gives medians, the share within N ticks, the share with 2R left, LATE by why, CROWDED by the level in the way', () => {
  const e = (levelTicks, secs, leftR, leftToStopR, late, lateWhy, roomR, roomLevel) => ({ levelTicks, levelR: levelTicks === null ? null : levelTicks / 40, secondsFromEpisode: secs, secondsFromTouch: secs === null ? null : secs * 2, secondsFromLastTouch: secs === null ? null : 0, extremeTicks: 20, extremeR: 0.5, extremeWhen: 'before', adverseR: leftR === null ? null : 0.3, leftR, leftToStopR, roomR, roomLevel, crowded: roomR === null ? null : roomR < 2, resolutionSeconds: 60, late, lateWhy });
  const list = [
    e(-4, 30, 2.5, 3, false, [], 3, 'day high'), e(6, 240, 1, 0.5, true, ['after-touch'], 0.5, 'session POC'),
    e(20, 900, 2, 2, true, ['past-level', 'after-touch'], 0.2, 'session POC'), e(null, null, 0.2, 0.1, null, [], 1, null), e(null, null, null, null, null, [], null, null),
  ];
  const s = EA.summarize(list, PARAMS);
  assert.deepStrictEqual([s.entries, s.cited, s.touched, s.resolutionSeconds], [5, 3, 3, [60]]);
  assert.deepStrictEqual([s.levelTicks, s.levelTicksAbs, s.secondsFromEpisode, s.secondsFromTouch, s.secondsFromLastTouch, s.extremeR, s.adverseR], [6, 6, 240, 480, 0, 0.5, 0.3]);
  assert.deepStrictEqual(s.withinTicks, { ticks: 8, n: 2, of: 3, share: 0.67 });
  assert.deepStrictEqual(s.leftR, { mark: 2, median: 1.5, n: 4, atLeast: 2, share: 0.5 });
  assert.deepStrictEqual(s.leftToStopR, { mark: 2, median: 1.25, n: 4, atLeast: 2, share: 0.5 });
  assert.deepStrictEqual(s.late, { ticks: 8, seconds: 180, awayTicks: 16, n: 2, of: 3, share: 0.67, why: { 'after-touch': 2, 'past-level': 1 } });
  assert.deepStrictEqual(s.crowded, { roomR: 2, median: 0.75, n: 3, of: 4, share: 0.75, byLevel: { 'session POC': 2, unnamed: 1 } });
  const lines = EA.reportLines(s);
  assert.match(lines[0], /^Entry accuracy: 5 filled entries, 3 citing a priced level, 3 after a touch \(bars of 60 s\)$/);
  assert.ok(lines.includes('  LATE (> 8 ticks past the level, or > 180 s after the touch episode\'s start): 2 of 3 (67%): after-touch 2, past-level 1'), lines.join('\n'));
  assert.ok(lines.includes('  CROWDED (< 2R to the plan\'s first level in the way, at entry): 3 of 4 (75%), median room 0.75R: session POC 2, unnamed 1'), lines.join('\n'));
  assert.deepStrictEqual(EA.reportLines(EA.summarize([], PARAMS)), []);
});
