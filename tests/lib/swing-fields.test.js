'use strict';

// The server's described values at the last swings (trading/swing-fields.js): price first, then one entry per described field across
// the swings, the latest closed bar as `now`, a swing before the session start marked and never joined; nothing interpreted.
const test = require('node:test');
const assert = require('node:assert');
const { swingValuesOf, swingValuesLine } = require('../../scripts/lib/trading/swing-fields');
const { describedPairsAt, shownValue } = require('../../scripts/lib/trading/broker-fields');
// One bar's described values as label-value pairs, in the server's order (the same presentation as every line's).
const pairsText = (b, i) => describedPairsAt(b, i, DOCS).map(x => `${x.label} ${shownValue(x.value)}`).join('; ');
const { normalizeBars } = require('../../scripts/lib/trading/indicators');
const { pivots } = require('../../scripts/lib/trading/structure-events');
const { spanStart } = require('../../scripts/lib/trading/level-states');
const T = require('../../scripts/lib/tunables');

// A fixture server config: generic test names only.
const DOCS = {
  'g.alpha': { meaning: 'the first described value', digits: 1 },
  'g.beta': { meaning: 'the second described value' },
  'g.gamma': { meaning: 'a count per the divisor', per: 'g.div', digits: 2 },
  'g.same': { meaning: 'a value that never changes' },
};
const K = T.analysis().indicators.swingK;
const SW = () => T.analysis().swingValues;
const SESSION = b => ({ sessionFrom: spanStart(b) });
// A zig-zag: a high or a low every 2K+2 bars, so each is a confirmed pivot; each bar's fields name its own index. Starts at 20:00Z
// (16:00 ET); the session (18:00 ET) begins at bar 40.
const START = Date.parse('2026-04-27T20:00:00Z');
const bars = (n, withFields = true) => Array.from({ length: n }, (_, i) => {
  const phase = i % (2 * K + 2);
  const up = Math.floor(i / (2 * K + 2)) % 2 === 0;
  const mid = 100 + i * 0.01;
  const peak = phase === K + 1;
  const h = mid + 1 + (peak && up ? 5 + i * 0.001 : 0);
  const l = mid - 1 - (peak && !up ? 5 + i * 0.001 : 0);
  return { t: new Date(START + i * 180000).toISOString(), o: mid, h, l, c: mid, v: 100, ...(withFields ? { g: { alpha: i + 0.04, beta: i % 5 === 0, gamma: i, div: 4, same: 7 } } : {}) };
});

test('price first: the last swings per side, oldest first, each with price, time, whether it precedes the session, and the described values on its own bar', () => {
  const b = bars(120);
  const d = swingValuesOf(b, DOCS, SESSION(b));
  const ps = pivots(b);
  const start = spanStart(b);
  assert.strictEqual(start, 40, 'the session starts at 18:00 ET');
  for (const [key, type] of [['highs', 'high'], ['lows', 'low']]) {
    const want = ps.filter(p => p.type === type).slice(-SW().swings);
    assert.strictEqual(d[key].length, want.length);
    d[key].forEach((x, k) => {
      assert.deepStrictEqual([x.price, x.t, x.index, x.prior], [want[k].price, want[k].t, want[k].i, want[k].i < start]);
      assert.strictEqual(Object.entries(x.values).map(([l, v]) => `${l} ${shownValue(v)}`).join('; '), pairsText(b, want[k].i));
    });
  }
  // now: the last closed bar (its high, low and values).
  const last = b[b.length - 1];
  assert.deepStrictEqual([d.now.t, d.now.high, d.now.low], [last.t, last.h, last.l]);
  assert.strictEqual(Object.entries(d.now.values).map(([l, v]) => `${l} ${shownValue(v)}`).join('; '), pairsText(b, b.length - 1));
});

test('a field the same on every swing is left out; a swing before the session start is marked prior', () => {
  const b = bars(120);
  const d = swingValuesOf(b, DOCS, SESSION(b));
  assert.ok(!d.paths.includes('g.same'), 'identical on every swing: no information');
  assert.deepStrictEqual(d.paths, ['g.alpha', 'g.beta', 'g.gamma per g.div'], 'the server\'s order, the rest kept');
  const early = swingValuesOf(bars(60), DOCS, SESSION(bars(60)));
  assert.ok([...early.highs, ...early.lows].some(x => x.prior), 'a swing before bar 40 is prior');
  assert.ok([...early.highs, ...early.lows].some(x => !x.prior), 'and one in the session is not');
});

test('nothing the server did not describe: no docs, no fields on the swing bars, no bars: null', () => {
  assert.strictEqual(swingValuesOf(bars(120), null, SESSION(bars(120))), null);
  assert.strictEqual(swingValuesOf(bars(120, false), DOCS, SESSION(bars(120, false))), null);
  // A described field no swing bar carries is unknown (not served) on every swing: the same everywhere, so no entry for it.
  assert.deepStrictEqual(swingValuesOf(bars(120), { 'no.such': { meaning: 'm' } }, SESSION(bars(120))).paths, []);
  assert.strictEqual(swingValuesOf([], DOCS, { sessionFrom: 0 }), null);
});

