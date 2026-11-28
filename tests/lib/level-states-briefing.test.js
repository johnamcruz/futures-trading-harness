'use strict';

// The level states in the briefing (trading/briefing.js, level-states.js): one line per level in the summary, only additions to
// what the briefing said before, none on a frame; when the server describes its bar fields, a swept or held-absorbed state's
// line ends with the probe bar's VALUES (broker-fields.js describedAt), naming that bar, the meanings said once on the
// Broker bar fields line.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const B = require('../../scripts/lib/trading/briefing');
const LS = require('../../scripts/lib/trading/level-states');
const { describedAt } = require('../../scripts/lib/trading/broker-fields');
const { normalizeBars } = require('../../scripts/lib/trading/indicators');
const { readBarsArg } = require('../../scripts/lib/backtest/data');
const { defaultRoundSteps } = require('../../scripts/lib/trading/round-numbers');
const T = require('../../scripts/lib/tunables');
const G = require('../fixtures/golden-bars');
const BEFORE = require('../fixtures/level-states/briefing-before.json');

const BARS = readBarsArg(path.join(__dirname, '..', 'fixtures', 'parity', 'NQ-3m.csv'));
const STEPS = defaultRoundSteps();
const build = (n, extra = {}) => B.buildBriefing({ symbol: 'NQ', bars: BARS.slice(0, n), minutes: 3, roundSteps: STEPS, ...extra });
const NOW = new Date('2021-01-01T00:00:00Z');
const LEVEL = /^- Level /;
const BROKER = G.served(G.broker(G.load(G.SERIES.find(s => s.label === 'MNQ 3m'))));
// The server's words in the approved shape (a signed share at 2 digits, a boolean); the fixture bars carry both.
const DOCS = { 'flow.ofiTrade': { meaning: 'signed share of the bar, -1 to 1', digits: 2 }, 'flow.complete': { meaning: 'true when the bar is complete' } };
const etClock = iso => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
const withValues = s => s.state.startsWith('swept') || s.state === 'held-absorbed';
const described = (n, docs = DOCS, bars = BROKER) => B.buildBriefing({ symbol: 'MNQ', bars: bars.slice(0, n), minutes: 3, blackouts: { items: [] }, barFieldDocs: docs });
// A fixture briefing (880 bars) with a quiet `held` state (no values) and a swept one whose probe bar is older than the last
// 3 bars (so the probe bar is neither the last bar nor one the main line shows): the tests below assert both are there.
const N = 880;

test('every line the briefing said before is still there, in order, byte for byte: the level lines are additions only', () => {
  for (const [n, before] of Object.entries(BEFORE.renders)) {
    const now = B.renderBriefing(build(Number(n)), { now: NOW }).split('\n');
    const added = now.filter(l => LEVEL.test(l));
    assert.ok(added.length > 0 && added.length <= T.analysis().levelStates.maxLevels, `${n}: ${added.length} level lines`);
    assert.deepStrictEqual(now.filter(l => !LEVEL.test(l)), before.split('\n'), `${n}`);
  }
});

test('the states are data in the runner briefing, named from the set, one line each, never repeated in the detail', () => {
  const b = build(1300);
  const states = b.sections.m3.data.levelStates;
  assert.ok(Array.isArray(states) && states.length > 0);
  for (const s of states) assert.ok(LS.STATES.includes(s.state) && T.analysis().levelStates.levels[s.name] === s.side, s.name);
  const text = B.renderBriefing(b, { now: NOW });
  assert.strictEqual(text.split('\n').filter(l => LEVEL.test(l)).length, states.length);
  assert.ok(!/ levelStates: /.test(text.split('Detail by timeframe:')[1]), 'said once, in the summary');
});

test('a frame (15m up) has no level states: the session facts are the runner\'s', () => {
  const first = build(1300);
  const f = B.buildFrameBriefing({ symbol: 'NQ', bars: BARS.slice(0, 1300).filter((_, i) => i % 5 === 0), minutes: 15, first, lane: false, roundSteps: STEPS });
  assert.ok(!('levelStates' in f.sections.bar.data));
});

test('causal: bars after the briefing\'s last bar change nothing in it', () => {
  const poison = BARS.slice(0, 1300).concat(BARS.slice(1300).map(b => ({ ...b, h: b.h + 500, l: b.l - 500, v: b.v * 50 })));
  assert.deepStrictEqual(build(1300).sections.m3.data.levelStates, B.buildBriefing({ symbol: 'NQ', bars: poison.slice(0, 1300), minutes: 3, roundSteps: STEPS }).sections.m3.data.levelStates);
});

