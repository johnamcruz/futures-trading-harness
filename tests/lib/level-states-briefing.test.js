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
// How the latest bar met the level, as the line says it (from the record's own ticks).
const MEET = s => (s.nowMeet.reached ? 'it reached it' : `its ${s.nowMeet.side} ${s.nowMeet.ticks} tick${s.nowMeet.ticks === 1 ? '' : 's'} short of it`);
const withValues = s => (/^(swept|crossed|accepted|tested)/.test(s.state) || s.state === 'held-absorbed' || (s.state === 'held' && /^session /.test(s.name))) && s.barsAgo <= T.analysis().levelStates.maxAgeBars;
const described = (n, docs = DOCS, bars = BROKER) => B.buildBriefing({ symbol: 'MNQ', bars: bars.slice(0, n), minutes: 3, blackouts: { items: [] }, barFieldDocs: docs });
// A fixture briefing (780 bars) with a swept state whose probe bar is older than the last 3 bars (neither the last bar nor
// one the main line shows) and within levelStates.maxAgeBars, and an accepted one older than it; HELD (875 bars) has a
// recent quiet `held` state. The tests below assert each is there.
const N = 705;
const HELD = 875;

// The summary's order changed on purpose (feat/payload-cause-first: cause before effect, pinned in briefing.test.js), so the
// lines are compared as a set: every one still there, byte for byte, the level lines the only additions.
test('every line the briefing said before is still there, byte for byte: the level lines are additions only', () => {
  for (const [n, before] of Object.entries(BEFORE.renders)) {
    const now = B.renderBriefing(build(Number(n)), { now: NOW }).split('\n');
    const added = now.filter(l => LEVEL.test(l));
    assert.ok(added.length > 0 && added.length <= T.analysis().levelStates.maxLevels, `${n}: ${added.length} level lines`);
    assert.deepStrictEqual(now.filter(l => !LEVEL.test(l)).sort(), before.split('\n').sort(), `${n}`);
  }
});

test('the states are data in the runner briefing, named from the set, one line each, never repeated in the detail', () => {
  const b = build(1300);
  const states = b.sections.m3.data.levelStates;
  assert.ok(Array.isArray(states) && states.length > 0);
  for (const s of states) assert.ok((s.side === 'mid' ? LS.MID_STATES : LS.STATES).includes(s.state) && T.analysis().levelStates.levels[s.name] === s.side, s.name);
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
  assert.ok(states.some(s => s.fields && s.barsAgo >= 3), 'a probe bar older than the main line\'s 3 bars');
  const held = described(HELD).sections.m3.data.levelStates.filter(s => s.state === 'held');
  assert.ok(held.length && held.every(s => s.barsAgo <= T.analysis().levelStates.maxAgeBars && !('fields' in s)), 'a recent held state prints no values');
  const bars = normalizeBars(BROKER.slice(0, N));
  const lines = B.renderBriefing(b, { now: NOW }).split('\n');
  const main = lines.find(l => l.startsWith('- The broker\'s words for those fields'));
  for (const e of Object.values(DOCS)) assert.ok(main.includes(`(${e.meaning})`), 'the meanings, once, on the words line');
  for (const s of b.sections.m3.data.levelStates) {
    if (!withValues(s)) { assert.ok(!('fields' in s), `${s.state}: no values`); continue; }
    // Alignment (G4): the values are bar `index`'s, the bar the state names (its time and its ago).
    assert.strictEqual(s.at, bars[s.index].t);
    assert.strictEqual(s.barsAgo, bars.length - 1 - s.index, 'the line\'s "ago" is the probe bar\'s');
    assert.strictEqual(s.fields, describedAt(bars, s.index, DOCS, { maxBytes: T.analysis().levelStates.fieldBytes }));
    const f = bars[s.index].flow;
    assert.strictEqual(s.fields, `flow.{ofiTrade ${f.ofiTrade === null ? 'unknown (null)' : String(Number(f.ofiTrade.toFixed(2)))}; complete ${f.complete}}`);
    const line = lines.find(l => LEVEL.test(l) && l.includes(`Level ${s.name} `));
    assert.ok(line.includes(`; broker values on the ${etClock(s.at)} ET bar: ${s.fields}`), line);
    if (s.nowFields) assert.ok(line.endsWith(`; on this bar (${etClock(s.nowAt)} ET; ${MEET(s)}): ${s.nowFields}.`), line); else assert.ok(line.endsWith(`${s.fields}.`), line);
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
  assert.strictEqual(s.fields, 'flow.{complete false; unknown (null): ofiTrade}');
});

test('no words from the server, or no meaning printed for a field on the main line: no values on a level line (unknown, nothing invented)', () => {
  const plain = B.buildBriefing({ symbol: 'MNQ', bars: BROKER.slice(0, N), minutes: 3, blackouts: { items: [] } });
  assert.ok(plain.sections.m3.data.levelStates.every(x => !('fields' in x)));
  assert.ok(!B.renderBriefing(plain, { now: NOW }).includes('broker values on the'));
  // The last 3 bars without fields: the main line says every described field unknown (never vanishes) and prints the words,
  // so an older probe bar's values still print beside them.
  const bare = BROKER.slice(0, N).map((x, i) => (i >= N - 3 ? { t: x.t, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v } : x));
  const b = described(N, DOCS, bare);
  const text = B.renderBriefing(b, { now: NOW });
  assert.match(text, /- Broker bar fields as the broker describes them \([^)]*\): all 2 described fields unknown \(no fields on this bar\)\./);
  assert.ok(text.includes('- The broker\'s words for those fields: '), 'the words still print');
  // A field the server describes but the last 3 bars lack: the main line says it unknown (not served), with its meaning, so
  // a level line's older probe bar still prints its value beside it (never silent).
  const half = BROKER.slice(0, N).map((x, i) => (i >= N - 3 ? { ...x, flow: { ofiTrade: x.flow.ofiTrade } } : x));
  const hb = described(N, DOCS, half);
  const h = hb.sections.m3.data.levelStates.filter(x => x.fields);
  assert.ok(h.length && h.every(x => /^flow\.\{ofiTrade [^;]+; complete (true|false)\}$/.test(x.fields)), JSON.stringify(h.map(x => x.fields)));
  assert.match(B.renderBriefing(hb, { now: NOW }), /flow\.complete unknown \(not served\)[;.]/);
});

