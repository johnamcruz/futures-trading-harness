'use strict';

// Armed entries on one real day through the replay broker server's queue fill model (docs/EXPERT-READS.md, step 0 and
// step 3): 2023-01-26 NQ (the store's own prices), a long armed at 11:05 ET at 11922.00 as price falls toward it: fixture
// data picked in hindsight (the test pins the execution path, not the read). Each closed 1m bar the
// replay clock moves on and the runner's armed pass (armed-runner.js) runs on the server's own bars and account, through
// the adapter and the runner's gateway (the gate checks the placement against its authorization), as a replay step does;
// the server rests the plain stop-entry and settles it on its trade tape (BACKTESTER_FILL_MODEL=queue). The arm, the
// placement (the push extreme plus confirmTicks, its bracket), the fill at the server and the scorecard are pinned.
// The server and the data are the user's local ones (BACKTESTER_MCP_ENTRY: a build of the replay server with the queue
// fill model, BACKTESTER_DATA_DIR: its store with the trade tape, BACKTESTER_ORDERBOOK_DIR), never committed; without
// them the test skips.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const AR = require('../../scripts/lib/trading/armed-runner');
const AS = require('../../scripts/lib/trading/armed-store');
const AE = require('../../scripts/lib/trading/armed-entry');
const { openAdapter } = require('../../scripts/lib/broker/adapter');
const { tmpDir } = require('../helpers');

const ROOT = path.resolve(__dirname, '..', '..');
const ENTRY = process.env.BACKTESTER_MCP_ENTRY;
const DATA = process.env.BACKTESTER_DATA_DIR;
const BOOK = process.env.BACKTESTER_ORDERBOOK_DIR;
const TAPE = DATA ? path.join(DATA, 'derived', 'NQ', 'tape', '2023-01-26.bin.gz') : null;
const ready = Boolean(ENTRY && DATA && BOOK && fs.existsSync(ENTRY) && TAPE && fs.existsSync(TAPE));
const tick = 0.25;
const ACCOUNT = 1;
const ARM_AT = '2023-01-26T16:05:00.000Z'; // 11:05 ET
const LEVEL = 11922;
const UNTIL = Date.parse('2023-01-26T17:30:00Z');

