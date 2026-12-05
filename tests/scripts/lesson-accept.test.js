'use strict';

// scripts/lesson-accept.js: the acceptance function on a pairs file, the account read from its file.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tmpDir, TEST_ACCOUNTS } = require('../helpers');

const ENV = { ...process.env, FTH_ACCOUNTS_DIRS: TEST_ACCOUNTS, HOME: tmpDir(), FTH_HOME: tmpDir() };
const CLI = path.join(__dirname, '..', '..', 'scripts', 'lesson-accept.js');
const days = ['2023-02-01', '2023-02-02', '2023-02-03', '2023-02-06', '2023-02-07', '2023-02-08', '2023-02-09', '2023-02-10', '2023-02-13', '2023-02-14']; // judge-1's sessions (the exchange calendar's)
const arm = (net, blown = false) => ({
  days: days.map(day => ({ day, net, blown })),
  ledger: { rows: days.map(day => ({ entryAt: `${day}T14:10:00.000Z`, exitAt: `${day}T15:00:00.000Z`, day, contractId: 'MNQ', side: 'long', size: 3, stopTicks: 40, riskPerContract: 20, risk: 60, net })), invalid: [], open: [] },
});
const run = (input, extra = []) => {
  const file = path.join(tmpDir(), 'pairs.json');
  fs.writeFileSync(file, JSON.stringify(input));
  return spawnSync(process.execPath, [CLI, '--input', file, '--account', 'test_100k', ...extra], { encoding: 'utf8', env: ENV });
};
const pairOf = (cand) => ({ pairs: [{ label: 'w', window: { from: days[0], to: '2023-02-15' }, base: arm(100), cand }] });

test('an accepted screen exits 0 and prints the tier and the figures', () => {
  const r = run(pairOf(arm(120)));
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /^ACCEPTED: tier no-harm-screen/);
  assert.match(r.stdout, /\(c\) net \$ base 1000 \/ candidate 1200/);
});

test('a blow exits 1 with the veto; --json prints the verdict object', () => {
  const r = run(pairOf(arm(500, true)), ['--json']);
  assert.strictEqual(r.status, 1);
  const v = JSON.parse(r.stdout);
  assert.strictEqual(v.accepted, false);
  assert.strictEqual(v.tier, 'none');
  assert.match(v.reasons[0], /blow/);
});

test('a refused input (a sealed window) exits 1; a bad argument, a missing account or an unreadable file exits 1 with the reason on stderr', () => {
  const sealed = pairOf(arm(100));
  sealed.pairs[0].window = { from: '2025-03-03', to: '2025-03-20' };
  const r = run(sealed);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /refused/);
  const usage = spawnSync(process.execPath, [CLI], { encoding: 'utf8', env: ENV });
  assert.strictEqual(usage.status, 1);
  assert.match(usage.stderr, /^lesson-accept: usage:/);
  assert.strictEqual(spawnSync(process.execPath, [CLI, '--input', '/nonexistent.json', '--account', 'test_100k'], { encoding: 'utf8', env: ENV }).status, 1);
  const file = path.join(tmpDir(), 'p.json');
  fs.writeFileSync(file, JSON.stringify(pairOf(arm(100))));
  assert.strictEqual(spawnSync(process.execPath, [CLI, '--input', file, '--account', 'nope'], { encoding: 'utf8', env: ENV }).status, 1);
  assert.strictEqual(spawnSync(process.execPath, [CLI, '--input', file, '--account', 'test_100k', '--bogus'], { encoding: 'utf8', env: ENV }).status, 1);
});

test('only the pairs are read from the file: touched, reserved and lessonDays in it are ignored; the schedule adapter is wired', () => {
  const r = run({ ...pairOf(arm(120)), touched: ['2023-02-01'], reserved: [], lessonDays: ['2023-02-01'] });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.doesNotMatch(r.stdout, /status unknown/);
  assert.match(r.stdout, /schedule adapter/);
  const j = JSON.parse(run(pairOf(arm(120)), ['--json']).stdout);
  assert.strictEqual(j.coverage.era.schedule, 'adapter');
  assert.ok(j.byTouched, 'the touched days come from lesson-days.js');
  const LD = require('../../scripts/lib/learning/lesson-days');
  const w = { from: days[0], to: '2023-02-15' };
  const strong = LD.touchedDays(w, { strength: 'strong' }).length;
  assert.notStrictEqual(strong, LD.touchedDays(w, { strength: 'any' }).length, 'the fixture window tells strong from any');
  assert.strictEqual(j.byTouched.touched.sessions, strong, 'the judge\'s touched days are the strong touches');
  assert.ok(!j.reasons.some(x => /provenance unavailable/.test(x)));
});

test('a window in the teach range is refused by the adapter: not a judging window', () => {
  const learn = pairOf(arm(120));
  learn.pairs[0].window = { from: '2021-09-01', to: '2021-09-15' };
  const r = run(learn);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /not a judging window/);
});

test('an oos result is verified against the look ledger: with no ledger the run fails with the reason on stderr', () => {
  const r = run({ ...pairOf(arm(120)), oos: { lookId: 'ev1', attempts: 40, passed: 20, blown: 0, ess: 24, months: {} } });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /no ledger/);
});

// The loader's mode (--base, --cand, --window): the judge's input built from two run directories, not a caller's digest.
const FX = require('../fixtures/run-pair-runs');
const CLIMOD = require('../../scripts/lesson-accept');

const ACCT = 'test_100k';
const WHOLE = '2023-03-06..2023-03-11'; // the runs' whole span (the window's end is exclusive)
function runs(over = {}, baseOver = {}) {
  const dir = tmpDir();
  return { base: FX.makeRun(dir, 'b', { accountName: ACCT, ...baseOver }), cand: FX.makeRun(dir, 'c', { accountName: ACCT, skills: 'v2', gross: [60, -30, 25, 10, 55], ...over }) };
}
const baseArgs = (r, extra = []) => ['--base', r.base, '--cand', r.cand, '--window', WHOLE, '--account', ACCT, ...extra];

