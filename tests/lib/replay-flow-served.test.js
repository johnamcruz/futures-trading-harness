'use strict';

// A replay's broker serves flow on its bars (scripts/lib/replay/flow-served.js): an old server build against a rebuilt
// store serves every bar's flow null or incomplete, which the run would read as "no flow" in silence. At a fresh start
// the driver reads the window's trading days in order, every run symbol on each, and refuses such a run.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const FS = require('../../scripts/lib/replay/flow-served');
const { tmpDir } = require('../helpers');

const bar = (t, flow) => ({ t, o: 1, h: 2, l: 0, c: 1, v: 5, ...(flow === undefined ? {} : { flow }) });
const T = '2022-03-01T14:30:00Z';
const RUN = { cfg: { closedDates: [], symbols: ['MNQ', 'NQ'], timeframe: 3 }, start: new Date('2022-03-01T00:00:00Z'), end: new Date('2022-03-19T00:00:00Z') };

test('flow served: bars without a flow field (flow off) are never judged; all null or incomplete is refused; one complete is served', () => {
  assert.strictEqual(FS.flowProblem([bar(T), bar(T)]), null);
  assert.strictEqual(FS.flowProblem([]), null);
  assert.strictEqual(FS.flowProblem([bar(T, null), bar(T, { delta: null, complete: false })]), FS.MESSAGE);
  assert.strictEqual(FS.flowProblem([bar(T, null), bar(T, { delta: 3, complete: true })]), null);
  assert.strictEqual(FS.MESSAGE, 'the broker serves no flow on its bars: check the server build matches its data');
});

test('flow served: the days read are the window\'s trading days in order (not a gap day, not a flow-less day); each a trading day inside the window', () => {
  assert.deepStrictEqual(FS.candidateDays(RUN, {}).slice(0, 3).map(d => d.day), ['2022-03-01', '2022-03-02', '2022-03-03']);
  assert.deepStrictEqual(FS.candidateDays(RUN, { dataGaps: ['2022-03-01'], flowOnly: ['2022-03-02'] })[0].day, '2022-03-03');
  const d = FS.candidateDays(RUN, {})[0];
  assert.deepStrictEqual(FS.readSpan(d, RUN), { from: '2022-03-01T00:00:00.000Z', to: '2022-03-01T23:00:00.000Z', clock: '2022-03-01T23:00:00.000Z' });
  const short = { ...RUN, start: new Date('2022-03-01T14:31:00Z'), end: new Date('2022-03-01T14:40:00Z') };
  assert.deepStrictEqual(FS.readSpan(FS.candidateDays(short, {})[0], short), { from: '2022-03-01T14:31:00.000Z', to: '2022-03-01T14:40:00.000Z', clock: '2022-03-01T14:40:00.000Z' });
});

test('flow served (R5-A1): the days are walked once in order, every symbol on each before the next: the clock never goes back', async () => {
  // A server whose clock refuses to move back; the first day has no bars for either symbol, MNQ has bars from day 2,
  // NQ only from day 3.
  let clock = -Infinity;
  const asked = [];
  const setClock = iso => { const ms = Date.parse(iso); if (ms < clock) throw new Error(`the clock went back to ${iso}`); clock = ms; };
  const readBars = async (symbol, d) => {
    asked.push(`${d.day} ${symbol}`);
    if (d.day === '2022-03-01') return [];
    if (symbol === 'NQ' && d.day === '2022-03-02') return [];
    return [bar(`${d.day}T14:30:00Z`, { complete: true })];
  };
  const got = await FS.scanFlow({ symbols: ['MNQ', 'NQ'], days: FS.candidateDays(RUN, {}), readBars, setClock: d => setClock(FS.readSpan(d, RUN).clock) });
  assert.deepStrictEqual(got.map(r => [r.symbol, r.day]), [['MNQ', '2022-03-02'], ['NQ', '2022-03-03']]);
  assert.deepStrictEqual(asked, ['2022-03-01 MNQ', '2022-03-01 NQ', '2022-03-02 MNQ', '2022-03-02 NQ', '2022-03-03 NQ']);
  // No bars on any day: each symbol's day is null, every day read once.
  const none = await FS.scanFlow({ symbols: ['MNQ'], days: FS.candidateDays(RUN, {}), readBars: async () => [], setClock: () => {} });
  assert.deepStrictEqual(none, [{ symbol: 'MNQ', day: null, bars: [] }]);
});

