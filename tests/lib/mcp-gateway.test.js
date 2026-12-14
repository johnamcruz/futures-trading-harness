'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { handleClientLine, isOrderCall, isLaneCall, orderTool, childCaller, lineSplitter, canonicalArgs, closeLedgerEntry, closeRefused } = require('../../scripts/lib/trading/mcp-gateway');
const { tmpDir } = require('../helpers');

const call = (id, name, args = {}) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const allow = () => ({ allowed: true, violations: [] });
const deny = () => ({ allowed: false, message: 'Blocked by trading harness: no plan', violations: [{ check: 'plan-required' }] });

test('only place_order tool calls are order calls', () => {
  assert.strictEqual(isOrderCall(call(1, 'place_order')), true);
  assert.strictEqual(isOrderCall(call(1, 'mcp__broker__place_order')), true);
  assert.strictEqual(isOrderCall(call(1, 'get_bars')), false);
  assert.strictEqual(isOrderCall(call(1, 'replace_order')), false);
  assert.strictEqual(orderTool(call(1, 'mcp__broker__modify_order')), 'modify_order');
  assert.strictEqual(isOrderCall({ method: 'tools/list' }), false);
});

test('non-order and unparseable lines pass through untouched', async () => {
  const line = JSON.stringify(call(1, 'get_bars'));
  assert.deepStrictEqual(await handleClientLine(line, deny), { forward: line, respond: [] });
  assert.deepStrictEqual(await handleClientLine('not json', deny), { forward: 'not json', respond: [] });
});

test('allowed orders are forwarded, blocked orders answered with isError', async () => {
  const line = JSON.stringify(call(7, 'place_order', { rationale: 'x' }));
  assert.strictEqual((await handleClientLine(line, allow)).forward, line);
  const logs = [];
  const r = await handleClientLine(line, deny, e => logs.push(e));
  assert.strictEqual(r.forward, null);
  assert.deepStrictEqual(r.respond, [{ jsonrpc: '2.0', id: 7, result: { content: [{ type: 'text', text: 'Blocked by trading harness: no plan' }], isError: true } }]);
  assert.strictEqual(logs[0].decision, 'blocked');
});

test('the gate log record carries the order\'s contract, side, size, type and rationale (the cycle log reads them: cycle-log.js gateOrders)', async () => {
  const logs = [];
  await handleClientLine(JSON.stringify(call(8, 'place_order', { contractId: 'MNQ', side: 0, size: 2, type: 2, rationale: 'setup:orb long', stopLossBracket: { ticks: 40 } })), allow, e => logs.push(e));
  assert.deepStrictEqual(logs, [{ source: 'gateway', tool: 'place_order', decision: 'allowed', violations: [], contractId: 'MNQ', side: 0, size: 2, type: 2, rationale: 'setup:orb long' }]);
});

test('a crashing check blocks the order (fail closed)', async () => {
  const r = await handleClientLine(JSON.stringify(call(3, 'place_order')), () => { throw new Error('journal unreadable'); });
  assert.strictEqual(r.forward, null);
  assert.match(r.respond[0].result.content[0].text, /could not run \(journal unreadable\)\. The order was not sent; close_position still flattens\./);
});

test('a batch with an order call is refused whole; other batches pass', async () => {
  const allow = async () => ({ allowed: true });
  const batch = [call(1, 'get_bars'), call(2, 'place_order')];
  const r = await handleClientLine(JSON.stringify(batch), allow);
  assert.strictEqual(r.forward, null, 'order calls are checked one at a time, never as a batch');
  assert.deepStrictEqual(r.respond.map(x => x.id), [1, 2]);
  assert.match(r.respond[1].result.content[0].text, /batch/);
  const reads = [call(3, 'get_bars'), call(4, 'list_open_orders')];
  assert.deepStrictEqual(JSON.parse((await handleClientLine(JSON.stringify(reads), allow)).forward), reads);
});

