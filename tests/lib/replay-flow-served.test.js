'use strict';

// A replay's broker serves order flow when its bars carry it (scripts/lib/replay/flow-served.js): an old server build
// against a rebuilt store serves every bar's flow null or incomplete, which the run would read as "no flow" in silence.
// At a fresh start the driver reads one trading day inside the window and refuses such a run.

const test = require('node:test');
const assert = require('node:assert');
const FS = require('../../scripts/lib/replay/flow-served');

const bar = (t, flow) => ({ t, o: 1, h: 2, l: 0, c: 1, v: 5, ...(flow === undefined ? {} : { flow }) });
const T = '2022-03-01T14:30:00Z';

test('flow served: bars without a flow field (order flow off) are never judged; all null or incomplete is refused; one complete is served', () => {
  assert.strictEqual(FS.flowProblem([bar(T), bar(T)]), null);
  assert.strictEqual(FS.flowProblem([]), null);
  assert.strictEqual(FS.flowProblem([bar(T, null), bar(T, { delta: null, complete: false })]), FS.MESSAGE);
  assert.strictEqual(FS.flowProblem([bar(T, null), bar(T, { delta: 3, complete: true })]), null);
  assert.strictEqual(FS.MESSAGE, 'the broker serves no flow on its bars: check the server build matches its data');
});

test('flow served: the day read is the window\'s first trading day with bars and flow (not a gap day, not a flow-less day)', () => {
  const run = { cfg: { closedDates: [] }, start: new Date('2022-03-01T00:00:00Z'), end: new Date('2022-03-19T00:00:00Z') };
  assert.strictEqual(FS.checkDay(run, {}).day, '2022-03-01');
  assert.strictEqual(FS.checkDay(run, { dataGaps: ['2022-03-01'], flowOnly: ['2022-03-02'] }).day, '2022-03-03');
  // Its read span: the trading day (18:00 ET the evening before, a day on), the clock at its end; inside a shorter window.
  const d = FS.checkDay(run, {});
  assert.deepStrictEqual(FS.readSpan(d, run), { from: '2022-03-01T00:00:00.000Z', to: '2022-03-01T23:00:00.000Z', clock: '2022-03-01T23:00:00.000Z' });
  const short = { ...run, start: new Date('2022-03-01T14:31:00Z'), end: new Date('2022-03-01T14:40:00Z') };
  assert.deepStrictEqual(FS.readSpan(FS.checkDay(short, {}), short), { from: '2022-03-01T14:31:00.000Z', to: '2022-03-01T14:40:00.000Z', clock: '2022-03-01T14:40:00.000Z' });
});

test('flow served for a run: a refused day throws "replay refused", naming the symbol and day; a served day passes', async () => {
  await assert.rejects(FS.flowServedForRun({ read: async () => ({ results: [{ symbol: 'MNQ', day: '2022-03-01', bars: [bar(T, null), bar(T, null)] }] }) }),
    /^Error: replay refused: the broker serves no flow on its bars: check the server build matches its data \(MNQ 2022-03-01: 2 bars, none with flow\)$/);
  assert.deepStrictEqual(await FS.flowServedForRun({ read: async () => ({ results: [{ symbol: 'MNQ', day: '2022-03-01', bars: [bar(T, { complete: true })] }] }) }), ['MNQ 2022-03-01']);
  assert.deepStrictEqual(await FS.flowServedForRun({ read: async () => ({ results: [{ symbol: 'MNQ', day: '2022-03-01', bars: [bar(T)] }] }) }), ['MNQ 2022-03-01']);
});

// Review round 4.
const RUN = { cfg: { closedDates: [], symbols: ['MNQ', 'MES', 'RTY'] }, start: new Date('2022-03-01T00:00:00Z'), end: new Date('2022-03-19T00:00:00Z') };

test('flow served (R4-A1): only the roots the server stores (its dataGaps roots) are judged, every configured symbol of them', () => {
  assert.deepStrictEqual(FS.storedSymbols({ dataGaps: { MNQ: [], NQ: [], MES: [{ day: '2022-03-02', bars: true, flow: false }] } }, RUN), ['MNQ', 'MES']);
  // A root the server keeps no store for (a CSV series): not judged. No dataGaps (a live server, an older one): none.
  assert.deepStrictEqual(FS.storedSymbols({ dataGaps: { NQ: [] } }, RUN), []);
  assert.deepStrictEqual(FS.storedSymbols({}, RUN), []);
  assert.deepStrictEqual(FS.storedSymbols({ dataGaps: { MNQ: [] } }, { ...RUN, cfg: { ...RUN.cfg, symbols: ['MNQ:2022-03', 'MNQ'] } }), ['MNQ:2022-03', 'MNQ']);
});

test('flow served (R4-A1): every judged symbol is checked; one symbol without flow refuses the run, naming it', async () => {
  const ok = [bar(T, { complete: true })];
  const none = [bar(T, null)];
  await assert.rejects(FS.flowServedForRun({ read: async () => ({ results: [{ symbol: 'MNQ', day: '2022-03-01', bars: ok }, { symbol: 'MES', day: '2022-03-01', bars: none }] }) }),
    /^Error: replay refused: the broker serves no flow on its bars: check the server build matches its data \(MES 2022-03-01: 1 bars, none with flow\)$/);
  assert.deepStrictEqual(await FS.flowServedForRun({ read: async () => ({ results: [{ symbol: 'MNQ', day: '2022-03-01', bars: ok }, { symbol: 'MES', day: '2022-03-02', bars: ok }] }) }), ['MNQ 2022-03-01', 'MES 2022-03-02']);
  const logs = [];
  assert.deepStrictEqual(await FS.flowServedForRun({ read: async () => ({ results: [] }), log: m => logs.push(m) }), []);
  assert.match(logs[0], /flow not checked: the server stores no flow for this run's symbols/);
});

test('flow served (R4-A1): a read that times out or fails refuses with a clear message, never a raw error', async () => {
  await assert.rejects(FS.flowServedForRun({ read: async () => { throw new Error('tools/call get_bars: no answer in 60 s'); } }),
    /^Error: replay refused: the flow check got no answer from the broker in time \(tools\/call get_bars: no answer in 60 s\): check the server is running and serves its data$/);
  await assert.rejects(FS.flowServedForRun({ read: async () => { throw new Error('boom'); } }),
    /^Error: replay refused: the flow check could not read the broker \(boom\)$/);
});

test('flow served (R4-A2): a day with no bars moves to the next trading day of the window; none with bars: one log line, passed', async () => {
  const days = FS.candidateDays(RUN, {});
  assert.deepStrictEqual(days.slice(0, 3).map(d => d.day), ['2022-03-01', '2022-03-02', '2022-03-03']);
  const asked = [];
  const got = await FS.firstDayWithBars(days, async d => { asked.push(d.day); return d.day === '2022-03-03' ? [bar(T, { complete: true })] : []; });
  assert.deepStrictEqual([got.day, got.bars.length, asked], ['2022-03-03', 1, ['2022-03-01', '2022-03-02', '2022-03-03']]);
  const n = [];
  assert.strictEqual(await FS.firstDayWithBars(days, async d => { n.push(d.day); return []; }), null);
  assert.strictEqual(n.length, days.length, 'bounded: each trading day of the window once');
  const logs = [];
  assert.deepStrictEqual(await FS.flowServedForRun({ read: async () => ({ results: [{ symbol: 'MNQ', day: null, bars: [] }] }), log: m => logs.push(m) }), []);
  assert.deepStrictEqual(logs, ['MNQ: flow not checked: no bars in the window']);
});
