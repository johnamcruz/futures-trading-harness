'use strict';

// Entry accuracy (scripts/lib/replay/entry-accuracy.js): the level a plan cited, the first touch, the reaction's extreme,
// the R left, the LATE flag, and the run's aggregates. Post-run analysis only, on hand-built bars (MNQ, tick 0.25).

const test = require('node:test');
const assert = require('node:assert');
const EA = require('../../scripts/lib/replay/entry-accuracy');

const MIN = 60000;
const T0 = Date.parse('2026-04-23T13:30:00Z'); // 09:30 ET
const SESSION = '09:30-12:00@America/New_York';
// The logic's own parameters; the config's are checked apart.
const PARAMS = { withinTicks: 8, leftR: 2, touchTicks: 0, late: { ticks: 8, awayTicks: 16 }, crowded: { roomR: 2 } };
/** One-minute bars from [low, high] pairs, from 09:30 ET. */
const bars = ranges => ranges.map(([l, h], i) => ({ t: new Date(T0 + i * MIN).toISOString(), o: l, h, l, c: h }));
const at = (step, kind, extra) => ({ step, kind, form: '', check: true, ...extra });
const record = (reads, plan = {}) => ({ id: 'r1', bar: new Date(T0).toISOString(), reads, plan: { tick: 0.25, ...plan } });

test('entry accuracy: the frozen config is the module\'s PARAMS', () => {
  const cfg = require('../../scripts/lib/tunables').replay().entryAccuracy;
  assert.deepStrictEqual(EA.PARAMS, cfg);
  // The rulings: K 8 ticks, a new episode after 16 ticks away, crowded under 2R. LATE is distance only (round 3): no time
  // limit in the config, none pinned.
  assert.deepStrictEqual([cfg.late.ticks, cfg.late.awayTicks, cfg.crowded.roomR], [8, 16, 2]);
  assert.ok(!('seconds' in cfg.late));
  assert.ok(!('entryAccuracy.late.seconds' in require('../../scripts/lib/tunables').PINS.replay));
  assert.ok(Object.isFrozen(EA.PARAMS.late));
});

test('entry accuracy: the touch tolerance is pinned exactly like the LATE thresholds (a wider touch is refused on load)', () => {
  const T = require('../../scripts/lib/tunables');
  const C = require('../../scripts/lib/config-files');
  assert.strictEqual(T.SPECS.replay.tightenOnly['entryAccuracy.touchTicks'], 'exact');
  assert.strictEqual(T.PINS.replay['entryAccuracy.touchTicks'], 0);
  const cfg = JSON.parse(JSON.stringify(require('../../config/replay.json')));
  cfg.entryAccuracy.touchTicks = 1;
  assert.strictEqual(C.loosened(T.SPECS.replay, T.PINS.replay, cfg).length, 1);
});