test('a blocked notification is dropped without a response', async () => {
  const note = { jsonrpc: '2.0', method: 'tools/call', params: { name: 'place_order' } };
  assert.deepStrictEqual(await handleClientLine(JSON.stringify(note), deny), { forward: null, respond: [] });
});

test('lineSplitter reassembles chunked lines', () => {
  const lines = [];
  const s = lineSplitter(l => lines.push(l));
  s.push('{"a":1}\n{"b"');
  s.push(':2}\r\n\n{"c":3}');
  s.flush();
  assert.deepStrictEqual(lines, ['{"a":1}', '{"b":2}', '{"c":3}']);
});

test('childCaller correlates its own responses and leaves others alone', async () => {
  const sent = [];
  const caller = childCaller(line => sent.push(JSON.parse(line)), { timeoutMs: 50 });
  const p = caller.call('list_open_positions', { accountId: 1 });
  assert.match(sent[0].id, /^fth-gw-[0-9a-f]{12}-1$/, 'ids carry a random nonce');
  assert.strictEqual(sent[0].params.name, 'list_open_positions');
  assert.strictEqual(caller.consume(JSON.stringify({ jsonrpc: '2.0', id: 7, result: {} })), false);
  assert.strictEqual(caller.consume(JSON.stringify({ jsonrpc: '2.0', id: sent[0].id, result: { ok: 1 } })), true);
  assert.deepStrictEqual(await p, { ok: 1 });
  await assert.rejects(caller.call('search_trades', {}), /timed out/);
  const q = caller.call('x', {});
  caller.rejectAll('server exited');
  await assert.rejects(q, /server exited/);
});

test('childCaller: a call\'s own timeoutMs is its wait (shorter than the default); a late reply to a timed-out call is consumed, never shown to the client', async () => {
  const sent = [];
  const caller = childCaller(line => sent.push(JSON.parse(line)), { timeoutMs: 5000, nonce: 'abc' });
  const t0 = Date.now();
  await assert.rejects(caller.call('get_bars', {}, { timeoutMs: 30 }), /get_bars timed out/);
  assert.ok(Date.now() - t0 < 2000, 'the call\'s own 30 ms, not the default 5 s');
  // Its reply after the timeout: this caller's id, so consumed (true), not passed on to the client.
  assert.strictEqual(caller.consume(JSON.stringify({ jsonrpc: '2.0', id: sent[0].id, result: { late: 1 } })), true);
  // Another caller's id, or a client's: not this caller's.
  assert.strictEqual(caller.consume(JSON.stringify({ jsonrpc: '2.0', id: 'fth-gw-zzz-1', result: {} })), false);
  assert.strictEqual(caller.consume(JSON.stringify({ jsonrpc: '2.0', id: 'abc-1', result: {} })), false);
  // A bad timeoutMs falls back to the default.
  const p = caller.call('x', {}, { timeoutMs: -1 });
  await new Promise(r => setTimeout(r, 60));
  assert.strictEqual(caller.consume(JSON.stringify({ jsonrpc: '2.0', id: sent[1].id, result: { ok: 1 } })), true);
  assert.deepStrictEqual(await p, { ok: 1 });
});

