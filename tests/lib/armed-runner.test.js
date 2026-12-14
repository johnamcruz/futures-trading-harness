'use strict';

// The runner's side of armed entries (scripts/lib/trading/armed-runner.js) on a synthetic day: an authorization armed in
// a cycle, the push into the level's zone, the plain stop-entry placed once with its bracket (the gateway spending the
// authorization), then a cancel when the plan dies, or a fill counted against the plan's stop: never a market order.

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
  const plan = { side: 'long', kind: 'confirm-stop', level: { name: 'opening range low', price: 21490 }, size: 2, stop: 21485, target: 21510, invalidation: 21485, expiresAt: new Date(T0 + 20 * MIN).toISOString() };
  const auth = AE.authorize(plan, { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  AS.arm(home, auth, { now: new Date(T0) });
  const orders = [];
  const calls = [];
  const client = {
    placeArmed: async (account, args) => { calls.push(['place', args]); AS.use(home, auth.id, { at: new Date(T0).toISOString() }); orders.push({ id: 41, customTag: args.customTag, type: 4, side: 0 }); return { orderId: 41 }; },
    cancelOrder: async (account, id) => { calls.push(['cancel', id]); orders.splice(orders.findIndex(o => o.id === id), 1); },
  };
  const pass = (ranges, at, o = {}) => AR.armedPass({ home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(ranges) }, orders, positions: o.positions || [], now: new Date(T0 + at * MIN), noCycles: o.noCycles || false, tick });
  return { home, auth, orders, calls, pass };
}

