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

test('flow served for a run: a refused day throws "replay refused", naming the day; a served day or no day passes', async () => {
  const logs = [];
  await assert.rejects(FS.flowServedForRun({ read: async () => ({ day: '2022-03-01', bars: [bar(T, null), bar(T, null)] }), log: m => logs.push(m) }),
    /^Error: replay refused: the broker serves no flow on its bars: check the server build matches its data \(2022-03-01: 2 bars, none with flow\)$/);
  assert.strictEqual(await FS.flowServedForRun({ read: async () => ({ day: '2022-03-01', bars: [bar(T, { complete: true })] }) }), '2022-03-01');
  assert.strictEqual(await FS.flowServedForRun({ read: async () => ({ day: '2022-03-01', bars: [bar(T)] }) }), '2022-03-01');
  assert.strictEqual(await FS.flowServedForRun({ read: async () => null, log: m => logs.push(m) }), null);
  assert.match(logs[0], /no trading day/);
});