test('H2: values print only for a probe bar within levelStates.maxAgeBars; an older accepted state keeps its line, without values', () => {
  const max = T.analysis().levelStates.maxAgeBars;
  const states = described(N).sections.m3.data.levelStates;
  assert.ok(states.some(s => s.state.startsWith('swept') && s.barsAgo > max), 'the fixture holds an old swept state');
  for (const s of states) if (s.barsAgo > max) assert.ok(!('fields' in s), `${s.name} ${s.barsAgo} bars ago: no values`);
  assert.ok(states.some(s => s.fields && s.barsAgo <= max));
});

test('H5: a level is read on the price the line prints (on the tick), so a profile level off the tick is never compared off it', () => {
  const { tickOf } = require('../../scripts/lib/trading/contracts');
  let profile = 0;
  for (const [sym, bars] of [['MNQ', BROKER], ['NQ', BARS]]) {
    const grid = tickOf(sym);
    for (const n of [500, 880, 1000, 1300]) {
      const states = B.buildBriefing({ symbol: sym, bars: bars.slice(0, n), minutes: 3, blackouts: { items: [] }, roundSteps: STEPS }).sections.m3.data.levelStates;
      for (const s of states) {
        if (/^prior V/.test(s.name)) profile += 1;
        const steps = s.price / grid;
        assert.ok(Math.abs(steps - Math.round(steps)) < 1e-6, `${sym} ${n} ${s.name} ${s.price} on the ${grid} tick`);
      }
    }
  }
  assert.ok(profile > 0, 'profile levels (off the tick before this rule) are among them');
});

test('H6: an overnight level is read from the RTH open on, never on the bars that made it', () => {
  const b = described(780);
  const bars = normalizeBars(BROKER.slice(0, 780));
  const ov = b.sections.m3.data.levelStates.find(s => /^overnight/.test(s.name));
  assert.ok(ov, 'the fixture has an overnight level state');
  const dayOf = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso));
  const lastDay = dayOf(bars[bars.length - 1].t);
  const sinceOpen = bars.filter(x => dayOf(x.t) === lastDay && etClock(x.t) >= '09:30').length;
  assert.strictEqual(ov.state, 'untouched');
  assert.strictEqual(ov.span, sinceOpen, 'its span is the bars since 09:30 ET');
});

