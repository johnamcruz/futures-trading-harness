'use strict';

/**
 * End to end on a mock exchange (tests/fixtures/mock-exchange.js), through the
 * production stack: the real order gateway (scripts/mcp-gateway.js) and the
 * contract translator in front of a broker MCP server, configured like any
 * broker (brokers.json); the runner on the real broker adapter (reads straight
 * to the server, orders through the gateway). The exchange fills market
 * orders at its price, works bracket legs (OCO), triggers stops and limits as
 * the test moves the price (a gap fills past the stop), and misbehaves on
 * cue: closes it loses, fills late, refuses, or takes with an error reply;
 * an entry whose reply is lost; positions listed without a size; a balance
 * it can't report.
 *
 * Covered: a long's whole life from a real strategy signal (a second entry,
 * a loosened and a removed stop refused; a tightened stop; partial closes in
 * and over size; a gap through the stop), a short's, a target, the runner's
 * trailing stop; closes in flight under three names for the contract, closes
 * refused or of unknown outcome, an entry of unknown outcome; the gateway on
 * a raw server; an unreadable position; holidays, the early close and the
 * calendar's end; the runner's end of day against a broker that loses or
 * delays its closes or leaves bracket legs behind; losses counted from real
 * fills; malformed brackets; order_plan's arguments sent as they are; a prop attempt's daily close (recorded once
 * flat, or missed and then refused); and a runner that crashed mid-day
 * catching up the next morning (and before a holiday); an MTF entry arm's chain in a replay (P1: compose_check, order_plan,
 * the gateway's stamp, the runner's lock and trail on the structural stop).
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const exchange = require('../fixtures/mock-exchange');
const { createMcpClient } = require('../../scripts/lib/broker/mcp-client');
const { openAdapter } = require('../../scripts/lib/broker/adapter');
const { createRunner } = require('../../scripts/lib/runner');
const { validateConfig } = require('../../scripts/lib/autotrader');
const { loadStrategies, scan } = require('../../scripts/lib/trading/strategies');
const { writeMtfRecord } = require('../../scripts/lib/trading/mtf-state');
const { buildSignals, writeSignals } = require('../../scripts/lib/trading/signal-state');
const { readBarsArg } = require('../../scripts/lib/backtest/data');
const { entryOrders } = require('../../scripts/lib/harness-run');
const { createPropHooks } = require('../../scripts/lib/prop/live-runner');
const prop = require('../../scripts/lib/trading/prop-state');
const { loadAccounts } = require('../../scripts/lib/trading/accounts');
const { plan: orderPlan } = require('../../scripts/lib/harness-tools/order-plan');
const { tmpDir, recordBrokerSpecs, FX_STRATEGIES, fxPolicyRoot } = require('../helpers');

const ROOT = path.resolve(__dirname, '..', '..');
const SERVER = path.join(ROOT, 'tests', 'fixtures', 'mock-exchange-server.js');
const MNQ_ID = 'fake:MNQ:Z26';
const STEP = 180000;
const BARS = readBarsArg(path.join(ROOT, 'tests', 'fixtures', 'parity', 'NQ-3m.csv')).map(b => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }));
// The parity bar where the fixture fx_break fired long (tests/e2e/trading-e2e.test.js), and the moment just after it closed.
const FIRED_BAR = '2026-04-28T04:09:00.000Z';

/**
 * A harness home wired to the mock exchange as its broker, with the broker's tick specs recorded
 * (as the translator does at the runner's contract lookup); specs: false leaves them to be looked up.
 */
function world(at, over = {}, { specs = true } = {}) {
  const home = tmpDir();
  if (specs) recordBrokerSpecs(home, { broker: 'mock', roots: ['MNQ', 'NQ', 'MES', 'ES'] });
  const state = path.join(home, 'exchange.json');
  const journal = path.join(home, 'journal.jsonl');
  fs.writeFileSync(journal, '');
  fs.writeFileSync(path.join(home, 'brokers.json'), JSON.stringify({ broker: 'mock', brokers: { mock: { command: [process.execPath, SERVER], journal, allowedAccountsEnv: 'MOCK_ALLOWED_ACCOUNTS' } } }));
  exchange.initState(state, { nowMs: Date.parse(at), ...over });
  const env = {
    PATH: process.env.PATH, HOME: home, FTH_HOME: home, MOCK_STATE: state, MOCK_JOURNAL: journal, MOCK_ALLOWED_ACCOUNTS: '7', NODE_ENV: 'test', FTH_TEST_NOW: at,
    FTH_ENTRY_HOURS: '', FTH_NO_ENTRY_WINDOWS: '', FTH_GATE_LOG: path.join(home, 'gate.jsonl'), FTH_BLACKOUTS_FILE: path.join(home, 'blackouts.json'),
    FTH_KILL_SWITCH_FILE: path.join(home, 'STOP'), FTH_STRATEGIES_DIRS: FX_STRATEGIES,
  };
  return { home, state, journal, env };
}

/** An MCP client through the real gateway: what an agent's order calls go through. */
function gatewayClient(w) {
  return createMcpClient({ command: process.execPath, args: [path.join(ROOT, 'scripts', 'mcp-gateway.js')], env: w.env, cwd: ROOT, timeoutMs: 20000 });
}

/** The call's outcome: { ok, result } or { ok: false, error } (a gate block is an error naming its checks). */
async function attempt(client, tool, args) {
  try {
    return { ok: true, result: await client.call(tool, args) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/** The violations of the gate's last blocked decision (FTH_GATE_LOG). */
function lastBlock(w) {
  const lines = fs.readFileSync(w.env.FTH_GATE_LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(e => e.decision === 'blocked');
  return lines.at(-1).violations;
}

const position = (w, id = MNQ_ID) => exchange.read(w.state).positions.find(p => p.contractId === id) || null;
const working = (w, id = MNQ_ID) => exchange.read(w.state).orders.filter(o => o.status === 1 && o.contractId === id);

/** The gate's records for the bar where a real strategy fired, and the agent's plan: what an entry needs. */
function signalOnFiredBar(w) {
  const strategies = loadStrategies(ROOT, { FTH_STRATEGIES_DIRS: FX_STRATEGIES }).strategies.filter(s => s.timeframe === '3m');
  const bars = BARS.filter(b => Date.parse(b.t) <= Date.parse(FIRED_BAR));
  const last = bars[bars.length - 1];
  const now = new Date(Date.parse(FIRED_BAR) + STEP + 20000);
  writeMtfRecord(w.home, 'MNQ', bars);
  const results = scan(strategies, { bars }, { symbol: 'MNQ', now });
  writeSignals(w.home, buildSignals(results, { symbol: 'MNQ', bar: last, stepMs: STEP, now }));
  const fired = results.find(r => r.name === 'fx_break' && r.candidate);
  assert.ok(fired, 'fx_break fired on the bar');
  fs.appendFileSync(w.journal, `${JSON.stringify({ ts: now.toISOString(), kind: 'plan', contractId: 'MNQ', tags: ['setup:fx_break', 'MNQ'], text: 'fx_break long on the break' })}\n`);
  // The broker's bars are the ones the scan read (the gateway's regime check fetches them).
  exchange.update(w.state, s => { s.prices[MNQ_ID] = last.c; s.bars = { ...(s.bars || {}), [MNQ_ID]: bars.map(({ t, o, h, l, c, v }) => ({ t, o, h, l, c, v })) }; });
  // The window the gateway's regime check reads is the evaluator's: the last 500 closed bars, across breaks.
  const { barsRequest } = require('../../scripts/lib/trading/account-gate');
  const served = exchange.HANDLERS.get_bars(exchange.read(w.state), { ...barsRequest(MNQ_ID, '3m'), endTime: now.toISOString() });
  assert.deepStrictEqual(served.bars.map(b => b.t), bars.slice(-500).map(b => b.t));
  const ticks = Math.ceil(fired.stopDistance / 0.25);
  return { price: last.c, ticks, side: fired.direction, now };
}

test('mock trading: a trade\'s whole life through the gateway, from a real signal to a flat account', async () => {
  const at = new Date(Date.parse(FIRED_BAR) + STEP + 20000).toISOString();
  const w = world(at, {}, { specs: false });
  const sig = signalOnFiredBar(w);
  assert.strictEqual(sig.side, 'long');
  const stop = sig.price - sig.ticks * 0.25;
  const entry = {
    accountId: 7, contractId: 'MNQ', side: 'buy', type: 'market', size: 1,
    stopLossBracket: { ticks: sig.ticks, type: 'stop' }, takeProfitBracket: { ticks: sig.ticks * 2, type: 'limit' },
    rationale: `setup:fx_break long trigger on the closed bar, stop ${stop.toFixed(2)}, target ${(sig.price + sig.ticks * 0.5).toFixed(2)}`,
  };
  const gw = gatewayClient(w);
  try {
    // 0. No tick specs from the broker yet: the entry is refused, nothing reaches the broker. The
    // contract looked up (search_contracts through the gateway and the translator) records them.
    const early = await attempt(gw, 'place_order', entry);
    assert.ok(!early.ok && /\[contract-specs\] no tick specs from the broker for MNQ yet/.test(early.error), early.error);
    assert.ok(!exchange.read(w.state).calls.some(c => c.tool === 'place_order'));
    await gw.call('search_contracts', { searchText: 'MNQ' });
    const recorded = JSON.parse(fs.readFileSync(path.join(w.home, 'contracts-mock.json'), 'utf8')).specs.MNQ;
    assert.deepStrictEqual([recorded.tickSize, recorded.tickValue, recorded.id, recorded.name], [0.25, 0.5, MNQ_ID, 'MNQZ6']);
    // No max order size from the server yet either: refused until get_server_config records it (the exchange's is 5).
    const noLimit = await attempt(gw, 'place_order', entry);
    assert.ok(!noLimit.ok && /\[max-order-size\] the broker server's max order size is not recorded yet: call get_server_config/.test(noLimit.error), noLimit.error);
    await gw.call('get_server_config', {});
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(w.home, 'contracts-mock.json'), 'utf8')).server.maxOrderSize, 5);
    // Over it: refused by the gate, never sent to the broker.
    const big = await attempt(gw, 'place_order', { ...entry, size: 6 });
    assert.ok(!big.ok && /\[max-order-size\] size 6 over the broker's max order size 5 .*reduce the size to 5 or less/.test(big.error), big.error);
    assert.ok(!exchange.read(w.state).calls.some(c => c.tool === 'place_order'));
    // 1. The entry: allowed, filled at the market, with its bracket stop and target working.
    const placed = await attempt(gw, 'place_order', entry);
    assert.ok(placed.ok, placed.error);
    assert.deepStrictEqual([position(w).type, position(w).size, position(w).averagePrice], [1, 1, sig.price]);
    const legs = working(w);
    const stopLeg = legs.find(o => o.type === 4);
    assert.strictEqual(stopLeg.stopPrice, stop);
    assert.ok(legs.some(o => o.type === 1 && o.limitPrice === sig.price + sig.ticks * 0.5));
    // The broker only ever saw its own contract id.
    assert.ok(exchange.read(w.state).calls.filter(c => c.tool === 'place_order').every(c => c.args.contractId === MNQ_ID));

    // 2. A second entry while in the trade: refused, never sent.
    const again = await attempt(gw, 'place_order', entry);
    assert.match(again.error, /position-open/);
    assert.strictEqual(exchange.read(w.state).calls.filter(c => c.tool === 'place_order').length, 1);

    // 3. Loosening the stop (away from the market) and removing it: refused. Tightening it: allowed.
    assert.match((await attempt(gw, 'modify_order', { accountId: 7, orderId: stopLeg.id, stopPrice: stop - 10 })).error, /modify-protection/);
    assert.match((await attempt(gw, 'cancel_order', { accountId: 7, orderId: stopLeg.id })).error, /bracket-leg\] .*the runner manages the bracket/);
    const tighter = stop + 2;
    assert.ok((await attempt(gw, 'modify_order', { accountId: 7, orderId: stopLeg.id, stopPrice: tighter })).ok);
    assert.strictEqual(working(w).find(o => o.id === stopLeg.id).stopPrice, tighter);

    // 4. Partial closes: over the position, a fraction, or a contract with no position are refused; none reached the broker.
    assert.match((await attempt(gw, 'partial_close_position', { accountId: 7, contractId: 'MNQ', size: 2 })).error, /partial-close.*over the open MNQ position \(1\)/);
    assert.match((await attempt(gw, 'partial_close_position', { accountId: 7, contractId: 'MNQ', size: 0.5 })).error, /partial-close/);
    assert.match((await attempt(gw, 'partial_close_position', { accountId: 7, contractId: 'MES', size: 1 })).error, /partial-close.*No open MES position/);
    assert.ok(!exchange.read(w.state).calls.some(c => c.tool === 'partial_close_position'));

    // 5. The market gaps through the tightened stop: stopped out at the gap price, worse than the stop; the target
    //    cancelled (OCO); the loss in the fills.
    exchange.setPrice(w.state, MNQ_ID, tighter - 5);
    assert.strictEqual(position(w), null);
    assert.deepStrictEqual(working(w), [], 'the target went with the stop (OCO)');
    const exit = exchange.read(w.state).fills.at(-1);
    assert.strictEqual(exit.price, tighter - 5, 'a gap fills past the stop');
    assert.strictEqual(exit.profitAndLoss, (tighter - 5 - sig.price) * 2, 'MNQ: $2 a point');
    assert.ok(exit.profitAndLoss < 0);

    // 6. Flat: the leftover-free account takes no exit; a cancel of an order that isn't there is the broker's refusal.
    assert.match((await attempt(gw, 'place_order', { ...entry, side: 'sell', type: 'market', stopLossBracket: undefined, takeProfitBracket: undefined, rationale: '[exit] flatten' })).error, /exposure|no open/i);
  } finally {
    gw.close();
  }
});

test('mock trading: order_plan\'s place_order arguments, sent as they are, pass the gateway and fill with the stop where it said', async () => {
  const at = new Date(Date.parse(FIRED_BAR) + STEP + 20000).toISOString();
  const w = world(at);
  const sig = signalOnFiredBar(w);
  const file = path.join(w.home, 'MNQ-3m.json');
  fs.writeFileSync(file, JSON.stringify(BARS.filter(b => Date.parse(b.t) <= Date.parse(FIRED_BAR))));
  const plan = orderPlan({ file, symbol: 'MNQ', strategy: 'fx_break', side: sig.side, accountId: 7 }, { root: ROOT, env: w.env, now: () => sig.now, tool: true });
  assert.strictEqual(plan.args.stopLossBracket.ticks, sig.ticks, 'the same ticks as the stop distance, rounded away from the entry');
  const gw = gatewayClient(w);
  try {
    // The other side is refused by order_plan itself; the side that fired goes through the real gate.
    assert.throws(() => orderPlan({ file, symbol: 'MNQ', strategy: 'fx_break', side: 'short' }, { root: ROOT, env: w.env, now: () => sig.now }), /fired long/);
    const placed = await attempt(gw, 'place_order', plan.args);
    assert.ok(placed.ok, placed.error);
    assert.deepStrictEqual([position(w).type, position(w).size], [1, 1]);
    const stopLeg = working(w).find(o => o.type === 4);
    assert.strictEqual(stopLeg.stopPrice, plan.plan.stopPrice, 'filled at the signal close: the bracket stop is the planned price');
    assert.ok(stopLeg.stopPrice < position(w).averagePrice, 'a long\'s stop below the fill');
  } finally {
    gw.close();
  }
});

test('mock trading: a close is counted the moment it is sent, under any name for the contract; its stop can\'t be moved after it', async () => {
  for (const name of ['MNQ', 'MNQ:2026-12', MNQ_ID]) {
    const w = world('2026-10-07T14:30:00Z', { holdCloses: true });
    // A long with a protective stop, opened earlier.
    exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'buy', type: 'market', size: 2, stopLossBracket: { ticks: 40 } }, {});
    const stopId = working(w).find(o => o.type === 4).id;
    const gw = gatewayClient(w);
    try {
      // The translator learns the contract (as any first call does).
      await gw.call('search_contracts', { searchText: 'MNQ' });
      // A partial close named this way: allowed (1 of the 2), accepted, not filled yet.
      const part = await attempt(gw, 'partial_close_position', { accountId: 7, contractId: name, size: 1 });
      assert.ok(part.ok, `${name}: ${part.error}`);
      // Another partial close of 2 would reverse the 1 left once the first fills: refused, though the account still shows 2.
      assert.match((await attempt(gw, 'partial_close_position', { accountId: 7, contractId: 'MNQ', size: 2 })).error, /partial-close.*once recent orders fill/, name);
      // The full close: always goes. Then the stop works nothing once it fills: it can't be moved.
      assert.ok((await attempt(gw, 'close_position', { accountId: 7, contractId: name })).ok, name);
      assert.strictEqual(position(w).size, 2, 'the broker hasn\'t filled either close yet');
      assert.match((await attempt(gw, 'modify_order', { accountId: 7, orderId: stopId, stopPrice: 21495 })).error, /modify-entry.*once recent orders fill/, name);
      // The closes fill; the stop is a leftover the gateway lets the agent cancel.
      exchange.settle(w.state);
      assert.strictEqual(position(w), null);
      assert.ok((await attempt(gw, 'cancel_order', { accountId: 7, orderId: stopId })).ok, name);
      assert.deepStrictEqual(working(w), []);
    } finally {
      gw.close();
    }
  }
});

