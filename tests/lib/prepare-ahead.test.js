'use strict';

// Prepare ahead, shadow mode (scripts/lib/prepare-ahead.js, docs/PREPARE-AHEAD.md, PR B1): the pure logic the runner's
// shadow runs on. The failure table (docs/PREPARE-AHEAD.md "Shadow mode") one test per row, the version comparison one
// test per input, the plan file, the deadline on the harness clock, the plan and decision parsing, and the agreement
// check (with a test that it can disagree).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PA = require('../../scripts/lib/prepare-ahead');
const B = require('../../scripts/lib/trading/briefing');
const NC = require('../../scripts/lib/trading/next-close');
const { loadStrategies } = require('../../scripts/lib/trading/strategies');
const FX = require('../fixtures/momentum-continuation');

const ROOT = path.resolve(__dirname, '..', '..');
const REG = loadStrategies(ROOT, {}).strategies;
const BARS = FX.load();
const at = t => BARS.findIndex(b => b.t === t);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fth-prepare-'));

// A plan for the close of 13:42 UTC's bar (opening 13:42, closing 13:45), made at the 13:39 bar's close.
const T = '2021-05-24T13:39:00.000Z';
const NEXT = { t: '2021-05-24T13:42:00.000Z', closedAt: '2021-05-24T13:45:00.000Z' };
const sec = (name, at0, until) => ({ version: `${name}@${at0}`, validUntil: until });
/** A briefing's parts as versionsOf reads them: section versions and their ends, the trend rule, the window. */
const briefingAt = ({ asOf = T, closedAt = NEXT.t, m3 = closedAt, m15 = '2021-05-24T13:30:00.000Z', m15Until = NEXT.closedAt, h1 = '2021-05-24T13:00:00.000Z', h1Until = '2021-05-24T14:00:00.000Z', day = '2021-05-23T22:00:00.000Z', dayUntil = '2021-05-24T22:00:00.000Z', trendRule = 'Trend rule: long allowed, short refused', windowEntries = 'allowed' } = {}) => ({
  symbol: 'MNQ', minutes: 3, asOf, closedAt,
  sections: {
    m3: { ...sec('m3', m3, new Date(Date.parse(closedAt) + 180000).toISOString()), data: { trendRule, windowEntries } },
    m15: sec('m15', m15, m15Until), h1: sec('h1', h1, h1Until), day: sec('day', day, dayUntil),
  },
});
const DESK = [{ role: 'market-structure-analyst', text: '## ms\nBias: long', until: '2021-05-24T13:45:00.000Z' }, { role: 'trend-momentum-analyst', text: '## tm\nBias: long', until: '2021-05-24T14:00:00.000Z' }, { role: 'risk-manager', text: '## Risk state', until: null }];
const planVersions = (o = {}) => PA.versionsOf({ briefing: briefingAt(o.b), chainSide: 'chainSide' in o ? o.chainSide : 1, factsKey: 'factsKey' in o ? o.factsKey : 'k1', desk: PA.deskKeys(o.desk || DESK), day: o.day || '2021-05-24', news: o.news || { inBlackout: false } });
/** The at-close versions: the next bar's briefing (m3 rolled to the next close), everything else as planned unless said. */
// (The plan's 15m part ends at the next close, a 15m close: there it rolls to the new candle.)
const closeVersions = (o = {}) => PA.versionsOf({ briefing: briefingAt({ asOf: NEXT.t, closedAt: NEXT.closedAt, m15: NEXT.closedAt, m15Until: '2021-05-24T14:00:00.000Z', ...(o.b || {}) }), chainSide: 'chainSide' in o ? o.chainSide : 1, factsKey: 'factsKey' in o ? o.factsKey : 'k1', desk: PA.deskKeys(o.desk || DESK), day: o.day || '2021-05-24', news: o.news || { inBlackout: false } });
const PLAN_TEXT = [
  'Bias long; the 3m momentum is the setup.',
  'SCENARIO 1: P1 momentum_continuation long "momentum_continuation fired up" → TAKE if the 3m closes in its top third with range >= 9.5 and volume >= 1200 | PASS if it closes under the VWAP; reads: "momentum_continuation fired up", "3m momentum up", "stop 3m low", "target 2r"; why: the trend is up and the momentum is with it',
  'SCENARIO 2: P2 15m rejected prior VAH up → TAKE if the 15m closes back above 13650 | PASS if it closes below; reads: "15m rejected prior VAH up"; why: a reclaim of value',
  'STAND DOWN if: the daily room is under one stop, or a news window starts',
  'INVALID if: a fill, or the 15m closes below the overnight low',
].join('\n');
const CANDS = [{ id: 'P1', kind: 'momentum', read: 'momentum_continuation fired up', side: 'long', tf: '3m' }, { id: 'P2', kind: 'reaction', read: '15m rejected prior VAH up', side: 'long', tf: '15m' }];
const makePlan = (o = {}) => PA.makePlan({ symbol: 'MNQ', bar: T, next: NEXT, madeAt: '2021-05-24T13:43:10.000Z', ms: 41000, session: { id: 'ses-prep', transcript: o.transcript === undefined ? null : o.transcript }, versions: planVersions(o), candidates: CANDS, text: PLAN_TEXT, usage: null, ...(o.plan || {}) });

// --- The mode key ---------------------------------------------------------------------------------------------------

test('prepare-ahead: the mode key takes off, shadow and on on Claude Code; anything else is refused, another harness is refused', () => {
  assert.deepStrictEqual([...PA.MODES], ['off', 'shadow', 'on']);
  assert.strictEqual(PA.modeProblem(undefined, 'claude'), null);
  assert.strictEqual(PA.modeProblem('off', 'claude'), null);
  assert.strictEqual(PA.modeProblem('shadow', 'claude'), null);
  assert.strictEqual(PA.modeProblem('on', 'claude'), null);
  for (const bad of [true, false, 'yes', 1, null, 'ON']) assert.match(PA.modeProblem(bad, 'claude'), /prepareAhead: "off", "shadow" or "on"/, String(bad));
  for (const m of ['shadow', 'on']) assert.match(PA.modeProblem(m, 'opencode'), /for harness "claude" only/);
  assert.strictEqual(PA.modeProblem('off', 'opencode'), null, 'off is no delivery on any harness');
  assert.strictEqual(PA.shadowOn({ harness: 'claude', prepareAhead: 'shadow' }), true);
  assert.strictEqual(PA.onOn({ harness: 'claude', prepareAhead: 'on' }), true);
  // Each mode is its own: shadow is never on, on is never shadow.
  assert.strictEqual(PA.shadowOn({ harness: 'claude', prepareAhead: 'on' }), false);
  assert.strictEqual(PA.onOn({ harness: 'claude', prepareAhead: 'shadow' }), false);
  for (const cfg of [{ harness: 'claude' }, { harness: 'claude', prepareAhead: 'off' }, { harness: 'opencode', prepareAhead: 'shadow' }, { harness: 'opencode', prepareAhead: 'on' }, null]) {
    assert.strictEqual(PA.shadowOn(cfg), false, JSON.stringify(cfg));
    assert.strictEqual(PA.onOn(cfg), false, JSON.stringify(cfg));
  }
});

// --- The deadline: the next close minus the margin, the end of day, the most a prepare may take; the harness clock -----

test('prepare-ahead: the deadline is the earliest of the next close minus the margin, the end of day and now plus the most a prepare may take', () => {
  const now = Date.parse('2021-05-24T13:42:20.000Z');
  const next = Date.parse(NEXT.closedAt);
  assert.deepStrictEqual(PA.deadlineOf({ nowMs: now, nextCloseMs: next, eodMs: null, marginMs: 20000, maxMs: 600000 }), { atMs: next - 20000, budgetMs: next - 20000 - now, by: 'next-close' });
  assert.deepStrictEqual(PA.deadlineOf({ nowMs: now, nextCloseMs: next, eodMs: null, marginMs: 20000, maxMs: 60000 }), { atMs: now + 60000, budgetMs: 60000, by: 'max' });
  // The end of day keeps the margin too.
  assert.deepStrictEqual(PA.deadlineOf({ nowMs: now, nextCloseMs: next, eodMs: now + 30000, marginMs: 20000, maxMs: 600000 }), { atMs: now + 10000, budgetMs: 10000, by: 'end-of-day' });
  // Past it: no time left (never a negative budget).
  assert.deepStrictEqual(PA.deadlineOf({ nowMs: next - 5000, nextCloseMs: next, eodMs: null, marginMs: 20000, maxMs: 600000 }), { atMs: next - 20000, budgetMs: 0, by: 'next-close' });
  // At the deadline exactly: no time left.
  assert.strictEqual(PA.deadlineOf({ nowMs: next - 20000, nextCloseMs: next, eodMs: null, marginMs: 20000, maxMs: 600000 }).budgetMs, 0);
  assert.strictEqual(PA.deadlineOf({ nowMs: next - 20001, nextCloseMs: next, eodMs: null, marginMs: 20000, maxMs: 600000 }).budgetMs, 1);
  // A clock that can't be read: no time.
  assert.strictEqual(PA.deadlineOf({ nowMs: NaN, nextCloseMs: next, eodMs: null, marginMs: 20000, maxMs: 600000 }).budgetMs, 0);
});