test('H6: the briefing holds a level line\'s values to levelStates.fieldBytes, whole fields, the rest counted', () => {
  // Ten long-named fields on every bar (about 45 bytes each shown), so their values pass the budget together.
  const keys = Array.from({ length: 10 }, (_x, k) => `aLongFieldNameThatTakesRoomOnTheLine${k}`);
  const long = BROKER.slice(0, N).map((x, i) => ({ ...x, ext2: Object.fromEntries(keys.map((key, k) => [key, (i * 7 + k) % 100])) }));
  const many = Object.fromEntries(keys.map(key => [`ext2.${key}`, { meaning: `the server's words for ${key}` }]));
  const budget = T.analysis().levelStates.fieldBytes;
  const bars = normalizeBars(long);
  const withFields = described(N, many, long).sections.m3.data.levelStates.filter(s => s.fields);
  assert.ok(withFields.length);
  for (const s of withFields) {
    assert.strictEqual(s.fields, describedAt(bars, s.index, many, { maxBytes: budget }));
    assert.notStrictEqual(s.fields, describedAt(bars, s.index, many, { maxBytes: 10000 }), 'the budget cut it');
    assert.match(s.fields, /; \+\d+ more not shown\}$/);
    assert.ok(Buffer.byteLength(`${s.fields.replace(/; \+\d+ more not shown\}$/, '')}}`) <= budget);
  }
});

test('F2: a probe bar exactly levelStates.maxAgeBars old still prints its values (the limit is inclusive); one bar older does not', () => {
  const max = T.analysis().levelStates.maxAgeBars;
  const s0 = described(N).sections.m3.data.levelStates.find(s => s.fields && s.state.startsWith('swept'));
  const at = described(N + (max - s0.barsAgo)).sections.m3.data.levelStates.find(s => s.name === s0.name);
  assert.deepStrictEqual([at.state, at.index, at.barsAgo], [s0.state, s0.index, max], 'the same sweep, now maxAgeBars old');
  assert.ok(at.fields, 'exactly at the limit: values');
  const past = described(N + (max - s0.barsAgo) + 1).sections.m3.data.levelStates.find(s => s.name === s0.name);
  assert.deepStrictEqual([past.index, past.barsAgo], [s0.index, max + 1]);
  assert.ok(!('fields' in past), 'one bar past it: no values');
});

test('G1: a root with no tick in the contract table gets no level states (never read on an off-grid level)', () => {
  const { tickOf } = require('../../scripts/lib/trading/contracts');
  assert.strictEqual(tickOf('ZZQ'), null, 'an unlisted root');
  const b = B.buildBriefing({ symbol: 'ZZQ', bars: BARS.slice(0, 1300), minutes: 3, roundSteps: STEPS });
  assert.ok(!b.sections.m3.data.levelStates || b.sections.m3.data.levelStates.length === 0);
  assert.ok(!B.renderBriefing(b, { now: NOW }).split('\n').some(l => LEVEL.test(l)), 'no Level line');
  assert.ok(build(1300).sections.m3.data.levelStates.length > 0, 'the same bars on a listed root do have states');
});

