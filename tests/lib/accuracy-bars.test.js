'use strict';

// The entry accuracy's one-minute bars (scripts/lib/replay/accuracy-bars.js): fetched from the broker after a run through
// the adapter, one window per contract and session holding an entry's fill, kept in the run's folder; never throws.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const AB = require('../../scripts/lib/replay/accuracy-bars');
const EA = require('../../scripts/lib/replay/entry-accuracy');

const MIN = 60000;
const SESSION = '09:30-12:00@America/New_York';
const OPEN1 = Date.parse('2026-04-23T13:30:00Z'); // 09:30 ET
const OPEN2 = Date.parse('2026-04-24T13:30:00Z');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fth-accuracy-bars-'));
const bar = ms => ({ t: new Date(ms).toISOString(), o: 1, h: 2, l: 0.5, c: 1.5, v: 10, flow: { delta: 3 } });

test('accuracy bars: one window per contract and session holding a fill, from the session\'s start to its end', () => {
  const bounds = EA.sessionBounds(SESSION);
  const fills = [
    { contractId: 'MNQ', fillMs: OPEN1 + 20 * MIN }, { contractId: 'MNQ', fillMs: OPEN1 + 90 * MIN }, // one window
    { contractId: 'MES', fillMs: OPEN1 + 30 * MIN },
    { contractId: 'MNQ', fillMs: OPEN2 + 5 * MIN },
    { contractId: null, fillMs: OPEN1 }, { contractId: 'MNQ', fillMs: NaN }, // no contract, no time: none
  ];
  assert.deepStrictEqual(AB.windowsOf(fills, bounds), [
    { contractId: 'MES', from: OPEN1, to: OPEN1 + 150 * MIN },
    { contractId: 'MNQ', from: OPEN1, to: OPEN1 + 150 * MIN },
    { contractId: 'MNQ', from: OPEN2, to: OPEN2 + 150 * MIN },
  ]);
});

test('accuracy bars: fetched through the adapter\'s history (one minute), kept as prices only; a failed or short window is kept, never thrown', async () => {
  const asked = [];
  const client = {
    async history(contractId, { from, to, timeframe }) {
      asked.push([contractId, new Date(from).toISOString(), new Date(to).toISOString(), timeframe]);
      if (contractId === 'MES') throw new Error('down');
      return [bar(OPEN1), bar(OPEN1 + MIN), bar(OPEN1 + 200 * MIN)]; // one after the window's end: dropped
    },
  };
  const logs = [];
  const windows = [{ contractId: 'MES', from: OPEN1, to: OPEN1 + 150 * MIN }, { contractId: 'MNQ', from: OPEN1, to: OPEN1 + 150 * MIN }];
  const doc = await AB.fetchBars(client, windows, { log: m => logs.push(m) });
  assert.deepStrictEqual(asked, [['MES', '2026-04-23T13:30:00.000Z', '2026-04-23T16:00:00.000Z', 1], ['MNQ', '2026-04-23T13:30:00.000Z', '2026-04-23T16:00:00.000Z', 1]]);
  assert.deepStrictEqual(doc.bars, { MNQ: [OPEN1, OPEN1 + MIN].map(ms => ({ t: new Date(ms).toISOString(), o: 1, h: 2, l: 0.5, c: 1.5 })) });
  assert.deepStrictEqual(doc.windows.map(w => [w.contractId, w.bars, w.error]), [['MES', 0, 'down'], ['MNQ', 2, null]]);
  assert.match(logs[0], /MES: no one-minute bars for entry accuracy \(down\)/);
  // A client without history (or none): nothing fetched, never thrown.
  assert.deepStrictEqual((await AB.fetchBars(null, windows)).bars, {});
});

test('accuracy bars: written to and read from the run\'s folder; none or unreadable reads as no bars', () => {
  const dir = tmp();
  assert.deepStrictEqual(AB.readAccuracyBars(dir), { bars: {} });
  AB.writeAccuracyBars(dir, { bars: { MNQ: [bar(OPEN1)] } });
  assert.strictEqual(AB.readAccuracyBars(dir).bars.MNQ[0].t, bar(OPEN1).t);
  fs.writeFileSync(path.join(dir, AB.FILE), '{not json');
  assert.deepStrictEqual(AB.readAccuracyBars(dir), { bars: {} });
});