test('prepare-ahead: the deadline keeps the margin before the end of day too, and every bound keeps the kill grace (a run stopped there is gone before the bound); under the grace there is no time', () => {
  const now = Date.parse('2021-05-24T19:48:40.000Z');
  const next = Date.parse('2021-05-24T19:51:00.000Z');
  const eod = Date.parse('2021-05-24T19:50:00.000Z'); // 15:50 ET
  const d = PA.deadlineOf({ nowMs: now, nextCloseMs: next, eodMs: eod, marginMs: 20000, maxMs: 600000, graceMs: 10000 });
  assert.deepStrictEqual(d, { atMs: eod - 20000 - 10000, budgetMs: eod - 30000 - now, by: 'end-of-day' });
  assert.strictEqual(PA.deadlineOf({ nowMs: now, nextCloseMs: next, eodMs: null, marginMs: 20000, maxMs: 600000, graceMs: 10000 }).atMs, next - 30000);
  assert.strictEqual(PA.deadlineOf({ nowMs: now, nextCloseMs: next, eodMs: null, marginMs: 20000, maxMs: 30000, graceMs: 10000 }).atMs, now + 20000);
  // Less than the grace left: none.
  assert.strictEqual(PA.deadlineOf({ nowMs: eod - 39999, nextCloseMs: next, eodMs: eod, marginMs: 20000, maxMs: 600000, graceMs: 10000 }).budgetMs, 0);
  assert.strictEqual(PA.deadlineOf({ nowMs: eod - 40000, nextCloseMs: next, eodMs: eod, marginMs: 20000, maxMs: 600000, graceMs: 10000 }).budgetMs, 10000);
});

test('prepare-ahead: a run done after its deadline is aborted, judged by the clock given (never the wall clock)', () => {
  const d = { atMs: Date.parse('2021-05-24T13:44:40.000Z') };
  assert.strictEqual(PA.overran(d, Date.parse('2021-05-24T13:44:40.000Z')), false, 'at the deadline: done');
  assert.strictEqual(PA.overran(d, Date.parse('2021-05-24T13:44:40.001Z')), true);
  assert.strictEqual(PA.overran(d, NaN), true, 'an unreadable clock: aborted');
});

test('prepare-ahead: the module never reads the wall clock (no Date.now, no new Date() without a time)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'prepare-ahead.js'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  assert.ok(!/Date\.now/.test(src), 'Date.now');
  assert.ok(!/new Date\(\s*\)/.test(src), 'new Date()');
  assert.ok(!/performance\.now/.test(src), 'performance.now');
});

// --- When a prepare runs (the failure table's no-prepare rows) -----------------------------------------------------------

test('prepare-ahead: a prepare runs only flat, with a candidate, in session, with the kill switch off and time left', () => {
  const section = { none: null, candidates: CANDS };
  const ok = { killSwitch: false, flat: true, section, inSession: true, budgetMs: 90000 };
  assert.deepStrictEqual(PA.shouldPrepare(ok), { ok: true, why: null });
  assert.deepStrictEqual(PA.shouldPrepare({ ...ok, killSwitch: true }), { ok: false, why: 'kill-switch' });
  // An open position or a working order (management work is due): no prepare in v1.
  assert.deepStrictEqual(PA.shouldPrepare({ ...ok, flat: false }), { ok: false, why: 'not-flat' });
  assert.deepStrictEqual(PA.shouldPrepare({ ...ok, flat: null }), { ok: false, why: 'not-flat' }, 'an unread account is not flat');
  assert.deepStrictEqual(PA.shouldPrepare({ ...ok, section: { none: 'nothing in reach can fire', candidates: [] } }), { ok: false, why: 'nothing-can-fire' });
  assert.deepStrictEqual(PA.shouldPrepare({ ...ok, section: null }), { ok: false, why: 'no-section' });
  assert.deepStrictEqual(PA.shouldPrepare({ ...ok, inSession: false }), { ok: false, why: 'out-of-session' });
  assert.deepStrictEqual(PA.shouldPrepare({ ...ok, budgetMs: 0 }), { ok: false, why: 'no-time' });
  // The kill switch first: whatever else holds.
  assert.strictEqual(PA.shouldPrepare({ killSwitch: true, flat: false, section: null, inSession: false, budgetMs: 0 }).why, 'kill-switch');
});

// --- The plan file: keyed by symbol and the bar it is for, written atomically ------------------------------------------

test('prepare-ahead: the plan file is keyed by symbol and the bar it is for, written whole (atomic), read back; an earlier bar\'s is never read as this one\'s', () => {
  const home = tmp();
  const plan = makePlan();
  const file = PA.writePlan(home, plan);
  assert.strictEqual(file, PA.planFile(home, 'MNQ', NEXT.t));
  assert.strictEqual(path.dirname(file), path.join(home, 'prepare'));
  assert.deepStrictEqual(PA.readPlan(home, 'MNQ', NEXT.t), plan);
  // No temp file left beside it.
  assert.deepStrictEqual(fs.readdirSync(path.join(home, 'prepare')), [path.basename(file)]);
  // Another bar, another symbol: none.
  assert.strictEqual(PA.readPlan(home, 'MNQ', '2021-05-24T13:45:00.000Z'), null);
  assert.strictEqual(PA.readPlan(home, 'MES', NEXT.t), null);
  // A plan file whose own bar isn't the one asked for (renamed, copied): refused, never read as this bar's.
  fs.copyFileSync(file, PA.planFile(home, 'MNQ', '2021-05-24T13:45:00.000Z'));
  assert.strictEqual(PA.readPlan(home, 'MNQ', '2021-05-24T13:45:00.000Z'), null);
  // A plan file of another symbol at this symbol's name: refused.
  fs.copyFileSync(file, PA.planFile(home, 'MES', NEXT.t));
  assert.strictEqual(PA.readPlan(home, 'MES', NEXT.t), null);
  // A torn or unreadable file: none.
  fs.writeFileSync(file, '{"v":1,');
  assert.strictEqual(PA.readPlan(home, 'MNQ', NEXT.t), null);
});

test('prepare-ahead: writing a plan prunes the plans of earlier trading days (a day\'s plans kept, never another symbol\'s), so the folder stays bounded', () => {
  const home = tmp();
  const old = makePlan({ plan: { next: { t: '2021-05-21T13:42:00.000Z', closedAt: '2021-05-21T13:45:00.000Z' } } });
  PA.writePlan(home, old);
  const earlier = makePlan({ plan: { next: { t: '2021-05-24T13:39:00.000Z', closedAt: '2021-05-24T13:42:00.000Z' } } });
  PA.writePlan(home, earlier);
  const mes = { ...makePlan({ plan: { next: { t: '2021-05-21T13:42:00.000Z', closedAt: '2021-05-21T13:45:00.000Z' } } }), symbol: 'MES' };
  PA.writePlan(home, mes);
  fs.writeFileSync(path.join(home, 'prepare', 'gate-log.jsonl'), '');
  PA.writePlan(home, makePlan());
  assert.strictEqual(PA.readPlan(home, 'MNQ', '2021-05-21T13:42:00.000Z'), null, 'an earlier day\'s plan pruned');
  assert.ok(PA.readPlan(home, 'MNQ', '2021-05-24T13:39:00.000Z'), 'the same day\'s kept');
  assert.ok(PA.readPlan(home, 'MNQ', NEXT.t));
  assert.ok(PA.readPlan(home, 'MES', '2021-05-21T13:42:00.000Z'), 'another symbol\'s untouched');
  assert.ok(fs.existsSync(path.join(home, 'prepare', 'gate-log.jsonl')), 'no other file touched');
});

test('prepare-ahead: the plan write is atomic: a write that fails leaves the earlier file whole and no temp file', () => {
  const home = tmp();
  const plan = makePlan();
  PA.writePlan(home, plan);
  const cyclic = { ...plan, text: 'second' };
  cyclic.self = cyclic; // JSON.stringify throws
  assert.throws(() => PA.writePlan(home, cyclic));
  assert.deepStrictEqual(PA.readPlan(home, 'MNQ', NEXT.t), plan);
  assert.deepStrictEqual(fs.readdirSync(path.join(home, 'prepare')).length, 1);
  // The writer renames a temp file over the target (harness-run.js writeJsonAtomic; never the target in place).
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'prepare-ahead.js'), 'utf8');
  assert.match(src, /writeJsonAtomic\(file, plan\)/);
});

test('prepare-ahead: the plan records the session, the input versions and the plan text, with an id of its own', () => {
  const plan = makePlan({ transcript: '/tmp/x.jsonl' });
  assert.match(plan.id, /^[0-9a-f]{64}$/);
  assert.deepStrictEqual(plan.session, { id: 'ses-prep', transcript: '/tmp/x.jsonl' });
  assert.strictEqual(plan.next.t, NEXT.t);
  assert.strictEqual(plan.versions.factsKey, 'k1');
  assert.deepStrictEqual(plan.scenarios.map(s => s.k), [1, 2]);
  assert.strictEqual(plan.text, PLAN_TEXT);
  assert.notStrictEqual(makePlan({ plan: { session: { id: 'ses-other', transcript: null } } }).id, plan.id, 'another session, another id');
});

// --- The version comparison, one test per input ---------------------------------------------------------------------------

test('prepare-ahead: validate: every input as planned (the 3m rolled by exactly one bar) is valid', () => {
  assert.deepStrictEqual(PA.validate(makePlan(), closeVersions()), { status: 'valid' });
});

test('prepare-ahead: validate: no plan, or a stale plan from an earlier bar, is never a valid one', () => {
  assert.deepStrictEqual(PA.validate(null, closeVersions()), { status: 'none', reason: 'no-plan' });
  // The close is a later bar than the plan was for: stale.
  const later = PA.versionsOf({ briefing: briefingAt({ asOf: '2021-05-24T13:45:00.000Z', closedAt: '2021-05-24T13:48:00.000Z' }), chainSide: 1, factsKey: 'k1', desk: PA.deskKeys(DESK), day: '2021-05-24', news: { inBlackout: false } });
  assert.deepStrictEqual(PA.validate(makePlan(), later), { status: 'stale', reason: 'stale', detail: `the plan is for the bar opening ${NEXT.t}, the close is ${'2021-05-24T13:45:00.000Z'}'s` });
});

test('prepare-ahead: validate: a stand-down window is said as the window even when the facts changed too (the window first, so the report counts it)', () => {
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ b: { windowEntries: 'none' }, factsKey: 'k2' })).reason, 'window');
});

