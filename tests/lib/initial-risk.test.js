'use strict';

// The initial risk recorded once at order placement (scripts/lib/trading/initial-risk.js, written by the gateway's
// recordEntryOrder): the one denominator of every R.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const IR = require('../../scripts/lib/trading/initial-risk');
const { recordEntryOrder } = require('../../scripts/lib/trading/order-tracker');
const { tmpDir, recordBrokerSpecs } = require('../helpers');

const SPEC = { tickSize: 0.25, tickValue: 0.5 };
const AT = Date.parse('2026-10-07T14:00:00Z');
const ARGS = { contractId: 'MNQ', side: 'BUY', size: 3, type: 'market', rationale: 'setup:orb long, stop 21490', stopLossBracket: { ticks: 40, type: 'stop' }, takeProfitBracket: { ticks: 80, type: 'limit' } };

test('the record: stop ticks x tick value a contract, x the order size, with the setup, side and target', () => {
  const r = IR.initialRiskRecord(ARGS, { orderId: 41, at: AT, spec: SPEC, root: 'MNQ' });
  assert.deepStrictEqual(r, {
    orderId: 41, at: '2026-10-07T14:00:00.000Z', contractId: 'MNQ', root: 'MNQ', side: 'buy', setup: 'orb', size: 3, entryType: 'market', plannedEntry: null,
    stopTicks: 40, targetTicks: 80, tickSize: 0.25, tickValue: 0.5, riskPerContract: 20, risk: 60, invalid: null,
  });
});

test('a limit or stop entry records its own planned price; a market one none', () => {
  assert.strictEqual(IR.initialRiskRecord({ ...ARGS, type: 'limit', limitPrice: 21500 }, { orderId: 1, at: AT, spec: SPEC }).plannedEntry, 21500);
  assert.strictEqual(IR.initialRiskRecord({ ...ARGS, type: 'stop', stopPrice: 21510 }, { orderId: 1, at: AT, spec: SPEC }).plannedEntry, 21510);
  assert.strictEqual(IR.initialRiskRecord({ ...ARGS, limitPrice: 21500 }, { orderId: 1, at: AT, spec: SPEC }).plannedEntry, null, 'market');
});

test('no stop bracket, no size or no tick value: INVALID with the reason, no risk (never estimated from the rationale\'s stop price)', () => {
  const rec = (args, spec = SPEC) => IR.initialRiskRecord(args, { orderId: 2, at: AT, spec });
  for (const [args, spec, why] of [
    [{ ...ARGS, stopLossBracket: undefined }, SPEC, /no stop bracket/],
    [{ ...ARGS, stopLossBracket: { ticks: 0 } }, SPEC, /no stop bracket/],
    [{ ...ARGS, size: 0 }, SPEC, /no order size/],
    [ARGS, null, /no tick value/],
    [ARGS, { tickSize: 0.25 }, /no tick value/],
  ]) {
    const r = rec(args, spec);
    assert.match(r.invalid, why);
    assert.deepStrictEqual([r.risk, r.riskPerContract], [null, null]);
  }
});

test('written once per order and trading day, never rewritten: a second record of the id is ignored', () => {
  const file = path.join(tmpDir(), 'initial-risk.jsonl');
  const first = IR.initialRiskRecord(ARGS, { orderId: 41, at: AT, spec: SPEC });
  assert.strictEqual(IR.recordInitialRisk(file, first), true);
  // The stop moved to break-even and the order re-sent with another bracket: still the first record.
  assert.strictEqual(IR.recordInitialRisk(file, IR.initialRiskRecord({ ...ARGS, stopLossBracket: { ticks: 4 } }, { orderId: 41, at: AT + 60000, spec: SPEC })), false);
  assert.deepStrictEqual(fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l).stopTicks), [40]);
  assert.strictEqual(IR.readInitialRisk(file)[IR.riskKey(41, AT)].risk, 60);
  // A replay broker reuses order ids on another day: that is another order.
  assert.strictEqual(IR.recordInitialRisk(file, IR.initialRiskRecord(ARGS, { orderId: 41, at: AT + 86400000, spec: SPEC })), true);
  assert.strictEqual(Object.keys(IR.readInitialRisk(file)).length, 2);
});

