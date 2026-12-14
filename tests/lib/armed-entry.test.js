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
const plan = (o = {}) => ({ side: 'long', kind: 'confirm-stop', level: { name: 'opening range low', price: 21490 }, size: 3, stop: 21485, target: 21510, invalidation: 21484, expiresAt: new Date(T0 + 20 * MIN).toISOString(), confirmed: null, flowCondition: null, flowAgainst: null, ...o });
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
  assert.match(p({ target: null }), /the target \(the plan's, for the bracket\) is required/);
  assert.match(p({ target: 21489 }), /the target 21489 is not beyond the level 21490 on the long's winning side/);
  // The flow switch. Off (arm B): price confirms alone, a plan stating a flow condition is refused.
  assert.match(p({ flowCondition: [{ field: 'level.absorbed', op: '>', value: 0 }] }), /flowConfirm is off: an armed plan confirms on price alone/);
  assert.match(p({ flowAgainst: [{ field: 'level.absorbed', op: '<', value: 0 }] }), /flowConfirm is off/);
  // On (arm C): the plan must name its condition, and no broker describes at-level values today: nothing arms.
  assert.match(p({}, { flowConfirm: true }), /flowConfirm is on: the plan names the flow condition.*at-level flow not available from this broker/);
  assert.match(p({ flowCondition: [{ field: 'level.absorbed', op: '>', value: 0 }] }, { flowConfirm: true }), /at-level flow not available from this broker/);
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
  assert.deepStrictEqual(A.armProblems(plan({ side: 'short', stop: 21495, target: 21470, invalidation: 21496 }), { price: 21484, tick, now, params }), []);
});

test('armed entry: the authorization binds every term, single use', () => {
  const a = A.authorize(plan(), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ', record: 'r1' });
  assert.deepStrictEqual([a.account, a.root, a.side, a.kind, a.size, a.level.price, a.stop, a.target, a.invalidation, a.record, a.used, a.flowCondition, a.flowAgainst, a.expiresAt], ['7', 'MNQ', 'long', 'confirm-stop', 3, 21490, 21485, 21510, 21484, 'r1', false, null, null, new Date(T0 + 20 * MIN).toISOString()]);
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


test('armed entry: the confirming entry is a PLAIN stop order confirmTicks off the push extreme (never trailing); the plan\'s stop and target its bracket', () => {
  const auth = A.authorize(plan(), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  assert.deepStrictEqual(A.confirmOrder(auth, { extreme: 21489, tick, params }), { type: 'stop', stopPrice: 21490, stop: 21485, stopTicks: 20, targetTicks: 80 });
  const short = A.authorize(plan({ side: 'short', stop: 21495, target: 21470, invalidation: 21496 }), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  assert.deepStrictEqual(A.confirmOrder(short, { extreme: 21491, tick, params }), { type: 'stop', stopPrice: 21490, stop: 21495, stopTicks: 20, targetTicks: 80 });
  assert.deepStrictEqual(A.limitOrder(auth, { tick }), { type: 'limit', limitPrice: 21490, stopTicks: 20, targetTicks: 80 });
  // Nothing in the module sends or names a trailing stop or a market order.
  const src = require('fs').readFileSync(require.resolve('../../scripts/lib/trading/armed-entry'), 'utf8') + require('fs').readFileSync(require.resolve('../../scripts/lib/trading/armed-runner'), 'utf8');
  assert.doesNotMatch(src, /type: 'trailing_stop'|trailPrice|type: 'market'|closePosition/);
});

// The placement: the order the watcher builds on a push to 21489 (trigger 21490), price 21489.5 now.
const AUTH = () => A.authorize(plan(), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
const PUSH = { extreme: 21489 };
const ORDER = { side: 'long', size: 3, kind: 'confirm-stop', type: 'stop', stopPrice: 21490, stopTicks: 20, targetTicks: 80 };
const CTX = { now: new Date(T0 + 2 * MIN), price: 21489.5, push: PUSH, tick, account: 7, root: 'MNQ', params };
const place = (o = {}, ctx = {}, auth = AUTH()) => A.placementProblems(auth, { ...ORDER, ...o }, { ...CTX, ...ctx });

test('armed placement: every term equal to its authorization, else refused (each term alone)', () => {
  assert.deepStrictEqual(place(), []);
  const rows = [
    [{ side: 'short' }, {}, /the side "short" is not the authorization's "long"/],
    [{ size: 4 }, {}, /the size 4 is not the authorization's 3/],
    [{ kind: 'limit' }, {}, /the kind "limit" is not the authorization's "confirm-stop"/],
    [{}, { account: 8 }, /the account "8" is not the authorization's "7"/],
    [{}, { root: 'MES' }, /the contract family "MES" is not the authorization's "MNQ"/],
    [{}, { contract: 'NQ' }, /the contract "NQ" is not the authorization's "MNQ"/],
    [{ setup: 'prop_portfolio' }, {}, /the setup "prop_portfolio" is not the authorization's null/],
    [{ type: 'trailing_stop' }, {}, /a plain stop order, not "trailing_stop"/],
    [{ type: 'market' }, {}, /a plain stop order, not "market"/],
    [{ stopPrice: 21490.25 }, {}, /its trigger 21490.25 is not the push extreme 21489 plus confirmTicks 4 \(21490\)/],
    [{ stopPrice: null }, {}, /its trigger null is not/],
    [{ stopTicks: 24 }, {}, /the stop bracket 24 ticks is not the plan's 20/],
    [{ stopTicks: null }, {}, /the stop bracket null ticks/],
    [{ targetTicks: 79 }, {}, /the target bracket 79 ticks is not the plan's 80/],
    [{ targetTicks: undefined }, {}, /the target bracket undefined ticks/],
  ];
  for (const [o, ctx, re] of rows) assert.match(place(o, ctx).join(' | '), re, JSON.stringify([o, ctx]));
});

test('armed placement: the authorization used, expired or missing is refused', () => {
  assert.match(place({}, {}, { ...AUTH(), used: true }).join(), /already used \(single use\)/);
  assert.match(place({}, { now: new Date(T0 + 20 * MIN) }).join(), /expired at/);
  assert.deepStrictEqual(A.placementProblems(null, ORDER, CTX), ['no armed authorization for this order: arm it in a cycle first']);
});

test('armed placement: every price rule now (invalidation, the plan\'s stop, the zone, beyond price, from the extreme, the chase bound), each alone', () => {
  // The invalidation crossed (price at 21484), and the plan's stop crossed (a plan whose invalidation is lower).
  assert.match(place({}, { price: 21484 }).join(), /crossed the invalidation 21484: the plan is void/);
  assert.match(A.placementProblems({ ...AUTH(), invalidation: 21480 }, ORDER, { ...CTX, price: 21485 }).join(), /beyond the plan's stop 21485: the plan is void/);
  // The push outside the zone (more than 8 ticks from the level).
  assert.match(place({ stopPrice: 21488 }, { push: { extreme: 21487 }, price: 21487.5 }).join(), /outside the level's zone/);
  // No push yet.
  assert.match(place({}, { push: null }).join(), /no push extreme inside the level's zone yet/);
  // The plan's stop not beyond the push extreme: refused, never widened.
  assert.match(A.placementProblems({ ...AUTH(), stop: 21489, invalidation: 21488 }, { ...ORDER, stopTicks: 4 }, { ...CTX }).join(), /the plan's stop 21489 is not beyond the push extreme 21489.*never widened/);
  // The trigger at or through price: price already turned past it; never a stop through the market.
  assert.match(place({}, { price: 21490 }).join(), /its trigger 21490 is not beyond price 21490.*would fill as a market order/);
  assert.match(place({}, { price: 21491 }).join(), /not beyond price 21491/);
  // From the extreme over triggerFromExtremeTicks, and past the level over zone + K: params that make each bind alone.
  const far = { ...params, confirmTicks: 9 };
  assert.match(A.placementProblems(AUTH(), { ...ORDER, stopPrice: 21491.25, stopTicks: 25, targetTicks: 75 }, { ...CTX, params: far }).join(), /9 ticks from the push extreme, over 8/);
  const chase = { ...params, chaseTicks: 1, zoneTicks: 2 };
  assert.match(A.placementProblems(AUTH(), { ...ORDER, stopPrice: 21491, stopTicks: 24, targetTicks: 76 }, { ...CTX, price: 21490, push: { extreme: 21489.5 }, params: { ...chase, confirmTicks: 6 } }).join(), /chase: the trigger is 4 ticks past the level 21490, over its zone plus K \(3\)/);
  // A short mirrors it.
  const s = A.authorize(plan({ side: 'short', stop: 21495, target: 21470, invalidation: 21496 }), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  assert.deepStrictEqual(A.placementProblems(s, { side: 'short', size: 3, kind: 'confirm-stop', type: 'stop', stopPrice: 21490, stopTicks: 20, targetTicks: 80 }, { ...CTX, price: 21490.5, push: { extreme: 21491 } }), []);
  assert.match(A.placementProblems(s, { side: 'short', size: 3, kind: 'confirm-stop', type: 'stop', stopPrice: 21490, stopTicks: 20, targetTicks: 80 }, { ...CTX, price: 21490, push: { extreme: 21491 } }).join(), /not beyond price/);
});

test('armed placement, a plain limit: at the level exactly, never through it, its bracket the plan\'s', () => {
  const auth = A.authorize(plan({ kind: 'limit', confirmed: 'absorbed on the 10:05 touch' }), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  const L = { side: 'long', size: 3, kind: 'limit', type: 'limit', limitPrice: 21490, stopTicks: 20, targetTicks: 80 };
  const at = (o = {}, ctx = {}) => A.placementProblems(auth, { ...L, ...o }, { ...CTX, price: 21491, push: null, ...ctx });
  assert.deepStrictEqual(at(), []);
  assert.match(at({ limitPrice: 21490.25 }).join(), /a limit rests at the level 21490, not 21490.25/);
  assert.match(at({ type: 'stop' }).join(), /a plain armed limit is a limit order, not "stop"/);
  assert.match(at({}, { price: 21489.75 }).join(), /through the level 21490: a limit there would fill as a market order/);
  assert.match(at({ stopTicks: 21 }).join(), /the stop bracket 21 ticks/);
  assert.match(at({ targetTicks: 81 }).join(), /the target bracket 81 ticks/);
});

test('armed watcher: nothing before the push; places once at the push in the zone; never moves it; each cancel', () => {
  const auth = AUTH();
  const b = ranges => bars(ranges).map(x => ({ ...x, c: x.l + 0.5 }));
  const at = (ranges, minute, o = {}) => A.watchStep({ auth, working: o.working || null, bars: b(ranges), price: o.price ?? b(ranges)[ranges.length - 1].c, now: new Date(T0 + minute * MIN), tick, params });
  // Nothing before the push reaches the zone (21492).
  assert.strictEqual(at([[21500, 21505]], 1).action, 'none');
  // The push: 21489 low; trigger 21490, price 21489.5: placed, the push it read returned.
  const placed = at([[21500, 21505], [21489, 21494]], 2);
  assert.deepStrictEqual([placed.action, placed.order.type, placed.order.stopPrice, placed.order.stopTicks, placed.order.targetTicks, placed.push.extreme], ['place', 'stop', 21490, 20, 80, 21489]);
  // Working: a new low in the zone never moves it (none, not a replace).
  assert.deepStrictEqual([at([[21500, 21505], [21489, 21494], [21488.5, 21490]], 3, { working: { id: 9 } }).action], ['none']);
  // Price already turned past the trigger in the bar (close 21491 > 21490): wait, never a stop through the market.
  assert.match(at([[21500, 21505], [21489, 21494]], 2, { price: 21491 }).why, /not beyond price/);
  // Cancels while working: the zone broke, the plan's stop crossed, the invalidation crossed, expiry.
  assert.match(at([[21500, 21505], [21487.5, 21494]], 2, { working: { id: 9 }, price: 21488 }).why, /the push left the level's zone/);
  assert.strictEqual(at([[21500, 21505], [21487.5, 21494]], 2, { working: { id: 9 }, price: 21488 }).action, 'cancel');
  assert.deepStrictEqual(Object.values(A.watchStep({ auth: { ...auth, invalidation: 21480 }, working: { id: 9 }, bars: b([[21489, 21494]]), price: 21485, now: new Date(T0 + 2 * MIN), tick, params })).slice(0, 1), ['cancel']);
  assert.match(at([[21489, 21494]], 2, { working: { id: 9 }, price: 21484 }).why, /crossed the invalidation 21484/);
  assert.match(at([[21489, 21494]], 20, { working: { id: 9 } }).why, /expired at/);
  // Not yet placed: the same ends void the plan (recorded cancelled by the runner).
  assert.strictEqual(at([[21489, 21494]], 20).action, 'void');
  assert.strictEqual(at([[21500, 21505], [21487.5, 21494]], 2, { price: 21488 }).action, 'void');
  // A limit plan: placed at once at the level while price is on its side; never moved once working.
  const lim = A.authorize(plan({ kind: 'limit', confirmed: 'absorbed' }), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  const l = A.watchStep({ auth: lim, bars: b([[21491, 21494]]), price: 21491.5, now: new Date(T0 + MIN), tick, params });
  assert.deepStrictEqual([l.action, l.order.type, l.order.limitPrice], ['place', 'limit', 21490]);
  assert.strictEqual(A.watchStep({ auth: lim, working: { id: 3 }, bars: b([[21489.5, 21494]]), price: 21491, now: new Date(T0 + MIN), tick, params }).action, 'none');
});

test('armed fill: past the plan\'s stop is counted, never a market order (the bracket protects it)', () => {
  const auth = AUTH();
  assert.deepStrictEqual(A.fillCheck({ auth, fill: 21490.25, extreme: 21489 }), { pastInvalidation: false, why: null });
  assert.match(A.fillCheck({ auth, fill: 21484.75, extreme: 21489 }).why, /filled at 21484.75, beyond the plan's stop 21485/);
  assert.strictEqual(A.fillCheck({ auth, fill: 21490, extreme: 21485 }).pastInvalidation, true);
  assert.strictEqual('flatten' in A.fillCheck({ auth, fill: 21484, extreme: 21484 }), false);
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
  // Arm C with described values (a future broker): arming takes the condition; the watcher places only while it holds
  // and cancels a working order once flowAgainst holds.
  assert.deepStrictEqual(A.armProblems(plan({ flowCondition: c }), { price: 21496, tick, now, params, described, flowConfirm: true }), []);
  const auth = A.authorize(plan({ flowCondition: c, flowAgainst: [{ field: 'level.delta30s', op: '<', value: -100 }] }), { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  const b = bars([[21500, 21505], [21489, 21494]]);
  const at = (values, working = null) => A.watchStep({ auth, working, bars: b, price: 21489.5, now: new Date(T0 + 2 * MIN), tick, params, flow: { values, described } });
  assert.strictEqual(at({ 'level.volumeAtBid': 10, 'level.delta30s': 5 }).action, 'none');
  assert.strictEqual(at({ 'level.volumeAtBid': 60, 'level.delta30s': 5 }).action, 'place');
  assert.strictEqual(at({ 'level.volumeAtBid': 60, 'level.delta30s': -150 }, { id: 9 }).action, 'cancel');
  assert.strictEqual(at({ 'level.volumeAtBid': 60, 'level.delta30s': 5 }, { id: 9 }).action, 'none');
});

test('armed entry: the checks an authorization stands for are exactly the owner\'s list; every other check still blocks a placement', () => {
  assert.deepStrictEqual([...A.SATISFIED_AT_ARM].sort(), ['briefing-age', 'chase', 'composed-reads', 'late-entry', 'phase2-facts', 'phase2-size', 'plan-required', 'policy', 'roles-ran', 'skills-at-entry', 'skills-loaded']);
});

test('armed entry: the arm terms on a compose record (compose_check arm): their shape, off and the flow switch refused, kept only as stated', () => {
  const on = { armedEntries: true, flowConfirm: false, params };
  assert.deepStrictEqual(A.armTermsProblems(null, on), []);
  assert.deepStrictEqual(A.armTermsProblems({ kind: 'confirm-stop', invalidation: 21484, expiresInMin: 20 }, on), []);
  assert.match(A.armTermsProblems({ kind: 'confirm-stop' }, { ...on, armedEntries: false }).join(' '), /armed entries are off/);
  assert.match(A.armTermsProblems({ kind: 'market' }, on).join(' '), /arm.kind is one of confirm-stop, limit/);
  assert.match(A.armTermsProblems({ kind: 'limit' }, on).join(' '), /needs arm.confirmed/);
  assert.deepStrictEqual(A.armTermsProblems({ kind: 'limit', confirmed: '15m rejected prior VAL up, absorbed 3 times' }, on), []);
  // A confirmation names no setup tag, record or armed id (the rationale words the gate reads), and is one line.
  for (const bad of ['setup:x long', 'record abcdef0123456789', 'held above stop 21000', 'target 21600 first', '[armed] MNQ:1:2', 'two\nlines', 'x'.repeat(161)]) assert.match(A.armTermsProblems({ kind: 'limit', confirmed: bad }, on).join(' '), /arm.confirmed is one plain line/, bad);
  assert.match(A.armTermsProblems({ kind: 'confirm-stop', expiresInMin: 31 }, on).join(' '), /whole minutes from 1 to 30/);
  assert.match(A.armTermsProblems({ kind: 'confirm-stop', invalidation: 'low' }, on).join(' '), /arm.invalidation is a price/);
  assert.match(A.armTermsProblems({ kind: 'confirm-stop', size: 3 }, on).join(' '), /arm has no "size"/);
  const flow = [{ field: 'k', op: '>=', value: 1 }];
  assert.match(A.armTermsProblems({ kind: 'confirm-stop', flowCondition: flow }, on).join(' '), /flowConfirm is off/);
  assert.match(A.armTermsProblems({ kind: 'confirm-stop' }, { ...on, flowConfirm: true }).join(' '), /flowConfirm is on: .*arm.flowCondition/);
  assert.deepStrictEqual(A.armTermsProblems({ kind: 'confirm-stop', flowCondition: flow }, { ...on, flowConfirm: true }), []);
  assert.match(A.armTermsProblems({ kind: 'confirm-stop', flowCondition: [] }, { ...on, flowConfirm: true }).join(' '), /non-empty list/);
  assert.deepStrictEqual(A.armTerms({ kind: 'limit', confirmed: 'c', invalidation: null, flowAgainst: undefined }), { kind: 'limit', confirmed: 'c' });
  assert.strictEqual(A.armTerms(null), null);
});

test('armed entry: armFromOrder takes the record\'s arm (invalidation, expiry, confirmation, flow lists) and binds the order to it', () => {
  const record = { id: 'r1', reads: [{ step: 'location', kind: 'at', form: 'at prior VAL', value: 21490, matched: 21490, check: true }], plan: { stop: { price: 21485 }, target: { price: 21510 } } };
  const args = { side: 'buy', size: 1, customTag: 'fth-arm:confirm-stop', rationale: 'setup:trade_lifecycle long limit, record r1' };
  const base = { args, now, price: 21495, tick, account: 7, root: 'MNQ', params };
  // No arm on the record: as before (invalidation the stop, the longest expiry).
  const plain = A.armFromOrder({ ...base, record }).auth;
  assert.deepStrictEqual([plain.invalidation, plain.expiresAt], [21485, new Date(T0 + 30 * MIN).toISOString()]);
  // The record's arm: its invalidation and expiry.
  const own = A.armFromOrder({ ...base, record: { ...record, arm: { kind: 'confirm-stop', invalidation: 21486, expiresInMin: 12 } } }).auth;
  assert.deepStrictEqual([own.kind, own.invalidation, own.expiresAt], ['confirm-stop', 21486, new Date(T0 + 12 * MIN).toISOString()]);
  // An invalidation not beyond the level on the losing side is refused (armProblems), as any.
  assert.match(A.armFromOrder({ ...base, record: { ...record, arm: { kind: 'confirm-stop', invalidation: 21491 } } }).problems.join(' '), /invalidation 21491 is not beyond the level/);
  // The order's kind must be the record's.
  assert.match(A.armFromOrder({ ...base, record: { ...record, arm: { kind: 'limit', confirmed: 'held' } } }).problems.join(' '), /kind "confirm-stop" is not its compose record's arm "limit"/);
  // A limit's confirmation from the record, not the rationale.
  const lim = A.armFromOrder({ ...base, args: { ...args, customTag: 'fth-arm:limit' }, price: 21491, record: { ...record, arm: { kind: 'limit', confirmed: '15m rejected prior VAL up' } } }).auth;
  assert.strictEqual(lim.confirmed, '15m rejected prior VAL up');
  // Flow lists: the record's; an order stating other lists is refused; with the record's arm the order's own lists alone never count.
  const flow = [{ field: 'k', op: '>=', value: 1 }];
  const described = new Set(['k']);
  const withFlow = A.armFromOrder({ ...base, flowConfirm: true, described, args: { ...args, flowCondition: flow }, record: { ...record, arm: { kind: 'confirm-stop', flowCondition: flow } } });
  assert.deepStrictEqual(withFlow.auth && withFlow.auth.flowCondition, flow, JSON.stringify(withFlow.problems));
  // Without the broker's described keys: refused.
  assert.match(A.armFromOrder({ ...base, flowConfirm: true, args: { ...args, flowCondition: flow }, record: { ...record, arm: { kind: 'confirm-stop', flowCondition: flow } } }).problems.join(' '), /at-level flow not available/);
  assert.match(A.armFromOrder({ ...base, args: { ...args, flowCondition: [{ field: 'k', op: '>', value: 9 }] }, record: { ...record, arm: { kind: 'confirm-stop', flowCondition: flow } } }).problems.join(' '), /the order's flowCondition is not its compose record's arm/);
});

test('armed entry, shipped values: confirmTicks is 8 (pinned exact); the trigger 8 off the extreme and zone + K (16) past the level are the bounds, met exactly, never over', () => {
  const tunables = require('../../scripts/lib/tunables');
  assert.strictEqual(A.PARAMS.confirmTicks, 8);
  assert.strictEqual(tunables.PINS.runner['armed.confirmTicks'], 8);
  const P = A.PARAMS;
  // The push extreme at the far edge of the zone (8 ticks above a long's level): the trigger 16 ticks past the level.
  const auth = { ...A.authorize(plan({ size: 1 }), { at: now.toISOString(), account: 7, root: 'MNQ' }) };
  const extreme = 21490 + P.zoneTicks * tick;
  const o = A.confirmOrder(auth, { extreme, tick, params: P });
  assert.strictEqual(o.stopPrice, 21490 + (P.zoneTicks + P.confirmTicks) * tick);
  const order = { side: 'long', size: 1, kind: 'confirm-stop', type: 'stop', stopPrice: o.stopPrice, stopTicks: o.stopTicks, targetTicks: o.targetTicks };
  const at = { now, price: extreme + tick, push: { extreme }, tick, account: 7, root: 'MNQ', params: P };
  assert.deepStrictEqual(A.placementProblems(auth, order, at), [], 'trigger exactly 8 off the extreme and 16 past the level: placed');
  // One tick tighter on either bound refuses it (the bounds bite at the shipped values).
  assert.match(A.placementProblems(auth, order, { ...at, params: { ...P, triggerFromExtremeTicks: 7 } }).join(' '), /8 ticks from the push extreme, over 7/);
  assert.match(A.placementProblems(auth, order, { ...at, params: { ...P, chaseTicks: 7 } }).join(' '), /chase: the trigger is 16 ticks past the level .* over its zone plus K \(15\)/);
});
