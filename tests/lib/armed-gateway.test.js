'use strict';

// The gateway's side of armed entries (scripts/lib/trading/armed-gateway.js): an arm is recorded and never sent; a
// placement spends its authorization before it is sent; anything else goes as before.

const test = require('node:test');
const assert = require('node:assert');
const G = require('../../scripts/lib/trading/armed-gateway');
const AS = require('../../scripts/lib/trading/armed-store');
const { tmpDir } = require('../helpers');

const NOW = new Date('2026-10-07T14:00:02Z');
const record = { id: 'r1', reads: [{ step: 'location', kind: 'at', form: 'at prior VAH', value: 21530, matched: 21530, check: true }], plan: { stop: { price: 21512.5 }, target: { price: 21560 } } };
const deps = { readRecord: (_h, _r, id) => (id === 'r1' ? record : null), price: () => 21534, tick: () => 0.25 };
const armArgs = { accountId: 1, contractId: 'MNQ', side: 'buy', size: 1, customTag: 'fth-arm:confirm-stop', rationale: 'setup:trade_lifecycle long ...' };

test('armed gateway: an arm the gate let through is recorded, not sent; a second while one is live is refused', () => {
  const env = { FTH_HOME: tmpDir() };
  const r = G.armedAfterGate({ tool: 'place_order', args: armArgs, result: { allowed: true, composed: { record: 'r1' } }, env, now: NOW, deps });
  assert.strictEqual(r.forward, undefined);
  assert.deepStrictEqual([r.reply.armed, r.reply.kind, r.reply.level, r.reply.stop, r.reply.size], [true, 'confirm-stop', 21530, 21512.5, 1]);
  assert.strictEqual(AS.live(env.FTH_HOME, { account: 1, root: 'MNQ', now: NOW }).id, r.reply.id);
  assert.match(G.armedAfterGate({ tool: 'place_order', args: armArgs, result: { allowed: true, composed: { record: 'r1' } }, env, now: NOW, deps }).blocked, /already live for MNQ.*Nothing armed/);
});

test('armed gateway: an arm without its record, or a plan that can\'t be armed, is refused; nothing recorded', () => {
  const env = { FTH_HOME: tmpDir() };
  assert.match(G.armedAfterGate({ tool: 'place_order', args: armArgs, result: { allowed: true, composed: { record: 'gone' } }, env, now: NOW, deps }).blocked, /needs the compose record/);
  // Price 30 points from the level (120 ticks, over the 80 of reach): not approaching.
  assert.match(G.armedAfterGate({ tool: 'place_order', args: armArgs, result: { allowed: true, composed: { record: 'r1' } }, env, now: NOW, deps: { ...deps, price: () => 21560 } }).blocked, /can't be armed: .*120 ticks from the level/);
  // Arm C (armedEntries.flowConfirm on): the plan must name its flow condition, and no broker describes at-level values
  // today: nothing arms.
  assert.match(G.armedAfterGate({ tool: 'place_order', args: armArgs, result: { allowed: true, composed: { record: 'r1' } }, env: { ...env, FTH_ARMED_ENTRIES: '1', FTH_ARMED_FLOW_CONFIRM: '1' }, now: NOW, deps }).blocked, /flowConfirm is on: the plan names the flow condition.*Nothing armed/);
  assert.strictEqual(AS.live(env.FTH_HOME, { account: 1, root: 'MNQ', now: NOW }), null);
});

test('armed gateway: a placement spends its authorization before it is sent (single use); other orders go as before', () => {
  const env = { FTH_HOME: tmpDir() };
  const armed = G.armedAfterGate({ tool: 'place_order', args: armArgs, result: { allowed: true, composed: { record: 'r1' } }, env, now: NOW, deps }).reply;
  const place = () => G.armedAfterGate({ tool: 'place_order', args: { accountId: 1, contractId: 'MNQ' }, result: { allowed: true, armed: { id: armed.id } }, env, now: NOW, deps });
  assert.deepStrictEqual(place(), { forward: true });
  assert.match(place().blocked, /is not live/);
  assert.deepStrictEqual(G.armedAfterGate({ tool: 'place_order', args: { customTag: 'x' }, result: { allowed: true }, env, now: NOW, deps }), { forward: true });
  assert.deepStrictEqual(G.armedAfterGate({ tool: 'place_order', args: armArgs, result: { allowed: false }, env, now: NOW, deps }), { forward: true }, 'a blocked order never reaches it');
});

test('armed gateway: shadow runs every step and suppresses only the send (the would-be order is the reply; the authorization spent)', () => {
  const env = { FTH_HOME: tmpDir(), FTH_ARMED_ENTRIES: 'shadow' };
  const armed = G.armedAfterGate({ tool: 'place_order', args: armArgs, result: { allowed: true, composed: { record: 'r1' } }, env, now: NOW, deps }).reply;
  assert.strictEqual(armed.armed, true, 'the arm is recorded as on');
  const order = { accountId: 1, contractId: 'MNQ', side: 'buy', type: 'trailing_stop', trailPrice: 21535, size: 1 };
  const r = G.armedAfterGate({ tool: 'place_order', args: order, result: { allowed: true, armed: { id: armed.id } }, env, now: NOW, deps });
  assert.deepStrictEqual([r.forward, r.reply.shadow, r.reply.notSent, r.reply.success, r.reply.order], [undefined, true, true, true, order]);
  assert.strictEqual(AS.live(env.FTH_HOME, { account: 1, root: 'MNQ', now: NOW }), null, 'spent, as on');
});

test('armed gateway, arm C: the described keys come from the broker\'s words the runner kept; a flow condition on them arms, any other key or no words is refused', () => {
  const LT = require('../../scripts/lib/trading/level-tape');
  const env = { FTH_HOME: tmpDir(), FTH_ARMED_ENTRIES: '1', FTH_ARMED_FLOW_CONFIRM: '1' };
  const withFlow = flowCondition => ({ ...armArgs, flowCondition });
  const arm = args => G.armedAfterGate({ tool: 'place_order', args, result: { allowed: true, composed: { record: 'r1' } }, env, now: NOW, deps: { readRecord: deps.readRecord, price: deps.price, tick: deps.tick } });
  assert.match(arm(withFlow([{ field: 'a', op: '>=', value: 5 }])).blocked, /at-level flow not available from this broker/);
  LT.writeLevelDocs(env.FTH_HOME, { a: { meaning: 'a count at the price' } });
  assert.match(arm(withFlow([{ field: 'zz', op: '>=', value: 5 }])).blocked, /does not describe the field "zz"/);
  const ok = arm(withFlow([{ field: 'a', op: '>=', value: 5 }]));
  assert.strictEqual(ok.reply && ok.reply.armed, true, JSON.stringify(ok));
  assert.deepStrictEqual(AS.live(env.FTH_HOME, { account: 1, root: 'MNQ', now: NOW }).flowCondition, [{ field: 'a', op: '>=', value: 5 }]);
});