test('armed runner: nothing before the push; at the push in the zone the plain stop-entry is placed, once, with the plan\'s bracket', async () => {
  const d = day();
  assert.strictEqual(await d.pass([[21500, 21505]], 1), null);
  const placed = await d.pass([[21500, 21505], [21489, 21494]], 2);
  assert.deepStrictEqual([placed.action, placed.id], ['place', d.auth.id]);
  const [kind, args] = d.calls[0];
  assert.deepStrictEqual([kind, args.type, args.stopPrice, args.side, args.size, args.customTag, args.stopLossBracket, args.takeProfitBracket], ['place', 'stop', 21491, 'buy', 2, `${AR.TAG}${d.auth.id}`, { ticks: 24, type: 'stop' }, { ticks: 76, type: 'limit' }]);
  assert.strictEqual('trailPrice' in args, false);
  assert.match(args.rationale, new RegExp(`^setup:trade_lifecycle long \\[armed\\] ${d.auth.id.replace(/[:.]/g, '\\$&')},`));
  // The push it saw, recorded for the gate.
  assert.deepStrictEqual(AS.pushOf(d.home, d.auth.id), { extreme: 21489 });
  // Working: no second placement, and a new low in the zone never moves it (no modify exists on the client).
  assert.strictEqual(await d.pass([[21500, 21505], [21489, 21494], [21488.5, 21493]], 3), null);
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

test('armed runner: a fill is counted once against the plan\'s stop; past it, counted filledPastInvalidation and never closed at market', async () => {
  const open = fill => [{ contractId: 'MNQ', size: 2, type: 1, averagePrice: fill }];
  const d = day();
  await d.pass([[21500, 21505], [21489, 21494]], 2);
  d.orders.length = 0; // filled: the order is gone, the position is open
  const ok = await d.pass([[21500, 21505], [21489, 21494], [21490, 21496]], 3, { positions: open(21490.25) });
  assert.deepStrictEqual([ok.action, d.calls.some(c => c[0] === 'close')], ['filled', false]);
  assert.strictEqual(await d.pass([[21500, 21505], [21489, 21494], [21490, 21496]], 4, { positions: open(21490.25) }), null, 'counted once');
  // Filled past invalidation (a gap through the plan's stop): counted, the bracket protects it, no market order.
  for (const [ranges, fill] of [[[[21500, 21505], [21489, 21494], [21485, 21492]], 21490], [[[21500, 21505], [21489, 21494]], 21484.75]]) {
    const bad = day();
    await bad.pass([[21500, 21505], [21489, 21494]], 2);
    bad.orders.length = 0;
    const r = await bad.pass(ranges, 3, { positions: open(fill) });
    assert.deepStrictEqual([r.action, r.pastInvalidation, bad.calls.filter(c => c[0] !== 'place')], ['filled', true, []]);
    assert.strictEqual(AS.summary(bad.home, { now: new Date(T0 + 30 * MIN) }).filledPastInvalidation, 1);
    assert.strictEqual(AS.states(bad.home).get(bad.auth.id).filled.pastInvalidation, true);
  }
});

test('armed runner: a plan that dies before placement (the level broke, expiry) is recorded cancelled and never placed; a plain limit is placed at the level', async () => {
  const d = day();
  const r = await d.pass([[21500, 21505], [21487.5, 21494]], 2);
  assert.deepStrictEqual([r.action, d.calls.length], ['void', 0]);
  assert.match(AS.states(d.home).get(d.auth.id).cancelled.why, /left the level's zone/);
  const e = day();
  // Expired unplaced: no longer live, nothing placed, counted a confirmation that never came (expiredUnused, a miss).
  assert.strictEqual(await e.pass([[21500, 21505]], 21), null);
  assert.deepStrictEqual([e.calls.length, AS.summary(e.home, { now: new Date(T0 + 21 * MIN) }).expiredUnused], [0, 1]);
  // A plain limit, armed within reach: placed at once at the level with its bracket.
  const home = tmpDir();
  const auth = AE.authorize({ side: 'long', kind: 'limit', confirmed: 'absorbed', level: { name: 'x', price: 21490 }, size: 1, stop: 21485, target: 21510, invalidation: 21485, expiresAt: new Date(T0 + 20 * MIN).toISOString() }, { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  AS.arm(home, auth, { now: new Date(T0) });
  const sent = [];
  const l = await AR.armedPass({ home, client: { placeArmed: async (_a, args) => { sent.push(args); return { orderId: 5 }; } }, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars([[21491, 21494]]) }, orders: [], positions: [], now: new Date(T0 + MIN), tick });
  assert.deepStrictEqual([l.action, sent[0].type, sent[0].limitPrice, sent[0].stopLossBracket.ticks, sent[0].takeProfitBracket.ticks], ['place', 'limit', 21490, 20, 80]);
});

test('armed runner: no placement while no cycle may run or with a position open', async () => {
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
  assert.deepStrictEqual([r.action, r.order.type, r.order.stopPrice], ['shadow', 'stop', 21491]);
  assert.match(logs.join('\n'), /would place \(shadow, not sent\) the armed entry .*stop 21491, brackets 24\/76 ticks/);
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
    };
    const r = await AR.armedPass({ home: d.home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: d.orders, positions: [], now: new Date(T0 + 2 * MIN), tick });
    assert.deepStrictEqual([r.action, r.spent], ['refused', true], fault);
    // The next passes: the authorization is spent, so no second send whatever happened; an order that did go is managed.
    for (const at of [3, 4]) await AR.armedPass({ home: d.home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: d.orders, positions: [], now: new Date(T0 + at * MIN), tick });
    assert.strictEqual(sends, 1, `${fault}: one send`);
    const late = await AR.armedPass({ home: d.home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: d.orders, positions: [], now: new Date(T0 + 21 * MIN), tick });
    assert.strictEqual(late ? late.action : null, went ? 'cancel' : null, `${fault}: an order that went is cancelled at the plan's expiry; none to cancel otherwise`);
  }
});

test('armed runner: a placed plan whose order went another way is settled, and a later unrelated position is never counted as its fill', async () => {
  const d = day();
  await d.pass([[21500, 21505], [21489, 21494]], 2);
  d.orders.length = 0; // cancelled elsewhere (the composed expiry sweep, a leftover cancel): no order, no position
  assert.strictEqual(await d.pass([[21500, 21505], [21489, 21494]], 10), null, 'before the plan\'s expiry: not settled (a lagging position read)');
  assert.strictEqual(AS.states(d.home).get(d.auth.id).cancelled, null);
  await d.pass([[21500, 21505], [21489, 21494]], 22);
  assert.strictEqual(AS.summary(d.home, { now: new Date(T0 + 23 * MIN) }).placedUnfilled, 1, 'a miss on the scorecard');
  assert.match(AS.states(d.home).get(d.auth.id).cancelled.why, /no longer working and no fill is matched/);
  // An hour later an unrelated long opens: not this plan's fill.
  const r = await d.pass([[21500, 21505], [21489, 21494]], 60, { positions: [{ contractId: 'MNQ', size: 2, type: 1, averagePrice: 21600, creationTimestamp: new Date(T0 + 60 * MIN).toISOString() }] });
  assert.strictEqual(r, null);
  assert.strictEqual(AS.summary(d.home, { now: new Date(T0 + 61 * MIN) }).filled, 0);
  // A position opened before the placement, or on the other side, is not its fill either.
  const e = day();
  await e.pass([[21500, 21505], [21489, 21494]], 2);
  e.orders.length = 0;
  for (const p of [{ contractId: 'MNQ', size: 2, type: 1, averagePrice: 21490, creationTimestamp: new Date(T0 - 10 * MIN).toISOString() }, { contractId: 'MNQ', size: 2, type: 2, averagePrice: 21490, creationTimestamp: new Date(T0 + 2 * MIN).toISOString() }]) {
    assert.strictEqual(await e.pass([[21500, 21505], [21489, 21494]], 2.5, { positions: [p] }), null);
  }
  assert.strictEqual(AS.states(e.home).get(e.auth.id).filled, null);
});

test('armed runner: no placement when the 1m bars could not be read (noPlace); cancels still run', async () => {
  const d = day();
  const r = await AR.armedPass({ home: d.home, client: { placeArmed: async () => { throw new Error('never'); } }, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars([[21500, 21505], [21489, 21494]]) }, orders: [], positions: [], now: new Date(T0 + 2 * MIN), noPlace: true, tick });
  assert.strictEqual(r, null);
});

test('armed runner: a fill whose position shows a pass late (the order gone first) is still counted as its fill', async () => {
  const d = day();
  await d.pass([[21500, 21505], [21489, 21494]], 2);
  d.orders.length = 0;
  assert.strictEqual(await d.pass([[21500, 21505], [21489, 21494]], 12), null);
  const r = await d.pass([[21500, 21505], [21489, 21494], [21490, 21496]], 13, { positions: [{ contractId: 'MNQ', size: 2, type: 1, averagePrice: 21490.25, creationTimestamp: new Date(T0 + 12 * MIN).toISOString() }] });
  assert.strictEqual(r.action, 'filled');
});

// Arm C: a plan with a flow condition reads the broker's at-level values at its level since its arm (get_level_flow,
// complete results only); placed only while flowCondition holds, a working one cancelled once flowAgainst holds; a failed
// or incomplete read places nothing and never cancels on flow (the price rules still do).
function flowDay({ condition = null, against = null, reply }) {
  const home = tmpDir();
  const plan = { side: 'long', kind: 'confirm-stop', level: { name: 'opening range low', price: 21490 }, size: 2, stop: 21485, target: 21510, invalidation: 21485, expiresAt: new Date(T0 + 20 * MIN).toISOString(), flowCondition: condition, flowAgainst: against };
  const auth = AE.authorize(plan, { at: new Date(T0).toISOString(), account: 7, root: 'MNQ' });
  AS.arm(home, auth, { now: new Date(T0) });
  const orders = [];
  const calls = [];
  const reads = [];
  const client = {
    levelDocs: { a: { meaning: 'a count' }, b: { meaning: 'a side' } },
    levelFlow: async (contractId, args) => { reads.push([contractId, args]); if (reply instanceof Error) throw reply; return typeof reply === 'function' ? reply() : reply; },
    placeArmed: async (account, args) => { calls.push(['place', args]); AS.use(home, auth.id, { at: new Date(T0).toISOString() }); orders.push({ id: 41, customTag: args.customTag }); return { orderId: 41 }; },
    cancelOrder: async (account, id) => { calls.push(['cancel', id]); orders.splice(orders.findIndex(o => o.id === id), 1); },
  };
  const pass = (ranges, at) => AR.armedPass({ home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(ranges) }, orders, positions: [], now: new Date(T0 + at * MIN), tick });
  return { home, auth, calls, reads, pass };
}
const levelReply = (values, complete = true) => ({ complete, since: new Date(T0).toISOString(), asOf: new Date(T0 + 2 * MIN).toISOString(), levels: [{ price: 21490, levelPrice: 21490, ...values }] });
const PUSH = [[21500, 21505], [21489, 21494]];

