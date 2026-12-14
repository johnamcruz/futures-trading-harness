'use strict';

// The armed authorizations (scripts/lib/trading/armed-store.js): one at a time per account and family, single use, dead at
// expiry, and the counts the entry-accuracy report reads (the confirmations that never came: expired unused).

const test = require('node:test');
const assert = require('node:assert');
const AS = require('../../scripts/lib/trading/armed-store');
const { authorize } = require('../../scripts/lib/trading/armed-entry');
const { tmpDir } = require('../helpers');

const T0 = Date.parse('2026-04-23T13:40:00Z');
const MIN = 60000;
const plan = (o = {}) => ({ side: 'long', kind: 'confirm-stop', level: { name: 'opening range low', price: 21490 }, size: 3, stop: 21485, invalidation: 21484, expiresAt: new Date(T0 + 20 * MIN).toISOString(), ...o });
const auth = (o = {}, at = T0) => authorize(plan(o), { at: new Date(at).toISOString(), account: 7, root: 'MNQ' });

test('armed store: one live authorization per account and family; single use; dead at expiry', () => {
  const home = tmpDir();
  const a = auth();
  AS.arm(home, a, { now: new Date(T0) });
  assert.strictEqual(AS.live(home, { account: 7, root: 'MNQ', now: new Date(T0 + MIN) }).id, a.id);
  assert.strictEqual(AS.live(home, { account: 8, root: 'MNQ', now: new Date(T0 + MIN) }), null, 'another account');
  assert.strictEqual(AS.live(home, { account: 7, root: 'MES', now: new Date(T0 + MIN) }), null, 'another family');
  assert.throws(() => AS.arm(home, auth({}, T0 + MIN), { now: new Date(T0 + MIN) }), /already live for MNQ.*one at a time/);
  AS.use(home, a.id, { at: new Date(T0 + 2 * MIN).toISOString(), orderId: 41 });
  assert.throws(() => AS.use(home, a.id, { at: new Date(T0 + 3 * MIN).toISOString() }), /is not live/);
  assert.strictEqual(AS.live(home, { account: 7, root: 'MNQ', now: new Date(T0 + 3 * MIN) }), null);
  // A new plan once the first is used; it dies at its expiry.
  const b = auth({ expiresAt: new Date(T0 + 10 * MIN).toISOString() }, T0 + 4 * MIN);
  AS.arm(home, b, { now: new Date(T0 + 4 * MIN) });
  assert.strictEqual(AS.live(home, { account: 7, root: 'MNQ', now: new Date(T0 + 10 * MIN) }), null, 'expired');
  assert.throws(() => AS.use(home, b.id, { at: new Date(T0 + 10 * MIN).toISOString() }), /is not live/);
  assert.deepStrictEqual(AS.summary(home, { now: new Date(T0 + 30 * MIN) }), { authorized: 2, used: 1, cancelled: 0, expiredUnused: 1, filled: 0, filledPastInvalidation: 0, placedUnfilled: 0, fillToExtremeTicks: { stop: null, limit: null }, fillToTriggerTicks: { stop: null, limit: null }, extensionTicks: null, barResolution: { n: 0, fillToExtremeTicks: null, filledPastInvalidation: 0 }, unreadable: 0, live: 0 });
});

test('armed store: a cancelled plan is neither live nor an expired confirmation; a bad event is refused', () => {
  const home = tmpDir();
  const a = auth();
  AS.arm(home, a, { now: new Date(T0) });
  AS.record(home, { kind: 'cancelled', id: a.id, at: new Date(T0 + MIN).toISOString(), why: 'invalidation crossed' });
  assert.strictEqual(AS.live(home, { account: 7, root: 'MNQ', now: new Date(T0 + 2 * MIN) }), null);
  assert.deepStrictEqual(AS.summary(home, { now: new Date(T0 + 30 * MIN) }), { authorized: 1, used: 0, cancelled: 1, expiredUnused: 0, filled: 0, filledPastInvalidation: 0, placedUnfilled: 0, fillToExtremeTicks: { stop: null, limit: null }, fillToTriggerTicks: { stop: null, limit: null }, extensionTicks: null, barResolution: { n: 0, fillToExtremeTicks: null, filledPastInvalidation: 0 }, unreadable: 0, live: 0 });
  assert.throws(() => AS.record(home, { kind: 'armed', id: 'x', at: new Date(T0).toISOString() }), /not an armed-authorization event/);
  assert.deepStrictEqual(AS.summary(tmpDir(), { now: new Date(T0) }), { authorized: 0, used: 0, cancelled: 0, expiredUnused: 0, filled: 0, filledPastInvalidation: 0, placedUnfilled: 0, fillToExtremeTicks: { stop: null, limit: null }, fillToTriggerTicks: { stop: null, limit: null }, extensionTicks: null, barResolution: { n: 0, fillToExtremeTicks: null, filledPastInvalidation: 0 }, unreadable: 0, live: 0 });
});

