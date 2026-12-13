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
const plan = (o = {}) => ({ side: 'long', kind: 'confirm-stop', level: { name: 'opening range low', price: 21490 }, size: 3, stop: 21485, invalidation: 21484, expiresAt: new Date(T0 + 20 * MIN).toISOString(), confirmed: null, flowCondition: null, flowAgainst: null, ...o });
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
  // Order flow: no broker describes at-level values today: a plan with a flow condition is refused, said why.
  assert.match(p({ flowCondition: [{ field: 'level.absorbed', op: '>', value: 0 }] }), /at-level flow not available from this broker/);
  assert.match(p({ flowAgainst: [{ field: 'level.absorbed', op: '<', value: 0 }] }), /at-level flow not available from this broker/);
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
  assert.deepStrictEqual([a.account, a.root, a.side, a.kind, a.size, a.level.price, a.stop, a.invalidation, a.record, a.used, a.flowCondition, a.flowAgainst], ['7', 'MNQ', 'long', 'confirm-stop', 3, 21490, 21485, 21484, 'r1', false, null, null]);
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

test('armed entry: the chase refusal measures a limit or market entry from its cited level (K, strict)', () => {
  assert.strictEqual(A.chaseProblem({ side: 'long', entry: 21492, level: 21490, tick, params }), null, '8 ticks: at K');
  assert.match(A.chaseProblem({ side: 'long', entry: 21492.25, level: 21490, tick, params }), /9 ticks past the level it cites \(21490\), over 8.*Arm at the level before price arrives, or stand aside/);
  assert.strictEqual(A.chaseProblem({ side: 'short', entry: 21488, level: 21490, tick, params }), null);
  assert.match(A.chaseProblem({ side: 'short', entry: 21487.75, level: 21490, tick, params }), /9 ticks past/);
  assert.strictEqual(A.chaseProblem({ side: 'long', entry: 21480, level: 21490, tick, params }), null, 'better than the level');
  assert.strictEqual(A.chaseProblem({ side: 'long', entry: 21600, level: null, tick, params }), null, 'no level cited: not this rule');
});

test('armed entry: the confirming entry is a broker trailing stop confirmTicks off price; its bracket to the plan\'s stop', () => {
  assert.deepStrictEqual(A.confirmOrder(plan(), { price: 21489.5, tick, params }), { type: 'trailing_stop', trailPrice: 21490.5, trailTicks: 4, stop: 21485, stopTicks: 22 });
  assert.deepStrictEqual(A.confirmOrder(plan({ side: 'short', stop: 21495 }), { price: 21490.5, tick, params }), { type: 'trailing_stop', trailPrice: 21489.5, trailTicks: 4, stop: 21495, stopTicks: 22 });
});

