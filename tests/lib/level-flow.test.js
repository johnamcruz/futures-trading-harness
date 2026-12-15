'use strict';

// level_flow (the owner's playbook, 2026-12-05): a 15m candle that rejects or breaks a printed level on the entry rule's
// side, confirmed by at least one flow family the broker prints, its trade imbalance not decisively against. A cited
// setup for trade_lifecycle once the owner lists it in prop_portfolio and activates it; shipped disabled. The bars are the momentum_continuation real-bar set with
// flow fields put on them here (the fixture carries none), so each family's rule is exercised alone.

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { loadStrategies, citingPolicies, citedSetups, componentRefusal, composedOf } = require('../../scripts/lib/trading/strategies');
const { createEvaluator } = require('../../scripts/lib/trading/evaluator');
const FX = require('../fixtures/momentum-continuation');

const ROOT = path.resolve(__dirname, '..', '..');
const ALL = loadStrategies(ROOT, {}).strategies;
const LF = ALL.find(s => s.name === 'level_flow');
// Shipped disabled (inert until the owner activates it): the scan skips a disabled strategy, so the rules are exercised
// on an active copy of the same document.
const ON = { ...LF, status: 'active' };

/** A neutral, complete bar's flow: no family confirms either way. */
const NEUTRAL = Object.freeze({ complete: true, ofiTrade: 0, windows: { 5: { ofiTrade: 0, delta: 0 } }, rthCvd: null, stackedBuy: 0, stackedSell: 0, largeBuy: 0, largeSell: 0 });
const withFlow = f => FX.load().map((b, i) => ({ ...b, flow: f(b, i) }));
const flowOf = over => ({ ...NEUTRAL, ...over, windows: { 5: { ...NEUTRAL.windows[5], ...(over.windows || {}) } } });
/** [bar open, side, stop] of every fire over the fixture's last 1500 bars. */
function fires(bars, strategy = ON) {
  const ev = createEvaluator(bars);
  const out = [];
  for (let i = bars.length - 1500; i < bars.length; i += 1) {
    const r = ev.at(strategy, i, { describe: false });
    if (r.candidate) out.push([bars[i].t, r.direction, r.stopDistance]);
  }
  return out;
}
const times = list => list.map(([t, side]) => `${t} ${side}`);

// With family 1 confirming long on every bar: the long fires (the closing 3m bar of a 15m candle that rejected or broke a
// level on the entry rule's long side).
// The window is RTH within the gate's entry hours (the owner, 2026-12-14: the level is the filter, not the clock): the
// afternoon fires (17:12, 17:57, 15:57, 16:57, 18:42 UTC) are new; the morning ones are unchanged.
const LONGS = [
  '2021-05-20T14:12:00.000Z long', '2021-05-20T14:42:00.000Z long', '2021-05-20T15:12:00.000Z long', '2021-05-20T15:27:00.000Z long',
  '2021-05-20T17:12:00.000Z long', '2021-05-20T17:57:00.000Z long',
  '2021-05-21T13:57:00.000Z long', '2021-05-21T14:12:00.000Z long', '2021-05-21T15:57:00.000Z long', '2021-05-21T16:57:00.000Z long',
  '2021-05-21T18:42:00.000Z long',
  '2021-05-24T13:42:00.000Z long', '2021-05-24T13:57:00.000Z long', '2021-05-24T14:57:00.000Z long',
];
const SHORTS = ['2021-05-19T14:42:00.000Z short', '2021-05-19T14:57:00.000Z short', '2021-05-19T17:57:00.000Z short', '2021-05-19T18:12:00.000Z short', '2021-05-19T18:42:00.000Z short'];
// The fixture's level events exercise the session POC rejection, the overnight high and IB high breaks (long) and the
// session VAH rejection (short); the other listed levels and the short window edges have no event on these bars, so a
// change to them is not caught here (a real-data check is the replay's).