test('entry accuracy: citedLevel takes the location "at" price first, then a setup level read, never the stop or the level in the way', () => {
  const at1 = at('location', 'at', { form: 'at day low', value: 21490.5, matched: 21490.5 });
  const rel = at('setup', 'relation', { form: '15m rejected 15m swing low 21480 up', value: 'rejected up' });
  const stop = at('stop', 'stop', { form: 'stop 15m low 21470', value: 21470 });
  assert.deepStrictEqual(EA.citedLevel(record([stop, rel, at1])), { price: 21490.5, source: 'location:at:matched' });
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

test('entry accuracy: a long filled 6 ticks above the support it cited, 4 minutes after the first touch: on time (LATE is distance only)', () => {
  // Price falls to the level 21490 at bar 2 (09:32), turns at 21488 (bar 3), the long fills at 21491.5 inside bar 6 (09:36:02).
  const b = bars([[21500, 21510], [21495, 21505], [21489, 21499], [21488, 21493], [21489, 21494], [21490, 21495], [21491, 21496], [21494, 21512], [21505, 21515]]);
  const rec = record([at('location', 'at', { form: 'at day low', value: 21490, matched: 21490 })], { inTheWay: { name: 'day high', price: 21530 } });
  const fillMs = T0 + 6 * MIN + 2000;
  const a = EA.entryAccuracy({ side: 'long', fill: 21491.5, fillMs, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, sessionEndMs: T0 + 150 * MIN, mfeR: 2.3, params: PARAMS });
  assert.deepStrictEqual(a.level, { price: 21490, source: 'location:at:matched' });
  assert.deepStrictEqual([a.levelTicks, a.levelR], [6, 0.15], 'positive: past the level the trade\'s way');
  // One episode (price never left by more than 16 ticks, 4 points): it began at the session's first touch.
  assert.deepStrictEqual([a.touchAt, a.episodeAt, a.secondsFromEpisode, a.secondsFromTouch, a.secondsFromLastTouch, a.resolutionSeconds], [b[2].t, b[2].t, 182, 182, 2, 60], 'timed from the touch bars\' closes (09:33; the latest, bar 5, 09:36)');
  // The reaction's extreme: the lowest low from the episode's start through the exit's bar (21488, bar 3), before the fill's bar.
  assert.deepStrictEqual([a.extreme, a.extremeWhen, a.extremeTicks, a.extremeR], [21488, 'before', 14, 0.35]);
  // Left: as managed (the round trip's mfeR), and to the stop on the bars after the fill's (best high 21515: 2.35R).
  assert.deepStrictEqual([a.leftR, a.leftToStopR, a.roomR, a.roomLevel, a.crowded], [2.3, 2.35, 3.85, 'day high', false]);
  assert.deepStrictEqual([a.late, a.lateWhy], [false, []]);
  // The replay's boundary stamp (09:36:00, the 09:35 bar's close): the bars by the 09:35 one only; the room from 09:36.
  const e = EA.entryAccuracy({ side: 'long', fill: 21491.5, fillMs: T0 + 6 * MIN, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, sessionEndMs: T0 + 150 * MIN, mfeR: 2.3, params: PARAMS });
  assert.deepStrictEqual([e.touchAt, e.episodeAt, e.secondsFromEpisode, e.secondsFromLastTouch, e.late], [b[2].t, b[2].t, 180, 0, false]);
  assert.deepStrictEqual([e.extreme, e.extremeWhen, e.extremeTicks, e.leftToStopR], [21488, 'before', 14, 2.35]);
});

test('entry accuracy: the extreme is the reaction\'s by the fill, never the trade\'s later adverse move (that is adverseR)', () => {
  // Support 21490: the push makes 21488 (bar 1), the long fills at 21492 in bar 2; afterwards price dips to 21484 (bar 3).
  const b = bars([[21489, 21495], [21488, 21493], [21490, 21494], [21484, 21491], [21486, 21500]]);
  const rec = record([at('location', 'at', { value: 21490, matched: 21490 })]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21492, fillMs: T0 + 2 * MIN + 5000, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, mfeR: 0.8, maeR: 0.8, params: PARAMS });
  assert.deepStrictEqual([a.extreme, a.extremeWhen, a.extremeTicks, a.extremeR, a.adverseR], [21488, 'before', 16, 0.4, 0.8]);
  // The confirmation lag: from the extreme's bar (09:31) to the fill (09:32:05).
  assert.strictEqual(a.secondsFromExtreme, 65);
  // Stamped at 09:33:00 (the 09:32 bar's close): the 09:33 dip to 21484 opens at the fill, after it: never the extreme.
  const e = EA.entryAccuracy({ side: 'long', fill: 21492, fillMs: T0 + 3 * MIN, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, mfeR: 0.8, maeR: 0.8, params: PARAMS });
  assert.deepStrictEqual([e.extreme, e.extremeWhen, e.extremeTicks], [21488, 'before', 16]);
});

test('entry accuracy: a short is signed its own way; a fill better than the level is negative; the stop ends the room to the stop', () => {
  // Resistance 21510; the short fills at 21511 (4 ticks better than the level, above it) in bar 1, the first touch.
  const b = bars([[21500, 21508], [21505, 21512], [21495, 21509], [21490, 21500], [21499, 21522], [21480, 21490]]);
  const rec = record([at('setup', 'relation', { form: '1m rejected 21510 down' })], { inTheWay: { name: 'day low', price: 21500 } });
  const a = EA.entryAccuracy({ side: 'short', fill: 21511, fillMs: T0 + MIN + 30000, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, sessionEndMs: T0 + 150 * MIN, mfeR: null, params: PARAMS });
  assert.deepStrictEqual([a.levelTicks, a.levelR, a.secondsFromTouch], [-4, -0.1, 0], 'touched in the fill\'s own bar: by its close, after the fill (0)');
  // Open: the extreme runs to the fill's bar only, as far as is knowable by the fill (its open 21505 to the fill 21511):
  // the bar's 21512 may have printed after it.
  assert.deepStrictEqual([a.extreme, a.extremeWhen, a.extremeTicks], [21511, 'fill bar', 0]);
  // To the stop (21521): bars 2, 3 reach 21490 (2.1R), bar 4 takes the stop; bar 5's 21480 is never counted.
  assert.deepStrictEqual([a.leftR, a.leftToStopR], [null, 2.1]);
  // Room to the day low 21500: 1.1R, under 2R: CROWDED, its own flag; on time (4 ticks better, 30 s in): not LATE.
  assert.deepStrictEqual([a.roomR, a.roomLevel, a.crowded, a.late, a.lateWhy], [1.1, 'day low', true, false, []]);
  // Stamped at 09:32:00 (the 09:31 bar's close): the 09:31 bar is before it whole, the room runs from the 09:32 bar.
  const e = EA.entryAccuracy({ side: 'short', fill: 21511, fillMs: T0 + 2 * MIN, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, sessionEndMs: T0 + 150 * MIN, params: PARAMS });
  assert.deepStrictEqual([e.touchAt, e.extreme, e.extremeWhen, e.leftToStopR], [b[1].t, 21512, 'before', 2.1]);
});

test('entry accuracy: no level cited is unmeasured (late null), never on time; no room named is not crowded (null); the extreme from the plan\'s bar', () => {
  const b = bars([[21500, 21510], [21495, 21505], [21499, 21515]]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21500, fillMs: T0 + 2 * MIN, riskPts: 8, tick: 0.25, record: record([at('entry', 'momentum', { form: '3m momentum up' })]), bars: b, stepMs: MIN, sessionStartMs: T0, mfeR: 0.5, params: PARAMS });
  assert.deepStrictEqual([a.level, a.levelTicks, a.touchAt, a.secondsFromEpisode, a.roomR, a.late, a.lateWhy, a.crowded], [null, null, null, null, null, null, [], null]);
  assert.deepStrictEqual([a.extreme, a.extremeWhen, a.extremeTicks], [21495, 'before', 20]);
  // Filled at 09:32:00, the 09:32 bar's open: that bar is after the fill, never its own. The room to the stop starts there
  // (its high 21515: 15 points on an 8-point stop) and the extreme stops before it.
  assert.strictEqual(a.leftToStopR, 1.88);
  // Filled inside the 09:32 bar (09:32:30): that bar is the fill's, never read for the room (its high may have come first).
  const inBar = EA.entryAccuracy({ side: 'long', fill: 21500, fillMs: T0 + 2 * MIN + 30000, riskPts: 8, tick: 0.25, record: record([at('entry', 'momentum', { form: '3m momentum up' })]), bars: b, stepMs: MIN, sessionStartMs: T0, params: PARAMS });
  assert.deepStrictEqual([inBar.extreme, inBar.extremeWhen, inBar.leftToStopR], [21495, 'before', null]);
  // A level the fill came before (a resting order ahead of the touch): no touch, priced only.
  const ahead = EA.entryAccuracy({ side: 'long', fill: 21494, fillMs: T0 + MIN + 1000, riskPts: 8, tick: 0.25, record: record([at('location', 'at', { value: 21480, matched: 21480 })]), bars: b, stepMs: MIN, sessionStartMs: T0, params: PARAMS });
  assert.deepStrictEqual([ahead.levelTicks, ahead.touchAt, ahead.secondsFromEpisode, ahead.late, ahead.lateWhy], [56, null, null, true, ['past-level']]);
});

test('entry accuracy: the thresholds are strict (> ticks, < room): exactly at each is on time and not crowded', () => {
  const b = bars([[21490, 21492], [21491, 21493], [21491, 21494], [21492, 21495]]);
  const rec = record([at('location', 'at', { value: 21490, matched: 21490 })], { inTheWay: { name: 'x', price: 21512 } });
  const a = EA.entryAccuracy({ side: 'long', fill: 21492, fillMs: T0 + 4 * MIN, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, params: PARAMS });
  assert.deepStrictEqual([a.levelTicks, a.secondsFromEpisode, a.roomR, a.late, a.crowded], [8, 180, 2, false, false]);
  const b2 = EA.entryAccuracy({ side: 'long', fill: 21492.25, fillMs: T0 + 4 * MIN + 1000, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, params: PARAMS });
  assert.deepStrictEqual([b2.late, b2.lateWhy, b2.crowded], [true, ['past-level'], true]);
});