test('a swing bar without fields is left out (never a neighbour\'s values); the others stay', () => {
  const b = bars(120);
  const first = swingValuesOf(b, DOCS, SESSION(b)).highs[0];
  b[first.index] = { ...b[first.index] };
  delete b[first.index].g;
  const d = swingValuesOf(b, DOCS, SESSION(b));
  assert.ok(![...d.highs, ...d.lows].some(x => x.index === first.index));
  assert.ok(d.highs.length + d.lows.length > 0);
});

test('the line: price first, then one entry per field across the swings; -> joins this session, | marks the start; the latest bar stands apart, never in a chain', () => {
  const d = swingValuesOf(bars(60), DOCS, SESSION(bars(60)));
  const line = swingValuesLine(d, { level: x => x.toFixed(2), et: iso => `T(${iso.slice(11, 16)})` });
  assert.ok(line.startsWith('- Swings and the broker\'s values on their own bars (oldest first; -> joins this session\'s swings, | marks the session start'), line);
  assert.match(line, /the latest closed bar \(T\(\d\d:\d\d\) ET\) is not a swing and stands apart\): price highs /);
  const afterPrice = line.slice(line.indexOf('price highs '));
  assert.match(afterPrice, /^price highs [\d.]+( -> | \| )[\d. >|-]*, lows [\d. >|-]+, latest bar \(not a swing\) high [\d.]+, low [\d.]+; g\.alpha highs [^;]*, lows [^;]*, latest bar [^;,]+; /, line);
  assert.match(line, / \| /, 'a prior swing is separated from the session\'s by |');
  assert.ok(!/ -> now|\bnow\b/.test(line), 'the latest bar is never joined to a chain as if a swing');
  for (const x of [...d.highs, ...d.lows]) assert.ok(line.includes(x.price.toFixed(2)));
  assert.ok(line.includes(`high ${d.now.high.toFixed(2)}, low ${d.now.low.toFixed(2)}`));
  assert.ok(!line.includes('g.same'));
  for (const e of Object.values(DOCS)) assert.ok(!line.includes(e.meaning), 'the meanings are said once, on the words line');
  assert.strictEqual(swingValuesLine(null), null);
  assert.strictEqual(swingValuesLine({ highs: [], lows: [], paths: [], now: {} }), null);
});

test('this session\'s swings only: no | when none precedes the session; the price chain never joins across it', () => {
  const d = swingValuesOf(bars(120), DOCS, SESSION(bars(120)));
  assert.ok([...d.highs, ...d.lows].every(x => !x.prior));
  const line = swingValuesLine(d);
  assert.ok(!line.slice(line.indexOf('price highs')).includes(' | '), line);
  const mixed = swingValuesLine(swingValuesOf(bars(60), DOCS, SESSION(bars(60))));
  const high = mixed.slice(mixed.indexOf('price highs '), mixed.indexOf(', lows'));
  assert.ok(high.split(' | ').length === 2, 'the prior group ends before |');
});

test('the byte budget: whole fields, the rest counted; the price part always stands', () => {
  const d = swingValuesOf(bars(120), DOCS, SESSION(bars(120)));
  const full = swingValuesLine(d, { maxBytes: 99999 });
  const cut = swingValuesLine(d, { maxBytes: 1 });
  assert.ok(cut.includes('price highs') && /; \+3 more fields not shown\.$/.test(cut), cut);
  assert.ok(Buffer.byteLength(full) > Buffer.byteLength(cut));
  const one = swingValuesLine(d, { maxBytes: Buffer.byteLength(full.split('; g.beta')[0].slice(full.indexOf('price highs'))) });
  assert.match(one, /g\.alpha highs/);
  assert.ok(!/g\.beta highs/.test(one) && /\+2 more fields not shown/.test(one), one);
});

test('ten described fields with six values each fit the budget the config gives', () => {
  const docs = {};
  const flow = {};
  for (let k = 0; k < 10; k += 1) { docs[`grp.field${k}`] = { meaning: 'x'.repeat(150), digits: 2 }; }
  const b = bars(120, false).map((x, i) => ({ ...x, grp: Object.fromEntries(Array.from({ length: 10 }, (_, k) => [`field${k}`, 1234.5678 * (i + k + 1)])) }));
  void flow;
  const line = swingValuesLine(swingValuesOf(b, docs, SESSION(b)));
  assert.ok(!/more fields not shown/.test(line), `all ten fit: ${Buffer.byteLength(line)} bytes`);
  assert.ok(Buffer.byteLength(line.slice(line.indexOf('price highs'))) <= SW().lineBytes);
});

// In the briefing: data and one summary line, only when the server describes fields; every other line byte for byte.
const B = require('../../scripts/lib/trading/briefing');
const G = require('../fixtures/golden-bars');
const BROKER = G.served(G.broker(G.load(G.SERIES.find(s => s.label === 'MNQ 3m')))).slice(0, 400);
const WORDS = { 'flow.ofiTrade': { meaning: 'the bar\'s trade-based pressure, -1 to 1', digits: 2 }, 'ext.b.flag': { meaning: 'a flag the server sets' } };
const SWING_LINE = /^- Swings and the broker's values/;
const build = (docs, over = BROKER) => B.buildBriefing({ symbol: 'MNQ', bars: over, minutes: 3, blackouts: { items: [] }, ...(docs ? { barFieldDocs: docs } : {}) });

