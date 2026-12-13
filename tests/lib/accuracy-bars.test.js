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