test('the developing session profile levels (session VAH, VAL, POC) are Level lines, each read against its own value bar by bar: no look-ahead', () => {
  const { sessionProfileAt } = require('../../scripts/lib/trading/market-snapshot');
  const bars = normalizeBars(BROKER.slice(0, N));
  // The profile as of bar j reads bars 0..j only: the same on the bars cut at j.
  for (const j of [N - 40, N - 20, N - 5, N - 1]) assert.deepStrictEqual(sessionProfileAt(bars, j), sessionProfileAt(bars.slice(0, j + 1), j), `bar ${j}`);
  const b = described(N);
  const states = b.sections.m3.data.levelStates;
  const session = states.filter(s => /^session (VAH|VAL|POC)$/.test(s.name));
  assert.ok(session.length > 0, 'a session profile level is among the nearest');
  const sides = { 'session VAH': 'high', 'session VAL': 'low', 'session POC': 'mid' };
  for (const s of session) assert.strictEqual(s.side, sides[s.name]);
  const text = B.renderBriefing(b, { now: NOW });
  for (const s of session) assert.ok(text.split('\n').some(l => l.startsWith(`- Level ${s.name} `)), s.name);
  // The state is the one computed from the level's value as of each bar (the bar before it), end to end.
  const { tickOf } = require('../../scripts/lib/trading/contracts');
  const tick = tickOf('MNQ');
  const onTick = x => Math.round(x / tick) * tick;
  for (const s of session) {
    const key = { 'session VAH': 'vah', 'session VAL': 'val', 'session POC': 'poc' }[s.name];
    const from = Math.max(LS.spanStart(bars), bars.length - T.analysis().levelStates.movingBars);
    const series = new Array(bars.length);
    for (let j = from; j < bars.length; j += 1) series[j] = onTick(sessionProfileAt(bars, j)[key]);
    const again = LS.stateOf(bars, { name: s.name, price: s.price, side: s.side, series }, { tick, atr: require('../../scripts/lib/trading/indicators').atr(bars).filter(Number.isFinite).pop() });
    assert.strictEqual(again.state, s.state, s.name);
  }
});

test('a session younger than levelStates.movingMinBars bars has no session profile Level line (a profile of a few bars has no value area to read)', () => {
  const min = T.analysis().levelStates.movingMinBars;
  const all = normalizeBars(BROKER);
  const age = n => n - LS.spanStart(all.slice(0, n));
  const young = all.findIndex((_, i) => i > 100 && age(i + 1) === min - 2) + 1;
  const ripe = all.findIndex((_, i) => i > 100 && age(i + 1) === min + 20) + 1;
  assert.ok(young > 0 && ripe > young);
  const names = n => described(n).sections.m3.data.levelStates.map(s => s.name);
  assert.ok(!names(young).some(x => /^session (VAH|VAL|POC)$/.test(x)), `young ${young}`);
  assert.ok(names(ripe).some(x => /^session (VAH|VAL|POC)$/.test(x)), `ripe ${ripe}`);
});

// The owner's test for these lines: precise entries. When the latest closed bar is at or through a level, its values (the entry candle's) are on the
// line, whether or not the state's own bar is that bar; and a developing level's quiet hold carries values like its tests do.
test('the entry candle: at or through a level now, the latest closed bar\'s values print beside the state\'s own (a state whose own bar is that bar prints them once)', () => {
  const n = 483;
  const bars = normalizeBars(BROKER.slice(0, n));
  const b = described(n);
  const s = b.sections.m3.data.levelStates.find(x => x.name === 'session POC');
  assert.ok(s.atNow && s.index !== s.nowIndex && s.nowIndex === n - 1, JSON.stringify(s));
  assert.strictEqual(s.fields, describedAt(bars, s.index, DOCS, { maxBytes: T.analysis().levelStates.fieldBytes }));
  assert.strictEqual(s.nowFields, describedAt(bars, n - 1, DOCS, { maxBytes: T.analysis().levelStates.fieldBytes }));
  assert.strictEqual(s.nowAt, bars[n - 1].t);
  const line = B.renderBriefing(b, { now: NOW }).split('\n').find(l => l.startsWith(`- Level ${s.name} `));
  assert.ok(line.includes(`; broker values on the ${etClock(s.at)} ET bar: ${s.fields}; on this bar (${etClock(s.nowAt)} ET; ${MEET(s)}): ${s.nowFields}.`), line);
  // The state's own bar is the latest bar: one set of values.
  const same = described(480).sections.m3.data.levelStates.find(x => x.name === 'session POC');
  assert.ok(same.atNow && same.index === same.nowIndex && same.fields && !('nowFields' in same));
  // Not at the level: no entry-candle values (its state's bar only).
  for (const x of b.sections.m3.data.levelStates) if (!x.atNow) assert.ok(!('nowFields' in x), `${x.name} is away from price`);
});