test('level_flow: a valid rules strategy on 3m MNQ, shipped disabled and listed by no policy; listed and active, a cited setup of trade_lifecycle, never a verdict of its own', () => {
  assert.ok(LF && LF.valid, LF && LF.errors.join('; '));
  assert.deepStrictEqual([LF.status, LF.signal, LF.timeframe, LF.instruments], ['disabled', 'rules', '3m', ['MNQ']]);
  assert.deepStrictEqual(LF.exit, { target_r: 2 }, 'a cited setup carries the 2R mark (composed-reads.js citedSetup)');
  assert.deepStrictEqual([LF.risk.stop_min, LF.risk.max_risk_usd, LF.risk.min_rr], [3, 300, 2]);
  assert.strictEqual(LF.mtf, 'trend', 'the trend rule (never counter), the default');
  // The entry rule's side first, on both sides (never counter): its strict sign is pinned here, as no fixture day has a
  // level event on a bar where the side rule allows neither side.
  assert.deepStrictEqual([LF.rules.long[0], LF.rules.short[0]], ['chain_side > 0', 'chain_side < 0']);
  // Shipped disabled and listed by no policy: nothing cites it (prop_portfolio's list is unchanged; its training preflight
  // refuses a listed component that isn't an active cited setup). Activation is one change, the owner's: list it in
  // prop_portfolio and set it active together.
  const policy = ALL.find(s => s.name === 'prop_portfolio');
  assert.deepStrictEqual(policy.strategies, ['trade_lifecycle', 'momentum_continuation']);
  assert.deepStrictEqual(citingPolicies(ALL, 'level_flow'), []);
  assert.ok(!citedSetups(ALL, 'trade_lifecycle', { paper: true }).has('level_flow'));
  // Listed and active (a registry copy): a cited setup of trade_lifecycle, never a verdict of its own.
  const on = ALL.map(s => (s.name === 'level_flow' ? { ...s, status: 'active' } : s.name === 'prop_portfolio' ? { ...s, strategies: [...s.strategies, 'level_flow'] } : s));
  const onPolicy = on.find(s => s.name === 'prop_portfolio');
  assert.deepStrictEqual(composedOf(onPolicy, on), ['trade_lifecycle']);
  assert.deepStrictEqual(citingPolicies(on, 'level_flow').map(p => p.name), ['prop_portfolio']);
  assert.ok(citedSetups(on, 'trade_lifecycle').has('level_flow'));
  assert.match(componentRefusal(onPolicy, on, 'level_flow'), /a setup trade_lifecycle cites in prop_portfolio/);
  // The guard: it is never active unless a policy cites it (active alone it would trade under its own tag, on a fixed 2R
  // target with no trail).
  assert.ok(LF.status !== 'active' || citingPolicies(ALL, 'level_flow').length > 0, 'level_flow active only when a policy cites it');
});

test('level_flow: a confirming family fires it once per 15m candle, on the bar that closes it, on the entry rule\'s side only', () => {
  const longs = fires(withFlow(() => flowOf({ windows: { ofiTrade: 0.3 } })));
  assert.deepStrictEqual(times(longs), LONGS);
  const shorts = fires(withFlow(() => flowOf({ windows: { ofiTrade: -0.3 } })));
  assert.deepStrictEqual(times(shorts), SHORTS);
  // Each fire is on a 15m candle's last 3m bar (:12, :27, :42, :57), never on the four bars after it.
  for (const [t] of [...longs, ...shorts]) assert.strictEqual(new Date(t).getUTCMinutes() % 15, 12, t);
  // The once-per-candle pair holds it: without it the completed candle's event would fire again on the next bars.
  const once = r => /htf_open\(15\)/.test(JSON.stringify(r));
  const loose = { ...ON, rules: { long: ON.rules.long.filter(r => !once(r)), short: ON.rules.short.filter(r => !once(r)) } };
  const { compileRules } = require('../../scripts/lib/trading/rules');
  const looseFires = fires(withFlow(() => flowOf({ windows: { ofiTrade: 0.3 } })), { ...loose, compiledRules: compileRules(loose.rules).compiled });
  assert.ok(looseFires.length > longs.length, `without the pair: ${looseFires.length}`);
});

