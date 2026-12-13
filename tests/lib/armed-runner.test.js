'use strict';

// The runner's side of armed entries (scripts/lib/trading/armed-runner.js) on a synthetic day: an authorization armed in
// a cycle, the push into the level's zone, the trailing stop-entry placed (the gateway spending the authorization), then
// a cancel when the plan dies, a fill checked against the plan's stop, or a flatten when the push went past it.

const test = require('node:test');
const assert = require('node:assert');
const AR = require('../../scripts/lib/trading/armed-runner');
const AS = require('../../scripts/lib/trading/armed-store');
const AE = require('../../scripts/lib/trading/armed-entry');
const { tmpDir } = require('../helpers');

const T0 = Date.parse('2026-04-23T13:40:00Z');
const MIN = 60000;
const tick = 0.25;
// Each bar closes half a point off its low (a long's push: price near the extreme at the close).
const bars = ranges => ranges.map(([l, h], i) => ({ t: new Date(T0 + i * MIN).toISOString(), o: h, h, l, c: l + 0.5 }));

/** A day: the plan armed at T0 (a long at 21490, stop 21485), a fake broker behind a fake gateway that spends the authorization. */
function day() {
  const home = tmpDir();
  const plan = { side: 'long', kind: 'confirm-stop', level: { name: 'opening range low', price: 21490 }, size: 2, stop: 21485, invalidation: 21485, expiresAt: new Date(T0 + 20 * MIN).toISOString() };
  const auth = AE.authorize(plan, { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  AS.arm(home, auth, { now: new Date(T0) });
  const orders = [];
  const calls = [];
  const client = {
    placeArmed: async (account, args) => { calls.push(['place', args]); AS.use(home, auth.id, { at: new Date(T0).toISOString() }); orders.push({ id: 41, customTag: args.customTag, type: 5, side: 0 }); return { orderId: 41 }; },
    cancelOrder: async (account, id) => { calls.push(['cancel', id]); orders.splice(orders.findIndex(o => o.id === id), 1); },
    closePosition: async (account, contractId) => { calls.push(['close', contractId]); },
  };
  const pass = (ranges, at, o = {}) => AR.armedPass({ home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(ranges) }, orders, positions: o.positions || [], now: new Date(T0 + at * MIN), noCycles: o.noCycles || false, tick });
  return { home, auth, orders, calls, pass };
}

test('armed runner: nothing before the push; at the push in the zone the trailing stop-entry is placed, once', async () => {
  const d = day();
  assert.strictEqual(await d.pass([[21500, 21505]], 1), null);
  const placed = await d.pass([[21500, 21505], [21489, 21494]], 2);
  assert.deepStrictEqual([placed.action, placed.id], ['place', d.auth.id]);
  const [kind, args] = d.calls[0];
  assert.deepStrictEqual([kind, args.type, args.side, args.size, args.customTag, args.stopLossBracket.type], ['place', 'trailing_stop', 'buy', 2, `${AR.TAG}${d.auth.id}`, 'stop']);
  assert.match(args.rationale, new RegExp(`^setup:trade_lifecycle long \\[armed\\] ${d.auth.id.replace(/[:.]/g, '\\$&')},`));
  // The push it saw, recorded for the gate.
  assert.deepStrictEqual(AS.pushOf(d.home, d.auth.id), { extreme: 21489 });
  // Working: no second placement, nothing else while the plan lives.
  assert.strictEqual(await d.pass([[21500, 21505], [21489, 21494], [21489.5, 21493]], 3), null);
  assert.strictEqual(d.calls.length, 1);
});

test('armed runner: a working one is cancelled when the plan dies (expiry, the stop crossed, no cycles), never left resting', async () => {
  for (const [ranges, at, o, why] of [
    [[[21500, 21505], [21489, 21494]], 21, {}, /expired/],
    [[[21500, 21505], [21489, 21494], [21484, 21489]], 4, {}, /crossed the invalidation|crossed the plan's stop|left the level's zone/],
    [[[21500, 21505], [21489, 21494]], 4, { noCycles: true }, /no cycle may run/],
  ]) {
    const d = day();
    await d.pass([[21500, 21505], [21489, 21494]], 2);
    const r = await d.pass(ranges, at, o);
    assert.deepStrictEqual([r.action, d.calls.at(-1)[0], d.calls.at(-1)[1]], ['cancel', 'cancel', 41]);
    assert.match(r.why, why);
    assert.strictEqual(AS.states(d.home).get(d.auth.id).cancelled.why, r.why);
  }
});

test('armed runner: a fill is checked once against the plan\'s stop; a push that reached it closes the position at once ("filled past invalidation")', async () => {
  const open = [{ contractId: 'MNQ', size: 2, type: 1 }];
  const d = day();
  await d.pass([[21500, 21505], [21489, 21494]], 2);
  d.orders.length = 0; // filled: the order is gone, the position is open
  const ok = await d.pass([[21500, 21505], [21489, 21494], [21490, 21496]], 3, { positions: open });
  assert.deepStrictEqual([ok.action, d.calls.some(c => c[0] === 'close')], ['filled', false]);
  assert.strictEqual(await d.pass([[21500, 21505], [21489, 21494], [21490, 21496]], 4, { positions: open }), null, 'checked once');
  // The push ran to the plan's stop before the turn (the trail outran the watcher): flatten.
  const bad = day();
  await bad.pass([[21500, 21505], [21489, 21494]], 2);
  bad.orders.length = 0;
  const r = await bad.pass([[21500, 21505], [21489, 21494], [21485, 21492]], 3, { positions: open });
  assert.deepStrictEqual([r.action, bad.calls.at(-1)], ['flatten', ['close', 'MNQ']]);
  assert.match(r.why, /filled past invalidation/);
  assert.strictEqual(AS.summary(bad.home, { now: new Date(T0 + 30 * MIN) }).filledPastInvalidation, 1);
});

test('armed runner: no placement while no cycle may run or with a position open; a plain limit is never placed by it', async () => {
  const d = day();
  assert.strictEqual(await d.pass([[21500, 21505], [21489, 21494]], 2, { noCycles: true }), null);
  assert.strictEqual(await d.pass([[21500, 21505], [21489, 21494]], 2, { positions: [{ contractId: 'MNQ', size: 1, type: 1 }] }), null);
  assert.strictEqual(d.calls.length, 0);
});

test('armed runner: a placement the gate refuses as void (a trade or a loss since the arm) cancels the plan, never retried', async () => {
  const d = day();
  const AR2 = require('../../scripts/lib/trading/armed-runner');
  const r = await AR2.armedPass({ home: d.home, client: { placeArmed: async () => { throw new Error('[armed] void: a trade or a loss since the arm (x); arm again after the review'); } }, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars([[21500, 21505], [21489, 21494]]) }, orders: [], positions: [], now: new Date(T0 + 2 * MIN), tick });
  assert.strictEqual(r.action, 'void');
  assert.match(AS.states(d.home).get(d.auth.id).cancelled.why, /void/);
  assert.strictEqual(AS.live(d.home, { account: 7, root: 'MNQ', now: new Date(T0 + 3 * MIN) }), null, 'a new arm is needed');
});