test('entry accuracy: a new touch episode starts when price comes back after being away more than awayTicks; the lag runs from it', () => {
  // VWAP 21490: touched at 09:30, away (bar 2 wholly 5+ points above, past 16 ticks), back at bar 4; filled in bar 5.
  const b = bars([[21486, 21494], [21489, 21493], [21495.25, 21500], [21492, 21499], [21488, 21495], [21490, 21496]]);
  const rec = record([at('location', 'at', { form: 'at vwap', value: 21490, matched: 21490 })]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21491, fillMs: T0 + 5 * MIN + 10000, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, params: PARAMS });
  assert.deepStrictEqual([a.touchAt, a.episodeAt, a.secondsFromTouch, a.secondsFromEpisode, a.secondsFromLastTouch], [b[0].t, b[4].t, 250, 10, 0]);
  assert.deepStrictEqual([a.late, a.lateWhy], [false, []], 'on time from the current episode, though 5 minutes after the first touch');
  // The reaction's extreme from the episode's start: 21488 (bar 4), never the first episode's 21486.
  assert.deepStrictEqual([a.extreme, a.extremeWhen], [21488, 'before']);
  // Away by no more than awayTicks (bar 2 only 4 points above with a wider threshold) is the same episode.
  const wide = EA.entryAccuracy({ side: 'long', fill: 21491, fillMs: T0 + 5 * MIN + 10000, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, params: { ...PARAMS, late: { ...PARAMS.late, awayTicks: 40 } } });
  assert.deepStrictEqual([wide.episodeAt, wide.secondsFromEpisode, wide.lateWhy], [b[0].t, 250, []]);
  assert.deepStrictEqual(EA.episodeStart(b, { level: 21490, fromMs: T0, toMs: T0 + 3 * MIN, away: 4 }).at, b[0].t, 'not back yet by bar 3');
  assert.strictEqual(EA.episodeStart(b, { level: null, fromMs: T0, toMs: Infinity, away: 4 }), null);
  // Stamped at 09:35:00 (the 09:34 bar's close): the latest touch the fill saw is the 09:34 bar, never the 09:35 one after it.
  const e = EA.entryAccuracy({ side: 'long', fill: 21491, fillMs: T0 + 5 * MIN, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, params: PARAMS });
  assert.deepStrictEqual([e.episodeAt, e.secondsFromTouch, e.secondsFromEpisode, e.secondsFromLastTouch, e.extreme, e.extremeWhen], [b[4].t, 240, 0, 0, 21488, 'before']);
});

test('entry accuracy: a touch before the session window is not this session\'s first touch', () => {
  const b = bars([[21485, 21495], [21500, 21505], [21489, 21499], [21495, 21500]]);
  const rec = record([at('location', 'at', { value: 21490, matched: 21490 })]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21496, fillMs: T0 + 3 * MIN + 5000, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0 + MIN, params: PARAMS });
  assert.deepStrictEqual([a.touchAt, a.episodeAt, a.secondsFromTouch, a.secondsFromEpisode], [b[2].t, b[2].t, 5, 5]);
  // Stamped at 09:33:00 (the 09:32 bar's close).
  const e = EA.entryAccuracy({ side: 'long', fill: 21496, fillMs: T0 + 3 * MIN, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0 + MIN, params: PARAMS });
  assert.deepStrictEqual([e.touchAt, e.episodeAt, e.secondsFromTouch, e.secondsFromEpisode], [b[2].t, b[2].t, 0, 0]);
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
    e(-4, 30, 2.5, 3, false, [], 3, 'day high'), e(6, 240, 1, 0.5, false, [], 0.5, 'session POC'),
    e(20, 900, 2, 2, true, ['past-level'], 0.2, 'session POC'), e(null, null, 0.2, 0.1, null, [], 1, null), e(null, null, null, null, null, [], null, null),
  ];
  const s = EA.summarize(list, PARAMS);
  assert.deepStrictEqual([s.entries, s.cited, s.touched, s.resolutionSeconds], [5, 3, 3, { 60: 5 }]);
  assert.deepStrictEqual([s.levelTicks, s.levelTicksAbs, s.secondsFromEpisode, s.secondsFromTouch, s.secondsFromLastTouch, s.extremeR, s.adverseR], [6, 6, 240, 480, 0, 0.5, 0.3]);
  assert.deepStrictEqual(s.withinTicks, { ticks: 8, n: 2, of: 3, share: 0.67 });
  assert.deepStrictEqual(s.leftR, { mark: 2, median: 1.5, n: 4, atLeast: 2, share: 0.5 });
  assert.deepStrictEqual(s.leftToStopR, { mark: 2, median: 1.25, n: 4, atLeast: 2, share: 0.5 });
  assert.deepStrictEqual(s.late, { ticks: 8, awayTicks: 16, n: 1, of: 3, share: 0.33, why: { 'past-level': 1 } });
  assert.deepStrictEqual(s.crowded, { roomR: 2, median: 0.75, n: 3, of: 4, share: 0.75, byLevel: { 'session POC': 2, unnamed: 1 } });
  const lines = EA.reportLines(s);
  assert.match(lines[0], /^Entry accuracy: 5 filled entries, 3 citing a priced level, 3 after a touch \(touch and its lag on the base bars; diagnostics on bars of 60 s 5\)$/);
  assert.ok(lines.includes('  LATE (> 8 ticks past the level): 1 of 3 (33%): past-level 1'), lines.join('\n'));
  assert.ok(lines.includes('  CROWDED (< 2R to the plan\'s first level in the way, at entry): 3 of 4 (75%), median room 0.75R: session POC 2, unnamed 1'), lines.join('\n'));
  assert.deepStrictEqual(EA.reportLines(EA.summarize([], PARAMS)), []);
});

// The replay's real stamps (the review's confirming scripts): a resting fill in touch mode is stamped at its one-minute
// bar's close (bar.t + 1 minute, the next bar's open), a market fill at the open of the bar after the decision. A fill on
// a boundary has seen only the bars that closed by it; the bar that opens at it is after it.
const tunedP = EA.PARAMS;
const recAt = record([at('location', 'at', { value: 21490, matched: 21490 })]);

test('entry accuracy (boundary stamp, 1m): a resting fill stamped at its bar\'s close never reads the bar after it', () => {
  // The long limit at 21490 fills in the 09:31 bar (low 21489.75), stamped 09:32:00; the 09:32 bar (after it) dips to 21486.
  const b = bars([[21495, 21500], [21489.75, 21494], [21486, 21491], [21488, 21500]]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21490, fillMs: T0 + 2 * MIN, riskPts: 10, tick: 0.25, record: recAt, bars: b, stepMs: MIN, sessionStartMs: T0, params: tunedP });
  assert.deepStrictEqual([a.extreme, a.extremeWhen, a.extremeTicks], [21489.75, 'before', 1]);
  assert.deepStrictEqual([a.touchAt, a.episodeAt], [b[1].t, b[1].t]);
  // Timed from the touch bar's close (touched by then): 0 s, never the bar after the fill.
  assert.deepStrictEqual([a.secondsFromEpisode, a.secondsFromTouch, a.secondsFromLastTouch], [0, 0, 0]);
});

