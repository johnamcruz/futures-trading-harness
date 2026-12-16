'use strict';

// The session's path of the server's described values (trading/session-path.js): the bar closing each 15 minutes of the current session
// so far, the last N, the first K described fields, the latest closed bar apart; closed bars only, nothing before the session start.
const test = require('node:test');
const assert = require('node:assert');
const UK = require('../../scripts/lib/trading/broker-fields').unknownOf;
const { sessionPathOf, sessionPathLine } = require('../../scripts/lib/trading/session-path');
const T = require('../../scripts/lib/tunables');

const CFG = () => T.analysis().sessionPath;
// Generic test names. Server order: the first is the most important.
const DOCS = {
  'g.first': { meaning: 'the first described value' },
  'g.second': { meaning: 'the second', digits: 1 },
  'g.third': { meaning: 'the third' },
  'g.fourth': { meaning: 'the fourth, beyond the first K' },
};
// 3-minute bars from 16:00 ET (20:00Z); the session (18:00 ET) begins at bar 40; each bar's values name its index.
const START = Date.parse('2026-04-27T20:00:00Z');
const bar = (i, extra = {}) => ({ t: new Date(START + i * 180000).toISOString(), o: 1, h: 2, l: 0, c: 1, v: 10, g: { first: i, second: i + 0.04, third: -i, fourth: 7 }, ...extra });
const bars = n => Array.from({ length: n }, (_, i) => bar(i));
const FROM = 40;
const OPT = { sessionFrom: FROM, minutes: 3 };

test('the bar closing each 15 minutes of the session so far, the last N, oldest first; the session start is the boundary', () => {
  const b = bars(100);
  const d = sessionPathOf(b, DOCS, OPT);
  const closes = d.points.map(p => (Date.parse(p.t) + 3 * 60000) % (15 * 60000));
  assert.ok(closes.every(c => c === 0), 'each point is a bar that closes on a quarter hour');
  assert.ok(d.points.length <= CFG().points && d.points.length > 0);
  assert.deepStrictEqual(d.points.map(p => p.index), [...d.points.map(p => p.index)].sort((a, c) => a - c));
  assert.ok(d.points.every(p => p.index >= FROM && p.index < b.length - 1), 'this session only, and never the latest bar as a point');
  // The 15-minute closes of 3-minute bars are every 5th bar: bars 44, 49, ... (closing 18:15, 18:30 ...).
  assert.deepStrictEqual(d.points.map(p => p.index), [59, 64, 69, 74, 79, 84, 89, 94].slice(-CFG().points).filter(i => i < 99));
  assert.strictEqual(d.sessionFrom, FROM);
});

test('the first K described fields, in the server\'s order; the rest are left out', () => {
  const d = sessionPathOf(bars(100), DOCS, OPT);
  assert.deepStrictEqual(d.paths, ['g.first', 'g.second', 'g.third'].slice(0, CFG().fields));
  assert.ok(!d.paths.includes('g.fourth'));
  assert.deepStrictEqual(d.points.map(p => p.values['g.first']), d.points.map(p => p.index));
  assert.strictEqual(d.points[0].values['g.second'], d.points[0].index + 0.0, 'presented as the server says (1 digit)');
});

test('the latest closed bar stands apart as now, with its own values', () => {
  const b = bars(100);
  const d = sessionPathOf(b, DOCS, OPT);
  assert.deepStrictEqual([d.now.t, d.now.values['g.first']], [b[99].t, 99]);
});

test('no look-ahead: every point of a shorter run is the same point, with the same values, in a longer one; later bars change nothing earlier', () => {
  const b = bars(120);
  for (const n of [60, 75, 90]) {
    const short = sessionPathOf(b.slice(0, n), DOCS, OPT);
    const long = sessionPathOf(b.slice(0, n + 20), DOCS, { ...OPT, points: 100 });
    for (const p of short.points) assert.deepStrictEqual(long.points.find(q => q.index === p.index), p, `bar ${p.index} at n=${n}`);
    assert.strictEqual(short.now.t, b[n - 1].t, 'now is the last bar given, never a later one');
  }
});

