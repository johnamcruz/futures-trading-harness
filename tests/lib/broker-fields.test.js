'use strict';

// The broker's own bar fields as a briefing fact (trading/broker-fields.js): passed through untouched, the last 3
// bars', with no meaning given; causal; in the JSON in full and on one capped summary line.
const test = require('node:test');
const assert = require('node:assert');
const UK = require('../../scripts/lib/trading/broker-fields').unknownOf;
const { brokerFieldsAt, brokerFieldsText, brokerFieldWordsText, barFieldDocsOf, fieldPathsOf, describedAt, LAST, MAX_BYTES, TEXT_MAX } = require('../../scripts/lib/trading/broker-fields');
const { normalizeBars } = require('../../scripts/lib/trading/indicators');
const B = require('../../scripts/lib/trading/briefing');
const G = require('../fixtures/golden-bars');

const S = G.SERIES.find(s => s.label === 'MNQ 3m');
// The briefing's own ET clock (HH:MM), as its lines name bars.
const ET_CLOCK = x => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(x));
const AT3 = { et: ET_CLOCK, minutes: 3 };
const PLAIN = G.served(G.load(S));
const BROKER = G.served(G.broker(G.load(S)));

test('fieldPathsOf: the dotted paths to every value, sorted; arrays and nulls are values', () => {
  assert.deepStrictEqual(fieldPathsOf({ b: { y: 1, x: null }, a: [1, 2], c: { d: { e: true } } }), ['a', 'b.x', 'b.y', 'c.d.e']);
  assert.deepStrictEqual(fieldPathsOf(null), []);
});

test('the last 3 bars\' own fields as served, oldest first, a copy; none on the bars is null; a bar without them says so', () => {
  const bars = normalizeBars(BROKER.slice(0, 400));
  const i = bars.length - 1;
  const f = brokerFieldsAt(bars, i);
  assert.strictEqual(f.bars.length, LAST);
  assert.deepStrictEqual(f.bars.map(x => x.t), bars.slice(-3).map(x => x.t));
  for (const [k, x] of f.bars.entries()) assert.deepStrictEqual(x.fields, { flow: bars[i - 2 + k].flow, ext: bars[i - 2 + k].ext });
  assert.ok(f.paths.includes('flow.windows.3.delta') && f.paths.includes('ext.b.flag'), f.paths.join(', '));
  f.bars[2].fields.ext.a = 99;
  assert.notStrictEqual(bars[i].ext.a, 99, 'a copy: the bars are never changed');
  assert.strictEqual(brokerFieldsAt(normalizeBars(PLAIN.slice(0, 400)), 399), null);
  // Only one bar of the three carries fields: the others are null, never a guess.
  const mixed = normalizeBars([...PLAIN.slice(0, 398), BROKER[398], PLAIN[399]]);
  assert.deepStrictEqual(brokerFieldsAt(mixed, 399).bars.map(x => x.fields === null), [true, false, true]);
  // A broker's large field keeps only its size.
  const big = normalizeBars(PLAIN.slice(0, 10).map((b, k) => (k === 9 ? { ...b, depth: 'x'.repeat(MAX_BYTES) } : b)));
  assert.match(brokerFieldsAt(big, 9).bars[2].omitted, new RegExp(`over ${MAX_BYTES}`));
  assert.deepStrictEqual(brokerFieldsAt(big, 9).paths, []);
  assert.strictEqual(brokerFieldsAt(big, 10), null, 'no bar');
});

test('no look-ahead: the fields at a bar are the same with the later bars present or cut at its close', () => {
  const bars = normalizeBars(BROKER);
  for (let i = 0; i < bars.length; i += 37) assert.deepStrictEqual(brokerFieldsAt(bars, i), brokerFieldsAt(bars.slice(0, i + 1), i), `bar ${i}`);
});

test('the summary line: each path with its value on each bar, oldest first; capped, the rest counted; none without fields', () => {
  const f = brokerFieldsAt(normalizeBars(BROKER.slice(0, 400)), 399);
  const line = brokerFieldsText(f);
  assert.ok(line.startsWith('- Broker bar fields (last 3 bars, oldest first): ext.a '), line);
  assert.ok(Buffer.byteLength(line) <= TEXT_MAX, `${Buffer.byteLength(line)} bytes`);
  assert.match(line, /; \+\d+ more\.$/, 'the rest counted');
  const bars = f.bars.map(b => b.fields);
  assert.ok(line.includes(`ext.a ${bars.map(x => x.ext.a).join('/')}`));
  assert.strictEqual(brokerFieldsText(null), null);
  assert.strictEqual(brokerFieldsText({ paths: [], bars: [] }), null);
  // One field too long for the cap on its own: the count, never a cut value.
  const long = { paths: ['a'], bars: [{ t: '1', fields: { a: 'x'.repeat(400) } }] };
  assert.strictEqual(brokerFieldsText(long), '- Broker bar fields (last 1 bars, oldest first): 1 field, too long for this line; not shown.');
});