test('--base/--cand/--window: the pair is loaded from the runs (reconciled to their own records) and judged on the runs\' own calendar', () => {
  const r = runs();
  const { verdict } = CLIMOD.main([...baseArgs(r), '--json'], { ...ENV }, { mc: false });
  assert.ok(!verdict.measures.refused, verdict.reasons.join('; '));
  assert.strictEqual(verdict.measures.sessions, 5);
  assert.strictEqual(verdict.coverage.era.schedule, 'adapter');
});

test('--base mode: a blow in the candidate run\'s own record vetoes it (read from the run, not from a file)', () => {
  const r = runs({ gross: [-3100, -30, 25, 10, 55], snapshotStatus: 'blown' });
  const { verdict } = CLIMOD.main([...baseArgs(r), '--json'], { ...ENV }, { mc: false });
  assert.strictEqual(verdict.accepted, false);
  assert.ok(!verdict.measures.refused, verdict.reasons.join('; '));
  assert.match(verdict.reasons.join(' '), /blow/);
  assert.deepStrictEqual(verdict.newBlownDays, ['2023-03-06']);
});

test('--base mode: a run that cannot be read whole is a typed refusal on the verdict (exit 1), not a crash or a guess', () => {
  const r = runs({ risk: false });
  const out = CLIMOD.main([...baseArgs(r), '--json'], { ...ENV }, { mc: false });
  assert.strictEqual(out.verdict.accepted, false);
  assert.strictEqual(out.verdict.refusal.code, 'ledger');
  assert.match(JSON.parse(out.text).reasons[0], /^refused: ledger:/);
  const cli = spawnSync(process.execPath, [CLI, ...baseArgs(r)], { encoding: 'utf8', env: ENV });
  assert.strictEqual(cli.status, 1);
  assert.match(cli.stdout, /refused: ledger:/);
});

test('--base mode: runs on another profile than --account are refused, not read without their record', () => {
  const r = runs({}, {});
  const dir = tmpDir();
  const other = { base: FX.makeRun(dir, 'b', { accountName: 'other' }), cand: FX.makeRun(dir, 'c', { accountName: 'other', skills: 'v2' }) };
  const out = CLIMOD.main([...baseArgs(other), '--json'], { ...ENV }, { mc: false });
  assert.strictEqual(out.verdict.refusal.code, 'account');
  assert.ok(runs && r);
});

test('--base mode: runs with no attempt record of their own are judged on the fills alone, and the report says so up front', () => {
  const r = runs({ prop: null, record: null }, { prop: null, record: null });
  const out = CLIMOD.main(baseArgs(r), { ...ENV }, { mc: false });
  assert.match(out.text, /^NOTE: a run has no attempt record of its own/);
  assert.ok(!out.verdict.measures.refused);
});

test('--oos: only "oos" and "candidate" are read from it; a "pairs" (or any other key) in it is refused, never replacing the loaded pair', () => {
  const r = runs();
  const f = path.join(tmpDir(), 'oos.json');
  fs.writeFileSync(f, JSON.stringify({ pairs: pairOf(arm(500, true)).pairs }));
  assert.throws(() => CLIMOD.main([...baseArgs(r), '--oos', f], { ...ENV }, { mc: false }), /only "oos" and "candidate".*pairs/);
  fs.writeFileSync(f, JSON.stringify({ oos: { lookId: 'x' }, candidate: 'c', touched: [] }));
  assert.throws(() => CLIMOD.main([...baseArgs(r), '--oos', f], { ...ENV }, { mc: false }), /touched/);
  const s = spawnSync(process.execPath, [CLI, ...baseArgs(r), '--oos', f], { encoding: 'utf8', env: ENV });
  assert.strictEqual(s.status, 1);
  assert.match(s.stderr, /^lesson-accept: --oos/);
});

test('a pair read for plumbing only is never judged (the judge refuses it, from a file too)', () => {
  const input = pairOf(arm(120));
  input.pairs[0].source = { plumbingOnly: true };
  const r = run(input, ['--json']);
  assert.strictEqual(r.status, 1);
  assert.match(JSON.parse(r.stdout).reasons[0], /plumbing check only/);
});

test('--base mode: the 2023-03 window of these runs is allowed, a window in the teach range or the sealed days is not; the flags go together', () => {
  const r = runs();
  const out = CLIMOD.main(['--base', r.base, '--cand', r.cand, '--window', '2021-09-01..2021-09-15', '--account', ACCT], { ...ENV }, { mc: false });
  assert.strictEqual(out.verdict.refusal.code, 'schedule');
  for (const bad of [['--base', r.base], ['--base', r.base, '--cand', r.cand], ['--base', r.base, '--cand', r.cand, '--window', 'x..y']]) {
    const s = spawnSync(process.execPath, [CLI, ...bad, '--account', 'test_100k'], { encoding: 'utf8', env: ENV });
    assert.strictEqual(s.status, 1);
    assert.match(s.stderr, /^lesson-accept: /);
  }
  const both = path.join(tmpDir(), 'p.json');
  fs.writeFileSync(both, JSON.stringify(pairOf(arm(100))));
  assert.strictEqual(spawnSync(process.execPath, [CLI, '--input', both, ...baseArgs(r)], { encoding: 'utf8', env: ENV }).status, 1);
});

test('the loader\'s test-only options are not reachable from the command line', () => {
  const src = fs.readFileSync(CLI, 'utf8');
  assert.doesNotMatch(src, /ForPlumbing/);
});
