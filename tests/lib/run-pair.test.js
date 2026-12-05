'use strict';

// The loader of the lesson judge's input (scripts/lib/learning/run-pair.js): two synthetic replay run directories in the
// real file shapes (manifest, setup record, learning decision, day records with fills, initial-risk records, the account's
// combine record) in; the judge's pairs[] entry out, or a typed refusal. Synthetic and tiny: no real data.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../helpers');
const RP = require('../../scripts/lib/learning/run-pair');
const A = require('../../scripts/lib/learning/lesson-acceptance');
const LD = require('../../scripts/lib/learning/lesson-days');
const AB = require('../../scripts/lib/train/ab-compare');

const FX = require('../fixtures/run-pair-runs');
const { DAYS, WINDOW, ACCOUNT, GROSS, makeRun, mcFor } = FX;
const load = (base, cand, over = {}) => RP.loadPair({ baseRunDir: base, candRunDir: cand, window: WINDOW, account: ACCOUNT, env: {}, deps: { mc: mcFor() }, ...over });
const refusal = (fn, code) => assert.throws(fn, e => e instanceof RP.PairRefusal && e.code === code, `refused as ${code}`);
function pairOf(over = {}, candOver = {}) {
  const dir = tmpDir();
  return { dir, base: makeRun(dir, 'base', over), cand: makeRun(dir, 'cand', { skills: 'v2', ...over, ...candOver }) };
}

test('a pair of runs loads as the judge\'s entry: days and nets from the ledger, rows, run-sourced blown flags, calendar, attempts', () => {
  const { base, cand } = pairOf({}, { gross: [60, -30, 25, 10, 55] });
  const p = load(base, cand);
  assert.deepStrictEqual(p.window, WINDOW);
  assert.deepStrictEqual(p.base.days.map(d => d.day), DAYS);
  assert.deepStrictEqual(p.base.days.map(d => d.net), [39, -31, 24, -1, 54]);
  assert.deepStrictEqual(p.cand.days.map(d => d.net), [59, -31, 24, 9, 54]);
  for (const arm of [p.base, p.cand]) {
    assert.strictEqual(arm.blownSource, 'run');
    assert.ok(arm.days.every(d => d.blown === false));
    assert.strictEqual(arm.ledger.rows.length, 5);
    assert.deepStrictEqual([arm.ledger.invalid.length, arm.ledger.open.length], [0, 0]);
  }
  // One ledger: each day's net is its rows' sum.
  for (const d of p.cand.days) assert.strictEqual(d.net, p.cand.ledger.rows.filter(r => r.day === d.day).reduce((a, r) => a + r.net, 0));
  assert.strictEqual(p.mc.starts.length, 2);
  assert.strictEqual(p.source.reconciled, true);
  assert.ok(!p.source.plumbingOnly);
  assert.deepStrictEqual(p.source.differs.map(x => x.split(' ')[0]), ['skills']);
});

test('the entry is what the judge reads: no refusal on its shape, the loaded calendar agrees with the days, the schedule adapter allows the window', () => {
  const { base, cand } = pairOf({}, { gross: [60, -30, 25, 10, 55] });
  const p = load(base, cand);
  const lessons = { judgeWindowsOk: LD.judgeWindowsOk, lessonDay: LD.lessonDay, touchedDays: w => LD.touchedDays(w, { strength: 'strong' }) };
  const v = A.accept({ pairs: [p], account: ACCOUNT, lessons, calendar: (from, to) => RP.replaySessions(base, { from, to }) });
  assert.ok(!v.measures.refused, v.reasons.join('; '));
  assert.strictEqual(v.tier, 'none', 'five sessions are too few to claim anything, but nothing is refused');
});

test('replaySessions: the run\'s own calendar (its window, closed dates, pinned data gaps), not the days it ran', () => {
  const { base } = pairOf();
  assert.deepStrictEqual(RP.replaySessions(base, WINDOW), DAYS);
  assert.deepStrictEqual(RP.replaySessions(base, { from: '2023-03-08', to: '2023-03-10' }), ['2023-03-08', '2023-03-09'], 'clipped to the window');
  assert.deepStrictEqual(RP.replaySessions(base, { from: '2023-04-01', to: '2023-04-05' }), [], 'outside the run\'s own span');
  const gap = makeRun(tmpDir(), 'gap', {});
  const mf = path.join(gap, 'replay', 'gap', 'manifest.json');
  fs.writeFileSync(mf, JSON.stringify({ ...JSON.parse(fs.readFileSync(mf, 'utf8')), dataGaps: ['2023-03-08'] }));
  assert.ok(!RP.replaySessions(gap, WINDOW).includes('2023-03-08'), 'a day the replay data lacks is no session');
});