test('armed runner, arm C: placed only while flowCondition holds on a complete read at the plan\'s level since its arm', async () => {
  const no = flowDay({ condition: [{ field: 'a', op: '>=', value: 5 }], reply: levelReply({ a: 3 }) });
  assert.strictEqual(await no.pass(PUSH, 2), null);
  assert.deepStrictEqual(no.calls, []);
  assert.deepStrictEqual(no.reads[0], ['MNQ', { prices: [21490], since: no.auth.at }]);
  const yes = flowDay({ condition: [{ field: 'a', op: '>=', value: 5 }, { field: 'b', op: '==', value: 'above' }], reply: levelReply({ a: 5, b: 'above' }) });
  assert.strictEqual((await yes.pass(PUSH, 2)).action, 'place');
  // Incomplete, failed, or a field the broker doesn't describe: nothing placed.
  for (const [condition, reply] of [[[{ field: 'a', op: '>=', value: 5 }], levelReply({ a: 9 }, false)], [[{ field: 'a', op: '>=', value: 5 }], new Error('lost')], [[{ field: 'z', op: '>=', value: 0 }], levelReply({ z: 9 })]]) {
    const d = flowDay({ condition, reply });
    assert.strictEqual(await d.pass(PUSH, 2), null);
    assert.deepStrictEqual(d.calls, []);
  }
});