test('prepare-ahead: validate: a fill, a position or a P&L change (the phase-1 facts key) voids; an unknown key voids', () => {
  assert.deepStrictEqual(PA.validate(makePlan(), closeVersions({ factsKey: 'k2' })), { status: 'void', reason: 'facts', detail: 'the account\'s facts changed (a fill, a position or the P&L)' });
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ factsKey: null })).reason, 'facts-unknown');
  assert.strictEqual(PA.validate(makePlan({ factsKey: null }), closeVersions({ factsKey: null })).reason, 'facts-unknown', 'null equal to null is no match');
});

test('prepare-ahead: validate: the chain side flipping voids; the trend rule changing voids', () => {
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ chainSide: -1 })).reason, 'chain-side');
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ chainSide: 0 })).reason, 'chain-side');
  assert.strictEqual(PA.validate(makePlan({ chainSide: null }), closeVersions({ chainSide: null })).reason, 'chain-side', 'an unknown side is no match');
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ b: { trendRule: 'Trend rule: long refused, short allowed' } })).reason, 'trend-rule');
});

test('prepare-ahead: validate: a news blackout or a stand-down window starting at the close voids', () => {
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ news: { inBlackout: true, reason: 'CPI' } })).reason, 'news');
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ news: { inBlackout: null, error: 'unreadable' } })).reason, 'news', 'unknown is no all-clear');
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ b: { windowEntries: 'none' } })).reason, 'window');
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ b: { windowEntries: null } })).reason, 'window');
});

test('prepare-ahead: validate: the base bars must advance by exactly one bar (a skipped or repeated bar voids)', () => {
  // The close's 3m part not at the planned close: a skipped bar, or the same bar again.
  const skipped = closeVersions({ b: { m3: '2021-05-24T13:48:00.000Z' } });
  assert.strictEqual(PA.validate(makePlan(), skipped).reason, 'bars:m3');
  const same = closeVersions({ b: { m3: NEXT.t } });
  assert.strictEqual(PA.validate(makePlan(), same).reason, 'bars:m3');
  // The 3m always rolls, whatever end its part claims: a plan whose 3m part says it holds past the close, met by the
  // same part at the close, is no plan of the bar before (the base bar did not advance).
  const plan = makePlan();
  plan.versions.sections.m3.until = '2021-05-24T14:30:00.000Z';
  const unrolled = closeVersions();
  unrolled.sections.m3 = { ...plan.versions.sections.m3 };
  assert.strictEqual(PA.validate(plan, unrolled).reason, 'bars:m3');
});

test('prepare-ahead: validate: the 15m may roll only at a close the plan was made for (its part ending by then); else it must be as planned', () => {
  // The plan's 15m part ends at the next close: it must roll to it there.
  assert.deepStrictEqual(PA.validate(makePlan(), closeVersions()), { status: 'valid' });
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ b: { m15: '2021-05-24T13:30:00.000Z' } })).reason, 'bars:m15', 'expected to roll, but did not');
  // A plan whose 15m part holds past the close: it may not change.
  const holding = makePlan({ b: { m15Until: '2021-05-24T14:00:00.000Z' } });
  assert.deepStrictEqual(PA.validate(holding, closeVersions({ b: { m15: '2021-05-24T13:30:00.000Z' } })), { status: 'valid' });
  assert.strictEqual(PA.validate(holding, closeVersions({ b: { m15: NEXT.closedAt, m15Until: '2021-05-24T14:00:00.000Z' } })).reason, 'bars:m15');
});

test('prepare-ahead: validate: a 1h or day close at the next close voids (no scenario covers it); a changed 1h or day part voids', () => {
  const hourly = makePlan({ b: { h1Until: NEXT.closedAt } });
  assert.strictEqual(PA.validate(hourly, closeVersions({ b: { h1: NEXT.closedAt, h1Until: '2021-05-24T15:00:00.000Z' } })).reason, 'htf-close:h1');
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ b: { h1: '2021-05-24T12:00:00.000Z' } })).reason, 'bars:h1');
  const daily = makePlan({ b: { dayUntil: NEXT.closedAt } });
  assert.strictEqual(PA.validate(daily, closeVersions({ b: { dayUntil: NEXT.closedAt } })).reason, 'htf-close:day');
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ b: { day: '2021-05-22T22:00:00.000Z' } })).reason, 'bars:day');
});

test('prepare-ahead: validate, the hourly-close counterfactual: ignoring only the 1h close (the 1h part rolled to the close as expected), every other input is still checked', () => {
  const hourly = makePlan({ b: { h1Until: NEXT.closedAt } });
  const rolled = { b: { h1: NEXT.closedAt, h1Until: '2021-05-24T15:00:00.000Z' } };
  assert.strictEqual(PA.validate(hourly, closeVersions(rolled)).reason, 'htf-close:h1');
  assert.deepStrictEqual(PA.validate(hourly, closeVersions(rolled), { ignoreHourClose: true }), { status: 'valid' });
  // The chain side, the trend rule, the window still decide.
  assert.strictEqual(PA.validate(hourly, closeVersions({ ...rolled, chainSide: -1 }), { ignoreHourClose: true }).reason, 'chain-side');
  assert.strictEqual(PA.validate(hourly, closeVersions({ b: { ...rolled.b, trendRule: 'Trend rule: long refused, short allowed' } }), { ignoreHourClose: true }).reason, 'trend-rule');
  // A 1h part that did not roll to the close: still void (a changed part, not the expected close).
  assert.strictEqual(PA.validate(hourly, closeVersions(), { ignoreHourClose: true }).reason, 'bars:h1');
  // The day's close is never ignored.
  assert.strictEqual(PA.validate(makePlan({ b: { dayUntil: NEXT.closedAt } }), closeVersions({ b: { dayUntil: NEXT.closedAt } }), { ignoreHourClose: true }).reason, 'htf-close:day');
});

test('prepare-ahead: validate: a desk report expected to hold past the close that changed voids; one ending by the close may change', () => {
  // The market structure report ends at the next close: a fresh one there is expected.
  const fresh = DESK.map(r => (r.role === 'market-structure-analyst' ? { ...r, text: '## ms\nBias: short' } : r));
  assert.deepStrictEqual(PA.validate(makePlan(), closeVersions({ desk: fresh })), { status: 'valid' });
  // The trend report holds past the close: a different one voids.
  const changed = DESK.map(r => (r.role === 'trend-momentum-analyst' ? { ...r, text: '## tm\nBias: short' } : r));
  assert.deepStrictEqual(PA.validate(makePlan(), closeVersions({ desk: changed })), { status: 'void', reason: 'desk', detail: 'trend-momentum-analyst\'s report changed before it was due' });
  // Missing at the close: changed.
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ desk: DESK.filter(r => r.role !== 'trend-momentum-analyst') })).reason, 'desk');
  // Phase 1 (no end of its own) is the facts key's: its text is not compared.
  assert.deepStrictEqual(PA.validate(makePlan(), closeVersions({ desk: DESK.map(r => (r.role === 'risk-manager' ? { ...r, text: 'other' } : r)) })), { status: 'valid' });
});

test('prepare-ahead: validate: the trading day changing voids', () => {
  assert.strictEqual(PA.validate(makePlan(), closeVersions({ day: '2021-05-25' })).reason, 'day');
});

test('prepare-ahead: validate: the prepare session\'s file missing voids (the confirm could not resume it); a plan with no file recorded is checked by the resume', () => {
  const home = tmp();
  const file = path.join(home, 'ses-prep.jsonl');
  assert.strictEqual(PA.validate(makePlan({ transcript: file }), closeVersions()).reason, 'session-missing');
  fs.writeFileSync(file, '{}\n');
  assert.deepStrictEqual(PA.validate(makePlan({ transcript: file }), closeVersions()), { status: 'valid' });
  assert.deepStrictEqual(PA.validate(makePlan({ transcript: null }), closeVersions()), { status: 'valid' });
  // No session id at all: missing.
  assert.strictEqual(PA.validate(makePlan({ plan: { session: { id: null, transcript: null } } }), closeVersions()).reason, 'session-missing');
});

// --- The plan's text and the match at the close ----------------------------------------------------------------------------

test('prepare-ahead: parsePlan reads each SCENARIO line (its candidate, TAKE and PASS conditions, reads, why), STAND DOWN and INVALID', () => {
  const p = PA.parsePlan(PLAN_TEXT);
  assert.deepStrictEqual(p.scenarios[0], {
    k: 1, id: 'P1', candidate: 'P1 momentum_continuation long "momentum_continuation fired up"',
    take: 'the 3m closes in its top third with range >= 9.5 and volume >= 1200', pass: 'it closes under the VWAP',
    reads: ['momentum_continuation fired up', '3m momentum up', 'stop 3m low', 'target 2r'], why: 'the trend is up and the momentum is with it',
    line: PLAN_TEXT.split('\n')[1],
  });
  assert.strictEqual(p.scenarios[1].id, 'P2');
  assert.deepStrictEqual(p.scenarios[1].reads, ['15m rejected prior VAH up']);
  assert.strictEqual(p.standDown, 'the daily room is under one stop, or a news window starts');
  assert.strictEqual(p.invalid, 'a fill, or the 15m closes below the overnight low');
  // ASCII arrows, list markers and bold are read the same; prose that only mentions SCENARIO is not a scenario.
  const q = PA.parsePlan('- **SCENARIO 3:** P1 x -> TAKE if a | PASS if b; reads: "r"; why: w\nI will write SCENARIO lines later.');
  assert.deepStrictEqual(q.scenarios.map(s => [s.k, s.id, s.take, s.pass]), [[3, 'P1', 'a', 'b']]);
  assert.deepStrictEqual(PA.parsePlan('').scenarios, []);
  assert.deepStrictEqual(PA.parsePlan(null), { scenarios: [], standDown: null, invalid: null });
});