test('a hung contract lookup outlasts every caller\'s timeout: the caller fails closed first, never a tie of equal timers', async () => {
  const { CALL_TIMEOUT_MS, LOOKUP_TIMEOUT_MS, DEFAULT_LANE_TIMEOUT_MS } = require('../../scripts/lib/trading/mcp-gateway');
  const { DEFAULT_TIMEOUT_MS } = require('../../scripts/lib/broker/mcp-client');
  // Seconds apart, not milliseconds: a loaded machine fires timers late, in each process differently.
  assert.ok(LOOKUP_TIMEOUT_MS - CALL_TIMEOUT_MS >= 5000, `${LOOKUP_TIMEOUT_MS} vs the gateway's ${CALL_TIMEOUT_MS}`);
  assert.ok(LOOKUP_TIMEOUT_MS - DEFAULT_TIMEOUT_MS >= 5000, `${LOOKUP_TIMEOUT_MS} vs the broker adapter's reads ${DEFAULT_TIMEOUT_MS}`);
  // An order whose contract lookup hangs is answered "not sent" (definitely refused) before the order lane gives up on
  // it and counts it as an order of unknown outcome.
  assert.ok(DEFAULT_LANE_TIMEOUT_MS - LOOKUP_TIMEOUT_MS >= 5000, `${LOOKUP_TIMEOUT_MS} vs the lane's ${DEFAULT_LANE_TIMEOUT_MS}`);
  assert.match(fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'mcp-gateway.js'), 'utf8'), /FTH_LANE_TIMEOUT_MS\) : DEFAULT_LANE_TIMEOUT_MS;/);
  // The gateway's own calls wait CALL_TIMEOUT_MS by default; the translator passes LOOKUP_TIMEOUT_MS to its caller.
  assert.match(fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'contract-translator.js'), 'utf8'), /childCaller\(toChild, \{[^}]*timeoutMs: LOOKUP_TIMEOUT_MS/);
});

test('client requests may not use the gateway-reserved id prefix; lane calls are recognized', async () => {
  const r = await handleClientLine(JSON.stringify({ jsonrpc: '2.0', id: 'fth-gw-1', method: 'tools/call', params: { name: 'list_open_positions' } }), () => ({ allowed: true }));
  assert.strictEqual(r.forward, null);
  assert.match(r.respond[0].error.message, /reserved/);
  assert.strictEqual(isLaneCall(call(1, 'close_position')), true);
  assert.strictEqual(isLaneCall(call(1, 'get_bars')), false);
  assert.strictEqual(orderTool(call(1, 'cancel_order')), 'cancel_order');
});

test('canonicalArgs: the gate sees one name per contract, from the configured broker\'s translator cache', () => {
  const home = tmpDir();
  fs.writeFileSync(path.join(home, 'brokers.json'), JSON.stringify({ broker: 'fake', brokers: { fake: { command: ['node', 'x.js'] } } }));
  const env = { FTH_HOME: home, NODE_ENV: 'test', FTH_TEST_NOW: '2026-10-07T14:30:00Z' };
  const args = { accountId: 7, contractId: 'MNQ:2026-12', size: 1 };
  const plain = a => JSON.parse(JSON.stringify(a)); // without the rename mark (a symbol: never on the wire or in a log)
  assert.deepStrictEqual(plain(canonicalArgs(args, env)), args, 'no cache yet: as given');
  fs.writeFileSync(path.join(home, 'contracts-fake.json'), JSON.stringify({ ids: { 'fake:MNQ:Z26': { root: 'MNQ', month: '2026-12' } }, front: { MNQ: { id: 'fake:MNQ:Z26', month: '2026-12', day: '2026-10-07' } } }));
  assert.deepStrictEqual(plain(canonicalArgs(args, env)), { ...args, contractId: 'MNQ' });
  assert.strictEqual(canonicalArgs({ contractId: 'fake:MNQ:Z26' }, env).contractId, 'MNQ');
  assert.strictEqual(args.contractId, 'MNQ:2026-12', 'the call itself is left as sent');
  // The next trading day (after 18:00 ET), before today's lookup: yesterday's front month names nothing.
  const tomorrow = { ...env, FTH_TEST_NOW: '2026-10-07T22:01:00Z' };
  assert.strictEqual(canonicalArgs(args, tomorrow).contractId, 'MNQ:2026-12');
  assert.strictEqual(canonicalArgs({ contractId: 'fake:MNQ:Z26' }, tomorrow).contractId, 'MNQ:2026-12');
  assert.deepStrictEqual(plain(canonicalArgs({ orderId: 9 }, env)), { orderId: 9 });
  assert.deepStrictEqual(canonicalArgs(args, { FTH_HOME: home, FTH_BROKER: 'nope' }), args, 'no broker config: as given');
});