test('armed runner, arm C: a working entry is cancelled once flowAgainst holds; a failed or incomplete read never cancels on flow', async () => {
  let values = { a: 0 };
  let complete = true;
  const d = flowDay({ against: [{ field: 'a', op: '>', value: 4 }], reply: () => levelReply(values, complete) });
  assert.strictEqual((await d.pass(PUSH, 2)).action, 'place');
  assert.strictEqual(await d.pass(PUSH, 3), null, 'flowAgainst does not hold');
  values = { a: 9 };
  complete = false;
  assert.strictEqual(await d.pass(PUSH, 4), null, 'incomplete: no flow cancel');
  complete = true;
  const c = await d.pass(PUSH, 5);
  assert.deepStrictEqual([c.action, c.why], ['cancel', 'the plan\'s flowAgainst holds']);
  // A reply ending after the clock never cancels a working entry on flow.
  let lateAsOf = true;
  const late = flowDay({ against: [{ field: 'a', op: '>', value: 4 }], reply: () => ({ ...levelReply({ a: 9 }), ...(lateAsOf ? { asOf: new Date(T0 + 30 * MIN).toISOString() } : {}) }) });
  assert.strictEqual((await late.pass(PUSH, 2)).action, 'place');
  assert.strictEqual(await late.pass(PUSH, 3), null);
  lateAsOf = false;
  assert.strictEqual((await late.pass(PUSH, 4)).action, 'cancel');
  // A plan whose price rules cancel it reads nothing first (a slow tape never delays that cancel).
  const dying = flowDay({ against: [{ field: 'a', op: '>', value: 4 }], reply: () => new Promise(() => {}) });
  await dying.pass(PUSH, 2).catch(() => null);
  const dead = await dying.pass(PUSH, 21);
  assert.match(dead.why, /expired/);
  // A working plan with only a flowCondition reads nothing (the value would not be used).
  const onlyCond = flowDay({ condition: [{ field: 'a', op: '>=', value: 0 }], reply: levelReply({ a: 1 }) });
  await onlyCond.pass(PUSH, 2);
  const before = onlyCond.reads.length;
  await onlyCond.pass(PUSH, 3);
  assert.strictEqual(onlyCond.reads.length, before);
  // A reply ending after the runner's clock is not read.
  const ahead = flowDay({ condition: [{ field: 'a', op: '>=', value: 5 }], reply: { ...levelReply({ a: 9 }), asOf: new Date(T0 + 10 * MIN).toISOString() } });
  assert.strictEqual(await ahead.pass(PUSH, 2), null);
  // A reply for another window is not read.
  const other = flowDay({ condition: [{ field: 'a', op: '>=', value: 5 }], reply: { ...levelReply({ a: 9 }), since: '2020-01-01T00:00:00.000Z' } });
  assert.strictEqual(await other.pass(PUSH, 2), null);
  // A plan without flow lists reads nothing from the broker.
  const plain = flowDay({ reply: levelReply({ a: 1 }) });
  await plain.pass(PUSH, 2);
  assert.deepStrictEqual(plain.reads, []);
});