test('mock trading: a position listed without a size blocks every gated order, never reads as flat; close_position still goes', async () => {
  const w = world('2026-10-07T14:30:00Z');
  exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'buy', type: 'market', size: 1, stopLossBracket: { ticks: 40 } }, {});
  exchange.update(w.state, s => { s.oddSize = true; });
  const stopId = working(w).find(o => o.type === 4).id;
  const gw = gatewayClient(w);
  try {
    const sell = { accountId: 7, contractId: 'MNQ', side: 'sell', type: 'market', size: 1, rationale: '[exit] flatten' };
    assert.match((await attempt(gw, 'place_order', sell)).error, /no valid size.*The order was not sent/);
    assert.match((await attempt(gw, 'cancel_order', { accountId: 7, orderId: stopId })).error, /no valid size/);
    assert.match((await attempt(gw, 'partial_close_position', { accountId: 7, contractId: 'MNQ', size: 1 })).error, /no valid size/);
    assert.ok((await attempt(gw, 'close_position', { accountId: 7, contractId: 'MNQ' })).ok);
    assert.strictEqual(position(w), null, 'closed');
  } finally {
    gw.close();
  }
});

test('mock trading: no entry on an exchange holiday, after an early close, or past the calendar\'s end; exits still go', async () => {
  const cases = [
    ['2026-07-03T14:00:00Z', /closed for the trading day 2026-07-03/, 'Independence Day (observed): closed, though CME runs a short session'],
    ['2026-01-19T15:00:00Z', /closed for the trading day 2026-01-19/, 'MLK Day: closed'],
    ['2026-11-27T18:10:00Z', /early close at 13:00 ET/, 'the day after Thanksgiving, 13:10 ET'],
    ['2028-01-05T15:00:00Z', /calendar ends 2027-12-31/, 'past the calendar: holidays unknown'],
  ];
  for (const [at, why, label] of cases) {
    const w = world(at);
    exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'buy', type: 'market', size: 1 }, {});
    fs.appendFileSync(w.journal, `${JSON.stringify({ ts: at, kind: 'plan', contractId: 'MNQ', text: 'plan' })}\n`);
    const gw = gatewayClient(w);
    try {
      const r = await attempt(gw, 'place_order', { accountId: 7, contractId: 'MES', side: 'buy', type: 'market', size: 1, stopLossBracket: { ticks: 40, type: 'stop' }, rationale: 'setup:fx_break long, stop 5790.00' });
      assert.ok(!r.ok, label);
      // The whole decision is in the gate's log (the reply is cut short).
      const v = lastBlock(w).find(x => x.check === 'market-hours');
      assert.ok(v, label);
      assert.match(v.message, why, label);
      // An exit always goes, through the gate too: the long is flattened by an [exit] order.
      const exit = await attempt(gw, 'place_order', { accountId: 7, contractId: 'MNQ', side: 'sell', type: 'market', size: 1, rationale: '[exit] flatten before the close' });
      assert.ok(exit.ok, `${label}: ${exit.error}`);
      assert.strictEqual(position(w), null, label);
    } finally {
      gw.close();
    }
  }
});

/**
 * The runner on the real adapter against the mock exchange, on a simulated
 * clock (the exchange's clock follows it). A stand-in for the agents answers
 * every run. With `prop`, the runner keeps the prop attempt of the policy
 * strategy prop_portfolio (account topstep_100k) as scripts/autotrader.js
 * wires it; its day state is kept in <home>/runner-state.json, as the
 * autotrader keeps it across restarts.
 */
const PROP_STRATEGY = 'prop_portfolio';
const PROP_ACCOUNT = 'topstep_100k';
const propAccount = () => loadAccounts(ROOT, {}).accounts.find(a => a.name === PROP_ACCOUNT);

async function runDay(w, { from, until, cfg = {}, before = () => {}, withProp = false, deps = {} }) {
  const clockRef = { t: Date.parse(from) };
  const events = [];
  const logs = [];
  const runs = [];
  const stateFile = path.join(w.home, 'runner-state.json');
  const client = openAdapter({ root: ROOT, env: w.env, timeoutMs: 20000 });
  const log = (msg, level) => logs.push(`${level === 'error' ? 'ERROR' : 'INFO'} ${msg}`);
  // The policy as it trades, with components: the shipped one lists none since they retired, so the fixture root's
  // copy of it, trading fx_break and fx_cross (tests/helpers.js fxPolicyRoot).
  const propRoot = withProp ? fxPolicyRoot(tmpDir()) : null;
  const hooks = withProp ? createPropHooks({
    root: ROOT, env: w.env, home: w.home, client, accountId: '7', log,
    strategies: () => loadStrategies(propRoot, {}).strategies.filter(s => s.name === PROP_STRATEGY),
  }) : null;
  if (withProp) assert.deepStrictEqual(loadStrategies(propRoot, {}).strategies.find(s => s.name === PROP_STRATEGY).strategies, ['fx_break', 'fx_cross']);
  const runner = createRunner({
    cfg: validateConfig({ harness: 'qwen', premarketAt: '', timeframe: 3, account: '7', symbols: ['MNQ'], ...cfg }), root: ROOT, client, prop: hooks,
    clock: { now: () => new Date(clockRef.t) },
    runCycle: async (action, prompt) => { runs.push([action, new Date(clockRef.t).toISOString(), prompt]); return { ok: true, timedOut: false, result: `CYCLE RESULT: managed - ${action}` }; },
    isKillSwitchOn: () => false, createKillSwitch: () => events.push({ kind: 'kill_switch_created' }),
    loadState: () => (fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : null),
    saveState: s => fs.writeFileSync(stateFile, JSON.stringify(s)),
    writeBars: () => path.join(w.home, 'bars.json'), scanFor: () => [], scanLog: () => {},
    // As scripts/autotrader.js wires them: the entries the gateway let through, and the strategies' exit plans.
    entryOrders: () => entryOrders(w.home),
    strategyNamed: name => loadStrategies(ROOT, w.env).strategies.find(x => x.name === name && x.valid) || null,
    event: ev => events.push(ev), log,
    // A test's own wiring on top (deps): the journal reader, the composed limits' expiry.
    ...deps,
  });
  try {
    for (let guard = 0; clockRef.t < Date.parse(until) && guard < 2000; guard += 1) {
      exchange.update(w.state, s => { s.nowMs = clockRef.t; });
      before(clockRef.t);
      clockRef.t += Math.max(await runner.step(), 1000);
    }
  } finally {
    client.close();
  }
  return { events, logs, runs };
}

/** The fx_break long of the fired bar, placed through the gateway as an agent would. */
async function enterBos(w, { target = false } = {}) {
  const sig = signalOnFiredBar(w);
  const stop = sig.price - sig.ticks * 0.25;
  const gw = gatewayClient(w);
  try {
    const r = await attempt(gw, 'place_order', {
      accountId: 7, contractId: 'MNQ', side: 'buy', type: 'market', size: 1, stopLossBracket: { ticks: sig.ticks, type: 'stop' },
      ...(target ? { takeProfitBracket: { ticks: sig.ticks * 2, type: 'limit' } } : {}),
      rationale: `setup:fx_break long trigger on the closed bar, stop ${stop.toFixed(2)}${target ? `, target ${(sig.price + sig.ticks * 0.5).toFixed(2)}` : ''}`,
    });
    assert.ok(r.ok, r.error);
  } finally {
    gw.close();
  }
  return { ...sig, risk: sig.ticks * 0.25, stop };
}

function openLong(w) {
  exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'buy', type: 'market', size: 1, stopLossBracket: { ticks: 40 }, takeProfitBracket: { ticks: 80 } }, {});
}

test('mock trading: end of day flattens through the gateway and is done only once the account reads flat (a close the broker loses is sent again)', async () => {
  // The broker loses the first close and leaves bracket legs working once flat (the runner cancels them).
  const w = world('2026-10-07T19:48:00Z', { dropCloses: 1, keepLegs: true });
  openLong(w);
  const r = await runDay(w, { from: '2026-10-07T19:49:30Z', until: '2026-10-07T19:56:00Z' });
  const closes = exchange.read(w.state).calls.filter(c => c.tool === 'close_position');
  assert.strictEqual(closes.length, 2, 'the lost close, then one that filled');
  assert.ok(closes.every(c => c.args.contractId === MNQ_ID), 'through the translator');
  assert.strictEqual(position(w), null);
  assert.deepStrictEqual(working(w), [], 'the stop and target are gone');
  const kinds = r.events.map(e => e.kind);
  assert.ok(kinds.includes('flatten_unverified') && kinds.includes('flatten_verified'));
  assert.ok(r.events.some(e => e.kind === 'eod' && e.ok === true));
  assert.deepStrictEqual(r.runs.filter(x => x[0] === 'eod').length, 1, 'the agents\' end-of-day run happens once');
  assert.ok(!kinds.includes('kill_switch_created'));
  // The stop and target were cancelled, and only once the position was gone: never a stop of an open position.
  const cancels = exchange.read(w.state).calls.filter(c => c.tool === 'cancel_order');
  assert.strictEqual(cancels.length, 2);
  assert.ok(cancels.every(c => !c.open), JSON.stringify(cancels));
});

