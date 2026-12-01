'use strict';

// The server's described values at the last swings (trading/swing-fields.js): the same described presentation as every
// other line (describedAt), read on the swing's own bar, oldest first, within a byte budget; nothing interpreted.
const test = require('node:test');
const assert = require('node:assert');
const { swingValuesOf, swingValuesLine } = require('../../scripts/lib/trading/swing-fields');
const { describedAt } = require('../../scripts/lib/trading/broker-fields');
const { normalizeBars } = require('../../scripts/lib/trading/indicators');
const { pivots } = require('../../scripts/lib/trading/structure-events');
const T = require('../../scripts/lib/tunables');

// A fixture server config: generic test names only.
const DOCS = {
  'g.alpha': { meaning: 'the first described value', digits: 1 },
  'g.beta': { meaning: 'the second described value' },
  'g.gamma': { meaning: 'a count per the divisor', per: 'g.div', digits: 2 },
};
const K = T.analysis().indicators.swingK;
// A zig-zag: highs and lows every 2K+2 bars, so each is a confirmed pivot; each bar's fields name its own index.
const bars = (n, withFields = true) => Array.from({ length: n }, (_, i) => {
  const phase = i % (2 * K + 2);
  const up = Math.floor(i / (2 * K + 2)) % 2 === 0;
  const mid = 100 + i * 0.01;
  const peak = phase === K + 1;
  const h = mid + 1 + (peak && up ? 5 + i * 0.001 : 0);
  const l = mid - 1 - (peak && !up ? 5 + i * 0.001 : 0);
  return { t: new Date(Date.parse('2026-04-27T13:30:00Z') + i * 180000).toISOString(), o: mid, h, l, c: mid, v: 100, ...(withFields ? { g: { alpha: i + 0.04, beta: i % 2 === 0, gamma: i, div: 4 } } : {}) };
});
const SW = () => T.analysis().swingValues;

test('the last swings per side, oldest first, each with its price, time and the described values on its own bar', () => {
  const b = bars(120);
  const out = swingValuesOf(b, DOCS);
  const ps = pivots(b);
  for (const type of ['high', 'low']) {
    const got = out.filter(x => x.type === type);
    const want = ps.filter(p => p.type === type).slice(-SW().swings);
    assert.strictEqual(got.length, want.length);
    assert.ok(got.length > 0);
    got.forEach((x, k) => {
      assert.deepStrictEqual([x.price, x.t, x.index], [want[k].price, want[k].t, want[k].i]);
      assert.strictEqual(x.fields, describedAt(b, want[k].i, DOCS, { maxBytes: SW().swingBytes }));
    });
  }
  assert.ok(out.every((x, k) => k === 0 || out[k - 1].type !== x.type || out[k - 1].index < x.index), 'oldest first within a side');
});

test('nothing the server did not describe: no docs, no fields on the swing bars, no swings: null', () => {
  assert.strictEqual(swingValuesOf(bars(120), null), null);
  assert.strictEqual(swingValuesOf(bars(120, false), DOCS), null);
  assert.strictEqual(swingValuesOf(bars(120), { 'no.such': { meaning: 'm' } }), null);
  assert.strictEqual(swingValuesOf(bars(3), DOCS), null);
  assert.strictEqual(swingValuesOf([], DOCS), null);
});

test('a swing bar without fields prints no values (never a neighbour\'s); the others stay', () => {
  const b = bars(120);
  const first = swingValuesOf(b, DOCS)[0];
  b[first.index] = { ...b[first.index] };
  delete b[first.index].g;
  const out = swingValuesOf(b, DOCS);
  assert.ok(!out.some(x => x.index === first.index));
  assert.ok(out.length > 0);
});

test('the byte budget holds each swing\'s values to whole fields, the rest counted (describedAt\'s rule)', () => {
  const out = swingValuesOf(bars(120), DOCS, { maxBytes: 30 });
  assert.ok(out.length > 0 && out.every(x => /\+\d+ more not shown$/.test(x.fields) || Buffer.byteLength(x.fields) <= 30));
});