test('the session boundary: bars before the session start are never points (a young session has few, none before)', () => {
  const young = sessionPathOf(bars(60), DOCS, OPT);
  assert.ok(young.points.every(p => p.index >= FROM));
  assert.deepStrictEqual(young.points.map(p => p.index), [44, 49, 54]);
  // No closed quarter hour yet in the session: only now (or null when the bar has none).
  const first = sessionPathOf(bars(43), DOCS, OPT);
  assert.deepStrictEqual(first.points, []);
  assert.ok(first.now);
});

test('a null field is shown as null; a bar without the fields has null values; nothing described: null', () => {
  const b = bars(100);
  b[59] = { ...b[59], g: { first: null, second: 1, third: 2, fourth: 3 } };
  b[64] = bar(64);
  delete b[64].g;
  const d = sessionPathOf(b, DOCS, OPT);
  assert.deepStrictEqual(d.points.find(p => p.index === 59).values['g.first'], UK('null'));
  assert.deepStrictEqual(d.points.find(p => p.index === 64).values['g.first'], UK('no fields on this bar'), 'a bar without fields: unknown, never a neighbour\'s');
  assert.strictEqual(sessionPathOf(bars(100), null, OPT), null);
  assert.deepStrictEqual(sessionPathOf(bars(100), { 'no.such': { meaning: 'm' } }, OPT).now.values, { 'no.such': UK('not served') }, 'described, never served: unknown (not served), never silent');
  assert.strictEqual(sessionPathOf(bars(100).map(x => ({ ...x, g: undefined })), DOCS, OPT), null);
  assert.strictEqual(sessionPathOf([], DOCS, { sessionFrom: 0, minutes: 3 }), null);
});

test('the line: the session start named, one entry per field across the quarter hours then the latest bar; times in ET; no words', () => {
  const d = sessionPathOf(bars(100), DOCS, OPT);
  const line = sessionPathLine(d, { et: iso => `T${iso.slice(11, 16)}`, maxBytes: 99999 });
  assert.ok(line.startsWith('- Session path'), line);
  // Labelled by the bar's OPEN time (the Level and Swings lines' convention), the latest bar too: bar 59 opens 18:57 + ... on this fixture.
  const open = i => `T${new Date(START + i * 180000).toISOString().slice(11, 16)}`;
  assert.match(line, /the last 8 quarter hours of this session/, 'truncated: the last N, not since the start');
  assert.ok(line.includes(`g.first ${open(59)} 59 -> ${open(64)} 64`), line);
  assert.ok(line.includes(`-> latest bar (${open(99)}) 99`), line);
  assert.match(line, /the first 3 described fields/);
  // Not truncated: since the session start.
  assert.match(sessionPathLine(sessionPathOf(bars(70), DOCS, OPT), { et: iso => `T${iso.slice(11, 16)}`, maxBytes: 99999 }), /since the session start \(T22:00 ET\)/);
  for (const e of Object.values(DOCS)) assert.ok(!line.includes(e.meaning), 'the words are on the words line');
  assert.ok(!/g\.fourth/.test(line));
  assert.strictEqual(sessionPathLine(null), null);
});

test('the byte cap: whole fields, the rest counted; the first field always stands', () => {
  const d = sessionPathOf(bars(100), DOCS, OPT);
  const full = sessionPathLine(d, { maxBytes: 99999 });
  const cut = sessionPathLine(d, { maxBytes: 1 });
  assert.ok(Buffer.byteLength(cut) < Buffer.byteLength(full) && /; \+\d more fields? not shown\.$/.test(cut) && cut.includes('g.first'), cut);
  assert.match(cut, /the first 1 described field in/, 'the head counts the fields shown, not the fields asked for');
  assert.ok(Buffer.byteLength(sessionPathLine(d)) <= CFG().lineBytes, 'the config\'s cap (head included) holds for the defaults');
});