test('canonicalArgs on a replayed day: the call, the positions, the orders and the ledger are named again from one read of the day\'s file after the account reads (a lookup failed, then the reads looked the front month up: the exit of the position\'s own month goes)', async () => {
  const AG = require('../../scripts/lib/trading/account-gate');
  const { loadConfig } = require('../../scripts/lib/trading/config');
  const home = tmpDir();
  fs.writeFileSync(path.join(home, 'brokers.json'), JSON.stringify({ broker: 'sim', brokers: { sim: { command: ['node', 'x.js'], replay: true } } }));
  const env = { FTH_HOME: home, FTH_REPLAY_NOW: '2026-10-05T14:30:00Z' };
  const dayFile = path.join(home, 'contracts-sim.2026-10-05.json');
  // Nothing looked up that day yet (a lookup failed): the exit and a close are named by their month.
  const exit = canonicalArgs({ accountId: 1, contractId: 'MNQ:2026-12', side: 'sell', type: 'market', size: 1, rationale: '[exit] flatten' }, env);
  const close = canonicalArgs({ accountId: 1, contractId: 'MNQ:2026-12' }, env);
  assert.strictEqual(exit.contractId, 'MNQ:2026-12');
  assert.strictEqual(JSON.stringify(exit).includes('rename'), false, 'the mark never reaches a log or the wire');
  // The account reads then succeed: the translator looked the front month (December) up and lists the long as MNQ.
  const reply = data => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
  const caller = { call: async name => {
    fs.writeFileSync(dayFile, JSON.stringify({ ids: { 'sim-Z6': { root: 'MNQ', month: '2026-12' } }, front: { MNQ: { id: 'sim-Z6', month: '2026-12', day: '2026-10-05' } } }));
    return reply(name === 'list_open_positions' ? [{ contractId: 'MNQ', type: 1, size: 1 }] : name === 'list_open_orders' ? [{ id: 9, contractId: 'MNQ:2026-12', type: 4, side: 1, size: 1, stopPrice: 20990 }] : []);
  } };
  const facts = await AG.accountFacts(exit, caller);
  assert.strictEqual(exit.contractId, 'MNQ', 'named again after the reads, as the positions were');
  assert.deepStrictEqual(facts.orders.map(o => o.contractId), ['MNQ']);
  const config = loadConfig({});
  const now = new Date('2026-10-05T14:30:00Z');
  assert.deepStrictEqual(AG.evaluateAccount({ input: exit, ...facts, config, now }), [], 'the long\'s own exit goes');
  // A close sent moments ago under the month's name still counts for the exit (the ledger is named alike).
  const ledger = [{ contractId: 'MNQ:2026-12', root: 'MNQ', sign: -1, size: 1, netBefore: 1, rootNetBefore: 1, at: now.getTime(), sentAt: now.getTime() }];
  assert.match(AG.evaluateAccount({ input: exit, ...facts, config, now, ledger })[0].message, /once recent orders fill/);
  assert.match(AG.evaluateAccountChange('partial_close_position', { input: { ...exit, size: 1 }, positions: facts.positions, orders: facts.orders, config, now, ledger })[0].message, /once recent orders fill/);
  // The close lane's ledger entry: kept by its month, which the gate names as the positions are.
  const entry = closeLedgerEntry('close_position', close, [{ contractId: 'MNQ', type: 1, size: 1 }], now);
  assert.strictEqual(entry.contractId, 'MNQ:2026-12');
  assert.strictEqual(entry.netBefore, 1, 'measured against the position, named alike');
});

