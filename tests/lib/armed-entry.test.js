'use strict';

// Armed entries (scripts/lib/trading/armed-entry.js): arming a plan, its authorization, the push extreme in the level's
// zone, the confirming stop-entry's order, the placement check against the authorization, the chase refusal, the
// stop-entry's own late rule. MNQ, tick 0.25.

const test = require('node:test');
const assert = require('node:assert');
const A = require('../../scripts/lib/trading/armed-entry');

const T0 = Date.parse('2026-04-23T13:40:00Z');
const MIN = 60000;
const now = new Date(T0);
const tick = 0.25;
const params = { chaseTicks: 8, zoneTicks: 8, maxDistanceTicks: 80, maxExpiryMin: 30, confirmTicks: 4, limitReachTicks: 8, triggerFromExtremeTicks: 8 };
const plan = (o = {}) => ({ side: 'long', kind: 'confirm-stop', level: { name: 'opening range low', price: 21490 }, size: 3, stop: 21485, invalidation: 21484, expiresAt: new Date(T0 + 20 * MIN).toISOString(), confirmed: null, condition: null, ...o });
const bars = ranges => ranges.map(([l, h], i) => ({ t: new Date(T0 + i * MIN).toISOString(), o: h, h, l, c: l }));

test('armed entry: a plan is armed only whole, before price arrives, within reach of its level', () => {
  assert.deepStrictEqual(A.armProblems(plan(), { price: 21496, tick, now, params }), []);
  const p = (o, ctx = {}) => A.armProblems(plan(o), { price: 21496, tick, now, params, ...ctx }).join(' | ');
  assert.match(p({ level: null }), /a cited level with its price is required/);
  assert.match(p({ size: 0 }), /the size/);
  assert.match(p({ expiresAt: null }), /an expiry is required/);
  assert.match(p({ expiresAt: new Date(T0 - 1).toISOString() }), /the expiry has passed/);
  assert.match(p({ expiresAt: new Date(T0 + 31 * MIN).toISOString() }), /more than 30 minutes away/);
  assert.match(p({ invalidation: null }), /the invalidation price is required/);
  assert.match(p({ invalidation: 21492 }), /the invalidation 21492 is not beyond the level 21490 on the long's losing side/);
  assert.match(p({ stop: null }), /the stop \(the existing stop rules' price for the plan\) is required/);
  assert.match(p({ stop: 21491 }), /the stop 21491 is not beyond the level/);
  assert.match(p({ condition: { delta30: '> 0' } }), /a tape condition is not built yet/);
  assert.match(p({ kind: 'market' }), /the kind is one of confirm-stop, limit/);
  // A plain limit needs what confirmed its read before arrival.
  assert.match(p({ kind: 'limit' }), /a plain limit at the level needs the read that confirmed it/);
  assert.deepStrictEqual(A.armProblems(plan({ kind: 'limit', confirmed: 'absorption seen on the 10:05 touch' }), { price: 21492, tick, now, params }), []);
  // A plain limit only within limitReachTicks of price (deeper, its replay queue is unknown: through-only).
  assert.match(A.armProblems(plan({ kind: 'limit', confirmed: 'absorbed' }), { price: 21492.25, tick, now, params }).join(), /a plain limit arms only within 8 ticks of price \(price is 9 ticks from the level\)/);
  // Price: through the level already (past the zone), or too far away to be approaching.
  assert.match(p({}, { price: 21487.75 }), /already 9 ticks through the level/);
  assert.deepStrictEqual(A.armProblems(plan(), { price: 21488, tick, now, params }), [], '8 ticks through is still at the level');
  assert.match(p({}, { price: 21510.25 }), /81 ticks from the level 21490, over 80/);
  // A short mirrors it.
  assert.deepStrictEqual(A.armProblems(plan({ side: 'short', stop: 21495, invalidation: 21496 }), { price: 21484, tick, now, params }), []);
});

test('armed entry: the authorization binds every term, single use', () => {
  const a = A.authorize(plan(), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ', record: 'r1' });
  assert.deepStrictEqual([a.account, a.root, a.side, a.kind, a.size, a.level.price, a.stop, a.invalidation, a.record, a.used, a.condition], ['7', 'MNQ', 'long', 'confirm-stop', 3, 21490, 21485, 21484, 'r1', false, null]);
});

test('armed entry: the push extreme is the lowest low since the zone was reached, and only inside the zone', () => {
  // Price comes down: 21500 (not in the zone, 21492 is), 21491.5 reaches it, 21489 the low, then up.
  const b = bars([[21500, 21505], [21491.5, 21500], [21489, 21494], [21491, 21496]]);
  const push = A.pushExtreme(b, { side: 'long', level: 21490, zoneTicks: 8, tick, from: T0 });
  assert.deepStrictEqual([push.extreme, push.bar.t], [21489, b[2].t]);
  assert.strictEqual(A.pushExtreme(b.slice(0, 1), { side: 'long', level: 21490, zoneTicks: 8, tick, from: T0 }), null, 'not reached yet');
  // Through the zone: the level broke, no reaction at it.
  assert.strictEqual(A.pushExtreme(bars([[21491, 21500], [21487.75, 21493]]), { side: 'long', level: 21490, zoneTicks: 8, tick, from: T0 }), null);
  // A short at resistance: the highest high.
  const s = A.pushExtreme(bars([[21480, 21486], [21485, 21491]]), { side: 'short', level: 21490, zoneTicks: 8, tick, from: T0 });
  assert.deepStrictEqual([s.extreme], [21491]);
});

test('armed entry: the confirming stop-entry sits confirmTicks off the push extreme (tick level, not the bar); its stop is the plan\'s own', () => {
  const push = { extreme: 21489, bar: { h: 21494, l: 21489 } };
  assert.deepStrictEqual(A.confirmOrder(plan(), push, { tick, params }), { trigger: 21490, stop: 21485, stopTicks: 20 });
  assert.deepStrictEqual(A.confirmOrder(plan({ side: 'short', stop: 21495 }), { extreme: 21491, bar: { h: 21491, l: 21487 } }, { tick, params }), { trigger: 21490, stop: 21495, stopTicks: 20 });
});

test('armed entry: a placement goes only on its authorization, every term equal, and every price rule now', () => {
  const auth = A.authorize(plan(), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  const push = { extreme: 21489, bar: { h: 21494, l: 21489 } };
  const order = { side: 'long', size: 3, kind: 'confirm-stop', stopPrice: 21490, stopTicks: 20 };
  const ctx = { now: new Date(T0 + 5 * MIN), price: 21489.5, push, tick, account: 7, root: 'MNQ', params };
  assert.deepStrictEqual(A.placementProblems(auth, order, ctx), []);
  const p = (a, o, c = {}) => A.placementProblems(a, o, { ...ctx, ...c }).join(' | ');
  assert.match(p(null, order), /no armed authorization/);
  assert.match(p({ ...auth, used: true }, order), /already used/);
  assert.match(p(auth, order, { now: new Date(T0 + 21 * MIN) }), /expired/);
  assert.match(p(auth, { ...order, size: 4 }), /the size 4 is not the authorization's 3/);
  assert.match(p(auth, { ...order, side: 'short' }), /the side/);
  assert.match(p(auth, order, { account: 8 }), /the account "8"/);
  assert.match(p(auth, order, { root: 'MES' }), /the contract family/);
  assert.match(p(auth, { ...order, stopPrice: 21496 }), /the trigger 21496 is not the rule's 21490/);
  assert.match(p(auth, { ...order, stopTicks: 15 }), /the stop bracket 15 ticks is not the plan's 20/);
  // The plan's stop must lie beyond the push extreme: a push to 21485 or under (still in the zone) leaves it inside.
  assert.match(p(auth, order, { push: { extreme: 21485, bar: { h: 21494, l: 21485 } }, price: 21485.5 }), /outside the level's zone|the plan's stop 21485 is not beyond the push extreme 21485.*never widened/);
  // A plan whose stop (21489.5, beyond the level) the push went past (to 21489): refused, never widened.
  const tight = A.authorize(plan({ stop: 21489.5 }), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  assert.match(A.placementProblems(tight, { ...order, stopTicks: 2 }, ctx).join(), /the plan's stop 21489.5 is not beyond the push extreme 21489: the reaction went past the stop's level; refused, never widened/);
  assert.deepStrictEqual(A.placementProblems(A.authorize(plan({ stop: 21488.75 }), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' }), { ...order, stopTicks: 5 }, ctx), [], 'a tick beyond it: placed');
  assert.match(p(auth, order, { price: 21490 }), /not beyond price 21490 by a tick: it would fill at once, a chase/);
  assert.match(p(auth, order, { price: 21484 }), /crossed the invalidation 21484/);
  assert.match(p(auth, order, { push: null }), /no push extreme inside the level's zone yet/);
  assert.match(p(auth, order, { push: { extreme: 21487.5, bar: { h: 21494, l: 21487.5 } } }), /outside the level's zone/);
  // The trigger's distance from the extreme is bounded (K for a stop-entry is measured from the push extreme).
  assert.match(A.placementProblems(auth, { ...order, stopPrice: 21491.5, stopTicks: 26 }, { ...ctx, params: { ...params, confirmTicks: 10 } }).join(), /10 ticks from the push extreme, over 8/);
  // A plain limit: at the level exactly.
  const lim = A.authorize(plan({ kind: 'limit', confirmed: 'absorbed on the first touch' }), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  assert.deepStrictEqual(A.placementProblems(lim, { side: 'long', size: 3, kind: 'limit', limitPrice: 21490 }, { ...ctx, price: 21496 }), []);
  assert.match(A.placementProblems(lim, { side: 'long', size: 3, kind: 'limit', limitPrice: 21491 }, { ...ctx, price: 21496 }).join(), /a limit rests at the level 21490/);
});

test('armed entry: the chase refusal measures a limit or market entry from its cited level (K, strict)', () => {
  assert.strictEqual(A.chaseProblem({ side: 'long', entry: 21492, level: 21490, tick, params }), null, '8 ticks: at K');
  assert.match(A.chaseProblem({ side: 'long', entry: 21492.25, level: 21490, tick, params }), /9 ticks past the level it cites \(21490\), over 8.*Arm at the level before price arrives, or stand aside/);
  assert.strictEqual(A.chaseProblem({ side: 'short', entry: 21488, level: 21490, tick, params }), null);
  assert.match(A.chaseProblem({ side: 'short', entry: 21487.75, level: 21490, tick, params }), /9 ticks past/);
  assert.strictEqual(A.chaseProblem({ side: 'long', entry: 21480, level: 21490, tick, params }), null, 'better than the level');
  assert.strictEqual(A.chaseProblem({ side: 'long', entry: 21600, level: null, tick, params }), null, 'no level cited: not this rule');
});

test('armed entry: a stop-entry\'s own late rule: its trigger must rest a tick or more beyond price', () => {
  assert.strictEqual(A.lateStopEntry({ side: 'long', trigger: 21494.5, price: 21494.25, tick }), null);
  assert.match(A.lateStopEntry({ side: 'long', trigger: 21494.5, price: 21494.5, tick }), /would fill at once/);
  assert.strictEqual(A.lateStopEntry({ side: 'short', trigger: 21486.5, price: 21486.75, tick }), null);
  assert.match(A.lateStopEntry({ side: 'short', trigger: 21486.5, price: 21486, tick }), /would fill at once/);
});

test('armed entry: the watcher places at the push, moves the trigger with a new extreme, cancels when stale or broken', () => {
  const auth = A.authorize(plan(), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  const step = (b, o = {}) => A.watchStep({ auth, bars: bars(b), price: 21489.5, now: new Date(T0 + 5 * MIN), tick, params, ...o });
  // Not in the zone yet: nothing.
  assert.deepStrictEqual(step([[21500, 21505]]).action, 'none');
  // The push to 21489: place the stop-entry 4 ticks off it, at 21490, the plan's stop 21485 (20 ticks).
  const placed = step([[21500, 21505], [21489, 21494]]);
  assert.deepStrictEqual([placed.action, placed.order.stopPrice, placed.order.stopTicks, placed.order.size], ['place', 21490, 20, 3]);
  // Working at it, the same push: nothing; the extreme extends to 21488.75: the trigger trails to 21489.75.
  assert.strictEqual(step([[21500, 21505], [21489, 21494]], { working: { id: 9, stopPrice: 21490 } }).action, 'none');
  const moved = step([[21500, 21505], [21489, 21494], [21488.75, 21492]], { working: { id: 9, stopPrice: 21490 }, price: 21489 });
  assert.deepStrictEqual([moved.action, moved.order.stopPrice, moved.order.id], ['move', 21489.75, 9]);
  // Broken through the zone with an order working: cancel; expired or invalidated: cancel.
  assert.strictEqual(step([[21500, 21505], [21487.5, 21494]], { working: { id: 9, stopPrice: 21490 }, price: 21488 }).action, 'cancel');
  assert.match(step([[21500, 21505]], { now: new Date(T0 + 21 * MIN) }).why, /expired/);
  assert.match(step([[21500, 21505]], { price: 21484 }).why, /crossed the invalidation/);
  // A plain limit is placed in its cycle, never by the watcher.
  assert.strictEqual(A.watchStep({ auth: { ...auth, kind: 'limit' }, bars: [], price: 21495, now: new Date(T0), tick, params }).action, 'none');
});