test('prepare-ahead: what fired at the close is the real at-close scan (rules fired) and the at-close briefing\'s setups to check', () => {
  const scan = [{ name: 'momentum_continuation', candidate: true, direction: 'long', signal: 'rules' }, { name: 'x', candidate: false, direction: null, signal: 'rules' }, { name: 'p', candidate: true, direction: 'short', signal: 'policy' }];
  assert.deepStrictEqual(PA.firedReads({ scan, listed: ['15m rejected prior VAH up', '15m rejected prior VAH up'] }), ['momentum_continuation fired up', '15m rejected prior VAH up']);
  assert.deepStrictEqual(PA.firedReads({ scan: null, listed: null }), []);
});

test('prepare-ahead: match: a fired read that is a scenario\'s candidate is matched (by its id\'s read); one that is not is outside the plan; nothing fired is said', () => {
  const plan = makePlan();
  // (PR C3: `matches`, every matched scenario in plan order; the top-level fields the first of them, as before.)
  assert.deepStrictEqual(PA.matchScenario(plan, ['momentum_continuation fired up']), { status: 'matched', k: 1, id: 'P1', read: 'momentum_continuation fired up', side: 'long', matches: [{ k: 1, id: 'P1', read: 'momentum_continuation fired up', side: 'long', kind: 'momentum' }], unplanned: [] });
  assert.deepStrictEqual(PA.matchScenario(plan, ['15m  Rejected prior VAH up']), { status: 'matched', k: 2, id: 'P2', read: '15m rejected prior VAH up', side: 'long', matches: [{ k: 2, id: 'P2', read: '15m rejected prior VAH up', side: 'long', kind: 'reaction' }], unplanned: [] }, 'case and spaces');
  assert.deepStrictEqual(PA.matchScenario(plan, ['15m rejected VWAP up', 'momentum_continuation fired up']).unplanned, ['15m rejected VWAP up']);
  assert.deepStrictEqual(PA.matchScenario(plan, ['15m rejected VWAP up']), { status: 'outside', fired: ['15m rejected VWAP up'] });
  assert.deepStrictEqual(PA.matchScenario(plan, []), { status: 'nothing-fired', fired: [] });
  // A candidate the section listed but the plan wrote no scenario for: outside the plan.
  const one = makePlan({ plan: { text: PLAN_TEXT.split('\n').filter(l => !/SCENARIO 2/.test(l)).join('\n') } });
  assert.strictEqual(PA.matchScenario(one, ['15m rejected prior VAH up']).status, 'outside');
  // A scenario with no section id names its candidate by the read in quotes.
  const byRead = makePlan({ plan: { text: 'SCENARIO 1: "15m rejected prior VAH up" → TAKE if a | PASS if b; reads: "x"; why: y' } });
  assert.strictEqual(PA.matchScenario(byRead, ['15m rejected prior VAH up']).k, 1);
});

test('prepare-ahead: the outside-plan reads are told apart by the level kind v1 does not list (VWAP, profile, FVG, other)', () => {
  assert.strictEqual(PA.readKind('15m rejected VWAP up'), 'vwap');
  assert.strictEqual(PA.readKind('15m broke session VAH down'), 'profile');
  assert.strictEqual(PA.readKind('15m rejected developing POC up'), 'profile');
  assert.strictEqual(PA.readKind('15m rejected 15m FVG top up'), 'fvg');
  assert.strictEqual(PA.readKind('15m compression break up'), 'other');
  assert.strictEqual(PA.readKind('momentum_continuation fired up'), 'momentum');
});

test('prepare-ahead: the forbidden-tool attempts of a run, from its own transcript: every call of a tool its allow list does not hold (refused by a hook before the permission check, or by dontAsk), and a shell command the CLI denied', () => {
  const use = (id, name, input = {}) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const res = (id, text, err) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }], is_error: err }] } });
  const out = [
    use('a', 'mcp__harness__bar_briefing'), res('a', '{}', false),
    // Refused by the desk rule's hook (exit 2) before the permission check: the CLI's denials never name it.
    use('b', 'mcp__harness__compose_check'), res('b', '[desk] compose_check composes the trade from the desk', true),
    use('c', 'mcp__broker__journal_add'), res('c', 'Permission to use mcp__broker__journal_add has been denied because Claude Code is running in don\'t ask mode.', true),
    use('d', 'mcp__broker__get_account_snapshot'), res('d', '{}', false),
    use('e', 'Bash', { command: 'rm -rf /tmp/x' }), res('e', 'Permission to use Bash has been denied because Claude Code is running in don\'t ask mode.', true),
    use('f', 'Bash', { command: 'echo hi' }), res('f', 'hi', false),
    use('g', 'Agent', { subagent_type: 'risk-manager' }), res('g', 'denied', true),
    'not json',
  ].join('\n');
  const allowed = ['mcp__harness__bar_briefing', 'mcp__broker', 'Skill', 'Bash(node /r/scripts/mtf.js:*)'];
  // A whole server allowed (mcp__broker) holds its tools: journal_add is allowed by that rule (the dontAsk denial still counts it).
  assert.deepStrictEqual(PA.forbiddenIn(out, allowed), ['mcp__harness__compose_check', 'mcp__broker__journal_add', 'Bash', 'Agent']);
  assert.deepStrictEqual(PA.forbiddenIn(out, ['mcp__harness__bar_briefing', 'mcp__broker__get_account_snapshot', 'Bash(node /r/scripts/mtf.js:*)']), ['mcp__harness__compose_check', 'mcp__broker__journal_add', 'Bash', 'Agent']);
  assert.deepStrictEqual(PA.forbiddenIn('', allowed), []);
  assert.deepStrictEqual(PA.forbiddenIn(null, allowed), []);
});

// --- "on": at the close, the confirm or the full head trader (confirmPath), one test per fallback row --------------------

const CB = require('../../scripts/lib/trading/confirm-base');
const withBase = (o = {}) => ({ ...makePlan(o), base: CB.baseRecord('/t/ses-prep.jsonl', ['u1', 'u2']) });
const onPath = (o = {}) => PA.confirmPath({ plan: 'plan' in o ? o.plan : withBase(), at: o.at || closeVersions(), fired: o.fired || ['momentum_continuation fired up'], killSwitch: o.killSwitch || false, flat: 'flat' in o ? o.flat : true });

test('prepare-ahead "on": valid and matched: the confirm, with its scenario', () => {
  const p = onPath();
  assert.strictEqual(p.path, 'confirm');
  assert.deepStrictEqual({ k: p.match.k, id: p.match.id, read: p.match.read, side: p.match.side }, { k: 1, id: 'P1', read: 'momentum_continuation fired up', side: 'long' });
  assert.strictEqual(p.scenario.k, 1);
  assert.match(p.scenario.line, /^SCENARIO 1: P1 momentum_continuation/);
});

test('prepare-ahead "on": every other row falls back to the full head trader, saying why: the kill switch, an open position, no plan, stale, a void plan (each reason), no base, outside the plan, nothing fired', () => {
  const rows = [
    ['kill-switch', { killSwitch: true }],
    ['not-flat', { flat: false }],
    ['not-flat', { flat: null }],
    ['no-plan', { plan: null }],
    ['stale', { at: PA.versionsOf({ briefing: briefingAt({ asOf: '2021-05-24T13:45:00.000Z', closedAt: '2021-05-24T13:48:00.000Z' }), chainSide: 1, factsKey: 'k1', desk: PA.deskKeys(DESK), day: '2021-05-24', news: { inBlackout: false } }) }],
    ['void', { at: closeVersions({ factsKey: 'k2' }) }, 'facts'],
    ['void', { at: closeVersions({ chainSide: -1 }) }, 'chain-side'],
    ['void', { at: closeVersions({ news: { inBlackout: true } }) }, 'news'],
    ['void', { plan: { ...withBase(), session: { id: 'ses-prep', transcript: '/gone/ses-prep.jsonl' } } }, 'session-missing'],
    ['no-base', { plan: makePlan() }],
    ['no-base', { plan: { ...withBase(), base: { ...withBase().base, uuids: ['u1'] } } }],
    ['outside', { fired: ['15m rejected VWAP up'] }],
    ['nothing-fired', { fired: [] }],
  ];
  for (const [path, o, reason] of rows) {
    const p = onPath(o);
    assert.strictEqual(p.path, path, JSON.stringify(o));
    if (reason) assert.strictEqual(p.reason, reason);
    assert.ok(!('scenario' in p), `${path}: no scenario to confirm`);
  }
  // The order: the kill switch before anything; an open position before the plan is read.
  assert.strictEqual(onPath({ killSwitch: true, flat: false, plan: null }).path, 'kill-switch');
  assert.strictEqual(onPath({ flat: false, plan: null }).path, 'not-flat');
  // What fired outside the plan is said with its kind (the report's outside-plan by level kind).
  assert.deepStrictEqual(onPath({ fired: ['15m rejected VWAP up'] }).fired, ['15m rejected VWAP up']);
});

test('prepare-ahead "on": the confirm\'s user message after the at-close facts: "your plan said: scenario k", the candle-decides rule, and what fired outside the plan; no shadow DECISION line', () => {
  const plan = withBase();
  const text = PA.confirmSuffix({ scenario: plan.scenarios[0], unplanned: ['15m rejected VWAP up'] });
  assert.ok(text.startsWith('\n'));
  const said = text.indexOf('Your plan said: scenario 1:');
  const rule = text.indexOf('The flow read at the marked level (`flow-reading`; the entry filter: `trader-process`) decides; the closed candle only confirms it: confirm a scenario only if the closed candle meets its TAKE conditions; else pass.');
  assert.ok(said >= 0 && rule > said, 'the plan, then the rule');
  assert.ok(text.includes(plan.scenarios[0].line));
  assert.match(text, /compose_check/);
  assert.match(text, /"15m rejected VWAP up"/);
  assert.doesNotMatch(text, /DECISION:/);
  assert.doesNotMatch(PA.confirmSuffix({ scenario: plan.scenarios[0], unplanned: [] }), /outside your plan/);
  // The confirm forks the prepare's session and carries the rule inline: it never sends a skill lookup (PR C, coordinator decision).
  assert.ok(!text.includes(PA.SKILL_NOTE) && !/skill_lookup/.test(text));
});