test('armed runner: in shadow the same steps run and the would-be order is logged, never sent (the gateway answers shadow)', async () => {
  const d = day();
  const logs = [];
  const r = await AR.armedPass({ home: d.home, client: { placeArmed: async () => ({ success: true, orderId: null, shadow: true, notSent: true }) }, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars([[21500, 21505], [21489, 21494]]) }, orders: [], positions: [], now: new Date(T0 + 2 * MIN), tick, log: m => logs.push(m) });
  assert.deepStrictEqual([r.action, r.order.type, r.order.trailPrice], ['shadow', 'trailing_stop', 21490.5]);
  assert.match(logs.join('\n'), /would place \(shadow, not sent\) the armed entry .*trailPrice 21490.5, stop bracket 22 ticks/);
});

test('armed runner, broker reply faults: a lost or late reply (the order did go), a refusal or an error (it did not): never a second order on one plan', async () => {
  const P = [[21500, 21505], [21489, 21494]];
  for (const [fault, went] of [['lost reply', true], ['late reply', true], ['refused', false], ['errored', false]]) {
    const d = day();
    let sends = 0;
    const client = {
      // The gateway spends the authorization before the send (armed-gateway.js); then the fault.
      placeArmed: async (account, args) => {
        sends += 1;
        AS.use(d.home, d.auth.id, { at: new Date(T0 + 2 * MIN).toISOString() });
        if (went) d.orders.push({ id: 51, customTag: args.customTag });
        throw new Error(fault === 'refused' ? 'order refused by the broker' : `${fault}: no answer`);
      },
      cancelOrder: async () => {},
      closePosition: async () => {},
    };
    const r = await AR.armedPass({ home: d.home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: d.orders, positions: [], now: new Date(T0 + 2 * MIN), tick });
    assert.strictEqual(r.action, 'refused', fault);
    // The next passes: the authorization is spent, so no second send whatever happened; an order that did go is managed.
    for (const at of [3, 4]) await AR.armedPass({ home: d.home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: d.orders, positions: [], now: new Date(T0 + at * MIN), tick });
    assert.strictEqual(sends, 1, `${fault}: one send`);
    const late = await AR.armedPass({ home: d.home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: d.orders, positions: [], now: new Date(T0 + 21 * MIN), tick });
    assert.strictEqual(late ? late.action : null, went ? 'cancel' : null, `${fault}: an order that went is cancelled at the plan's expiry; none to cancel otherwise`);
  }
});