test('flow served (R5-A1): fail closed: a symbol served silently from a series without flow (every flow incomplete) is refused, naming it', async () => {
  const ok = [bar(T, { complete: true })];
  const csv = [bar(T, { delta: null, complete: false }), bar(T, { delta: null, complete: false })];
  await assert.rejects(FS.flowServedForRun({ read: async () => ({ results: [{ symbol: 'MNQ', day: '2022-03-01', bars: ok }, { symbol: 'MES', day: '2022-03-01', bars: csv }] }) }),
    /^Error: replay refused: the broker serves no flow on its bars: check the server build matches its data \(MES 2022-03-01: 2 bars, none with flow\); set flowCheck: "off" in the replay config for a run without flow$/);
  assert.deepStrictEqual(await FS.flowServedForRun({ read: async () => ({ results: [{ symbol: 'MNQ', day: '2022-03-01', bars: ok }] }) }), ['MNQ 2022-03-01']);
  // Flow off (bars carry no flow field): never judged.
  assert.deepStrictEqual(await FS.flowServedForRun({ read: async () => ({ results: [{ symbol: 'MNQ', day: '2022-03-01', bars: [bar(T)] }] }) }), ['MNQ 2022-03-01']);
  // No bars on any day: logged, passed.
  const logs = [];
  assert.deepStrictEqual(await FS.flowServedForRun({ read: async () => ({ results: [{ symbol: 'MNQ', day: null, bars: [] }] }), log: m => logs.push(m) }), []);
  assert.deepStrictEqual(logs, ['MNQ: flow not checked: no bars in the window']);
});

test('flow served: a read that times out or fails refuses with a clear message, never a raw error', async () => {
  await assert.rejects(FS.flowServedForRun({ read: async () => { throw new Error('tools/call get_bars: no answer in 60 s'); } }),
    /^Error: replay refused: the flow check got no answer from the broker in time \(tools\/call get_bars: no answer in 60 s\): check the server is running and serves its data; set flowCheck: "off" in the replay config for a run without flow$/);
  await assert.rejects(FS.flowServedForRun({ read: async () => { throw new Error('boom'); } }), /^Error: replay refused: the flow check could not read the broker \(boom\); set flowCheck: "off" in the replay config for a run without flow$/);
});

// Integration: readFlowDay against the MCP mock exchange as a replay broker (the e2e's), through the adapter and the
// contract translator: its clock file moves day by day and its get_bars serves the test's bars up to the clock.
function mockWorld(flow, { dayBars = null, gaps = null, extraEnv = {}, end = '2027-10-07T00:00:00Z' } = {}) {
  const ROOT = path.join(__dirname, '..', '..');
  const MOCK = path.join(ROOT, 'tests', 'fixtures', 'mock-exchange-server.js');
  const user = tmpDir();
  const live = path.join(user, 'live-home');
  fs.mkdirSync(live);
  const brokersFile = path.join(live, 'brokers.json');
  fs.writeFileSync(brokersFile, JSON.stringify({ brokers: { replaymock: { command: [process.execPath, MOCK], replay: true, journalEnv: 'MOCK_JOURNAL', env: ['MOCK_STATE_DIR', 'MOCK_JOURNAL', 'MOCK_CLOCK_FILE', 'MOCK_REPLAY', 'MOCK_INIT'] } } }));
  // 3m bars of Tue 2027-10-05 only (Monday has none): the scan moves on to Tuesday.
  const day = Date.parse('2027-10-05T13:30:00Z');
  const bars = dayBars || Array.from({ length: 20 }, (_, i) => ({ t: new Date(day + i * 180000).toISOString(), o: 1, h: 2, l: 0, c: 1, v: 5, flow }));
  const init = { nowMs: Date.parse('2027-10-04T00:00:00Z'), prices: { 'fake:MNQ:Z26': 1 }, bars: { 'fake:MNQ:Z26': bars } };
  const env = { PATH: process.env.PATH, HOME: user, FTH_HOME: live, FTH_BROKERS_FILE: brokersFile, MOCK_REPLAY: '1', MOCK_INIT: JSON.stringify(init), ...(gaps ? { MOCK_DATA_GAPS: JSON.stringify(gaps) } : {}), ...extraEnv };
  const run = { runId: 'flow', broker: 'replaymock', cfg: { closedDates: [], symbols: ['MNQ'], timeframe: 3 }, start: new Date('2027-10-04T00:00:00Z'), end: new Date(end), brokerEnv: { clockFile: 'MOCK_CLOCK_FILE', stateDir: 'MOCK_STATE_DIR', runId: null, start: null, end: null }, dataGaps: [] };
  return { ROOT, env, run, user };
}