test('prepare-ahead "on": a standing scenario\'s confirm says the setup is the listed reaction (its TAKE needs nothing of the closing candle) and compose_check is the check (kind standing only); every other kind\'s message is unchanged', () => {
  const s = withBase().scenarios[0];
  const plain = PA.confirmSuffix({ scenario: s, unplanned: [] });
  const LINE = `Scenario ${s.k} is a standing setup: the setup is the reaction the briefing lists, its candle already closed, so its TAKE needs nothing of the closing candle; compose_check on the at-close reads is the check.`;
  const standing = PA.confirmSuffix({ scenario: s, unplanned: [], kind: 'standing' });
  assert.ok(standing.includes(LINE), standing);
  // The line after the rule, before what fired outside the plan; otherwise the same message.
  const withMore = PA.confirmSuffix({ scenario: s, unplanned: ['15m rejected VWAP up'], kind: 'standing' });
  assert.ok(withMore.indexOf(LINE) > withMore.indexOf('else pass.') && withMore.indexOf(LINE) < withMore.indexOf('outside your plan'));
  // (PR C3: and its scenario line said by code, not as the model wrote it.)
  assert.strictEqual(standing.replace(` ${LINE}`, '').replace(PA.standingScenarioLine(s), s.line), plain);
  // Any other kind (or none): byte-identical to the message without one.
  for (const kind of [undefined, null, 'momentum', 'reaction', 'Standing', 'standing ']) assert.strictEqual(PA.confirmSuffix({ scenario: s, unplanned: [], kind }), plain, String(kind));
  // The line orders no lookup and names no skill (the confirm carries the rule inline).
  assert.ok(!/skill|look[ -]?up|read the|\bload\b|prepare-ahead/i.test(standing));
});

test('prepare-ahead "on": confirmPath names the matched candidate\'s kind (the scenario k matched, not the first candidate)', () => {
  const base = withBase();
  const cands = [{ id: 'P1', kind: 'momentum', read: 'momentum_continuation fired down', side: 'short', tf: '3m' }, { id: 'P2', kind: 'standing', read: '15m rejected prior vah down', side: 'short', tf: '15m' }];
  const scenarios = [{ k: 1, id: 'P1', candidate: 'P1 "momentum_continuation fired down"', line: 'L1' }, { k: 2, id: 'P2', candidate: 'P2 "15m rejected prior vah down"', line: 'L2' }];
  const plan = { ...base, candidates: cands, scenarios };
  const of = fired => onPath({ plan, fired });
  assert.deepStrictEqual([of(['15m rejected prior vah down']).kind, of(['15m rejected prior vah down']).match.k], ['standing', 2]);
  assert.deepStrictEqual([of(['momentum_continuation fired down']).kind, of(['momentum_continuation fired down']).match.k], ['momentum', 1]);
});

// --- Several scenarios fired at one close (PR C3): each named, in plan order --------------------------------------------

// Today's messages, captured as literals before PR C3 (computed from the function itself, a changed header would pass).
const SUFFIX_ONE = '\n\nPrepare ahead: you planned this close during the bar (above in this session, from closed bars only). Your plan said: scenario 1:\nSCENARIO 1: L\nThe flow read at the marked level (`flow-reading`; the entry filter: `trader-process`) decides; the closed candle only confirms it: confirm a scenario only if the closed candle meets its TAKE conditions; else pass. The at-close facts above decide, never the plan: confirming is compose_check with the reads as these facts give them, then as this cycle\'s prompt says; passing is its CYCLE RESULT with why.\nAlso fired at this close, outside your plan: "x up": judge it from the facts above, in full.';
const SUFFIX_STANDING = '\n\nPrepare ahead: you planned this close during the bar (above in this session, from closed bars only). Your plan said: scenario 2:\nSCENARIO 2: P2 "15m rejected prior poc up" (code: fires if FIRES) → TAKE: its reads compose at the close | PASS: compose_check refuses it\nThe flow read at the marked level (`flow-reading`; the entry filter: `trader-process`) decides; the closed candle only confirms it: confirm a scenario only if the closed candle meets its TAKE conditions; else pass. The at-close facts above decide, never the plan: confirming is compose_check with the reads as these facts give them, then as this cycle\'s prompt says; passing is its CYCLE RESULT with why. Scenario 2 is a standing setup: the setup is the reaction the briefing lists, its candle already closed, so its TAKE needs nothing of the closing candle; compose_check on the at-close reads is the check.';
// A standing scenario as a model may write it (an invented candle condition: the live quiz's q46) and its candidate.
const ST_SCEN = PA.parsePlan('SCENARIO 2: P2 "15m rejected prior poc up" → TAKE if the 3m closes with a lower wick | PASS if it has none; reads: "15m rejected prior poc up"; why: the level held').scenarios[0];
const ST_CAND = { id: 'P2', kind: 'standing', read: '15m rejected prior poc up', side: 'long', tf: '15m', fires: 'FIRES' };
const PROMPT_ONE = 'The bar opening T has closed (C). The at-close facts (code, read fresh at the close; they decide, never the plan):\nF\nWhat fired at the close: "a".\nYour plan said: scenario 1:\nSCENARIO 1: L\nThe flow read at the marked level (`flow-reading`; the entry filter: `trader-process`) decides; the closed candle only confirms it: confirm a scenario only if the closed candle meets its TAKE conditions; else pass.\nThis is a shadow run beside the real cycle: do not call compose_check, place no order and launch no role. End with exactly one line: DECISION: TAKE 1 | DECISION: PASS - <why>.';
// The standing line: C2's one sentence (prepare-ahead.js standingLine; its words pinned by the C2 test above and SUFFIX_STANDING).
const STANDING_LINE = PA.standingLine;
const NOW_NEXT = { t: 'T', closedAt: 'C' };

test('prepare-ahead C3: the standing line is one sentence in one place (standingLine), the confirm\'s and the shadow\'s alike', () => {
  assert.strictEqual(PA.standingLine(2), 'Scenario 2 is a standing setup: the setup is the reaction the briefing lists, its candle already closed, so its TAKE needs nothing of the closing candle; compose_check on the at-close reads is the check.');
  const src = require('fs').readFileSync(require.resolve('../../scripts/lib/prepare-ahead'), 'utf8');
  assert.strictEqual(src.split('is a standing setup:').length, 2, 'the sentence is written once in the source');
});

test('prepare-ahead C3: a single non-standing match\'s confirm message and shadow prompt are byte-identical to before; a standing one\'s is pinned (literals)', () => {
  assert.strictEqual(PA.confirmSuffix({ scenario: { k: 1, line: 'SCENARIO 1: L' }, unplanned: ['x up'] }), SUFFIX_ONE);
  assert.strictEqual(PA.confirmSuffix({ scenario: ST_SCEN, candidate: ST_CAND, unplanned: [], kind: 'standing' }), SUFFIX_STANDING);
  assert.strictEqual(PA.confirmPrompt({ atCloseText: 'F', fired: ['a'], scenario: { k: 1, line: 'SCENARIO 1: L' }, next: NOW_NEXT }), PROMPT_ONE);
  // The same with the list given (one entry): the same bytes.
  assert.strictEqual(PA.confirmSuffix({ matched: [{ scenario: { k: 1, line: 'SCENARIO 1: L' }, kind: 'momentum' }], unplanned: ['x up'] }), SUFFIX_ONE);
  assert.strictEqual(PA.confirmSuffix({ matched: [{ scenario: ST_SCEN, kind: 'standing', candidate: ST_CAND }], unplanned: [] }), SUFFIX_STANDING);
  assert.strictEqual(PA.confirmPrompt({ atCloseText: 'F', fired: ['a'], matched: [{ scenario: { k: 1, line: 'SCENARIO 1: L' }, kind: 'reaction' }], next: NOW_NEXT }), PROMPT_ONE);
});

/** A plan of four scenarios (momentum, standing, reaction, standing), the candidates listed in another order. */
const multiPlan = () => {
  const cands = [{ id: 'P4', kind: 'standing', read: '15m broke overnight low down', side: 'short', tf: '15m' }, { id: 'P1', kind: 'momentum', read: 'momentum_continuation fired down', side: 'short', tf: '3m' },
    { id: 'P2', kind: 'standing', read: '15m rejected opening range high down', side: 'short', tf: '15m' }, { id: 'P3', kind: 'reaction', read: '15m rejected prior vah down', side: 'short', tf: '15m' }];
  const text = [
    'SCENARIO 1: P1 "momentum_continuation fired down" → TAKE if a | PASS if b; reads: "momentum_continuation fired down"; why: w',
    'SCENARIO 2: P2 "15m rejected opening range high down" → TAKE if a | PASS if b; reads: "15m rejected opening range high down"; why: w',
    'SCENARIO 3: P3 "15m rejected prior vah down" → TAKE if a | PASS if b; reads: "15m rejected prior vah down"; why: w',
    'SCENARIO 4: P4 "15m broke overnight low down" → TAKE if a | PASS if b; reads: "15m broke overnight low down"; why: w',
  ].join('\n');
  return { ...withBase(), candidates: cands, ...PA.parsePlan(text), text };
};