test('canonicalArgs live, the first call after a roll: yesterday\'s cached front month never names a month; the call, the positions and the ledger are named again after the account reads looked today\'s up', async () => {
  const AG = require('../../scripts/lib/trading/account-gate');
  const { loadConfig } = require('../../scripts/lib/trading/config');
  const home = tmpDir();
  fs.writeFileSync(path.join(home, 'brokers.json'), JSON.stringify({ broker: 'sim', brokers: { sim: { command: ['node', 'x.js'] } } }));
  const file = path.join(home, 'contracts-sim.json');
  const ids = { 'sim-Z6': { root: 'MNQ', month: '2026-12' }, 'sim-H7': { root: 'MNQ', month: '2027-03' } };
  const yesterday = { ids, front: { MNQ: { id: 'sim-Z6', month: '2026-12', day: '2026-10-06' } } };
  const env = { FTH_HOME: home, NODE_ENV: 'test', FTH_TEST_NOW: '2026-10-07T14:30:00Z' };
  const config = loadConfig({});
  const now = new Date('2026-10-07T14:30:00Z');
  const reply = data => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
  // The account reads: the translator looks today's front month up (March) and lists the March long as MNQ.
  const caller = { call: async name => {
    fs.writeFileSync(file, JSON.stringify({ ids, front: { MNQ: { id: 'sim-H7', month: '2027-03', day: '2026-10-07' } } }));
    return reply(name === 'list_open_positions' ? [{ contractId: 'MNQ', type: 1, size: 1 }] : []);
  } };
  const exitOn = contractId => ({ accountId: 1, contractId, side: 'sell', type: 'market', size: 1, rationale: '[exit] flatten' });
  // A: an exit named for December, checked before today's lookup, is December, never "MNQ": refused.
  fs.writeFileSync(file, JSON.stringify(yesterday));
  const a = canonicalArgs(exitOn('MNQ:2026-12'), env);
  assert.strictEqual(a.contractId, 'MNQ:2026-12', 'yesterday\'s front month names nothing today');
  const factsA = await AG.accountFacts(a, caller);
  assert.strictEqual(a.contractId, 'MNQ:2026-12');
  assert.match(AG.evaluateAccount({ input: a, ...factsA, config, now })[0].message, /open MNQ position is in MNQ;/);
  // B: a partial close named for March goes: March is today's front month, as the positions were named.
  fs.writeFileSync(file, JSON.stringify(yesterday));
  const b = canonicalArgs({ accountId: 1, contractId: 'MNQ:2027-03', size: 1 }, env);
  assert.strictEqual(b.contractId, 'MNQ:2027-03');
  const factsB = await AG.accountFacts(b, caller, false);
  assert.strictEqual(b.contractId, 'MNQ', 'named again after the reads, as the positions were');
  assert.deepStrictEqual(AG.evaluateAccountChange('partial_close_position', { input: b, ...factsB, config, now }), []);
  // The ledger is named alike: a March close sent moments ago under its month counts for the next exit.
  const ledger = [{ contractId: 'MNQ:2027-03', root: 'MNQ', sign: -1, size: 1, netBefore: 1, rootNetBefore: 1, at: now.getTime(), sentAt: now.getTime() }];
  assert.match(AG.evaluateAccountChange('partial_close_position', { input: b, ...factsB, config, now, ledger })[0].message, /once recent orders fill/);
  // The close lane's entry, too.
  fs.writeFileSync(file, JSON.stringify({ ids, front: { MNQ: { id: 'sim-H7', month: '2027-03', day: '2026-10-07' } } }));
  const kept = closeLedgerEntry('close_position', canonicalArgs({ accountId: 1, contractId: 'MNQ' }, env), [{ contractId: 'MNQ', type: 1, size: 1 }], now);
  assert.deepStrictEqual([kept.contractId, kept.netBefore], ['MNQ:2027-03', 1], 'a close by the root is kept by its month');
  // What a ledger entry and an order record keep: the month, resolved when the call is checked, never the root.
  const { ledgerName } = AG;
  const byRoot = canonicalArgs(exitOn('MNQ'), env);
  assert.strictEqual(ledgerName(byRoot), 'MNQ:2027-03', 'resolved from the call\'s naming');
  await AG.accountFacts(byRoot, caller);
  assert.deepStrictEqual([byRoot.contractId, ledgerName(byRoot)], ['MNQ', 'MNQ:2027-03'], 'as the account check resolved it');
  assert.strictEqual(ledgerName({ contractId: 'MNQ' }), 'MNQ', 'no naming (a server from the command line): as given');
  // The day's first call on a flat account: no front month recorded when it was checked, so the check kept the root;
  // the translator looks it up to send the order, and the entry is then kept by that month.
  fs.writeFileSync(file, JSON.stringify(yesterday));
  const first = canonicalArgs(exitOn('MNQ'), env);
  await AG.accountFacts(first, { call: async () => reply([]) });
  assert.strictEqual(first.contractId, 'MNQ');
  assert.strictEqual(ledgerName(first), 'MNQ', 'not resolvable yet: kept as checked');
  fs.writeFileSync(file, JSON.stringify({ ids, front: { MNQ: { id: 'sim-H7', month: '2027-03', day: '2026-10-07' } } }));
  assert.strictEqual(ledgerName(first), 'MNQ:2027-03', 'resolved again at record time');
  // The trading day changed since: kept as checked, never resolved against the next day's front month.
  const crossed = { ...env, FTH_TEST_NOW: '2026-10-07T21:59:59Z' };
  const late = canonicalArgs(exitOn('MNQ'), crossed);
  crossed.FTH_TEST_NOW = '2026-10-07T22:00:30Z';
  assert.strictEqual(ledgerName(late), 'MNQ');
});