test('in the briefing: m3.brokerFields from the broker\'s bars, null without them; the text differs only by the summary line, within its cap', () => {
  const BROKER_FIELDS_JSON_MAX = 1000;
  let most = 0;
  for (let n = 200; n <= BROKER.length; n += 97) {
    const build = bars => B.buildBriefing({ symbol: 'MNQ', bars: bars.slice(0, n), minutes: 3, blackouts: { items: [] } });
    const withF = build(BROKER);
    const without = build(PLAIN);
    const d = withF.sections.m3.data.brokerFields;
    assert.deepStrictEqual(d, brokerFieldsAt(normalizeBars(BROKER.slice(0, n)), n - 1));
    assert.strictEqual(without.sections.m3.data.brokerFields, null);
    const now = new Date(withF.closedAt);
    const lines = B.renderBriefing({ ...withF, builtAt: without.builtAt }, { now }).split('\n');
    const line = lines.find(l => l.startsWith('- Broker bar fields'));
    assert.strictEqual(line, brokerFieldsText(d, undefined, AT3));
    // As of the decision bar's close: the line names the bars it reads by their open times, and the last one's close.
    const lastT = d.bars[d.bars.length - 1].t;
    assert.ok(line.includes(`the bars opening ${d.bars.map(x => ET_CLOCK(x.t)).join('/')} ET, oldest first, the last closing ${ET_CLOCK(Date.parse(lastT) + 180000)} ET`), line);
    assert.strictEqual(Date.parse(lastT) + 180000, Date.parse(withF.closedAt), 'the last bar read closes at the briefing\'s close, never later or earlier');
    assert.strictEqual(lines.filter(l => l !== line).join('\n'), B.renderBriefing(without, { now }), `bar ${n - 1}: only the line differs`);
    assert.ok(Buffer.byteLength(line) <= TEXT_MAX);
    most = Math.max(most, Buffer.byteLength(JSON.stringify(d)));
  }
  assert.ok(most <= BROKER_FIELDS_JSON_MAX, `brokerFields is at most ${most} bytes of JSON`);
});

// The server's own words for its bar fields (get_server_config barFields): printed verbatim, with the values as the server says
// to show them (a ratio to another value of the bar, rounded); nothing printed or invented when the server gives none.
const WORDS = { 'flow.windows.3.delta': { meaning: 'the 3-bar window\'s net signed volume, as a share of the bar volume', per: 'v', digits: 3 }, 'ext.b.flag': { meaning: 'a flag the server sets' }, 'flow.ofiTrade': { meaning: 'the bar\'s trade-based pressure, -1 to 1', digits: 2 } };

test('barFieldDocsOf: the valid entries as the server gave them; none given is none (never invented); a bad one is left out and says why', () => {
  assert.deepStrictEqual(barFieldDocsOf({}), { docs: null, dropped: [] });
  assert.deepStrictEqual(barFieldDocsOf(null), { docs: null, dropped: [] });
  assert.deepStrictEqual(barFieldDocsOf({ barFields: WORDS }), { docs: WORDS, dropped: [] });
  const r = barFieldDocsOf({ barFields: { ...WORDS, 'x.y': { meaning: '' }, 'x.z': { meaning: 'w'.repeat(TEXT_MAX + 1) } } });
  assert.deepStrictEqual(r.docs, WORDS);
  assert.strictEqual(r.dropped.length, 2);
  assert.match(r.dropped.join(), /x\.y: meaning/);
  assert.match(r.dropped.join(), new RegExp(`x\\.z: meaning is over ${TEXT_MAX} characters`));
  const many = Object.fromEntries(Array.from({ length: 30 }, (_x, k) => [`f.${k}`, { meaning: `m${k}` }]));
  const cut = barFieldDocsOf({ barFields: many });
  assert.strictEqual(Object.keys(cut.docs).length, require('../../scripts/lib/tunables').runner().prompt.brokerFieldsShown);
  assert.strictEqual(cut.dropped.length, 30 - Object.keys(cut.docs).length);
  assert.deepStrictEqual(barFieldDocsOf({ barFields: [] }).docs, null);
});

test('barFieldDocsOf: twenty-three described fields with words at the character cap all print (the servers describe twenty-three once their stack-zone change merges), the twenty-fourth is dropped and says why', () => {
  const at = n => ({ barFields: Object.fromEntries(Array.from({ length: n }, (_x, k) => [`f.${k}`, { meaning: 'w'.repeat(TEXT_MAX) }])) });
  assert.strictEqual(require('../../scripts/lib/tunables').runner().prompt.brokerFieldsShown, 23);
  const all = barFieldDocsOf(at(23));
  assert.strictEqual(Object.keys(all.docs).length, 23);
  assert.deepStrictEqual(all.dropped, []);
  const over = barFieldDocsOf(at(24));
  assert.deepStrictEqual(over.dropped, ['f.23: over the 23 fields printed']);
});