test('mock trading: a close that fills late is sent once, never twice (two would reverse the position)', async () => {
  // A close fills late, for the size open when it was sent (a market order): two would leave the account short.
  const w = world('2026-10-07T19:48:00Z', { holdCloses: true, closeSizedAtSend: true });
  openLong(w);
  let sentAt = null;
  const r = await runDay(w, {
    from: '2026-10-07T19:49:30Z', until: '2026-10-07T19:55:00Z',
    // The broker fills a close about 8 s after it accepted it (the runner steps 5 s apart: seen on the next step, filled 3 s on).
    before: t => {
      const s = exchange.read(w.state);
      if (s.held.length && sentAt === null) sentAt = t;
      if (sentAt !== null && t - sentAt >= 3000) { exchange.settle(w.state); sentAt = null; }
    },
  });
  assert.strictEqual(exchange.read(w.state).calls.filter(c => c.tool === 'close_position').length, 1);
  assert.strictEqual(position(w), null, 'flat, not short');
  assert.ok(r.events.some(e => e.kind === 'eod' && e.ok === true));
});

test('mock trading: a position whose size can\'t be read is flattened at end of day, never read as flat', async () => {
  const w = world('2026-10-07T19:48:00Z');
  openLong(w);
  exchange.update(w.state, s => { s.oddSize = true; });
  const r = await runDay(w, { from: '2026-10-07T19:49:30Z', until: '2026-10-07T19:54:00Z' });
  assert.strictEqual(position(w), null);
  assert.ok(r.events.some(e => e.kind === 'eod' && e.ok === true));
});

test('mock trading: on a holiday nothing trades and anything open is flattened; on an early close end of day comes at 12:50 ET', async () => {
  const holiday = world('2026-07-03T13:00:00Z');
  openLong(holiday);
  const h = await runDay(holiday, { from: '2026-07-03T13:30:00Z', until: '2026-07-03T13:45:00Z' });
  assert.deepStrictEqual(h.runs.filter(x => x[0] === 'trade'), [], 'no trade cycles on a holiday');
  assert.strictEqual(position(holiday), null, 'the outside-hours sweep closed it');

  const early = world('2026-11-27T17:40:00Z');
  openLong(early);
  const e = await runDay(early, { from: '2026-11-27T17:45:00Z', until: '2026-11-27T18:00:00Z', cfg: { earlyCloseEodAt: '12:50@America/New_York' } });
  const eod = e.runs.find(x => x[0] === 'eod');
  assert.ok(eod && eod[1] >= '2026-11-27T17:50:00' && eod[1] < '2026-11-27T17:52:00', JSON.stringify(e.runs));
  assert.strictEqual(position(early), null);
  assert.ok(!e.runs.some(x => x[0] === 'trade' && x[1] >= '2026-11-27T18:00:00'), 'no cycles after the early close');
});

test('mock trading: a winner at its target: the stop goes with it (OCO), the profit is in the fills', async () => {
  const w = world(new Date(Date.parse(FIRED_BAR) + STEP + 20000).toISOString());
  const t = await enterBos(w, { target: true });
  exchange.setPrice(w.state, MNQ_ID, t.price + 2 * t.risk + 1);
  assert.strictEqual(position(w), null);
  assert.deepStrictEqual(working(w), []);
  const exit = exchange.read(w.state).fills.at(-1);
  assert.strictEqual(exit.price, t.price + 2 * t.risk);
  assert.strictEqual(exit.profitAndLoss, 2 * t.risk * 2, '2R on MNQ at $2 a point');
});

test('mock trading: an orphan target (2021-05-11): a stand-alone [protect] target is refused up front; one already working when the stop fills after the session window is cancelled on the next bar, so no new position opens', async () => {
  // A short with its bracket stop, 11:50 ET; the runner's session ends 12:00 ET (16:00Z).
  const w = world('2026-10-07T15:50:00Z');
  exchange.setPrice(w.state, MNQ_ID, 21500);
  exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'sell', type: 'market', size: 1, stopLossBracket: { ticks: 40 } }, {});
  const stop = working(w).find(o => o.type === 4);
  assert.strictEqual(stop.stopPrice, 21510);
  const gw = gatewayClient(w);
  try {
    // Up front, through the gateway: a [protect] target beside the bracket stop, and a second [protect] stop, are refused.
    const target = await attempt(gw, 'place_order', { accountId: 7, contractId: 'MNQ', side: 'buy', type: 'limit', limitPrice: 21450, size: 1, rationale: '[protect] target for the short at 21450' });
    assert.ok(!target.ok && /\[bracket-only\]/.test(target.error), target.error);
    const second = await attempt(gw, 'place_order', { accountId: 7, contractId: 'MNQ', side: 'buy', type: 'stop', stopPrice: 21508, size: 1, rationale: '[protect] stop for the short at 21508' });
    assert.ok(!second.ok && /\[bracket-only\].*modify the bracket's stop\/target with modify_order/i.test(second.error), second.error);
    assert.ok(!exchange.read(w.state).calls.some(c => c.tool === 'place_order' && c.args.type !== 'market'), 'neither reached the broker');
    // The bracket's own stop is adjusted with modify_order instead.
    assert.ok((await attempt(gw, 'modify_order', { accountId: 7, orderId: stop.id, stopPrice: 21508 })).ok);
  } finally {
    gw.close();
  }
  // One got there anyway (placed before this rule, or outside the harness): a stand-alone buy limit, no OCO with the stop.
  exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'buy', type: 'limit', limitPrice: 21450, size: 1 }, {});
  const orphan = working(w).find(o => o.type === 1);
  const r = await runDay(w, {
    from: '2026-10-07T15:51:30Z', until: '2026-10-07T16:40:00Z', cfg: { sessions: ['09:30-12:00@America/New_York'] },
    before: ms => {
      // 12:02 ET: up through the stop (flat); 12:30 ET: down through the old target.
      if (ms >= Date.parse('2026-10-07T16:02:00Z') && ms < Date.parse('2026-10-07T16:30:00Z')) exchange.setPrice(w.state, MNQ_ID, 21512);
      if (ms >= Date.parse('2026-10-07T16:30:00Z')) exchange.setPrice(w.state, MNQ_ID, 21440);
    },
  });
  assert.strictEqual(position(w), null, `no position opened: ${r.logs.filter(l => /ERROR|leftover/.test(l)).join(' | ')}`);
  assert.deepStrictEqual(working(w), []);
  const cancel = exchange.read(w.state).calls.find(c => c.tool === 'cancel_order' && Number(c.args.orderId) === orphan.id);
  assert.ok(cancel, 'the runner cancelled the leftover target');
  assert.ok(r.logs.some(l => new RegExp(`cancelled leftover order ${orphan.id} `).test(l)), r.logs.join('\n'));
  assert.ok(!r.runs.some(x => (x[0] === 'trade' || x[0] === 'manage') && x[1] >= '2026-10-07T16:00:30'), 'housekeeping only after the window: no trade cycle');
  assert.strictEqual(exchange.read(w.state).fills.length, 2, 'the entry and its stop: nothing else filled');
});

/**
 * A fill reported late (the goal regression's late-fill-long, 2026-10-30): a 9-contract bracket entry fills, and for
 * eight 3m cycles the broker lists neither the position nor its fill (search_orders shows the entry filled). The runner
 * must never send a cancel of the bracket stop (it read the root flat and called it a leftover), and the position must
 * never be without a stop covering it for longer than one managed cycle. `loseLeg`: the broker drops the stop while the
 * position is hidden; once listed, the runner's [protect] repair covers it within one cycle.
 */
async function lateFillDay(side, { loseLeg = false, at = '2026-10-07T14:00:00Z', reveal = '2026-10-07T14:24:00Z', until = '2026-10-07T14:40:00Z' } = {}) {
  const w = world(at);
  exchange.setPrice(w.state, MNQ_ID, 21500);
  const placedOrder = exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side, type: 'market', size: 9, stopLossBracket: { ticks: 40 } }, {});
  const entryId = placedOrder.orderId;
  // As the gateway records an entry it let through (order-tracker.js), so the plan's stop is known for a repair.
  require('../../scripts/lib/trading/order-tracker').recordEntryOrder({ FTH_HOME: w.home }, entryId, { contractId: 'MNQ', side, rationale: `setup:fx_break ${side === 'buy' ? 'long' : 'short'}, stop ${side === 'buy' ? 21490 : 21510}`, stopLossBracket: { ticks: 40 } }, Date.parse(at));
  const stop = working(w).find(o => o.type === 4);
  assert.ok(stop && stop.size === 9);
  const revealAt = Date.parse(reveal);
  const uncovered = []; // pass times the exchange held the position with no stop covering it
  const r = await runDay(w, {
    from: new Date(Date.parse(at) + 30000).toISOString(), until, cfg: { sessions: ['09:30-12:00@America/New_York'] },
    before: ms => {
      exchange.update(w.state, s => { s.latePositions = ms < revealAt ? 1e6 : 0; });
      if (loseLeg && ms >= Date.parse('2026-10-07T14:10:00Z') && ms < revealAt) exchange.update(w.state, s => { for (const o of s.orders) if (o.id === stop.id) o.status = 3; });
      const s = exchange.read(w.state);
      const p = s.positions.find(x => x.contractId === MNQ_ID);
      const covered = s.orders.filter(o => o.status === 1 && o.contractId === MNQ_ID && o.type === 4 && o.side === (p && p.type === 1 ? 1 : 0)).reduce((n, o) => n + o.size, 0);
      if (p && covered < p.size) uncovered.push(ms);
    },
  });
  const calls = exchange.read(w.state).calls.filter(c => c.tool === 'cancel_order');
  return { w, r, stop, uncovered, calls, revealAt };
}

for (const side of ['buy', 'sell']) {
  test(`mock trading: a fill reported late (${side === 'buy' ? 'long' : 'short'} 9, hidden for eight cycles): the runner never cancels its bracket stop, and the position is never unprotected`, async () => {
    const { w, r, stop, uncovered, calls } = await lateFillDay(side);
    assert.deepStrictEqual(calls.filter(c => Number(c.args.orderId) === stop.id), [], 'no cancel of the stop reached the broker');
    assert.ok(!r.logs.some(l => new RegExp(`cancel(led)? leftover order ${stop.id}\\b`).test(l)), `the runner never tried to cancel it: ${r.logs.filter(l => /leftover/.test(l)).join(' | ')}`);
    const gateLog = fs.existsSync(path.join(w.home, 'gate.jsonl')) ? fs.readFileSync(path.join(w.home, 'gate.jsonl'), 'utf8') : '';
    assert.ok(!/"cancel_order"/.test(gateLog), 'nor sent one to the gateway');
    assert.ok(r.logs.some(l => /ALERT the MNQ position reads flat but the fills and order statuses show .* 9/.test(l)), r.logs.join('\n'));
    assert.ok(r.events.some(e => e.kind === 'protection_kept'));
    assert.deepStrictEqual(uncovered, [], 'never without a stop covering it');
    assert.strictEqual(working(w).find(o => o.id === stop.id).status, 1, 'the stop still works');
    assert.strictEqual(position(w).size, 9);
  });
}

test('mock trading: a fill reported late across end of day: the flatten keeps the stop while the position is hidden, then closes it once listed', async () => {
  const { w, r, stop, uncovered, calls } = await lateFillDay('buy', { at: '2026-10-07T19:45:00Z', reveal: '2026-10-07T19:54:00Z', until: '2026-10-07T19:58:00Z' });
  assert.deepStrictEqual(calls.filter(c => Number(c.args.orderId) === stop.id && c.open), [], 'never cancelled while the position was open');
  assert.ok(r.logs.some(l => /end of day: ALERT the MNQ position reads flat but .*its stops are kept/.test(l)), r.logs.filter(l => /end of day/.test(l)).join('\n'));
  assert.deepStrictEqual(uncovered, []);
  assert.strictEqual(position(w), null, 'closed once listed');
  assert.ok(exchange.read(w.state).calls.some(c => c.tool === 'close_position' && c.open), 'by the runner\'s close');
});

test('mock trading: a fill reported late whose stop the broker dropped: once the position is listed, the runner restores protection within one cycle', async () => {
  const { r, uncovered, revealAt } = await lateFillDay('buy', { loseLeg: true });
  const after = uncovered.filter(ms => ms >= revealAt);
  assert.ok(after.length === 0 || after[after.length - 1] - revealAt <= STEP, `uncovered after it was listed: ${after.map(ms => new Date(ms).toISOString()).join(', ')}`);
  assert.ok(r.logs.some(l => /ALERT .* had stops for 0 of 9: restored a stop for 9 at 21490|ALERT .*closed at market/.test(l)), r.logs.filter(l => /ALERT/.test(l)).join('\n'));
});