test('armed store: the scorecard\'s armed fills: filled, past invalidation, and the median fill-to-extreme in ticks (the accuracy target)', () => {
  const home = tmpDir();
  for (const [i, ticks, past] of [[1, 4, false], [2, 6, false], [3, 12, true]]) {
    const id = `MNQ:1:${i}`;
    AS.arm(home, { id, at: new Date(T0 + i * MIN).toISOString(), account: '1', root: `R${i}`, expiresAt: new Date(T0 + 30 * MIN).toISOString() }, { now: new Date(T0 + i * MIN) });
    AS.use(home, id, { at: new Date(T0 + i * MIN + 1000).toISOString() });
    AS.record(home, { kind: 'filled', id, at: new Date(T0 + i * MIN + 2000).toISOString(), fill: 1, extremeTicks: ticks, pastInvalidation: past });
  }
  const s = AS.summary(home, { now: new Date(T0 + 40 * MIN) });
  assert.deepStrictEqual([s.filled, s.filledPastInvalidation, s.fillToExtremeTicks], [3, 1, { stop: 6, limit: null }]);
});

test('armed store: the summary of a window counts only the plans armed in it (a run\'s own, never another run\'s in the same home)', () => {
  const home = tmpDir();
  for (const i of [0, 1, 2]) {
    const id = `MNQ:1:w${i}`;
    AS.arm(home, { id, at: new Date(T0 + i * 60 * MIN).toISOString(), account: '1', root: 'MNQ', expiresAt: new Date(T0 + i * 60 * MIN + 10 * MIN).toISOString() }, { now: new Date(T0 + i * 60 * MIN) });
  }
  const now = new Date(T0 + 200 * MIN);
  assert.strictEqual(AS.summary(home, { now }).authorized, 3, 'no window: the whole file');
  assert.strictEqual(AS.summary(home, { now, from: T0 + 30 * MIN, to: T0 + 150 * MIN }).authorized, 2);
  // From inclusive, to exclusive.
  assert.strictEqual(AS.summary(home, { now, from: T0 + 60 * MIN, to: T0 + 120 * MIN }).authorized, 1);
  assert.strictEqual(AS.summary(home, { now, from: T0 + 300 * MIN }).authorized, 0);
});

test('armed store: the slippage (the fill past its own trigger) by kind, stop-entries and limits apart, the push\'s extension, beside the fill-to-extreme', () => {
  const home = tmpDir();
  for (const [i, kind, trig, ext, xt] of [[1, 'confirm-stop', 0, 2, 8], [2, 'confirm-stop', 2, 4, 10], [3, 'confirm-stop', null, null, 12], [4, 'limit', -3, null, 1], [5, 'limit', 5, null, 3]]) {
    const id = `MNQ:1:t${i}`;
    AS.arm(home, { id, kind, at: new Date(T0 + i * MIN).toISOString(), account: '1', root: `R${i}`, expiresAt: new Date(T0 + 30 * MIN).toISOString() }, { now: new Date(T0 + i * MIN) });
    AS.use(home, id, { at: new Date(T0 + i * MIN + 1000).toISOString() });
    AS.record(home, { kind: 'placed', id, at: new Date(T0 + i * MIN + 1000).toISOString(), orderId: i, trigger: 21491 });
    AS.record(home, { kind: 'filled', id, at: new Date(T0 + i * MIN + 2000).toISOString(), fill: 1, extremeTicks: xt, ...(trig === null ? {} : { triggerTicks: trig }), ...(ext === null ? {} : { extensionTicks: ext }), pastInvalidation: false });
  }
  assert.strictEqual(AS.states(home).get('MNQ:1:t1').placed.trigger, 21491);
  const s = AS.summary(home, { now: new Date(T0 + 40 * MIN) });
  // An older store's fill without them is left out: stop-entries the median of 0 and 2, limits of -3 and 5. The
  // fill-to-extreme by kind too (the confirm-stop yardstick is the stop-entries'): 8, 10, 12 and 1, 3.
  assert.deepStrictEqual([s.fillToExtremeTicks, s.fillToTriggerTicks, s.extensionTicks], [{ stop: 10, limit: 2 }, { stop: 1, limit: 1 }, 3]);
  const one = tmpDir();
  AS.arm(one, { id: 'a', kind: 'limit', at: new Date(T0).toISOString(), account: '1', root: 'MNQ', expiresAt: new Date(T0 + 30 * MIN).toISOString() }, { now: new Date(T0) });
  AS.record(one, { kind: 'filled', id: 'a', at: new Date(T0 + MIN).toISOString(), fill: 1, triggerTicks: 4, pastInvalidation: false });
  assert.deepStrictEqual(AS.summary(one, { now: new Date(T0 + 40 * MIN) }).fillToTriggerTicks, { stop: null, limit: 4 });
  // Fills stamped at their bar's close (bar resolution: lower bounds) never count toward the target medians; they are
  // counted apart, with their own fill-to-extreme median, a lower bound.
  for (const [id, xt] of [['b', 3], ['c', 5]]) {
    AS.arm(one, { id, kind: 'confirm-stop', at: new Date(T0 + MIN).toISOString(), account: '1', root: `M${id}`, expiresAt: new Date(T0 + 30 * MIN).toISOString() }, { now: new Date(T0 + MIN) });
    AS.record(one, { kind: 'filled', id, at: new Date(T0 + 2 * MIN).toISOString(), fill: 1, extremeTicks: xt, triggerTicks: 7, extensionTicks: 9, resolution: 'bar', pastInvalidation: false });
  }
  const sb = AS.summary(one, { now: new Date(T0 + 40 * MIN) });
  assert.deepStrictEqual([sb.barResolution, sb.fillToTriggerTicks, sb.fillToExtremeTicks, sb.extensionTicks, sb.filled], [{ n: 2, fillToExtremeTicks: 4, filledPastInvalidation: 0 }, { stop: null, limit: 4 }, { stop: null, limit: null }, null, 3]);
  // Past invalidation, by resolution: a bar-resolution fill's is a lower bound, counted apart from the tick fills'.
  AS.arm(one, { id: 'p', kind: 'confirm-stop', at: new Date(T0 + MIN).toISOString(), account: '1', root: 'MP', expiresAt: new Date(T0 + 30 * MIN).toISOString() }, { now: new Date(T0 + MIN) });
  AS.record(one, { kind: 'filled', id: 'p', at: new Date(T0 + 2 * MIN).toISOString(), fill: 1, resolution: 'bar', pastInvalidation: true });
  const sp = AS.summary(one, { now: new Date(T0 + 40 * MIN) });
  assert.deepStrictEqual([sp.filledPastInvalidation, sp.barResolution.filledPastInvalidation], [0, 1]);
  assert.strictEqual(AS.states(one).get('b').filled.resolution, 'bar');
});