test('canonicalArgs for a call without a contract (cancel_order, modify_order): the positions and orders are named from one read, so the last stop of a position is never cancelled because two lists named it two ways', async () => {
  const AG = require('../../scripts/lib/trading/account-gate');
  const { loadConfig } = require('../../scripts/lib/trading/config');
  const home = tmpDir();
  fs.writeFileSync(path.join(home, 'brokers.json'), JSON.stringify({ broker: 'sim', brokers: { sim: { command: ['node', 'x.js'] } } }));
  fs.writeFileSync(path.join(home, 'contracts-sim.json'), JSON.stringify({ ids: { 'sim-Z6': { root: 'MNQ', month: '2026-12' } }, front: { MNQ: { id: 'sim-Z6', month: '2026-12', day: '2026-10-07' } } }));
  const env = { FTH_HOME: home, NODE_ENV: 'test', FTH_TEST_NOW: '2026-10-07T14:30:00Z' };
  // The positions were named while today's lookup failed (by month), the orders after it succeeded (by the root).
  const reply = data => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
  const caller = { call: async name => reply(name === 'list_open_positions' ? [{ contractId: 'MNQ:2026-12', type: 1, size: 1 }]
    : name === 'list_open_orders' ? [{ id: 9, contractId: 'MNQ', type: 4, side: 1, size: 1, stopPrice: 21480 }] : []) };
  const config = loadConfig({ FTH_RUNNER_GATEWAY: '1' }); // the runner's gateway: cancel-protection judges its cancels
  const now = new Date(env.FTH_TEST_NOW);
  const cancel = canonicalArgs({ accountId: 1, orderId: 9 }, env);
  assert.strictEqual('contractId' in cancel, false);
  const facts = await AG.accountFacts(cancel, caller, false);
  assert.deepStrictEqual([facts.positions[0].contractId, facts.orders[0].contractId], ['MNQ', 'MNQ']);
  assert.strictEqual('contractId' in cancel, false, 'no contract added to the call');
  assert.deepStrictEqual(AG.evaluateAccountChange('cancel_order', { input: cancel, ...facts, config, now }).map(v => v.check), ['cancel-protection']);
  const modify = canonicalArgs({ accountId: 1, orderId: 9, stopPrice: 21470 }, env);
  const mf = await AG.accountFacts(modify, caller, false);
  assert.deepStrictEqual(AG.evaluateAccountChange('modify_order', { input: modify, ...mf, config, now }).map(v => v.check), ['modify-protection'], 'a stop moved away is refused');
});