test('refused: a window the schedule does not allow (the schedule bypass is test-only and marks the entry)', () => {
  const dir = tmpDir();
  const mk = (id, o) => makeRun(dir, id, { ...o });
  const base = mk('b', {});
  const cand = mk('c', { skills: 'v2' });
  // a held day: the run's own window sits in the schedule's held range
  const held = { from: '2023-12-04', to: '2023-12-09' };
  refusal(() => load(base, cand, { window: held }), 'schedule');
  assert.throws(() => load(base, cand, { window: { from: '2023-03-11', to: '2023-03-06' } }), e => e.code === 'window');
  assert.strictEqual(load(base, cand, { skipScheduleForPlumbing: true, window: WINDOW }).source.plumbingOnly, true);
});

test('refused: a day that is not a judge day under the schedule (the adapter is asked per day, not only for the window)', () => {
  const orig = LD.lessonDay;
  const calls = [];
  const { base, cand } = pairOf();
  LD.lessonDay = d => { calls.push(d); return d === '2023-03-08' ? 'learn' : orig(d); };
  try { refusal(() => load(base, cand), 'schedule'); } finally { LD.lessonDay = orig; }
  assert.ok(calls.length >= 1);
});

test('refused: unequal day sets, a run that is not finished, an unrecorded or an extra day', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  refusal(() => load(base, makeRun(dir, 'c1', { skills: 'v2', finished: false })), 'unfinished');
  refusal(() => load(base, makeRun(dir, 'c2', { skills: 'v2', days: DAYS.slice(0, 4), gross: GROSS.slice(0, 4), daysDone: DAYS.slice(0, 4) })), 'days');
  // a candidate that skipped a day inside its own calendar
  const skip = makeRun(dir, 'c3', { skills: 'v2', daysDone: DAYS.filter(d => d !== '2023-03-08') });
  assert.throws(() => load(base, skip), e => e.code === 'days' && e.details.missing.includes('2023-03-08'));
  // a recorded day the run's own calendar has no session on (a closed date)
  const closed = makeRun(dir, 'c4', { skills: 'v2', runner: { ...FX.RUNNER, closedDates: ['2023-03-08'] } });
  assert.throws(() => load(base, closed), e => e.code === 'days' && e.details.unexpected.includes('2023-03-08'));
  // a recorded day outside the window
  assert.throws(() => load(base, makeRun(dir, 'c5', { skills: 'v2', daysDone: [...DAYS, '2023-03-13'] })), e => e.code === 'window');
});

test('refused: arms each consistent with their own calendar but on different days (another pinned data gap): not paired', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  const cand = makeRun(dir, 'c', { skills: 'v2', gross: [40, -30, null, 0, 55], daysDone: DAYS.filter(d => d !== '2023-03-08') });
  const mf = path.join(cand, 'replay', 'c', 'manifest.json');
  fs.writeFileSync(mf, JSON.stringify({ ...JSON.parse(fs.readFileSync(mf, 'utf8')), dataGaps: ['2023-03-08'] }));
  assert.throws(() => load(base, cand), e => e.code === 'days' && /same days/.test(e.message));
});

test('refused: a learning run (declared or undeclared) and a run that hides its outcomes', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  refusal(() => load(base, makeRun(dir, 'l1', { skills: 'v2', gate: { learning: true, role: 'practice-train', look: null, hideOutcomes: false } })), 'learning-run');
  refusal(() => load(base, makeRun(dir, 'l2', { skills: 'v2', gate: null })), 'learning-run');
  refusal(() => load(makeRun(dir, 'l3', { gate: { learning: true, role: 'practice-train', look: null } }), makeRun(dir, 'l4', { skills: 'v2' })), 'learning-run');
  refusal(() => load(base, makeRun(dir, 'l5', { skills: 'v2', gate: { learning: false, role: null, look: null, hideOutcomes: true } })), 'hidden-outcomes');
});