// In the briefing: one summary line under the swings line, only when the server describes fields; every other line byte for byte.
const B = require('../../scripts/lib/trading/briefing');
const G = require('../fixtures/golden-bars');
const BROKER = G.served(G.broker(G.load(G.SERIES.find(s => s.label === 'MNQ 3m')))).slice(0, 480);
const WORDS = { 'flow.ofiTrade': { meaning: 'pressure, -1 to 1', digits: 2 }, 'ext.b.flag': { meaning: 'a flag the server sets' } };
const build = docs => B.buildBriefing({ symbol: 'MNQ', bars: BROKER, minutes: 3, blackouts: { items: [] }, ...(docs ? { barFieldDocs: docs } : {}) });

test('the briefing: the path as data and one summary line; none without described fields; no line moves', () => {
  const worded = build(WORDS);
  const plain = build(null);
  const now = new Date(worded.closedAt);
  const lines = B.renderBriefing({ ...worded, builtAt: plain.builtAt }, { now }).split('\n');
  const mine = lines.filter(l => l.startsWith('- Session path'));
  assert.strictEqual(mine.length, 1);
  assert.ok(worded.sections.m3.data.sessionPath.points.length > 0);
  assert.deepStrictEqual(worded.sections.m3.data.sessionPath.paths, ['flow.ofiTrade', 'ext.b.flag']);
  assert.ok(!/ sessionPath: /.test(B.renderBriefing(worded, { now }).split('Detail by timeframe:')[1]), 'said once, in the summary');
  assert.strictEqual(plain.sections.m3.data.sessionPath, null);
  const base = B.renderBriefing(plain, { now }).split('\n');
  const other = l => !/^- (Session path|Swings and the broker|Broker bar fields|The broker's words|Level )/.test(l);
  assert.deepStrictEqual(lines.filter(other), base.filter(other));
});

test('bars whose minutes do not divide the sampling interval print nothing (a 4-minute bar rarely closes on a quarter hour)', () => {
  assert.strictEqual(sessionPathOf(bars(100), DOCS, { ...OPT, minutes: 4 }), null);
  assert.ok(sessionPathOf(bars(100), DOCS, { ...OPT, minutes: 5 }));
  assert.ok(sessionPathOf(bars(100), DOCS, { ...OPT, minutes: 3 }));
});

test('five-digit running values: the three fields the readings use all fit the line\'s cap, with 8 closes', () => {
  const big = bars(100).map((x, i) => ({ ...x, g: { first: -12345 - i, second: 23456 + i, third: -34567 - i, fourth: 1 } }));
  const line = sessionPathLine(sessionPathOf(big, DOCS, OPT), { et: iso => iso.slice(11, 16) });
  assert.match(line, /g\.third /, line);
  assert.ok(!/more field/.test(line), line);
  assert.ok(Buffer.byteLength(line) <= CFG().lineBytes, `${Buffer.byteLength(line)} bytes`);
});

test('a frame briefing (15m up, built from the runner\'s) never carries a session path: buildFrameBriefing is given no described fields', () => {
  const first = build(WORDS);
  assert.ok(first.sections.m3.data.sessionPath, 'the runner\'s briefing has one');
  const f = B.buildFrameBriefing({ symbol: 'MNQ', bars: BROKER.filter((_, i) => i % 5 === 0), minutes: 15, first, lane: false, blackouts: { items: [] } });
  assert.strictEqual(f.sections.bar.data.sessionPath, null);
  assert.ok(!B.renderBriefing(f, { now: new Date(f.closedAt) }).split('\n').some(l => l.startsWith('- Session path')));
});

test('the briefing hands the session path the fields the Broker bar fields line printed: a described field the last 3 bars lack is printed there unknown (not served), and so is on the path', () => {
  const old = BROKER.map((b, i) => (i < BROKER.length - 3 ? { ...b, x: { gone: i } } : b));
  const docs = { ...WORDS, 'x.gone': { meaning: 'a field only the older bars carry' } };
  const b = B.buildBriefing({ symbol: 'MNQ', bars: old, minutes: 3, blackouts: { items: [] }, barFieldDocs: docs });
  const gone = b.sections.m3.data.brokerFields.shown.find(s => s.path === 'x.gone');
  assert.deepStrictEqual(gone.values, Array(3).fill(UK('not served')), 'printed unknown (not served) on the Broker bar fields line');
  assert.deepStrictEqual(b.sections.m3.data.sessionPath.paths, ['flow.ofiTrade', 'ext.b.flag', 'x.gone'], 'the first K described fields, in the server\'s order, the one not served now among them');
  assert.ok(JSON.stringify(b.sections.m3.data.swingValues || {}).includes('x.gone'), 'and on the swings (its older values differ)');
});

test('review round 1: the real-render shape (session cvd null all session, rthCvd null before the RTH open): rthCvd stays on the line', () => {
  // As 2024-03-05 09:48 and 2024-04-16 10:03 ET rendered: delta, cvd, rthCvd first; cvd null at every point, rthCvd null until
  // the 09:30 ET open, four-digit values after; the real lineBytes. Before the compact form, `unknown (null)` per point pushed
  // rthCvd off ("+1 more field not shown").
  const docs = { 'flow.delta': { meaning: 'net' }, 'flow.cvd': { meaning: 'session sum' }, 'flow.rthCvd': { meaning: 'regular-session sum' }, 'flow.poc': { meaning: 'poc' } };
  const S0 = Date.parse('2024-03-05T13:00:00Z'); // 08:00 ET
  const rth = Date.parse('2024-03-05T14:30:00Z');
  const b = Array.from({ length: 70 }, (_, i) => {
    const t = S0 + i * 180000;
    return { t: new Date(t).toISOString(), o: 1, h: 2, l: 0, c: 1, v: 10, flow: { delta: -1000 - i * 13, cvd: null, rthCvd: t + 180000 > rth ? -2000 - i * 17 : null, poc: 18076.25 } };
  });
  const d = sessionPathOf(b, docs, { sessionFrom: 0, minutes: 3 });
  const line = sessionPathLine(d, { et: iso => new Date(iso).toISOString().slice(11, 16) });
  assert.ok(Buffer.byteLength(line) <= CFG().lineBytes, `${Buffer.byteLength(line)} bytes`);
  assert.ok(line.includes('flow.cvd unknown (null)'), line);
  assert.match(line, /flow\.rthCvd .*latest bar/, 'rthCvd stays on the line');
  assert.doesNotMatch(line, /\+\d+ more field/, line);
});

test('round 2 G: on the real-render shape the reason sits before the field\'s points, never right after a real value', () => {
  const docs = { 'flow.delta': { meaning: 'net' }, 'flow.cvd': { meaning: 'session sum' }, 'flow.rthCvd': { meaning: 'regular-session sum' } };
  const S0 = Date.parse('2024-05-08T12:00:00Z');
  const rth = Date.parse('2024-05-08T13:30:00Z');
  const b = Array.from({ length: 50 }, (_, i) => { const t = S0 + i * 180000; return { t: new Date(t).toISOString(), o: 1, h: 2, l: 0, c: 1, v: 10, flow: { delta: 100 - i, cvd: -3000 + i, rthCvd: t + 180000 > rth ? 1000 + i : null } }; });
  const line = sessionPathLine(sessionPathOf(b, docs, { sessionFrom: 0, minutes: 3 }), { et: iso => new Date(iso).toISOString().slice(11, 16) });
  assert.match(line, /flow\.rthCvd \[unknown = null\]: \d\d:\d\d unknown -> /, line);
  assert.doesNotMatch(line, /-?\d \(unknown/, 'no reason right after a real value');
});
