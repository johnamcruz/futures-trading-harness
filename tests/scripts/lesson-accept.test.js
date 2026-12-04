'use strict';

// scripts/lesson-accept.js: the acceptance function on a pairs file, the account read from its file.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tmpDir, TEST_ACCOUNTS } = require('../helpers');

const ENV = { ...process.env, FTH_ACCOUNTS_DIRS: TEST_ACCOUNTS };
const CLI = path.join(__dirname, '..', '..', 'scripts', 'lesson-accept.js');
const days = Array.from({ length: 12 }, (_, i) => `2021-09-${String(1 + i).padStart(2, '0')}`).filter(d => ![4, 5, 11, 12].includes(Number(d.slice(8)))).concat(['2021-09-13', '2021-09-14']);
const arm = (net, blown = false) => ({
  days: days.map(day => ({ day, net, blown })),
  ledger: { rows: days.map(day => ({ entryAt: `${day}T14:10:00.000Z`, exitAt: `${day}T15:00:00.000Z`, day, contractId: 'MNQ', side: 'long', size: 3, stopTicks: 40, riskPerContract: 20, risk: 60, net })), invalid: [], open: [] },
});
const run = (input, extra = []) => {
  const file = path.join(tmpDir(), 'pairs.json');
  fs.writeFileSync(file, JSON.stringify(input));
  return spawnSync(process.execPath, [CLI, '--input', file, '--account', 'test_100k', ...extra], { encoding: 'utf8', env: ENV });
};
const pairOf = (cand) => ({ pairs: [{ label: 'w', window: { from: days[0], to: '2021-09-15' }, base: arm(100), cand }] });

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