test('armed store: a trigger recorded at the placement is carried when a later placed event (its order id learned) names none', () => {
  const home = tmpDir();
  AS.arm(home, { id: 'c', at: new Date(T0).toISOString(), account: '1', root: 'MNQ', expiresAt: new Date(T0 + 30 * MIN).toISOString() }, { now: new Date(T0) });
  AS.record(home, { kind: 'placed', id: 'c', at: new Date(T0 + MIN).toISOString(), orderId: null, trigger: 21491 });
  AS.record(home, { kind: 'placed', id: 'c', at: new Date(T0 + 2 * MIN).toISOString(), orderId: 41 });
  assert.deepStrictEqual([AS.states(home).get('c').placed.orderId, AS.states(home).get('c').placed.trigger], [41, 21491]);
  // A stored trigger at or below 0, or not a number, is no trigger, and never carried.
  for (const bad of [0, -5, '21491']) {
    const h = tmpDir();
    AS.arm(h, { id: 'z', at: new Date(T0).toISOString(), account: '1', root: 'MNQ', expiresAt: new Date(T0 + 30 * MIN).toISOString() }, { now: new Date(T0) });
    AS.record(h, { kind: 'placed', id: 'z', at: new Date(T0 + MIN).toISOString(), orderId: null, trigger: bad });
    assert.strictEqual(AS.states(h).get('z').placed.trigger, null, `${bad} as recorded`);
    AS.record(h, { kind: 'placed', id: 'z', at: new Date(T0 + 2 * MIN).toISOString(), orderId: 41 });
    assert.strictEqual(AS.states(h).get('z').placed.trigger, null, String(bad));
  }
});

test('armed store: a plan whose arm time can\'t be read is counted unreadable, never dropped silently, with or without a window', () => {
  const fs = require('fs');
  const path = require('path');
  const home = tmpDir();
  AS.arm(home, auth(), { now: new Date(T0) });
  fs.appendFileSync(path.join(home, AS.FILE), `${JSON.stringify({ kind: 'authorized', id: 'bad', at: new Date(T0).toISOString(), auth: { id: 'bad', at: 'not a time', account: '7', root: 'MNQ', expiresAt: new Date(T0 + MIN).toISOString() } })}\n`);
  const all = AS.summary(home, { now: new Date(T0 + 30 * MIN) });
  assert.deepStrictEqual([all.authorized, all.unreadable], [1, 1]);
  const win = AS.summary(home, { now: new Date(T0 + 30 * MIN), from: T0 + 60 * MIN, to: T0 + 90 * MIN });
  assert.deepStrictEqual([win.authorized, win.unreadable], [0, 1]);
});

test('armed store: single use holds across processes (an exclusive marker per id): a second use, even with the log unchanged, is refused', () => {
  const fs = require('fs');
  const path = require('path');
  const home = tmpDir();
  AS.arm(home, { id: 'MNQ:1:z', at: new Date(T0).toISOString(), account: '1', root: 'MNQ', expiresAt: new Date(T0 + 30 * MIN).toISOString() }, { now: new Date(T0) });
  // Another process spent it a moment ago: its marker is there, its log line not yet read here.
  fs.mkdirSync(path.join(home, 'armed-used'), { recursive: true });
  fs.writeFileSync(path.join(home, 'armed-used', encodeURIComponent('MNQ:1:z')), 'x');
  assert.throws(() => AS.use(home, 'MNQ:1:z', { at: new Date(T0 + MIN).toISOString() }), /is not live/);
});