test('the briefing: the swings as data and one summary line under the words line; nothing else changes', () => {
  const worded = build(WORDS);
  const plain = build(null);
  const now = new Date(worded.closedAt);
  const lines = B.renderBriefing({ ...worded, builtAt: plain.builtAt }, { now }).split('\n');
  assert.strictEqual(lines.filter(l => SWING_LINE.test(l)).length, 1);
  const d = worded.sections.m3.data.swingValues;
  assert.ok(d.highs.length + d.lows.length > 0);
  assert.deepStrictEqual(d, swingValuesOf(normalizeBars(BROKER), WORDS, SESSION(normalizeBars(BROKER))));
  const at = lines.findIndex(l => l.startsWith('- The broker\'s words for those fields'));
  assert.ok(at > 0 && SWING_LINE.test(lines[at + 1]), 'directly under the words line');
  assert.ok(!/ swingValues: /.test(B.renderBriefing(worded, { now }).split('Detail by timeframe:')[1]), 'said once, in the summary');
  assert.strictEqual(plain.sections.m3.data.swingValues, null);
  const base = B.renderBriefing(plain, { now }).split('\n');
  const other = l => !SWING_LINE.test(l) && !l.startsWith('- Broker bar fields') && !l.startsWith('- The broker\'s words') && !l.startsWith('- Level ') && !l.startsWith('- Session path');
  assert.deepStrictEqual(lines.filter(other), base.filter(other));
});

test('the briefing: the fields the Broker bar fields line prints are the swings\' (a described field the last 3 bars lack is printed there unknown (not served), so its swing values print too)', () => {
  assert.deepStrictEqual(build({ 'no.such': { meaning: 'never on a bar' } }).sections.m3.data.swingValues.paths, [], 'never on a bar: the same on every swing, no entry');
  // The last 3 bars carry only one of the two described fields: the other is printed unknown (not served) on the values line, and its swing values on the swings line.
  const half = BROKER.map((x, i) => (i >= BROKER.length - 3 ? { ...x, flow: { ofiTrade: x.flow.ofiTrade } } : x));
  const b = build({ ...WORDS, 'flow.complete': { meaning: 'true when the bar is complete' } }, half);
  const labels = new Set([...b.sections.m3.data.swingValues.highs, ...b.sections.m3.data.swingValues.lows].flatMap(x => Object.keys(x.values)));
  assert.ok(labels.has('flow.ofiTrade'));
  assert.ok(labels.has('flow.complete'), 'described and on the swing bars: printed, never silently left out');
});

test('round 2 C: the swings line never prints a bare unknown: one reason is said before the field, several on each point', () => {
  const { unknownOf } = require('../../scripts/lib/trading/broker-fields');
  const sw = (v, t) => ({ price: 1, t, index: 0, prior: false, values: { 'g.a': v } });
  const data = { highs: [sw(1, '2026-04-27T21:00:00Z'), sw(unknownOf('null'), '2026-04-27T21:30:00Z'), sw(unknownOf('null'), '2026-04-27T21:40:00Z')], lows: [sw(unknownOf('null'), '2026-04-27T21:10:00Z')], now: { t: '2026-04-27T22:00:00Z', high: 2, low: 1, values: { 'g.a': unknownOf('null') } }, paths: ['g.a'] };
  const one = swingValuesLine(data, { maxBytes: 99999 });
  assert.ok(one.includes('g.a [unknown = null]: highs 1 -> unknown -> unknown, lows unknown, latest bar unknown'), one);
  data.now.values['g.a'] = unknownOf('not served');
  const two = swingValuesLine(data, { maxBytes: 99999 });
  assert.ok(two.includes('g.a highs 1 -> unknown (null) -> unknown (null), lows unknown (null), latest bar unknown (not served)'), two);
  for (const l of [one, two]) {
    const field = l.slice(l.indexOf('g.a'));
    if (!field.startsWith('g.a [unknown = ')) assert.doesNotMatch(field, /unknown(?! \()/, `a bare unknown: ${field}`);
  }
});

test('round 2 C (real shape): an unknown only on the latest bar carries its reason there, the shorter form, so an incomplete latest bar never pushes fields off', () => {
  const { unknownOf } = require('../../scripts/lib/trading/broker-fields');
  const sw = (v, t) => ({ price: 1, t, index: 0, prior: false, values: { 'g.a': v } });
  const data = { highs: [sw(1, '2026-04-27T21:00:00Z'), sw(2, '2026-04-27T21:30:00Z')], lows: [sw(3, '2026-04-27T21:10:00Z')], now: { t: '2026-04-27T22:00:00Z', high: 2, low: 1, values: { 'g.a': unknownOf('null') } }, paths: ['g.a'] };
  const line = swingValuesLine(data, { maxBytes: 99999 });
  assert.ok(line.includes('g.a highs 1 -> 2, lows 3, latest bar unknown (null)'), line);
});