// The reference servers' twenty-three described bar fields, as served (the stack zone, the runs' weakest ratio and the volume
// against the recent bars the last seven), at NQ prices with a run on one side per bar and the nulls the words state: every
// field's values print on the line, none cut by prompt.brokerFieldsBytes.
test('the servers\' twenty-three described fields, at NQ values with nulls over 3 bars, all print within prompt.brokerFieldsBytes', () => {
  const paths = ['delta', 'cvd', 'rthCvd', 'stackedBuy', 'stackedSell', 'poc', 'ofiTrade', 'ofiQuote', 'largeBuy', 'largeSell', 'complete', 'stackedBuyVolume',
    'stackedBuyVsNormal', 'stackedSellVolume', 'stackedSellVsNormal', 'normalMinutes', 'stackedBuyLow', 'stackedBuyHigh', 'stackedSellLow', 'stackedSellHigh',
    'stackedBuyMinRatio', 'stackedSellMinRatio', 'volumeVsRecent'].map(k => `flow.${k}`);
  const docs = Object.fromEntries(paths.map(p => [p, /large/.test(p) ? { per: 'flow.volume', digits: 3, meaning: 'w'.repeat(TEXT_MAX) } : /ofiTrade/.test(p) ? { digits: 2, meaning: 'w'.repeat(TEXT_MAX) } : { meaning: 'w'.repeat(TEXT_MAX) }]));
  const row = k => ({
    bv: 2100, sv: 1900, trades: 1530, volume: 4187, vwap: 21503.123456789, imbalance: 0.25037, windows: { 3: { ofiTrade: -0.12, delta: -1104 }, 5: { ofiTrade: -0.05, delta: -882 } },
    delta: [-12345, -1820, 3125][k], cvd: [-123456, -125276, -122151][k], rthCvd: [-18234, -20054, -16929][k], poc: [21503.25, 21498.75, 21507.5][k],
    ofiTrade: [-0.1473, -0.4412, 0.3871][k], ofiQuote: [-1250, -88, 1432][k], largeBuy: [612, 140, 1980][k], largeSell: [1180, 2210, 96][k], complete: true,
    stackedBuy: [0, null, 5][k], stackedSell: [4, null, 0][k], stackedBuyVolume: [0, null, 12880][k], stackedSellVolume: [9120, null, 0][k],
    stackedBuyVsNormal: [0, null, 13.07][k], stackedSellVsNormal: [12.11, null, 0][k], normalMinutes: [812, 815, 818][k],
    stackedBuyLow: [null, null, 21507.75][k], stackedBuyHigh: [null, null, 21508.75][k], stackedSellLow: [21496.25, null, null][k], stackedSellHigh: [21497.25, null, null][k],
    stackedBuyMinRatio: [null, null, 4.87][k], stackedSellMinRatio: [3.12, null, null][k], volumeVsRecent: [12.27, 0.84, 2.13][k],
  });
  const bars = [0, 1, 2].map(k => ({ ...cxBar(k), flow: row(k) }));
  const f = brokerFieldsAt(bars, 2, { docs });
  const line = brokerFieldsText(f, undefined, AT3);
  assert.ok(!/over the line's/.test(line), line);
  for (const p of paths) assert.ok(line.includes(`${p}${/large/.test(p) ? ' per flow.volume' : ''} `), `${p} printed: ${line}`);
  assert.ok(line.includes('flow.stackedBuyLow unknown (null)/unknown (null)/21507.75') || line.includes('flow.stackedBuyLow [unknown = null]: unknown/unknown/21507.75'), line);
});

// The reviewer's worst case: two of the three bars incomplete (every value null, each point unknown) and the third with both
// runs at NQ prices: every field still prints (prompt.brokerFieldsBytes holds it; 1200 cut volumeVsRecent and a run's ratio).
test('the twenty-three fields with two incomplete bars and both runs on the third all print within prompt.brokerFieldsBytes', () => {
  const paths = ['delta', 'cvd', 'rthCvd', 'stackedBuy', 'stackedSell', 'poc', 'ofiTrade', 'ofiQuote', 'largeBuy', 'largeSell', 'complete', 'stackedBuyVolume',
    'stackedBuyVsNormal', 'stackedSellVolume', 'stackedSellVsNormal', 'normalMinutes', 'stackedBuyLow', 'stackedBuyHigh', 'stackedSellLow', 'stackedSellHigh',
    'stackedBuyMinRatio', 'stackedSellMinRatio', 'volumeVsRecent'].map(k => `flow.${k}`);
  const docs = Object.fromEntries(paths.map(p => [p, /large/.test(p) ? { per: 'flow.volume', digits: 3, meaning: 'w' } : /ofiTrade/.test(p) ? { digits: 2, meaning: 'w' } : { meaning: 'w' }]));
  const full = { volume: 41870, delta: 13125, cvd: -1221510, rthCvd: -169290, poc: 21507.5, ofiTrade: 0.3871, ofiQuote: 14320, largeBuy: 19800, largeSell: 9600, complete: true,
    stackedBuy: 5, stackedSell: 6, stackedBuyVolume: 12880, stackedSellVolume: 11111, stackedBuyVsNormal: 13.07, stackedSellVsNormal: 14.44, normalMinutes: 818,
    stackedBuyLow: 21507.75, stackedBuyHigh: 21508.75, stackedSellLow: 21493.75, stackedSellHigh: 21494.75, stackedBuyMinRatio: 4.87, stackedSellMinRatio: 15.75, volumeVsRecent: 12.13 };
  const incomplete = Object.fromEntries(Object.keys(full).map(k => [k, k === 'complete' ? false : k === 'normalMinutes' ? 812 : null]));
  const bars = [incomplete, incomplete, full].map((flow, k) => ({ ...cxBar(k), flow }));
  const line = brokerFieldsText(brokerFieldsAt(bars, 2, { docs }), undefined, AT3);
  assert.ok(!/over the line's/.test(line), line);
  for (const p of paths) assert.ok(line.includes(`${p}${/large/.test(p) ? ' per flow.volume' : ''} `), `${p} printed: ${line}`);
});

test('never silent: a described field left out (over the cap) is named on the line, the served fields without words are counted, and one the bars do not carry is unknown (not served)', () => {
  const bars = normalizeBars(BROKER.slice(0, 400));
  const i = bars.length - 1;
  const docs = { ...WORDS, 'no.such': { meaning: 'a field the bars do not carry' } };
  const f = brokerFieldsAt(bars, i, { docs, leftOut: ['f.16: over the 16 fields printed'] });
  assert.deepStrictEqual(f.shown.map(s => s.path), Object.keys(docs), 'every described field, in the server\'s order');
  assert.deepStrictEqual(f.shown[3].values, [UK('not served'), UK('not served'), UK('not served')]);
  assert.strictEqual(f.undescribed, f.paths.filter(p => !Object.hasOwn(docs, p)).length);
  assert.ok(f.undescribed > 0);
  const line = brokerFieldsText(f, undefined, AT3);
  assert.ok(line.includes('no.such unknown (not served);'), line);
  assert.ok(line.includes(`+${f.undescribed} served fields without the broker's words, not shown`), line);
  assert.ok(line.endsWith('; not shown (1): f.16: over the 16 fields printed.'), line);
  assert.doesNotMatch(line, /\bnull\b(?!\))/, 'no bare null: a null value is unknown (null)');
});

test('the runner keeps what the server\'s words left out on the client, and the briefing line names it', async () => {
  const { barFieldDocsFrom } = require('../../scripts/lib/runner-wiring');
  const client = {};
  const many = Object.fromEntries(Array.from({ length: 24 }, (_x, k) => [`f.${k}`, { meaning: `m${k}` }]));
  const docs = await barFieldDocsFrom(client, { barFields: many }, () => {});
  assert.strictEqual(Object.keys(docs).length, 23);
  assert.deepStrictEqual(client.barFieldsLeftOut, ['f.23: over the 23 fields printed']);
  const b = B.buildBriefing({ symbol: 'MNQ', bars: BROKER.slice(0, 400), minutes: 3, blackouts: { items: [] }, barFieldDocs: WORDS, barFieldsLeftOut: client.barFieldsLeftOut });
  const line = B.renderBriefing(b, { now: new Date(b.closedAt) }).split('\n').find(l => l.startsWith('- Broker bar fields'));
  assert.ok(line.includes('not shown (1): f.23: over the 23 fields printed'), line);
});

test('with the server\'s words: only the described fields, each with its meaning verbatim and its values as the server says; the raw line otherwise', () => {
  const bars = normalizeBars(BROKER.slice(0, 400));
  const i = bars.length - 1;
  const f = brokerFieldsAt(bars, i, { docs: WORDS });
  assert.deepStrictEqual(f.shown.map(s => s.path), ['flow.windows.3.delta', 'ext.b.flag', 'flow.ofiTrade']);
  const d = f.shown[0];
  assert.strictEqual(d.meaning, WORDS['flow.windows.3.delta'].meaning);
  d.values.forEach((x, k) => {
    const b = bars[i - 2 + k];
    const raw = b.flow.windows[3].delta;
    assert.deepStrictEqual(x, raw === null ? UK('null') : Number((raw / b.v).toFixed(3)), `bar ${k}`);
  });
  assert.deepStrictEqual(f.shown[2].values, f.bars.map(b => (b.fields.flow.ofiTrade === null ? UK('null') : Number(b.fields.flow.ofiTrade.toFixed(2)))));
  assert.deepStrictEqual(f.shown[1].values, f.bars.map(b => b.fields.ext.b.flag));
  const line = brokerFieldsText(f);
  assert.ok(line.startsWith('- Broker bar fields as the broker describes them (last 3 bars, oldest first; the words are on the next line): flow.windows.3.delta per v '), line);
  assert.ok(!line.includes(WORDS['flow.ofiTrade'].meaning) && line.endsWith('.'), 'the values line carries no words');
  const words = brokerFieldWordsText(f);
  assert.ok(words.startsWith('- The broker\'s words for those fields: ') && words.includes(`flow.ofiTrade (${WORDS['flow.ofiTrade'].meaning})`) && words.includes(`flow.windows.3.delta per v (${WORDS['flow.windows.3.delta'].meaning})`) && words.endsWith('.'), words);
  assert.strictEqual(brokerFieldWordsText(brokerFieldsAt(bars, i)), null, 'no described fields: no words line');
  assert.strictEqual(brokerFieldWordsText(null), null);
  assert.doesNotMatch(line, /ext\.a|complete/, 'a field the server did not describe is not printed');
  // No words: the line as before, nothing invented. Words for a field the bars do not carry: unknown (not served), never left out.
  assert.strictEqual(brokerFieldsAt(bars, i, { docs: null }).shown, undefined);
  assert.deepStrictEqual(brokerFieldsAt(bars, i, { docs: { 'no.such': { meaning: 'm' } } }).shown[0].values, Array(3).fill(UK('not served')));
  assert.deepStrictEqual(brokerFieldsAt(bars, i, { docs: null }), brokerFieldsAt(bars, i));
});

test('a ratio is shown only when both values are there: no volume, a zero volume or a value that is not a number gives null or the value as served', () => {
  const mk = (v, x) => ({ t: '2026-01-01T00:00:00Z', o: 1, h: 2, l: 0, c: 1, v, f: { x } });
  const docs = { 'f.x': { meaning: 'm', per: 'v', digits: 1 } };
  const at = (v, x) => brokerFieldsAt([mk(v, x)], 0, { last: 1, docs }).shown[0].values[0];
  assert.strictEqual(at(200, 50), 0.3);
  assert.strictEqual(at(200, -50), -0.3);
  assert.deepStrictEqual(at(0, 5), UK('no v to divide by'));
  assert.deepStrictEqual(at(undefined, 5), UK('no v to divide by'));
  assert.deepStrictEqual(at(200, null), UK('null'));
  assert.strictEqual(at(200, 'n/a'), 'n/a');
  assert.strictEqual(at(3, true), true);
  // A tiny divisor never prints Infinity, and a divisor that is not above 0 gives no value.
  assert.deepStrictEqual(at(1e-320, 1e10), UK('not finite'));
  assert.deepStrictEqual(at(-200, 50), UK('no v to divide by'));
  assert.deepStrictEqual(at(5e-324, 1), UK('not finite'));
});

test('in the briefing: the summary line carries the server\'s words when given, in the JSON and the text; the other lines are unchanged', () => {
  const n = 400;
  const build = docs => B.buildBriefing({ symbol: 'MNQ', bars: BROKER.slice(0, n), minutes: 3, blackouts: { items: [] }, barFieldDocs: docs });
  const plain = build(null);
  const worded = build(WORDS);
  assert.deepStrictEqual(worded.sections.m3.data.brokerFields, brokerFieldsAt(normalizeBars(BROKER.slice(0, n)), n - 1, { docs: WORDS }));
  const now = new Date(worded.closedAt);
  const lines = B.renderBriefing({ ...worded, builtAt: plain.builtAt }, { now }).split('\n');
  const line = lines.find(l => l.startsWith('- Broker bar fields'));
  assert.strictEqual(line, brokerFieldsText(worded.sections.m3.data.brokerFields, undefined, AT3));
  assert.match(line, /describes them/);
  assert.strictEqual(lines[lines.indexOf(line) + 1], brokerFieldWordsText(worded.sections.m3.data.brokerFields), 'the words line directly after the values line');
  const base = B.renderBriefing(plain, { now }).split('\n');
  // The words line and the swings line (swing-fields.js) are the other additions; tests/lib/swing-fields.test.js pins the latter.
  assert.deepStrictEqual(lines.filter(l => l !== line && !l.startsWith('- The broker\'s words for') && !l.startsWith('- Swings and the broker') && !l.startsWith('- Session path')), base.filter(l => !l.startsWith('- Broker bar fields')));
});

test('wireRunner: the words the server gave (client.barFieldDocs) reach the briefing the runner writes; none given, the old line', async () => {
  const { wireRunner } = require('../../scripts/lib/runner-wiring');
  const { validateConfig } = require('../../scripts/lib/autotrader');
  const { tmpDir } = require('../helpers');
  const ROOT = require('path').resolve(__dirname, '..', '..');
  const bars = BROKER.slice(0, 400);
  const last = bars[bars.length - 1];
  const at = new Date(Date.parse(last.t) + 3 * 60000 + 2000);
  const run = async (barFieldDocs, barFieldsLeftOut) => {
    const home = tmpDir();
    const client = { barFieldDocs, barFieldsLeftOut, async activeContract(symbol) { return { id: symbol, tickSize: 0.25 }; }, async closedBars() { return bars; } };
    const cfg = validateConfig({ harness: 'custom', command: ['x', '{prompt}'], symbols: ['MNQ'], timeframe: 3, premarketAt: '', eodAt: '15:50@America/New_York', trigger: 'bar' });
    const runner = wireRunner({ cfg, root: ROOT, home, env: { FTH_HOME: home }, client, dataDir: require('path').join(home, 'bars'), now: () => at, runCycle: async () => ({ ok: true }), loadState: () => null, saveState: () => {}, killSwitchFile: require('path').join(home, 'STOP'), log: () => {}, event: () => {} });
    await runner.step();
    const b = B.readBriefing(home, 'MNQ');
    assert.ok(b, 'the runner wrote a briefing');
    return b.sections.m3.data.brokerFields;
  };
  const words = await run(WORDS);
  assert.deepStrictEqual(words.shown.map(s => s.path), Object.keys(WORDS));
  // What the server's words left out (client.barFieldsLeftOut, barFieldDocsFrom) reaches the line the runner's briefing prints.
  assert.deepStrictEqual((await run(WORDS, ['f.16: over the 16 fields printed'])).leftOut, ['f.16: over the 16 fields printed']);
  assert.strictEqual(words.shown[0].meaning, WORDS['flow.windows.3.delta'].meaning);
  assert.strictEqual((await run(null)).shown, undefined);
  assert.strictEqual((await run(undefined)).shown, undefined);
});

// One bar's described values (describedAt: a level line's probe bar). The approved four entries' shape (digits 2 on a
// signed share, a boolean, two shares per a dotted divisor at digits 3); synthetic values, distinct on every bar.
const FOUR = {
  'flow.ofiTrade': { meaning: 'signed share of the bar, -1 to 1', digits: 2 },
  'flow.complete': { meaning: 'true when the bar is complete' },
  'flow.largeBuy': { meaning: 'share of the bar in large prints, one side', per: 'flow.volume', digits: 3 },
  'flow.largeSell': { meaning: 'share of the bar in large prints, the other side', per: 'flow.volume', digits: 3 },
};
const flowBar = (i, flow) => ({ t: new Date(Date.parse('2026-04-27T13:30:00Z') + i * 180000).toISOString(), o: 1, h: 2, l: 0, c: 1, v: 100 + i, ...(flow === undefined ? {} : { flow }) });
const FLOWS = [
  { ofiTrade: 0.31, complete: true, largeBuy: 12, largeSell: 3, volume: 1000 },
  { ofiTrade: -0.42, complete: true, largeBuy: 8, largeSell: 40, volume: 2000 },
  { ofiTrade: null, complete: false, largeBuy: null, largeSell: null, volume: null },
  { ofiTrade: 0.05, complete: true, largeBuy: 0, largeSell: 9, volume: 3000 },
];

test('describedAt: the probe bar\'s values only, as the server says to show them, no meaning repeated; each bar its own', () => {
  const bars = FLOWS.map((f, i) => flowBar(i, f));
  // The paths' shared head said once (flow.{...}): the same labels in fewer bytes.
  assert.strictEqual(describedAt(bars, 0, FOUR), 'flow.{ofiTrade 0.31; complete true; largeBuy per flow.volume 0.012; largeSell per flow.volume 0.003}');
  assert.strictEqual(describedAt(bars, 1, FOUR), 'flow.{ofiTrade -0.42; complete true; largeBuy per flow.volume 0.004; largeSell per flow.volume 0.02}');
  assert.strictEqual(describedAt(bars, 3, FOUR), 'flow.{ofiTrade 0.05; complete true; largeBuy per flow.volume 0; largeSell per flow.volume 0.003}');
  assert.strictEqual(describedAt(bars, 0, { 'flow.ofiTrade': FOUR['flow.ofiTrade'], 'ext.flag': { meaning: 'm' } }), 'flow.ofiTrade 0.31; unknown (not served): ext.flag', 'no shared head: the full labels');
  for (let i = 0; i < bars.length; i += 1) {
    const text = describedAt(bars, i, FOUR);
    for (const e of Object.values(FOUR)) assert.ok(!text.includes(e.meaning), `bar ${i}: the meaning is the main line's, not repeated`);
    // The same values the main line's presentation gives for that one bar (one path for both lines).
    if (i === 2) continue; // the incomplete bar: its unknowns are grouped (the next test)
    const one = brokerFieldsAt(bars, i, { last: 1, docs: FOUR }).shown.map(s => s.values[0]);
    assert.strictEqual(text, `flow.{${Object.keys(FOUR).map((p, k) => `${p.slice(5)}${FOUR[p].per ? ` per ${FOUR[p].per}` : ''} ${one[k] && one[k].unknown ? `unknown (${one[k].unknown})` : String(one[k])}`).join('; ')}}`);
  }
});

test('describedAt: an incomplete bar prints the server\'s nulls as unknown (never 0, never a neighbour\'s value); a described field the bar lacks is unknown (not served); no fields or no docs: nothing', () => {
  const bars = FLOWS.map((f, i) => flowBar(i, f));
  assert.strictEqual(describedAt(bars, 2, FOUR), 'flow.{complete false; unknown (null): ofiTrade, largeBuy per flow.volume, largeSell per flow.volume}');
  // A zero or missing divisor gives unknown with why, never a share invented from another field.
  assert.strictEqual(describedAt([flowBar(0, { largeBuy: 5, volume: 0 })], 0, FOUR), 'flow.{unknown (not served): ofiTrade, complete, largeSell per flow.volume; unknown (no flow.volume to divide by): largeBuy per flow.volume}');
  assert.strictEqual(describedAt([flowBar(0, { largeBuy: 5 })], 0, { 'flow.largeBuy': FOUR['flow.largeBuy'] }), 'flow.largeBuy per flow.volume unknown (no flow.volume to divide by)');
  // A bar without fields of its own, between two with them: nothing for it.
  const gap = [flowBar(0, FLOWS[0]), flowBar(1), flowBar(2, FLOWS[1])];
  assert.strictEqual(describedAt(gap, 1, FOUR), 'unknown (no fields on this bar)', 'a probe bar without fields says so, never nothing');
  assert.strictEqual(describedAt(bars, 0, null), null, 'no docs: no values (unknown)');
  assert.strictEqual(describedAt(bars, 0, { 'no.such': { meaning: 'm' } }), 'no.such unknown (not served)');
  assert.strictEqual(describedAt(bars, 99, FOUR), null);
  assert.strictEqual(describedAt(bars, -1, FOUR), null);
});

test('describedAt: rounding as the server says (a tiny negative at 2 digits prints 0, its sign gone: neutral); whole fields within the byte budget, the rest counted', () => {
  const ofi = { 'flow.ofiTrade': FOUR['flow.ofiTrade'] };
  assert.strictEqual(describedAt([flowBar(0, { ofiTrade: -0.004 })], 0, ofi), 'flow.ofiTrade 0');
  assert.strictEqual(describedAt([flowBar(0, { ofiTrade: -0.006 })], 0, ofi), 'flow.ofiTrade -0.01');
  const bars = [flowBar(0, FLOWS[0])];
  const full = describedAt(bars, 0, FOUR);
  const two = `${full.split('; ').slice(0, 2).join('; ')}}`;
  assert.strictEqual(describedAt(bars, 0, FOUR, { maxBytes: Buffer.byteLength(two) }), `${two.slice(0, -1)}; +2 more not shown}`);
  assert.strictEqual(describedAt(bars, 0, FOUR, { maxBytes: 5 }), null, 'not even one whole field: nothing');
  assert.ok(Buffer.byteLength(full) <= require('../../scripts/lib/tunables').analysis().levelStates.fieldBytes, 'the four fit the line\'s budget');
});

// Review round 1: compact unknowns (a whole field unknown says so once; a per-point unknown is short, its reason once), the
// line never vanishes while the server describes fields, left-out entries named whether or not any entry printed, the line
// capped with the cut fields named, and the over-size reason.
const CX = {
  'flow.delta': { meaning: 'net' },
  'flow.cvd': { meaning: 'session sum' },
  'flow.rthCvd': { meaning: 'regular-session sum' },
};
const cxBar = (i, flow) => ({ t: new Date(Date.parse('2026-04-27T13:30:00Z') + i * 180000).toISOString(), o: 1, h: 2, l: 0, c: 1, v: 100, ...(flow === undefined ? {} : { flow }) });

test('compact unknowns: a field unknown on every bar for one reason prints once; a per-bar unknown takes the shorter of its why at each point or once after', () => {
  const bars = [cxBar(0, { delta: 5, cvd: null, rthCvd: null }), cxBar(1, { delta: null, cvd: null, rthCvd: null }), cxBar(2, { delta: 8, cvd: null, rthCvd: 3392 })];
  const line = brokerFieldsText(brokerFieldsAt(bars, 2, { docs: CX }), undefined, AT3);
  assert.ok(line.includes('flow.cvd unknown (null);'), line);
  assert.ok(line.includes('flow.rthCvd unknown (null)/unknown (null)/3392.'), line);
  // Many points (the session path's): the why said once after is the shorter form.
  const { seriesText } = require('../../scripts/lib/trading/broker-fields');
  assert.strictEqual(seriesText([null, null, null, 1, null].map(v => (v === null ? UK('null') : v))), '[unknown = null]: unknown/unknown/unknown/1/unknown');
  assert.ok(line.includes('flow.delta 5/unknown (null)/8;'), 'one unknown point: its why there, the shorter form');
  assert.ok(!line.includes('unknown (null)/unknown (null)/unknown (null)'), 'a field unknown on every bar is said once, never per bar');
});

test('the server describes fields but the last 3 bars carry none: the line says so, never vanishes; no words and no fields: no line', () => {
  const bars = [cxBar(0), cxBar(1), cxBar(2)];
  const f = brokerFieldsAt(bars, 2, { docs: CX });
  assert.ok(f, 'a result, not null');
  const line = brokerFieldsText(f, undefined, AT3);
  assert.ok(line.startsWith('- Broker bar fields as the broker describes them (') && line.endsWith(': all 3 described fields unknown (no fields on this bar).'), line);
  assert.strictEqual(brokerFieldsAt(bars, 2), null, 'no words, no fields: nothing to say');
});

test('left-out entries are named when no entry printed too (every entry dropped), with or without fields on the bars', () => {
  const left = ['f.0: meaning is over 250 characters', 'f.1: meaning is over 250 characters'];
  const withFields = brokerFieldsAt([cxBar(0, { delta: 1 })], 0, { last: 1, leftOut: left });
  assert.ok(brokerFieldsText(withFields).includes('not shown (2): f.0: meaning is over 250 characters; f.1: meaning is over 250 characters'), brokerFieldsText(withFields));
  const none = brokerFieldsAt([cxBar(0)], 0, { last: 1, leftOut: left });
  assert.ok(none && brokerFieldsText(none).includes('not shown (2): f.0'), JSON.stringify(none));
});

test('the described values line is capped at prompt.brokerFieldsBytes, whole fields; the cut ones counted and named up to prompt.brokerFieldChars', () => {
  const cap = require('../../scripts/lib/tunables').runner().prompt.brokerFieldsBytes;
  const docs = Object.fromEntries(Array.from({ length: 23 }, (_x, k) => [`ext.aVeryLongFieldNameThatTakesRoom${k}`, { meaning: 'm' }]));
  const ext = Object.fromEntries(Array.from({ length: 23 }, (_x, k) => [`aVeryLongFieldNameThatTakesRoom${k}`, 123456789.123 + k]));
  const bars = [0, 1, 2].map(i => ({ ...cxBar(i), ext }));
  const line = brokerFieldsText(brokerFieldsAt(bars, 2, { docs }), undefined, AT3);
  const m = /not shown \((\d+)\): (.*)\.$/.exec(line);
  assert.ok(m, line);
  assert.ok(Buffer.byteLength(line.slice(0, line.indexOf('; not shown ('))) <= cap + 200, 'the values within the cap (the head aside)');
  assert.ok(Number(m[1]) > 0 && new RegExp(`aVeryLongFieldNameThatTakesRoom\\d+: over the line's ${cap} bytes`).test(m[2]), m[2]);
  assert.ok(Buffer.byteLength(m[2]) <= TEXT_MAX + 20, 'the names within brokerFieldChars, the rest counted');
  // Many left out: the count, the names within brokerFieldChars, the rest counted.
  const many = Array.from({ length: 30 }, (_x, k) => `f.${k}: over the 16 fields printed`);
  const t = brokerFieldsText(brokerFieldsAt([cxBar(0, { delta: 1 })], 0, { last: 1, docs: { 'flow.delta': CX['flow.delta'] }, leftOut: many }));
  const nm = /not shown \(30\): (.*); \+(\d+) more\.$/.exec(t);
  assert.ok(nm && Buffer.byteLength(nm[1]) <= TEXT_MAX && Number(nm[2]) > 0, t);
});

test('a bar over brokerFieldsBytes: its described values are unknown with the size, never a value', () => {
  const big = { delta: 1, pad: 'x'.repeat(MAX_BYTES) };
  const f = brokerFieldsAt([cxBar(0, { delta: 2 }), cxBar(1, big)], 1, { last: 2, docs: { 'flow.delta': CX['flow.delta'] } });
  const v = f.shown[0].values[1];
  assert.match(v.unknown, new RegExp(`^\\d+ bytes of fields, over ${MAX_BYTES}$`));
  assert.ok(brokerFieldsText(f).includes(`flow.delta 2/unknown (${v.unknown})`), brokerFieldsText(f));
});

test('describedAt: the fields unknown for one reason are grouped once, so an incomplete bar keeps every field on the line', () => {
  const docs = Object.fromEntries(['delta', 'cvd', 'rthCvd', 'poc', 'ofiTrade', 'complete'].map(k => [`flow.${k}`, { meaning: k }]));
  const inc = describedAt([cxBar(0, { delta: null, cvd: null, rthCvd: null, poc: null, ofiTrade: null, complete: false })], 0, docs);
  assert.strictEqual(inc, 'flow.{complete false; unknown (null): delta, cvd, rthCvd, poc, ofiTrade}');
  assert.strictEqual(describedAt([cxBar(0, { delta: 5, cvd: null, rthCvd: 7, poc: 1, ofiTrade: 0.1, complete: true })], 0, docs), 'flow.{delta 5; rthCvd 7; poc 1; ofiTrade 0.1; complete true; unknown (null): cvd}');
  assert.strictEqual(describedAt([cxBar(0, { delta: null, cvd: null, rthCvd: null, poc: null, ofiTrade: null, complete: null })], 0, docs), 'unknown (null)', 'every field unknown for one reason: said once');
});

// Review round 2.
const R2 = require('../../scripts/lib/trading/broker-fields');

test('round 2 A: a Level line counts the hidden FIELDS (not reason groups) and names them when they fit', () => {
  const docs = Object.fromEntries(['delta', 'cvd', 'rthCvd', 'poc', 'ofiTrade', 'complete'].map(k => [`flow.${k}`, { meaning: k }]));
  const bars = [cxBar(0, { delta: 512, cvd: null, rthCvd: null, poc: null, ofiTrade: 0.25, complete: true })];
  const full = describedAt(bars, 0, docs, { maxBytes: 9999 });
  assert.strictEqual(full, 'flow.{delta 512; ofiTrade 0.25; complete true; unknown (null): cvd, rthCvd, poc}');
  // Room for the known values only: the hidden group is 3 fields, named when the names fit, else counted as 3.
  const named = describedAt(bars, 0, docs, { maxBytes: Buffer.byteLength('flow.{delta 512; ofiTrade 0.25; complete true; not shown (3): cvd, rthCvd, poc}') });
  assert.strictEqual(named, 'flow.{delta 512; ofiTrade 0.25; complete true; not shown (3): cvd, rthCvd, poc}');
  const counted = describedAt(bars, 0, docs, { maxBytes: Buffer.byteLength('flow.{delta 512; ofiTrade 0.25; complete true; +3 more not shown}') });
  assert.strictEqual(counted, 'flow.{delta 512; ofiTrade 0.25; complete true; +3 more not shown}');
});

test('round 2 B: every entry dropped (no words): the raw values come first, the left-out names take only what is left, then a count', () => {
  const left = Array.from({ length: 12 }, (_x, k) => `f.${k}: meaning is over 250 characters`);
  const f = brokerFieldsAt([cxBar(0, { delta: 1, cvd: 2 })], 0, { last: 1, leftOut: left });
  const line = brokerFieldsText(f);
  assert.ok(line.includes('flow.cvd 2; flow.delta 1; not shown (12)'), line);
  assert.ok(Buffer.byteLength(line) <= TEXT_MAX + 120, `${Buffer.byteLength(line)} bytes`);
  assert.match(line, /; \+\d+ more\.$/);
});

test('round 2 E and G: a reason never sits right after a real value; with two reasons each unknown point carries its own', () => {
  const U = R2.unknownOf;
  // One reason, many unknown points: the note goes before the series.
  assert.strictEqual(R2.seriesText([U('null'), U('null'), U('null'), 1178, 2843]), '[unknown = null]: unknown/unknown/unknown/1178/2843');
  // One unknown point: its reason on it.
  assert.strictEqual(R2.seriesText([5, U('null'), 8]), '5/unknown (null)/8');
  // Two reasons: each point its own.
  assert.strictEqual(R2.seriesText([U('null'), 3, U('not served'), U('null')]), 'unknown (null)/3/unknown (not served)/unknown (null)');
  for (const s of [R2.seriesText([U('null'), U('null'), 1, 2]), R2.seriesText([1, U('null'), U('null')])]) assert.doesNotMatch(s, /\d \(unknown/, s);
});

test('round 2 F: a served value shaped like the harness\'s unknown never passes as one; a served object prints unknown (not printable)', () => {
  const forged = { unknown: 'the server says so' };
  const docs = { 'flow.delta': { meaning: 'net' }, 'flow.cvd': { meaning: 'sum' } };
  const bars = [cxBar(0, { delta: forged, cvd: 3 }), cxBar(1, { delta: 4, cvd: 5 })];
  const line = brokerFieldsText(brokerFieldsAt(bars, 1, { last: 2, docs }));
  assert.ok(line.includes('flow.delta unknown (not printable)/4'), line);
  assert.ok(!line.includes('the server says so'));
  assert.ok(describedAt(bars, 0, docs).includes('unknown (not printable): delta'), describedAt(bars, 0, docs));
  const raw = brokerFieldsText(brokerFieldsAt(bars, 1, { last: 2 }));
  assert.ok(raw.includes('flow.delta unknown (not printable)/4') && !raw.includes('unknown (the server says so)'), raw);
  assert.strictEqual(R2.isUnknown(forged), false, 'a plain served object is not the harness\'s marker');
  assert.strictEqual(R2.isUnknown(R2.unknownOf('null')), true);
});

test('round 3: the production round trip (write the briefing file, read it, render) keeps the harness\'s unknown as unknown (null), never a JSON object', () => {
  const { tmpDir } = require('../helpers');
  const home = tmpDir();
  const docs = { 'flow.delta': { meaning: 'net' }, 'flow.cvd': { meaning: 'sum' } };
  const bars = BROKER.slice(0, 400).map((b, i) => (i >= 397 ? { ...b, flow: { ...b.flow, delta: 5, cvd: null } } : b));
  const built = B.buildBriefing({ symbol: 'MNQ', bars, minutes: 3, blackouts: { items: [] }, barFieldDocs: docs });
  B.writeBriefing(home, built);
  const back = B.readBriefing(home, 'MNQ');
  const line = B.renderBriefing(back, { now: new Date(back.closedAt) }).split('\n').find(l => l.startsWith('- Broker bar fields'));
  assert.ok(line.includes('flow.cvd unknown (null)'), line);
  assert.doesNotMatch(line, /\{"unknown"/, 'never the marker as JSON');
});

test('round 3: no left-out name fits: just the count, never an empty list', () => {
  const left = ['f.0: '.padEnd(400, 'x'), 'f.1: '.padEnd(400, 'y'), 'f.2: '.padEnd(400, 'z')];
  const line = brokerFieldsText(brokerFieldsAt([cxBar(0, { delta: 1 })], 0, { last: 1, leftOut: left }));
  assert.ok(line.endsWith('; not shown (3).'), line);
  assert.doesNotMatch(line, /not shown \(\d+\): ;/);
});