test('mock trading: no resting exits: a limit [exit] is refused up front, a market one goes; with only the bracket working, the stop fills first and nothing outlives it', async () => {
  const w = world('2026-10-07T15:50:00Z');
  exchange.setPrice(w.state, MNQ_ID, 21500);
  exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'sell', type: 'market', size: 2, stopLossBracket: { ticks: 40 } }, {});
  const gw = gatewayClient(w);
  try {
    // A buy limit under the price now would rest: a target by another name.
    const resting = await attempt(gw, 'place_order', { accountId: 7, contractId: 'MNQ', side: 'buy', type: 'limit', limitPrice: 21450, size: 1, rationale: '[exit] take profit at 21450' });
    assert.ok(!resting.ok && /\[bracket-only\] A limit or join \[exit\] can rest/.test(resting.error), resting.error);
    // A market [exit] closes one of the two now.
    const now = await attempt(gw, 'place_order', { accountId: 7, contractId: 'MNQ', side: 'buy', type: 'market', size: 1, rationale: '[exit] scale out now' });
    assert.ok(now.ok, now.error);
  } finally {
    gw.close();
  }
  assert.strictEqual(position(w).size, 1);
  // The bracket stop (sized 2, cut to the position as the runner would) fills first: flat, and nothing is left working.
  exchange.update(w.state, s => { for (const o of s.orders) if (o.status === 1 && o.type === 4) o.size = 1; });
  exchange.setPrice(w.state, MNQ_ID, 21515);
  assert.strictEqual(position(w), null);
  assert.deepStrictEqual(working(w), [], 'no resting exit to outlive the stop');
  exchange.setPrice(w.state, MNQ_ID, 21440);
  assert.strictEqual(position(w), null, 'nothing opens when the price comes back down');
});

test('mock trading: always a bracket: the model may not cancel a leg or add a target, may tighten the stop and close; the runner restores a lost stop through the gateway and cleans the legs once flat', async () => {
  // A long whose broker lost its bracket (no stop working), with the gateway's entry record of 40 ticks.
  const w = world('2026-10-07T14:20:00Z', { keepLegs: true });
  exchange.setPrice(w.state, MNQ_ID, 21500);
  exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'buy', type: 'market', size: 1 }, {});
  const rec = { orderId: 1, contractId: 'MNQ', setup: 'fx_break', side: 'buy', stopTicks: 40, at: '2026-10-07T14:19:59.000Z' };
  const r = await runDay(w, { from: '2026-10-07T14:21:30Z', until: '2026-10-07T14:24:30Z', deps: { entryOrders: () => [rec] } });
  const stop = working(w).find(o => o.type === 4);
  assert.ok(stop && stop.stopPrice === 21490 && stop.size === 1, `restored at the plan's stop: ${r.logs.filter(l => /ALERT|ERROR/.test(l)).join(' | ')}`);
  assert.ok(exchange.read(w.state).calls.some(c => c.tool === 'place_order' && c.args.type === 'stop' && /^\[protect\] runner/.test(c.args.rationale || '')), 'the runner\'s [protect] stop, through its gateway');
  assert.ok(position(w), 'the position kept');
  const gw = gatewayClient(w);
  try {
    // The model: no cancel of the leg, no separate target, no second stop; a tighter stop on the bracket goes.
    assert.match((await attempt(gw, 'cancel_order', { accountId: 7, orderId: stop.id })).error, /\[bracket-leg\]/);
    assert.match((await attempt(gw, 'place_order', { accountId: 7, contractId: 'MNQ', side: 'sell', type: 'limit', limitPrice: 21540, size: 1, rationale: '[protect] target for the long' })).error, /\[bracket-only\]/);
    assert.match((await attempt(gw, 'place_order', { accountId: 7, contractId: 'MNQ', side: 'sell', type: 'stop', stopPrice: 21492, size: 1, rationale: '[protect] stop for the long' })).error, /\[bracket-only\]/);
    assert.ok((await attempt(gw, 'modify_order', { accountId: 7, orderId: stop.id, stopPrice: 21495 })).ok, 'the model adjusts the bracket stop toward the market');
    assert.match((await attempt(gw, 'modify_order', { accountId: 7, orderId: stop.id, stopPrice: 21480 })).error, /modify-protection/, 'never away');
    // An [exit] close goes; the stop stays behind (keepLegs) until the runner's next poll cancels it.
    assert.ok((await attempt(gw, 'close_position', { accountId: 7, contractId: 'MNQ' })).ok);
  } finally {
    gw.close();
  }
  assert.strictEqual(position(w), null);
  assert.strictEqual(working(w).length, 1, 'the leg left behind');
  await runDay(w, { from: '2026-10-07T14:27:30Z', until: '2026-10-07T14:28:30Z', deps: { entryOrders: () => [rec] } });
  assert.deepStrictEqual(working(w), [], 'the runner cleaned the leg');
  assert.strictEqual(position(w), null);
  // The runner's own adapter (its gateway: FTH_RUNNER_GATEWAY) may cancel a leg of an open position (a target_then_trail
  // target, a close's leftovers); a model's gateway may not.
  exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'buy', type: 'market', size: 1, stopLossBracket: { ticks: 40 }, takeProfitBracket: { ticks: 80 } }, {});
  const targetLeg = working(w).find(o => o.type === 1);
  const model = gatewayClient(w);
  try {
    assert.match((await attempt(model, 'cancel_order', { accountId: 7, orderId: targetLeg.id })).error, /\[bracket-leg\]/);
  } finally {
    model.close();
  }
  const runnerClient = openAdapter({ root: ROOT, env: w.env, timeoutMs: 20000 });
  try {
    await runnerClient.cancelOrder(7, targetLeg.id);
  } finally {
    runnerClient.close();
  }
  assert.ok(!working(w).some(o => o.id === targetLeg.id), 'the runner cancelled the target leg');
  assert.ok(position(w) && working(w).some(o => o.type === 4), 'the position and its stop stay');
});

test('mock trading: the runner trails a winner\'s stop through the gateway (2R on, 0.5R back), and the trailed stop banks the profit', async () => {
  const at = new Date(Date.parse(FIRED_BAR) + STEP + 20000);
  const w = world(at.toISOString());
  const t = await enterBos(w);
  // From here the broker's bars follow the price this test sets (the entry's regime check read the real ones).
  exchange.update(w.state, s => { delete s.bars; });
  const startStop = working(w).find(o => o.type === 4).stopPrice;
  assert.strictEqual(startStop, t.stop);
  const up = t.price + 3 * t.risk;
  const r = await runDay(w, {
    from: new Date(at.getTime() + 1000).toISOString(), until: new Date(at.getTime() + 20 * 60000).toISOString(),
    before: ms => {
      // Up 3R after 4 minutes; after 12 minutes back down through where the trail left the stop.
      if (ms >= at.getTime() + 4 * 60000 && ms < at.getTime() + 12 * 60000) exchange.setPrice(w.state, MNQ_ID, up);
      // Then a quarter point under wherever the trail has the stop: it fills there.
      if (ms >= at.getTime() + 12 * 60000 && position(w)) exchange.setPrice(w.state, MNQ_ID, working(w).find(o => o.type === 4).stopPrice - 0.25);
    },
  });
  const moves = exchange.read(w.state).calls.filter(c => c.tool === 'modify_order');
  assert.ok(moves.length >= 1, `the runner moved the stop: ${r.logs.filter(l => /ERROR/.test(l)).join(' | ')}`);
  assert.ok(moves.every(m => m.args.stopPrice > startStop), 'only ever toward the market');
  assert.strictEqual(position(w), null, 'out on the trailed stop');
  const exit = exchange.read(w.state).fills.at(-1);
  assert.ok(exit.price >= t.price + 2 * t.risk, `the trail held at least 2R (exit ${exit.price}, entry ${t.price}, 1R ${t.risk})`);
  assert.ok(exit.profitAndLoss > 0);
  assert.ok(r.events.some(e => e.kind === 'position_managed' && e.setup === 'fx_break'));
});

test('mock trading: a close the broker refuses frees its stop; one whose reply errors (it may have filled) still holds it', async () => {
  for (const reply of ['refuse', 'error']) {
    const w = world('2026-10-07T14:30:00Z', { closeReply: reply });
    exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'buy', type: 'market', size: 1, stopLossBracket: { ticks: 40 } }, {});
    const stopId = working(w).find(o => o.type === 4).id;
    const gw = gatewayClient(w);
    try {
      const close = await attempt(gw, 'close_position', { accountId: 7, contractId: 'MNQ' });
      assert.strictEqual(position(w).size, 1, `${reply}: not filled yet`);
      const tighten = await attempt(gw, 'modify_order', { accountId: 7, orderId: stopId, stopPrice: 21495 });
      if (reply === 'refuse') {
        assert.deepStrictEqual([close.ok, close.result.success], [true, false]);
        assert.ok(tighten.ok, `refused: the position stays, and so does its stop to manage: ${tighten.error}`);
      } else {
        assert.match(close.error, /HTTP 504/);
        assert.match(tighten.error, /modify-entry.*once recent orders fill/, 'an unknown outcome counts as a close');
        // ... but never to unprotect a position the account still shows.
        assert.match((await attempt(gw, 'cancel_order', { accountId: 7, orderId: stopId })).error, /bracket-leg/);
        exchange.settle(w.state);
        assert.strictEqual(position(w), null, 'the broker had taken it');
      }
    } finally {
      gw.close();
    }
  }
});

test('mock trading: a gateway started on a raw broker server (no translator) compares names as the server gives them', async () => {
  const w = world('2026-10-07T14:30:00Z');
  exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'buy', type: 'market', size: 1 }, {});
  // The translator has learned the contracts (another process's normal start).
  const normal = gatewayClient(w);
  await normal.call('search_contracts', { searchText: 'MNQ' });
  normal.close();
  const raw = createMcpClient({ command: process.execPath, args: [path.join(ROOT, 'scripts', 'mcp-gateway.js'), '--', process.execPath, SERVER], env: w.env, cwd: ROOT, timeoutMs: 20000 });
  try {
    const protect = await attempt(raw, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'sell', type: 'stop', size: 1, stopPrice: 21490, rationale: '[protect] stop for the long' });
    assert.ok(protect.ok, protect.error);
    assert.strictEqual(working(w).find(o => o.type === 4).stopPrice, 21490);
  } finally {
    raw.close();
  }
});

test('mock trading: an entry whose reply is lost is an order of unknown outcome: no second entry, the exit still goes', async () => {
  const at = new Date(Date.parse(FIRED_BAR) + STEP + 20000).toISOString();
  // The broker takes the entry, its reply is lost, and its order list doesn't show it yet.
  const w = world(at, { loseEntryReply: true, hideOrders: true });
  w.env.FTH_LANE_TIMEOUT_MS = '1500';
  const sig = signalOnFiredBar(w);
  const entry = {
    accountId: 7, contractId: 'MNQ', side: 'buy', type: 'market', size: 1, stopLossBracket: { ticks: sig.ticks, type: 'stop' },
    rationale: `setup:fx_break long trigger on the closed bar, stop ${(sig.price - sig.ticks * 0.25).toFixed(2)}`,
  };
  const gw = createMcpClient({ command: process.execPath, args: [path.join(ROOT, 'scripts', 'mcp-gateway.js')], env: w.env, cwd: ROOT, timeoutMs: 4000 });
  try {
    const first = await attempt(gw, 'place_order', entry);
    assert.ok(!first.ok, 'no reply');
    assert.strictEqual(position(w).size, 1, 'the broker took it');
    exchange.update(w.state, s => { s.loseEntryReply = false; });
    const second = await attempt(gw, 'place_order', entry);
    assert.ok(!second.ok);
    assert.ok(lastBlock(w).some(v => v.check === 'order-pending'), JSON.stringify(lastBlock(w)));
    assert.strictEqual(exchange.read(w.state).calls.filter(c => c.tool === 'place_order').length, 1, 'never sent twice');
    // Once the broker lists it (by the customTag the gateway gave it), it is settled as placed: no longer pending.
    exchange.update(w.state, s => { s.hideOrders = false; });
    const third = await attempt(gw, 'place_order', entry);
    assert.ok(!third.ok);
    assert.deepStrictEqual(lastBlock(w).map(v => v.check).filter(c => c === 'order-pending'), [], JSON.stringify(lastBlock(w)));
    assert.ok(lastBlock(w).some(v => v.check === 'position-open'));
    assert.ok(exchange.read(w.state).orders[0].customTag, 'the gateway tagged it');
    const exit = await attempt(gw, 'place_order', { accountId: 7, contractId: 'MNQ', side: 'sell', type: 'market', size: 1, rationale: '[exit] flatten the unknown entry' });
    assert.ok(exit.ok, exit.error);
    assert.strictEqual(position(w), null);
  } finally {
    gw.close();
  }
});