test('accuracy bars: a run\'s step fetches the windows of its entries\' fills and writes them; any failure is logged, never thrown', async () => {
  const home = tmp();
  const runDir = path.join(home, 'replay', 'r1');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'autotrader.json'), JSON.stringify({ timeframe: 3, sessions: [SESSION] }));
  fs.writeFileSync(path.join(home, 'entry-orders.json'), JSON.stringify([{ orderId: 7, at: new Date(OPEN1 + 14 * MIN).toISOString(), composed: { record: 'r', side: 'long', entry: 1 } }]));
  const days = { '2026-04-23': [{ t: 'x', trades: [{ orderId: 7, profitAndLoss: null, contractId: 'MNQ', creationTimestamp: new Date(OPEN1 + 15 * MIN).toISOString() }] }] };
  const asked = [];
  const client = { history: async (contractId, o) => { asked.push([contractId, o.from.toISOString(), o.to.toISOString()]); return [bar(OPEN1)]; } };
  const r = await AB.fetchForRun({ runDir, home, days, client });
  assert.deepStrictEqual(asked, [['MNQ', '2026-04-23T13:30:00.000Z', '2026-04-23T16:00:00.000Z']]);
  assert.deepStrictEqual([r.windows.length, AB.readAccuracyBars(runDir).bars.MNQ.length], [1, 1]);
  // `using`: the broker opened only when there is something to fetch.
  let opened = 0;
  const using = fn => { opened += 1; return fn(client); };
  assert.strictEqual((await AB.fetchForRun({ runDir, home, days, using })).windows.length, 1);
  assert.strictEqual(await AB.fetchForRun({ runDir: path.join(home, 'none'), home: path.join(home, 'none'), days: null, using }), null, 'no run there: nothing');
  assert.strictEqual(await AB.fetchForRun({ runDir, home, days: {}, using }), null, 'no fill: nothing');
  assert.strictEqual(opened, 1);
  // A broker that can't be opened: logged, null, never thrown.
  const logs = [];
  assert.strictEqual(await AB.fetchForRun({ runDir, home, days, using: async () => { throw new Error('no server'); }, log: m => logs.push(m) }), null);
  assert.match(logs[0], /not fetched \(no server\)/);
});

// Review round 3: a run fetched again (a finished run run again) while the broker can't answer.
function runHome() {
  const home = tmp();
  const runDir = path.join(home, 'replay', 'r1');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'autotrader.json'), JSON.stringify({ timeframe: 3, sessions: [SESSION] }));
  fs.writeFileSync(path.join(home, 'entry-orders.json'), JSON.stringify([{ orderId: 7, contractId: 'MNQ', composed: { side: 'long', record: 'r' } }, { orderId: 8, contractId: 'MNQ', composed: { side: 'long', record: 'r' } }]));
  const fill = (orderId, ms) => ({ orderId, profitAndLoss: null, contractId: 'MNQ', creationTimestamp: new Date(ms).toISOString() });
  const days = { '2026-04-23': [{ t: 'x', trades: [fill(7, OPEN1 + 15 * MIN)] }], '2026-04-24': [{ t: 'y', trades: [fill(8, OPEN2 + 15 * MIN)] }] };
  return { home, runDir, days };
}

