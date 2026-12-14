'use strict';

// Armed entries on one real day (docs/EXPERT-READS.md, "Every step of the entry tested"): 2023-01-26 NQ, the overnight
// low as the level, a long armed at 10:58 ET as price approaches it. The runner's armed pass (armed-runner.js) runs on
// each closed 1m bar against a broker that rests the order and fills a stop on the first bar trading through it; the
// arm, the placement (a plain stop at the push extreme plus confirmTicks, its bracket), the trigger, the fill and the
// scorecard row are pinned; shadow on the same day makes the identical decisions and sends nothing. The bars are the
// user's local 1m file (FTH_REAL_1M_CSV: datetime,open,high,low,close,volume, back-adjusted as that file is), never
// committed; without it the test skips.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const AR = require('../../scripts/lib/trading/armed-runner');
const AS = require('../../scripts/lib/trading/armed-store');
const AE = require('../../scripts/lib/trading/armed-entry');
const { tmpDir } = require('../helpers');

const CSV = process.env.FTH_REAL_1M_CSV;
const DAY_FROM = Date.parse('2023-01-26T15:50:00Z');
const DAY_TO = Date.parse('2023-01-26T17:30:00Z');
const tick = 0.25;

function dayBars() {
  const out = [];
  for (const line of fs.readFileSync(CSV, 'utf8').split('\n')) {
    if (!line.startsWith('2023-01-26')) continue;
    const [t, o, h, l, c] = line.split(',');
    const ms = Date.parse(t.replace(' ', 'T'));
    if (ms >= DAY_FROM && ms < DAY_TO) out.push({ t: new Date(ms).toISOString(), o: +o, h: +h, l: +l, c: +c });
  }
  return out;
}

async function runDay(shadow) {
  const home = tmpDir();
  const level = 15039.75;
  const stop = level - (AE.PARAMS.zoneTicks + 1) * tick;
  const at = '2023-01-26T15:58:00.000Z';
  const auth = AE.authorize({ side: 'long', kind: 'confirm-stop', setup: 'trade_lifecycle', level: { name: 'overnight low', price: level }, size: 1, stop, target: level + 40, invalidation: stop, expiresAt: new Date(Date.parse(at) + AE.PARAMS.maxExpiryMin * 60000).toISOString() }, { at, account: 7, root: 'MNQ' });
  AS.arm(home, auth, { now: new Date(at) });
  const bars = dayBars();
  const orders = [];
  const sent = [];
  let placedAt = null;
  let position = null;
  const decisions = [];
  const client = {
    placeArmed: async (_a, args) => {
      AS.use(home, auth.id, { at: decisions.length ? decisions[decisions.length - 1].at : at });
      sent.push(args);
      placedAt = decisions.length ? decisions[decisions.length - 1].at : at;
      if (shadow) return { success: true, orderId: null, shadow: true, notSent: true };
      orders.push({ id: 1, customTag: args.customTag, type: 4, side: 0, stopPrice: args.stopPrice });
      return { orderId: 1 };
    },
    cancelOrder: async () => { orders.length = 0; },
    // The order's row (search_orders) as the replay server writes it under the queue fill model when the minute settles
    // by the bar rule: "bar-close". (Under the touch model it writes no stamp, and a fill on a whole minute is taken as
    // bar-close all the same.)
    // The rows created from its start time on (the order was placed at the arm's push): none without one.
    ordersSince: async (_a, start) => (position && start instanceof Date && Date.parse(placedAt) >= start.getTime() ? [{ id: 1, creationTimestamp: placedAt, customTag: sent[0].customTag, status: 2, type: 4, side: 0, size: 1, fillStamp: 'bar-close' }] : []),
  };
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    // The broker: a resting buy stop fills on the first bar trading through it (at its price, or the open past it),
    // stamped at that bar's close as the replay server's bar rule stamps a resting fill (the extreme is read by the fill).
    if (orders.length && b.h >= orders[0].stopPrice) {
      position = { contractId: 'MNQ', type: 1, size: 1, averagePrice: Math.max(orders[0].stopPrice, b.o), creationTimestamp: new Date(Date.parse(b.t) + 60000).toISOString() };
      orders.length = 0;
    }
    const now = new Date(Date.parse(b.t) + 60000);
    if (now.getTime() <= Date.parse(at)) continue;
    const seen = bars.slice(0, i + 1).filter(x => Date.parse(x.t) >= Date.parse(at));
    const r = await AR.armedPass({ home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: seen }, orders: orders.map(o => ({ ...o })), positions: position ? [position] : [], now, tick });
    if (r) decisions.push({ at: now.toISOString(), action: r.action, order: r.order ? { type: r.order.type, stopPrice: r.order.stopPrice } : null });
    if (r && r.action === 'filled') break;
  }
  return { home, decisions, sent, position, summary: AS.summary(home, { now: new Date(DAY_TO) }) };
}

test('armed entries, a real day (2023-01-26): armed, placed once at the push as a plain stop, triggered, filled, scored; shadow decides the same and sends nothing', { skip: !CSV || !fs.existsSync(CSV) ? 'FTH_REAL_1M_CSV (a local 1m file) not set' : false }, async () => {
  const on = await runDay(false);
  const placed = on.decisions.find(d => d.action === 'place');
  assert.ok(placed, JSON.stringify(on.decisions));
  assert.deepStrictEqual(placed.order, { type: 'stop', stopPrice: 15043.75 }, 'the push extreme 15041.75 plus confirmTicks 8');
  assert.strictEqual(on.sent.length, 1, 'placed once, never moved');
  assert.deepStrictEqual([on.sent[0].stopLossBracket.ticks, on.sent[0].takeProfitBracket.ticks], [Math.round((15043.75 - 15037.5) / tick), Math.round((15079.75 - 15043.75) / tick)]);
  assert.deepStrictEqual([on.position.averagePrice, on.decisions.at(-1).action], [15043.75, 'filled']);
  // Stamped "bar-close" on its order's row (the replay's bar rule): it belongs to the bar ending at the stamp, read from
  // its open to the fill price. The bar's low, 15040.5, 5 ticks past the placement's extreme, is inside that bar in an
  // order a bar can't tell (it read 13 when the bar was read whole): never counted as before the fill. 8 ticks
  // (confirmTicks), a lower bound at bar resolution, so reported apart and never in the targets' tick-resolution medians.
  assert.deepStrictEqual([on.summary.filled, on.summary.filledPastInvalidation, on.summary.barResolution], [1, 0, { n: 1, fillToExtremeTicks: 8, filledPastInvalidation: 0 }]);
  assert.deepStrictEqual([on.summary.fillToExtremeTicks.stop, on.summary.fillToTriggerTicks.stop, on.summary.extensionTicks], [null, null, null]);
  const shadow = await runDay(true);
  const placedShadow = shadow.decisions.find(d => d.action === 'shadow');
  assert.deepStrictEqual([placedShadow.at, placedShadow.order], [placed.at, placed.order], 'the same decision at the same bar');
  assert.strictEqual(shadow.position, null, 'shadow sends nothing: no fill');
});