test('mock trading: a short through its life: its stop moves only down, a partial close over it is refused, a gap up fills worse', async () => {
  const w = world('2026-10-07T14:30:00Z');
  exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'sell', type: 'market', size: 1, stopLossBracket: { ticks: 40 }, takeProfitBracket: { ticks: 80 } }, {});
  const stop = working(w).find(o => o.type === 4);
  assert.deepStrictEqual([position(w).type, stop.side, stop.stopPrice], [2, 0, 21510], 'short 1 @ 21500, buy stop 40 ticks above');
  assert.strictEqual(working(w).find(o => o.type === 1).limitPrice, 21480, 'target 80 ticks below');
  const gw = gatewayClient(w);
  try {
    assert.match((await attempt(gw, 'modify_order', { accountId: 7, orderId: stop.id, stopPrice: 21520 })).error, /modify-protection/);
    assert.ok((await attempt(gw, 'modify_order', { accountId: 7, orderId: stop.id, stopPrice: 21505 })).ok);
    assert.match((await attempt(gw, 'partial_close_position', { accountId: 7, contractId: 'MNQ', size: 2 })).error, /partial-close/);
    // A sell would add to the short: no exit.
    assert.match((await attempt(gw, 'place_order', { accountId: 7, contractId: 'MNQ', side: 'sell', type: 'market', size: 1, rationale: '[exit] flatten' })).error, /exposure/);
  } finally {
    gw.close();
  }
  exchange.setPrice(w.state, MNQ_ID, 21508);
  assert.strictEqual(position(w), null);
  const exit = exchange.read(w.state).fills.at(-1);
  assert.deepStrictEqual([exit.side, exit.price, exit.profitAndLoss], [0, 21508, -16], 'bought back 8 points higher: -$16 on MNQ');
  assert.deepStrictEqual(working(w), [], 'the target went with it (OCO)');
});

/** A round trip at the broker: long 1 at the market, closed `points` away (a loss when negative). */
function roundTrip(w, points) {
  const price = exchange.read(w.state).prices[MNQ_ID];
  exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'buy', type: 'market', size: 1 }, {});
  exchange.update(w.state, s => { s.prices[MNQ_ID] = price + points; });
  exchange.handle(w.state, 'close_position', { accountId: 7, contractId: MNQ_ID }, {});
  exchange.update(w.state, s => { s.prices[MNQ_ID] = price; });
}

const placed = w => exchange.read(w.state).calls.filter(c => c.tool === 'place_order').length;

/** A valid fx_break long on the fired bar (records and plan written), as an agent would send it. */
function fxEntry(sig, extra = {}) {
  const stop = sig.price - sig.ticks * 0.25;
  return {
    accountId: 7, contractId: 'MNQ', side: 'buy', type: 'market', size: 1, stopLossBracket: { ticks: sig.ticks, type: 'stop' },
    rationale: `setup:fx_break long trigger on the closed bar, stop ${stop.toFixed(2)}`, ...extra,
  };
}

test('mock trading: losses counted from the broker\'s own fills stop new entries (a losing streak, then the day\'s loss count); a winner resets the streak', async () => {
  const at = new Date(Date.parse(FIRED_BAR) + STEP + 20000).toISOString();
  // Three losing round trips this session: the journal knows nothing of them; the fills do.
  const w = world(at);
  const sig = signalOnFiredBar(w);
  for (let i = 0; i < 3; i += 1) roundTrip(w, -5);
  assert.deepStrictEqual(exchange.read(w.state).fills.filter(f => f.profitAndLoss !== null).map(f => f.profitAndLoss), [-10, -10, -10], '5 points on MNQ: -$10 each');
  const gw = gatewayClient(w);
  try {
    const before = placed(w);
    const r = await attempt(gw, 'place_order', fxEntry(sig));
    assert.ok(!r.ok);
    const checks = lastBlock(w).map(v => v.check);
    assert.ok(checks.includes('loss-streak') && checks.includes('daily-loss-count'), JSON.stringify(lastBlock(w)));
    assert.match(lastBlock(w).find(v => v.check === 'daily-loss-count').message, /3 losing closes this trading day \(from fills; limit 3\)/);
    assert.strictEqual(placed(w), before, 'never sent');
    // An exit still goes.
    exchange.handle(w.state, 'place_order', { accountId: 7, contractId: MNQ_ID, side: 'buy', type: 'market', size: 1 }, {});
    assert.ok((await attempt(gw, 'place_order', { accountId: 7, contractId: 'MNQ', side: 'sell', type: 'market', size: 1, rationale: '[exit] done for the day' })).ok);
  } finally {
    gw.close();
  }

  // The trading day starts at the 18:00 ET open, not at midnight. `at` is 00:12 ET Tuesday: the same three losses
  // at 15:00 ET Monday (Monday's day) don't count; at 19:00 ET Monday (Tuesday's day, the evening before) they do.
  const lossesAt = async iso => {
    const w3 = world(at);
    const sig3 = signalOnFiredBar(w3);
    exchange.update(w3.state, s => { s.nowMs = Date.parse(iso); });
    for (let i = 0; i < 3; i += 1) roundTrip(w3, -5);
    exchange.update(w3.state, s => { s.nowMs = Date.parse(at); });
    const gw3 = gatewayClient(w3);
    try {
      return { r: await attempt(gw3, 'place_order', fxEntry(sig3)), w: w3 };
    } finally {
      gw3.close();
    }
  };
  const before = await lossesAt('2026-04-27T19:00:00Z'); // Monday 15:00 ET
  assert.ok(before.r.ok, `losses on the previous trading day: ${before.r.error}`);
  const evening = await lossesAt('2026-04-27T23:00:00Z'); // Monday 19:00 ET
  assert.ok(!evening.r.ok, 'losses since the 18:00 ET open are today\'s');
  assert.ok(lastBlock(evening.w).some(v => v.check === 'daily-loss-count'), JSON.stringify(lastBlock(evening.w)));

  // Two losses, then a winner: no streak, under the day's limit: the same entry goes.
  const w2 = world(at);
  const sig2 = signalOnFiredBar(w2);
  roundTrip(w2, -5);
  roundTrip(w2, -5);
  roundTrip(w2, 8);
  const gw2 = gatewayClient(w2);
  try {
    const ok = await attempt(gw2, 'place_order', fxEntry(sig2));
    assert.ok(ok.ok, ok.error);
    assert.strictEqual(position(w2).size, 1);
  } finally {
    gw2.close();
  }
});

test('mock trading: a missing or malformed bracket and inconsistent prices are refused before the broker sees them; an [exit] can\'t carry a bracket', async () => {
  const at = new Date(Date.parse(FIRED_BAR) + STEP + 20000).toISOString();
  const w = world(at);
  const sig = signalOnFiredBar(w);
  const stop = sig.price - sig.ticks * 0.25;
  const gw = gatewayClient(w);
  try {
    const bad = [
      ['zero ticks', fxEntry(sig, { stopLossBracket: { ticks: 0, type: 'stop' } }), /stopLossBracket\.ticks must be a whole number of ticks above 0 \(got 0\)/],
      ['negative ticks', fxEntry(sig, { stopLossBracket: { ticks: -40, type: 'stop' } }), /stopLossBracket\.ticks must be a whole number/],
      ['a fraction of a tick', fxEntry(sig, { stopLossBracket: { ticks: 2.5, type: 'stop' } }), /stopLossBracket\.ticks must be a whole number/],
      ['a target bracket of 0', fxEntry(sig, { takeProfitBracket: { ticks: 0, type: 'limit' } }), /takeProfitBracket\.ticks must be a whole number/],
      ['target below the stop on a long', fxEntry(sig, { rationale: `setup:fx_break long trigger on the closed bar, stop ${(sig.price + 10).toFixed(2)}, target ${(sig.price - 10).toFixed(2)}` }),
        /a long needs the target above the stop/],
      ['a stop off the tick', fxEntry(sig, { rationale: `setup:fx_break long trigger on the closed bar, stop ${(stop + 0.1).toFixed(2)}` }), /stop .* is not on the 0\.25 tick/],
      ['a limit entry with its stop above it', fxEntry(sig, { type: 'limit', limitPrice: sig.price, rationale: `setup:fx_break long trigger on the closed bar, stop ${(sig.price + 5).toFixed(2)}` }),
        /the stop .* is on the wrong side of the buy entry/],
      ['brackets that don\'t span the stated stop and target', fxEntry(sig, {
        takeProfitBracket: { ticks: sig.ticks * 3, type: 'limit' },
        rationale: `setup:fx_break long trigger on the closed bar, stop ${stop.toFixed(2)}, target ${(sig.price + sig.ticks * 0.25).toFixed(2)}`,
      }), /the brackets span/],
    ];
    for (const [label, order, why] of bad) {
      const r = await attempt(gw, 'place_order', order);
      assert.ok(!r.ok, label);
      const v = lastBlock(w).find(x => x.check === 'order-consistency');
      assert.ok(v, `${label}: ${JSON.stringify(lastBlock(w))}`);
      assert.match(v.message, why, label);
    }
    // No bracket, the stop only in the rationale: no entry (every entry carries its stop as stopLossBracket).
    const unbracketed = await attempt(gw, 'place_order', fxEntry(sig, { stopLossBracket: undefined }));
    assert.ok(!unbracketed.ok);
    assert.ok(lastBlock(w).some(v => v.check === 'stop-defined' && /every entry carries its stop as stopLossBracket/.test(v.message)), JSON.stringify(lastBlock(w)));
    assert.strictEqual(placed(w), 0, 'none reached the broker');
    // The well-formed entry goes.
    const good = await attempt(gw, 'place_order', fxEntry(sig));
    assert.ok(good.ok, good.error);
    // An exit with a bracket would leave a working leg behind: refused. Without one it goes.
    const exitWithBracket = await attempt(gw, 'place_order', { accountId: 7, contractId: 'MNQ', side: 'sell', type: 'market', size: 1, stopLossBracket: { ticks: 40, type: 'stop' }, rationale: '[exit] flatten' });
    assert.ok(!exitWithBracket.ok);
    assert.ok(lastBlock(w).some(v => v.check === 'exposure' && /take no stopLossBracket\/takeProfitBracket/.test(v.message)), JSON.stringify(lastBlock(w)));
    assert.ok((await attempt(gw, 'place_order', { accountId: 7, contractId: 'MNQ', side: 'sell', type: 'market', size: 1, rationale: '[exit] flatten' })).ok);
    assert.strictEqual(position(w), null);
  } finally {
    gw.close();
  }
});

test('mock trading: a prop attempt\'s close is recorded at end of day once the account reads flat, at the broker\'s balance after the closing fill', async () => {
  const w = world('2026-10-07T19:30:00Z', { balance: 100000, dropCloses: 1 });
  prop.startAttempt(w.home, propAccount(), new Date('2026-10-07T13:00:00Z'));
  openLong(w);
  exchange.update(w.state, s => { s.prices[MNQ_ID] = 21495; }); // 5 points under the 21500 entry, above the 21490 stop
  const r = await runDay(w, { from: '2026-10-07T19:45:00Z', until: '2026-10-07T19:56:00Z', withProp: true });
  assert.strictEqual(position(w), null);
  const balance = exchange.read(w.state).balance;
  assert.strictEqual(balance, 100000 - 10 - 0.37 * 2, '-$10 on the trade, fees both sides');
  const rec = prop.readAttempt(w.home, PROP_ACCOUNT);
  assert.deepStrictEqual(rec.days.map(d => [d.day, d.balance]), [['2026-10-07', balance]]);
  // Recorded after the lost close was sent again and the account read flat, never before.
  const kinds = r.events.map(e => e.kind);
  assert.ok(!kinds.includes('close_record_failed'), 'never tried while a position was open');
  assert.ok(kinds.indexOf('close_recorded') > kinds.indexOf('flatten_verified') && kinds.indexOf('flatten_verified') > kinds.indexOf('flatten_unverified'), kinds.join(','));
});

test('mock trading: a close the runner can\'t record (the balance can\'t be read) is a missed close: the next day the prop attempt is blocked until it is recorded', async () => {
  const w = world('2026-10-07T19:30:00Z', { balance: 100000 });
  prop.startAttempt(w.home, propAccount(), new Date('2026-10-07T13:00:00Z'));
  // The day trades (a snapshot is taken), then the broker's balance goes unreadable through end of day.
  await runDay(w, { from: '2026-10-07T19:40:00Z', until: '2026-10-07T19:49:30Z', withProp: true });
  exchange.update(w.state, s => { s.failBalance = true; });
  const eod = await runDay(w, { from: '2026-10-07T19:49:30Z', until: '2026-10-07T20:10:00Z', withProp: true });
  assert.ok(eod.events.some(e => e.kind === 'close_record_failed'));
  assert.deepStrictEqual(prop.readAttempt(w.home, PROP_ACCOUNT).days, []);
  // The next morning the balance reads again: the runner's snapshot finds yesterday's close missing.
  exchange.update(w.state, s => { s.failBalance = false; });
  const at = '2026-10-08T13:45:00Z';
  await runDay(w, { from: '2026-10-08T13:40:00Z', until: at, withProp: true });
  const block = prop.combineBlock(w.home, PROP_ACCOUNT, new Date(at));
  assert.match(block || '', /the close of 2026-10-07 was never recorded/);
  // Recording it (combine.js record-day) clears the block.
  prop.recordEndOfDay(w.home, propAccount(), 100000, '2026-10-07');
  assert.doesNotMatch(prop.combineBlock(w.home, PROP_ACCOUNT, new Date(at)) || '', /never recorded/);
});