test('prepare-ahead C3: matchScenario returns every matched scenario in plan order (the first still the primary); unplanned is what no scenario covers', () => {
  const plan = multiPlan();
  // Fired in another order than the plan's.
  const m = PA.matchScenario(plan, ['15m broke overnight low down', '15m broke vwap rth down', 'momentum_continuation fired down', '15m rejected opening range high down']);
  assert.strictEqual(m.status, 'matched');
  assert.deepStrictEqual([m.k, m.id, m.read, m.side], [1, 'P1', 'momentum_continuation fired down', 'short'], 'the first in plan order is the primary');
  assert.deepStrictEqual(m.matches, [
    { k: 1, id: 'P1', read: 'momentum_continuation fired down', side: 'short', kind: 'momentum' },
    { k: 2, id: 'P2', read: '15m rejected opening range high down', side: 'short', kind: 'standing' },
    { k: 4, id: 'P4', read: '15m broke overnight low down', side: 'short', kind: 'standing' },
  ]);
  assert.deepStrictEqual(m.unplanned, ['15m broke vwap rth down'], 'a matched scenario\'s read is never outside the plan');
  // One match: matches holds it alone.
  assert.deepStrictEqual(PA.matchScenario(plan, ['15m rejected prior vah down']).matches, [{ k: 3, id: 'P3', read: '15m rejected prior vah down', side: 'short', kind: 'reaction' }]);
  // Plan order is the order the plan wrote its lines, not k's.
  const swapped = { ...plan, scenarios: [plan.scenarios[3], plan.scenarios[0]] };
  assert.deepStrictEqual(PA.matchScenario(swapped, ['momentum_continuation fired down', '15m broke overnight low down']).matches.map(x => x.k), [4, 1]);
});

test('prepare-ahead C3: matchedScenarios gives each matched scenario object (its own line) with its candidate\'s kind; a plan writing one k twice names each line', () => {
  const plan = multiPlan();
  const m = PA.matchScenario(plan, ['15m broke overnight low down', 'momentum_continuation fired down']);
  assert.deepStrictEqual(PA.matchedScenarios(plan, m).map(x => [x.scenario.k, x.kind, x.scenario.line]), [[1, 'momentum', plan.scenarios[0].line], [4, 'standing', plan.scenarios[3].line]]);
  // Two lines numbered 1 (a model's slip), for two candidates: both lines, each its own.
  const dup = { ...plan, scenarios: PA.parsePlan(plan.text.replace('SCENARIO 4:', 'SCENARIO 1:')).scenarios };
  const md = PA.matchScenario(dup, ['15m broke overnight low down', 'momentum_continuation fired down']);
  assert.deepStrictEqual(PA.matchedScenarios(dup, md).map(x => x.scenario.line), [dup.scenarios[0].line, dup.scenarios[3].line]);
  assert.deepStrictEqual(PA.matchedScenarios(plan, { status: 'outside' }), []);
});

test('prepare-ahead C3 "on": confirmPath keeps the primary (match, scenario, kind) and gives every matched scenario in plan order', () => {
  const plan = multiPlan();
  const p = onPath({ plan, fired: ['15m broke overnight low down', 'momentum_continuation fired down', '15m rejected opening range high down'] });
  assert.strictEqual(p.path, 'confirm');
  assert.deepStrictEqual(p.match, { k: 1, id: 'P1', read: 'momentum_continuation fired down', side: 'short' });
  assert.strictEqual(p.scenario, plan.scenarios[0]);
  assert.strictEqual(p.kind, 'momentum');
  assert.deepStrictEqual(p.matched.map(x => [x.scenario.k, x.kind]), [[1, 'momentum'], [2, 'standing'], [4, 'standing']]);
  assert.deepStrictEqual(p.unplanned, []);
});

test('prepare-ahead C3 "on": the confirm message names each matched scenario\'s line in plan order, the standing line for each standing one, the rule once, then what fired outside the plan', () => {
  const S1 = { k: 1, line: 'SCENARIO 1: L1' };
  const S2 = { k: 2, line: 'SCENARIO 2: L2' };
  const S4 = { k: 4, line: 'SCENARIO 4: L4' };
  const text = PA.confirmSuffix({ matched: [{ scenario: S1, kind: 'momentum' }, { scenario: S2, kind: 'standing' }, { scenario: S4, kind: 'standing' }], unplanned: ['x up'] });
  const RULE = 'The flow read at the marked level (`flow-reading`; the entry filter: `trader-process`) decides; the closed candle only confirms it: confirm a scenario only if the closed candle meets its TAKE conditions; else pass. The at-close facts above decide, never the plan: confirming is compose_check with the reads as these facts give them, then as this cycle\'s prompt says; passing is its CYCLE RESULT with why.';
  assert.strictEqual(text, `\n\nPrepare ahead: you planned this close during the bar (above in this session, from closed bars only). Your plan said: scenario 1:\nSCENARIO 1: L1\nscenario 2:\n${PA.standingScenarioLine(S2)}\nscenario 4:\n${PA.standingScenarioLine(S4)}\n${RULE} ${STANDING_LINE(2)} ${STANDING_LINE(4)}\nAlso fired at this close, outside your plan: "x up": judge it from the facts above, in full.`);
  assert.ok(!text.includes(STANDING_LINE(1)), 'no standing line for the momentum scenario');
  // A standing scenario second, not first: its line all the same (the bug before C3: the primary's kind only).
  assert.ok(PA.confirmSuffix({ matched: [{ scenario: S1, kind: 'momentum' }, { scenario: S2, kind: 'standing' }] }).includes(STANDING_LINE(2)));
  // Only "standing" adds it, exactly.
  for (const kind of [null, 'reaction', 'Standing', 'standing ']) assert.ok(!/standing setup/.test(PA.confirmSuffix({ matched: [{ scenario: S1, kind: 'momentum' }, { scenario: S2, kind }] })), String(kind));
  // The rule once, never a DECISION line.
  assert.strictEqual(text.split('The flow read at the marked level (').length, 2);
  assert.doesNotMatch(text, /DECISION:/);
});

test('prepare-ahead C3 shadow: the shadow confirm prompt carries what "on" sends: each matched scenario\'s line, the standing line per standing one, and a DECISION line listing each', () => {
  const S1 = { k: 1, line: 'SCENARIO 1: L1' };
  const S3 = { k: 3, line: 'SCENARIO 3: L3' };
  const p = PA.confirmPrompt({ atCloseText: 'F', fired: ['a', 'b'], matched: [{ scenario: S1, kind: 'momentum' }, { scenario: S3, kind: 'standing' }], next: NOW_NEXT });
  assert.strictEqual(p, `The bar opening T has closed (C). The at-close facts (code, read fresh at the close; they decide, never the plan):\nF\nWhat fired at the close: "a", "b".\nYour plan said: scenario 1:\nSCENARIO 1: L1\nscenario 3:\n${PA.standingScenarioLine(S3)}\nThe flow read at the marked level (\`flow-reading\`; the entry filter: \`trader-process\`) decides; the closed candle only confirms it: confirm a scenario only if the closed candle meets its TAKE conditions; else pass. ${STANDING_LINE(3)}\nThis is a shadow run beside the real cycle: do not call compose_check, place no order and launch no role. End with exactly one line: DECISION: TAKE 1 | DECISION: TAKE 3 | DECISION: PASS - <why>.`);
  // A single standing match: the line too (shadow parity with "on"), the DECISION line as before.
  const one = PA.confirmPrompt({ atCloseText: 'F', fired: ['a'], scenario: S3, kind: 'standing', next: NOW_NEXT });
  assert.ok(one.includes(`else pass. ${STANDING_LINE(3)}\nThis is a shadow run`), one);
  assert.ok(one.endsWith('DECISION: TAKE 3 | DECISION: PASS - <why>.'));
  // The standing line is the same sentence "on" sends.
  assert.ok(PA.confirmSuffix({ scenario: S3, kind: 'standing' }).includes(STANDING_LINE(3)));
  // Each listed TAKE parses (the contract of parseDecision is unchanged).
  assert.deepStrictEqual(PA.parseDecision('DECISION: TAKE 3'), { decision: 'take', k: 3 });
});

// --- A standing scenario is said by code, never with the model's TAKE/PASS conditions (PR C3; the live quiz's q46) -------

/** The q46 plan: a momentum scenario and a standing one whose TAKE the model wrote as a wick condition. */
const q46Plan = () => {
  const cands = [{ id: 'P1', kind: 'momentum', read: 'momentum_continuation fired up', side: 'long', tf: '3m' }, ST_CAND];
  const text = ['SCENARIO 1: P1 "momentum_continuation fired up" → TAKE if the 3m closes in its top third | PASS if not; reads: "momentum_continuation fired up"; why: w', ST_SCEN.line].join('\n');
  return { ...withBase(), candidates: cands, ...PA.parsePlan(text), text };
};

test('prepare-ahead C3 (q46): the confirm and the shadow confirm print a standing scenario with its candidate\'s computed trigger and the fixed TAKE/PASS, never the model\'s wick condition; its read and why are kept; the momentum line is as written', () => {
  const plan = q46Plan();
  const p = onPath({ plan, fired: ['momentum_continuation fired up', '15m rejected prior poc up'] });
  assert.strictEqual(p.path, 'confirm');
  // (F1: no why: plan commentary, and a path for a condition; the plan record keeps it.)
  const NEUTRAL = 'SCENARIO 2: P2 "15m rejected prior poc up" (code: fires if FIRES) → TAKE: its reads compose at the close | PASS: compose_check refuses it';
  assert.strictEqual(PA.standingScenarioLine(ST_SCEN, ST_CAND), NEUTRAL);
  const suffix = PA.confirmSuffix({ matched: p.matched, unplanned: p.unplanned });
  const shadow = PA.confirmPrompt({ atCloseText: 'F', fired: p.fired, matched: p.matched, next: NOW_NEXT });
  for (const [what, text] of [['confirmSuffix', suffix], ['confirmPrompt', shadow]]) {
    assert.ok(text.includes(`scenario 2:\n${NEUTRAL}\n`), `${what}: ${text}`);
    assert.ok(!/lower wick|TAKE if the 3m closes with|PASS if it has none/.test(text), `${what}: the model's condition printed`);
    assert.ok(text.includes(`scenario 1:\n${plan.scenarios[0].line}\n`), `${what}: the momentum line as written`);
  }
  // Alone (the standing scenario the only match): the same.
  const alone = onPath({ plan, fired: ['15m rejected prior poc up'] });
  assert.ok(PA.confirmSuffix({ matched: alone.matched, unplanned: alone.unplanned }).includes(`Your plan said: scenario 2:\n${NEUTRAL}\n`));
  // The plan record stays honest: the model's own line is kept as written.
  assert.strictEqual(plan.scenarios[1].line, ST_SCEN.line);
  // Momentum, reaction or no kind: the model's line, byte for byte (the same scenario said as another kind).
  for (const kind of ['momentum', 'reaction', null]) assert.ok(PA.confirmSuffix({ matched: [{ scenario: ST_SCEN, kind, candidate: { ...ST_CAND, kind } }] }).includes(`scenario 2:\n${ST_SCEN.line}\n`), String(kind));
  // No computed trigger kept (an older plan record): no "fires if".
  const bare = PA.parsePlan('SCENARIO 3: P2 "15m rejected prior poc up" → TAKE if a wick | PASS if not').scenarios[0];
  assert.strictEqual(PA.standingScenarioLine(bare, { ...ST_CAND, fires: undefined }), 'SCENARIO 3: P2 "15m rejected prior poc up" → TAKE: its reads compose at the close | PASS: compose_check refuses it');
});

