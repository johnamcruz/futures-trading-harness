'use strict';

// End to end on a real stored day (docs/EXPERT-READS.md, "End to end", step 1-2): the replay broker server (its
// get_level_flow over the store's trade tape and book) -> the contract translator and the adapter -> the runner's tape
// step (runner-wiring.js tapeRecorder: one read for every marked level in reach, over the briefing's window) -> the briefing's
// Tape line under each Level line, the exact text the model receives. Each volume the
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
const LS = require('../../scripts/lib/trading/level-states');
const LT = require('../../scripts/lib/trading/level-tape');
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

test('the Tape lines on a real day carry the replay server\'s values at each marked level, equal to sums over the raw tape; an untraded level says so; nothing after the clock', { skip: !ready && 'needs BACKTESTER_MCP_ENTRY, BACKTESTER_DATA_DIR, BACKTESTER_ORDERBOOK_DIR and the day\'s tape' }, async () => {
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
    // The window: the last closed 1m bar (a narrow one keeps every level of the test within the runner's reach of price).
    const since = last.t;
    const win = bars.filter(b => Date.parse(b.t) >= Date.parse(since));
    const from = bars.indexOf(win[0]);
    const onTick = p => Math.round(p / tick) * tick;
    // Three marked levels in reach: the last close (traded), a window extreme (traded), and one 12 ticks past every bar of
    // the window (nothing traded near it: its line must say so, never a row of zeros).
    const high = Math.max(...win.map(b => b.h));
    const marks = [['test level', onTick(last.c)], ['window extreme', high === onTick(last.c) ? Math.min(...win.map(b => b.l)) : high], ['untraded level', high + 12 * tick]];
    const levelStates = marks.map(([name, price]) => ({ name, price, side: 'high', away: price - last.c, span: 10, state: 'untouched', reachTicks: LS.closestTicks(bars, price, tick, from) }));
    assert.strictEqual(levelStates[2].reachTicks, 12);
    writeBriefing(home, { symbol: 'MNQ', contractId: 'MNQ', minutes: 3, price: last.c, asOf: last.t, closedAt: CLOCK, sections: { m3: { version: 1, validUntil: CLOCK, data: { levelStates, tapeWindow: { since, until: CLOCK, levels: LT.tapeLevels(levelStates, { price: last.c, tick, maxTicks: 80, max: 6 }) } } } } });
    const tape = await tapeRecorder({ home, client })({ symbol: 'MNQ', contractId: 'MNQ', tickSize: tick, lane: 0, bar: { t: last.t } });
    assert.ok(tape && tape.levels.length === 3 && tape.levels.every(e => e.complete), JSON.stringify({ marks, notes: tape && tape.levels.map(e => e.note) }));
    assert.ok(Date.parse(tape.asOf) <= Date.parse(CLOCK), `asOf ${tape.asOf} is not after the clock`);
    // The exact lines the model receives (the rendered briefing): each Tape line directly under its own Level line.
    const lines = renderBriefing(readBriefing(home, 'MNQ'), { now: new Date(CLOCK) }).split('\n');
    const to = Date.parse(tape.asOf);
    const prints = rawTape();
    for (const [name, level] of marks) {
      const at = lines.findIndex(l => l.startsWith(`- Level ${name} `));
      const line = lines[at + 1];
      assert.ok(at >= 0 && line.startsWith(`- Tape at ${name} ${level} `), lines.join('\n'));
      // Independent sums over the raw tape: the window [since, asOf], at the level and within 2 ticks, by side.
      const sum = (f, s) => prints.filter(p => p.t >= Date.parse(since) && p.t <= to && f(p) && p.side === s).reduce((a, p) => a + p.size, 0);
      const k = p => Math.round((p.price - level) / tick);
      const expect = { atBuy: sum(p => k(p) === 0, 1), atSell: sum(p => k(p) === 0, -1), nearBuy: sum(p => Math.abs(k(p)) <= 2, 1), nearSell: sum(p => Math.abs(k(p)) <= 2, -1) };
      if (name === 'untraded level') {
        assert.match(line, /: no trades near untraded level .*the closest was 12 ticks away\)\.$/);
        assert.strictEqual(expect.nearBuy + expect.nearSell, 0, 'the raw tape agrees: nothing traded near it');
        continue;
      }
      const shown = Object.fromEntries(line.slice(line.indexOf('): ') + 3, -1).split('; ').map(kv => { const i = kv.lastIndexOf(' '); return [kv.slice(0, i), kv.slice(i + 1)]; }));
      const delta = ms => prints.filter(p => p.t > to - ms && p.t <= to && Math.abs(k(p)) <= 2).reduce((a, p) => a + p.side * p.size, 0);
      expect.delta30s = delta(30000);
      expect.delta60s = delta(60000);
      for (const [key, v] of Object.entries(expect)) assert.strictEqual(Number(shown[key]), v, `${name} ${key}: the line says ${shown[key]}, the raw tape ${v}`);
      assert.ok(expect.nearBuy + expect.nearSell > 0, `the window traded near ${name}`);
    }
    assert.strictEqual(lines.filter(l => l.startsWith('- Tape words')).length, 1, 'the words once');
    // Nothing after the clock: the tape file has later prints, and none of them counts.
    assert.ok(prints.some(p => p.t > Date.parse(CLOCK)), 'the day goes on after the clock');
  } finally {
    client.close();
  }
});