test('mock trading: a runner that crashed mid-day catches up the next morning: it flattens, reviews and records the missed day first, then trades the new one', async () => {
  const w = world('2026-10-07T14:00:00Z', { balance: 100000 });
  prop.startAttempt(w.home, propAccount(), new Date('2026-10-07T13:00:00Z'));
  openLong(w);
  // Day 1: the runner trades a few bars, then dies with the position open (no end of day).
  const day1 = await runDay(w, { from: '2026-10-07T14:00:30Z', until: '2026-10-07T14:15:00Z', withProp: true });
  assert.ok(day1.runs.some(x => x[0] === 'trade'), 'it traded');
  assert.ok(position(w), 'still open when it died');
  // The balance that day closed at (the open long's fees only), then the market falls 8 points overnight.
  const closeOfDay1 = exchange.read(w.state).balance;
  exchange.update(w.state, x => { x.prices[MNQ_ID] = 21492; });
  // Day 2, 08:00 ET: a new runner starts from the saved day state.
  const day2 = await runDay(w, { from: '2026-10-08T12:00:30Z', until: '2026-10-08T12:20:00Z', withProp: true });
  const first = day2.runs[0];
  assert.strictEqual(first[0], 'eod', JSON.stringify(day2.runs.map(x => x.slice(0, 2))));
  assert.match(first[2], /for the trading day ending 2026-10-07 \(a catch-up/);
  assert.strictEqual(position(w), null, 'flattened before anything else');
  const closes = exchange.read(w.state).calls.filter(c => c.tool === 'close_position');
  assert.ok(closes.length >= 1);
  // The missed day's close is its own balance: the overnight loss (-$16, fees) belongs to the day it was booked on.
  assert.deepStrictEqual(prop.readAttempt(w.home, PROP_ACCOUNT).days.map(d => [d.day, d.balance]), [['2026-10-07', closeOfDay1]]);
  assert.strictEqual(exchange.read(w.state).balance, Math.round((closeOfDay1 - 16 - 0.37) * 100) / 100, 'booked on day 2');
  assert.ok(day2.runs.some(x => x[0] === 'trade' && x[1] > first[1]), 'then the new day trades');

  // The same crash before a holiday: the catch-up still flattens; the holiday doesn't trade.
  const h = world('2026-11-25T14:00:00Z', { balance: 100000 });
  openLong(h);
  await runDay(h, { from: '2026-11-25T14:00:30Z', until: '2026-11-25T14:15:00Z' });
  const thanksgiving = await runDay(h, { from: '2026-11-26T14:00:30Z', until: '2026-11-26T14:20:00Z' });
  assert.strictEqual(thanksgiving.runs[0][0], 'eod');
  assert.match(thanksgiving.runs[0][2], /trading day ending 2026-11-25 \(a catch-up/);
  assert.deepStrictEqual(thanksgiving.runs.filter(x => x[0] === 'trade'), []);
  assert.strictEqual(position(h), null);
});

// ---- The runner's factual reviews (trading/runner-reviews.js), live (the wall clock): the runner's passes through the
// adapter, the real gateway and gate, the mock exchange. Each entry the runner sees end gets its review in code, so the
// next entry on the symbol passes the gate's review-before-next-entry with no review by the model.
const { readJournal } = require('../../scripts/lib/trading/journal');
const LR = require('../../scripts/lib/trading/lifecycle-runner');
const byRunner = w => readJournal(w.journal).filter(e => e.kind === 'review' && (e.tags || []).includes('by:runner'));
/** The runner wired as runner-wiring.js wires it: the journal, and fx_break's limits expiring as composed ones do. */
const reviewDeps = w => ({
  journalEntries: () => readJournal(w.journal),
  composed: {
    due: (orders, now) => LR.dueComposed({ entries: entryOrders(w.home), orders, composed: new Set(['fx_break']), now }),
    stamped: () => false, onlyComposed: () => false, unrecorded: () => [], forItem: () => [], byOrder: () => ({}),
  },
});
/** The next entry, through the gateway (the fired bar's records and the broker's bars put back): allowed, or refused. */
async function nextEntry(w) {
  const sig = signalOnFiredBar(w);
  const gw = gatewayClient(w);
  try {
    return await attempt(gw, 'place_order', fxEntry(sig));
  } finally {
    gw.close();
  }
}
/** An fx_break limit under the close, resting, its record's expiry a minute on (as the gateway stamps a composed one). */
async function restingLimit(w, sig, at) {
  const gw = gatewayClient(w);
  try {
    const r = await attempt(gw, 'place_order', fxEntry(sig, { type: 'limit', limitPrice: sig.price - 10, rationale: 'setup:fx_break long trigger on the closed bar, a limit under the close' }));
    assert.ok(r.ok, r.error);
  } finally {
    gw.close();
  }
  assert.strictEqual(working(w).filter(o => o.type === 1).length, 1, 'resting');
  const file = path.join(w.home, 'entry-orders.json');
  fs.writeFileSync(file, JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')).map(e => ({ ...e, composed: { record: 'r1', expiresAt: new Date(at.getTime() + 60000).toISOString() } }))));
  exchange.update(w.state, s => { delete s.bars; });
  return working(w).find(o => o.type === 1);
}

test('mock trading, runner reviews (live): a limit that never fills is cancelled at its record\'s expiry, the runner writes its nofill review, and the next entry passes the gate', async () => {
  const at = new Date(Date.parse(FIRED_BAR) + STEP + 20000);
  const w = world(at.toISOString());
  const sig = signalOnFiredBar(w);
  const limit = await restingLimit(w, sig, at);
  const refused = await nextEntry(w);
  exchange.update(w.state, s => { delete s.bars; });
  assert.ok(!refused.ok && lastBlock(w).some(v => v.check === 'review-before-next-entry'), 'still working: unreviewed');
  const r = await runDay(w, { from: new Date(at.getTime() + 1000).toISOString(), until: new Date(at.getTime() + 5 * 60000).toISOString(), deps: reviewDeps(w) });
  assert.deepStrictEqual(working(w).filter(o => o.type === 1), [], 'cancelled at its expiry');
  assert.ok(r.events.some(e => e.kind === 'composed_expired' && e.orderId === limit.id));
  assert.deepStrictEqual(byRunner(w).map(e => [e.orderId, e.contractId, e.tags]), [[limit.id, MNQ_ID, ['by:runner', 'result:nofill', 'setup:fx_break', 'MNQ']]]);
  const next = await nextEntry(w);
  assert.ok(next.ok, next.error);
  assert.strictEqual(position(w).size, 1);
});

test('mock trading, runner reviews (live): an entry stopped out gets the runner\'s loss review from the broker\'s fills (R on its planned stop), and the next entry passes the gate', async () => {
  const at = new Date(Date.parse(FIRED_BAR) + STEP + 20000);
  const w = world(at.toISOString());
  const t = await enterBos(w);
  exchange.update(w.state, s => { delete s.bars; });
  const r = await runDay(w, {
    from: new Date(at.getTime() + 1000).toISOString(), until: new Date(at.getTime() + 8 * 60000).toISOString(), deps: reviewDeps(w),
    // Through the stop by a point after two minutes: the broker's stop fills there.
    before: ms => { if (ms >= at.getTime() + 2 * 60000 && position(w)) exchange.setPrice(w.state, MNQ_ID, t.stop - 1); },
  });
  assert.strictEqual(position(w), null, 'stopped out');
  const [rev] = byRunner(w);
  assert.ok(rev, r.logs.join('\n'));
  // Net of its two fills' fees ($0.37 each on the mock exchange) over its risk ($2 a point on MNQ), as trade-review writes r:.
  const gross = Math.round((-(t.risk + 1) / t.risk) * 100) / 100;
  assert.deepStrictEqual(rev.tags.filter(x => !x.startsWith('trip-')), ['by:runner', 'result:loss', 'setup:fx_break', 'MNQ', `r:${Math.round((gross - 0.74 / (t.risk * 2)) * 100) / 100}`]);
  // Its trip for the trade feedback (trade-feedback.js): the broker's own stop leg closed it at the planned stop.
  const trip = require('../../scripts/lib/trading/trade-feedback').tripOf(rev);
  assert.deepStrictEqual([trip.side, trip.size, trip.risk, trip.exitReason], ['long', 1, t.risk, 'stop']);
  assert.ok(trip.closeMs > trip.openMs);
  assert.match(rev.text, /R net of fees on the planned \d+-tick stop/);
  assert.strictEqual(byRunner(w).length, 1, 'once, on every later bar too');
  const next = await nextEntry(w);
  assert.ok(next.ok, next.error);
});

test('mock trading, runner reviews (live): a journal_add that fails is logged and written on the next bar; the expiry cancel goes first, never held by it', async () => {
  const at = new Date(Date.parse(FIRED_BAR) + STEP + 20000);
  const w = world(at.toISOString());
  const sig = signalOnFiredBar(w);
  const limit = await restingLimit(w, sig, at);
  exchange.update(w.state, s => { s.failJournal = 1; });
  const r = await runDay(w, { from: new Date(at.getTime() + 1000).toISOString(), until: new Date(at.getTime() + 8 * 60000).toISOString(), deps: reviewDeps(w) });
  const fail = r.logs.findIndex(l => new RegExp(`^ERROR MNQ: could not write the review of entry ${limit.id} \\(.*\\); the next bar tries again$`).test(l));
  const wrote = r.logs.findIndex(l => new RegExp(`^INFO MNQ: wrote the runner's review of entry ${limit.id} \\(result:nofill\\)$`).test(l));
  assert.ok(fail !== -1 && wrote > fail, r.logs.join('\n'));
  const calls = exchange.read(w.state).calls;
  const cancel = calls.findIndex(c => c.tool === 'cancel_order' && c.args.orderId === limit.id);
  const firstTry = calls.findIndex(c => c.tool === 'journal_add');
  assert.ok(cancel !== -1 && cancel < firstTry, 'the cancel before the review\'s first try');
  assert.strictEqual(byRunner(w).length, 1);
  const next = await nextEntry(w);
  assert.ok(next.ok, next.error);
});

/**
 * P1 (coordinator 2026-11-18, item 4): an MTF entry arm end to end on the mock exchange, in a temp FTH_ROOT whose
 * config/runner.json selects arm A or arm B (its 1m execution record's candidate) (tests/helpers.js treeCopy), under a replay clock with a replay broker (the only place
 * an MTF arm runs): the briefing with the MTF record (tests/fixtures/mtf-entry.js: an aggressive ready LONG, its
 * structural stop 21528.75, 46 ticks under 21540.25), the real compose_check CLI records the MTF reads, the real
 * order_plan CLI turns the record into place_order arguments, the real gateway (the tree's) lets them through and stamps
 * the entry as an MTF one; then the runner holds it on today's exit (trail mode): +2R arms the lock, the stop rises, and
 * the trailed stop banks the profit. The stop is the printed structural stop all the way to the bracket.
 */
async function mtfChain(arm) {
  const { spawnSync } = require('child_process');
  const { treeCopy } = require('../helpers');
  const MF = require('../fixtures/mtf-entry');
  const LC = require('../fixtures/lifecycle');
  const { writeBriefing } = require('../../scripts/lib/trading/briefing');
  const { readRecords } = require('../../scripts/lib/trading/trade-lifecycle');
  const { composedExit } = require('../../scripts/lib/trading/strategies');
  const tree = treeCopy(tmpDir(), r => {
    const f = path.join(r, 'config', 'runner.json');
    const cfg = JSON.parse(fs.readFileSync(f, 'utf8'));
    cfg.mtfEntry = { ...cfg.mtfEntry, arm, exitMode: 'trail', minStage: 'established' };
    fs.writeFileSync(f, JSON.stringify(cfg, null, 2));
  });
  const at = new Date(Date.parse(LC.CLOSE) + 2000);
  const w = world(at.toISOString());
  // A replay: the broker is the replay one, the clock the replay's.
  const bf = path.join(w.home, 'brokers.json');
  const brokers = JSON.parse(fs.readFileSync(bf, 'utf8'));
  brokers.brokers.mock.replay = true;
  fs.writeFileSync(bf, JSON.stringify(brokers));
  // A replay's tick specs are the replay day's (as the translator records them on a replay broker).
  recordBrokerSpecs(w.home, { broker: 'mock', roots: ['MNQ', 'NQ', 'MES', 'ES'], day: '2026-10-07' });
  Object.assign(w.env, { MOCK_REPLAY: '1', FTH_REPLAY_NOW: at.toISOString(), FTH_STRATEGIES_DIRS: path.join(tree, 'strategies'), FTH_CYCLE_BARS: JSON.stringify({ MNQ: LC.BAR }) });
  fs.mkdirSync(path.join(w.home, 'mtf'), { recursive: true });
  fs.writeFileSync(path.join(w.home, 'mtf', 'MNQ.json'), JSON.stringify({ symbol: 'MNQ', asOf: LC.BAR, closedAt: LC.BAR, biases: { 240: -1, 60: 1, 15: 1 } }));
  // Arm B reads the 1m execution record (15m > 3m, 1m timing): the same candidate as its 1m trigger, fired since the
  // previous 3m close, its side the 1h structure's (tests/lib/composed-reads-mtf.test.js builds it the same way).
  const mode = MF.MODE(arm);
  const rec = MF.record({ mode });
  if (arm === 'B') {
    const ex = MF.record({ mode });
    ex.hierarchy = 'execution';
    ex.mode = require('../../scripts/lib/trading/mtf-entry').recordMode(mode, { execution: true });
    ex.windowStart = '2026-10-06T00:00:00.000Z';
    rec.execution = { record: ex, since: new Date(Date.parse(LC.CLOSE) - STEP).toISOString() };
  }
  writeBriefing(w.home, MF.briefing({ m3: { mtfStructure: rec } }));
  exchange.setPrice(w.state, MNQ_ID, 21540.25);
  // The agent's plan in the journal (the gate's plan-required), as an agent writes it before an entry.
  fs.appendFileSync(w.journal, `${JSON.stringify({ ts: at.toISOString(), kind: 'plan', contractId: 'MNQ', tags: ['setup:trade_lifecycle', 'MNQ'], text: 'MTF aggressive long, the structural stop 21528.75' })}\n`);
  const cli = (script, args) => spawnSync(process.execPath, [path.join(tree, 'scripts', script), ...args], { encoding: 'utf8', cwd: tree, env: { ...w.env, CLAUDE_PLUGIN_ROOT: tree } });
  // compose_check: the MTF reads, recorded OK with the candidate.
  const c = cli('compose-check.js', ['--symbol', 'MNQ', '--side', 'long', '--size', '1', '--reads', JSON.stringify(MF.READS)]);
  const cr = readRecords(w.home, 'MNQ').at(-1);
  assert.ok(cr && cr.ok, c.stdout + c.stderr);
  assert.deepStrictEqual([cr.mtf.model, cr.mtf.hierarchy, cr.mtf.trigger.frame, cr.mtf.stop, cr.plan.stop.price, cr.plan.stop.ticks], ['aggressive', arm === 'B' ? 'execution' : 'intraday', arm === 'B' ? '1m' : '3m', 21528.75, 21528.75, 46]);
  // order_plan: the record's order (the structural stop's 46 ticks).
  const barsFile = path.join(w.home, 'MNQ-3m.json');
  fs.writeFileSync(barsFile, JSON.stringify([{ t: LC.BAR, o: 21530, h: 21541, l: 21529, c: 21540.25, v: 500 }]));
  const p = cli('strategies.js', ['plan', barsFile, '--symbol', 'MNQ', '--strategy', 'trade_lifecycle', '--side', 'long', '--account-id', '7']);
  const plan = JSON.parse(p.stdout.slice(p.stdout.indexOf('{')));
  const args = plan.args || plan.placeOrder || plan;
  assert.strictEqual(args.stopLossBracket.ticks, 46, p.stdout + p.stderr);
  // The gateway (the tree's): the MTF entry goes, its stamp says MTF.
  const gw = createMcpClient({ command: process.execPath, args: [path.join(tree, 'scripts', 'mcp-gateway.js')], env: { ...w.env, CLAUDE_PLUGIN_ROOT: tree }, cwd: tree, timeoutMs: 20000 });
  try {
    const placed = await attempt(gw, 'place_order', { ...args, accountId: 7 });
    assert.ok(placed.ok, placed.error);
  } finally {
    gw.close();
  }
  assert.deepStrictEqual([position(w).type, position(w).size], [1, 1]);
  const stopLeg = working(w).find(o => o.type === 4);
  assert.strictEqual(stopLeg.stopPrice, 21528.75, 'the bracket stop is the printed structural stop');
  const stamped = entryOrders(w.home).at(-1);
  assert.ok(stamped && stamped.composed && stamped.composed.mtf, JSON.stringify(stamped));
  assert.deepStrictEqual([stamped.composed.mtf.model, stamped.composed.mtf.hierarchy, stamped.composed.stop], ['aggressive', arm === 'B' ? 'execution' : 'intraday', 21528.75]);
  // The selection scorecard reads this order as the gateway wrote it: a take, joined to the candidate the cycle printed on
  // the bar the gate judged (selection-run.js ordersFrom, candidateRows; REVIEW-3 major 4).
  const RUN = require('../../scripts/lib/replay/selection-run');
  // The gate stamps the cycle bar's open (LC.BAR); the cycle's pick carries the briefing's time, the bar's close (LC.CLOSE).
  assert.strictEqual(stamped.composed.mtf.bar, LC.BAR);
  const orders = RUN.ordersFrom(entryOrders(w.home), STEP);
  assert.deepStrictEqual(orders.map(o => [o.side, o.model, o.bar, o.stop]), [['long', 'aggressive', new Date(LC.CLOSE).toISOString(), 21528.75]], JSON.stringify(stamped.composed.mtf));
  const pickAt = RUN.barOf({ prompt: `--- bar_briefing {"symbol":"MNQ"} as of ${new Date(LC.CLOSE).toISOString()} ---` }, STEP);
  const rows = RUN.candidateRows([{ at: pickAt, side: 'long', model: 'aggressive', trigger: 'the trigger', stop: 21528.75, decision: 'ENTER' }], orders, () => null);
  assert.deepStrictEqual([rows[0].state, rows[0].at, RUN.orphanOrders(orders, rows).length], ['took', pickAt, 0]);
  // The runner (today's exit, trail mode): up past 2R (21563.25) arms the lock; then back to the trailed stop.
  exchange.update(w.state, s => { delete s.bars; });
  const fill = position(w).averagePrice;
  const risk = fill - 21528.75;
  const r = await runDay(w, {
    from: new Date(at.getTime() + 1000).toISOString(), until: new Date(at.getTime() + 24 * 60000).toISOString(),
    // As runner-wiring.js wires a composed trade's exit: its policy's (evaluator.js composedExit), from the tree's strategies.
    deps: { exitPlanOf: s => composedExit(s, loadStrategies(tree, w.env).strategies).plan, strategyNamed: name => loadStrategies(tree, w.env).strategies.find(x => x.name === name && x.valid) || null },
    before: ms => {
      if (ms >= at.getTime() + 4 * 60000 && ms < at.getTime() + 14 * 60000) exchange.setPrice(w.state, MNQ_ID, fill + 3.5 * risk);
      if (ms >= at.getTime() + 14 * 60000 && position(w)) exchange.setPrice(w.state, MNQ_ID, working(w).find(o => o.type === 4).stopPrice - 0.25);
    },
  });
  const moves = exchange.read(w.state).calls.filter(x => x.tool === 'modify_order');
  assert.ok(moves.length >= 1, `the runner moved the stop: ${r.logs.filter(l => /ERROR/.test(l)).join(' | ')}`);
  assert.ok(moves.every(m => m.args.stopPrice > 21528.75), 'only ever toward the market');
  assert.ok(moves.some(m => m.args.stopPrice >= fill + 0.5 * risk), 'the lock: the stop at +0.5R or better after +2R');
  assert.strictEqual(position(w), null, 'out on the trailed stop');
  const exit = exchange.read(w.state).fills.at(-1);
  assert.ok(exit.price >= fill + 0.5 * risk && exit.profitAndLoss > 0, `banked (exit ${exit.price}, entry ${fill}, 1R ${risk})`);
  assert.ok(r.events.some(e => e.kind === 'position_managed' && e.setup === 'trade_lifecycle'), JSON.stringify(r.events.map(e => e.kind)));
}

test('mock trading, MTF arm A (replay): compose_check, order_plan and the gateway carry the MTF entry with its structural stop; the gate stamps it; the runner locks and trails it', { timeout: 240000 }, () => mtfChain('A'));
test('mock trading, MTF arm B (replay): the 1m execution record\'s candidate reaches the gateway the same way (stamped, the structural stop, the lock and the trail)', { timeout: 240000 }, () => mtfChain('B'));

/**
 * Armed entries end to end (docs/EXPERT-READS.md step 3): the composed order tagged fth-arm:confirm-stop goes through the
 * real gateway (every entry check), is recorded as its authorization and never reaches the broker; the runner's armed
 * pass places the plain stop-entry at the push through the same gateway (the gate checks it against the authorization);
 * the exchange fills it on the turn with its bracket attached; the fill is counted and nothing closes it at market. Arm A
 * (armedEntries off): the arm is refused and nothing is sent. Shadow: every step, no order.
 */
function armedWorld(mode, { arm = null, flowConfirm = false } = {}) {
  const LC = require('../fixtures/lifecycle');
  const LE = require('../../scripts/lib/trading/late-entry');
  const at = '2026-10-07T14:00:02.000Z';
  const w = world(at);
  const reads = [...LC.READS.slice(0, 2), { step: 'location', skill: 'levels-and-reactions', read: 'at prior VAH', why: 'the bar traded at the prior VAH' }, ...LC.READS.slice(2)];
  LC.writeScenario(w.home, { reads, ...(arm ? { arm } : {}) });
  if (!arm) fs.appendFileSync(w.journal, `${JSON.stringify({ ts: '2026-10-07T13:59:30.000Z', kind: 'plan', contractId: 'MNQ', tags: ['setup:trade_lifecycle', 'MNQ'], text: 'plan' })}\n`);
  fs.mkdirSync(path.join(w.home, 'mtf'), { recursive: true });
  fs.writeFileSync(path.join(w.home, 'mtf', 'MNQ.json'), JSON.stringify({ symbol: 'MNQ', asOf: LC.BAR, closedAt: LC.BAR, biases: { 240: 1, 60: 1, 15: 1 } }));
  // Price approaching the prior VAH (21530.13) from above: 19 ticks off it, within reach.
  LE.recordPrice(w.home, 'MNQ', { price: 21535, closedAt: '2026-10-07T14:00:00Z', minutes: 1, source: 'runner-entry' });
  exchange.update(w.state, s => { s.prices[MNQ_ID] = 21535; });
  w.env = { ...w.env, FTH_STRATEGIES_DIRS: path.join(ROOT, 'strategies'), FTH_CYCLE_BARS: JSON.stringify({ MNQ: LC.BAR }), ...(mode ? { FTH_ARMED_ENTRIES: mode } : {}), ...(flowConfirm ? { FTH_ARMED_FLOW_CONFIRM: '1' } : {}) };
  return { w, LC, LE };
}

test('mock trading, armed entries arm B (on, price confirms): armed through the gateway, placed at the push as a plain stop with its bracket, filled on the turn, never closed at market', async () => {
  const AR = require('../../scripts/lib/trading/armed-runner');
  const AS = require('../../scripts/lib/trading/armed-store');
  const { w, LC, LE } = armedWorld('1');
  const gw = gatewayClient(w);
  let runner = null;
  try {
    await gw.call('search_contracts', { searchText: 'MNQ' });
    await gw.call('get_server_config', {});
    // 1. The arm: every entry check ran; recorded, not sent.
    const armed = await attempt(gw, 'place_order', LC.order({ accountId: 7, customTag: 'fth-arm:confirm-stop' }));
    assert.ok(armed.ok, armed.error);
    const reply = armed.result;
    assert.deepStrictEqual([reply.armed, reply.kind, reply.level, reply.stop], [true, 'confirm-stop', 21530.13, 21512.5]);
    assert.ok(!exchange.read(w.state).calls.some(c => c.tool === 'place_order'), 'the arm never reaches the broker');
    // 2. The push into the zone (low 21529.75), price 21530.25: the runner's pass places the stop-entry through the gateway.
    const bars = [{ t: '2026-10-07T14:01:00.000Z', o: 21535, h: 21536, l: 21532, c: 21533 }, { t: '2026-10-07T14:02:00.000Z', o: 21533, h: 21533.5, l: 21529.75, c: 21530.25 }];
    LE.recordPrice(w.home, 'MNQ', { price: 21530.25, closedAt: '2026-10-07T14:00:01Z', minutes: 1, source: 'runner-entry' });
    exchange.update(w.state, s => { s.prices[MNQ_ID] = 21530.25; });
    // A role's gateway naming the authorization is refused; the runner's own gateway (FTH_RUNNER_GATEWAY) places it.
    const role = await AR.armedPass({ home: w.home, client: { placeArmed: (_a, args) => gw.call('place_order', args) }, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars }, orders: [], positions: [], now: new Date('2026-10-07T14:02:30Z'), tick: 0.25 });
    assert.match(role.why, /an armed placement is the runner's alone/);
    assert.ok(!exchange.read(w.state).calls.some(c => c.tool === 'place_order'));
    runner = gatewayClient({ ...w, env: { ...w.env, FTH_RUNNER_GATEWAY: '1' } });
    const client = { placeArmed: (_a, args) => runner.call('place_order', args), cancelOrder: (_a, id) => runner.call('cancel_order', { accountId: 7, orderId: id }) };
    const pass = (positions = [], orders = working(w)) => AR.armedPass({ home: w.home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars }, orders: orders.map(o => ({ ...o })), positions, now: new Date('2026-10-07T14:02:30Z'), tick: 0.25 });
    const placed = await pass();
    assert.strictEqual(placed.action, 'place', JSON.stringify(placed));
    const sent = exchange.read(w.state).calls.filter(c => c.tool === 'place_order');
    assert.strictEqual(sent.length, 1);
    assert.deepStrictEqual([sent[0].args.type, sent[0].args.stopPrice, sent[0].args.stopLossBracket.ticks, 'trailPrice' in sent[0].args], ['stop', 21531.75, 77, false]);
    const entryOrder = working(w).find(o => o.type === 4 && o.side === 0);
    assert.ok(entryOrder, 'the stop-entry rests at the broker');
    // 3. A second pass: never a second order, never moved.
    await pass();
    assert.strictEqual(exchange.read(w.state).calls.filter(c => c.tool === 'place_order' || c.tool === 'modify_order').length, 1);
    // 4. The turn: price trades up through the trigger; filled with its bracket stop and target working.
    exchange.setPrice(w.state, MNQ_ID, 21532);
    const pos = position(w);
    assert.deepStrictEqual([pos.type, pos.size], [1, 1]);
    const legs = working(w);
    assert.ok(legs.some(o => o.type === 4 && o.side === 1), 'its bracket stop');
    assert.ok(legs.some(o => o.type === 1 && o.side === 1), 'its bracket target');
    // 5. The fill counted; nothing closes it at market.
    // The runner reads the account through the translator: standard contract names.
    const filled = await pass([{ ...pos, contractId: 'MNQ' }], legs.map(o => ({ ...o, contractId: 'MNQ' })));
    assert.strictEqual(filled.action, 'filled');
    assert.ok(!exchange.read(w.state).calls.some(c => c.tool === 'close_position' || (c.tool === 'place_order' && c.args.type === 'market')));
    assert.strictEqual(AS.summary(w.home, { now: new Date('2026-10-07T14:03:00Z') }).filled, 1);
  } finally {
    gw.close();
    if (runner) runner.close();
  }
});

test('mock trading, armed entries arm A (off) refuses the arm and sends nothing; shadow arms and decides but sends nothing', async () => {
  const AR = require('../../scripts/lib/trading/armed-runner');
  const off = armedWorld(null);
  const gwOff = gatewayClient(off.w);
  try {
    await gwOff.call('search_contracts', { searchText: 'MNQ' });
    await gwOff.call('get_server_config', {});
    const r = await attempt(gwOff, 'place_order', off.LC.order({ accountId: 7, customTag: 'fth-arm:confirm-stop' }));
    assert.ok(!r.ok && /\[armed\] Armed entries are off/.test(r.error), r.error);
    assert.ok(!exchange.read(off.w.state).calls.some(c => c.tool === 'place_order'));
  } finally {
    gwOff.close();
  }
  const sh = armedWorld('shadow');
  const gw = gatewayClient(sh.w);
  try {
    await gw.call('search_contracts', { searchText: 'MNQ' });
    await gw.call('get_server_config', {});
    assert.ok((await attempt(gw, 'place_order', sh.LC.order({ accountId: 7, customTag: 'fth-arm:confirm-stop' }))).ok);
    sh.LE.recordPrice(sh.w.home, 'MNQ', { price: 21530.25, closedAt: '2026-10-07T14:00:01Z', minutes: 1, source: 'runner-entry' });
    const bars = [{ t: '2026-10-07T14:01:00.000Z', o: 21535, h: 21536, l: 21532, c: 21533 }, { t: '2026-10-07T14:02:00.000Z', o: 21533, h: 21533.5, l: 21529.75, c: 21530.25 }];
    const runner = gatewayClient({ ...sh.w, env: { ...sh.w.env, FTH_RUNNER_GATEWAY: '1' } });
    const client = { placeArmed: async (_a, args) => { try { return await runner.call('place_order', args); } finally { runner.close(); } }, cancelOrder: async () => {} };
    const r = await AR.armedPass({ home: sh.w.home, client, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars }, orders: [], positions: [], now: new Date('2026-10-07T14:02:30Z'), tick: 0.25 });
    assert.deepStrictEqual([r.action, r.order.type, r.order.stopPrice], ['shadow', 'stop', 21531.75], 'the same decision as arm B');
    assert.ok(!exchange.read(sh.w.state).calls.some(c => c.tool === 'place_order'), 'shadow sends nothing');
  } finally {
    gw.close();
  }
});

/**
 * The runner's `planned` entry arms a plan end to end (docs/EXPERT-READS.md step 3): the model's compose record carries
 * the arm (compose_check's `arm`), the runner's entry (runner-entry.js runEntry) builds the order with order_plan's own
 * path (the tag and terms from the record, never added by hand), phase 2 approves, the trade-executor sends exactly those
 * arguments through the real gateway: every entry check runs, the authorization is recorded and nothing reaches the
 * broker; the entry's outcome is `armed`. Then the runner's watcher places the stop-entry at the push and the turn fills it.
 */
async function runnerArmedEntry({ arm, flowConfirm = false, beforePlace = null, flowClient = null, levelDocs = null }) {
  const E = require('../../scripts/lib/runner-entry');
  const AR = require('../../scripts/lib/trading/armed-runner');
  const AS = require('../../scripts/lib/trading/armed-store');
  const { workflowNamed } = require('../../scripts/lib/orchestrate/workflows');
  const { readRecords } = require('../../scripts/lib/trading/trade-lifecycle');
  const { w, LC, LE } = armedWorld('1', { arm, flowConfirm });
  // Arm C: the broker's level words as the runner keeps them (level-tape.js): the gateway reads the described keys at the arm.
  if (levelDocs) require('../../scripts/lib/trading/level-tape').writeLevelDocs(w.home, levelDocs);
  const gw = gatewayClient(w);
  let runner = null;
  const sent = [];
  try {
    await gw.call('search_contracts', { searchText: 'MNQ' });
    await gw.call('get_server_config', {});
    const runRole = async (role, request) => {
      if (/^Phase 2, plan check/.test(request)) return { ok: true, timedOut: false, text: 'Phase 2.\nVERDICT: APPROVE - size 1, risk $55.50\nFACTS: trend long allowed', tools: ['harness_order_plan'], lookups: [], output: '' };
      // The trade-executor: exactly the arguments it was given, through the gateway.
      const args = JSON.parse(/The place_order arguments from the harness tool order_plan, built by the runner from this bar's compose record: (\{.*?\})\. Send them as given/s.exec(request)[1]);
      sent.push(args);
      const r = await attempt(gw, 'place_order', args);
      return { ok: true, timedOut: false, text: r.ok ? `EXECUTED\narmed, not sent: ${JSON.stringify(r.result)}` : `BLOCKED\n${r.error}`, tools: ['broker_place_order'], lookups: [], output: '' };
    };
    const client = {
      journalAdd: async e => { const line = { ts: '2026-10-07T14:00:02.000Z', ...e }; fs.appendFileSync(w.journal, `${JSON.stringify(line)}\n`); return line; },
      accountState: async () => ({ positions: [], orders: [] }),
      closedBars: async () => [{ t: '2026-10-07T13:59:00.000Z', o: 21536, h: 21537, l: 21534.5, c: 21535, v: 10 }],
    };
    const deps = {
      workflow: workflowNamed(ROOT, 'entry'), runRole, client, home: w.home, cfg: { timeframe: 3, harness: 'opencode' }, root: ROOT, env: w.env,
      log: () => {}, perRoleMs: 60000, now: () => new Date('2026-10-07T14:00:02.000Z'), childEnv: (_cfg, _root, env) => ({ ...env }), lookups: {},
    };
    const cycle = {
      result: 'CYCLE RESULT: planned - trade_lifecycle long 1', output: '', headEnv: { FTH_CYCLE_TRANSCRIPT: path.join(w.home, 'logs', 'head.jsonl') }, symbol: 'MNQ', contractId: 'MNQ', bar: LC.BAR,
      bars: path.join(w.home, 'MNQ-3m.json'), at: '2026-10-07T14:00:02.000Z', accountId: 7, context: { symbols: [{ symbol: 'MNQ', bar: { t: LC.BAR } }], entry: true },
      rolesFile: path.join(w.home, 'logs', 'cycle-roles.jsonl'), reports: [{ role: 'risk-manager', text: '## Risk state: account 7' }], budgetMs: 600000,
    };
    fs.writeFileSync(cycle.bars, JSON.stringify([{ t: LC.BAR, o: 21530, h: 21541, l: 21529, c: 21540.25, v: 500 }]));
    const r = await E.runEntry(deps, cycle);
    // 1. The order the executor sent: order_plan's, tagged from the record, with its terms; recorded, never at the broker.
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].customTag, `fth-arm:${arm.kind}`);
    assert.deepStrictEqual([r.entry.outcome, /^CYCLE RESULT: executed - .*: armed confirm-stop at 21530\.13, not sent/.test(r.result)], ['armed', true], JSON.stringify(r));
    assert.ok(!exchange.read(w.state).calls.some(c => c.tool === 'place_order'), 'the arm never reaches the broker');
    const auth = AS.live(w.home, { account: 7, root: 'MNQ', now: new Date('2026-10-07T14:00:30Z') });
    assert.deepStrictEqual([auth.kind, auth.level.price, auth.stop, auth.invalidation, auth.expiresAt, auth.record], ['confirm-stop', 21530.13, 21512.5, arm.invalidation, new Date(Date.parse(auth.at) + arm.expiresInMin * 60000).toISOString(), readRecords(w.home, 'MNQ').at(-1).id]);
    // 2. The push into the zone: the runner's watcher places the stop-entry through its own gateway.
    const bars = [{ t: '2026-10-07T14:01:00.000Z', o: 21535, h: 21536, l: 21532, c: 21533 }, { t: '2026-10-07T14:02:00.000Z', o: 21533, h: 21533.5, l: 21529.75, c: 21530.25 }];
    LE.recordPrice(w.home, 'MNQ', { price: 21530.25, closedAt: '2026-10-07T14:00:01Z', minutes: 1, source: 'runner-entry' });
    exchange.update(w.state, x => { x.prices[MNQ_ID] = 21530.25; });
    runner = gatewayClient({ ...w, env: { ...w.env, FTH_RUNNER_GATEWAY: '1' } });
    const client2 = { placeArmed: (_a, args) => runner.call('place_order', args), cancelOrder: (_a, id) => runner.call('cancel_order', { accountId: 7, orderId: id }), ...(flowClient || {}) };
    const pass = (positions = [], orders = working(w), extra = {}) => AR.armedPass({ home: w.home, client: client2, account: 7, item: { symbol: 'MNQ', contractId: 'MNQ', bars }, orders: orders.map(o => ({ ...o })), positions, now: new Date('2026-10-07T14:02:30Z'), tick: 0.25, ...extra });
    const extra = {};
    // A step before the placement pass (arm C: a pass on which the flow condition does not hold yet).
    if (beforePlace) await beforePlace(() => pass([], working(w)), w);
    const placed = await pass([], working(w), extra);
    assert.strictEqual(placed.action, 'place', JSON.stringify(placed));
    const orders = exchange.read(w.state).calls.filter(c => c.tool === 'place_order');
    assert.strictEqual(orders.length, 1);
    assert.deepStrictEqual([orders[0].args.type, orders[0].args.stopPrice, 'flowCondition' in orders[0].args, 'customTag' in orders[0].args && orders[0].args.customTag.startsWith('fth-arm:')], ['stop', 21531.75, false, false]);
    // 3. The turn fills it with its bracket; counted, never closed at market.
    exchange.setPrice(w.state, MNQ_ID, 21532);
    const pos = position(w);
    assert.deepStrictEqual([pos.type, pos.size], [1, 1]);
    const legs = working(w);
    const filled = await pass([{ ...pos, contractId: 'MNQ' }], legs.map(o => ({ ...o, contractId: 'MNQ' })), extra);
    assert.strictEqual(filled.action, 'filled');
    assert.ok(!exchange.read(w.state).calls.some(c => c.tool === 'close_position' || (c.tool === 'place_order' && c.args.type === 'market')));
    assert.strictEqual(AS.summary(w.home, { now: new Date('2026-10-07T14:03:00Z') }).filled, 1);
    return { w, auth };
  } finally {
    gw.close();
    if (runner) runner.close();
  }
}