test('entry accuracy (boundary stamp, 1m): a market fill at a bar\'s open is never touched by that bar; the extreme stops before it', () => {
  // Decided at the 09:30 close, filled at 09:31:00 at 21495; the 09:31 bar (after the fill) is the one that reaches 21490.
  const b = bars([[21495, 21500], [21489, 21496]]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21495, fillMs: T0 + MIN, riskPts: 10, tick: 0.25, record: recAt, bars: b, stepMs: MIN, sessionStartMs: T0, params: tunedP });
  assert.deepStrictEqual([a.touchAt, a.episodeAt, a.secondsFromEpisode, a.secondsFromTouch, a.secondsFromLastTouch], [null, null, null, null, null]);
  assert.deepStrictEqual([a.extreme, a.extremeWhen, a.extremeTicks], [21495, 'before', 0]);
  assert.deepStrictEqual([a.levelTicks, a.late, a.lateWhy], [20, true, ['past-level']]);
});

test('entry accuracy (boundary stamp, 1m): the room to the stop starts at the bar that opens at the fill', () => {
  // Filled at 21490 stamped 09:31:00; the 09:31 bar takes the 21480 stop before the 09:32 run to 21530: no room.
  const b = bars([[21489, 21495], [21479, 21495], [21500, 21530]]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21490, fillMs: T0 + MIN, riskPts: 10, tick: 0.25, record: recAt, bars: b, stepMs: MIN, sessionStartMs: T0, sessionEndMs: T0 + 150 * MIN, params: tunedP });
  assert.strictEqual(a.leftToStopR, 0);
  assert.deepStrictEqual([a.extreme, a.extremeWhen], [21489, 'before']);
});

test('entry accuracy (3m bars): a boundary stamp reads only the closed bars; a market fill at the open none of its bar; a mid-bar stamp keeps its bar', () => {
  const MIN3 = 3 * MIN;
  const b3 = [[21495, 21500, 21489], [21490, 21499, 21480], [21500, 21530, 21470]].map(([o, h, l], i) => ({ t: new Date(T0 + i * MIN3).toISOString(), o, h, l, c: o }));
  // Resting fill stamped 09:33:00 (the 09:32 one-minute bar's close), the 3m 09:30 bar's close: the 09:33 bar is after it.
  const a = EA.entryAccuracy({ side: 'long', fill: 21490, fillMs: T0 + MIN3, riskPts: 10, tick: 0.25, record: recAt, bars: b3, stepMs: MIN3, sessionStartMs: T0, sessionEndMs: T0 + 150 * MIN, params: tunedP });
  assert.deepStrictEqual([a.extreme, a.extremeWhen, a.touchAt, a.secondsFromEpisode], [21489, 'before', b3[0].t, 0]);
  // The 09:33 bar (opening at the fill) dips to 21480, the stop: no room.
  assert.strictEqual(a.leftToStopR, 0);
  // A market fill at the 09:36 open: the 09:36 bar is after it; the 09:33 bar touched 21490 before it.
  const m = EA.entryAccuracy({ side: 'long', fill: 21500, fillMs: T0 + 2 * MIN3, riskPts: 10, tick: 0.25, record: recAt, bars: b3, stepMs: MIN3, sessionStartMs: T0, params: tunedP });
  assert.deepStrictEqual([m.extreme, m.extremeWhen, m.touchAt, m.secondsFromTouch], [21480, 'before', b3[0].t, 180]);
  // A one-minute stamp inside a 3m bar (09:31:00): that bar is the fill's, counted only as far as is knowable by the fill
  // (its open 21495 to the fill 21490: the level touched, the low 21489 maybe after it).
  const mid = EA.entryAccuracy({ side: 'long', fill: 21490, fillMs: T0 + MIN, riskPts: 10, tick: 0.25, record: recAt, bars: b3, stepMs: MIN3, sessionStartMs: T0, params: tunedP });
  assert.deepStrictEqual([mid.extreme, mid.extremeWhen, mid.secondsFromEpisode], [21490, 'fill bar', 0]);
});

test('entry accuracy: the lag is timed from the touch bar\'s close (a lower bound); it is a diagnostic, never LATE', () => {
  // 3m bars: the level is touched somewhere in the 09:30-09:33 bar; the fill is at 09:41:00. From the bar's open that is 660 s
  // ; the touch may have come as late as 09:32:59, so the lag is at least 480 s.
  const MIN3 = 3 * MIN;
  const b3 = [[21489, 21495], [21492, 21497], [21493, 21498], [21494, 21499]].map(([l, h], i) => ({ t: new Date(T0 + i * MIN3).toISOString(), o: l, h, l, c: h }));
  const a = EA.entryAccuracy({ side: 'long', fill: 21491, fillMs: T0 + 11 * MIN, riskPts: 10, tick: 0.25, record: recAt, bars: b3, stepMs: MIN3, sessionStartMs: T0, params: tunedP });
  assert.deepStrictEqual([a.episodeAt, a.secondsFromEpisode, a.late, a.lateWhy], [b3[0].t, 480, false, []]);
  // At 09:43:01 the lower bound passes 600 s: reported, and still on time (LATE is distance only).
  const l = EA.entryAccuracy({ side: 'long', fill: 21491, fillMs: T0 + 13 * MIN + 1000, riskPts: 10, tick: 0.25, record: recAt, bars: b3, stepMs: MIN3, sessionStartMs: T0, params: tunedP });
  assert.deepStrictEqual([l.secondsFromEpisode, l.late, l.lateWhy], [601, false, []]);
});

test('entry accuracy: citedLevel cites only a structured level: the at read\'s price or a level read\'s priced name, never a free-text number', () => {
  // "200 ema": a moving average's length, never a price.
  assert.strictEqual(EA.citedLevel(record([at('setup', 'relation', { form: '15m rejected 200 ema up', value: 'rejected up' })])), null);
  assert.strictEqual(EA.citedLevel(record([at('location', 'boxAt', { form: '3m box at 200 ema', value: null })])), null);
  // A form naming two prices cites none (late stays null), even with a later read naming one.
  const two = at('setup', 'relation', { form: '15m rejected 15m swing low 21480 21490 up', value: 'rejected up' });
  const one = at('location', 'swept', { form: 'swept prior day low 21470', value: 'prior day low' });
  assert.strictEqual(EA.citedLevel(record([two, one])), null);
  const fill = { side: 'long', fill: 21495, fillMs: T0 + MIN + 5000, riskPts: 10, tick: 0.25, bars: bars([[21485, 21495], [21490, 21500]]), stepMs: MIN, sessionStartMs: T0, params: tunedP };
  assert.deepStrictEqual([EA.entryAccuracy({ ...fill, record: record([two]) }).late, EA.entryAccuracy({ ...fill, record: record([two]) }).level], [null, null]);
  // A number in free text (the why, a momentum value) is never a level; a level name's one price is.
  assert.strictEqual(EA.citedLevel(record([{ ...at('setup', 'relation', { form: '15m rejected vwap rth up', value: 'rejected up' }), why: 'held 21480 twice' }])), null);
  assert.deepStrictEqual(EA.citedLevel(record([one])), { price: 21470, source: 'location:swept:form' });
  // A price in the middle of a name is not the level's price ("1h 200 ema high").
  assert.strictEqual(EA.citedLevel(record([at('setup', 'absorption', { form: '15m absorption at 1h 200 ema high up', value: 'up' })])), null);
});