test('accuracy bars (R3-3): a failed fetch never overwrites good bars: the window keeps them and records the failure', async () => {
  const { home, runDir, days } = runHome();
  await AB.fetchForRun({ runDir, home, days, client: { history: async (c, o) => [bar(o.from.getTime()), bar(o.from.getTime() + MIN)] } });
  assert.strictEqual(AB.readAccuracyBars(runDir).bars.MNQ.length, 4);
  // Run again while the store is rebuilding: every window fails. The file keeps every earlier bar and says why.
  const logs = [];
  await AB.fetchForRun({ runDir, home, days, client: { history: async () => { throw new Error('store is rebuilding'); } }, log: m => logs.push(m) });
  const doc = AB.readAccuracyBars(runDir);
  assert.strictEqual(doc.bars.MNQ.length, 4);
  assert.deepStrictEqual(doc.windows.map(w => [w.from, w.bars, w.error, w.kept]), [['2026-04-23T13:30:00.000Z', 0, 'store is rebuilding', 2], ['2026-04-24T13:30:00.000Z', 0, 'store is rebuilding', 2]]);
  assert.match(logs[0], /store is rebuilding/);
  // An empty answer (no error) is no better: the earlier bars stay. One window answered, the other failed: only the
  // answered one is replaced.
  await AB.fetchForRun({ runDir, home, days, client: { history: async () => [] } });
  assert.strictEqual(AB.readAccuracyBars(runDir).bars.MNQ.length, 4);
  assert.deepStrictEqual(AB.readAccuracyBars(runDir).windows.map(w => [w.bars, w.error, w.kept]), [[0, 'no bars returned', 2], [0, 'no bars returned', 2]]);
  const fresh = ms => ({ ...bar(ms), h: 9 });
  await AB.fetchForRun({ runDir, home, days, client: { history: async (c, o) => { if (o.from.getTime() === OPEN2) throw new Error('down'); return [fresh(OPEN1), fresh(OPEN1 + MIN), fresh(OPEN1 + 2 * MIN), fresh(OPEN1 + 3 * MIN)]; } } });
  const mixed = AB.readAccuracyBars(runDir);
  assert.deepStrictEqual(mixed.bars.MNQ.map(b => [b.t, b.h]), [[OPEN1, 9], [OPEN1 + MIN, 9], [OPEN1 + 2 * MIN, 9], [OPEN1 + 3 * MIN, 9], [OPEN2, 2], [OPEN2 + MIN, 2]].map(([ms, h]) => [new Date(ms).toISOString(), h]));
  assert.deepStrictEqual(mixed.windows.map(w => [w.bars, w.error, w.kept]), [[4, null, undefined], [0, 'down', 2]]);
});

test('accuracy bars (R3-5): a window past the server\'s clock gets the bars up to the clock, never an error', async () => {
  // The adapter's history (broker/adapter.js) against a server whose get_bars stops at its clock (a replay server mid-run,
  // or a live one: no bar from the future): the window to the session's end returns the bars to the clock.
  const { createAdapter } = require('../../scripts/lib/broker/adapter');
  const clock = OPEN1 + 40 * MIN;
  const server = Array.from({ length: 150 }, (_, i) => bar(OPEN1 + i * MIN)).filter(b => Date.parse(b.t) + MIN <= clock);
  const mcp = { call: async (name, a) => {
    assert.strictEqual(name, 'get_bars');
    const lo = Date.parse(a.startTime); const hi = Date.parse(a.endTime);
    return { bars: server.filter(b => Date.parse(b.t) >= lo && Date.parse(b.t) <= hi).slice(0, a.limit) };
  } };
  const client = createAdapter({ mcp });
  const doc = await AB.fetchBars(client, [{ contractId: 'MNQ', from: OPEN1, to: OPEN1 + 150 * MIN }]);
  assert.deepStrictEqual([doc.windows[0].error, doc.windows[0].bars], [null, 40]);
  assert.strictEqual(doc.bars.MNQ[doc.bars.MNQ.length - 1].t, new Date(clock - MIN).toISOString());
});