test('canonicalArgs: a check whose trading day changes (18:00 ET) before the account is named fails closed; a close still gets no wrong ledger entry', async () => {
  const AG = require('../../scripts/lib/trading/account-gate');
  const home = tmpDir();
  fs.writeFileSync(path.join(home, 'brokers.json'), JSON.stringify({ broker: 'sim', brokers: { sim: { command: ['node', 'x.js'] } } }));
  fs.writeFileSync(path.join(home, 'contracts-sim.json'), JSON.stringify({ ids: { 'sim-Z6': { root: 'MNQ', month: '2026-12' } }, front: { MNQ: { id: 'sim-Z6', month: '2026-12', day: '2026-10-07' } } }));
  const env = { FTH_HOME: home, NODE_ENV: 'test', FTH_TEST_NOW: '2026-10-07T21:59:59Z' };
  const args = canonicalArgs({ accountId: 1, contractId: 'MNQ', side: 'sell', type: 'market', size: 1, rationale: '[exit] flatten' }, env);
  // The account reads take the clock past 18:00 ET: MNQ may mean another month from the new trading day.
  const caller = { call: async () => { env.FTH_TEST_NOW = '2026-10-07T22:00:01Z'; return { content: [{ type: 'text', text: '[]' }] }; } };
  await assert.rejects(AG.accountFacts(args, caller), /the trading day changed while the call was checked \(2026-10-07 to 2026-10-08\)/);
  env.FTH_TEST_NOW = '2026-10-07T21:59:59Z';
  const close = canonicalArgs({ accountId: 1, contractId: 'MNQ' }, env);
  env.FTH_TEST_NOW = '2026-10-07T22:00:01Z';
  assert.throws(() => closeLedgerEntry('close_position', close, [{ contractId: 'MNQ', type: 1, size: 1 }], new Date()), /trading day changed/, 'the gateway sends the close anyway (scripts/mcp-gateway.js catches it)');
});

test('closeLedgerEntry: a close counts from the account before it, capped at the position; nothing to close is no entry', () => {
  const now = new Date('2026-10-07T14:00:00Z');
  const long2 = [{ contractId: 'MNQ', type: 1, size: 2 }, { contractId: 'MNQ:2027-03', type: 2, size: 1 }];
  const full = closeLedgerEntry('close_position', { contractId: 'MNQ' }, long2, now);
  assert.deepStrictEqual(full, { contractId: 'MNQ', root: 'MNQ', sign: -1, size: 2, netBefore: 2, rootNetBefore: 1, at: now.getTime(), sentAt: now.getTime(), unconfirmed: true });
  assert.strictEqual(closeLedgerEntry('partial_close_position', { contractId: 'MNQ', size: 1 }, long2, now).size, 1);
  assert.strictEqual(closeLedgerEntry('partial_close_position', { contractId: 'MNQ', size: 5 }, long2, now).size, 2);
  assert.strictEqual(closeLedgerEntry('close_position', { contractId: 'MES' }, long2, now), null);
  assert.strictEqual(closeLedgerEntry('close_position', { contractId: 'MNQ' }, null, now), null);
});

test('closeRefused: only a body saying success: false is a refusal; an error reply is an unknown outcome', () => {
  const reply = (text, extra = {}) => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }], ...extra } });
  assert.strictEqual(closeRefused(reply(JSON.stringify({ success: false, errorCode: 2 }))), true);
  assert.strictEqual(closeRefused(reply(JSON.stringify({ success: true }))), false);
  assert.strictEqual(closeRefused(reply('HTTP 504 gateway timeout', { isError: true })), false);
  assert.strictEqual(closeRefused(reply(JSON.stringify({ success: false }), { isError: true })), false, 'an error reply, whatever it says');
  assert.strictEqual(closeRefused({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'boom' } }), false);
  assert.strictEqual(closeRefused(reply('not json')), false);
  // Sure refusals in an error reply: the broker's guardrail, the translator's "not sent", a malformed request.
  assert.strictEqual(closeRefused(reply('Blocked by risk guardrail: trading is disabled', { isError: true })), true);
  assert.strictEqual(closeRefused(reply('contract-translator: not sent: no ES contract found at this broker', { isError: true })), true);
  assert.strictEqual(closeRefused({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'invalid params' } }), true);
  assert.strictEqual(closeRefused(null), false);
});