test('armed runner: a fill that hit its bracket between passes (no position, its order gone) is counted filled from the broker\'s opening fill, never a miss; a closing, other-side, earlier or voided fill is not its fill', async () => {
  const d = day();
  await d.pass([[21500, 21505], [21489, 21494]], 2);
  d.orders.length = 0; // filled at 21491 and its bracket target hit before the next pass: no order, no position
  const at = iso => new Date(T0 + iso * MIN).toISOString();
  const fills = [
    { id: 1, contractId: 'MNQ', creationTimestamp: at(-5), price: 21480, profitAndLoss: null, side: 0, size: 2, voided: false, orderId: 3 }, // before the placement
    { id: 2, contractId: 'MNQ', creationTimestamp: at(2.2), price: 21491, profitAndLoss: null, side: 1, size: 2, voided: false, orderId: 4 }, // the other side
    { id: 3, contractId: 'MNQ', creationTimestamp: at(2.3), price: 21491, profitAndLoss: null, side: 0, size: 2, voided: true, orderId: 41 }, // voided
    { id: 4, contractId: 'MNQ', creationTimestamp: at(2.4), price: 21510, profitAndLoss: 38, side: 1, size: 2, voided: false, orderId: 42 }, // the closing leg
  ];
  const run = list => AR.armedPass({ home: d.home, client: { fillsSince: async () => list, cancelOrder: async () => {} }, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars([[21500, 21505], [21489, 21494], [21491, 21511]]) }, orders: [], positions: [], now: new Date(T0 + 3 * MIN), tick });
  assert.strictEqual(await run(fills), null, 'none of those is its opening fill');
  assert.strictEqual(AS.states(d.home).get(d.auth.id).filled, null);
  // Another order's opening fill on the same side (a role's own entry): never this plan's.
  assert.strictEqual(await run([...fills, { id: 6, contractId: 'MNQ', creationTimestamp: at(2.5), price: 21495, profitAndLoss: null, side: 0, size: 2, voided: false, orderId: 99 }]), null);
  // Its own order filled in two parts: the size-weighted price.
  const open = [{ id: 5, contractId: 'MNQ', creationTimestamp: at(2.1), price: 21491, profitAndLoss: null, side: 0, size: 3, voided: false, orderId: 41 }, { id: 7, contractId: 'MNQ', creationTimestamp: at(2.1), price: 21492, profitAndLoss: null, side: 0, size: 1, voided: false, orderId: 41 }];
  const r = await run([...fills, ...open]);
  assert.deepStrictEqual([r.action, r.closedBetweenPasses, r.pastInvalidation], ['filled', true, undefined]);
  const sum = AS.summary(d.home, { now: new Date(T0 + 30 * MIN) });
  // 3 at 21491 and 1 at 21492: 21491.25, 9 ticks off the extreme 21489 (a first-fill or plain average would differ).
  assert.deepStrictEqual([sum.filled, sum.placedUnfilled, sum.fillToExtremeTicks, AS.states(d.home).get(d.auth.id).filled.fill], [1, 0, 9, 21491.25]);
  // In shadow (never sent) a same-side fill is never the plan's.
  const sh = day();
  const shadowClient = { placeArmed: async () => { AS.use(sh.home, sh.auth.id, { at: new Date(T0).toISOString() }); return { success: true, orderId: 41, shadow: true, notSent: true }; } };
  await AR.armedPass({ home: sh.home, client: shadowClient, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars([[21500, 21505], [21489, 21494]]) }, orders: [], positions: [], now: new Date(T0 + 2 * MIN), tick, log: () => {} });
  const shadowed = await AR.armedPass({ home: sh.home, client: { fillsSince: async () => [open[0]] }, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars([[21500, 21505]]) }, orders: [], positions: [], now: new Date(T0 + 3 * MIN), tick });
  assert.strictEqual(shadowed, null);
  assert.strictEqual(AS.states(sh.home).get(sh.auth.id).filled, null);
  // A fills read that fails: not counted this pass, never settled early.
  const e = day();
  await e.pass([[21500, 21505], [21489, 21494]], 2);
  const failed = await AR.armedPass({ home: e.home, client: { fillsSince: async () => { throw new Error('HTTP 503'); } }, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars([[21500, 21505]]) }, orders: [], positions: [], now: new Date(T0 + 3 * MIN), tick, log: () => {} });
  assert.strictEqual(failed, null);
  assert.deepStrictEqual([AS.states(e.home).get(e.auth.id).filled, AS.states(e.home).get(e.auth.id).cancelled], [null, null]);
});