test('a missing file reads as none; a torn last line is skipped', () => {
  const dir = tmpDir();
  assert.deepStrictEqual(IR.readInitialRisk(path.join(dir, 'none.jsonl')), {});
  const file = path.join(dir, 'initial-risk.jsonl');
  IR.recordInitialRisk(file, IR.initialRiskRecord(ARGS, { orderId: 7, at: AT, spec: SPEC }));
  fs.appendFileSync(file, '{"orderId": 8, "at": "2026');
  assert.strictEqual(Object.keys(IR.readInitialRisk(file)).length, 1);
  // A record appended after the torn line is not swallowed by it.
  assert.strictEqual(IR.recordInitialRisk(file, IR.initialRiskRecord(ARGS, { orderId: 9, at: AT, spec: SPEC })), true);
  assert.deepStrictEqual(Object.values(IR.readInitialRisk(file)).map(r => r.orderId).sort(), [7, 9]);
});

test('the gateway\'s recordEntryOrder writes it with the broker\'s recorded tick value, beside the entry record', () => {
  const home = tmpDir();
  recordBrokerSpecs(home, { roots: ['MNQ'] });
  const env = { FTH_HOME: home };
  recordEntryOrder(env, 41, ARGS, AT);
  const rec = Object.values(IR.readInitialRisk(path.join(home, 'initial-risk.jsonl')))[0];
  assert.deepStrictEqual([rec.orderId, rec.stopTicks, rec.tickValue, rec.risk, rec.invalid], [41, 40, 0.5, 60, null]);
  // The same call again (the entry record keeps its own first), and no second line.
  recordEntryOrder(env, 41, { ...ARGS, stopLossBracket: { ticks: 8 } }, AT + 1000);
  assert.strictEqual(fs.readFileSync(path.join(home, 'initial-risk.jsonl'), 'utf8').trim().split('\n').length, 1);
});

test('with no recorded tick value the entry is still recorded, as INVALID; a failure to write is said and never thrown', () => {
  const home = tmpDir();
  recordEntryOrder({ FTH_HOME: home }, 5, ARGS, AT);
  assert.match(Object.values(IR.readInitialRisk(path.join(home, 'initial-risk.jsonl')))[0].invalid, /no tick value/);
  const bad = tmpDir();
  fs.writeFileSync(path.join(bad, 'initial-risk.jsonl'), '');
  fs.chmodSync(path.join(bad, 'initial-risk.jsonl'), 0o444);
  const said = [];
  recordEntryOrder({ FTH_HOME: bad }, 6, ARGS, AT, m => said.push(m));
  if (process.getuid && process.getuid() !== 0) assert.match(said.join(' '), /could not record the initial risk of order 6/);
});

test('reading: the first line of an order is its record even if a later line of the same order was appended by hand', () => {
  const file = path.join(tmpDir(), 'initial-risk.jsonl');
  const a = IR.initialRiskRecord(ARGS, { orderId: 41, at: AT, spec: SPEC });
  fs.writeFileSync(file, `${JSON.stringify(a)}\n${JSON.stringify({ ...a, stopTicks: 4, riskPerContract: 2, risk: 6 })}\n`);
  assert.strictEqual(IR.readInitialRisk(file)[IR.riskKey(41, AT)].risk, 60);
});

test('a stop-limit entry (a limit and a stop price) plans its limit price', () => {
  assert.strictEqual(IR.initialRiskRecord({ ...ARGS, type: 'stoplimit', limitPrice: 21500, stopPrice: 21510 }, { orderId: 1, at: AT, spec: SPEC }).plannedEntry, 21500);
});