test('refused: a pair whose runs are not bound (identical setups, other code), and the baseline first order of the attempts', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  refusal(() => load(base, makeRun(dir, 'same', {})), 'unbound');
  const other = makeRun(dir, 'oc', { skills: 'v2' });
  const sf = path.join(other, 'replay', 'oc', 'setup.json');
  fs.writeFileSync(sf, JSON.stringify({ ...JSON.parse(fs.readFileSync(sf, 'utf8')), code: 'C2' }));
  refusal(() => load(base, other), 'unbound');
  const cand = makeRun(dir, 'c', { skills: 'v2' });
  refusal(() => load(base, cand, { deps: { mc: (a, b) => ({ ...mcFor()(a, b), runs: { a: b.runId, b: a.runId } }) } }), 'attempts');
});

test('refused: a trade with no recorded initial risk, an open round trip (never estimated)', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  assert.throws(() => load(base, makeRun(dir, 'c1', { skills: 'v2', risk: false })), e => e.code === 'ledger' && /no usable recorded initial risk/.test(e.message));
  assert.throws(() => load(base, makeRun(dir, 'c2', { skills: 'v2', openTrip: true })), e => e.code === 'ledger' && /still open/.test(e.message));
});

test('refused, named: a missing cost is not estimated (the days and what is missing are in the refusal)', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  assert.throws(() => load(base, makeRun(dir, 'c', { skills: 'v2', fees: null })), e => e.code === 'reconcile' && e.details.missing === 'costs' && e.details.days.length === 5 && /not estimated/.test(e.message));
});

test('refused, named: a day net the ledger rows do not give is the run\'s own record disagreeing (the days named)', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  const cand = makeRun(dir, 'c', { skills: 'v2' });
  const f = path.join(cand, 'combine', 'acct.json');
  const rec = JSON.parse(fs.readFileSync(f, 'utf8'));
  rec.days[1].pnl += 0.37;
  fs.writeFileSync(f, JSON.stringify(rec));
  assert.throws(() => load(base, cand), e => e.code === 'reconcile' && e.details.differs.length === 1 && e.details.differs[0].day === '2023-03-07' && e.details.differs[0].ledger === -31);
  // a day that traded with no record of it
  rec.days[1].pnl -= 0.37;
  rec.days = rec.days.filter(d => d.day !== '2023-03-07');
  fs.writeFileSync(f, JSON.stringify(rec));
  assert.throws(() => load(base, cand), e => e.code === 'reconcile' && e.details.absent.includes('2023-03-07'));
});

test('another account: the record of a run is another account\'s, or the runs started their attempts on other days', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  refusal(() => load(base, makeRun(dir, 'c', { skills: 'v2', recordAccount: 'other' })), 'account');
  const cand = makeRun(dir, 'd', { skills: 'v2' });
  const f = path.join(cand, 'combine', 'acct.json');
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), startDay: '2023-03-07' }));
  refusal(() => load(base, cand), 'account');
  assert.throws(() => RP.loadPair({ baseRunDir: base, candRunDir: cand, window: WINDOW, account: null }), e => e.code === 'account');
});

test('blown: dated from the run\'s own record (its closes replayed through the account\'s rules, its combine log); a blown status that nothing dates is refused', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  // a close that ends the attempt: dated by the closes, not by the snapshot's last day
  const cand = makeRun(dir, 'c', { skills: 'v2', gross: [-3100, -30, 25, 10, 55], snapshotStatus: 'blown' });
  const p = load(base, cand);
  assert.deepStrictEqual(p.cand.days.filter(d => d.blown).map(d => d.day), ['2023-03-06']);
  assert.deepStrictEqual(p.base.days.filter(d => d.blown), []);
  // blown by the snapshot with no close showing it and no log: the day can't be dated
  assert.throws(() => load(base, makeRun(dir, 'u', { skills: 'v3', snapshotStatus: 'blown' })), e => e.code === 'blown' && /can't be dated/.test(e.message));
  // the combine log dates it
  const logged = makeRun(dir, 'e', { skills: 'v4', ended: [{ kind: 'start', attempt: 1, start: '2023-03-06' }, { kind: 'end', attempt: 1, outcome: 'blown', days: ['2023-03-06', '2023-03-07'] }] });
  assert.deepStrictEqual(load(base, logged).cand.days.filter(d => d.blown).map(d => d.day), ['2023-03-07']);
  // a log end outside this record's own days dates nothing of it
  assert.throws(() => load(base, makeRun(dir, 'w', { skills: 'v6', snapshotStatus: 'blown', ended: [{ kind: 'end', attempt: 1, outcome: 'blown', days: ['2023-03-20'] }] })), e => e.code === 'blown');
  const dated = makeRun(dir, 'd', { skills: 'v5', snapshotStatus: 'blown', ended: [{ kind: 'end', attempt: 1, outcome: 'blown', days: ['2023-03-09'] }] });
  assert.deepStrictEqual(load(base, dated).cand.days.filter(d => d.blown).map(d => d.day), ['2023-03-09']);
});