test('entry accuracy (A-N1): the at read cites the price its check accepted (matched), never value; no single matched price cites nothing', () => {
  // Two open gaps, lows 21440 and 21499; the bar 21498-21503 accepted 21499. value (the gate's) keeps 21440.
  const two = at('location', 'at', { form: 'at 1h fvg low', value: 21440, matched: 21499 });
  assert.deepStrictEqual(EA.citedLevel(record([two])), { price: 21499, source: 'location:at:matched' });
  // No single accepted price (two, or an older record without the field): the at read cites nothing, and no later read
  // stands in for it (the plan's level is unknown).
  const rel = at('setup', 'relation', { form: '15m rejected 15m swing low 21480 up', value: 'rejected up' });
  assert.strictEqual(EA.citedLevel(record([{ ...two, matched: null }, rel])), null);
  assert.strictEqual(EA.citedLevel(record([at('location', 'at', { form: 'at day low', value: 21490 }), rel])), null);
  // The chain: the check's matched reaches the compose record (trade-lifecycle buildRecord) and the cited level.
  const CR = require('../../scripts/lib/trading/composed-reads');
  const TL = require('../../scripts/lib/trading/trade-lifecycle');
  const { scenario1, SCENARIO_1 } = require('../fixtures/trade-lifecycle-scenario');
  const b = scenario1();
  const m3 = b.sections.m3.data;
  Object.assign(m3, { bar: { ...m3.bar, l: 21498, h: 21503 }, price: 21500, atr14: 10 });
  m3.fvgs = { '1h': [{ state: 'open', low: 21440, high: 21460 }, { state: 'open', low: 21499, high: 21520 }] };
  const reads = SCENARIO_1.map(r => (r.step === 'location' ? { ...r, read: 'at 1h fvg low' } : r));
  const checked = CR.checkReads({ reads, side: 'long', briefing: b });
  const rec = TL.buildRecord({ at: '2026-04-23T15:00:00.000Z', root: 'MNQ', symbol: 'MNQ', side: 'long', briefing: b, checked });
  const loc = rec.reads.find(r => r.step === 'location');
  assert.deepStrictEqual([loc.check, loc.value, loc.matched], [true, 21440, 21499]);
  assert.strictEqual(EA.citedLevel(rec).price, 21499);
});

test('entry accuracy (A-N2): the room to the stop is pessimistic like the replay\'s same-bar rule: the fill\'s own bar at or past the stop leaves 0', () => {
  // A long limit filled at 21490 in the 09:31 bar, stamped at its close (09:32:00); that minute's low 21479 is under the
  // 21480 stop: the stop may have come after the fill, so no room, whatever the 09:32 run to 21530 did.
  const b = bars([[21495, 21500], [21479, 21494], [21500, 21530]]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21490, fillMs: T0 + 2 * MIN, riskPts: 10, tick: 0.25, record: recAt, bars: b, stepMs: MIN, sessionStartMs: T0, sessionEndMs: T0 + 150 * MIN, params: tunedP });
  assert.strictEqual(a.leftToStopR, 0);
  // The minute's low at 21480.25, a tick above the stop: the room runs from the 09:32 bar (21530: 4R).
  const ok = EA.entryAccuracy({ side: 'long', fill: 21490, fillMs: T0 + 2 * MIN, riskPts: 10, tick: 0.25, record: recAt, bars: bars([[21495, 21500], [21480.25, 21494], [21500, 21530]]), stepMs: MIN, sessionStartMs: T0, sessionEndMs: T0 + 150 * MIN, params: tunedP });
  assert.strictEqual(ok.leftToStopR, 4);
  // A short filled mid-minute at 21511 (09:31:30, a print): the minute's high 21521 reaches the 21521 stop: 0.
  const s = bars([[21500, 21508], [21505, 21521], [21480, 21500]]);
  const sh = EA.entryAccuracy({ side: 'short', fill: 21511, fillMs: T0 + MIN + 30000, riskPts: 10, tick: 0.25, record: null, bars: s, stepMs: MIN, sessionStartMs: T0, sessionEndMs: T0 + 150 * MIN, params: tunedP });
  assert.strictEqual(sh.leftToStopR, 0);
  // Its high a tick short of the stop: the room from the 09:32 bar (21480: 3.1R).
  const sh2 = EA.entryAccuracy({ side: 'short', fill: 21511, fillMs: T0 + MIN + 30000, riskPts: 10, tick: 0.25, record: null, bars: bars([[21500, 21508], [21505, 21520.75], [21480, 21500]]), stepMs: MIN, sessionStartMs: T0, sessionEndMs: T0 + 150 * MIN, params: tunedP });
  assert.strictEqual(sh2.leftToStopR, 3.1);
});

test('entry accuracy: the room to the stop ends at the session\'s end, the bar opening at it never counted', () => {
  // A market fill at 09:31:00 at 21490; the session ends at 09:32: the 09:31 bar (21500: 1R) counts, the 09:32 one (21540) never.
  const b = bars([[21489, 21495], [21490, 21500], [21490, 21540]]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21490, fillMs: T0 + MIN, riskPts: 10, tick: 0.25, record: recAt, bars: b, stepMs: MIN, sessionStartMs: T0, sessionEndMs: T0 + 2 * MIN, params: tunedP });
  assert.strictEqual(a.leftToStopR, 1);
});

test('entry accuracy (A-N6): a mid-minute fill\'s own bar counts for the touch and the extreme only as far as is knowable (its open to the fill)', () => {
  // A long filled at 21492 at 09:31:20 inside the 09:31 bar (open 21495, low 21485): its low may have come after the fill.
  // Knowable by the fill: the open and the fill's own price, 21492-21495. The level 21486 was never touched by then.
  const b = [{ t: new Date(T0).toISOString(), o: 21500, h: 21505, l: 21495, c: 21495 }, { t: new Date(T0 + MIN).toISOString(), o: 21495, h: 21500, l: 21485, c: 21490 }];
  const rec = record([at('location', 'at', { value: 21486, matched: 21486 })]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21492, fillMs: T0 + MIN + 20000, riskPts: 10, tick: 0.25, record: rec, bars: b, stepMs: MIN, sessionStartMs: T0, params: tunedP });
  assert.deepStrictEqual([a.touchAt, a.secondsFromEpisode], [null, null]);
  assert.deepStrictEqual([a.extreme, a.extremeWhen, a.extremeTicks], [21492, 'fill bar', 0]);
  // A level between the open and the fill (21493): price passed it by the fill: touched in the fill's bar.
  const r2 = record([at('location', 'at', { value: 21493, matched: 21493 })]);
  const t = EA.entryAccuracy({ side: 'long', fill: 21492, fillMs: T0 + MIN + 20000, riskPts: 10, tick: 0.25, record: r2, bars: b, stepMs: MIN, sessionStartMs: T0, params: tunedP });
  assert.deepStrictEqual([t.touchAt, t.secondsFromEpisode], [b[1].t, 0]);
});