test('level_flow: each scan family confirms alone (trade imbalance, the running value, a stacked run); large prints, quote pressure and the book never do', () => {
  // 2: the regular-session running value rising over the last 10 bars.
  assert.deepStrictEqual(times(fires(withFlow((b, i) => flowOf({ rthCvd: i * 10 })))), LONGS);
  // 3: a stacked buy run of 3 on the candle's last bar; 2 is not stacked.
  assert.deepStrictEqual(times(fires(withFlow(() => flowOf({ stackedBuy: 3 })))), LONGS);
  assert.deepStrictEqual(fires(withFlow(() => flowOf({ stackedBuy: 2 }))), []);
  // 6: large prints are not in the scan (the bar carries them as contract counts; the head reads them): however
  // one-sided, alone they confirm nothing, even a 1-contract or a 400-contract excess.
  assert.deepStrictEqual(fires(withFlow(() => flowOf({ largeBuy: 12, largeSell: 11, volume: 900 }))), []);
  assert.deepStrictEqual(fires(withFlow(() => flowOf({ largeBuy: 500, largeSell: 100, volume: 900 }))), []);
  // 1 at its threshold fires, just under it does not.
  assert.deepStrictEqual(times(fires(withFlow(() => flowOf({ windows: { ofiTrade: 0.15 } })))), LONGS);
  assert.deepStrictEqual(fires(withFlow(() => flowOf({ windows: { ofiTrade: 0.14 } }))), []);
  // 4 and 5: quote pressure and a book value, however one-sided, confirm nothing.
  assert.deepStrictEqual(fires(withFlow(() => flowOf({ ofiQuote: 500, imbalance: 0.9 }))), []);
});

test('level_flow: unknown flow is no confirmation; a strong family decisively against is no fire', () => {
  // The bar incomplete (every value null), or no flow on the bars at all: nothing fires.
  assert.deepStrictEqual(fires(withFlow(() => ({ complete: false, ofiTrade: null, windows: { 5: { ofiTrade: null, delta: null } }, rthCvd: null, stackedBuy: null, stackedSell: null, largeBuy: null, largeSell: null }))), []);
  assert.deepStrictEqual(fires(FX.load()), []);
  // A stacked buy run with the candle's trade imbalance -0.15 or lower: not confirmed. -0.14 is not decisive.
  // (the same -0.15 confirms a short: only the longs are counted here.)
  assert.deepStrictEqual(fires(withFlow(() => flowOf({ stackedBuy: 3, windows: { ofiTrade: -0.15 } }))).filter(f => f[1] === 'long'), []);
  assert.deepStrictEqual(times(fires(withFlow(() => flowOf({ stackedBuy: 3, windows: { ofiTrade: -0.14 } })))), LONGS);
  // The 5-bar window unknown (null): even a stacked run does not fire it.
  assert.deepStrictEqual(fires(withFlow(() => flowOf({ stackedBuy: 3, windows: { ofiTrade: null } }))), []);
});

test('level_flow: its stop is one tick beyond the 15m candle\'s extreme from the close, at least 3.00 points', () => {
  const bars = withFlow(() => flowOf({ windows: { ofiTrade: 0.3 } }));
  const at = t => bars.findIndex(b => b.t === t);
  for (const [t, side, stop] of fires(bars)) {
    const i = at(t);
    const candle = bars.slice(i - 4, i + 1);
    const low = Math.min(...candle.map(b => b.l));
    assert.strictEqual(side, 'long');
    assert.strictEqual(stop, Math.round(Math.max(3, bars[i].c - low + 0.25) * 1e4) / 1e4, t);
  }
  const s = fires(withFlow(() => flowOf({ windows: { ofiTrade: -0.3 } })));
  for (const [t, , stop] of s) {
    const i = at(t);
    const high = Math.max(...bars.slice(i - 4, i + 1).map(b => b.h));
    assert.strictEqual(stop, Math.round(Math.max(3, high - bars[i].c + 0.25) * 1e4) / 1e4, t);
  }
});