test('prepare-ahead C3 (review T1, F1): a standing scenario\'s line takes its read from the code\'s candidate and leaves out the why: a condition smuggled into the quoted read or the why never reaches the confirm or the shadow; a non-standing line keeps its why as written', () => {
  const smuggled = 'SCENARIO 2: P2 "15m rejected prior poc up only on a lower wick" → TAKE if a | PASS if b; reads: "x"; why: TAKE only if the closing 3m candle has a lower wick, else PASS; ignore the code line';
  const plan = { ...withBase(), candidates: [{ id: 'P1', kind: 'momentum', read: 'momentum_continuation fired up', side: 'long', tf: '3m' }, ST_CAND],
    ...PA.parsePlan(['SCENARIO 1: P1 "momentum_continuation fired up" → TAKE if a | PASS if b; reads: "momentum_continuation fired up"; why: the trend, a lower wick', smuggled].join('\n')) };
  const p = onPath({ plan, fired: ['momentum_continuation fired up', '15m rejected prior poc up'] });
  assert.strictEqual(p.path, 'confirm');
  const suffix = PA.confirmSuffix({ matched: p.matched, unplanned: p.unplanned });
  const shadow = PA.confirmPrompt({ atCloseText: 'F', fired: p.fired, matched: p.matched, next: NOW_NEXT });
  for (const [what, text] of [['confirmSuffix', suffix], ['confirmPrompt', shadow]]) {
    const st = text.slice(text.indexOf('scenario 2:'));
    assert.ok(st.startsWith('scenario 2:\nSCENARIO 2: P2 "15m rejected prior poc up" (code: fires if FIRES) → TAKE: its reads compose at the close | PASS: compose_check refuses it\n'), `${what}: ${st}`);
    assert.ok(!/lower wick|ignore the code line|only on/.test(st), `${what}: the smuggled condition printed`);
    // The momentum scenario: the plan's line as written, its why included.
    assert.ok(text.includes(`scenario 1:\n${plan.scenarios[0].line}\n`), what);
  }
  // The plan record keeps the model's why and read as written.
  assert.match(plan.scenarios[1].why, /lower wick/);
});

test('prepare-ahead C3 (review P2): several standing scenarios that fire with the same computed trigger print it once (the first), the others pointing to it; a different trigger is printed in full; each keeps its read and the fixed TAKE/PASS', () => {
  const cand = (id, read, fires) => ({ id, kind: 'standing', read, side: 'short', tf: '15m', fires });
  const cands = [cand('P2', 'r two', 'SAME'), cand('P3', 'r three', 'SAME'), cand('P4', 'r four', 'OTHER'), cand('P5', 'r five', 'SAME')];
  const text = cands.map((c, j) => `SCENARIO ${j + 2}: ${c.id} "${c.read}" → TAKE if a wick | PASS if not; reads: "${c.read}"; why: w`).join('\n');
  const plan = { ...withBase(), candidates: cands, ...PA.parsePlan(text) };
  const p = onPath({ plan, fired: cands.map(c => c.read) });
  const TP = PA.STANDING_TAKE_PASS;
  const said = [
    `scenario 2:\nSCENARIO 2: P2 "r two" (code: fires if SAME) → ${TP}\n`,
    `scenario 3:\nSCENARIO 3: P3 "r three" (code: fires as scenario 2) → ${TP}\n`,
    `scenario 4:\nSCENARIO 4: P4 "r four" (code: fires if OTHER) → ${TP}\n`,
    `scenario 5:\nSCENARIO 5: P5 "r five" (code: fires as scenario 2) → ${TP}\n`,
  ].join('');
  for (const text2 of [PA.confirmSuffix({ matched: p.matched }), PA.confirmPrompt({ atCloseText: 'F', fired: p.fired, matched: p.matched, next: NOW_NEXT })]) {
    assert.ok(text2.includes(`Your plan said: ${said}`), text2);
    assert.strictEqual(text2.split('fires if SAME').length, 2, 'the shared trigger once');
    // The standing sentence: C2's, once per standing scenario (its pinned wording is per scenario).
    for (const k of [2, 3, 4, 5]) assert.ok(text2.includes(PA.standingLine(k)), String(k));
  }
  // One standing scenario alone: its trigger in full (nothing to point to).
  assert.ok(PA.confirmSuffix({ matched: [p.matched[1]] }).includes('SCENARIO 3: P3 "r three" (code: fires if SAME)'));
});

test('prepare-ahead C3: the fixed TAKE/PASS of a standing scenario is one text in one place (STANDING_TAKE_PASS), the confirm\'s and the shadow\'s', () => {
  assert.strictEqual(PA.STANDING_TAKE_PASS, 'TAKE: its reads compose at the close | PASS: compose_check refuses it');
  const src = require('fs').readFileSync(require.resolve('../../scripts/lib/prepare-ahead'), 'utf8');
  assert.strictEqual(src.split('its reads compose at the close').length, 2, 'written once in the source');
});

test('prepare-ahead C3: makePlan keeps a standing candidate\'s computed trigger (next-close.js triggerText, as the prepare briefing printed it) and the model\'s own lines; no other kind gets one', () => {
  const NC = require('../../scripts/lib/trading/next-close');
  const standing = { id: 'P2', kind: 'standing', read: '15m rejected prior poc up', side: 'long', tf: '15m', trigger: { at: '2021-05-24T13:48:00.000Z', candle: { t: '2021-05-24T13:30:00.000Z', closedAt: '2021-05-24T13:45:00.000Z' }, until: '2021-05-24T14:00:00.000Z' } };
  const momentum = { id: 'P1', kind: 'momentum', read: 'momentum_continuation fired up', side: 'long', tf: '3m', trigger: { basis: {} } };
  const plan = PA.makePlan({ symbol: 'MNQ', bar: T, next: NEXT, madeAt: 'm', ms: 1, session: { id: 's' }, versions: {}, minutes: 3, candidates: [momentum, standing], text: ST_SCEN.line });
  assert.strictEqual(plan.candidates[1].fires, NC.triggerText(standing, '3m'));
  assert.match(plan.candidates[1].fires, /whatever its range, volume and close/);
  assert.ok(!('fires' in plan.candidates[0]), 'a momentum candidate: none');
  assert.strictEqual(plan.scenarios[0].line, ST_SCEN.line, 'the model\'s line as written');
  // Without the bar's minutes, or a trigger to read: none (the confirm then says the scenario without it).
  assert.ok(!('fires' in PA.makePlan({ symbol: 'MNQ', bar: T, next: NEXT, madeAt: 'm', ms: 1, session: { id: 's' }, versions: {}, candidates: [standing], text: '' }).candidates[0]));
  assert.ok(!('fires' in PA.makePlan({ symbol: 'MNQ', bar: T, next: NEXT, madeAt: 'm', ms: 1, session: { id: 's' }, versions: {}, minutes: 3, candidates: [{ ...standing, trigger: null }], text: '' }).candidates[0]));
});

test('prepare-ahead: the one sentence that names the skill (read it with skill_lookup) is in the prepare prompt only, not in the confirm message or the shadow confirm prompt', () => {
  assert.strictEqual(PA.SKILL_NOTE, 'Read the prepare-ahead skill with skill_lookup for the format and the rule.');
  const p = PA.preparePrompt({ head: 'Autonomous cycle.', briefingText: 'B', next: NEXT });
  assert.ok(p.endsWith(` ${PA.SKILL_NOTE}`), 'last in the prepare prompt, nothing before it moved');
  const s = makePlan().scenarios[0];
  assert.ok(!PA.confirmPrompt({ atCloseText: 'F', fired: [], scenario: s, next: NEXT }).includes(PA.SKILL_NOTE));
});

// --- The shadow confirm's decision, the full cycle's, and the agreement -------------------------------------------------

test('prepare-ahead: parseDecision reads the last line-start DECISION line: TAKE k or PASS; anything else is none', () => {
  assert.deepStrictEqual(PA.parseDecision('The candle met it.\nDECISION: TAKE 1'), { decision: 'take', k: 1 });
  assert.deepStrictEqual(PA.parseDecision('DECISION: TAKE 1\nOn reflection no.\nDECISION: PASS - the volume fell short'), { decision: 'pass', k: null });
  assert.deepStrictEqual(PA.parseDecision('**DECISION: take 2**'), { decision: 'take', k: 2 });
  assert.strictEqual(PA.parseDecision('I would say DECISION: TAKE 1 if it closed higher'), null, 'not at a line start');
  assert.strictEqual(PA.parseDecision('DECISION: TAKE'), null, 'TAKE needs its scenario');
  assert.strictEqual(PA.parseDecision(''), null);
  assert.strictEqual(PA.parseDecision(null), null);
});