test('a server that describes fields: a swept or held-absorbed line ends with ITS probe bar\'s values, naming that bar; the meanings only on the Broker bar fields line', () => {
  const b = described(N);
  const states = b.sections.m3.data.levelStates;
  assert.ok(states.some(s => s.state === 'held'), 'a held state, which prints no values');
  assert.ok(states.some(s => s.fields && s.barsAgo >= 3), 'a probe bar older than the main line\'s 3 bars');
  const bars = normalizeBars(BROKER.slice(0, N));
  const lines = B.renderBriefing(b, { now: NOW }).split('\n');
  const main = lines.find(l => l.startsWith('- Broker bar fields as the broker describes them'));
  for (const e of Object.values(DOCS)) assert.ok(main.includes(`(${e.meaning})`), 'the meanings, once, on the main line');
  for (const s of b.sections.m3.data.levelStates) {
    if (!withValues(s)) { assert.ok(!('fields' in s), `${s.state}: no values`); continue; }
    // Alignment (G4): the values are bar `index`'s, the bar the state names (its time and its ago).
    assert.strictEqual(s.at, bars[s.index].t);
    assert.strictEqual(s.barsAgo, bars.length - 1 - s.index, 'the line\'s "ago" is the probe bar\'s');
    assert.strictEqual(s.fields, describedAt(bars, s.index, DOCS, { maxBytes: T.analysis().levelStates.fieldBytes }));
    const f = bars[s.index].flow;
    assert.strictEqual(s.fields, `flow.ofiTrade ${f.ofiTrade === null ? 'null' : String(Number(f.ofiTrade.toFixed(2)))}; flow.complete ${f.complete}`);
    const line = lines.find(l => LEVEL.test(l) && l.includes(`Level ${s.name} `));
    assert.ok(line.endsWith(`; broker values on the ${etClock(s.at)} ET bar: ${s.fields}.`), line);
    for (const e of Object.values(DOCS)) assert.ok(!line.includes(e.meaning), 'a level line repeats no meaning');
  }
});

test('the probe bar\'s values are its own: a neighbour\'s different values never print, an incomplete probe bar prints the server\'s nulls', () => {
  const b0 = described(N);
  const s0 = b0.sections.m3.data.levelStates.find(s => s.fields);
  // Distinct values on the probe bar and its neighbours; the probe bar incomplete (nulls), its neighbours complete.
  const bars = BROKER.slice(0, N).map((x, i) => (Math.abs(i - s0.index) <= 1 ? { ...x, flow: { ...x.flow, ofiTrade: i === s0.index ? null : 0.77, complete: i !== s0.index } } : x));
  const s = described(N, DOCS, bars).sections.m3.data.levelStates.find(x => x.name === s0.name);
  assert.strictEqual(s.index, s0.index, 'the same probe bar (prices and volume unchanged)');
  assert.strictEqual(s.fields, 'flow.ofiTrade null; flow.complete false');
});

test('no words from the server, or no meaning printed for a field on the main line: no values on a level line (unknown, nothing invented)', () => {
  const plain = B.buildBriefing({ symbol: 'MNQ', bars: BROKER.slice(0, N), minutes: 3, blackouts: { items: [] } });
  assert.ok(plain.sections.m3.data.levelStates.every(x => !('fields' in x)));
  assert.ok(!B.renderBriefing(plain, { now: NOW }).includes('broker values on the'));
  // The last 3 bars without fields: the main line prints no meaning, so no level line prints a value.
  const bare = BROKER.slice(0, N).map((x, i) => (i >= N - 3 ? { t: x.t, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v } : x));
  const b = described(N, DOCS, bare);
  assert.ok(b.sections.m3.data.levelStates.every(x => !x.fields), 'values only beside meanings the briefing prints');
  // A field the server describes but the main line does not show (not on the last 3 bars) is left out of the level line too.
  const half = BROKER.slice(0, N).map((x, i) => (i >= N - 3 ? { ...x, flow: { ofiTrade: x.flow.ofiTrade } } : x));
  const h = described(N, DOCS, half).sections.m3.data.levelStates.filter(x => x.fields);
  assert.ok(h.length && h.every(x => /^flow\.ofiTrade [^;]+$/.test(x.fields)), JSON.stringify(h.map(x => x.fields)));
});