test('entry accuracy (A-N3): the one-minute bars serve an entry only when they cover its whole span, else its base bars; resolution per entry', () => {
  // 3m base bars over the session's first hour; the long fills at 21491 at 10:10:00 (inside the 3m 10:09 bar: its open
  // 21500 to the fill never reaches the 21490 level).
  const MIN3 = 3 * MIN;
  const base = Array.from({ length: 20 }, (_, i) => ({ t: new Date(T0 + i * MIN3).toISOString(), o: 21500, h: 21505, l: 21495, c: 21500 }));
  base[1] = { ...base[1], l: 21489 }; // touched the 21490 level in the 09:33 bar
  const one = Array.from({ length: 60 }, (_, i) => ({ t: new Date(T0 + i * MIN).toISOString(), o: 21500, h: 21505, l: 21495, c: 21500 }));
  one[4] = { ...one[4], l: 21489 }; // the 09:34 minute
  const args = { side: 'long', fill: 21491, fillMs: T0 + 40 * MIN, riskPts: 10, tick: 0.25, record: recAt, sessionStartMs: T0, sessionEndMs: T0 + 60 * MIN, params: tunedP };
  const full = EA.entryAccuracyOn([{ bars: one, stepMs: MIN }, { bars: base, stepMs: MIN3 }], args);
  // The touch and LATE are the base bars' (the 09:33 bar); the one-minute bars refine the diagnostics: the episode's first
  // minute touching (09:34, closed 09:35: 2100 s before the 10:10 fill), the extreme, the room to the stop.
  assert.deepStrictEqual([full.resolutionSeconds, full.touchAt, full.secondsFromEpisode, full.secondsFromEpisodeFine], [60, base[1].t, 2040, 2100]);
  const fine = EA.entryAccuracy({ ...args, bars: one, stepMs: MIN });
  assert.deepStrictEqual([full.extreme, full.extremeTicks, full.leftToStopR], [fine.extreme, fine.extremeTicks, fine.leftToStopR]);
  // A gap in the one-minute bars that ends 30 minutes before the fill (none from 09:30 to 09:40): the extreme's read from
  // the episode's start (09:33) isn't covered, so the base bars serve this entry.
  const gap = one.filter(b => Date.parse(b.t) >= T0 + 10 * MIN);
  const g = EA.entryAccuracyOn([{ bars: gap, stepMs: MIN }, { bars: base, stepMs: MIN3 }], args);
  assert.deepStrictEqual([g.resolutionSeconds, g.touchAt], [180, base[1].t]);
  // Short after the fill (the room to the stop runs to the session's end at 10:30; the bars stop at 10:20): base bars too.
  const short = one.filter(b => Date.parse(b.t) < T0 + 50 * MIN);
  assert.strictEqual(EA.entryAccuracyOn([{ bars: short, stepMs: MIN }, { bars: base, stepMs: MIN3 }], args).resolutionSeconds, 180);
  // One missing minute inside the span: base bars.
  const hole = one.filter((_, i) => i !== 20);
  assert.strictEqual(EA.entryAccuracyOn([{ bars: hole, stepMs: MIN }, { bars: base, stepMs: MIN3 }], args).resolutionSeconds, 180);
  // The span ends at the bar that takes the stop: bars missing after it don't matter.
  const stopped = one.slice(0, 46).map((b, i) => (i === 45 ? { ...b, l: 21479 } : b));
  const s = EA.entryAccuracyOn([{ bars: stopped, stepMs: MIN }, { bars: base, stepMs: MIN3 }], args);
  assert.deepStrictEqual([s.resolutionSeconds, s.leftToStopR], [60, 1.4]);
  // No one-minute bars at all: the base bars (the last series serves whatever it covers).
  assert.strictEqual(EA.entryAccuracyOn([{ bars: [], stepMs: MIN }, { bars: base, stepMs: MIN3 }], args).resolutionSeconds, 180);
  // The run's totals count the entries per resolution.
  assert.deepStrictEqual(EA.summarize([full, g, s]).resolutionSeconds, { 60: 2, 180: 1 });
  assert.match(EA.reportLines(EA.summarize([full, g, s]))[0], /\(touch and its lag on the base bars; diagnostics on bars of 60 s 2, 180 s 1\)$/);
});

test('entry accuracy (A-N3): one-minute bars on other prices than the run\'s (another contract month\'s history) never serve an entry', () => {
  // The run's 3m bars and one-minute bars of the same minutes 20 points higher (a later front month's back history, shifted
  // by the spread): they cover the span, but disagree with the bars the run traded: the base bars serve it.
  const MIN3 = 3 * MIN;
  const base = Array.from({ length: 20 }, (_, i) => ({ t: new Date(T0 + i * MIN3).toISOString(), o: 21500, h: 21505, l: 21495, c: 21500 }));
  const one = Array.from({ length: 60 }, (_, i) => ({ t: new Date(T0 + i * MIN).toISOString(), o: 21500, h: 21505, l: 21495, c: 21500 }));
  const args = { side: 'long', fill: 21490, fillMs: T0 + 40 * MIN, riskPts: 10, tick: 0.25, record: recAt, sessionStartMs: T0, sessionEndMs: T0 + 60 * MIN, params: tunedP };
  assert.strictEqual(EA.entryAccuracyOn([{ bars: one, stepMs: MIN }, { bars: base, stepMs: MIN3 }], args).resolutionSeconds, 60);
  const shifted = one.map(b => ({ ...b, o: b.o + 20, h: b.h + 20, l: b.l + 20, c: b.c + 20 }));
  assert.strictEqual(EA.entryAccuracyOn([{ bars: shifted, stepMs: MIN }, { bars: base, stepMs: MIN3 }], args).resolutionSeconds, 180);
  // Within a tick of the run's bars: the same prices.
  const tick = one.map(b => ({ ...b, h: b.h + 0.25 }));
  assert.strictEqual(EA.entryAccuracyOn([{ bars: tick, stepMs: MIN }, { bars: base, stepMs: MIN3 }], args).resolutionSeconds, 60);
  // No base bar to compare with: never assumed the same.
  assert.strictEqual(EA.entryAccuracyOn([{ bars: one, stepMs: MIN }, { bars: [], stepMs: MIN3 }], args).resolutionSeconds, 180);
});