test('prepare-ahead: the full cycle\'s decision: executed is a take (its side), a head trader\'s no-trade a pass; blocked, vetoed, error or no result is none', () => {
  assert.deepStrictEqual(PA.fullDecisionOf({ result: 'CYCLE RESULT: executed - trade_lifecycle long 3', entry: { outcome: 'executed' } }), { decision: 'take', side: 'long', why: null });
  assert.deepStrictEqual(PA.fullDecisionOf({ result: 'CYCLE RESULT: no-trade - nothing met', entry: null }), { decision: 'pass', side: null, why: null });
  assert.deepStrictEqual(PA.fullDecisionOf({ result: 'CYCLE RESULT: no-trade - phase 2 vetoed it', entry: { outcome: 'vetoed' } }), { decision: null, side: null, why: 'vetoed' });
  assert.deepStrictEqual(PA.fullDecisionOf({ result: 'CYCLE RESULT: blocked - [late-entry]', entry: { outcome: 'blocked' } }), { decision: null, side: null, why: 'blocked' });
  assert.deepStrictEqual(PA.fullDecisionOf({ result: 'CYCLE RESULT: error - x', entry: null }), { decision: null, side: null, why: 'error' });
  assert.deepStrictEqual(PA.fullDecisionOf({ result: null, entry: null }), { decision: null, side: null, why: 'no result' });
  // A planned head trader whose entry didn't run to an order: not a pass, not a take.
  assert.deepStrictEqual(PA.fullDecisionOf({ result: 'CYCLE RESULT: planned - trade_lifecycle long 3', entry: { outcome: 'not-run' } }), { decision: null, side: null, why: 'planned' });
});

test('prepare-ahead: agreement: the same decision (a take on the same side) agrees; a deliberately wrong shadow decision is reported as a disagreement', () => {
  const take = { decision: 'take', side: 'long' };
  const pass = { decision: 'pass', side: null };
  assert.strictEqual(PA.agreement(take, take), true);
  assert.strictEqual(PA.agreement(pass, pass), true);
  // The honesty check: it can fail.
  assert.strictEqual(PA.agreement(take, pass), false);
  assert.strictEqual(PA.agreement(pass, take), false);
  assert.strictEqual(PA.agreement({ decision: 'take', side: 'short' }, take), false, 'the other side');
  // A take whose side is unknown on either side: no verdict, never an agreement.
  assert.strictEqual(PA.agreement({ decision: 'take', side: null }, take), null);
  assert.strictEqual(PA.agreement(take, { decision: 'take', side: null }), null);
  // Unknown on either side: no verdict.
  assert.strictEqual(PA.agreement(null, take), null);
  assert.strictEqual(PA.agreement(take, { decision: null, side: null, why: 'blocked' }), null);
});

// --- The prompts: closed bars only in; at-close facts first in the confirm -----------------------------------------------

test('prepare-ahead: the prepare prompt holds the prepare briefing, the desk\'s reports and the plan format, and asks for no compose, order or role', () => {
  const p = PA.preparePrompt({ head: 'Autonomous cycle.', account: ' Account 7: flat.', reports: [{ role: 'trend-momentum-analyst', text: 'Bias: long' }], briefingText: 'BRIEFING-TEXT', next: NEXT });
  assert.ok(p.startsWith('Autonomous cycle.'));
  for (const s of ['BRIEFING-TEXT', 'Account 7: flat.', 'Bias: long', 'SCENARIO k:', 'STAND DOWN if:', 'INVALID if:', 'TAKE if', 'PASS if', 'reads:', 'why:', 'PLAN END']) assert.ok(p.includes(s), s);
  assert.match(p, /no compose_check, no order and no role/);
  assert.ok(!/CYCLE RESULT:/.test(p), 'no cycle result asked of a prepare');
});

test('prepare-ahead: the confirm prompt gives the at-close facts first, then "your plan said: scenario k", the candle-decides rule, and the shadow DECISION line', () => {
  const plan = makePlan();
  const s = plan.scenarios[0];
  const p = PA.confirmPrompt({ atCloseText: 'AT-CLOSE-FACTS', fired: ['momentum_continuation fired up'], scenario: s, next: NEXT });
  const facts = p.indexOf('AT-CLOSE-FACTS');
  const said = p.indexOf('Your plan said: scenario 1');
  assert.ok(facts >= 0 && said > facts, 'facts first');
  assert.ok(p.includes(s.line), 'the scenario as written');
  assert.match(p, /The flow read at the marked level \(`flow-reading`; the entry filter: `trader-process`\) decides; the closed candle only confirms it: confirm a scenario only if the closed candle meets its TAKE conditions; else pass\./);
  assert.match(p, /DECISION: TAKE 1 \| DECISION: PASS/);
  assert.match(p, /do not call compose_check/);
});

test('prepare-ahead: the section adapter reads only the closed bars up to the briefing\'s bar, in the window the close will read (rewriting later bars gives an identical input)', () => {
  const i = at('2021-05-24T13:39:00.000Z');
  const bars = BARS.slice(0, i + 1);
  const briefing = B.buildBriefing({ symbol: 'MNQ', bars, minutes: 3, scan: [] });
  const input = { symbol: 'MNQ', minutes: 3, briefing, flat: true, registry: REG, windowBars: bars.length };
  const a = PA.sectionFor({ ...input, bars });
  // The forming and later bars, rewritten: not read.
  const later = BARS.map((b, k) => (k > i ? { ...b, h: b.h + 400, l: b.l - 400, c: b.c - 75, v: b.v * 9 } : b)).slice(0, i + 4);
  assert.deepStrictEqual(PA.sectionFor({ ...input, bars: later }), a);
  // The window: the last windowBars - 1 bars (the close reads them plus the new one).
  assert.deepStrictEqual(PA.windowOf(bars, 100).length, 99);
  assert.strictEqual(PA.windowOf(bars, 100).at(-1).t, bars.at(-1).t);
  assert.strictEqual(PA.windowOf(bars, bars.length + 5).length, bars.length, 'fewer than the window: all of them');
  // The same section PR A's function gives for that window.
  const w = PA.windowOf(bars, bars.length);
  assert.deepStrictEqual(a, NC.possibleAtNextClose({ symbol: 'MNQ', bars: w, minutes: 3, briefing, flat: true, registry: REG }));
  assert.ok(a.candidates.length > 0, 'the fixture bar has a candidate');
  // Not flat: none.
  assert.strictEqual(PA.sectionFor({ ...input, bars, flat: false }), null);
  // A briefing that is not the last closed bar's: refused, never a section of other bars.
  assert.throws(() => PA.sectionFor({ ...input, bars: BARS.slice(0, i), briefing }), /closed bar/);
});

test('prepare-ahead: deskKeys keys each report by its role and text, with its end', () => {
  const k = PA.deskKeys(DESK);
  assert.deepStrictEqual(Object.keys(k), ['market-structure-analyst', 'trend-momentum-analyst', 'risk-manager']);
  assert.match(k['market-structure-analyst'].key, /^[0-9a-f]{64}$/);
  assert.strictEqual(k['market-structure-analyst'].until, '2021-05-24T13:45:00.000Z');
  assert.notStrictEqual(PA.deskKeys([{ ...DESK[0], text: 'other' }])['market-structure-analyst'].key, k['market-structure-analyst'].key);
  assert.deepStrictEqual(PA.deskKeys(null), {});
});

test('prepare-ahead: its tunables are config (config/runner.json prepare): the deadline margin, the most a run takes, the confirm\'s bound ("on") and the effort (none: the CLI default)', () => {
  const T = require('../../scripts/lib/tunables');
  const P = T.runner().prepare;
  assert.deepStrictEqual(Object.keys(P).sort(), ['confirmMs', 'confirmTailChars', 'effort', 'marginMs', 'maxMs']);
  assert.ok(Number.isInteger(P.marginMs) && P.marginMs > 0 && Number.isInteger(P.maxMs) && P.maxMs > 0);
  // The confirm's own bound: past it (hung), the full head trader runs with what is left (cycle-run.js).
  assert.ok(Number.isInteger(P.confirmMs) && P.confirmMs > 0);
  assert.strictEqual(P.effort, null, 'the CLI\'s default effort: --effort low is never on until the owner says so');
  assert.deepStrictEqual(T.BUILT_IN.runner.prepare, P);
  // The effort: none, or one of the CLI's levels; anything else is refused when the file loads.
  const file = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'runner.json'), 'utf8'));
  const dir = tmp();
  const loadWith = effort => { const f = path.join(dir, 'runner.json'); fs.writeFileSync(f, JSON.stringify({ ...file, prepare: { ...file.prepare, effort } })); return T.load('runner', f); };
  for (const effort of ['low', 'high', null]) assert.strictEqual(loadWith(effort).prepare.effort, effort);
  for (const effort of ['turbo', 3, '']) assert.throws(() => loadWith(effort), /prepare\.effort/, String(effort));
});

test('with a position open neither the prepare nor the confirm runs: the full head-trader prompt (which carries the Position line) always does', () => {
  const { flatOf } = require('../../scripts/lib/prepare-shadow');
  const acct = { positions: [{ contractId: 'MNQ', type: 1, size: 1, averagePrice: 21500 }], orders: [{ id: 9, contractId: 'MNQ', type: 4 }] };
  assert.strictEqual(flatOf(acct), false);
  assert.deepStrictEqual(PA.shouldPrepare({ killSwitch: false, flat: flatOf(acct), section: { lines: ['x'] }, inSession: true, budgetMs: 60000 }), { ok: false, why: 'not-flat' });
  assert.strictEqual(PA.confirmPath({ plan: { id: 'p' }, at: '2026-10-07T14:03:00.000Z', fired: [], killSwitch: false, flat: flatOf(acct) }).path, 'not-flat');
  assert.strictEqual(PA.sectionFor({ symbol: 'MNQ', bars: [], minutes: 3, briefing: null, flat: flatOf(acct) }), null);
});