test('accuracy bars (R4-A3): a window\'s earlier bars are replaced only by an answer covering at least their span; a shorter one keeps them', async () => {
  const { home, runDir, days } = runHome();
  const span = (n, h = 2) => async (c, o) => Array.from({ length: n }, (_, i) => ({ ...bar(o.from.getTime() + i * MIN), h }));
  await AB.fetchForRun({ runDir, home, days, client: { history: span(5) } });
  // A shorter answer (the store mid-rebuild, a server whose clock stops early): the five earlier bars stay, the short
  // answer recorded.
  await AB.fetchForRun({ runDir, home, days, client: { history: span(3, 9) } });
  const doc = AB.readAccuracyBars(runDir);
  assert.deepStrictEqual(doc.bars.MNQ.map(b => b.h), [2, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
  assert.deepStrictEqual(doc.windows.map(w => [w.bars, w.error, w.kept]), [
    [3, 'short answer: 3 bars from 2026-04-23T13:30:00.000Z to 2026-04-23T13:32:00.000Z (3 inside the earlier span, widest gap 60 s); the earlier 5 bars span 2026-04-23T13:30:00.000Z to 2026-04-23T13:34:00.000Z (widest gap 60 s)', 5],
    [3, 'short answer: 3 bars from 2026-04-24T13:30:00.000Z to 2026-04-24T13:32:00.000Z (3 inside the earlier span, widest gap 60 s); the earlier 5 bars span 2026-04-24T13:30:00.000Z to 2026-04-24T13:34:00.000Z (widest gap 60 s)', 5],
  ]);
  // An answer covering at least the same span replaces them.
  await AB.fetchForRun({ runDir, home, days, client: { history: span(6, 7) } });
  assert.deepStrictEqual(AB.readAccuracyBars(runDir).bars.MNQ.map(b => b.h), Array(12).fill(7));
  // An answer starting later than the earlier bars is short too.
  await AB.fetchForRun({ runDir, home, days, client: { history: async (c, o) => Array.from({ length: 6 }, (_, i) => ({ ...bar(o.from.getTime() + (i + 1) * MIN), h: 1 })) } });
  assert.deepStrictEqual(AB.readAccuracyBars(runDir).bars.MNQ.map(b => b.h), Array(12).fill(7));
});

test('accuracy bars (R5-A3): covering means as many bars inside the earlier span and no wider gap, not only the same first and last bar', async () => {
  const { home, runDir, days } = runHome();
  const at = mins => async (c, o) => mins.map(m => ({ ...bar(o.from.getTime() + m * MIN), h: 7 }));
  // Earlier: minutes 0, 2, 4, 6, 8 (five bars, widest gap 2 minutes).
  await AB.fetchForRun({ runDir, home, days, client: { history: at([0, 2, 4, 6, 8]) } });
  // A hole in the middle with the same ends: 0, 1, 8 (fewer bars inside): kept.
  await AB.fetchForRun({ runDir, home, days, client: { history: at([0, 1, 8]) } });
  assert.deepStrictEqual(AB.readAccuracyBars(runDir).bars.MNQ.length, 10);
  // As many bars, the same ends, a wider hole (0, 1, 2, 3, 8: a 5-minute gap against 2): kept, recorded with both ends.
  await AB.fetchForRun({ runDir, home, days, client: { history: at([0, 1, 2, 3, 8]) } });
  const doc = AB.readAccuracyBars(runDir);
  assert.deepStrictEqual(doc.bars.MNQ.map(b => Date.parse(b.t) % (24 * 60 * MIN) / MIN - 810), [0, 2, 4, 6, 8, 0, 2, 4, 6, 8]);
  assert.match(doc.windows[0].error, /^short answer: 5 bars from 2026-04-23T13:30:00\.000Z to 2026-04-23T13:38:00\.000Z \(5 inside the earlier span, widest gap 300 s\); the earlier 5 bars span 2026-04-23T13:30:00\.000Z to 2026-04-23T13:38:00\.000Z \(widest gap 120 s\)$/);
  // Fewer bars inside with no wider gap (earlier 0, 1, 2, 6; then 0, 2, 6: both widest 4 minutes): kept.
  const other = runHome();
  await AB.fetchForRun({ runDir: other.runDir, home: other.home, days: other.days, client: { history: at([0, 1, 2, 6]) } });
  await AB.fetchForRun({ runDir: other.runDir, home: other.home, days: other.days, client: { history: at([0, 2, 6]) } });
  assert.strictEqual(AB.readAccuracyBars(other.runDir).bars.MNQ.length, 8);
  assert.match(AB.readAccuracyBars(other.runDir).windows[0].error, /\(3 inside the earlier span, widest gap 240 s\); the earlier 4 bars/);
  // Every minute 0..8: more bars, no wider gap: replaces.
  await AB.fetchForRun({ runDir, home, days, client: { history: at([0, 1, 2, 3, 4, 5, 6, 7, 8]) } });
  assert.strictEqual(AB.readAccuracyBars(runDir).bars.MNQ.length, 18);
});

test('accuracy bars (R6): an answer that starts later or ends sooner is short, however many bars it holds and however small its gaps', async () => {
  const at = mins => async (c, o) => mins.map(m => ({ ...bar(o.from.getTime() + m * MIN), h: 7 }));
  for (const [mins, from, to] of [[[1, 2, 3, 4, 5, 6, 7, 8], '13:31', '13:38'], [[0, 1, 2, 3, 4, 5, 6, 7], '13:30', '13:37']]) {
    const { home, runDir, days } = runHome();
    await AB.fetchForRun({ runDir, home, days, client: { history: at([0, 2, 4, 6, 8]) } });
    await AB.fetchForRun({ runDir, home, days, client: { history: at(mins) } });
    const doc = AB.readAccuracyBars(runDir);
    assert.strictEqual(doc.bars.MNQ.length, 10, mins.join(','));
    assert.match(doc.windows[0].error, new RegExp(`^short answer: 8 bars from 2026-04-23T${from}:00\\.000Z to 2026-04-23T${to}:00\\.000Z`));
  }
});