test('a quiet hold at a developing level (session VAH) carries its probe bar\'s values; at a fixed level it carries none', () => {
  const held = described(927).sections.m3.data.levelStates.find(x => x.name === 'session VAH' && x.state === 'held');
  assert.ok(held && held.fields, 'a developing level\'s held');
  const bars = normalizeBars(BROKER.slice(0, 927));
  assert.strictEqual(held.fields, describedAt(bars, held.index, DOCS, { maxBytes: T.analysis().levelStates.fieldBytes }));
  const fixed = described(HELD).sections.m3.data.levelStates.filter(x => x.state === 'held' && !/^session /.test(x.name));
  assert.ok(fixed.length && fixed.every(x => !x.fields), 'a fixed level\'s held prints none');
});

test('the tape window: the last levelStates.maxAgeBars bars to this close; its levels are the Level lines within the armed reach, nearest first, each with how near those bars came', () => {
  const b = described(680); // Level lines within reach of price at this bar, one whose reach depends on the window's first bar
  const m3 = b.sections.m3.data;
  const w = m3.tapeWindow;
  const R = T.runner().armed.maxDistanceTicks;
  assert.ok(w && w.until === b.closedAt && Date.parse(w.since) < Date.parse(w.until), JSON.stringify(w));
  assert.ok(Date.parse(w.until) - Date.parse(w.since) <= T.analysis().levelStates.maxAgeBars * 3 * 60000, 'at most maxAgeBars bars');
  const inReach = m3.levelStates.filter(s => Math.abs(s.price - b.price) / 0.25 <= R);
  assert.ok(w.levels.length > 0 && w.levels.length <= T.analysis().levelStates.maxLevels);
  for (const l of w.levels) assert.ok(inReach.some(s => s.name === l.name && s.price === l.price && s.reachTicks === l.reachTicks), l.name);
  for (let i = 1; i < w.levels.length; i += 1) assert.ok(Math.abs(w.levels[i].price - b.price) >= Math.abs(w.levels[i - 1].price - b.price));
  assert.ok(m3.levelStates.every(s => Number.isInteger(s.reachTicks) && s.reachTicks >= 0), 'every state carries its reach');
  // The window and every reach are read from the same bar: the first of the last maxAgeBars bars of the session.
  const bars = BROKER.slice(0, 680);
  const from = Math.max(LS.spanStart(bars), bars.length - T.analysis().levelStates.maxAgeBars);
  assert.ok(from > LS.spanStart(bars) && from < bars.length - 1, 'the fixture bites: the look-back is inside the session, more than one bar');
  assert.strictEqual(w.since, bars[from].t);
  for (const st of m3.levelStates) assert.strictEqual(st.reachTicks, LS.closestTicks(bars, st.price, 0.25, from), st.name);
  // The reach differs on a later or earlier start for at least one level (so a mismatched index is caught).
  assert.ok(m3.levelStates.some(st => LS.closestTicks(bars, st.price, 0.25, from + 1) !== st.reachTicks), 'the reach depends on the first bar of the window');
  assert.ok(!/tapeWindow/.test(B.renderBriefing(b, { now: NOW }).split('Detail by timeframe:')[1]), 'never in the detail');
});

test('review round 1: while the server describes fields, a briefing whose bars carry none says unknown on every flow line, never nothing', () => {
  const none = BROKER.slice(0, N).map(x => ({ t: x.t, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v }));
  const b = described(N, DOCS, none);
  const text = B.renderBriefing(b, { now: NOW });
  assert.match(text, /- Broker bar fields as the broker describes them \([^)]*\): all 2 described fields unknown \(no fields on this bar\)\./);
  assert.ok(text.includes("- Swings and the broker's values: unknown (no swing bar with a described value)."), 'swings');
  assert.ok(text.includes('- Session path: unknown (no quarter-hour bar of this session with a described value).'), 'session path');
  const probed = b.sections.m3.data.levelStates.filter(s => s.fields);
  assert.ok(probed.length && probed.every(s => s.fields === 'unknown (no fields on this bar)'), JSON.stringify(probed.map(s => s.fields)));
  // No words from the server: no flow line at all (nothing described, nothing to say).
  assert.ok(!/Broker bar fields|Swings and the broker|Session path/.test(B.renderBriefing(B.buildBriefing({ symbol: 'MNQ', bars: none, minutes: 3, blackouts: { items: [] } }), { now: NOW })));
});