test('armed entry: a placement goes only on its authorization, every term equal, and every price rule now', () => {
  const auth = A.authorize(plan(), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  const push = { extreme: 21489, bar: { h: 21494, l: 21489 } };
  const order = { side: 'long', size: 3, kind: 'confirm-stop', type: 'trailing_stop', trailPrice: 21490.5, stopTicks: 22 };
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
  assert.match(p(auth, { ...order, kind: 'limit' }), /the kind "limit" is not the authorization's "confirm-stop"/);
  assert.match(p(auth, order, { price: null }), /the price now and the tick are needed to place it/);
  assert.match(p(auth, order, { tick: 0 }), /the price now and the tick are needed to place it/);
  // The trail is the authorized confirmTicks exactly; the type a trailing stop; the bracket the plan's stop.
  assert.match(p(auth, { ...order, trailPrice: 21491 }), /its trail is 6 ticks, not the authorized confirmTicks 4/);
  assert.match(p(auth, { ...order, trailPrice: undefined }), /its trail is missing/);
  assert.match(p(auth, { ...order, type: 'stop' }), /the confirming entry is a trailing stop, not "stop"/);
  assert.match(p(auth, { ...order, stopTicks: 15 }), /the stop bracket 15 ticks is not the plan's 22/);
  // Price beyond the invalidation or the plan's stop: void.
  assert.match(p(auth, order, { price: 21484 }), /crossed the invalidation 21484/);
  assert.match(p(auth, { ...order, trailPrice: 21485.5, stopTicks: 2 }, { price: 21484.5 }), /beyond the plan's stop 21485: the plan is void/);
  // No push in the zone, or out of it: nothing to confirm; the trigger too far from the extreme (price left the reaction).
  assert.match(p(auth, order, { push: null }), /no push extreme inside the level's zone yet/);
  assert.match(p(auth, order, { push: { extreme: 21487.5, bar: { h: 21494, l: 21487.5 } } }), /outside the level's zone/);
  assert.match(p(auth, { ...order, trailPrice: 21492, stopTicks: 28 }, { price: 21491 }), /the trigger is 12 ticks from the push extreme, over 8: price has already left the reaction/);
  // The chase bound of this class: the trigger past the level by no more than its zone plus K (here reachable only with a
  // looser trigger bound: within K of an extreme inside the zone it never is).
  const wideParams = { ...params, triggerFromExtremeTicks: 40 };
  assert.match(A.placementProblems(auth, { ...order, trailPrice: 21498, stopTicks: 52 }, { ...ctx, price: 21497, push: { extreme: 21492 }, params: wideParams }).join(), /chase: the trigger is 32 ticks past the level 21490, over its zone plus K \(16\)/);
  // The plan's stop must lie beyond the push extreme: refused, never widened.
  const tight = A.authorize(plan({ stop: 21489.5 }), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  assert.match(A.placementProblems(tight, { ...order, stopTicks: 4 }, { ...ctx, price: 21490 }).join(), /the plan's stop 21489.5 is not beyond the push extreme 21489: the reaction went past the stop's level; refused, never widened/);
  // A plain limit: at the level exactly.
  const lim = A.authorize(plan({ kind: 'limit', confirmed: 'absorbed on the first touch' }), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  assert.deepStrictEqual(A.placementProblems(lim, { side: 'long', size: 3, kind: 'limit', limitPrice: 21490 }, { ...ctx, price: 21492 }), []);
  assert.match(A.placementProblems(lim, { side: 'long', size: 3, kind: 'limit', limitPrice: 21491 }, { ...ctx, price: 21492 }).join(), /a limit rests at the level 21490/);
});

test('armed entry: the watcher places the trailing stop-entry at the push and cancels it when the plan dies; the broker trails it', () => {
  const auth = A.authorize(plan(), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  const step = (b, o = {}) => A.watchStep({ auth, bars: bars(b), price: 21489.5, now: new Date(T0 + 5 * MIN), tick, params, ...o });
  assert.strictEqual(step([[21500, 21505]]).action, 'none', 'not in the zone yet');
  const placed = step([[21500, 21505], [21489, 21494]]);
  assert.deepStrictEqual([placed.action, placed.order.type, placed.order.trailPrice, placed.order.stopTicks, placed.order.size], ['place', 'trailing_stop', 21490.5, 22, 3]);
  // Working: never moved by code.
  assert.strictEqual(step([[21500, 21505], [21489, 21494], [21488.75, 21492]], { working: { id: 9 } }).action, 'none');
  // Cancelled: the push broke the zone, the plan expired, price crossed the invalidation or the plan's stop.
  assert.strictEqual(step([[21500, 21505], [21487.5, 21494]], { working: { id: 9 }, price: 21488 }).action, 'cancel');
  assert.match(step([[21500, 21505]], { working: { id: 9 }, now: new Date(T0 + 21 * MIN) }).why, /expired/);
  assert.match(step([[21500, 21505]], { working: { id: 9 }, price: 21484 }).why, /crossed the invalidation/);
  assert.match(A.watchStep({ auth: { ...auth, invalidation: 21480 }, working: { id: 9 }, bars: [], price: 21485, now: new Date(T0 + MIN), tick, params }).why, /crossed the plan's stop 21485/);
  // A plain limit is placed in its cycle, never by the watcher.
  assert.strictEqual(A.watchStep({ auth: { ...auth, kind: 'limit' }, bars: [], price: 21495, now: new Date(T0), tick, params }).action, 'none');
});

test('armed entry: at the fill, the push past the plan\'s stop (the trail outran the watcher) or a fill beyond it: flatten at once', () => {
  const auth = A.authorize(plan(), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  assert.deepStrictEqual(A.fillCheck({ auth, fill: 21490, extreme: 21489 }), { flatten: false, why: null });
  assert.match(A.fillCheck({ auth, fill: 21486, extreme: 21485 }).why, /reached the plan's stop 21485 before the turn: filled past invalidation/);
  assert.strictEqual(A.fillCheck({ auth, fill: 21484.75, extreme: 21486 }).flatten, true);
  assert.strictEqual(A.fillCheck({ auth: { ...auth, side: 'short', stop: 21495 }, fill: 21490, extreme: 21495.25 }).flatten, true);
});

test('armed entry: the flow evaluator compares the broker\'s described values only (no field named here, no math); undescribed or missing fails closed', () => {
  const described = new Set(['level.volumeAtBid', 'level.delta30s']);
  const c = [{ field: 'level.volumeAtBid', op: '>=', value: 50 }, { field: 'level.delta30s', op: '>', value: 0 }];
  assert.strictEqual(A.flowHolds(c, { 'level.volumeAtBid': 60, 'level.delta30s': 5 }, described), true);
  assert.strictEqual(A.flowHolds(c, { 'level.volumeAtBid': 40, 'level.delta30s': 5 }, described), false);
  assert.strictEqual(A.flowHolds(c, { 'level.volumeAtBid': 60 }, described), false, 'a value the broker did not give');
  assert.strictEqual(A.flowHolds([{ field: 'my.math', op: '>', value: 0 }], { 'my.math': 1 }, described), false, 'an undescribed field');
  assert.match(A.flowListProblem([{ field: 'my.math', op: '>', value: 0 }], described), /does not describe the field "my.math"/);
  assert.match(A.flowListProblem([{ field: 'level.delta30s', op: '~', value: 0 }], described), /a flow condition entry is/);
  assert.strictEqual(A.flowHolds(null, {}, described), true, 'no condition');
  // With described values (a future broker), arming takes the condition; the watcher places only while it holds and
  // cancels a working order once flowAgainst holds.
  assert.deepStrictEqual(A.armProblems(plan({ flowCondition: c }), { price: 21496, tick, now, params, described }), []);
  const auth = A.authorize(plan({ flowCondition: c, flowAgainst: [{ field: 'level.delta30s', op: '<', value: -100 }] }), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  const b = bars([[21500, 21505], [21489, 21494]]);
  const at = (values, working = null) => A.watchStep({ auth, working, bars: b, price: 21489.5, now: new Date(T0 + 2 * MIN), tick, params, flow: { values, described } });
  assert.strictEqual(at({ 'level.volumeAtBid': 10, 'level.delta30s': 5 }).action, 'none');
  assert.strictEqual(at({ 'level.volumeAtBid': 60, 'level.delta30s': 5 }).action, 'place');
  assert.strictEqual(at({ 'level.volumeAtBid': 60, 'level.delta30s': -150 }, { id: 9 }).action, 'cancel');
  assert.strictEqual(at({ 'level.volumeAtBid': 60, 'level.delta30s': 5 }, { id: 9 }).action, 'none');
});