test('a run with no account profile and no record reads no blown flags and no reconcile; its combine log alone is the run\'s record of blows', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', { prop: null, record: null });
  const none = makeRun(dir, 'n', { skills: 'v4', prop: null, record: null });
  const q = load(base, none);
  assert.strictEqual(q.cand.blownSource, undefined, 'a run with no record of its own is never marked as the run\'s record');
  assert.strictEqual(q.source.reconciled, false, 'nothing was reconciled');
  const logOnly = makeRun(dir, 'l', { skills: 'v5', prop: null, record: null, ended: [{ kind: 'end', attempt: 1, outcome: 'blown', days: ['2023-03-08'] }] });
  const r = load(base, logOnly);
  assert.strictEqual(r.cand.blownSource, 'run');
  assert.deepStrictEqual(r.cand.days.filter(d => d.blown).map(d => d.day), ['2023-03-08']);
  assert.strictEqual(r.base.blownSource, undefined);
  assert.strictEqual(r.source.reconciled, false);
});

test('the account is the run\'s own: another profile, another account\'s record, a prop run without a record, a record on a run with no profile: refused', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  // the run traded another profile: it has no acct.json, its own record is other.json
  const other = makeRun(dir, 'o', { skills: 'v2', accountName: 'other' });
  assert.throws(() => load(base, other), e => e.code === 'account' && /traded the account profile other/.test(e.message));
  // a prop run whose record is gone
  assert.throws(() => load(base, makeRun(dir, 'g', { skills: 'v2', record: null })), e => e.code === 'account' && /no attempt record/.test(e.message));
  // a stray record of another account beside its own
  const stray = makeRun(dir, 's', { skills: 'v2' });
  fs.writeFileSync(path.join(stray, 'combine', 'other.json'), JSON.stringify({ account: 'other', days: [] }));
  assert.throws(() => load(base, stray), e => e.code === 'account' && /another account/.test(e.message));
  // a run that declares no profile but holds a record
  const undeclared = makeRun(dir, 'u', { skills: 'v3', prop: null });
  assert.throws(() => load(base, undeclared), e => e.code === 'account' && /declares no account profile/.test(e.message));
});

test('a run of several attempts: the ended attempts\' records (<account>.ended-*.json) and the running one are read together, every day reconciles', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  const multi = makeRun(dir, 'm', { skills: 'v2', split: 2 });
  assert.ok(fs.readdirSync(path.join(multi, 'combine')).some(n => n.includes('.ended-')));
  const p = load(base, multi);
  assert.strictEqual(p.source.reconciled, true);
  assert.deepStrictEqual(p.cand.days.map(d => d.net), p.base.days.map(d => d.net));
  // a day on neither record is still refused
  const f = path.join(multi, 'combine', 'acct.json');
  const rec = JSON.parse(fs.readFileSync(f, 'utf8'));
  rec.days = rec.days.slice(1);
  fs.writeFileSync(f, JSON.stringify(rec));
  assert.throws(() => load(base, multi), e => e.code === 'reconcile' && e.details.absent.length === 1);
});

test('a continuous-combine run steps only its attempts\' days: refused as days, saying so', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  const stepped = makeRun(dir, 's', { skills: 'v2', daysDone: DAYS.slice(0, 3), ended: [{ kind: 'start', attempt: 1, start: '2023-03-06' }] });
  assert.throws(() => load(base, stepped), e => e.code === 'days' && e.details.combineRun === true && /continuous-combine run steps only/.test(e.message));
});

test('the window is exactly the runs\' own calendar span: a narrower or a later window is refused', () => {
  const { base, cand } = pairOf();
  assert.throws(() => load(base, cand, { window: { from: '2023-03-06', to: '2023-03-10' } }), e => e.code === 'window' && /whole span/.test(e.message));
  assert.throws(() => load(base, cand, { window: { from: '2023-03-07', to: '2023-03-11' } }), e => e.code === 'window');
  assert.throws(() => load(base, cand, { window: { from: '2023-03-06', to: '2023-03-12' } }), e => e.code === 'window');
});