test('armed entries, a real day through the replay server\'s queue fill model: armed, placed once at the push as a plain stop through the gate, filled by the server on its tape, scored', { skip: !ready && 'needs BACKTESTER_MCP_ENTRY (a queue-fill build), BACKTESTER_DATA_DIR (with the 2023-01-26 tape) and BACKTESTER_ORDERBOOK_DIR', timeout: 600000 }, async () => {
  const home = tmpDir();
  const run = tmpDir();
  const clockFile = path.join(run, 'clock.json');
  const setClock = t => fs.writeFileSync(clockFile, JSON.stringify({ now: new Date(t).toISOString() }));
  const envAt = t => ({
    ...process.env, FTH_HOME: home, FTH_BROKER: 'backtester', FTH_REPLAY_NOW: new Date(t).toISOString(), FTH_ARMED_ENTRIES: '1',
    FTH_ENTRY_HOURS: '', FTH_NO_ENTRY_WINDOWS: '', FTH_GATE_LOG: path.join(home, 'gate.jsonl'), FTH_BLACKOUTS_FILE: path.join(home, 'blackouts.json'), FTH_KILL_SWITCH_FILE: path.join(home, 'STOP'),
    BACKTESTER_FILL_MODEL: 'queue', BACKTESTER_CLOCK_FILE: clockFile, BACKTESTER_STATE_DIR: path.join(run, 'broker'), BACKTESTER_RUN_ID: 'armed-replay-day',
    BACKTESTER_START: '2023-01-25T23:00:00Z', BACKTESTER_END: '2023-01-26T21:00:00Z', BACKTESTER_JOURNAL_PATH: path.join(run, 'journal.jsonl'),
    BACKTESTER_ACCOUNT_ID: String(ACCOUNT), BACKTESTER_TRADING_ENABLED: 'true',
  });
  // One adapter (a replay step's process) per minute: the gateway's replay clock is its process's.
  // The multi-timeframe read the gate requires of a trend strategy's entry (the runner records it each cycle): long.
  const mtf = t => {
    const bar = new Date(Math.floor(t / 180000) * 180000 - 180000).toISOString();
    fs.mkdirSync(path.join(home, 'mtf'), { recursive: true });
    fs.writeFileSync(path.join(home, 'mtf', 'MNQ.json'), JSON.stringify({ symbol: 'MNQ', asOf: bar, closedAt: new Date(Date.parse(bar) + 180000).toISOString(), biases: { 240: 1, 60: 1, 15: 1 } }));
  };
  const step = async (t, fn) => {
    setClock(t);
    mtf(t);
    const a = openAdapter({ root: ROOT, env: envAt(t), timeoutMs: 120000 });
    try { return await fn(a); } finally { a.close(); }
  };
  const level = LEVEL;
  const stop = level - (AE.PARAMS.zoneTicks + 1) * tick;
  const auth = AE.authorize({ side: 'long', kind: 'confirm-stop', setup: 'trade_lifecycle', level: { name: 'support', price: level }, size: 1, stop, target: level + 40, invalidation: stop, expiresAt: new Date(Date.parse(ARM_AT) + AE.PARAMS.maxExpiryMin * 60000).toISOString() }, { at: ARM_AT, account: ACCOUNT, root: 'MNQ' });
  AS.arm(home, auth, { now: new Date(ARM_AT) });
  const decisions = [];
  let filled = null;
  for (let t = Date.parse(ARM_AT) + 60000; t <= UNTIL && !filled; t += 60000) {
    await step(t, async a => {
      const bars = await a.closedBars('MNQ', { minutes: 1, limit: AE.PARAMS.maxExpiryMin, now: new Date(t) });
      const acct = await a.accountState(ACCOUNT);
      const r = await AR.armedPass({ home, client: a, account: ACCOUNT, item: { symbol: 'MNQ', contractId: 'MNQ', bars }, orders: acct.orders, positions: acct.positions, now: new Date(t), tick });
      if (r) decisions.push({ at: new Date(t).toISOString(), action: r.action, why: r.why, order: r.order ? { type: r.order.type, stopPrice: r.order.stopPrice } : null });
      if (r && r.action === 'filled') filled = { at: t, positions: acct.positions };
      if (r && r.action === 'place') {
        // The order rests at the server, a plain stop with its bracket.
        const again = await a.accountState(ACCOUNT);
        assert.ok(again.orders.some(o => String(o.customTag || '').startsWith(AR.TAG) && Number(o.stopPrice) === r.order.stopPrice), JSON.stringify(again.orders));
      }
    });
  }
  const placed = decisions.filter(d => d.action === 'place');
  assert.strictEqual(placed.length, 1, `placed once: ${JSON.stringify(decisions)}`);
  const push = AS.pushOf(home, auth.id);
  assert.strictEqual(placed[0].order.type, 'stop');
  // The golden: the push's extreme 11922.75 (the 11:07 bar's low, inside the zone), the stop-entry at 11924.75 once the
  // 11:07 bar closed beneath it (the bar before had closed past its trigger: wait, never a stop through the market).
  assert.deepStrictEqual([placed[0].at, push.extreme, placed[0].order.stopPrice], ['2023-01-26T16:08:00.000Z', 11922.75, 11924.75]);
  assert.strictEqual(placed[0].order.stopPrice, push.extreme + AE.PARAMS.confirmTicks * tick, 'the push extreme plus confirmTicks');
  assert.ok(Math.abs(push.extreme - level) <= AE.PARAMS.zoneTicks * tick, 'the push extreme inside the level\'s zone');
  assert.ok(filled, `filled by the server: ${JSON.stringify(decisions)}`);
  // The server's fill: at or beyond the trigger (a stop fills at the worse of its price and the print), stamped at a print.
  const fills = await step(filled.at, a => a.fillsSince(ACCOUNT, new Date(ARM_AT)));
  const opening = fills.find(f => f.side === 0 && (f.profitAndLoss === null || f.profitAndLoss === undefined));
  assert.ok(opening && opening.price >= placed[0].order.stopPrice, JSON.stringify(fills));
  const orders = await step(filled.at, a => a.ordersSince(ACCOUNT, new Date(ARM_AT)));
  const entry = orders.find(o => String(o.customTag || '').startsWith(AR.TAG));
  assert.ok(entry, JSON.stringify(orders));
  // The golden fill: the server's tape settled the stop at the first print through it, 11925.00 (one tick past the trigger)
  // at 11:08:00.142 ET, stamped at that print. By the fill, the push's extreme is 11922.75, the one it was placed on (no
  // extension): 9 ticks (confirmTicks plus the tick of slippage). Its later low, 11920.75, came after the fill and is
  // never read (it read 17 before the fill's bars were bounded).
  assert.deepStrictEqual([opening.price, opening.creationTimestamp, entry.fillStamp], [11925, '2023-01-26T16:08:00.142Z', 'trade']);
  const by = AS.summary(home, { now: new Date(UNTIL) });
  assert.deepStrictEqual([by.fillToExtremeTicks.stop, by.fillToTriggerTicks.stop, by.extensionTicks], [9, 1, 0]);
  const sum = AS.summary(home, { now: new Date(UNTIL) });
  assert.deepStrictEqual([sum.filled, sum.filledPastInvalidation, sum.placedUnfilled], [1, 0, 0]);
  assert.ok(Number.isFinite(sum.fillToExtremeTicks.stop), 'the fill-to-extreme ticks scored');
  // No market order from this path.
  assert.ok(!orders.some(o => Number(o.type) === 2 && !String(o.customTag || '').includes('bracket')), JSON.stringify(orders.map(o => [o.type, o.customTag])));
});
