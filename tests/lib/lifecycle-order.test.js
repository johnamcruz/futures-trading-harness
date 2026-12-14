'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { composedOrder, attemptPolicy } = require('../../scripts/lib/trading/lifecycle-order');
const { latestVerdict, readVerdicts } = require('../../scripts/lib/trading/prop-state');
const { trendHome } = require('../helpers');
const LC = require('../fixtures/lifecycle');
const P = require('../fixtures/lifecycle-prop');

const SPEC = r => (/^(M?NQ)$/.test(r) ? { tickSize: 0.25, tickValue: r === 'NQ' ? 5 : 0.5 } : null);
const order = (home, o = {}) => composedOrder({ home, root: 'MNQ', side: 'long', now: P.NOW, cycleBars: { MNQ: LC.BAR }, strategy: o.strategy || P.SHIPPED, strategies: o.strategies || [P.SHIPPED], accounts: [P.MINI], specOf: SPEC, accountId: 7, selected: ['MNQ'], ...o });

test('order_plan, composed: the record\'s limit, brackets and stated size; the dollar cap is the ceiling outside an attempt', () => {
  const home = trendHome();
  LC.writeScenario(home);
  const r = order(home);
  assert.deepStrictEqual(r.args, {
    accountId: 7, contractId: 'MNQ', side: 'buy', type: 'limit', size: 1, limitPrice: 21540.25, stopLossBracket: { ticks: 111, type: 'stop' }, takeProfitBracket: { ticks: 231, type: 'limit' },
    rationale: `setup:trade_lifecycle long limit 21540.25 (the record's entry price), stop 21512.50 (111 ticks, one beyond 21512.75), target 21598.00 (231 ticks, 2.08R), 1 MNQ risks $55.50, record ${r.plan.record}`,
  });
  assert.strictEqual(r.policy, null);
  assert.match(r.line, /size 1: yours, at or under the cap 5 \(trade_lifecycle's risk.max_risk_usd \$300.00 at \$55.50 a contract\)/);
  // The model stated 5 ($277.50): goes; 6 ($333.00) is over the $300 cap: refused, never cut.
  const five = trendHome();
  LC.writeScenario(five, { size: 5 });
  assert.strictEqual(order(five).args.size, 5);
  const six = trendHome();
  LC.writeScenario(six, { size: 6 });
  assert.throws(() => order(six), /\[composed-reads\] .*size 6 risks \$333, over the strategy's risk.max_risk_usd \$300 \(at most 5 at this stop\)/);
});

test('order_plan, composed: a cut (`size`, the runner\'s entry: phase 2 approved fewer) orders exactly it at the record\'s brackets, the risk for it; over the record\'s, or not a whole size, refused', () => {
  const home = trendHome();
  LC.writeScenario(home, { size: 5 });
  const r = order(home, { size: 2 });
  assert.deepStrictEqual([r.args.size, r.args.stopLossBracket.ticks, r.args.takeProfitBracket.ticks, r.args.limitPrice, r.plan.size, r.plan.recordSize, r.plan.riskUsd], [2, 111, 231, 21540.25, 2, 5, 111]);
  assert.match(r.args.rationale, /, 2 MNQ risks \$111\.00, record /);
  assert.match(r.line, /size 2: phase 2 cut the record's 5 \(yours 5, at or under the cap 5:/);
  // The record's own size, or none given: no cut.
  for (const size of [5, undefined, null]) assert.deepStrictEqual([order(home, { size }).args.size, 'recordSize' in order(home, { size }).plan], [5, false], String(size));
  for (const size of [6, 0, -1, 1.5, '2']) assert.throws(() => order(home, { size }), /a cut is a whole size from 1 to the record's 5; no order/, String(size));
});

test('order_plan, composed: refused without a cycle bar, a record for the side, or reads that stand now', () => {
  const home = trendHome();
  LC.writeScenario(home);
  assert.throws(() => order(home, { cycleBars: {} }), /no cycle bar for MNQ/);
  assert.throws(() => order(home, { side: 'short' }), /no compose record for the MNQ short/);
  const bad = trendHome();
  LC.writeScenario(bad, { reads: LC.READS.map(x => (x.step === 'bias' ? { ...x, read: '1h down' } : x)) });
  assert.throws(() => order(bad), /the order gate would refuse it: \[composed-reads\] .*false by the briefing: "1h down"/);
  const none = trendHome();
  LC.writeScenario(none, { size: 0 });
  assert.throws(() => order(none), /states no size/);
});

test('order_plan, composed, in an attempt: the policy sizes the record once (its verdict, record id); the order is the translated size, under the policy\'s tag', () => {
  const { home, rec } = P.propHome({ size: 5 });
  const strategies = P.registry();
  const r = order(home, { strategy: P.LC_DOC, strategies });
  assert.strictEqual(r.policy.name, 'prop_portfolio');
  assert.deepStrictEqual([r.verdict.action, r.verdict.maxSize, r.verdict.stopTicks, r.verdict.record, r.verdict.component, r.verdict.bar], ['full', 7, 111, rec.id, 'trade_lifecycle', LC.BAR]);
  assert.match(r.args.rationale, /^setup:prop_portfolio long trade_lifecycle limit 21540.25/);
  assert.strictEqual(r.args.size, 5);
  // Planned again: the same verdict, not a second one.
  order(home, { strategy: P.LC_DOC, strategies });
  assert.strictEqual(readVerdicts(home).length, 1);
  // The size is the translation's (prop/size-translate.js): the lower of the $300 cap (5) and the verdict and the budget:
  // a $1,000 cushion's $200 budget sizes 3 ($56.74 each). The record's 4 is a suggestion: the order is 3.
  const over = P.propHome({ size: 4, account: P.THIN });
  const three = order(over.home, { strategy: P.LC_DOC, strategies, accounts: [P.THIN] });
  assert.deepStrictEqual([three.args.size, three.plan.suggestedSize, three.plan.translatedSize], [3, 4, 3]);
  assert.match(three.line, /size 3: the rulebook's size at this stop: 3 MNQ \(the ceiling's 3, the size budget's 3\); the record suggested 4/);
  assert.strictEqual(latestVerdict(over.home, 'prop_portfolio', 'MNQ').record, over.rec.id);
  assert.strictEqual(order(P.propHome({ size: 3, account: P.THIN }).home, { strategy: P.LC_DOC, strategies, accounts: [P.THIN] }).args.size, 3);
  // A suggestion over the cap (6, $333.00; 20) is never refused in an attempt: it translates to the cap's 5.
  for (const size of [6, 20]) assert.deepStrictEqual([order(P.propHome({ size }).home, { strategy: P.LC_DOC, strategies }).args.size], [5], String(size));
  // Outside an attempt the record's 6 over the cap is refused, as before.
  const free = trendHome();
  LC.writeScenario(free, { size: 6 });
  assert.throws(() => order(free), /size 6 risks \$333, over the strategy's risk.max_risk_usd \$300/);
  // A verdict on another contract than the record's: refused.
  const nq = P.propHome({ size: 1 });
  require('../../scripts/lib/trading/prop-state').appendVerdict(nq.home, { ...order(nq.home, { strategy: P.LC_DOC, strategies }).verdict, contract: 'NQ' });
  assert.throws(() => order(nq.home, { strategy: P.LC_DOC, strategies }), /ceiling trades NQ, not MNQ: a size is a number of its own contract; no order/);
  // An attempt runs but no policy that trades it lists the composed strategy: no entry.
  assert.throws(() => order(home, { strategy: P.LC_DOC, strategies: [P.policy({ strategies: [] }), P.LC_DOC] }), /no policy strategy that trades it lists trade_lifecycle/);
  assert.strictEqual(attemptPolicy(trendHome(), P.LC_DOC, strategies, 'MNQ'), null, 'no attempt: none');
});

test('order_plan, composed, in an attempt: the suggestion is translated (1 -> the rulebook\'s size); phase 2\'s cut under the floor (min_contracts) is no trade; a budget under it is the verdict\'s skip', () => {
  const { testSizing } = require('../helpers');
  const strategies = P.registry({ sizing: testSizing({ min_contracts: 3 }) });
  const at = (o, home) => order(home, { strategy: P.LC_DOC, strategies, ...o });
  // The translated 5 (the $300 cap at $55.50) goes whatever the record suggests: 1, 2 or 5; phase 2's cut to 3 goes
  // (as `approved` or `size`); a cut to 2 is no trade, never sized back up.
  for (const size of [1, 2, 5]) {
    const r = at({}, P.propHome({ size }).home);
    assert.deepStrictEqual([r.args.size, r.plan.suggestedSize, r.plan.translatedSize], [5, size, 5], String(size));
  }
  assert.strictEqual(at({ size: 3 }, P.propHome({ size: 5 }).home).args.size, 3);
  assert.deepStrictEqual([at({ approved: 3 }, P.propHome({ size: 1 }).home).args.size, at({ approved: 9 }, P.propHome({ size: 1 }).home).args.size], [3, 5]);
  assert.throws(() => at({ approved: 2 }, P.propHome({ size: 5 }).home), /^Error: \[min-contracts\] setup:prop_portfolio: size 2 MNQ is under the floor of 3 contracts .* \(phase 2 cut the translated 5 to 2: no trade\)$/);
  for (const approved of [0, 1.5, '3']) assert.throws(() => at({ approved }, P.propHome({ size: 5 }).home), /phase 2's approved size is a whole number of 1 or more/, String(approved));
  // A $600 cushion: 0.2 x = $120, 2 micros at $56.74 ($113.48); 3 would risk $170.22: the verdict is a skip that says so.
  const tight = { ...P.MINI, max_loss: 600 };
  const thin = P.propHome({ size: 3, account: tight });
  assert.throws(() => order(thin.home, { strategy: P.LC_DOC, strategies, accounts: [tight] }), /prop_portfolio skipped the setup \(3 MNQ at this stop risk \$170\.22, over the \$120\.00 budget .*2 MNQ would fit\): skip; never a tighter stop\); no order \(the record suggested 3\)/);
});

test('the order_plan tool routes trade_lifecycle (and a policy listing it) to the compose record; the bars are not read', () => {
  const { plan } = require('../../scripts/lib/harness-tools/order-plan');
  const { FAKE_BROKERS } = require('../helpers');
  const home = trendHome();
  LC.writeScenario(home);
  const env = { FTH_HOME: home, FTH_BROKERS_FILE: FAKE_BROKERS, FTH_CYCLE_BARS: JSON.stringify({ MNQ: LC.BAR }), FTH_SYMBOLS: 'MNQ' };
  const r = plan({ file: '/nonexistent/bars.json', symbol: 'MNQ', strategy: 'trade_lifecycle', side: 'long', accountId: 7 }, { env, now: () => P.NOW, replayAt: () => null });
  assert.match(r.text, /place_order arguments: \{"accountId":7,"contractId":"MNQ","side":"buy","type":"limit","size":1,"limitPrice":21540.25/);
  // prop_portfolio with no running attempt: plan trade_lifecycle itself.
  assert.throws(() => plan({ file: 'x', symbol: 'MNQ', strategy: 'prop_portfolio', side: 'long' }, { env, now: () => P.NOW, replayAt: () => null }), /prop_portfolio has no running attempt: plan trade_lifecycle itself/);
});

// ---- A cited setup (momentum_continuation): the record citing it enters at market with its own stop and target ----
const SHIPPED_ALL = require('../../scripts/lib/trading/strategies').loadStrategies(require('path').resolve(__dirname, '..', '..'), {}).strategies;
const S2_DOC = SHIPPED_ALL.find(s => s.name === 'momentum_continuation');

test('order_plan, a cited setup: the record citing momentum_continuation is a market order, its 46-tick stop one tick under the candle and its 2R target as brackets', () => {
  const home = trendHome();
  const rec = LC.writeS2(home);
  assert.strictEqual(rec.ok, true, rec.problems.join('; '));
  assert.deepStrictEqual([rec.plan.entry, rec.plan.stop.price, rec.plan.stop.ticks, rec.plan.target.price, rec.plan.target.ticks, rec.plan.rr, rec.plan.setup], [{ type: 'market', price: 21540.25 }, 21528.75, 46, 21563.25, 92, 2, 'momentum_continuation']);
  const r = order(home, { strategies: SHIPPED_ALL });
  assert.deepStrictEqual(r.args, {
    accountId: 7, contractId: 'MNQ', side: 'buy', type: 'market', size: 1, stopLossBracket: { ticks: 46, type: 'stop' }, takeProfitBracket: { ticks: 92, type: 'limit' },
    rationale: `setup:trade_lifecycle long at market from 21540.25 (the record's entry reference, momentum_continuation's entry), stop 21528.75 (46 ticks, 1 tick beyond 21529.00), target 21563.25 (92 ticks, 2R), 1 MNQ risks $23.00, record ${r.plan.record}`,
  });
  assert.strictEqual('limitPrice' in r.args, false, 'a market order names no limit price');
  assert.strictEqual(r.plan.entryType, 'market');
  assert.match(r.line, /^trade_lifecycle long: 1 MNQ at market from 21540\.25 \(momentum_continuation's entry; the brackets are ticks from the fill, valid until /);
  // A registry where no policy lists both (nothing to cite): the gate's own re-check refuses it.
  assert.throws(() => order(home, { strategies: SHIPPED_ALL.filter(s => s.name !== 'prop_portfolio') }), /\[composed-reads\] .*momentum_continuation is not a setup this trade cites/);
});

test('order_plan, a cited setup in an attempt: the policy sizes the record (its verdict on the record, 46 ticks); the order is the translated size at market, under the policy\'s tag', () => {
  const { home, rec } = P.propHome({ size: 3, b: LC.s2Briefing(), reads: LC.S2_READS, cited: ['momentum_continuation'] });
  const strategies = [P.policy({ strategies: ['trade_lifecycle', 'momentum_continuation'] }), P.LC_DOC, S2_DOC];
  const r = order(home, { strategy: P.LC_DOC, strategies });
  assert.deepStrictEqual([r.verdict.action, r.verdict.stopTicks, r.verdict.record, r.verdict.component], ['full', 46, rec.id, 'trade_lifecycle']);
  assert.match(r.args.rationale, /^setup:prop_portfolio long trade_lifecycle at market from 21540\.25 /);
  assert.deepStrictEqual([r.args.type, r.args.stopLossBracket.ticks, r.args.takeProfitBracket.ticks, 'limitPrice' in r.args], ['market', 46, 92, false]);
  // The $300 cap all in: (46 + 1) x $0.50 + $0.74 = $24.24 a micro, 12 fit ($290.88); the record's 3 is a suggestion.
  assert.deepStrictEqual([r.args.size, r.plan.suggestedSize, r.plan.translatedSize], [12, 3, 12]);
});

test('P1: an MTF compose record plans under its arm\'s mode (the caller\'s, as the gate re-checks it); without it (today\'s) the order_plan refuses its MTF reads', () => {
  const MF = require('../fixtures/mtf-entry');
  const home = trendHome();
  LC.writeScenario(home, { b: MF.briefing(), reads: MF.READS, mtfMode: MF.MODE('A') });
  const plain = { name: 'trade_lifecycle', ...require('../../scripts/lib/trading/strategies').loadStrategies(require('path').resolve(__dirname, '..', '..'), {}).strategies.find(s => s.name === 'trade_lifecycle') };
  const run = mtfMode => composedOrder({ home, root: 'MNQ', side: 'long', now: new Date('2026-10-07T14:00:02Z'), cycleBars: { MNQ: LC.BAR }, strategy: plain, strategies: [plain], accounts: [], specOf: SPEC, accountId: 7, selected: ['MNQ'], mtfMode });
  const r = run(MF.MODE('A'));
  assert.equal(r.args.stopLossBracket.ticks, 46);
  assert.throws(() => run(undefined), /would refuse it: \[composed-reads\].*not in this entry mode \(arm D, today\)/);
});

test('an MTF record in a prop ATTEMPT plans through the POLICY under its arm\'s mode on BOTH re-checks (the second, on the translated size, too); without the mode it is refused as arm D\'s', () => {
  const MF = require('../fixtures/mtf-entry');
  const { home, rec } = P.propHome({ size: 3, b: MF.briefing(), reads: MF.READS, mtfMode: MF.MODE('A') });
  assert.ok(rec.ok && rec.mtf, JSON.stringify(rec.problems));
  const strategies = P.registry();
  const r = order(home, { strategy: P.LC_DOC, strategies, mtfMode: MF.MODE('A') });
  assert.strictEqual(r.policy.name, 'prop_portfolio');
  assert.match(r.args.rationale, /^setup:prop_portfolio long trade_lifecycle limit 21540\.25/);
  // The structural stop's 46 ticks; the translated size (the $300 cap all in: 47 x $0.50 + $0.74 = $24.24 a micro, 12).
  assert.deepStrictEqual([r.args.stopLossBracket.ticks, r.args.size], [46, 12]);
  const fresh = P.propHome({ size: 3, b: MF.briefing(), reads: MF.READS, mtfMode: MF.MODE('A') });
  assert.throws(() => order(fresh.home, { strategy: P.LC_DOC, strategies }), /\[composed-reads\].*not in this entry mode \(arm D, today\)/);
});

test('order_plan, composed, armed record (record.arm): the same order tagged fth-arm:<kind>, its flow lists, a limit\'s confirmation ending the rationale', () => {
  const home = trendHome();
  LC.writeScenario(home, { arm: { kind: 'confirm-stop', invalidation: 21512.75, expiresInMin: 20 } });
  const r = order(home);
  const plain = trendHome();
  LC.writeScenario(plain);
  const base = order(plain);
  // Every term of the order is the plain one's (the gate's composed-reads takes it as any), plus the tag.
  const { customTag, rationale, ...rest } = r.args;
  const { rationale: baseWhy, ...baseRest } = base.args;
  assert.deepStrictEqual(rest, baseRest);
  assert.strictEqual(customTag, 'fth-arm:confirm-stop');
  assert.strictEqual(rationale, baseWhy.replace(base.plan.record, r.plan.record));
  assert.strictEqual(r.plan.arm, 'confirm-stop');
  assert.match(r.line, /armed confirm-stop at the cited level: recorded at the order, not sent/);
  assert.ok(!('customTag' in base.args) && !('arm' in base.plan), 'a record without an arm: the order as before');
  // A plain limit: its confirmation last in the rationale (armFromOrder reads it there for an order sent by hand).
  const lim = trendHome();
  LC.writeScenario(lim, { arm: { kind: 'limit', confirmed: '15m rejected prior VAH up' } });
  const l = order(lim);
  assert.strictEqual(l.args.customTag, 'fth-arm:limit');
  assert.match(l.args.rationale, /, record [0-9a-f]{16}; confirmed: 15m rejected prior VAH up$/);
  // Flow lists ride on the order (the gateway reads them; never sent).
  const fl = trendHome();
  const flow = [{ field: 'k', op: '>=', value: 1 }];
  LC.writeScenario(fl, { arm: { kind: 'confirm-stop', flowCondition: flow, flowAgainst: [{ field: 'k', op: '<', value: 0 }] } });
  const f = order(fl);
  assert.deepStrictEqual([f.args.flowCondition, f.args.flowAgainst], [flow, [{ field: 'k', op: '<', value: 0 }]]);
});