test('flow served (R5 integration): readFlowDay through the adapter against an MCP replay broker: null flow is refused, complete flow passes', { timeout: 120000 }, async () => {
  const off = mockWorld(null);
  const got = await FS.readFlowDay(off.run, off.ROOT, off.env);
  assert.deepStrictEqual(got.results.map(r => [r.symbol, r.day, r.bars.length]), [['MNQ', '2027-10-05', 20]]);
  await assert.rejects(FS.flowServedForRun({ read: async () => got }), /replay refused: the broker serves no flow on its bars: .*\(MNQ 2027-10-05: 20 bars, none with flow\)/);
  const on = mockWorld({ delta: 1, complete: true });
  assert.deepStrictEqual(await FS.flowServedForRun({ read: () => FS.readFlowDay(on.run, on.ROOT, on.env) }), ['MNQ 2027-10-05']);
});

// Local only: the real replay server build (FTH_REPLAY_SERVER_DIST, a backtester dist/index.js) on its store
// (FTH_REPLAY_SERVER_DATA); skipped when not set.
test('flow served (R5 integration, local): readFlowDay against the real replay server build', { timeout: 300000, skip: !(process.env.FTH_REPLAY_SERVER_DIST && process.env.FTH_REPLAY_SERVER_DATA) && 'FTH_REPLAY_SERVER_DIST and FTH_REPLAY_SERVER_DATA not set' }, async () => {
  const ROOT = path.join(__dirname, '..', '..');
  const user = tmpDir();
  const brokersFile = path.join(user, 'brokers.json');
  fs.writeFileSync(brokersFile, JSON.stringify({ brokers: { replay: { entryEnv: 'BACKTESTER_MCP_ENTRY', replay: true, journalEnv: 'BACKTESTER_JOURNAL_PATH', env: ['BACKTESTER_DATA_DIR', 'BACKTESTER_CLOCK_FILE', 'BACKTESTER_STATE_DIR', 'BACKTESTER_BARS_ORDER_FLOW', 'BACKTESTER_TRADING_ENABLED', 'BACKTESTER_MCP_ENTRY'] } } }));
  const run = { runId: 'flow-local', broker: 'replay', cfg: { closedDates: [], symbols: ['MNQ'], timeframe: 3 }, start: new Date('2024-01-01T00:00:00Z'), end: new Date('2024-01-05T00:00:00Z'), brokerEnv: { clockFile: 'BACKTESTER_CLOCK_FILE', stateDir: 'BACKTESTER_STATE_DIR', runId: 'BACKTESTER_RUN_ID', start: 'BACKTESTER_START', end: 'BACKTESTER_END' }, dataGaps: [] };
  const env = { PATH: process.env.PATH, HOME: user, FTH_HOME: user, FTH_BROKERS_FILE: brokersFile, BACKTESTER_MCP_ENTRY: process.env.FTH_REPLAY_SERVER_DIST, BACKTESTER_DATA_DIR: process.env.FTH_REPLAY_SERVER_DATA, BACKTESTER_BARS_ORDER_FLOW: 'true', BACKTESTER_TRADING_ENABLED: 'false' };
  const got = await FS.readFlowDay(run, ROOT, env);
  assert.strictEqual(got.results[0].day, '2024-01-02', 'the holiday skipped, the first day with bars read');
  assert.deepStrictEqual(await FS.flowServedForRun({ read: async () => got }), ['MNQ 2024-01-02']);
});

