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
const { hasSession } = require('../../scripts/lib/prop/splits');
const LD = require('../../scripts/lib/learning/lesson-days');

const ACCOUNT = { name: 'acct', starting_balance: 100000, max_loss: 3000, max_loss_mode: 'trailing_eod', daily_loss_limit: 2000, daily_loss_soft: 1000, sessions: 30, profit_target: 6000 };
const iv = (diff, lo, hi) => ({ diff, lo, hi, level: 0.9, n: 100 });
const ZERO = iv(0, -0.05, 0.05);
const NONE = iv(null, null, null);

/** n weekday session days from 2023-02-01 (practice-train). */
function daysOf(n, from = '2023-02-01') {
  const out = [];
  const d = new Date(`${from}T00:00:00Z`);
  while (out.length < n) {
    if (hasSession(d.toISOString().slice(0, 10))) out.push(d.toISOString().slice(0, 10)); // the exchange calendar the module checks against
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
const endOf = days => new Date(Date.parse(`${days[days.length - 1]}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const rowOf = (day, i, over = {}) => ({ entryAt: `${day}T14:${String(10 + (i % 40)).padStart(2, '0')}:00.000Z`, exitAt: `${day}T15:30:00.000Z`, day, contractId: 'MNQ', side: i % 2 ? 'short' : 'long', size: 3, setup: 's', stopTicks: 40, riskPerContract: 20, risk: 60, net: 40, ...over });

/** One arm: every day a +$net (or `nets[i]`), one trade each, the ledger valid. */
function arm(n, { net = 100, nets = null, blownDays = [], rowOver = {}, from = '2023-02-01', trend = undefined, fourOutcomes = undefined, regimes, rowNets = null, blownSource = undefined } = {}) {
  const days = daysOf(n, from);
  const labels = regimes === false ? null : regimes || days.map((_, i) => ['trend-up', 'range', 'unclear'][i % 3]); // false: unlabelled days
  return {
    ...(blownDays.length || blownSource ? { blownSource: blownSource || 'run' } : {}),
    days: days.map((day, i) => ({ day, net: nets ? nets[i] : net, blown: blownDays.includes(i), ...(labels ? { regime: labels[i] } : {}) })),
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
  // pairRuns' real attempts start on each day with a full attempt behind it: the pair's own days, one start a day.
  const starts = m ? Array.from({ length: Math.max(0, n - ACCOUNT.sessions) }, (_, k) => ({ ...m.starts[k % m.starts.length], start: days[k] })) : null;
  return { label, window: { from: days[0], to: endOf(days) }, base: b, cand: c, ...(m ? { mc: { ...m, starts } } : {}) };
}
/** PR 3's schedule adapter (lesson-days.js: the real judgeWindowsOk and lessonDay), touchedDays from the list given. */
const lessonsFor = (touched = [], over = {}) => ({
  judgeWindowsOk: LD.judgeWindowsOk,
  touchedDays: () => [...touched].map(day => ({ day, sources: ['replay'] })),
  lessonDay: LD.lessonDay,
  ...over,
});
const DEFAULT_LOOKS = [{ kind: 'look', evaluation: 'ev1', role: 'test', purpose: 'judging', candidate: 'cand-1', from: '2025-01-02', to: '2025-04-01' }, { kind: 'result', evaluation: 'ev1', candidate: 'cand-1', role: 'test', result: 'pass' }];
const run = (pairs, opts = {}) => {
  const { touched, lessons, ...extra } = { touched: [], priorJudgments: 0, looks: DEFAULT_LOOKS, candidate: 'cand-1', ...opts };
  return A.accept({ pairs: Array.isArray(pairs) ? pairs : [pairs], account: ACCOUNT, lessons: lessons === undefined ? lessonsFor(touched) : lessons, ...extra });
};
const NO_TOUCHED = { judgeWindowsOk: lessonsFor().judgeWindowsOk, lessonDay: () => 'judge' };
const OOS_WINDOW = { from: '2025-01-02', to: '2025-04-01' };
const GATE_OK = { lookId: 'ev1', candidate: 'cand-1', window: OOS_WINDOW, attempts: 40, passed: 20, blown: 0, ess: 24, months: { '2025-01': { blown: 0 }, '2025-02': { blown: 0 } } };

test('shape of the verdict: { accepted, tier, reasons, measures }, and the tiers are the ladder', () => {
  const v = run(pair(12));
  assert.deepStrictEqual(Object.keys(v).sort(), ['accepted', 'bySide', 'byRegime', 'byTouched', 'coverage', 'fixedBlownDays', 'measures', 'newBlownDays', 'priorJudgments', 'reasons', 'tier'].sort());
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
  const few = run(pair(70, { cand: UP, m: mc({ starts: startsOf(20, 6, 2), runDays: 70 }) }));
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
  const malformed = run(pair(90, { cand: UP, m }), { oos: { ...GATE_OK, attempts: 'x' } });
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
  assert.deepStrictEqual(A.thresholds(ACCOUNT), { screenMinSessions: training().screen.minPairs, fullDaySessions: (training().keepRule.minBlocks + 1) * ACCOUNT.sessions, maxDrawdownWorsePctOfMll: training().lessonAcceptance.maxDrawdownWorsePctOfMll, minWorsenedToReject: training().lessonAcceptance.minWorsenedToReject, exposureTolerancePct: training().lessonAcceptance.exposureTolerancePct, matchSeconds: training().lessonAcceptance.matchSeconds });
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
  p.cand.ledger.rows.push(rowOf(p.cand.days[3].day, 99, { entryAt: `${p.cand.days[3].day}T17:00:00.000Z`, size: 4, risk: 80, net: 0 }));
  const v = run(p);
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /larger than the baseline's largest/);
  // an entry on a day the baseline sat out, of the baseline's usual size, is inside the bounds
  const q = pair(30, { base: { nets: Array.from({ length: 30 }, (_, i) => (i === 3 ? 0 : 100)) }, cand: { net: 100 } });
  q.base.ledger.rows = q.base.ledger.rows.filter(r => r.day !== q.base.days[3].day);
  assert.strictEqual(run(q).accepted, true, run(q).reasons.join('; '));
});

test('(a2) a baseline with no trades leaves the candidate\'s entries nothing to be held to: rejected (fail closed)', () => {
  const p = pair(12, { base: { net: 0 }, cand: { net: 100 } });
  p.base.ledger.rows = [];
  const v = run(p);
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /baseline took no trade/);
  const none = pair(12, { base: { net: 0 }, cand: { net: 0 } });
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

test('(c) non-inferiority: a net $ below the baseline\'s rejects, however noisy the days (the point estimate, not an interval)', () => {
  const nets = Array.from({ length: 30 }, (_, i) => (i % 2 ? -400 : 600));
  const v = run(pair(30, { base: { nets }, cand: { nets: nets.map((x, i) => (i === 1 ? x - 50 : x)) } }));
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /net \$ below the baseline's/);
  const w = run(pair(10, { base: { net: 100 }, cand: { nets: Array.from({ length: 10 }, (_, i) => (i % 2 ? 10 : 150)) } }));
  assert.strictEqual(w.accepted, false);
  assert.strictEqual(w.measures.net.cand, 800);
  const same = run(pair(10, { base: { net: 100 }, cand: { net: 100 } }));
  assert.strictEqual(same.accepted, true);
});

test('(c) a deeper max drawdown than the baseline rejects, and is reported against the account\'s max loss', () => {
  const base = Array.from({ length: 20 }, (_, i) => (i === 5 ? -300 : 100));
  const cand = Array.from({ length: 20 }, (_, i) => (i === 5 ? -500 : i === 6 ? 500 : 100));
  const v = run(pair(20, { base: { nets: base }, cand: { nets: cand } }));
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /drawdown/);
  assert.strictEqual(v.measures.drawdown.base, 300);
  assert.strictEqual(v.measures.drawdown.cand, 500);
  assert.strictEqual(v.measures.drawdown.candShareOfMaxLoss, Math.round((500 / ACCOUNT.max_loss) * 10000) / 10000);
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
  p.cand.ledger.invalid = [{ entryAt: '2023-02-02T14:00:00.000Z', exitAt: '2023-02-02T15:00:00.000Z', side: 'long', size: 1, net: 14, reason: 'no stop bracket (initial stop unknown)' }];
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
  assert.match(run(dup).reasons.join(' '), /duplicate day 2023-02-01/);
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
  const next = daysOf(200)[110];
  const p2 = pair(90, { base: { from: next }, cand: { ...UP, from: next }, m: mc({ ...BETTER, runDays: 90 }), label: 'w2' });
  const v = run([p1, p2]);
  assert.strictEqual(v.tier, 'improves', v.reasons.join('; '));
  assert.strictEqual(v.measures.sessions, 180);
  const dupe = run([p1, pair(90, { cand: UP, m: mc({ ...BETTER, runDays: 90 }), label: 'again' })]);
  assert.strictEqual(dupe.accepted, false);
  assert.match(dupe.reasons.join(' '), /refused.*more than one/);
});

// days: sealed, reserved, lesson sources

const windowAt = (from, n = 12) => pair(n, { base: { from }, cand: { from } });

test('windows by use (the schedule v3): judge-1 and judge-2 may judge; a learn, held, sealed or unlisted window is refused as no judging window', () => {
  for (const from of ['2023-02-01', '2023-07-03']) assert.strictEqual(run(windowAt(from)).accepted, true, from);
  for (const [what, from] of [['learn (teach)', '2021-09-01'], ['never (gallery-dev)', '2022-08-01'], ['never (gallery-test)', '2022-11-01'], ['never (paired-and-buffer)', '2024-02-01'], ['sealed (test)', '2025-03-03'], ['practice-validate', '2024-08-01']]) {
    const v = run(windowAt(from));
    assert.strictEqual(v.accepted, false, what);
    assert.match(v.reasons.join(' '), /refused.*not a judging window/, what);
  }
});

test('windows by use: a window mixing judge and never days (the end of judge-2 into paired-and-buffer) is refused', () => {
  const p = windowAt('2023-11-20', 14);
  assert.ok(p.base.days[p.base.days.length - 1].day >= '2023-12-01');
  refusedWith(run(p), /refused.*not a judging window/);
});

test('windows by use: a window across the practice-train edge or outside the schedule is refused', () => {
  refusedWith(run(windowAt('2024-06-17')), /refused/);
  refusedWith(run(windowAt('2019-03-04')), /refused/);
});

test('the adapter is wired: the verdict says the schedule was the adapter\'s, and the real lesson-days touchedDays/lessonDay feed it', () => {
  const v = run(pair(90, { cand: UP, m: mc({ ...BETTER, runDays: 90 }) }), { lessons: { judgeWindowsOk: LD.judgeWindowsOk, lessonDay: LD.lessonDay, touchedDays: w => LD.touchedDays(w, { strength: 'strong' }) } });
  assert.strictEqual(v.coverage.era.schedule, 'adapter');
  assert.ok(v.byTouched, 'touched days from lesson-days.js');
  assert.strictEqual(v.byTouched.touched.sessions + v.byTouched.untouched.sessions, 90);
  const none = run(windowAt('2023-02-01'), { lessons: null });
  assert.strictEqual(none.coverage.era.schedule, 'unavailable');
  assert.match(none.reasons.join(' '), /schedule provenance unavailable/);
});

test('without the adapter the window guard asks assertUse for the judge use: a teach window is refused, a judge window passes', () => {
  refusedWith(run(windowAt('2021-09-01'), { lessons: null }), /refused.*the window 2021-09-01/);
  assert.strictEqual(run(windowAt('2023-02-01'), { lessons: null }).accepted, true);
});

test('lesson source days are learn days: a judged day among them refuses; days of the teach range never collide with a judge window', () => {
  const p = windowAt('2023-02-01');
  assert.strictEqual(run(p, { lessonDays: ['2021-06-01', '2022-03-01'] }).accepted, true);
  refusedWith(run(p, { lessonDays: [p.base.days[2].day] }), /refused.*source day/);
  assert.strictEqual(LD.lessonDay('2021-06-01'), 'learn');
});

test('a window outside the schedule is refused', () => {
  const v = run(pair(12, { base: { from: '2019-03-04' }, cand: { from: '2019-03-04' } }));
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /refused/);
});

test('the schedule adapter decides the window: judgeWindowsOk not ok refuses with its reason; the module states no role of its own', () => {
  const p = pair(12);
  const no = { ...lessonsFor(), judgeWindowsOk: () => ({ ok: false, why: 'a held day (tuned the skills)' }) };
  const v = run(p, { lessons: no });
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /refused.*held day/);
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'lib', 'learning', 'lesson-acceptance.js'), 'utf8');
  assert.ok(!/rolesBetween|practice-train/.test(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'restates a role');
  // an adapter that lacks the function, or answers with no verdict, refuses
  for (const bad of [{ ...lessonsFor(), judgeWindowsOk: () => ({ ok: 'yes' }) }, { ...lessonsFor(), judgeWindowsOk: undefined }, { ...lessonsFor(), judgeWindowsOk: () => ({}) }, { ...lessonsFor(), judgeWindowsOk: () => null }]) assert.strictEqual(run(p, { lessons: bad }).accepted, false);
});

test('a judged day the schedule calls a learn or held day refuses', () => {
  const p = pair(12);
  const v = run(p, { lessons: { ...lessonsFor(), lessonDay: d => (d === p.base.days[3].day ? 'learn' : 'judge') } });
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /refused.*learn day/);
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
  assert.deepStrictEqual(v.byRegime.range, { sessions: 30, status: 'judged', minSessions: 10, blows: { base: 0, cand: 0 }, newBlownDays: [], fixedBlownDays: [], riskRaised: 0, net: { base: 3000, cand: 3600 }, effect: 600 });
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
  const v = run(full({ nets: rowNets }));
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
  const v = run(pair(90, { base: { regimes: false }, cand: { ...UP, regimes: false }, m: mc({ ...BETTER, runDays: 90 }) }));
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
  const v = run(pair(30, { base: { regimes: false }, cand: { regimes: false } }));
  assert.strictEqual(v.byRegime.unknown.minSessions, training().screen.minPairs);
  const p = pair(30, { base: { regimes: REG3(30) }, cand: { regimes: REG3(30) } });
  p.cand.days[2].regime = 'range';
  assert.match(run(p).reasons.join(' '), /refused.*different regimes/);
});

test('coverage states the era: the windows judged and that the schedule adapter judged them', () => {
  const v = run(full(UP));
  assert.strictEqual(v.coverage.era.windows.length, 1);
  assert.match(v.coverage.era.windows[0], /^2023-02-01\.\./);
  assert.strictEqual(v.coverage.era.schedule, 'adapter');
  assert.strictEqual(run(full(UP), { lessons: null }).coverage.era.schedule, 'unavailable');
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
  const v = run(full(UP), { lessons: NO_TOUCHED });
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.strictEqual(v.byTouched, null);
  assert.strictEqual(v.coverage.touched.status, 'unknown');
  assert.match(v.reasons.join(' '), /touched status unknown/);
});

test('every day touched is an empty untouched subset: too small to tell; an unreadable touched input refuses', () => {
  const v = run(full(UP), { touched: daysOf(90) });
  assert.strictEqual(v.byTouched.untouched.sessions, 0);
  assert.strictEqual(v.tier, 'no-harm-screen');
  for (const bad of ['2023-02-01', [5], [{ day: 'not-a-day' }], {}, null]) {
    const x = run(full(UP), { lessons: { ...lessonsFor(), touchedDays: () => bad } });
    assert.strictEqual(x.accepted, false, JSON.stringify(bad));
    assert.match(x.reasons.join(' '), /refused.*touched/);
  }
});

test('the touched numbers are config: the untouched minimum is the screen\'s', () => {
  const v = run(pair(12), { touched: [] });
  assert.strictEqual(v.byTouched.untouched.minSessions, training().screen.minPairs);
  assert.match(A.verdictText(run(full(UP), { touched: half(90) })), /\(touched\) .* untouched 45 session/);
});

// ---- review round: fail-opens closed (every input below was a fail-open before) ----

const row = (day, i, over = {}) => rowOf(day, i, over);
/** The candidate's rows rebuilt from its days. */
const withRows = (p, fn) => { p.cand.ledger.rows = p.cand.days.flatMap((d, i) => fn(d.day, i, d.net)); return p; };
const refusedWith = (v, re) => { assert.strictEqual(v.accepted, false); assert.strictEqual(v.tier, 'none'); assert.match(v.reasons.join(' '), re); };

test('1 reconcile: the day\'s ledger rows must sum to its day net in each arm; an empty ledger with nets present refuses', () => {
  const empty = pair(12, { base: { net: 100 }, cand: { net: 150 } }); empty.cand.ledger.rows = [];
  refusedWith(run(empty), /refused.*reconcile/);
  const off = pair(12); off.cand.ledger.rows[3] = { ...off.cand.ledger.rows[3], net: 99 };
  refusedWith(run(off), /refused.*candidate.*reconcile/);
  const offBase = pair(12); offBase.base.ledger.rows[5] = { ...offBase.base.ledger.rows[5], net: 1 };
  refusedWith(run(offBase), /refused.*baseline.*reconcile/);
  const noRows = pair(12); noRows.base.ledger.rows = noRows.base.ledger.rows.filter((_, i) => i !== 2); // day 2 nets 100 with no row
  refusedWith(run(noRows), /refused.*baseline.*reconcile/);
});

test('1 reconcile: a day with no trades nets zero and is fine; a blow flagged on it is named and attributed to its regime and the total', () => {
  const regs = REG3(12);
  const p = pair(12, { base: { regimes: regs, nets: Array.from({ length: 12 }, (_, i) => (i === 4 ? 0 : 100)) }, cand: { regimes: regs, blownDays: [4], nets: Array.from({ length: 12 }, (_, i) => (i === 4 ? 0 : 100)) } });
  for (const x of [p.base, p.cand]) x.ledger.rows = x.ledger.rows.filter(r => r.day !== p.base.days[4].day);
  const v = run(p);
  assert.strictEqual(v.accepted, false);
  assert.deepStrictEqual(v.newBlownDays, [p.base.days[4].day]);
  assert.strictEqual(v.byRegime[regs[4]].blows.cand, 1);
  assert.deepStrictEqual(v.measures.blows, { base: 0, cand: 1 });
  assert.match(v.reasons.join(' '), new RegExp(`new blown day.*${p.base.days[4].day}`));
});

test('1 a row net that is not a number refuses (a string would concatenate into a false reconcile)', () => {
  const p = pair(12); p.cand.ledger.rows[2] = { ...p.cand.ledger.rows[2], net: '100' };
  refusedWith(run(p), /refused.*no usable initial risk, size, net or day/);
});

test('2 duplicates: a repeated (day, side, contract, entry time) key refuses in either arm; doubling every trade on its key refuses', () => {
  const dup = pair(12, { base: { net: 100 }, cand: { net: 200 } });
  dup.cand.ledger.rows = dup.cand.ledger.rows.flatMap(r => [{ ...r, net: 100 }, { ...r, net: 100 }]);
  refusedWith(run(dup), /refused.*duplicate/);
  const b = pair(12); b.base.ledger.rows.push({ ...b.base.ledger.rows[0], net: 0 });
  refusedWith(run(b), /refused.*baseline.*duplicate/);
});

test('2 exposure: splitting each trade in two at +1s and +2s doubles the day\'s initial risk: rejected', () => {
  const p = pair(12, { base: { net: 100 }, cand: { net: 100 } });
  withRows(p, (day, i, net) => [row(day, i, { entryAt: `${day}T14:10:01.000Z`, net: net / 2 }), row(day, i, { entryAt: `${day}T14:10:02.000Z`, net: net / 2 })]);
  const v = run(p);
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /risk raised: the window's total initial risk \$1440 against the baseline's \$720/);
});

test('2 exposure: more trades a day than the baseline\'s busiest day, with the total and the mean inside tolerance, is a named cap, not a veto', () => {
  const p = pair(12, { base: { net: 100 }, cand: { net: 100 } });
  withRows(p, (day, i, net) => [0, 1, 2].map(k => row(day, i, { entryAt: `${day}T14:1${k}:30.000Z`, size: 1, risk: 20, net: net / 3 })));
  const v = run(p);
  assert.strictEqual(v.accepted, true, v.reasons.join('; '));
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /3 trades a day against the baseline's busiest day of 1 \(first on [\d-]+\): at most a screen/);
});

test('2 exposure: trading a day the baseline sat out is allowed within the bounds; no "baseline took no trade", no "matched" for an unmatched entry', () => {
  const nets = Array.from({ length: 12 }, (_, i) => (i === 3 ? 0 : 100));
  const p = pair(12, { base: { nets }, cand: { net: 100 } });
  p.base.ledger.rows = p.base.ledger.rows.filter(r => r.day !== p.base.days[3].day);
  const v = run(p);
  assert.strictEqual(v.accepted, true, v.reasons.join('; '));
  assert.ok(!/baseline took no trade|matched/.test(v.reasons.join(' ')));
  assert.ok(Object.values(v.byRegime).every(x => x.riskRaised === 0));
  assert.strictEqual(v.measures.risk.extra, 1);
});

test('2 exposure: an unmatched entry is never reported as matched; a raised matched entry is counted once across regime and side', () => {
  const regs = REG3(30);
  const p = pair(30, { base: { regimes: regs }, cand: { regimes: regs } });
  p.cand.ledger.rows[4] = { ...p.cand.ledger.rows[4], size: 5, risk: 100, riskPerContract: 20 };
  const v = run(p);
  assert.strictEqual(v.byRegime[regs[4]].riskRaised, 1);
  assert.strictEqual(sumOf(Object.values(v.bySide).map(x => x.riskRaised)), 1);
  assert.strictEqual(sumOf(Object.values(v.byRegime).map(x => x.riskRaised)), 1);
  const q = pair(12, { base: { net: 100 }, cand: { net: 100 } });
  q.cand.ledger.rows[0] = { ...q.cand.ledger.rows[0], entryAt: '2023-02-01T18:00:00.000Z', size: 9, risk: 180 };
  assert.ok(!/matched entr/.test(run(q).reasons.join(' ')), 'an unmatched entry called matched');
});
const sumOf = xs => xs.reduce((a, b) => a + b, 0);

test('3 provenance: without the schedule adapter the verdict says so and caps at no-harm-screen (the window still fails closed on main\'s schedule)', () => {
  const v = run(full(UP), { lessons: null });
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /schedule provenance unavailable/);
  refusedWith(run(pair(12, { base: { from: '2025-03-03' }, cand: { from: '2025-03-03' } }), { lessons: null }), /refused.*sealed|refused/);
});

test('3 provenance: touched, reserved and the like are not inputs: they come from the schedule adapter, and passing them refuses', () => {
  for (const extra of [{ touched: [] }, { reserved: [] }]) {
    const v = A.accept({ pairs: [pair(12)], account: ACCOUNT, lessons: lessonsFor(), priorJudgments: 0, ...extra });
    refusedWith(v, /refused.*schedule adapter/);
  }
});

test('3 provenance: touched days come from the adapter\'s touchedDays(window), once per window', () => {
  const calls = [];
  const lessons = { ...lessonsFor(), touchedDays: (w, o) => { calls.push([w, o]); return [{ day: '2023-02-01', sources: ['replay'] }]; } };
  const v = run(pair(12), { lessons });
  assert.strictEqual(calls.length, 1);
  assert.deepStrictEqual(calls[0][0], { from: '2023-02-01', to: endOf(daysOf(12)) });
  assert.strictEqual(v.byTouched.touched.sessions, 1);
});

test('3 provenance: an out-of-sample result must carry a lookId found in the look ledger as a sealed judging look; else refused', () => {
  const p = pair(90, { cand: UP, m: mc({ ...BETTER, runDays: 90 }) });
  const mk = over => ({ kind: 'look', purpose: 'judging', candidate: 'cand-1', from: OOS_WINDOW.from, to: OOS_WINDOW.to, ...over });
  const looks = [mk({ evaluation: 'ev1', role: 'test' }), { kind: 'result', evaluation: 'ev1', candidate: 'cand-1', role: 'test', result: 'pass' }, mk({ evaluation: 'ev2', role: 'practice-validate' }), mk({ evaluation: 'ev3', role: 'test', purpose: 'reasoning-fix' })];
  const ok = run(p, { oos: GATE_OK, looks });
  assert.strictEqual(ok.tier, 'promotable-evidence', ok.reasons.join('; '));
  refusedWith(run(p, { oos: { ...GATE_OK, lookId: undefined }, looks }), /refused.*lookId/);
  refusedWith(run(p, { oos: { ...GATE_OK, lookId: 'nope' }, looks }), /refused.*no judging look/);
  refusedWith(run(p, { oos: { ...GATE_OK, lookId: 'ev2' }, looks }), /refused.*not an out-of-sample look/);
  refusedWith(run(p, { oos: { ...GATE_OK, lookId: 'ev3' }, looks }), /refused.*no judging look/); // a reasoning-fix look hides outcomes
  refusedWith(run(p, { oos: GATE_OK, looks: undefined }), /refused.*look ledger/);
  refusedWith(run(p, { oos: {}, looks }), /refused/);
  refusedWith(run(p, { oos: GATE_OK, looks: 'x' }), /refused.*look ledger/);
});

test('3 provenance: the attempts must be on the arms\' exact day set: starts on other days (same count) refuse', () => {
  const p = pair(90, { cand: UP, m: mc({ ...BETTER, runDays: 90 }) });
  p.mc.starts[10] = { ...p.mc.starts[10], start: '2030-01-02' };
  refusedWith(run(p), /refused.*attempts.*start/);
  const q = pair(90, { cand: UP, m: mc({ ...BETTER, runDays: 90 }) });
  q.mc.starts.pop();
  refusedWith(run(q), /refused.*attempts.*start/);
  const r = pair(90, { cand: UP, m: mc({ ...BETTER, runDays: 90 }) });
  r.mc.starts.reverse();
  refusedWith(run(r), /refused.*attempts.*start/);
});

test('4 lessonDays must be an array or Set of valid dates; anything else refuses; an entry that is no date refuses', () => {
  const p = pair(12);
  for (const bad of ['2023-02-03', 5, {}, [5], ['not-a-day'], [null], new Set(['x'])]) refusedWith(run(p, { lessonDays: bad }), /refused.*lessonDays/);
  assert.strictEqual(run(p, { lessonDays: new Set(['2021-06-01']) }).accepted, true);
  refusedWith(run(p, { lessonDays: new Set([p.base.days[2].day]) }), /refused.*source day/);
  assert.strictEqual(run(p).accepted, true); // absent: none
});

test('5 net non-inferiority: the point estimate below zero rejects (1000 to 800), and the printed reason is true', () => {
  const v = run(pair(10, { base: { net: 100 }, cand: { nets: Array.from({ length: 10 }, (_, i) => (i % 2 ? 10 : 150)) } }));
  refusedWith(v, /net \$ below the baseline's \(800 against 1000\)/);
});

test('5 drawdown tolerance: the candidate may exceed the baseline\'s max drawdown by lessonAcceptance.maxDrawdownWorsePctOfMll of the max loss, no more', () => {
  const pct = training().lessonAcceptance.maxDrawdownWorsePctOfMll;
  const allowed = (ACCOUNT.max_loss * pct) / 100;
  assert.ok(allowed > 0);
  const mk = extra => pair(20, { base: { nets: Array.from({ length: 20 }, (_, i) => (i === 5 ? -300 : 100)) }, cand: { nets: Array.from({ length: 20 }, (_, i) => (i === 5 ? -300 - extra : i === 6 ? 100 + extra * 2 : 100)) } });
  const within = run(mk(allowed));
  assert.strictEqual(within.accepted, true, within.reasons.join('; '));
  assert.strictEqual(within.measures.drawdown.allowedWorse, allowed);
  assert.ok(!/drawdown not worse/.test(within.reasons.join(' ')), 'prints "not worse" for a worse drawdown');
  assert.match(within.reasons.join(' '), /drawdown within/);
  const beyond = run(mk(allowed + 1));
  refusedWith(beyond, /a deeper drawdown: \$\d+ against the baseline's \$300 \(more than the allowed \$/);
});

test('5 the drawdown tolerance is config: the key, its tighten-only pin (down) and the golden entry', () => {
  const T = require('../../scripts/lib/tunables');
  const key = 'lessonAcceptance.maxDrawdownWorsePctOfMll';
  assert.strictEqual(T.PINS.training[key], training().lessonAcceptance.maxDrawdownWorsePctOfMll);
  assert.strictEqual(T.SPECS.training.tightenOnly[key], 'down');
  assert.ok(require('../fixtures/config/pre-move.json').training[key]);
  const file = path.join(require('os').tmpdir(), `la2-${process.pid}-training.json`);
  const shipped = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'config', 'training.json'), 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...shipped, lessonAcceptance: { ...shipped.lessonAcceptance, maxDrawdownWorsePctOfMll: shipped.lessonAcceptance.maxDrawdownWorsePctOfMll + 1 } }));
  try { assert.throws(() => T.load('training', file), /maxDrawdownWorsePctOfMll/); } finally { fs.rmSync(file, { force: true }); }
});

test('6 completeness: every calendar session in [from, to) must be in both arms; a day dropped from both arms refuses', () => {
  const all = daysOf(13);
  const keep = all.filter((_, i) => i !== 6);
  const b = arm(12, {}); const c = arm(12, {});
  for (const x of [b, c]) { x.days = x.days.map((d, i) => ({ ...d, day: keep[i] })); x.ledger.rows = x.ledger.rows.map((r, i) => ({ ...r, day: keep[i], entryAt: `${keep[i]}T14:10:00.000Z` })); }
  refusedWith(run({ label: 'w', window: { from: all[0], to: endOf(all) }, base: b, cand: c }), /refused.*calendar.*missing/);
});

test('6 completeness: a day the calendar does not list refuses; the calendar is an injected adapter', () => {
  const p = pair(12);
  const days = p.base.days.map(d => d.day);
  assert.strictEqual(run(p, { calendar: () => days }).accepted, true);
  refusedWith(run(p, { calendar: () => days.slice(1) }), /refused.*calendar.*not a session/);
  refusedWith(run(p, { calendar: () => [...days, '2023-02-04'] }), /refused.*calendar.*missing/);
  refusedWith(run(p, { calendar: () => 'x' }), /refused.*calendar/);
});

test('7 leading measures: two worsened refuse; exactly one is a named cap; chop 3 to 12 with the rest flat is a cap; caught 8 to 2 with share up is a cap', () => {
  const chop = trendOf(8, 12, 30, 3, 0);
  const two = run(pair(30, { base: { trend: trendOf(8, 12, 30) }, cand: { trend: trendOf(6, 9, 30, 4, 0) } }));
  refusedWith(two, /\(d\) leading measures worsened: trends caught 8 to 6, share kept 0\.4 to 0\.3, chop entries 0 to 4/);
  const pc = pair(90, { cand: { ...UP, trend: trendOf(8, 12, 30, 12, 0) }, base: { trend: chop }, m: mc({ ...BETTER, runDays: 90 }) });
  const c = run(pc);
  assert.strictEqual(c.accepted, true);
  assert.strictEqual(c.tier, 'no-harm-screen');
  assert.match(c.reasons.join(' '), /\(d\) one leading measure worsened: chop entries 3 to 12/);
  const pk = pair(90, { cand: { ...UP, trend: trendOf(2, 11, 30, 0, 0) }, base: { trend: trendOf(8, 10, 30, 0, 0) }, m: mc({ ...BETTER, runDays: 90 }) });
  const k = run(pk);
  assert.strictEqual(k.tier, 'no-harm-screen');
  assert.match(k.reasons.join(' '), /\(d\) one leading measure worsened: trends caught 8 to 2/);
});

test('8 blown days by name: a day the candidate blows and the baseline did not rejects per day, though the totals are level; fixed days are named', () => {
  const regs = REG3(30);
  const v = run(pair(30, { base: { regimes: regs, blownDays: [2] }, cand: { regimes: regs, blownDays: [9] } }));
  const d = daysOf(30);
  assert.strictEqual(v.accepted, false);
  assert.deepStrictEqual(v.newBlownDays, [d[9]]);
  assert.deepStrictEqual(v.fixedBlownDays, [d[2]]);
  assert.deepStrictEqual(v.measures.blows, { base: 1, cand: 1 });
  assert.match(v.reasons.join(' '), new RegExp(`new blown day\\(s\\) ${d[9]}`));
  assert.deepStrictEqual(v.byRegime[regs[9]].newBlownDays, [d[9]]);
  assert.deepStrictEqual(v.byRegime[regs[2]].fixedBlownDays, [d[2]]);
  const fixedOnly = run(pair(30, { base: { blownDays: [2] }, cand: {} }));
  assert.strictEqual(fixedOnly.accepted, true);
  assert.deepStrictEqual(fixedOnly.fixedBlownDays, [d[2]]);
  assert.deepStrictEqual(fixedOnly.newBlownDays, []);
});

test('9 repeated looks: priorJudgments is carried; unknown caps at no-harm-screen; a bad count refuses', () => {
  const v = run(full(UP), { priorJudgments: 2 });
  assert.strictEqual(v.priorJudgments, 2);
  assert.strictEqual(v.tier, 'improves');
  assert.match(v.reasons.join(' '), /conditional on 2 prior judgment\(s\) of these windows/);
  const u = run(full(UP), { priorJudgments: undefined });
  assert.strictEqual(u.tier, 'no-harm-screen');
  assert.strictEqual(u.priorJudgments, null);
  assert.match(u.reasons.join(' '), /prior judgment count unknown/);
  for (const bad of [-1, 1.5, '2', NaN]) refusedWith(run(full(UP), { priorJudgments: bad }), /refused.*priorJudgments/);
});

test('10 the total must be positive: judged regimes up but a thin regime down to a zero total is a screen, not improves', () => {
  const regs = Array.from({ length: 90 }, (_, i) => (i < 9 ? 'mixed' : ['trend-up', 'range', 'unclear'][i % 3]));
  const nets = Array.from({ length: 90 }, (_, i) => (i < 9 ? -8 : 112)); // the 9 thin days give back what the 81 others gained
  const p = pair(90, { base: { regimes: regs }, cand: { regimes: regs, nets }, m: mc({ ...BETTER, runDays: 90 }) });
  const v = run(p);
  assert.strictEqual(v.measures.net.cand, v.measures.net.base);
  assert.strictEqual(v.byRegime.mixed.status, 'insufficient');
  assert.strictEqual(v.tier, 'no-harm-screen', v.reasons.join('; '));
  assert.match(v.reasons.join(' '), /the total net \$ is not positive/);
});

test('10 a diagnostic score never reaches improves, even with every gain', () => {
  const v = run(pair(90, { cand: UP, m: mc({ ...BETTER, score: 'diagnostic (setup-focused)', runDays: 90 }) }));
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /diagnostic score/);
});


// ---- narrow review: the exposure bound, the key dodge, baseline flags, regimes, oos binding, mc outcomes ----

/** Arms from rows: day nets are the rows' sums, so the ledger reconciles; labels cycle through three regimes. */
function armRows(days, rows, { regimes, blownSource, blownDays = [] } = {}) {
  const net = d => Math.round(rows.filter(r => r.day === d).reduce((a, r) => a + r.net, 0) * 1e4) / 1e4;
  const labels = regimes === false ? null : regimes || days.map((_, i) => ['trend-up', 'range', 'unclear'][i % 3]);
  return { ...(blownSource ? { blownSource } : {}), days: days.map((day, i) => ({ day, net: net(day), blown: blownDays.includes(i), ...(labels ? { regime: labels[i] } : {}) })), ledger: { rows, invalid: [], open: [] } };
}
const D90 = daysOf(90);
const pairRows = (b, c, over = {}) => ({ label: 'w', window: { from: D90[0], to: endOf(D90) }, base: b, cand: c, mc: pair(90, { m: mc({ ...BETTER, runDays: 90 }) }).mc, ...over });
const tot = a => a.ledger.rows.reduce((x, r) => x + r.risk, 0);

test('1 exposure (N2): five trades every day against a baseline with one five-trade day is 4.79x the risk: vetoed on the total', () => {
  const br = D90.flatMap((x, i) => (i === 40 ? [0, 1, 2, 3, 4].map(k => row(x, k, { side: 'long', entryAt: `${x}T14:1${k}:00.000Z`, net: 20 })) : [row(x, i, { net: 100 })]));
  const cr = D90.flatMap(x => [0, 1, 2, 3, 4].map(k => row(x, k, { side: k % 2 ? 'short' : 'long', entryAt: `${x}T15:2${k}:00.000Z`, net: 24 })));
  const b = armRows(D90, br); const c = armRows(D90, cr);
  assert.ok(tot(c) / tot(b) > 4.7);
  const v = run(pairRows(b, c));
  refusedWith(v, /risk raised: the window's total initial risk \$27000 against the baseline's \$5640/);
});

test('1 exposure: a legitimate +10% more trades (inside the tolerance) is not vetoed; the busiest day is a named cap', () => {
  const tol = training().lessonAcceptance.exposureTolerancePct;
  assert.strictEqual(tol, 10);
  const br = D90.map((x, i) => row(x, i, { net: 100 }));
  const extra = D90.slice(0, 9).map((x, i) => row(x, i, { entryAt: `${x}T17:00:00.000Z`, net: 10 }));
  const b = armRows(D90, br); const c = armRows(D90, [...br, ...extra]);
  const v = run(pairRows(b, c));
  assert.strictEqual(v.accepted, true, v.reasons.join('; '));
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /2 trades a day against the baseline's busiest day of 1 \(first on [\d-]+\): at most a screen/);
  // over the tolerance (+11 trades of 90) is a veto
  const c2 = armRows(D90, [...br, ...D90.slice(0, 11).map((x, i) => row(x, i, { entryAt: `${x}T17:00:00.000Z`, net: 10 }))]);
  refusedWith(run(pairRows(b, c2)), /the window's total initial risk/);
});

test('1 exposure: the mean initial risk per trade is bounded too: dropping the small trades and keeping the big ones concentrates risk', () => {
  const br = D90.map((x, i) => row(x, i, { size: i % 2 ? 1 : 3, riskPerContract: 20, risk: i % 2 ? 20 : 60, net: 100 }));
  const cr = D90.filter((_, i) => i % 2 === 0).map((x, k) => row(x, k * 2, { size: 3, risk: 60, net: 200 }));
  const b = armRows(D90, br); const c = armRows(D90, cr);
  assert.ok(tot(c) < tot(b));
  refusedWith(run(pairRows(b, c)), /the mean initial risk per trade \$60 against the baseline's \$40/);
});

test('1 exposure: a day\'s summed initial risk above the account\'s daily stop is a veto (read from the account, not the baseline)', () => {
  const br = D90.flatMap(x => Array.from({ length: 6 }, (_, k) => row(x, k, { entryAt: `${x}T14:1${k}:00.000Z`, net: 10 })));
  const cr = D90.flatMap((x, i) => Array.from({ length: i === 10 ? 18 : i < 22 && i !== 10 ? 5 : 6 }, (_, k) => row(x, k, { entryAt: `${x}T14:${10 + k}:00.000Z`, net: 10 })));
  const b = armRows(D90, br); const c = armRows(D90, cr);
  assert.ok(tot(c) <= tot(b) * 1.1);
  refusedWith(run(pairRows(b, c)), /risk raised: a day's initial risk \$1080 \(2023-02-\d\d\) above the account's daily stop \$1000/);
  const noStop = A.accept({ pairs: [pairRows(b, c)], account: { ...ACCOUNT, daily_loss_soft: 0, daily_loss_limit: 0 }, lessons: lessonsFor(), priorJudgments: 0 });
  refusedWith(noStop, /refused.*daily/);
});

test('2 key dodge (N1): entryAt +1ms and a renamed contract do not hide a 3x size: matched within matchSeconds on the contract root', () => {
  const br = D90.map((x, i) => row(x, i, { size: i === 40 ? 3 : 1, risk: i === 40 ? 60 : 20, net: i === 40 ? 120 : 40 }));
  const shifted = D90.map((x, i) => row(x, i, { size: 3, risk: 60, net: 120, entryAt: rowOf(x, i).entryAt.replace(':00.000Z', ':00.001Z') }));
  const renamed = D90.map((x, i) => row(x, i, { size: 3, risk: 60, net: 120, contractId: 'MNQ:2021-12' }));
  for (const cr of [shifted, renamed]) {
    const v = run(pairRows(armRows(D90, br), armRows(D90, cr)));
    assert.strictEqual(v.accepted, false);
    assert.match(v.reasons.join(' '), /on matched entry .* size 3 against the baseline's 1/);
  }
});

test('2 key dodge: an entry matches within lessonAcceptance.matchSeconds of the baseline\'s on the same day, side and root; beyond it is unmatched', () => {
  const sec = training().lessonAcceptance.matchSeconds;
  const br = D90.map((x, i) => row(x, i, { net: 100 }));
  const at = (x, i, ds) => new Date(Date.parse(rowOf(x, i).entryAt) + ds * 1000).toISOString();
  const near = D90.map((x, i) => row(x, i, { size: 4, risk: 80, net: 100, entryAt: at(x, i, sec) }));
  assert.match(run(pairRows(armRows(D90, br), armRows(D90, near))).reasons.join(' '), /matched entry/);
  const far = D90.map((x, i) => row(x, i, { size: 4, risk: 80, net: 100, entryAt: at(x, i, sec + 1) }));
  const v = run(pairRows(armRows(D90, br), armRows(D90, far)));
  assert.strictEqual(v.accepted, false);
  assert.ok(!/matched entry/.test(v.reasons.join(' ')));
  assert.match(v.reasons.join(' '), /an entry the baseline did not take/);
});

test('2 key dodge: an unmatched entry is held to the baseline\'s same-day same-side sizes, or its median size on a day it sat out', () => {
  const br = D90.map((x, i) => (i < 30 ? null : row(x, i, { size: 1, risk: 20, net: 40 }))).filter(Boolean);
  const idle = D90.slice(0, 30).map((x, i) => row(x, i, { size: 3, risk: 60, net: 120, contractId: 'MNQ:2021-12' }));
  const v = run(pairRows(armRows(D90, br.map(r => r)), armRows(D90, [...br, ...idle].map(r => ({ ...r })))));
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /sat out|median/);
  // the baseline's median size is not exceeded: allowed
  const ok = D90.slice(0, 5).map((x, i) => row(x, i, { size: 1, risk: 20, net: 40 }));
  const w = run(pairRows(armRows(D90, br), armRows(D90, [...br, ...ok])));
  assert.strictEqual(w.accepted, true, w.reasons.join('; '));
  // same day, same side: held to that day's size
  const b2 = D90.map(x => row(x, 0, { side: 'long', size: 1, risk: 20, net: 40 }));
  const c2 = [...b2, ...D90.slice(0, 5).map(x => row(x, 0, { side: 'long', size: 3, risk: 60, net: 120, entryAt: `${x}T18:00:00.000Z` }))];
  assert.match(run(pairRows(armRows(D90, b2), armRows(D90, c2))).reasons.join(' '), /larger than the baseline's .*that day/);
});

test('3 baseline blown flag (N5): a flag the run did not record, on a day the candidate blows by its nets, refuses; the nets decide', () => {
  const nb = D90.map((_, i) => (i >= 60 && i < 64 ? -850 : 100));
  const nc = D90.map((_, i) => (i === 15 ? -3500 : i === 16 ? 3700 : i >= 60 && i < 64 ? -850 : 100));
  const b = arm(90, { nets: nb }); b.days[15].blown = true; // a baseline flag with no provenance
  refusedWith(run({ ...pair(90, { base: { nets: nb }, cand: { nets: nc } }), base: b }), /refused.*blown flag on 2023-\d\d-\d\d.*blownSource/);
  const noFlag = run(pair(90, { base: { nets: nb }, cand: { nets: nc } }));
  assert.strictEqual(noFlag.accepted, false);
  assert.deepStrictEqual(noFlag.newBlownDays, [D90[15]]);
  // a candidate's flag the nets do not support refuses too
  const c2 = arm(90, { net: 100 }); c2.days[3].blown = true;
  refusedWith(run({ ...pair(90), cand: c2 }), /refused.*candidate.*blown flag/);
});

test('3 baseline blown flag: flags with the arm\'s own provenance (blownSource run) are honoured; the same day is no new blown day', () => {
  const nc = D90.map((_, i) => (i === 15 ? -3500 : i === 16 ? 3700 : 100));
  const b = arm(90, { net: 100, blownDays: [15] }); // blownSource 'run' is set by blownDays
  const v = run({ ...pair(90, { cand: { nets: nc } }), base: b });
  assert.deepStrictEqual(v.newBlownDays, []);
  assert.deepStrictEqual(v.measures.blows, { base: 1, cand: 1 });
});

test('4 regimes: losing days split into small buckets are pooled into one other bucket and cannot hide (not improves)', () => {
  const regs = D90.map((_, i) => (i % 2 ? 'trend-up' : `r${i % 5}`)); // 45 losing days in five buckets of 9
  const nets = D90.map((_, i) => (i % 2 ? 160 : 90));
  const v = run(pair(90, { base: { regimes: regs }, cand: { regimes: regs, nets }, m: mc({ ...BETTER, runDays: 90 }) }));
  assert.strictEqual(v.byRegime.other.sessions, 45);
  assert.strictEqual(v.byRegime.other.status, 'judged');
  assert.deepStrictEqual(v.byRegime.other.pooled.sort(), ['r0', 'r2', 'r4', 'r1', 'r3'].sort());
  assert.strictEqual(v.byRegime.other.effect, -450);
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /net \$ is worse in regime other -450/);
});

test('4 regimes: an all-unknown or single-regime window is capped (improves needs minHelpedRegimes judged regimes helped)', () => {
  for (const regimes of [false, D90.map(() => 'range')]) {
    const v = run(pair(90, { base: { regimes }, cand: { ...UP, regimes }, m: mc({ ...BETTER, runDays: 90 }) }));
    assert.strictEqual(v.tier, 'no-harm-screen');
    assert.match(v.reasons.join(' '), /it helps only (unknown|range) \(1 judged\)/);
  }
});

test('5 oos binding: the look must be this candidate\'s, on this window, and a test look needs a recorded pass', () => {
  const p = pair(90, { cand: UP, m: mc({ ...BETTER, runDays: 90 }) });
  const w = { from: '2025-01-02', to: '2025-04-01' };
  const looks = [
    { kind: 'look', evaluation: 'ev1', role: 'test', purpose: 'judging', candidate: 'cand-1', from: w.from, to: w.to },
    { kind: 'result', evaluation: 'ev1', candidate: 'cand-1', role: 'test', result: 'pass' },
    { kind: 'look', evaluation: 'ev9', role: 'test', purpose: 'judging', candidate: 'other', from: w.from, to: w.to },
    { kind: 'result', evaluation: 'ev9', candidate: 'other', role: 'test', result: 'fail' },
    { kind: 'look', evaluation: 'ev5', role: 'test', purpose: 'judging', candidate: 'cand-1', from: w.from, to: w.to },
  ];
  const oos = { ...GATE_OK, lookId: 'ev1', candidate: 'cand-1', window: w };
  const ok = run(p, { oos, looks, candidate: 'cand-1' });
  assert.strictEqual(ok.tier, 'promotable-evidence', ok.reasons.join('; '));
  refusedWith(run(p, { oos: { ...oos, lookId: 'ev9' }, looks, candidate: 'cand-1' }), /refused.*another candidate/);
  refusedWith(run(p, { oos: { ...oos, lookId: 'ev9', candidate: 'other' }, looks, candidate: 'cand-1' }), /refused.*not the candidate/);
  refusedWith(run(p, { oos, looks, candidate: undefined }), /refused.*not named/);
  refusedWith(run(p, { oos: { ...oos, candidate: 'someone' }, looks, candidate: 'cand-1' }), /refused.*oos names/);
  refusedWith(run(p, { oos: { ...oos, lookId: 'ev5' }, looks, candidate: 'cand-1' }), /refused.*no recorded pass/);
  refusedWith(run(p, { oos: { ...oos, window: { from: '2025-01-02', to: '2025-06-01' } }, looks, candidate: 'cand-1' }), /refused.*window/);
  refusedWith(run(p, { oos: { ...oos, window: undefined }, looks, candidate: 'cand-1' }), /refused.*window/);
  const finalLooks = [{ kind: 'look', evaluation: 'evf', role: 'final', purpose: 'judging', candidate: 'cand-1', from: w.from, to: w.to }];
  assert.strictEqual(run(p, { oos: { ...oos, lookId: 'evf' }, looks: finalLooks, candidate: 'cand-1' }).tier, 'promotable-evidence');
});

test('6 attempts outcomes: each start\'s a/b is one of passed, blown or timeout, and a blown start needs a blow counted in blows', () => {
  const mk = f => { const p = pair(90, { cand: UP, m: mc({ ...BETTER, runDays: 90 }) }); f(p.mc); return p; };
  refusedWith(run(mk(m => { m.starts[3].b = 'win'; })), /refused.*attempts.*outcome/);
  refusedWith(run(mk(m => { m.starts[3].a = undefined; })), /refused.*attempts.*outcome/);
  refusedWith(run(mk(m => { m.starts[3].b = 'blown'; })), /refused.*attempts.*blown start.*blows/);
  refusedWith(run(mk(m => { m.starts[3].a = 'blown'; })), /refused.*attempts.*blown start.*blows/);
  refusedWith(run(mk(m => { m.blows.b = -1; })), /refused.*attempts.*blows/);
  refusedWith(run(mk(m => { m.blows.a = 1.5; })), /refused.*attempts.*blows/);
  const consistent = run(mk(m => { m.starts[3].a = 'blown'; m.blows.a = 1; }));
  assert.strictEqual(consistent.accepted, true, consistent.reasons.join('; '));
});

test('7 adapter: no lessonDay refuses; touchedDays outside the window or a bad day refuses; a bogus or missing max_loss_mode refuses', () => {
  const p = pair(12);
  refusedWith(run(p, { lessons: { ...lessonsFor(), lessonDay: undefined } }), /refused: lessons: the schedule adapter has no/);
  refusedWith(run(p, { lessons: { ...lessonsFor(), touchedDays: () => [{ day: '2099-01-01', sources: [] }] } }), /refused.*touched.*outside the window/);
  refusedWith(run(p, { lessons: { ...lessonsFor(), touchedDays: () => [{ day: '2021-9-1' }] } }), /refused.*touched/);
  for (const mode of [undefined, 'whatever', 'trailing']) {
    const v = A.accept({ pairs: [p], account: { ...ACCOUNT, max_loss_mode: mode }, lessons: lessonsFor(), priorJudgments: 0 });
    refusedWith(v, /refused.*max_loss_mode/);
  }
  assert.strictEqual(A.accept({ pairs: [p], account: { ...ACCOUNT, max_loss_mode: 'static' }, lessons: lessonsFor(), priorJudgments: 0 }).accepted, true);
});

test('config: exposureTolerancePct and matchSeconds are pinned to only fall; the test pins them', () => {
  const T = require('../../scripts/lib/tunables');
  for (const [key, v] of [['lessonAcceptance.exposureTolerancePct', 10], ['lessonAcceptance.matchSeconds', 60]]) {
    assert.strictEqual(T.PINS.training[key], v);
    assert.strictEqual(T.SPECS.training.tightenOnly[key], 'down');
    assert.ok(require('../fixtures/config/pre-move.json').training[key]);
  }
});

test('2 key dodge: each baseline entry matches once: a second candidate entry beside it is unmatched and held to the same-day size', () => {
  const br = D90.map((x, i) => row(x, i, { net: 100 }));
  const cr = D90.flatMap((x, i) => [row(x, i, { net: 50 }), row(x, i, { size: 5, risk: 100, net: 50, entryAt: new Date(Date.parse(rowOf(x, i).entryAt) + 1000).toISOString() })]);
  const v = run(pairRows(armRows(D90, br), armRows(D90, cr)));
  assert.strictEqual(v.accepted, false);
  assert.match(v.reasons.join(' '), /an entry the baseline did not take/);
  assert.strictEqual(v.measures.risk.matched, 90);
});

test('2 key dodge: on a day or side the baseline sat out, each of size, riskPerContract and risk is held to its median alone', () => {
  const br = D90.slice(30).map((x, i) => row(x, i, { size: 1, riskPerContract: 20, risk: 20, net: 40 }));
  const idle = over => D90.slice(0, 2).map((x, i) => row(x, i, { size: 1, riskPerContract: 20, risk: 20, net: 40, entryAt: `${x}T18:00:00.000Z`, ...over }));
  for (const [what, over] of [['size', { size: 3, riskPerContract: 20 / 3 }], ['riskPerContract', { riskPerContract: 40 }], ['risk', { risk: 40 }]]) {
    const v = run(pairRows(armRows(D90, br), armRows(D90, [...br, ...idle(over)])));
    assert.strictEqual(v.accepted, false, what);
    assert.match(v.reasons.join(' '), new RegExp(`did not take.*has a ${what} larger than the baseline's median`), what);
  }
});

test('2 key dodge: on a day and side the baseline traded, an entry is held to that day\'s largest, not the window\'s median', () => {
  const br = D90.map((x, i) => row(x, 0, { side: 'long', size: i === 5 ? 3 : 1, riskPerContract: 20, risk: i === 5 ? 60 : 20, net: 40 }));
  const extra = row(D90[5], 0, { side: 'long', size: 3, riskPerContract: 20, risk: 60, net: 0, entryAt: `${D90[5]}T18:00:00.000Z` });
  const v = run(pairRows(armRows(D90, br), armRows(D90, [...br, extra])));
  assert.ok(!/did not take/.test(v.reasons.join(' ')), v.reasons.join('; '));
  assert.strictEqual(v.accepted, true, v.reasons.join('; '));
});

test('1 a row whose entry time is not a time refuses', () => {
  const p = pair(12); p.cand.ledger.rows[1] = { ...p.cand.ledger.rows[1], entryAt: 'not-a-time' };
  refusedWith(run(p), /refused.*no usable initial risk, size, net or day/);
});

test('an unreconciled arm (the loader found no attempt record of the run\'s own) caps the claim at the no-harm screen', () => {
  const days = (training().keepRule.minBlocks + 1) * ACCOUNT.sessions;
  const p = pair(days, { cand: UP, m: mc({ ...BETTER, runDays: days }) });
  assert.strictEqual(run({ ...p, source: { reconciled: true } }).tier, 'improves');
  const v = run({ ...p, source: { reconciled: false } });
  assert.strictEqual(v.tier, 'no-harm-screen');
  assert.match(v.reasons.join(' '), /not reconciled with the run's own account record/);
});

test('a blow after the account\'s `sessions` days counts: a timeout is no end of the attempt (the live rule, combine.endDayLive)', () => {
  // sessions is 3: the 5th close takes the balance through the trailing floor of an attempt that ran on past its 3rd session
  const nets = [39, -1000, 24, -1, -2200, 100, 100, 100, 100, 100];
  const v = run(pair(nets.length, { base: { net: 100 }, cand: { nets } }), { account: { ...ACCOUNT, sessions: 3 } });
  assert.strictEqual(v.accepted, false);
  assert.deepStrictEqual(v.newBlownDays, [daysOf(nets.length)[4]]);
});

test('a day the run\'s own record flags blown starts a fresh attempt: the depleted balance makes no phantom blow that cancels a real one', () => {
  const acct = { ...ACCOUNT, sessions: 3 };
  const base = [-2900, 10, 10, 10, -200, 10, 10, 10, 10, 10, 10, 10];
  const cand = [10, 10, 10, 10, -3100, 10, 10, 10, 10, 10, 10, 10];
  const days = daysOf(base.length);
  // the baseline's own record says day 0 was a blow (an intraday one): a real run began a fresh attempt the next day
  const v = run(pair(base.length, { base: { nets: base, blownDays: [0] }, cand: { nets: cand } }), { account: acct });
  assert.strictEqual(v.accepted, false, v.reasons.join('; '));
  assert.deepStrictEqual(v.newBlownDays, [days[4]]);
  // the mirror: the same flagged blow on both sides, the baseline's later -200 is no blow of a fresh attempt, so the candidate fixes nothing
  const same = run(pair(base.length, { base: { nets: base, blownDays: [0] }, cand: { nets: [-2900, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10], blownDays: [0] } }), { account: acct });
  assert.deepStrictEqual([same.newBlownDays, same.fixedBlownDays], [[], []]);
});

test('an unreconciled pair says so on every branch (a short window too) and in the verdict\'s measures', () => {
  const min = training().screen.minPairs;
  const short = run({ ...pair(min - 1), source: { reconciled: false } });
  assert.strictEqual(short.tier, 'none');
  assert.match(short.reasons.join(' '), /not reconciled with the run's own account record/);
  assert.strictEqual(short.measures.reconciled, false);
  assert.strictEqual(run(pair(min)).measures.reconciled, null);
});

test('the unreconciled reason is said once (screen path and kept path), and measures.reconciled is true, false, or null (no source, a refusal)', () => {
  const count = v => v.reasons.filter(r => r.includes('not reconciled with the run\'s own account record')).length;
  const days = (training().keepRule.minBlocks + 1) * ACCOUNT.sessions;
  const kept = pair(days, { cand: UP, m: mc({ ...BETTER, runDays: days }) });
  const k = run({ ...kept, source: { reconciled: false } });
  assert.deepStrictEqual([count(k), k.measures.reconciled], [1, false]);
  const screen = run({ ...pair(training().screen.minPairs), source: { reconciled: false } });
  assert.deepStrictEqual([count(screen), screen.tier], [1, 'no-harm-screen']);
  assert.strictEqual(run({ ...kept, source: { reconciled: true } }).measures.reconciled, true);
  assert.strictEqual(run(kept).measures.reconciled, null, 'a hand-built pair says nothing');
  const refused = run({ label: 'w', window: { from: 'x', to: 'y' } });
  assert.strictEqual(refused.measures.reconciled, null);
});