test('regimes: injected labels are used; the two runs must agree', () => {
  const { base, cand } = pairOf();
  const p = load(base, cand);
  assert.ok(p.base.days.every(d => d.regime === undefined), 'no bars archive here: unknown');
  const labels = new Map(DAYS.map((d, i) => [d, i % 2 ? 'high' : 'low']));
  const q = load(base, cand, { deps: { mc: mcFor(), regimes: () => labels } });
  assert.deepStrictEqual(q.base.days.map(d => d.regime), ['low', 'high', 'low', 'high', 'low']);
  refusal(() => load(base, cand, { deps: { mc: mcFor(), regimes: dir => (dir.includes('/cand/') ? new Map([...labels, ['2023-03-08', 'normal']]) : labels) } }), 'regimes');
});

test('regimes from the run\'s bars archive: the Monte Carlo\'s day regimes, only on a full history of complete days', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  const cand = makeRun(dir, 'c', { skills: 'v2' });
  for (const [home, id] of [[base, 'b'], [cand, 'c']]) FX.writeBars(path.join(home, 'replay', id), { from: '2023-01-02', to: '2023-03-11', late: { '2023-03-07': 100 } });
  const p = load(base, cand);
  // a long calm history, one wide day (a late bar closing at the 18:00 session start belongs to the next trading day: the bar length is read from the bars): labelled high, the days after it low against the wider mean (the history reached the lookback)
  assert.deepStrictEqual(p.base.days.map(d => d.regime), ['normal', 'normal', 'high', 'low', 'low']);
  assert.deepStrictEqual(p.cand.days.map(d => d.regime), p.base.days.map(d => d.regime));
  // too short a history (the first days' "normal" is no read): no label
  const short = makeRun(dir, 's', { skills: 'v3' });
  FX.writeBars(path.join(short, 'replay', 's'), { from: '2023-03-01', to: '2023-03-11', ranges: { '2023-03-08': 100 } });
  const shortBase = makeRun(dir, 't', {});
  FX.writeBars(path.join(shortBase, 'replay', 't'), { from: '2023-03-01', to: '2023-03-11', ranges: { '2023-03-08': 100 } });
  assert.ok(load(shortBase, short).base.days.every(d => d.regime === undefined), 'a history shorter than the lookback labels nothing');
  // partial days are left out of the history and never labelled
  const part = makeRun(dir, 'p', { skills: 'v4' });
  FX.writeBars(path.join(part, 'replay', 'p'), { from: '2023-01-02', to: '2023-03-11', ranges: { '2023-03-08': 100 }, partial: ['2023-03-08'] });
  const partBase = makeRun(dir, 'q', {});
  FX.writeBars(path.join(partBase, 'replay', 'q'), { from: '2023-01-02', to: '2023-03-11', ranges: { '2023-03-08': 100 }, partial: ['2023-03-08'] });
  assert.strictEqual(load(partBase, part).base.days.find(d => d.day === '2023-03-08').regime, undefined);
  // an archive that can't be read is a refusal, never partial labels
  const broken = makeRun(dir, 'x', { skills: 'v5' });
  FX.writeBars(path.join(broken, 'replay', 'x'), { from: '2023-01-02', to: '2023-03-11' });
  fs.writeFileSync(path.join(broken, 'replay', 'x', 'bars-2023-03-01.jsonl.gz'), 'not a gzip');
  assert.throws(() => load(base, broken), e => e.code === 'regimes' && /archive can't be read/.test(e.message));
});

test('trend totals: from the report\'s trend-capture.json of both runs; only one run has them: neither carries them', () => {
  const { base, cand } = pairOf();
  const totals = { legs: 3, caught: 1, rCaught: 1.5, rAvailable: 6, entries: { filled: 1, inTrend: { n: 1, r: 1, rUnknown: 0 }, counter: { n: 0, r: 0, rUnknown: 0 }, none: { n: 0, r: 0, rUnknown: 0 } } };
  const put = (home, id) => fs.writeFileSync(path.join(home, 'replay', id, 'trend-capture.json'), JSON.stringify({ v: 1, runId: id, totals: { legs: 3, ride: totals }, legs: [], entries: [] }));
  put(base, 'base');
  const lone = load(base, cand);
  assert.ok(lone.base.trend === undefined && lone.cand.trend === undefined);
  put(cand, 'cand');
  const both = load(base, cand);
  assert.deepStrictEqual(both.base.trend, totals);
  assert.deepStrictEqual(both.cand.trend, totals);
});