test('mock trading, the runner\'s planned entry arms the compose record\'s plan (arm B): order_plan tags it, the gate checks it, the gateway authorizes it, the watcher places it at the push, the turn fills it', async () => {
  await runnerArmedEntry({ arm: { kind: 'confirm-stop', invalidation: 21512.75, expiresInMin: 20 } });
});

test('mock trading, the runner\'s planned entry arms the compose record\'s plan (arm C, flowConfirm on): the flow condition rides from the record through order_plan and the gate to the authorization; the watcher places only once the broker\'s at-level values (a stubbed reply) meet it', async () => {
  const levelDocs = { aggressiveBuyRatio: { meaning: 'the share of the at-level volume bought at the ask' } };
  const flowCondition = [{ field: 'aggressiveBuyRatio', op: '>=', value: 0.6 }];
  const reads = [];
  let value = 0.4;
  const flowClient = {
    levelDocs,
    levelFlow: async (contractId, args) => {
      reads.push([contractId, args]);
      return { complete: true, since: args.since, asOf: '2026-10-07T14:02:00.000Z', levels: [{ price: args.prices[0], levelPrice: args.prices[0], aggressiveBuyRatio: value }] };
    },
  };
  const { auth } = await runnerArmedEntry({
    arm: { kind: 'confirm-stop', invalidation: 21512.75, expiresInMin: 20, flowCondition }, flowConfirm: true, levelDocs, flowClient,
    beforePlace: async (pass, w) => {
      // The push is in the zone but the broker's value (0.4) is under the condition (0.6): nothing placed.
      const r = await pass();
      assert.strictEqual(r, null, JSON.stringify(r));
      assert.ok(!exchange.read(w.state).calls.some(c => c.tool === 'place_order'));
      value = 0.7;
    },
  });
  assert.deepStrictEqual(auth.flowCondition, flowCondition, 'the authorization carries the record\'s flow condition');
  assert.ok(reads.length >= 2 && reads.every(([c, a]) => c === 'MNQ' && a.prices[0] === 21530.13 && a.since === auth.at), JSON.stringify(reads));
});
