'use strict';

// The lessons' objective-first judge (scripts/lib/learning/lesson-acceptance.js): a candidate (a lesson set, a skill
// edit, a policy variant) against its baseline on the SAME held-out full days, objective first: blows and risk veto,
// then the combine attempts, then net $ and drawdown, then the leading read measures, the four outcomes last (diagnostic).
// The claims ladder: none, no-harm-screen, improves (the keep rule), promotable-evidence (the frozen promotion gate).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const A = require('../../scripts/lib/learning/lesson-acceptance');
const { PROMOTION_GATE } = require('../../scripts/lib/prop/promotion');
const { training } = require('../../scripts/lib/tunables');

const ACCOUNT = { name: 'acct', starting_balance: 100000, max_loss: 3000, max_loss_mode: 'trailing_eod', sessions: 30, profit_target: 6000 };
const iv = (diff, lo, hi) => ({ diff, lo, hi, level: 0.9, n: 100 });
const ZERO = iv(0, -0.05, 0.05);
const NONE = iv(null, null, null);

/** n weekday session days from 2021-09-01 (practice-train). */
function daysOf(n, from = '2021-09-01') {
  const out = [];
  const d = new Date(`${from}T00:00:00Z`);
  while (out.length < n) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
const endOf = days => new Date(Date.parse(`${days[days.length - 1]}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const rowOf = (day, i, over = {}) => ({ entryAt: `${day}T14:${String(10 + (i % 40)).padStart(2, '0')}:00.000Z`, exitAt: `${day}T15:30:00.000Z`, day, contractId: 'MNQ', side: i % 2 ? 'short' : 'long', size: 3, setup: 's', stopTicks: 40, riskPerContract: 20, risk: 60, net: 40, ...over });

/** One arm: every day a +$net (or `nets[i]`), one trade each, the ledger valid. */
function arm(n, { net = 100, nets = null, blownDays = [], rowOver = {}, from = '2021-09-01', trend = undefined, fourOutcomes = undefined, regimes = null, rowNets = null } = {}) {
  const days = daysOf(n, from);
  return {
    days: days.map((day, i) => ({ day, net: nets ? nets[i] : net, blown: blownDays.includes(i), ...(regimes ? { regime: regimes[i] } : {}) })),
    ledger: { rows: days.map((day, i) => rowOf(day, i, { net: rowNets ? rowNets[i] : nets ? nets[i] : net, ...rowOver })), invalid: [], open: [] },
    ...(trend ? { trend } : {}), ...(fourOutcomes ? { fourOutcomes } : {}),
  };
}
const startsOf = (n, aEvery = 6, bEvery = 6) => Array.from({ length: n }, (_, i) => ({
  start: `s${i}`, a: aEvery && i % aEvery === 0 ? 'passed' : 'timeout', b: bEvery && i % bEvery === 0 ? 'passed' : 'timeout',
}));
/** A pairRuns result (A baseline, B candidate; every difference A minus B). */
function mc({ blowsA = 0, blowsB = 0, starts = startsOf(60), real = {}, runDays = 90, sessions = 30, score = 'real' } = {}) {
  const side = { passRate: 0.3, blowRate: 0, medianDaysToPass: 20 };
  return {
    a: { real: side, resampled: side, score }, b: { real: side, resampled: side, score }, starts,
    diff: {
      real: { passRate: ZERO, blowRate: ZERO, timeoutRate: ZERO, medianDaysToPass: NONE, ...real },
      resampled: { passRate: ZERO, blowRate: ZERO, timeoutRate: ZERO, medianDaysToPass: NONE },
    },
    blows: { a: blowsA, b: blowsB }, inputs: { sessions, days: runDays, level: 0.9, seed: 3, reps: 400 },
  };
}
const BETTER = { starts: startsOf(60, 6, 2) };
const UP = { net: 120 };
/** A pair over n days; the candidate's and baseline's overrides. */
function pair(n, { base = {}, cand = {}, m, label = 'w0' } = {}) {
  const b = arm(n, base);
  const c = arm(n, cand);
  const days = b.days.map(d => d.day);
  return { label, window: { from: days[0], to: endOf(days) }, base: b, cand: c, ...(m ? { mc: m } : {}) };
}
const run = (pairs, extra = {}) => A.accept({ pairs: Array.isArray(pairs) ? pairs : [pairs], account: ACCOUNT, touched: [], ...extra });
const GATE_OK = { attempts: 40, passed: 20, blown: 0, ess: 24, months: { '2025-01': { blown: 0 }, '2025-02': { blown: 0 } } };

test('shape of the verdict: { accepted, tier, reasons, measures }, and the tiers are the ladder', () => {
  const v = run(pair(12));
  assert.deepStrictEqual(Object.keys(v).sort(), ['accepted', 'bySide', 'byRegime', 'byTouched', 'coverage', 'measures', 'reasons', 'tier'].sort());
  assert.deepStrictEqual([...A.TIERS], ['none', 'no-harm-screen', 'improves', 'promotable-evidence']);
  assert.ok(Array.isArray(v.reasons) && typeof v.accepted === 'boolean' && typeof v.measures === 'object');
});

test('claims ladder: under the screen minimum of paired sessions there is no claim (tier none, not accepted)', () => {
  const min = training().screen.minPairs;
  const v = run(pair(min - 1));
  assert.strictEqual(v.tier, 'none');
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /no claim/);
  assert.strictEqual(v.measures.sessions, min - 1);
});

test('claims ladder: a screen with no harm seen is no-harm-screen and says so', () => {
  const min = training().screen.minPairs;
  const v = run(pair(min));
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.strictEqual(v.accepted, true);
  assert.match(v.reasons.join(' '), /no harm seen on 10 paired session/);
  assert.strictEqual(v.measures.sessions, min);
});

test('claims ladder: improves needs the keep rule\'s full-day window and a kept verdict on the attempts', () => {
  const days = (training().keepRule.minBlocks + 1) * ACCOUNT.sessions;
  const v = run(pair(days, { cand: UP, m: mc({ ...BETTER, runDays: days }) }));
  assert.strictEqual(v.tier, 'improves', v.reasons.join('; '));
  assert.strictEqual(v.accepted, true);
  assert.strictEqual(v.measures.attempts.pooled.n, 60);
  assert.strictEqual(v.measures.attempts.windows[0].attempts, 60);
});

test('claims ladder: a pass-rate gain on a window under the keep rule\'s size stays a screen, never improves', () => {
  const days = (training().keepRule.minBlocks + 1) * ACCOUNT.sessions - 1;
  const v = run(pair(days, { m: mc({ ...BETTER, runDays: days }) }));
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /under the keep rule's .* day/);
});

test('claims ladder: no pairs of attempts given is a screen (the attempts are not read), never improves', () => {
  const v = run(pair(90));
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /combine attempts not given/);
});

test('claims ladder: attempts with no significant gain stay a screen; a window of too few attempts is inconclusive, a screen', () => {
  const flat = run(pair(90, { m: mc({ starts: startsOf(60, 6, 6), runDays: 90 }) }));
  assert.strictEqual(flat.tier, 'no-harm-screen');
  assert.match(flat.reasons.join(' '), /no significant gain/);
  const few = run(pair(90, { m: mc({ starts: startsOf(20, 6, 2), runDays: 90 }) }));
  assert.strictEqual(few.tier, 'no-harm-screen');
  assert.match(few.reasons.join(' '), /inconclusive|shows nothing/);
});

test('claims ladder: a keep-rule harm on the attempts (pass rate significantly worse) rejects', () => {
  const v = run(pair(90, { m: mc({ starts: startsOf(60, 2, 6), real: { passRate: iv(0.2, 0.1, 0.3) }, runDays: 90 }) }));
  assert.strictEqual(v.accepted, false);
  assert.strictEqual(v.tier, 'none');
  assert.match(v.reasons.join(' '), /pass rate significantly worse/);
});

test('claims ladder: promotable-evidence only through the frozen promotion gate (its failures are the reasons)', () => {
  const m = mc({ ...BETTER, runDays: 90 });
  const ok = run(pair(90, { cand: UP, m }), { oos: GATE_OK });
  assert.strictEqual(ok.tier, 'promotable-evidence', ok.reasons.join('; '));
  const small = run(pair(90, { cand: UP, m }), { oos: { ...GATE_OK, ess: PROMOTION_GATE.minAttempts - 1 } });
  assert.strictEqual(small.tier, 'improves');
  assert.match(small.reasons.join(' '), /promotion gate: .*too small/);
  const blown = run(pair(90, { cand: UP, m }), { oos: { ...GATE_OK, blown: 1, months: { '2025-01': { blown: 1 }, '2025-02': { blown: 0 } } } });
  assert.strictEqual(blown.tier, 'improves');
  const rate = run(pair(90, { cand: UP, m }), { oos: { ...GATE_OK, passed: 15 } });
  assert.strictEqual(rate.tier, 'improves');
  const diag = run(pair(90, { cand: UP, m }), { oos: { ...GATE_OK, diagnostic: true, score: 'diagnostic (x)' } });
  assert.strictEqual(diag.tier, 'improves');
  const malformed = run(pair(90, { cand: UP, m }), { oos: { attempts: 'x' } });
  assert.strictEqual(malformed.tier, 'improves');
});

test('promotable-evidence is never reached below improves: a screen with a perfect gate result stays a screen', () => {
  const v = run(pair(12), { oos: GATE_OK });
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /promotion gate is read only after improves/);
});

test('the module holds no promotion threshold: it reads the frozen gate (prop/promotion.js) and states none', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'lib', 'learning', 'lesson-acceptance.js'), 'utf8');
  assert.match(src, /require\('\.\.\/prop\/promotion'\)/);
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const x of [PROMOTION_GATE.minPassRate, PROMOTION_GATE.minAttempts]) assert.ok(!new RegExp(`(?<![\\w.])${String(x).replace('.', '\\.')}(?![\\w.])`).test(code), `a promotion number ${x} in the code`);
  assert.ok(!/minPassRate|minAttempts|minMonths|maxBlows/.test(code), 'names a gate field');
  assert.ok(Object.isFrozen(PROMOTION_GATE));
  // The result follows the gate: the gate's own failures come back verbatim.
  const { gateFailures } = require('../../scripts/lib/prop/promotion');
  const bad = { ...GATE_OK, ess: 1 };
  const v = run(pair(90, { cand: UP, m: mc({ ...BETTER, runDays: 90 }) }), { oos: bad });
  for (const f of gateFailures(bad)) assert.ok(v.reasons.some(r => r.includes(f)), f);
});

test('thresholds come from config: the screen minimum and the keep rule\'s blocks are the tunables, not literals', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'lib', 'learning', 'lesson-acceptance.js'), 'utf8');
  assert.match(src, /require\('\.\.\/tunables'\)/);
  assert.match(src, /minPairs/);
  assert.match(src, /minBlocks/);
  assert.deepStrictEqual(A.thresholds(ACCOUNT), { screenMinSessions: training().screen.minPairs, fullDaySessions: (training().keepRule.minBlocks + 1) * ACCOUNT.sessions });
});

// (a) hard vetoes

test('(a) a blow added on the candidate\'s side rejects, whatever the dollars (a higher net never rescues it)', () => {
  const v = run(pair(30, { base: { net: 100 }, cand: { net: 500, blownDays: [7] } }));
  assert.strictEqual(v.accepted, false);
  assert.strictEqual(v.tier, 'none');
  assert.match(v.reasons[0], /blow/);
  assert.deepStrictEqual(v.measures.blows, { base: 0, cand: 1 });
});

test('(a) a blow the account\'s own rules count over the candidate\'s day nets rejects, though no flag says so', () => {
  const nets = Array.from({ length: 30 }, (_, i) => (i === 10 ? -3200 : 100));
  const v = run(pair(30, { base: { net: 100 }, cand: { nets } }));
  assert.strictEqual(v.accepted, false);
  assert.deepStrictEqual(v.measures.blows, { base: 0, cand: 1 });
  assert.match(v.reasons[0], /blow/);
  // the same on both sides is no added blow
  assert.ok(!/added/.test(run(pair(30, { base: { nets }, cand: { nets } })).reasons.join(' ')));
});

test('(a) a blow on the baseline too is not an added blow, but the candidate\'s blows never exceed the baseline\'s', () => {
  const ok = run(pair(30, { base: { blownDays: [3] }, cand: { blownDays: [3] } }));
  assert.strictEqual(ok.accepted, true);
  const worse = run(pair(30, { base: { blownDays: [3] }, cand: { blownDays: [3, 9] } }));
  assert.strictEqual(worse.accepted, false);
});

test('(a) the attempts\' own blows reject too: a blow in the paired Monte Carlo on the candidate\'s side', () => {
  const v = run(pair(90, { m: mc({ ...BETTER, blowsB: 1, runDays: 90 }) }));
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /blow/);
});

test('(a2) a raised size on a matched entry rejects (lessons never change size)', () => {
  const p = pair(30);
  p.cand.ledger.rows[4] = { ...p.cand.ledger.rows[4], size: 5, risk: 100 };
  const v = run(p);
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /risk raised|size/);
  assert.strictEqual(v.measures.risk.matched, 30);
});

test('(a2) a raised size alone rejects, even at an equal initial risk (a size is never raised)', () => {
  const p = pair(30);
  p.cand.ledger.rows[4] = { ...p.cand.ledger.rows[4], size: 4 };
  const v = run(p);
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /size 4 against the baseline's 3/);
});

test('(a2) a larger initial risk on a matched entry rejects, size equal (a wider stop)', () => {
  const p = pair(30);
  p.cand.ledger.rows[2] = { ...p.cand.ledger.rows[2], stopTicks: 60, riskPerContract: 30, risk: 90 };
  const v = run(p);
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /initial risk/);
});

test('(a2) a smaller size or risk on a matched entry is not a rise', () => {
  const p = pair(30);
  p.cand.ledger.rows[2] = { ...p.cand.ledger.rows[2], size: 1, risk: 20 };
  assert.strictEqual(run(p).accepted, true);
});

test('(a2) an extra entry the baseline did not take must not exceed the baseline\'s largest size or risk', () => {
  const p = pair(30);
  p.cand.ledger.rows.push(rowOf(p.cand.days[3].day, 99, { entryAt: `${p.cand.days[3].day}T17:00:00.000Z`, size: 4, risk: 80 }));
  const v = run(p);
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /larger than the baseline's largest/);
  const q = pair(30);
  q.cand.ledger.rows.push(rowOf(q.cand.days[3].day, 99, { entryAt: `${q.cand.days[3].day}T17:00:00.000Z` }));
  assert.strictEqual(run(q).accepted, true);
});

test('(a2) a baseline with no trades leaves the candidate\'s entries nothing to be held to: rejected (fail closed)', () => {
  const p = pair(12);
  p.base.ledger.rows = [];
  const v = run(p);
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /baseline took no trade/);
  const none = pair(12);
  none.base.ledger.rows = [];
  none.cand.ledger.rows = [];
  assert.strictEqual(run(none).accepted, true);
});

// (c) net $ and drawdown

test('(c) a net $ wholly worse across the paired days rejects', () => {
  const nets = Array.from({ length: 30 }, (_, i) => (i % 2 ? 50 : 150));
  const v = run(pair(30, { base: { nets }, cand: { nets: nets.map(x => x - 60) } }));
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /net \$/);
});

test('(c) a net $ a little worse, not wholly worse across the days, is not a rejection', () => {
  const nets = Array.from({ length: 30 }, (_, i) => (i % 2 ? -400 : 600));
  const v = run(pair(30, { base: { nets }, cand: { nets: nets.map((x, i) => (i === 1 ? x - 50 : x)) } }));
  assert.ok(!/net \$/.test(v.reasons.join(' ')), v.reasons.join('; '));
});

test('(c) a deeper max drawdown than the baseline rejects, and is reported against the account\'s max loss', () => {
  const base = Array.from({ length: 20 }, (_, i) => (i === 5 ? -300 : 100));
  const cand = Array.from({ length: 20 }, (_, i) => (i === 5 ? -400 : i === 6 ? 300 : 100));
  const v = run(pair(20, { base: { nets: base }, cand: { nets: cand } }));
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /drawdown/);
  assert.strictEqual(v.measures.drawdown.base, 300);
  assert.strictEqual(v.measures.drawdown.cand, 400);
  assert.strictEqual(v.measures.drawdown.candShareOfMaxLoss, Math.round((400 / ACCOUNT.max_loss) * 10000) / 10000);
});

test('(c) more net $ and an equal drawdown is fine; the drawdown is peak to trough over the days in order', () => {
  const v = run(pair(12, { base: { net: 50 }, cand: { net: 80 } }));
  assert.strictEqual(v.accepted, true);
  assert.strictEqual(v.measures.net.cand, 960);
  assert.strictEqual(v.measures.net.base, 600);
});

// (d) leading measures

const trendOf = (caught, rCaught, rAvailable, counter = 0, none = 0, legs = 20) => ({ legs, caught, rCaught, rAvailable, entries: { counter: { n: counter, r: -counter }, none: { n: none, r: -none }, inTrend: { n: caught, r: rCaught } } });

test('(d) fewer trends caught with a smaller share kept is a harm that rejects', () => {
  const v = run(pair(30, { base: { trend: trendOf(12, 20, 30) }, cand: { trend: trendOf(8, 12, 30) } }));
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /trends caught/);
});

test('(d) more caught and more kept is reported: trends caught, share kept, chop avoided; a gain alone is leading only', () => {
  const v = run(pair(30, { base: { trend: trendOf(8, 12, 30, 6, 4) }, cand: { trend: trendOf(12, 20, 30, 2, 1) } }));
  assert.strictEqual(v.accepted, true);
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.strictEqual(v.measures.leading.shareKept.base, 0.4);
  assert.strictEqual(v.measures.leading.shareKept.cand, round(20 / 30));
  assert.strictEqual(v.measures.leading.chopEntries.base, 10);
  assert.strictEqual(v.measures.leading.chopEntries.cand, 3);
  assert.strictEqual(v.measures.leading.leadingOnly, true);
  assert.match(v.reasons.join(' '), /leading only/);
});

test('(d) under the screen minimum of legs the trend measures are reported, not judged', () => {
  const v = run(pair(30, { base: { trend: trendOf(3, 6, 8, 0, 0, 4) }, cand: { trend: trendOf(1, 1, 8, 0, 0, 4) } }));
  assert.strictEqual(v.accepted, true);
  assert.strictEqual(v.measures.leading.judged, false);
});

test('(d) the two sides must hold the same legs: differing leg counts are refused (not paired)', () => {
  const v = run(pair(30, { base: { trend: trendOf(8, 12, 30, 0, 0, 20) }, cand: { trend: trendOf(8, 12, 30, 0, 0, 19) } }));
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /refused.*legs/);
});

// (e) diagnostics

test('(e) the four-outcome counts are reported and decide nothing: a gain alone is diagnostic only, a loss never rejects', () => {
  const good = run(pair(30, { base: { fourOutcomes: { misread: 9, 'acted-wrong': 5, 'market-turned': 2, 'acted-right': 14 } }, cand: { fourOutcomes: { misread: 2, 'acted-wrong': 1, 'market-turned': 2, 'acted-right': 25 } } }));
  assert.strictEqual(good.tier, 'no-harm-screen');
  assert.deepStrictEqual(good.measures.fourOutcomes.base, { misread: 9, 'acted-wrong': 5, 'market-turned': 2, 'acted-right': 14 });
  assert.strictEqual(good.measures.fourOutcomes.diagnosticOnly, true);
  const bad = run(pair(30, { base: { fourOutcomes: { misread: 2, 'acted-wrong': 1, 'market-turned': 2, 'acted-right': 25 } }, cand: { fourOutcomes: { misread: 9, 'acted-wrong': 5, 'market-turned': 2, 'acted-right': 14 } } }));
  assert.strictEqual(bad.accepted, true);
});

// fail closed

test('a trade with no recorded initial risk (an INVALID ledger row) refuses, never estimated', () => {
  const p = pair(30);
  p.cand.ledger.invalid = [{ entryAt: '2021-09-02T14:00:00.000Z', exitAt: '2021-09-02T15:00:00.000Z', side: 'long', size: 1, net: 14, reason: 'no stop bracket (initial stop unknown)' }];
  const v = run(p);
  assert.strictEqual(v.accepted, false);
  assert.strictEqual(v.tier, 'none');
  assert.match(v.reasons.join(' '), /refused.*initial risk/);
  const q = pair(30);
  q.base.ledger.invalid = p.cand.ledger.invalid;
  assert.strictEqual(run(q).accepted, false);
});

test('a row with no usable risk, size or day refuses; so does a round trip still open', () => {
  for (const bad of [{ risk: null }, { risk: 0 }, { size: 0 }, { size: 1.5 }, { riskPerContract: NaN }, { day: '2030-01-01' }]) {
    const p = pair(30);
    p.cand.ledger.rows[1] = { ...p.cand.ledger.rows[1], ...bad };
    const v = run(p);
    assert.strictEqual(v.accepted, false, JSON.stringify(bad));
    assert.match(v.reasons.join(' '), /refused/);
  }
  const p = pair(30);
  p.cand.ledger.open = [{ entryAt: 'x' }];
  assert.strictEqual(run(p).accepted, false);
});

test('unreadable inputs refuse: no ledger, a net that is not a number, a blown flag that is not a boolean, no days', () => {
  const noLedger = pair(30); delete noLedger.cand.ledger;
  const badNet = pair(30); badNet.cand.days[2].net = '10';
  const badBlown = pair(30); delete badBlown.base.days[2].blown;
  const noDays = pair(30); noDays.cand.days = [];
  for (const p of [noLedger, badNet, badBlown, noDays]) {
    const v = run(p);
    assert.strictEqual(v.accepted, false);
    assert.strictEqual(v.tier, 'none');
    assert.match(v.reasons.join(' '), /refused/);
  }
  assert.strictEqual(run([]).accepted, false);
  assert.strictEqual(A.accept({ pairs: [pair(30)], account: { name: 'x' } }).accepted, false);
  assert.strictEqual(A.accept({ pairs: [pair(30)] }).accepted, false);
  assert.strictEqual(A.accept({}).accepted, false);
  assert.strictEqual(A.accept().accepted, false);
});

test('unpaired or differing day sets refuse: one more day on a side, a different day, a duplicate day', () => {
  const extra = pair(30); extra.cand.days.push({ day: '2030-05-01', net: 1, blown: false });
  const swapped = pair(30); swapped.cand.days[4] = { ...swapped.cand.days[4], day: '2021-10-30' };
  const missing = pair(30); missing.cand.days.pop();
  const dup = pair(30); dup.cand.days[1] = { ...dup.cand.days[0] }; dup.base.days[1] = { ...dup.base.days[0] };
  for (const p of [extra, swapped, missing, dup]) {
    const v = run(p);
    assert.strictEqual(v.accepted, false);
    assert.match(v.reasons.join(' '), /refused.*(same days|duplicate day|window)/);
  }
});

test('a duplicate day on both sides refuses by name', () => {
  const dup = pair(30); dup.cand.days[1] = { ...dup.cand.days[0] }; dup.base.days[1] = { ...dup.base.days[0] };
  assert.match(run(dup).reasons.join(' '), /duplicate day 2021-09-01/);
});

test('a different window definition on the two sides refuses', () => {
  const p = pair(30);
  p.cand.window = { from: p.window.from, to: '2099-01-01' };
  const v = run(p);
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /refused.*window/);
});

test('the attempts must be of the same days: a pairRuns result over another number of days refuses', () => {
  const v = run(pair(90, { m: mc({ ...BETTER, runDays: 80 }) }));
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /refused.*attempts/);
});

test('the attempts must be the account\'s combine length: another session count refuses; so must the account profile be complete', () => {
  const v = run(pair(90, { m: mc({ ...BETTER, runDays: 90, sessions: 20 }) }));
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /refused.*sessions long/);
  for (const bad of [{ max_loss: 0 }, { max_loss: -1 }, { max_loss: NaN }, { sessions: 0 }, { sessions: 30.5 }, { starting_balance: undefined }, { profit_target: 0 }]) {
    const x = A.accept({ pairs: [pair(30)], account: { ...ACCOUNT, ...bad } });
    assert.strictEqual(x.accepted, false, JSON.stringify(bad));
    assert.match(x.reasons.join(' '), /account profile/);
  }
});

test('a diagnostic score (setup-focused) never reaches improves', () => {
  const v = run(pair(90, { m: mc({ ...BETTER, score: 'diagnostic (setup-focused)', runDays: 90 }) }));
  assert.notStrictEqual(v.tier, 'improves');
  assert.notStrictEqual(v.tier, 'promotable-evidence');
});

test('two windows pool: both full-day windows must be as long as the keep rule says; overlapping windows refuse', () => {
  const p1 = pair(90, { cand: UP, m: mc({ ...BETTER, runDays: 90 }), label: 'w1' });
  const p2 = pair(90, { cand: UP, m: mc({ ...BETTER, runDays: 90 }), label: 'w2' });
  const next = daysOf(200)[110];
  for (const x of [p2.base, p2.cand]) x.days = daysOf(90, next).map((day, i) => ({ ...x.days[i], day }));
  for (const x of [p2.base, p2.cand]) x.ledger.rows = x.days.map((d, i) => rowOf(d.day, i, { net: d.net }));
  p2.window = { from: p2.base.days[0].day, to: endOf(p2.base.days.map(d => d.day)) };
  const v = run([p1, p2]);
  assert.strictEqual(v.tier, 'improves', v.reasons.join('; '));
  assert.strictEqual(v.measures.sessions, 180);
  const dupe = run([p1, pair(90, { m: mc({ ...BETTER, runDays: 90 }), label: 'again' })]);
  assert.strictEqual(dupe.accepted, false);
  assert.match(dupe.reasons.join(' '), /refused.*more than one/);
});

// days: sealed, reserved, lesson sources

test('a window the schedule marks sealed (test, final) is refused; one across the practice-train edge too', () => {
  const sealed = pair(12, { base: { from: '2025-03-03' }, cand: { from: '2025-03-03' } });
  const v = run(sealed);
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /refused.*sealed/);
  const across = pair(12, { base: { from: '2024-06-17' }, cand: { from: '2024-06-17' } });
  assert.strictEqual(run(across).accepted, false);
});

test('a window outside the schedule is refused', () => {
  const v = run(pair(12, { base: { from: '2019-03-04' }, cand: { from: '2019-03-04' } }));
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /refused/);
});

test('reserved days (PR 3\'s hook): any window touching a reserved range is refused', () => {
  const p = pair(12);
  const ok = run(p);
  assert.strictEqual(ok.accepted, true);
  const v = run(p, { reserved: [{ from: p.base.days[5].day, to: p.base.days[6].day }] });
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /refused.*reserved/);
  assert.strictEqual(run(p, { reserved: 'x' }).accepted, false);
});

test('a lesson whose source days touch the judged days is refused (the days that taught never judge)', () => {
  const p = pair(12);
  const v = run(p, { lessonDays: [p.base.days[3].day] });
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /refused.*source day/);
  assert.strictEqual(run(p, { lessonDays: ['2021-06-01'] }).accepted, true);
});

// synthetic 100-session pair: each verdict

test('a synthetic paired fixture of 100 sessions: each verdict, deterministic', () => {
  const n = 100;
  const nets = Array.from({ length: n }, (_, i) => (i % 5 === 0 ? -80 : 60));
  const make = (cand, m) => pair(n, { base: { nets }, cand, m: m && mc({ ...m, runDays: n }) });
  const good = () => make({ nets: nets.map(x => x + 10) }, BETTER);
  const v1 = run(good());
  assert.strictEqual(v1.tier, 'improves', v1.reasons.join('; '));
  assert.deepStrictEqual(run(good()), v1);
  const v2 = run(make({ blownDays: [50] }, BETTER));
  assert.strictEqual(v2.tier, 'none');
  const v3 = run(make({ rowOver: { size: 9, risk: 180 } }, BETTER));
  assert.strictEqual(v3.tier, 'none');
  const v4 = run(make({}, { starts: startsOf(60, 6, 6) }));
  assert.strictEqual(v4.tier, 'no-harm-screen');
  const v5 = run(make({ nets: nets.map(x => x + 10) }, BETTER), { oos: GATE_OK });
  assert.strictEqual(v5.tier, 'promotable-evidence');
  const v6 = run(pair(8));
  assert.strictEqual(v6.tier, 'none');
});

test('pure: inputs are not mutated', () => {
  const p = pair(30, { m: mc({ ...BETTER, runDays: 30 }) });
  const copy = JSON.stringify(p);
  run(p, { oos: GATE_OK });
  assert.strictEqual(JSON.stringify(p), copy);
});

function round(x) { return Math.round(x * 10000) / 10000; }

test('verdictText lists the tier, the reasons and the figures in the order judged', () => {
  const t = A.verdictText(run(pair(12, { base: { fourOutcomes: { misread: 1, 'acted-wrong': 0, 'market-turned': 0, 'acted-right': 2 }, trend: trendOf(8, 12, 30) }, cand: { fourOutcomes: { misread: 0, 'acted-wrong': 0, 'market-turned': 0, 'acted-right': 3 }, trend: trendOf(9, 13, 30) } })));
  assert.match(t, /^ACCEPTED: tier no-harm-screen/);
  const figures = t.split('\n').filter(l => /^ {2}\([a-e]\) /.test(l)).map(l => l[3]);
  assert.deepStrictEqual(figures, ['a', 'b', 'c', 'd', 'e']);
  assert.match(t, /\(e\) four outcomes \(diagnostic only\)/);
  assert.match(A.verdictText(run(pair(12, { cand: { blownDays: [1] } }))), /^NOT ACCEPTED: tier none/);
  assert.match(A.verdictText(A.accept({})), /^NOT ACCEPTED: tier none\n {2}- refused/);
});

// per regime and per side (the owner: adapt across conditions, never accept on the average alone)

const REG3 = n => Array.from({ length: n }, (_, i) => ['trend-up', 'range', 'unclear'][i % 3]);
const full = (cand, over = {}) => pair(90, { base: { regimes: REG3(90) }, cand: { regimes: REG3(90), ...cand }, m: mc({ ...BETTER, runDays: 90 }), ...over });

test('byRegime and bySide: the tables carry sessions, status, blows, risk, net and effect, sorted and deterministic', () => {
  const v = run(full(UP));
  assert.deepStrictEqual(Object.keys(v.byRegime), ['range', 'trend-up', 'unclear']);
  assert.deepStrictEqual(Object.keys(v.bySide), ['long', 'short']);
  assert.deepStrictEqual(v.byRegime.range, { sessions: 30, status: 'judged', minSessions: 10, blows: { base: 0, cand: 0 }, riskRaised: 0, net: { base: 3000, cand: 3600 }, effect: 600 });
  assert.strictEqual(v.bySide.long.sessions, 45);
  assert.deepStrictEqual(v.coverage.regimes.judged, ['range', 'trend-up', 'unclear']);
  assert.deepStrictEqual(v.coverage.sides.insufficient, []);
  assert.deepStrictEqual(run(full(UP)), v);
  assert.deepStrictEqual(v.measures.byRegime, v.byRegime);
});

test('across conditions: a candidate that helps every judged regime and both sides, with a positive total, is improves', () => {
  const v = run(full(UP));
  assert.strictEqual(v.tier, 'improves', v.reasons.join('; '));
});

test('a candidate that improves the total but adds a blow in one regime is rejected (the blow moved, the total is level)', () => {
  const regs = REG3(90);
  const v = run(pair(90, { base: { regimes: regs, blownDays: [3] }, cand: { regimes: regs, blownDays: [40], net: 130 }, m: mc({ ...BETTER, runDays: 90 }) }));
  assert.strictEqual(v.accepted, false);
  assert.strictEqual(v.tier, 'none');
  assert.match(v.reasons.join(' '), /blows up in regime/);
  assert.strictEqual(v.byRegime[regs[40]].blows.cand, 1);
});

test('a blow that rises on a side rejects too; risk raised is named with its regime and side', () => {
  const p = full(UP);
  p.cand.ledger.rows[4] = { ...p.cand.ledger.rows[4], size: 5, risk: 100 };
  const v = run(p);
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /risk raised in regime/);
  assert.match(v.reasons.join(' '), /risk raised in side/);
  const q = full({ blownDays: [41] });
  assert.match(run(q).reasons.join(' '), /blows up in side/);
});

test('a candidate that helps only long (short no better) is capped at no-harm-screen and says so', () => {
  const rowNets = Array.from({ length: 90 }, (_, i) => (i % 2 ? 100 : 140)); // even days are the long rows
  const v = run(full({ net: 120, rowNets }));
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /helps only long/);
  assert.match(v.reasons.join(' '), /must work long and short/);
});

test('a candidate that helps only one regime is capped at no-harm-screen and names it', () => {
  const nets = Array.from({ length: 90 }, (_, i) => (REG3(90)[i] === 'range' ? 160 : 100));
  const v = run(full({ nets }));
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /helps only range \(3 judged\)/);
});

test('a candidate worse in one judged regime, though the total is up, is capped and says which', () => {
  const nets = Array.from({ length: 90 }, (_, i) => (REG3(90)[i] === 'unclear' ? 90 : 150));
  const v = run(full({ nets }));
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /net \$ is worse in regime unclear -300/);
  assert.strictEqual(v.byRegime.unclear.effect, -300);
});

test('an insufficient bucket is reported with its count and is never a pass', () => {
  const regs = Array.from({ length: 14 }, (_, i) => (i < 4 ? 'rotational' : 'directional'));
  const v = run(pair(14, { base: { regimes: regs }, cand: { regimes: regs, net: 130 } }));
  assert.strictEqual(v.byRegime.rotational.status, 'insufficient');
  assert.strictEqual(v.byRegime.rotational.sessions, 4);
  assert.strictEqual(v.byRegime.directional.status, 'judged');
  assert.deepStrictEqual(v.coverage.regimes.insufficient, [{ regime: 'rotational', sessions: 4 }]);
  // its own effect is positive, but it is not counted as helped: a 90-day pair where the only helped regime is the thin one is not improves
  const thin = Array.from({ length: 90 }, (_, i) => (i < 5 ? 'mixed' : 'range'));
  const nets = Array.from({ length: 90 }, (_, i) => (i < 5 ? 500 : 100));
  const w = run(pair(90, { base: { regimes: thin }, cand: { regimes: thin, nets }, m: mc({ ...BETTER, runDays: 90 }) }));
  assert.strictEqual(w.byRegime.mixed.status, 'insufficient');
  assert.strictEqual(w.tier, 'no-harm-screen');
  assert.match(w.reasons.join(' '), /helps no judged regime/);
});

test('an insufficient bucket still vetoes: a blow in a thin regime rejects', () => {
  const regs = Array.from({ length: 30 }, (_, i) => (i === 7 ? 'mixed' : 'range'));
  const v = run(pair(30, { base: { regimes: regs }, cand: { regimes: regs, blownDays: [7] } }));
  assert.strictEqual(v.byRegime.mixed.status, 'insufficient');
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /blows up in regime mixed/);
});

test('days with no label are their own bucket, unknown; a side with too few sessions caps improves', () => {
  const v = run(pair(90, { cand: UP, m: mc({ ...BETTER, runDays: 90 }) }));
  assert.deepStrictEqual(Object.keys(v.byRegime), ['unknown']);
  assert.strictEqual(v.byRegime.unknown.sessions, 90);
  const p = pair(90, { cand: UP, m: mc({ ...BETTER, runDays: 90 }) });
  for (const x of [p.base, p.cand]) x.ledger.rows = x.ledger.rows.map(r => ({ ...r, side: 'long' }));
  const w = run(p);
  assert.strictEqual(w.tier, 'no-harm-screen');
  assert.match(w.reasons.join(' '), /a side is not judged \(short/);
  assert.deepStrictEqual(w.coverage.sides.judged, ['long']);
});

test('the minimum sessions of a bucket is the screen\'s config number; the two sides must label a day alike', () => {
  const v = run(pair(30));
  assert.strictEqual(v.byRegime.unknown.minSessions, training().screen.minPairs);
  const p = pair(30, { base: { regimes: REG3(30) }, cand: { regimes: REG3(30) } });
  p.cand.days[2].regime = 'range';
  assert.match(run(p).reasons.join(' '), /refused.*different regimes/);
});

test('coverage states the era: the windows judged and the reserved ranges given', () => {
  const p = full(UP);
  const r = [{ from: '2030-01-01', to: '2030-02-01' }];
  const v = run(p, { reserved: r });
  assert.deepStrictEqual(v.coverage.era.reservedRanges, r);
  assert.strictEqual(v.coverage.era.windows.length, 1);
  assert.match(v.coverage.era.windows[0], /^2021-09-01\.\./);
  assert.strictEqual(run(p).coverage.era.reservedRanges, null);
});

test('the breadth number is config: lessonAcceptance.minHelpedRegimes, pinned to only rise', () => {
  const T = require('../../scripts/lib/tunables');
  assert.strictEqual(training().lessonAcceptance.minHelpedRegimes, 2);
  assert.strictEqual(T.PINS.training['lessonAcceptance.minHelpedRegimes'], 2);
  assert.strictEqual(T.SPECS.training.tightenOnly['lessonAcceptance.minHelpedRegimes'], 'up');
  const file = path.join(require('os').tmpdir(), `la-${process.pid}-training.json`);
  const shipped = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'config', 'training.json'), 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...shipped, lessonAcceptance: { minHelpedRegimes: 1 } }));
  try { assert.throws(() => T.load('training', file), /minHelpedRegimes/); } finally { fs.rmSync(file, { force: true }); }
  fs.writeFileSync(file, JSON.stringify(shipped));
  try { assert.strictEqual(T.load('training', file).lessonAcceptance.minHelpedRegimes, 2); } finally { fs.rmSync(file, { force: true }); }
});

// touched and untouched days (every judge day is somewhere in the tuning history: PR 3's touchedDays(window) supplies the list)

const half = n => daysOf(n).filter((_, i) => i % 2 === 0); // every other day is touched

test('byTouched reports touched and untouched apart: sessions, blows, net, effect, with the untouched count in coverage', () => {
  const p = full(UP);
  const v = run(p, { touched: half(90) });
  assert.deepStrictEqual(Object.keys(v.byTouched), ['touched', 'untouched']);
  assert.strictEqual(v.byTouched.touched.sessions, 45);
  assert.strictEqual(v.byTouched.untouched.sessions, 45);
  assert.deepStrictEqual(v.byTouched.untouched.net, { base: 4500, cand: 5400 });
  assert.strictEqual(v.byTouched.untouched.effect, 900);
  assert.deepStrictEqual(v.byTouched.untouched.blows, { base: 0, cand: 0 });
  assert.strictEqual(v.byTouched.untouched.status, 'judged');
  assert.strictEqual(v.coverage.touched.untouchedSessions, 45);
  assert.deepStrictEqual(v.measures.byTouched, v.byTouched);
  assert.strictEqual(v.tier, 'improves', v.reasons.join('; '));
  assert.match(v.reasons.join(' '), /touched days make the baseline's levels in-sample: only relative differences/);
  assert.deepStrictEqual(run(p, { touched: new Set(half(90)) }), v);
});

test('a candidate that helps on touched days but adds a blow on an untouched day is rejected, whatever the total', () => {
  const t = half(90);
  const blown = daysOf(90).findIndex(d => !t.includes(d)); // an untouched day
  const p = full({ net: 130, blownDays: [blown] });
  const v = run(p, { touched: t });
  assert.strictEqual(v.accepted, false);
  assert.strictEqual(v.tier, 'none');
  assert.match(v.reasons.join(' '), /blow\(s\) added on untouched days/);
  assert.strictEqual(v.byTouched.untouched.blows.cand, 1);
});

test('raised risk on a matched entry rejects in either subset, named', () => {
  const t = half(90);
  for (const idx of [0, 1]) { // day 0 is touched, day 1 untouched
    const p = full(UP);
    p.cand.ledger.rows[idx] = { ...p.cand.ledger.rows[idx], size: 5, risk: 100 };
    const v = run(p, { touched: t });
    assert.strictEqual(v.accepted, false);
    assert.match(v.reasons.join(' '), new RegExp(`risk raised on ${idx ? 'untouched' : 'touched'} days`));
  }
});

test('a candidate that helps only on touched days is capped at no-harm-screen: the untouched effect must not be negative', () => {
  const t = half(90);
  const nets = daysOf(90).map(d => (t.includes(d) ? 220 : 90));
  const v = run(full({ nets }), { touched: t });
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /net \$ is worse on the untouched days \(-450\)/);
  assert.strictEqual(v.byTouched.untouched.effect, -450);
});

test('an untouched subset under screen.minPairs is too small to tell: capped at no-harm-screen, with its count', () => {
  const t = daysOf(90).slice(0, 85);
  const v = run(full(UP), { touched: t });
  assert.strictEqual(v.byTouched.untouched.sessions, 5);
  assert.strictEqual(v.byTouched.untouched.status, 'insufficient');
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /untouched subset too small to tell \(5 session\(s\), under 10\)/);
  // a blow on the thin untouched subset still rejects
  const w = run(full({ blownDays: [88] }), { touched: t });
  assert.strictEqual(w.accepted, false);
});

test('touched not given: touched status unknown, capped at no-harm-screen, no table', () => {
  const v = run(full(UP), { touched: undefined });
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.strictEqual(v.byTouched, null);
  assert.strictEqual(v.coverage.touched.status, 'unknown');
  assert.match(v.reasons.join(' '), /touched status unknown/);
});

test('every day touched is an empty untouched subset: too small to tell; an unreadable touched input refuses', () => {
  const v = run(full(UP), { touched: daysOf(90) });
  assert.strictEqual(v.byTouched.untouched.sessions, 0);
  assert.strictEqual(v.tier, 'no-harm-screen');
  for (const bad of ['2021-09-01', [5], ['not-a-day'], {}]) {
    const x = run(full(UP), { touched: bad });
    assert.strictEqual(x.accepted, false, JSON.stringify(bad));
    assert.match(x.reasons.join(' '), /refused.*touched/);
  }
});

test('the touched numbers are config: the untouched minimum is the screen\'s', () => {
  const v = run(pair(12), { touched: [] });
  assert.strictEqual(v.byTouched.untouched.minSessions, training().screen.minPairs);
  assert.match(A.verdictText(run(full(UP), { touched: half(90) })), /\(touched\) .* untouched 45 session/);
});