test('entry accuracy (A-N3): with no touch episode the extreme reads from the plan\'s bar, so the span starts there when it is before the session', () => {
  // The plan's bar is 09:20 (before the 09:30 session); the one-minute bars start at 09:30: they don't cover it.
  const MIN3 = 3 * MIN;
  const base = Array.from({ length: 24 }, (_, i) => ({ t: new Date(T0 - 12 * MIN + i * MIN3).toISOString(), o: 21500, h: 21505, l: 21495, c: 21500 }));
  const one = Array.from({ length: 60 }, (_, i) => ({ t: new Date(T0 + i * MIN).toISOString(), o: 21500, h: 21505, l: 21495, c: 21500 }));
  const rec = { ...record([at('entry', 'momentum', { form: '3m momentum up' })]), bar: new Date(T0 - 10 * MIN).toISOString() };
  const args = { side: 'long', fill: 21500, fillMs: T0 + 40 * MIN, riskPts: 10, tick: 0.25, record: rec, sessionStartMs: T0, sessionEndMs: T0 + 60 * MIN, params: tunedP };
  assert.strictEqual(EA.entryAccuracyOn([{ bars: one, stepMs: MIN }, { bars: base, stepMs: MIN3 }], args).resolutionSeconds, 180);
  const fromPlan = [...Array.from({ length: 12 }, (_, i) => ({ t: new Date(T0 - 12 * MIN + i * MIN).toISOString(), o: 21500, h: 21505, l: 21495, c: 21500 })), ...one];
  assert.strictEqual(EA.entryAccuracyOn([{ bars: fromPlan, stepMs: MIN }, { bars: base, stepMs: MIN3 }], args).resolutionSeconds, 60);
});

test('entry accuracy (A-N1): an at read on a zone (two prices, no single one accepted) cites nothing, never a later read\'s level', () => {
  const zone = at('location', 'at', { form: 'at 1h fvg', value: '21480-21490' });
  const rel = at('setup', 'relation', { form: '15m rejected 15m swing low 21480 up', value: 'rejected up' });
  assert.strictEqual(EA.citedLevel(record([zone, rel])), null);
});

test('entry accuracy (A-N2): a market fill stamped at a bar\'s open is judged on both bars beside it (the record can\'t tell a resting fill at the close from it)', () => {
  // Filled at 09:31:00 at 21490; the 09:30 bar (before it) dipped to 21479, under the 21480 stop: 0, pessimistic.
  const b = bars([[21479, 21495], [21489, 21530]]);
  const a = EA.entryAccuracy({ side: 'long', fill: 21490, fillMs: T0 + MIN, riskPts: 10, tick: 0.25, record: recAt, bars: b, stepMs: MIN, sessionStartMs: T0, sessionEndMs: T0 + 150 * MIN, params: tunedP });
  assert.strictEqual(a.leftToStopR, 0);
});

// Review round 3. One-minute bars from [low, high] pairs from `startMs`, and the base bars they aggregate to.
const minutes = (startMs, ranges) => ranges.map(([l, h], i) => ({ t: new Date(startMs + i * MIN).toISOString(), o: l, h, l, c: h }));
const aggregate = (one, stepMs) => {
  const out = new Map();
  for (const b of one) {
    const ms = Date.parse(b.t);
    const k = ms - (ms % stepMs);
    const x = out.get(k);
    out.set(k, x ? { ...x, h: Math.max(x.h, b.h), l: Math.min(x.l, b.l), c: b.c } : { ...b, t: new Date(k).toISOString() });
  }
  return [...out.values()];
};
const LATE_FIELDS = ['touchAt', 'episodeAt', 'secondsFromEpisode', 'secondsFromTouch', 'secondsFromLastTouch', 'late', 'lateWhy'];
const pickLate = a => Object.fromEntries(LATE_FIELDS.map(k => [k, a[k]]));
// The review's scenario: a long at 21490; touched at 09:31, away 09:32-09:33 at 5 points (over awayTicks 16 = 4 points),
// near it again from 09:34, touched at 09:45, filled at 21491 at 09:46:00 (the 09:45 minute's close).
const NEAR = [21492, 21496];
const lateScenario = () => minutes(T0, [NEAR, [21489, 21494], [21495, 21499], [21495, 21499], ...Array(11).fill(NEAR), [21490, 21494], ...Array(5).fill([21492, 21500])]);
const lateArgs = { side: 'long', fill: 21491, fillMs: T0 + 16 * MIN, riskPts: 10, tick: 0.25, record: recAt, sessionStartMs: T0, sessionEndMs: T0 + 21 * MIN, params: tunedP };

test('entry accuracy (R3-1): one yardstick for LATE: the touch episode and its lag are read on the base bars, whatever finer bars cover the entry', () => {
  const one = lateScenario();
  const base = aggregate(one, 3 * MIN);
  const both = EA.entryAccuracyOn([{ bars: one, stepMs: MIN }, { bars: base, stepMs: 3 * MIN }], lateArgs);
  const only = EA.entryAccuracyOn([{ bars: base, stepMs: 3 * MIN }], lateArgs);
  // On the one-minute bars alone the 09:32-09:33 excursion starts a new episode at 09:45 (lag 0, on time); on the 3m bars
  // the 09:33 bar is near the level, so the episode is the 09:30 bar's: 780 s from its close. Both resolutions: the same
  // episode and lag (reported), and the same LATE (distance only: 4 ticks past, on time).
  assert.strictEqual(EA.entryAccuracy({ ...lateArgs, bars: one, stepMs: MIN }).secondsFromEpisode, 0, 'the one-minute episode differs');
  assert.deepStrictEqual(pickLate(both), pickLate(only));
  assert.deepStrictEqual([both.late, both.lateWhy, both.secondsFromEpisode, both.episodeAt], [false, [], 780, base[0].t]);
  // The one-minute bars refine the diagnostics only: the lag from the episode's first one-minute touch (09:31, closed
  // 09:32), the extreme, the room to the stop. The resolution counts the diagnostics' bars.
  assert.deepStrictEqual([both.resolutionSeconds, both.secondsFromEpisodeFine, only.resolutionSeconds, only.secondsFromEpisodeFine], [60, 840, 180, null]);
  assert.deepStrictEqual([both.extreme, both.extremeTicks], [21489, 8]);
});

test('entry accuracy (R3-5): the one-minute bars need only cover the bars they are read on (the extreme and the walk), never the session\'s start', () => {
  // The session opens an hour before the scenario (18:00 in a full-day session, say): its one-minute bars miss a quiet
  // overnight minute 30 minutes before the episode. Only the bars from the episode's start through the walk are read.
  const early = minutes(T0 - 60 * MIN, Array(60).fill([21520, 21530]));
  const one = [...early, ...lateScenario()];
  const base = aggregate(one, 3 * MIN);
  const holed = one.filter(b => Date.parse(b.t) !== T0 - 30 * MIN);
  const args = { ...lateArgs, sessionStartMs: T0 - 60 * MIN };
  const a = EA.entryAccuracyOn([{ bars: holed, stepMs: MIN }, { bars: base, stepMs: 3 * MIN }], args);
  assert.deepStrictEqual([a.resolutionSeconds, a.secondsFromEpisode, a.late], [60, 780, false]);
  // A minute missing inside the read span (09:40, between the episode's start and the fill): the base bars.
  const inside = one.filter(b => Date.parse(b.t) !== T0 + 10 * MIN);
  assert.strictEqual(EA.entryAccuracyOn([{ bars: inside, stepMs: MIN }, { bars: base, stepMs: 3 * MIN }], args).resolutionSeconds, 180);
  // The minute before the episode's first bar is not read either: missing it keeps the one-minute bars.
  const before = one.filter(b => Date.parse(b.t) !== T0 - MIN);
  assert.strictEqual(EA.entryAccuracyOn([{ bars: before, stepMs: MIN }, { bars: base, stepMs: 3 * MIN }], args).resolutionSeconds, 60);
});