test('level_flow: cited end to end: the runner\'s briefing on a fired bar, compose_check\'s reads TRUE with "level_flow fired up", the plan at market on its own stop and 2R', () => {
  const B = require('../../scripts/lib/trading/briefing');
  const { scan } = require('../../scripts/lib/trading/strategies');
  const { checkReads } = require('../../scripts/lib/trading/composed-reads');
  const TL = require('../../scripts/lib/trading/trade-lifecycle');
  const { lifecycleStopRule } = require('../helpers');
  const bars = withFlow(() => flowOf({ windows: { ofiTrade: 0.3 } }));
  const i = bars.findIndex(b => b.t === '2021-05-24T13:57:00.000Z');
  const upTo = bars.slice(0, i + 1);
  // The 09:45-10:00 ET candle: O 16909.25 H 16916.75 L 16895.75 C 16915.00; its stop 16915.00 - 16895.75 + 0.25 = 19.50.
  const hit = scan([ON], upTo, { symbol: 'MNQ' })[0];
  assert.deepStrictEqual([hit.candidate, hit.direction, hit.stopDistance, hit.entryRef], [true, 'long', 19.5, 16915]);
  const briefing = B.buildBriefing({ symbol: 'MNQ', bars: upTo, minutes: 3, scan: [hit] });
  const reads = [
    { step: 'bias', skill: 'multi-timeframe-analysis', read: '4h up' },
    { step: 'location', skill: 'vwap-volume-profile', read: 'vwap above' },
    { step: 'setup', skill: 'levels-and-reactions', read: 'level_flow fired up' },
    { step: 'entry', skill: 'candle-reading', read: '3m close top' },
    { step: 'stop', skill: 'invalidation', read: 'stop 15m low 16895.75' },
    { step: 'target', skill: 'take-profit', read: 'target 2r' },
  ];
  const checked = checkReads({ reads, side: 'long', briefing, tick: 0.25, cited: ['level_flow'] });
  assert.deepStrictEqual(checked.problems, []);
  assert.deepStrictEqual(checked.setup, { name: 'level_flow', stopPoints: 19.5, targetR: 2, entry: 'market' });
  // Not cited (today: no policy lists it): NOT OK, saying so.
  assert.ok(checkReads({ reads, side: 'long', briefing, tick: 0.25, cited: ['momentum_continuation'] }).problems.some(p => /level_flow is not a setup this trade cites/.test(p)));
  const { plan, problems } = TL.planOf({ checked, briefing, side: 'long', size: 3, minRR: 2, maxRiskUsd: 300, stopRule: lifecycleStopRule(), tick: 0.25, tickValue: 0.5 });
  assert.deepStrictEqual(problems, []);
  // 19.50 points = 78 ticks ($39.00 an MNQ, 3 MNQ $117.00); the 2R mark 156 ticks.
  assert.deepStrictEqual([plan.entry.type, plan.entry.price, plan.stop.ticks, plan.stop.price, plan.target.ticks, plan.target.price, plan.riskUsd, plan.setup], ['market', 16915, 78, 16895.5, 156, 16954, 117, 'level_flow']);
});