test('armed runner: a placement whose reply was lost (the order went) learns its order id from the working order by its tag; its fill between passes is then counted, never a miss', async () => {
  const d = day();
  const client = {
    placeArmed: async (account, args) => { AS.use(d.home, d.auth.id, { at: new Date(T0).toISOString() }); d.orders.push({ id: 41, customTag: args.customTag, type: 4, side: 0 }); throw new Error('lost reply: no answer'); },
    cancelOrder: async () => {},
  };
  const P = [[21500, 21505], [21489, 21494]];
  const r = await AR.armedPass({ home: d.home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: d.orders, positions: [], now: new Date(T0 + 2 * MIN), tick, log: () => {} });
  assert.deepStrictEqual([r.action, r.spent], ['refused', true]);
  assert.strictEqual(AS.states(d.home).get(d.auth.id).placed, undefined, 'no order id from the reply');
  // The next pass sees it working by its tag: its id is recorded.
  await AR.armedPass({ home: d.home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: d.orders, positions: [], now: new Date(T0 + 3 * MIN), tick });
  assert.strictEqual(AS.states(d.home).get(d.auth.id).placed.orderId, 41);
  // Then it fills and closes between passes: counted from its own fill.
  const f = await AR.armedPass({ home: d.home, client: { fillsSince: async () => [{ id: 1, contractId: 'MNQ', creationTimestamp: new Date(T0 + 3.5 * MIN).toISOString(), price: 21491, profitAndLoss: null, side: 0, size: 2, voided: false, orderId: 41 }] }, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: [], positions: [], now: new Date(T0 + 4 * MIN), tick });
  assert.deepStrictEqual([f.action, f.closedBetweenPasses], ['filled', true]);
});

test('armed runner: a reply with no order id records an id-less placement; the order found working by its tag gives the id for good (stored), so its fill between passes is counted; a shadow placement never adopts one', async () => {
  const d = day();
  const P = [[21500, 21505], [21489, 21494]];
  const client = { placeArmed: async (account, args) => { AS.use(d.home, d.auth.id, { at: new Date(T0).toISOString() }); d.orders.push({ id: 41, customTag: args.customTag, type: 4, side: 0 }); return { success: true }; }, cancelOrder: async () => {} };
  await AR.armedPass({ home: d.home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: d.orders, positions: [], now: new Date(T0 + 2 * MIN), tick });
  assert.strictEqual(AS.states(d.home).get(d.auth.id).placed.orderId, null);
  await AR.armedPass({ home: d.home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: d.orders, positions: [], now: new Date(T0 + 3 * MIN), tick });
  assert.strictEqual(AS.states(d.home).get(d.auth.id).placed.orderId, 41, 'read back from the store');
  const f = await AR.armedPass({ home: d.home, client: { fillsSince: async () => [{ id: 1, contractId: 'MNQ', creationTimestamp: new Date(T0 + 3.5 * MIN).toISOString(), price: 21491, profitAndLoss: null, side: 0, size: 2, voided: false, orderId: 41 }] }, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: [], positions: [], now: new Date(T0 + 4 * MIN), tick });
  assert.strictEqual(f.action, 'filled');
  // Shadow: an order carrying its tag is never adopted as its placement.
  const sh = day();
  const shClient = { placeArmed: async () => { AS.use(sh.home, sh.auth.id, { at: new Date(T0).toISOString() }); return { success: true, orderId: null, shadow: true, notSent: true }; }, cancelOrder: async () => {} };
  const r = await AR.armedPass({ home: sh.home, client: shClient, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: [], positions: [], now: new Date(T0 + 2 * MIN), tick, log: () => {} });
  assert.strictEqual(r.action, 'shadow');
  await AR.armedPass({ home: sh.home, client: shClient, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars: bars(P) }, orders: [{ id: 77, customTag: `${AR.TAG}${sh.auth.id}`, type: 4, side: 0 }], positions: [], now: new Date(T0 + 3 * MIN), tick });
  assert.deepStrictEqual([AS.states(sh.home).get(sh.auth.id).placed.orderId, AS.states(sh.home).get(sh.auth.id).placed.shadow], [null, true]);
});