test('entry accuracy (R3-2): the roll guard compares only the entry\'s own window: another day\'s shifted minutes never send it to the base bars', () => {
  const DAY = 86400000;
  const day2 = lateScenario().map(b => ({ ...b, t: new Date(Date.parse(b.t) + DAY).toISOString() }));
  const day1 = lateScenario().map(b => ({ ...b, o: b.o + 150, h: b.h + 150, l: b.l + 150, c: b.c + 150 })); // another month's
  const base = [...aggregate(lateScenario(), 3 * MIN), ...aggregate(day2, 3 * MIN)];
  const one = [...day1, ...day2];
  const on = (fillMs, from) => EA.entryAccuracyOn([{ bars: one, stepMs: MIN }, { bars: base, stepMs: 3 * MIN }], { ...lateArgs, fillMs, sessionStartMs: from, sessionEndMs: from + 21 * MIN });
  assert.strictEqual(on(T0 + DAY + 16 * MIN, T0 + DAY).resolutionSeconds, 60, 'day 2 is on the run\'s prices');
  assert.strictEqual(on(T0 + 16 * MIN, T0).resolutionSeconds, 180, 'day 1 is shifted 150 points');
});

test('entry accuracy (R3-4): the roll guard is within a tick, on the high and on the low (pinned exactly as entryAccuracy.agreeTicks)', () => {
  const one = lateScenario();
  const base = aggregate(one, 3 * MIN);
  const on = fine => EA.entryAccuracyOn([{ bars: fine, stepMs: MIN }, { bars: base, stepMs: 3 * MIN }], lateArgs).resolutionSeconds;
  const at10 = (f, i = 10) => one.map((b, k) => (k === i ? f(b) : b));
  assert.strictEqual(on(at10(b => ({ ...b, l: b.l - 0.25 }))), 60, 'a tick low: the same prices');
  assert.strictEqual(on(at10(b => ({ ...b, l: b.l - 0.5 }))), 180, 'two ticks low, highs equal: other prices');
  assert.strictEqual(on(at10(b => ({ ...b, h: b.h + 0.5 }))), 180, 'two ticks high: other prices');
  assert.strictEqual(on(one.map(b => ({ ...b, o: b.o + 0.5, h: b.h + 0.5, l: b.l + 0.5, c: b.c + 0.5 }))), 180, 'every minute two ticks up');
  const T = require('../../scripts/lib/tunables');
  const C = require('../../scripts/lib/config-files');
  assert.strictEqual(EA.PARAMS.agreeTicks, 1);
  assert.strictEqual(T.SPECS.replay.tightenOnly['entryAccuracy.agreeTicks'], 'exact');
  assert.strictEqual(T.PINS.replay['entryAccuracy.agreeTicks'], 1);
  const cfg = JSON.parse(JSON.stringify(require('../../config/replay.json')));
  cfg.entryAccuracy.agreeTicks = 2;
  assert.strictEqual(C.loosened(T.SPECS.replay, T.PINS.replay, cfg).length, 1);
});

test('entry accuracy (R3-6): citedLevel cites only reads whose check is true; a failed read is skipped, never cited', () => {
  const failedAt = at('location', 'at', { form: 'at day low', value: 21490, matched: 21490, check: false });
  const rel = at('setup', 'relation', { form: '15m rejected 15m swing low 21480 up', value: 'rejected up' });
  assert.deepStrictEqual(EA.citedLevel(record([failedAt, rel])), { price: 21480, source: 'setup:relation:form' });
  assert.strictEqual(EA.citedLevel(record([{ ...rel, check: false }])), null);
  // A check not recorded (or anything but true) is not a pass.
  const { check: _c, ...noCheck } = rel;
  assert.strictEqual(EA.citedLevel(record([noCheck])), null);
  assert.strictEqual(EA.citedLevel(record([{ ...rel, check: 'true' }])), null);
});

test('entry accuracy: the armed lines print with no filled entry (every plan a miss), and their targets are the config\'s: the slippage mark, confirmTicks plus its margin, never the chase K or the trigger bound', () => {
  const armed = { authorized: 2, used: 1, cancelled: 0, expiredUnused: 1, filled: 1, filledPastInvalidation: 0, placedUnfilled: 0, fillToExtremeTicks: { stop: 9, limit: 4 }, fillToTriggerTicks: { stop: 1, limit: -2 }, extensionTicks: 3, unreadable: 1, live: 0 };
  // Every value apart, so a target read from the wrong key shows.
  const lines = EA.reportLines({ entries: 0, armed }, { armed: { chaseTicks: 8, triggerFromExtremeTicks: 9, confirmTicks: 4 }, targets: { slippageTicks: 1, extremeMarginTicks: 3 } });
  assert.deepStrictEqual(lines, [
    '  armed plans: 2 armed, 1 placed, 1 filled (0 past invalidation at tick resolution, left to the bracket), 0 cancelled, 1 expired unused and 0 placed unfilled (the confirmation never came, a miss); 1 unreadable (its arm time can\'t be read)',
    '  armed fills: slippage past the order\'s own trigger: stop-entries median 1 ticks (the target: <= 1), limits median -2 ticks; fill to the push extreme by the fill: stop-entries median 9 ticks (against confirmTicks + 3 = 7: a confirm-stop fills at or beyond extreme + confirmTicks by construction), limits median 4 ticks; the push\'s extension past the placement\'s extreme by the fill median 3 ticks (reported, no target)',
  ]);
  // Fills stamped at their bar's close are said.
  assert.match(EA.reportLines({ entries: 0, armed: { ...armed, barResolution: { n: 2, fillToExtremeTicks: 6, filledPastInvalidation: 1 } } })[1], /\(reported, no target\); the targets on tick-resolution fills only: 2 at bar resolution apart \(stamped at the bar's close\), fill to the push extreme median 6 ticks, a lower bound \(bar resolution\), 1 past invalidation, a lower bound$/);
  // The plans line counts past invalidation at tick resolution only.
  assert.match(EA.reportLines({ entries: 0, armed: { ...armed, filledPastInvalidation: 3 } })[0], /1 filled \(3 past invalidation at tick resolution, left to the bracket\)/);
  // The defaults: config/runner.json armed and config/replay.json entryAccuracy.armed.
  assert.match(EA.reportLines({ entries: 0, armed })[1], /\(the target: <= 2\).*against confirmTicks \+ 2 = 10:/);
});