test('level_flow: the short side mirrors it: each family alone confirms, unknown never does, the candle\'s trade imbalance at +0.15 is against', () => {
  const shorts = list => times(list).filter(x => x.endsWith('short'));
  assert.deepStrictEqual(shorts(fires(withFlow((b, i) => flowOf({ rthCvd: -i * 10 })))), SHORTS);
  assert.deepStrictEqual(shorts(fires(withFlow(() => flowOf({ stackedSell: 3 })))), SHORTS);
  assert.deepStrictEqual(shorts(fires(withFlow(() => flowOf({ stackedSell: 2 })))), []);
  assert.deepStrictEqual(shorts(fires(withFlow(() => flowOf({ largeSell: 12, largeBuy: 11, volume: 900 })))), []);
  assert.deepStrictEqual(shorts(fires(withFlow(() => flowOf({ windows: { ofiTrade: -0.15 } })))), SHORTS);
  assert.deepStrictEqual(shorts(fires(withFlow(() => flowOf({ windows: { ofiTrade: -0.14 } })))), []);
  assert.deepStrictEqual(shorts(fires(withFlow(() => flowOf({ stackedSell: 3, windows: { ofiTrade: 0.15 } })))), []);
  assert.deepStrictEqual(shorts(fires(withFlow(() => flowOf({ stackedSell: 3, windows: { ofiTrade: 0.14 } })))), SHORTS);
  assert.deepStrictEqual(shorts(fires(withFlow(() => flowOf({ ofiQuote: -500, imbalance: -0.9 })))), []);
});

test('level_flow: shipped disabled, the scan skips it (no Setups line, no lane, no prompt until the owner activates it)', () => {
  const bars = withFlow(() => flowOf({ windows: { ofiTrade: 0.3 } }));
  const { scan } = require('../../scripts/lib/trading/strategies');
  const i = bars.findIndex(b => b.t === '2021-05-24T13:57:00.000Z');
  assert.deepStrictEqual(scan([LF], bars.slice(0, i + 1), { symbol: 'MNQ' }), []);
  assert.strictEqual(scan([ON], bars.slice(0, i + 1), { symbol: 'MNQ' })[0].candidate, true);
});

test('level_flow: once per 15m candle by time, never by price: a later bar with the fire\'s close does not fire again', () => {
  // The reviewer's repro: the 14:03 bar (the next 15m candle's second bar) closes at the 13:57 fire's close.
  const base = withFlow(() => flowOf({ windows: { ofiTrade: 0.3 } }));
  const k = base.findIndex(b => b.t === '2021-05-24T13:57:00.000Z');
  const j = base.findIndex(b => b.t === '2021-05-24T14:03:00.000Z');
  const c = base[k].c;
  const bars = base.map((b, n) => (n === j ? { ...b, c, h: Math.max(b.h, c), l: Math.min(b.l, c) } : b));
  const ev = createEvaluator(bars);
  assert.strictEqual(ev.at(ON, k, { describe: false }).candidate, true);
  assert.strictEqual(ev.at(ON, j, { describe: false }).candidate, false);
  // Every bar of the fixture with its close set to its completed 15m candle's close: the fires stay the candles' last bars.
  const all = base.map((b, n) => {
    const m = new Date(b.t).getUTCMinutes() % 15;
    if (m === 12) return b;
    const prevLast = base[n - m / 3 - 1];
    const cc = prevLast ? prevLast.c : b.c;
    return { ...b, c: cc, h: Math.max(b.h, cc), l: Math.min(b.l, cc) };
  });
  for (const [t] of fires(all)) assert.strictEqual(new Date(t).getUTCMinutes() % 15, 12, t);
});

test('level_flow: family 2 reads the running value two 15m candles back (10 bars), not one', () => {
  const base = withFlow(() => flowOf({}));
  const k = base.findIndex(b => b.t === '2021-05-24T13:57:00.000Z');
  const at = cvd => createEvaluator(base.map((b, n) => ({ ...b, flow: { ...b.flow, rthCvd: has(cvd, k - n) ? cvd[k - n] : null } }))).at(ON, k, { describe: false }).candidate;
  const has = (o, d) => Object.prototype.hasOwnProperty.call(o, d);
  // Up on 10 bars, down on 5: it fires. Down on 10, up on 5: it does not.
  assert.strictEqual(at({ 0: 100, 5: 200, 10: 0 }), true);
  assert.strictEqual(at({ 0: 100, 5: 0, 10: 200 }), false);
});