test('the gateway with the real gate: an entry tagged with a retired strategy is answered with the refusal; its exit is forwarded', async () => {
  const { checkOrder } = require('../../scripts/lib/trading/check-order');
  const { FAKE_BROKERS, writeJournal, entryOrder } = require('../helpers');
  const home = tmpDir();
  const env = { FTH_HOME: home, FTH_BROKERS_FILE: FAKE_BROKERS, FAKE_BROKER_JOURNAL: writeJournal(home, []), NODE_ENV: 'test', FTH_TEST_NOW: '2026-10-07T14:30:00.000Z', FTH_KILL_SWITCH_FILE: path.join(home, 'STOP') };
  const ROOT = path.resolve(__dirname, '..', '..');
  const check = (args, tool) => checkOrder(args, { env, pluginRoot: ROOT, tool });
  const entry = JSON.stringify(call(1, 'place_order', entryOrder({ rationale: 'setup:supertrend long, stop 21480' })));
  const r = await handleClientLine(entry, check);
  assert.strictEqual(r.forward, null);
  assert.match(r.respond[0].result.content[0].text, /setup:supertrend is not a known strategy \(retired on 2026-10-13: strategies\/README\.md, "Retired strategies"\): no new entries from it/);
  const { stopLossBracket: _sl, ...exitArgs } = entryOrder({ side: 'sell', rationale: '[exit] close the supertrend long' });
  const exit = JSON.stringify(call(2, 'place_order', exitArgs));
  assert.strictEqual((await handleClientLine(exit, check)).forward, exit, 'the exit goes to the broker (its account checks are the gateway\'s next step)');
});

test('gateway: an arm the gate allowed is answered by the gateway and never forwarded; an armed placement with no live authorization is blocked', async () => {
  const { tmpDir } = require('../helpers');
  const LCF = require('../fixtures/lifecycle');
  const home = tmpDir();
  const saved = process.env.FTH_HOME;
  process.env.FTH_HOME = home;
  try {
    // The compose record the gate judged (scenario 1 citing the prior VAH), and a price within reach of it.
    const reads = [...LCF.READS.slice(0, 2), { step: 'location', skill: 'levels-and-reactions', read: 'at prior VAH', why: 'the bar traded at the prior VAH' }, ...LCF.READS.slice(2)];
    LCF.writeScenario(home, { reads });
    const record = require('../../scripts/lib/trading/trade-lifecycle').readRecords(home, 'MNQ').at(-1);
    require('../helpers').recordBrokerSpecs(home);
    require('../../scripts/lib/trading/late-entry').recordPrice(home, 'MNQ', { price: 21534, closedAt: new Date(Date.now() - 30000).toISOString(), minutes: 1 });
    const call = args => JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'place_order', arguments: args } });
    const allow = extra => async () => ({ allowed: true, violations: [], ...extra });
    const placed = await handleClientLine(call({ accountId: 1, contractId: 'MNQ', side: 'buy', size: 1, customTag: 'fth-arm:confirm-stop', rationale: 'setup:trade_lifecycle long' }), allow({ composed: { record: record.id } }));
    assert.strictEqual(placed.forward, null, 'an arm is never sent to the broker');
    const reply = placed.respond[0].result;
    assert.strictEqual(reply.isError, undefined, reply.content[0].text);
    assert.match(reply.content[0].text, /"armed":true/);
    const blocked = await handleClientLine(call({ accountId: 1, contractId: 'MNQ', side: 'buy', size: 1, rationale: 'setup:trade_lifecycle long [armed] MNQ:1:0' }), allow({ armed: { id: 'MNQ:1:0' } }));
    assert.strictEqual(blocked.forward, null);
    assert.strictEqual(blocked.respond[0].result.isError, true);
    assert.match(blocked.respond[0].result.content[0].text, /\[armed\] armed authorization MNQ:1:0 is not live/);
  } finally {
    if (saved === undefined) delete process.env.FTH_HOME; else process.env.FTH_HOME = saved;
  }
});
