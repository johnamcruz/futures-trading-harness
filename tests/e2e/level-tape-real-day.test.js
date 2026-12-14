'use strict';

// End to end on a real stored day (docs/EXPERT-READS.md, "End to end", step 1-2): the replay broker server (its
// get_level_flow over the store's trade tape and book) -> the contract translator and the adapter -> the runner's tape
// step (runner-wiring.js tapeRecorder) -> the briefing's Tape line, the exact text the model receives. Each volume the
// line carries is checked against an independent sum over the store's raw tape file (decoded here, outside the code
// under test), and nothing after the replay clock is read. The data and the server are the user's local ones
// (BACKTESTER_MCP_ENTRY, BACKTESTER_DATA_DIR, BACKTESTER_ORDERBOOK_DIR), never committed; without them the test skips.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { openAdapter } = require('../../scripts/lib/broker/adapter');
const { tapeRecorder, levelDocsFrom } = require('../../scripts/lib/runner-wiring');
const { readBriefing, writeBriefing, renderBriefing } = require('../../scripts/lib/trading/briefing');
const { tmpDir } = require('../helpers');

const ROOT = path.resolve(__dirname, '..', '..');
const ENTRY = process.env.BACKTESTER_MCP_ENTRY;
const DATA = process.env.BACKTESTER_DATA_DIR;
const BOOK = process.env.BACKTESTER_ORDERBOOK_DIR;
const DAY = '2024-03-05';
const CLOCK = '2024-03-05T15:10:00.000Z'; // 10:10 ET
const TAPE = DATA ? path.join(DATA, 'derived', 'NQ', 'tape', `${DAY}.bin.gz`) : null;
const ready = Boolean(ENTRY && DATA && BOOK && fs.existsSync(ENTRY) && TAPE && fs.existsSync(TAPE));
const tick = 0.25;

/** The raw tape file, decoded independently of the servers' code (4-byte header length, JSON header, t, price, size, side). */
function rawTape() {
  const raw = zlib.gunzipSync(fs.readFileSync(TAPE));
  const hl = raw.readUInt32LE(0);
  const n = JSON.parse(raw.subarray(4, 4 + hl).toString('utf8')).prints;
  let at = 4 + hl;
  const col = (bytes, read) => { const out = []; for (let i = 0; i < n; i++) out.push(read(at + i * bytes)); at += n * bytes; return out; };
  const t = col(8, o => raw.readDoubleLE(o));
  const price = col(8, o => raw.readDoubleLE(o));
  const size = col(4, o => raw.readUInt32LE(o));
  const side = col(1, o => raw.readInt8(o));
  return t.map((x, i) => ({ t: x, price: price[i], size: size[i], side: side[i] }));
}

test('the Tape line on a real day carries the replay server\'s values, equal to sums over the raw tape, nothing after the clock', { skip: !ready && 'needs BACKTESTER_MCP_ENTRY, BACKTESTER_DATA_DIR, BACKTESTER_ORDERBOOK_DIR and the day\'s tape' }, async () => {
  const home = tmpDir();
  const env = {
    ...process.env, FTH_HOME: home, FTH_BROKER: 'backtester', FTH_REPLAY_NOW: CLOCK, BACKTESTER_NOW: CLOCK, BACKTESTER_STATE_DIR: tmpDir(), BACKTESTER_JOURNAL_PATH: path.join(home, 'journal.jsonl'),
  };
  const client = openAdapter({ root: ROOT, env, timeoutMs: 60000 });
  try {
    client.levelDocs = await levelDocsFrom(client, null, () => {});
    assert.ok(client.levelDocs && Object.keys(client.levelDocs).length > 0, 'the server describes its level keys');
    const bars = await client.closedBars('MNQ', { minutes: 1, limit: 10, now: new Date(CLOCK) });
    const last = bars[bars.length - 1];
    assert.ok(Date.parse(last.t) + 60000 <= Date.parse(CLOCK), 'closed bars only');
    const level = Math.round(last.c / tick) * tick;
    const since = new Date(Date.parse(CLOCK) - 5 * 60000).toISOString();
    writeBriefing(home, { symbol: 'MNQ', contractId: 'MNQ', minutes: 3, price: last.c, asOf: last.t, closedAt: CLOCK, sections: { m3: { version: 1, validUntil: CLOCK, data: { nearestLiquidity: { at: [{ name: 'test level', price: level }], above: [], below: [] } } } } });
    const tape = await tapeRecorder({ home, client })({ symbol: 'MNQ', contractId: 'MNQ', tickSize: tick, lane: 0, bar: { t: since } });
    assert.ok(tape && tape.complete, 'a complete tape');
    assert.ok(Date.parse(tape.asOf) <= Date.parse(CLOCK), `asOf ${tape.asOf} is not after the clock`);
    // The exact lines the model receives (the rendered briefing).
    const text = renderBriefing(readBriefing(home, 'MNQ'), { now: new Date(CLOCK) });
    const line = text.split('\n').find(l => l.startsWith('- Tape at test level'));
    assert.ok(line, text);
    const shown = Object.fromEntries(line.slice(line.indexOf('): ') + 3, -1).split('; ').map(kv => { const i = kv.lastIndexOf(' '); return [kv.slice(0, i), kv.slice(i + 1)]; }));
    // Independent sums over the raw tape: the window [since, asOf], at the level and within 2 ticks, by side.
    const from = Date.parse(since);
    const to = Date.parse(tape.asOf);
    const prints = rawTape();
    const sum = (f, s) => prints.filter(p => p.t >= from && p.t <= to && f(p) && p.side === s).reduce((a, p) => a + p.size, 0);
    const k = p => Math.round((p.price - level) / tick);
    const expect = { atBuy: sum(p => k(p) === 0, 1), atSell: sum(p => k(p) === 0, -1), nearBuy: sum(p => Math.abs(k(p)) <= 2, 1), nearSell: sum(p => Math.abs(k(p)) <= 2, -1) };
    const delta = ms => prints.filter(p => p.t > to - ms && p.t <= to && Math.abs(k(p)) <= 2).reduce((a, p) => a + p.side * p.size, 0);
    expect.delta30s = delta(30000);
    expect.delta60s = delta(60000);
    for (const [key, v] of Object.entries(expect)) assert.strictEqual(Number(shown[key]), v, `${key}: the line says ${shown[key]}, the raw tape ${v}`);
    assert.ok(expect.nearBuy + expect.nearSell > 0, 'the window traded near the level');
    // Nothing after the clock: the tape file has later prints, and none of them counts.
    assert.ok(prints.some(p => p.t > Date.parse(CLOCK)), 'the day goes on after the clock');
  } finally {
    client.close();
  }
});
