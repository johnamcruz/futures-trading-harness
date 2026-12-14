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
  assert.deepStrictEqual(AS.summary(home, { now: new Date(T0 + 30 * MIN) }), { authorized: 2, used: 1, cancelled: 0, expiredUnused: 1, filled: 0, filledPastInvalidation: 0, placedUnfilled: 0, fillToExtremeTicks: null, fillToTriggerTicks: null, live: 0 });
});

test('armed store: a cancelled plan is neither live nor an expired confirmation; a bad event is refused', () => {
  const home = tmpDir();
  const a = auth();
  AS.arm(home, a, { now: new Date(T0) });
  AS.record(home, { kind: 'cancelled', id: a.id, at: new Date(T0 + MIN).toISOString(), why: 'invalidation crossed' });
  assert.strictEqual(AS.live(home, { account: 7, root: 'MNQ', now: new Date(T0 + 2 * MIN) }), null);
  assert.deepStrictEqual(AS.summary(home, { now: new Date(T0 + 30 * MIN) }), { authorized: 1, used: 0, cancelled: 1, expiredUnused: 0, filled: 0, filledPastInvalidation: 0, placedUnfilled: 0, fillToExtremeTicks: null, fillToTriggerTicks: null, live: 0 });
  assert.throws(() => AS.record(home, { kind: 'armed', id: 'x', at: new Date(T0).toISOString() }), /not an armed-authorization event/);
  assert.deepStrictEqual(AS.summary(tmpDir(), { now: new Date(T0) }), { authorized: 0, used: 0, cancelled: 0, expiredUnused: 0, filled: 0, filledPastInvalidation: 0, placedUnfilled: 0, fillToExtremeTicks: null, fillToTriggerTicks: null, live: 0 });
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
  assert.deepStrictEqual([s.filled, s.filledPastInvalidation, s.fillToExtremeTicks], [3, 1, 6]);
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

test('armed store: the fill past its trigger (the slippage) beside the fill-to-extreme: placed records the trigger, filled its ticks', () => {
  const home = tmpDir();
  for (const [i, trig] of [[1, 0], [2, 2], [3, null]]) {
    const id = `MNQ:1:t${i}`;
    AS.arm(home, { id, at: new Date(T0 + i * MIN).toISOString(), account: '1', root: `R${i}`, expiresAt: new Date(T0 + 30 * MIN).toISOString() }, { now: new Date(T0 + i * MIN) });
    AS.use(home, id, { at: new Date(T0 + i * MIN + 1000).toISOString() });
    AS.record(home, { kind: 'placed', id, at: new Date(T0 + i * MIN + 1000).toISOString(), orderId: i, trigger: 21491 });
    AS.record(home, { kind: 'filled', id, at: new Date(T0 + i * MIN + 2000).toISOString(), fill: 1, extremeTicks: 8, ...(trig === null ? {} : { triggerTicks: trig }), pastInvalidation: false });
  }
  assert.strictEqual(AS.states(home).get('MNQ:1:t1').placed.trigger, 21491);
  const s = AS.summary(home, { now: new Date(T0 + 40 * MIN) });
  // An older store's fill without it is left out (the median of 0 and 2).
  assert.deepStrictEqual([s.fillToExtremeTicks, s.fillToTriggerTicks], [8, 1]);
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
