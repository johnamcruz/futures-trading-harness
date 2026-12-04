'use strict';

// scripts/lib/prompt-budget.js: the sizes it measures are the ones the old per-file pins measured, the comparison with
// the base caps growth (+1% passes, +10% fails), and an unreadable base fails closed.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const B = require('../../scripts/lib/prompt-budget');
const HS = require('../../scripts/lib/harness-sync');
const { parseFrontmatter } = require('../../scripts/lib/frontmatter');

const ROOT = path.resolve(__dirname, '..', '..');
const CFG = { maxGrowthPct: 3, growthFloorBytes: 200, headMaxBytes: 1000, rolesMaxBytes: { a: 1000 } };

test('measure: the head prompt, each role in both modes, the paths and the skills are what the old tests measured', () => {
  const m = B.measure(ROOT);
  const idx = JSON.parse(HS.expectedFiles(ROOT)['workspace/opencode.json']).agent;
  const full = JSON.parse(HS.expectedFiles(ROOT, { mode: 'full' })['workspace/opencode.json']).agent;
  const { HEAD_AGENT } = require('../../scripts/lib/head-prompt');
  assert.strictEqual(m['head-prompt'], Buffer.byteLength(idx[HEAD_AGENT].prompt));
  const roles = Object.keys(idx).filter(r => r !== HEAD_AGENT && idx[r].prompt);
  assert.ok(roles.length >= 8);
  for (const r of roles) {
    assert.strictEqual(m[`role-index/${r}`], Buffer.byteLength(idx[r].prompt), r);
    assert.strictEqual(m[`role-full/${r}`], Buffer.byteLength(full[r].prompt), r);
  }
  const sz = rel => fs.statSync(path.join(ROOT, rel)).size;
  const common = ['trade-session', ...B.EVERY_CYCLE].reduce((n, s) => n + sz(`skills/${s}/SKILL.md`), 0);
  assert.strictEqual(m['path/lean cycle'], sz('workspace/AGENTS.md') + common + sz('skills/lean-cycle/SKILL.md'));
  assert.strictEqual(m['skill/trader-process'], sz('skills/trader-process/SKILL.md'));
  const body = parseFrontmatter(fs.readFileSync(path.join(ROOT, 'skills/displacement/SKILL.md'), 'utf8')).body;
  assert.strictEqual(m['skill/displacement'], Buffer.byteLength(body));
  assert.ok(m['path/worst entry'] > m['path/full cycle, no candidate'] && m['path/worst entry'] > m['path/lean cycle']);
  assert.ok(m['head-cycle-load'] > 0 && m['section/flow-reading'] > 0);
});

test('allowed: the larger of base*(1+pct) and base+floor', () => {
  assert.strictEqual(B.allowed(100000, CFG), 103000);
  assert.strictEqual(B.allowed(1000, CFG), 1200);
  assert.strictEqual(B.allowed(0, CFG), 200);
});

