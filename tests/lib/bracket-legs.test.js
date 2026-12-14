'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { legRole, isStopLeg, isTargetLeg, protectiveStops, coveredSize, orderPrice, isTrailingStop } = require('../../scripts/lib/trading/bracket-legs');

test('orderPrice: a stop type reads its stopPrice, any other its limitPrice; missing, null, empty or not a number is unknown (NaN), never 0', () => {
  assert.strictEqual(orderPrice({ type: 4, stopPrice: 21490, limitPrice: 1 }), 21490);
  assert.strictEqual(orderPrice({ type: 3, stopPrice: '21490.25', limitPrice: 21489 }), 21490.25, 'a stop_limit: its trigger');
  assert.strictEqual(orderPrice({ type: 1, stopPrice: 5, limitPrice: 21600 }), 21600);
  assert.strictEqual(orderPrice({ type: 5, stopPrice: 21490 }), 21490, 'a trailing stop that states its level');
  // A trailing stop with no level (its trailPrice may be a distance: never read as a level), and the like: unknown.
  for (const o of [{ type: 5, stopPrice: null, trailPrice: 21490 }, { type: 4 }, { type: 4, stopPrice: '' }, { type: 4, stopPrice: ' ' }, { type: 4, stopPrice: 'x' }, { type: 1, limitPrice: null }, null]) {
    assert.ok(Number.isNaN(orderPrice(o)), JSON.stringify(o));
  }
});

test('isTrailingStop: by the order type only (the trail never modifies one)', () => {
  assert.deepStrictEqual([{ type: 5 }, { type: '5' }, { type: 4 }, { type: 3 }, { type: 5, bracket: { role: 'stop' } }, null].map(isTrailingStop), [true, true, false, false, true, false]);
});

test('a leg\'s role: the server\'s bracket role when it gives one, else the order\'s type; absence is never "no bracket"', () => {
  assert.strictEqual(legRole({ type: 4, bracket: { role: 'stop' } }), 'stop');
  assert.strictEqual(legRole({ type: 4, bracket: { role: ' Target ' } }), 'target');
  for (const o of [{ type: 4 }, { type: 4, bracket: null }, { type: 4, bracket: {} }, { type: 4, bracket: { role: 'other' } }, { type: 4, bracket: 'stop' }]) {
    assert.strictEqual(legRole(o), null, JSON.stringify(o));
    assert.strictEqual(isStopLeg(o), true, `no role: by type ${JSON.stringify(o)}`);
  }
  for (const type of [3, 4, 5, '4']) assert.strictEqual(isStopLeg({ type }), true, String(type));
  for (const type of [1, 6, 7]) assert.deepStrictEqual([isStopLeg({ type }), isTargetLeg({ type })], [false, true], String(type));
  // The role decides over the type.
  assert.deepStrictEqual([isStopLeg({ type: 1, bracket: { role: 'stop' } }), isTargetLeg({ type: 1, bracket: { role: 'stop' } })], [true, false]);
  assert.deepStrictEqual([isStopLeg({ type: 4, bracket: { role: 'target' } }), isTargetLeg({ type: 4, bracket: { role: 'target' } })], [false, true]);
  assert.strictEqual(isStopLeg({ type: 2 }), false, 'a market order is no leg');
  assert.strictEqual(isStopLeg(null), false);
});

test('protective stops: the opposite side, exactly that contract month; covered is their size', () => {
  const orders = [
    { id: 1, contractId: 'MNQ', type: 4, side: 1, size: 2 },
    { id: 2, contractId: 'MNQ', type: 99, side: 1, size: 1, bracket: { role: 'stop' } },
    { id: 3, contractId: 'MNQ', type: 4, side: 0, size: 1 },
    { id: 4, contractId: 'MNQ:2027-03', type: 4, side: 1, size: 1 },
    { id: 5, contractId: 'MNQ', type: 1, side: 1, size: 3 },
  ];
  assert.deepStrictEqual(protectiveStops(orders, 'MNQ', 1).map(o => o.id), [1, 2], 'a long: its sell stops');
  assert.deepStrictEqual(protectiveStops(orders, 'MNQ', -1).map(o => o.id), [3], 'a short: its buy stops');
  assert.strictEqual(coveredSize(orders, 'MNQ', 1), 3);
  assert.strictEqual(coveredSize(orders, 'MNQ:2027-03', 1), 1);
  assert.strictEqual(coveredSize([], 'MNQ', 1), 0);
  assert.strictEqual(coveredSize(undefined, 'MNQ', 1), 0);
});

test('protective stops (the review\'s round-5 L4): one order listed twice, row for row the same, is one stop (counted once, never two to trim); rows of one id that differ are both kept', () => {
  const stop = { id: 9, contractId: 'MNQ', type: 4, side: 1, size: 1, stopPrice: 21490 };
  const twice = [stop, { ...stop }, { ...stop, id: '9' }];
  assert.deepStrictEqual(protectiveStops(twice, 'MNQ', 1), [stop]);
  assert.strictEqual(coveredSize(twice, 'MNQ', 1), 1);
  // Two orders: both kept.
  assert.strictEqual(coveredSize([stop, { ...stop, id: 11 }], 'MNQ', 1), 2);
  // One id, another size or level: both kept (the trail reads them as unreadable; the bracket invariant never cancels the
  // stop it keeps by its twin).
  for (const other of [{ size: 2 }, { stopPrice: 21495 }]) assert.strictEqual(protectiveStops([stop, { ...stop, ...other }], 'MNQ', 1).length, 2, JSON.stringify(other));
  // Rows with no id are never merged.
  const noId = { contractId: 'MNQ', type: 4, side: 1, size: 1, stopPrice: 21490 };
  assert.strictEqual(coveredSize([noId, { ...noId }], 'MNQ', 1), 2);
});