test('flow served (R6): the check has its own call timeout, a pinned tunable (config/replay.json flowCheck.timeoutMs, 60 s)', () => {
  const T = require('../../scripts/lib/tunables');
  assert.strictEqual(T.replay().flowCheck.timeoutMs, 60000);
  assert.strictEqual(T.PINS.replay['flowCheck.timeoutMs'], 60000);
  assert.strictEqual(FS.TIMEOUT_MS, 60000);
});

test('flow served (R6, mock dataGaps): a gap day and a flow-less day are never read, and the bars before the day read are never judged', { timeout: 120000 }, async () => {
  const at = (iso, n, flow) => Array.from({ length: n }, (_, i) => ({ t: new Date(Date.parse(iso) + i * 180000).toISOString(), o: 1, h: 2, l: 0, c: 1, v: 5, flow }));
  // Mon 10-04: listed without bars (served anyway, complete); Tue 10-05: listed with bars but no flow (served complete);
  // Wed 10-06: null flow. Only Wednesday is read: refused. Its read span starts at Tuesday 18:00 ET, so Tuesday's
  // complete bars before it never count.
  const dayBars = [...at('2027-10-04T13:30:00Z', 10, { complete: true }), ...at('2027-10-05T13:30:00Z', 10, { complete: true }), ...at('2027-10-06T13:30:00Z', 10, null)];
  const gaps = { MNQ: [{ day: '2027-10-04', bars: false, flow: false }, { day: '2027-10-05', bars: true, flow: false }] };
  const w = mockWorld(null, { dayBars, gaps });
  const got = await FS.readFlowDay(w.run, w.ROOT, w.env);
  assert.deepStrictEqual(got.results.map(r => [r.symbol, r.day, r.bars.length]), [['MNQ', '2027-10-06', 10]]);
  await assert.rejects(FS.flowServedForRun({ read: async () => got }), /\(MNQ 2027-10-06: 10 bars, none with flow\)/);
});

test('flow served (R8): a server that never answers get_bars is refused within the check\'s own timeout, never a hang', { timeout: 120000 }, async () => {
  const w = mockWorld(null, { extraEnv: { MOCK_HANG_BARS: '1' } });
  const t0 = Date.now();
  await assert.rejects(FS.flowServedForRun({ read: () => FS.readFlowDay(w.run, w.ROOT, w.env, { timeoutMs: 1500, tmpRoot: tmpDir() }) }),
    /replay refused: the flow check got no answer from the broker in time \(.*no answer in 1\.5 s\).*set flowCheck: "off"/);
  assert.ok(Date.now() - t0 < 1500 + 5000, `refused after ${Date.now() - t0} ms`);
});

test('flow served (R8): scratch folders are best-effort: one left over a day ago is swept at the next check, others are kept', { timeout: 120000 }, async () => {
  const root = tmpDir();
  const DAY = 24 * 3600 * 1000;
  const mk = (name, ageMs) => { const d = path.join(root, name); fs.mkdirSync(path.join(d, 'broker'), { recursive: true }); const s = (Date.now() - ageMs) / 1000; fs.utimesSync(d, s, s); };
  mk('fth-flow-served-old', 2 * DAY);
  mk('fth-flow-served-recent', 60 * 1000);
  mk('another-old', 2 * DAY);
  FS.sweepStale(root, Date.now());
  assert.deepStrictEqual(fs.readdirSync(root).sort(), ['another-old', 'fth-flow-served-recent']);
  // A folder that can't be removed never fails the sweep.
  assert.doesNotThrow(() => FS.sweepStale(path.join(root, 'no-such-dir'), Date.now()));
  // The check sweeps before it reads: an old folder is gone after a read (whatever the read found).
  mk('fth-flow-served-old2', 2 * DAY);
  const w = mockWorld({ complete: true });
  await FS.readFlowDay(w.run, w.ROOT, w.env, { tmpRoot: root });
  assert.ok(!fs.readdirSync(root).includes('fth-flow-served-old2'));
});

test('flow served (R9): a normal check removes its own scratch folder', { timeout: 120000 }, async () => {
  const root = tmpDir();
  const w = mockWorld({ complete: true });
  const got = await FS.readFlowDay(w.run, w.ROOT, w.env, { tmpRoot: root });
  assert.strictEqual(got.results[0].day, '2027-10-05');
  assert.deepStrictEqual(fs.readdirSync(root), []);
});