test('compare: +1% passes, +10% fails, a shrink passes, a new item has no base to grow from', () => {
  const big = { ...CFG, headMaxBytes: 1e6, rolesMaxBytes: { a: 1e6 } };
  const base = { 'head-prompt': 90000, 'role-full/a': 90000, 'skill/x': 10000 };
  assert.deepStrictEqual(B.compare(base, { 'head-prompt': 90900, 'role-full/a': 90900, 'skill/x': 10100 }, big).problems, []);
  const bad = B.compare(base, { 'head-prompt': 99000, 'role-full/a': 99000, 'skill/x': 11000 }, big);
  assert.strictEqual(bad.problems.length, 3);
  assert.match(bad.problems.join('\n'), /skill\/x: 11000 bytes, 1000 over the base's 10000/);
  assert.deepStrictEqual(B.compare(base, { 'head-prompt': 80000, 'role-full/a': 80000, 'skill/x': 9000 }, big).problems, []);
  assert.deepStrictEqual(B.compare(base, { 'head-prompt': 90000, 'role-full/a': 90000, 'skill/x': 1, 'skill/new': 999999 }, big).problems, []);
});

test('compare: the absolute ceilings; a role or the head without one fails', () => {
  const same = { 'head-prompt': 1001, 'role-index/a': 1001 };
  const p = B.compare(same, same, CFG).problems;
  assert.strictEqual(p.length, 2);
  assert.match(p.join('\n'), /head-prompt: 1001 bytes, over the ceiling 1000/);
  assert.match(p.join('\n'), /role-index\/a: 1001 bytes, over the ceiling 1000/);
  const none = B.compare({ 'role-full/b': 5 }, { 'role-full/b': 5 }, CFG).problems;
  assert.match(none.join('\n'), /role-full\/b: no ceiling/);
  assert.match(B.compare({ 'head-prompt': 5 }, { 'head-prompt': 5 }, { ...CFG, headMaxBytes: undefined }).problems.join(''), /no ceiling/);
});

/** A git repo holding a copy of this tree (no tests/docs/node_modules) as origin/main, with HEAD on a branch of it. */
function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fth-pb-test-'));
  const skip = new Set(['tests', 'docs', 'node_modules', '.git']);
  for (const n of fs.readdirSync(ROOT)) if (!skip.has(n)) fs.cpSync(path.join(ROOT, n), path.join(dir, n), { recursive: true, dereference: false });
  const git = (...a) => { const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' }); assert.strictEqual(r.status, 0, `${a.join(' ')}: ${r.stderr}`); return r.stdout; };
  git('init', '-q', '-b', 'main');
  git('config', 'gc.auto', '0');
  git('config', 'maintenance.auto', 'false');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('checkout', '-q', '-b', 'work');
  return { dir, git };
}

test('baseSizes: measures the merge-base tree, not the working tree; the temp export is removed', () => {
  const { dir } = tempRepo();
  try {
    const before = B.measure(dir);
    const file = path.join(dir, 'skills', 'trader-process', 'SKILL.md');
    fs.appendFileSync(file, `${'x'.repeat(2000)}\n`);
    const tmpBefore = fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('fth-prompt-base-')).length;
    const base = B.baseSizes(dir);
    assert.deepStrictEqual(base, before);
    assert.strictEqual(fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('fth-prompt-base-')).length, tmpBefore, 'temp tree removed');
    const head = B.measure(dir);
    assert.ok(head['skill/trader-process'] > base['skill/trader-process']);
    assert.ok(B.compare(base, head, { ...CFG, headMaxBytes: 1e9, rolesMaxBytes: Object.fromEntries(Object.keys(head).filter(k => k.startsWith('role-')).map(k => [k.split('/')[1], 1e9])) }).problems.some(p => /^skill\/trader-process/.test(p)));
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
});

test('baseSizes: a base that cannot be read fails closed (no origin/main, not a repository)', () => {
  const { dir, git } = tempRepo();
  try {
    git('update-ref', '-d', 'refs/remotes/origin/main');
    assert.throws(() => B.baseSizes(dir), /the base branch can't be read/);
    assert.throws(() => B.baseSizes(dir, 'origin/gone'), /fetch origin\/gone/);
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'fth-pb-plain-'));
  try { assert.throws(() => B.baseSizes(plain), /can't be read/); } finally { fs.rmSync(plain, { recursive: true, force: true }); }
});

test('config: the growth cap, the floor, the head ceiling and a ceiling for every role are in config/runner.json', () => {
  const p = require('../../scripts/lib/tunables').runner().prompt;
  assert.ok(p.maxGrowthPct > 0 && p.maxGrowthPct <= 5, 'a small percentage');
  assert.ok(Number.isInteger(p.growthFloorBytes) && p.headMaxBytes > 0);
  const m = B.measure(ROOT);
  for (const k of Object.keys(m).filter(x => x.startsWith('role-'))) assert.ok(p.rolesMaxBytes[k.split('/')[1]] > 0, k);
});