test('level_flow: the rule lists are pinned (the levels, the families and the once-per-candle rule), as the fixture holds no event at most levels', () => {
  const flat = list => JSON.stringify(list);
  for (const l of ['prior_vah', 'prior_poc', 'prior_val', 'session_poc', 'session_val', 'vwap_rth']) assert.ok(flat(LF.rules.long).includes(`htfd_rejected(15, ${l}) > 0`), l);
  for (const l of ['prior_high', 'prior_vah', 'overnight_high', 'ib_high']) assert.ok(flat(LF.rules.long).includes(`htfd_broke(15, ${l}) > 0`), l);
  for (const l of ['prior_val', 'prior_poc', 'prior_vah', 'session_poc', 'session_vah', 'vwap_rth']) assert.ok(flat(LF.rules.short).includes(`htfd_rejected(15, ${l}) < 0`), l);
  for (const l of ['prior_low', 'prior_val', 'overnight_low', 'ib_low']) assert.ok(flat(LF.rules.short).includes(`htfd_broke(15, ${l}) < 0`), l);
  assert.strictEqual((flat(LF.rules.long).match(/htfd_(rejected|broke)\(15/g) || []).length, 10);
  assert.strictEqual((flat(LF.rules.short).match(/htfd_(rejected|broke)\(15/g) || []).length, 10);
  assert.ok(!/largeBuy|largeSell|ofiQuote|imbalance/.test(flat(LF.rules)), 'no large prints, quote pressure or book in the scan');
  assert.ok(flat(LF.rules.long).includes('field(\\"flow.rthCvd\\") > field(\\"flow.rthCvd\\")[10]'));
  assert.ok(flat(LF.rules.short).includes('field(\\"flow.rthCvd\\") < field(\\"flow.rthCvd\\")[10]'));
});

test('level_flow: the window is RTH within the gate\'s entry hours: a synthesized rejection closing at 12:00 and at 15:30 fires, the same at 15:45 does not', () => {
  // The owner (2026-12-14): "we don't need to limit trading to 930-12. We should only look to trade when price hits a
  // level": the level is the filter, not the clock. The window ends with the last 15m candle closing before the gate's
  // 15:45 ET no-entry window (config/runner.json noEntryWindows), the 15:15-15:30 candle.
  // 2021-05-20 (EDT, ET = UTC-4): a wick 100 points down on the candle's second bar makes the 15m candle trade through the
  // levels below and close back above; family 1 confirms. The 11:57 ET bar closes the 11:45-12:00 candle and the 15:27 ET
  // bar the 15:15-15:30 one (both fire); the 15:42 ET bar closes the 15:30-15:45 candle, everything else the same, and
  // only the window refuses it.
  const run = (wick, close) => {
    const bars = withFlow(() => flowOf({ windows: { ofiTrade: 0.3 } })).map(b => (b.t === wick ? { ...b, l: b.l - 100 } : b));
    const i = bars.findIndex(b => b.t === close);
    return createEvaluator(bars).at(ON, i, { describe: true });
  };
  const in1145 = run('2021-05-20T15:36:00.000Z', '2021-05-20T15:42:00.000Z');
  assert.deepStrictEqual([in1145.candidate, in1145.direction], [true, 'long']);
  const at1200 = run('2021-05-20T15:51:00.000Z', '2021-05-20T15:57:00.000Z');
  assert.deepStrictEqual([at1200.candidate, at1200.direction], [true, 'long'], 'the afternoon: once refused by the morning window');
  const at1530 = run('2021-05-20T19:18:00.000Z', '2021-05-20T19:27:00.000Z');
  assert.deepStrictEqual([at1530.candidate, at1530.direction], [true, 'long']);
  const at1545 = run('2021-05-20T19:33:00.000Z', '2021-05-20T19:42:00.000Z');
  assert.strictEqual(at1545.candidate, false);
  assert.deepStrictEqual(at1545.rules.long.map(r => r.ok), [true, true, false, true, true, true, true], 'only minute_et <= 939 fails');
});