test('the line: the swings by side, price and ET time, the values after; the words stay on the Broker bar fields line', () => {
  const out = swingValuesOf(bars(120), DOCS);
  const line = swingValuesLine(out, { level: x => x.toFixed(2), et: iso => `T(${iso.slice(11, 16)})` });
  assert.ok(line.startsWith(`- Broker values at the last ${SW().swings} swing highs and lows`), line);
  assert.match(line, /oldest first/);
  for (const x of out) assert.ok(line.includes(`${x.price.toFixed(2)} at T(${x.t.slice(11, 16)}) ET`) && line.includes(x.fields));
  for (const e of Object.values(DOCS)) assert.ok(!line.includes(e.meaning), 'the meanings are said once, on the main line');
  assert.ok(line.indexOf('highs') < line.indexOf('lows') || line.indexOf('lows') < line.indexOf('highs'));
  assert.strictEqual(swingValuesLine(null), null);
  assert.strictEqual(swingValuesLine([]), null);
});

test('ten described fields fit the budget the config gives (the summary\'s display capacity)', () => {
  const docs = {};
  const flow = {};
  for (let k = 0; k < 10; k += 1) { docs[`grp.field${k}`] = { meaning: 'x'.repeat(150), digits: 2 }; flow[`field${k}`] = 1234.5678 + k; }
  const b = bars(120, false).map(x => ({ ...x, grp: flow }));
  const out = swingValuesOf(b, docs);
  assert.ok(out.length > 0);
  for (const x of out) assert.ok(!/more not shown/.test(x.fields), `all ten fit: ${x.fields.length} bytes`);
});

// In the briefing: data and one summary line, only when the server describes fields; every other line byte for byte.
const B = require('../../scripts/lib/trading/briefing');
const G = require('../fixtures/golden-bars');
const BROKER = G.served(G.broker(G.load(G.SERIES.find(s => s.label === 'MNQ 3m')))).slice(0, 400);
const WORDS = { 'flow.ofiTrade': { meaning: 'the bar\'s trade-based pressure, -1 to 1', digits: 2 }, 'ext.b.flag': { meaning: 'a flag the server sets' } };
const SWING_LINE = /^- Broker values at the last /;
const build = docs => B.buildBriefing({ symbol: 'MNQ', bars: BROKER, minutes: 3, blackouts: { items: [] }, ...(docs ? { barFieldDocs: docs } : {}) });

test('the briefing: the swing values as data and one summary line beside the Broker bar fields line; nothing else changes', () => {
  const worded = build(WORDS);
  const plain = build(null);
  const now = new Date(worded.closedAt);
  const lines = B.renderBriefing({ ...worded, builtAt: plain.builtAt }, { now }).split('\n');
  const sw = lines.filter(l => SWING_LINE.test(l));
  assert.strictEqual(sw.length, 1);
  const items = worded.sections.m3.data.swingValues;
  assert.ok(items.length > 0 && items.every(x => describedAt(normalizeBars(BROKER), x.index, WORDS, { maxBytes: SW().swingBytes }) === x.fields));
  assert.strictEqual(lines.indexOf(sw[0]), lines.findIndex(l => l.startsWith('- Broker bar fields')) + 1, 'directly under the Broker bar fields line');
  assert.ok(!/ swingValues: /.test(B.renderBriefing(worded, { now }).split('Detail by timeframe:')[1]), 'said once, in the summary');
  assert.strictEqual(plain.sections.m3.data.swingValues, null);
  assert.ok(!B.renderBriefing(plain, { now }).split('\n').some(l => SWING_LINE.test(l)));
  const base = B.renderBriefing(plain, { now }).split('\n');
  assert.deepStrictEqual(lines.filter(l => !SWING_LINE.test(l) && !l.startsWith('- Broker bar fields') && !l.startsWith('- Level ')), base.filter(l => !l.startsWith('- Broker bar fields') && !l.startsWith('- Level ')));
});

test('the briefing: values only for the fields whose words the Broker bar fields line prints', () => {
  const b = build({ 'no.such': { meaning: 'never on a bar' } });
  assert.strictEqual(b.sections.m3.data.swingValues, null);
});