test('attempts: the starts are exactly the arms\' days (a result on other starts, or too many, is refused); no pairRuns result: none', () => {
  const { base, cand } = pairOf();
  refusal(() => load(base, cand, { deps: { mc: mcFor(['2023-03-07', '2023-03-08']) } }), 'attempts');
  refusal(() => load(base, cand, { deps: { mc: mcFor(DAYS) } }), 'attempts');
  refusal(() => load(base, cand, { deps: { mc: () => { throw new Error('an entry without a settled outcome'); } } }), 'attempts');
  assert.strictEqual(load(base, cand, { deps: { mc: false } }).mc, undefined);
  assert.strictEqual(load(base, cand, { deps: { mc: () => null } }).mc, undefined);
});

test('the typed refusal names its code; every code is one of CODES', () => {
  const { base, cand } = pairOf({ gate: null });
  try { load(base, cand); assert.fail('refused'); } catch (e) { assert.ok(e instanceof RP.PairRefusal && RP.CODES.includes(e.code) && e.message.startsWith(`${e.code}: `)); }
  assert.ok(Object.isFrozen(RP.CODES));
});

test('ab-compare.bindRuns is what compareRuns refuses with: one binding, no copy', () => {
  const { base, cand } = pairOf();
  const b = AB.bindRuns(base, cand, { env: {} });
  assert.deepStrictEqual([b.a.runId, b.b.runId, b.refusals.length], ['base', 'cand', 0]);
  const c = AB.compareRuns(base, cand, { env: {}, deps: { skillUsage: null, mc: null } });
  assert.strictEqual(c.refused, false);
  assert.strictEqual(typeof AB.defaultMc, 'function');
});

test('a blow after the account\'s `sessions` days is dated: a timeout is no end of the live attempt, snapshot active or blown', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  for (const [i, snap] of ['active', 'blown'].entries()) {
    const cand = makeRun(dir, `c${i}`, { skills: `v${i + 2}`, gross: [40, -2000, 25, 0, -1200], snapshotStatus: snap });
    assert.deepStrictEqual(load(base, cand).cand.days.filter(d => d.blown).map(d => d.day), ['2023-03-10'], `snapshot ${snap}`);
  }
});

test('the attempt records are the home\'s: a home holding more than one run is refused', () => {
  const dir = tmpDir();
  const base = makeRun(dir, 'b', {});
  const cand = makeRun(dir, 'c', { skills: 'v2' });
  // a second run in the candidate's home
  const second = path.join(cand, 'replay', 'other');
  fs.mkdirSync(second);
  fs.writeFileSync(path.join(second, 'manifest.json'), JSON.stringify({ runId: 'other' }));
  assert.throws(() => load(base, path.join(cand, 'replay', 'c')), e => e.code === 'home' && e.details.runs.length === 2);
});

test('through the loader: an attempt the run\'s own log ended on day 0 starts the next one fresh, so the judge sees no phantom blow and the candidate\'s real blow stands', () => {
  const dir = tmpDir();
  // baseline: an intraday blow on 03-06 (the log says so; no close shows it), a fresh attempt from 03-07
  const base = makeRun(dir, 'b', { gross: [-2800, -300, 25, 0, 55], split: 1, endedStatus: 'blown', ended: [{ kind: 'start', attempt: 1, start: '2023-03-06' }, { kind: 'end', attempt: 1, outcome: 'blown', days: ['2023-03-06'] }] });
  // candidate: blows at the close of 03-07
  const cand = makeRun(dir, 'c', { skills: 'v2', gross: [40, -3100, 25, 0, 55], split: 2, endedStatus: 'blown' });
  const p = load(base, cand);
  assert.deepStrictEqual(p.base.days.filter(d => d.blown).map(d => d.day), ['2023-03-06']);
  assert.deepStrictEqual(p.cand.days.filter(d => d.blown).map(d => d.day), ['2023-03-07']);
  const lessons = { judgeWindowsOk: LD.judgeWindowsOk, lessonDay: LD.lessonDay, touchedDays: w => LD.touchedDays(w, { strength: 'strong' }) };
  const v = A.accept({ pairs: [p], account: ACCOUNT, lessons, calendar: (from, to) => RP.replaySessions(base, { from, to }) });
  assert.ok(!v.measures.refused, v.reasons.join('; '));
  assert.deepStrictEqual(v.newBlownDays, ['2023-03-07']);
  assert.strictEqual(v.accepted, false);
});
