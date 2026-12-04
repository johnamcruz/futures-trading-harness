'use strict';

// scripts/lib/prompt-budget.js: the sizes it measures are what the old per-file pins measured, a tree is measured with its OWN
// code, growth over the base needs an approved entry that expires with the base, every item has a ceiling, and an unreadable
// base fails closed.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const B = require('../../scripts/lib/prompt-budget');
const { LISTS } = require('../../scripts/lib/prompt-budget-items');
const HS = require('../../scripts/lib/harness-sync');
const { parseFrontmatter } = require('../../scripts/lib/frontmatter');
const { REQUIRED_FOR_ENTRY } = require('../../scripts/lib/trading/skills-loaded');

const ROOT = path.resolve(__dirname, '..', '..');
const CEIL = { headMaxBytes: 1e9, rolesMaxBytes: { full: { a: 1e9 }, index: { a: 1e9 } }, itemsMaxBytes: { 'skill/x': 1e9, 'skill/y': 1e9 } };
const cfg = (approvedGrowth = {}, over = {}) => ({ ...CEIL, approvedGrowth, ...over });
const priv = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fth-pb-priv-'));
const rm = d => fs.rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });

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
  const common = [...B.CYCLE_CORE, ...B.EVERY_CYCLE].reduce((n, s) => n + sz(`skills/${s}/SKILL.md`), 0);
  assert.strictEqual(m['path/lean cycle'], sz('workspace/AGENTS.md') + common + sz('skills/lean-cycle/SKILL.md'));
  assert.ok(m['path/worst entry'] > m['path/full cycle, no candidate'] && m['path/worst entry'] > m['path/lean cycle']);
  assert.ok(m['head-cycle-load'] > 0);
});

test('measure: each watched skill by its kind (a body, or the whole file), and the quoted section as the cycle prompt carries it', () => {
  const m = B.measure(ROOT);
  for (const [name, kind] of Object.entries(B.SKILLS)) {
    const text = fs.readFileSync(path.join(ROOT, 'skills', name, 'SKILL.md'), 'utf8');
    assert.strictEqual(m[`skill/${name}`], Buffer.byteLength(kind === 'file' ? text : parseFrontmatter(text).body), name);
  }
  assert.strictEqual(B.SKILLS['trader-process'], 'file');
  assert.notStrictEqual(m['skill/broker-bar-fields'], fs.statSync(path.join(ROOT, 'skills/broker-bar-fields/SKILL.md')).size, 'a body, not the file');
  const SS = require('../../scripts/lib/situational-skills');
  for (const [name, key] of Object.entries(B.SECTIONS)) assert.strictEqual(m[`section/${name}`], Buffer.byteLength(SS.sectionOf(ROOT, SS.SECTIONS[key]).replace(/\s+/g, ' ')), name);
  assert.deepStrictEqual(Object.keys(B.SECTIONS), ['flow-reading']);
});

test('prompt-measure: run on a tree it prints the items as JSON; the items file is the lists B exports', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'prompt-measure.js'), ROOT], { encoding: 'utf8', maxBuffer: Infinity });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), B.measure(ROOT));
  assert.strictEqual(B.PATHS, LISTS.PATHS);
  assert.strictEqual(B.HEAD, LISTS.HEAD);
});

test('the lists: the every-cycle skills are the gate\'s plus the three the head trader always reads', () => {
  assert.deepStrictEqual([...B.CYCLE_CORE, ...B.EVERY_CYCLE].sort(), [...new Set([...REQUIRED_FOR_ENTRY, 'trader-process', 'htf-to-ltf', 'autonomous-trading'])].sort());
  for (const s of [...B.CYCLE_CORE, ...B.EVERY_CYCLE, ...Object.values(B.PATHS).flat(), ...B.CYCLE_LOAD, ...Object.keys(B.SKILLS)]) assert.ok(fs.existsSync(path.join(ROOT, 'skills', s, 'SKILL.md')), s);
});

test('compare: growth without an approved entry fails; with one it passes up to its max only; a shrink passes; a new item has no base', () => {
  const base = { 'head-prompt': 90000, 'role-full/a': 100, 'skill/x': 10000 };
  const same = B.compare(base, base, cfg());
  assert.deepStrictEqual(same.problems, []);
  const grew = { ...base, 'skill/x': 10001 };
  assert.match(B.compare(base, grew, cfg()).problems.join('\n'), /skill\/x: 10001 bytes, 1 over the base's 10000: growth needs an entry in config\/runner\.json prompt\.approvedGrowth/);
  const ok = { 'skill/x': { base: 10000, max: 10100, why: 'taught' } };
  assert.deepStrictEqual(B.compare(base, { ...base, 'skill/x': 10100 }, cfg(ok)).problems, []);
  assert.match(B.compare(base, { ...base, 'skill/x': 10101 }, cfg(ok)).problems.join('\n'), /skill\/x: 10101 bytes, over its approved 10100/);
  assert.deepStrictEqual(B.compare(base, { ...base, 'skill/x': 9000 }, cfg()).problems, []);
  assert.deepStrictEqual(B.compare(base, { ...base, 'skill/y': 999999 }, cfg()).problems, []);
});

test('compare: an entry expires once the base moves (ignored, noted); an entry for an item that is not measured is a problem', () => {
  const ok = { 'skill/x': { base: 10000, max: 10100, why: 'taught' } };
  const moved = { 'skill/x': 10100 };
  const r = B.compare(moved, { 'skill/x': 10200 }, cfg(ok));
  assert.match(r.problems.join('\n'), /skill\/x: 10200 bytes, 100 over the base's 10100: growth needs an entry/, 'the old entry does not cover it');
  assert.match(r.notes.join('\n'), /approvedGrowth\.skill\/x: applies from 10000 bytes, the base is 10100: stale, delete it/);
  assert.deepStrictEqual(B.compare(moved, moved, cfg(ok)).problems, [], 'a stale entry alone is no failure');
  assert.match(B.compare(moved, { 'skill/x': 10200 }, cfg({ 'skill/x': { base: 10000, max: 20000, why: 'old, generous' } })).problems.join('\n'), /growth needs an entry/, 'an expired entry never covers the next base');
  assert.match(B.compare(moved, moved, cfg({ 'skill/zzz': { base: 1, max: 2, why: 'typo' } })).problems.join('\n'), /approvedGrowth\.skill\/zzz: not a measured item/);
  assert.deepStrictEqual(B.compare({ 'skill/x': 10000 }, { 'skill/x': 10000 }, cfg(ok)).notes, []);
});

test('compare: every item has a ceiling and may not pass it (the head, each role by mode, every other item)', () => {
  const same = { 'head-prompt': 101, 'role-index/a': 101, 'skill/x': 101 };
  const lim = { headMaxBytes: 100, rolesMaxBytes: { full: { a: 100 }, index: { a: 100 } }, itemsMaxBytes: { 'skill/x': 100 } };
  const p = B.compare(same, same, cfg({}, lim)).problems.join('\n');
  for (const item of Object.keys(same)) assert.match(p, new RegExp(`${item.replace('/', '\\/')}: 101 bytes, over the ceiling 100`));
  const none = { 'role-full/b': 5, 'path/p': 5, 'head-prompt': 5 };
  const q = B.compare(none, none, cfg({}, { headMaxBytes: undefined })).problems.join('\n');
  assert.match(q, /role-full\/b: no ceiling/);
  assert.match(q, /path\/p: no ceiling/);
  assert.match(q, /head-prompt: no ceiling/);
  assert.match(B.compare({ 'role-index/a': 5 }, { 'role-index/a': 5 }, cfg({}, { rolesMaxBytes: { full: { a: 9 } } })).problems.join(''), /role-index\/a: no ceiling/, 'the other mode\'s ceiling is not this one\'s');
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
const all = (m, v) => ({ headMaxBytes: v, rolesMaxBytes: { full: Object.fromEntries(Object.keys(m).filter(k => k.startsWith('role-full/')).map(k => [k.slice(10), v])), index: Object.fromEntries(Object.keys(m).filter(k => k.startsWith('role-index/')).map(k => [k.slice(11), v])) }, itemsMaxBytes: Object.fromEntries(Object.keys(m).filter(k => !k.startsWith('role-') && k !== 'head-prompt').map(k => [k, v])) });

test('baseSizes: the merge-base tree, not the working tree; the temp export is removed; a skill grown on the branch fails the comparison', () => {
  const { dir } = tempRepo();
  const tmp = priv();
  try {
    const before = B.measure(dir);
    fs.appendFileSync(path.join(dir, 'skills', 'trader-process', 'SKILL.md'), `${'x'.repeat(2000)}\n`);
    const base = B.baseSizes(dir, 'origin/main', { tmp });
    assert.deepStrictEqual(base, before);
    assert.deepStrictEqual(fs.readdirSync(tmp), [], 'the temp tree is removed');
    const head = B.measure(dir);
    assert.ok(head['skill/trader-process'] > base['skill/trader-process']);
    assert.ok(B.compare(base, head, { ...all(head, 1e9), approvedGrowth: {} }).problems.some(p => /^skill\/trader-process/.test(p)));
  } finally { rm(dir); rm(tmp); }
});

test('a tree is measured with its OWN code: a branch that changes only the head\'s CORE list grows the head prompt, and the comparison fails (the base keeps its own list)', () => {
  const { dir } = tempRepo();
  const tmp = priv();
  try {
    const file = path.join(dir, 'scripts/lib/head-prompt.js');
    const src = fs.readFileSync(file, 'utf8');
    assert.ok(src.includes("'role-round', 'day-context',"));
    fs.writeFileSync(file, src.replace("'role-round', 'day-context',", "'role-round', 'day-context', 'take-profit',"));
    const base = B.baseSizes(dir, 'origin/main', { tmp });
    const head = B.measure(dir);
    assert.ok(head['head-prompt'] > base['head-prompt'] + 3000, `${head['head-prompt']} vs ${base['head-prompt']}`);
    const { problems } = B.compare(base, head, { ...all(head, 1e9), approvedGrowth: {} });
    assert.ok(problems.some(p => /^head-prompt: .* over the base's/.test(p)), problems.join('\n'));
  } finally { rm(dir); rm(tmp); }
});

test('baseSizes: a base that cannot be read, exported, unpacked or measured fails closed, and cleans up', () => {
  const { dir, git } = tempRepo();
  const tmp = priv();
  const shim = priv();
  const savedPath = process.env.PATH;
  try {
    // A tree that cannot be measured (no head-prompt module): the child's error is the error.
    git('rm', '-q', '-r', '--cached', 'scripts/lib/head-prompt.js');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'drop');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    assert.throws(() => B.baseSizes(dir, 'origin/main', { tmp }), /can't be measured/);
    assert.deepStrictEqual(fs.readdirSync(tmp), []);
    git('update-ref', '-d', 'refs/remotes/origin/main');
    assert.throws(() => B.baseSizes(dir, 'origin/main', { tmp }), /the base branch can't be read/);
    assert.throws(() => B.baseSizes(dir, 'origin/gone', { tmp }), /fetch origin\/gone/);
    // git archive failing, and tar failing (the real tools behind a shim that fails one command).
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const real = which => spawnSync('sh', ['-c', `command -v ${which}`], { encoding: 'utf8' }).stdout.trim();
    fs.writeFileSync(path.join(shim, 'git'), `#!/bin/sh\n[ "$1" = archive ] && { echo boom >&2; exit 3; }\nexec ${real('git')} "$@"\n`, { mode: 0o755 });
    process.env.PATH = `${shim}${path.delimiter}${savedPath}`;
    assert.throws(() => B.baseSizes(dir, 'origin/main', { tmp }), /can't be exported: boom/);
    fs.rmSync(path.join(shim, 'git'));
    fs.writeFileSync(path.join(shim, 'tar'), '#!/bin/sh\necho bad >&2\nexit 2\n', { mode: 0o755 });
    assert.throws(() => B.baseSizes(dir, 'origin/main', { tmp }), /can't be unpacked: bad/);
    assert.deepStrictEqual(fs.readdirSync(tmp), [], 'cleaned up after every failure');
  } finally { process.env.PATH = savedPath; rm(dir); rm(tmp); rm(shim); }
  const plain = priv();
  try { assert.throws(() => B.baseSizes(plain), /can't be read/); } finally { rm(plain); }
});

test('baseSizes: removal of the temp tree failing never hides the measure error', () => {
  const { dir, git } = tempRepo();
  const tmp = priv();
  try {
    git('rm', '-q', '-r', '--cached', 'scripts/lib/head-prompt.js');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'drop');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const real = fs.rmSync;
    fs.rmSync = () => { throw new Error('EBUSY nope'); };
    try { assert.throws(() => B.baseSizes(dir, 'origin/main', { tmp }), /can't be measured/); } finally { fs.rmSync = real; }
  } finally { rm(dir); rm(tmp); }
});

test('config: a ceiling for every measured item, none below its measured size; no approved growth is left over a base that moved', () => {
  const p = require('../../scripts/lib/tunables').runner().prompt;
  const m = B.measure(ROOT);
  for (const [item, n] of Object.entries(m)) {
    const c = B.compare({}, { [item]: n }, p);
    assert.deepStrictEqual(c.problems, [], item);
  }
  assert.ok(!('maxGrowthPct' in p) && !('growthFloorBytes' in p), 'no global tolerance');
});

test('config: approvedGrowth entries are validated (a whole base, max >= base, a reason, nothing else)', () => {
  const T = require('../../scripts/lib/tunables');
  const R = JSON.parse(JSON.stringify(T.runner()));
  const errs = v => T.SPECS.runner.validate({ ...R, prompt: { ...R.prompt, approvedGrowth: v } }).filter(e => /approvedGrowth/.test(e));
  assert.deepStrictEqual(errs({ 'skill/x': { base: 1, max: 2, why: 'taught' } }), []);
  assert.deepStrictEqual(errs({}), []);
  for (const bad of [{ 'skill/x': { base: 5, max: 4, why: 'w' } }, { 'skill/x': { base: 1, max: 2, why: '' } }, { 'skill/x': { base: 1, max: 2 } }, { 'skill/x': { base: 1.5, max: 2, why: 'w' } }, { 'skill/x': { base: 1, max: 2, why: 'w', extra: 1 } }, { 'skill/x': 7 }]) {
    assert.ok(errs(bad).length > 0, JSON.stringify(bad));
  }
  assert.ok(T.SPECS.runner.validate({ ...R, prompt: { ...R.prompt, maxGrowthPct: 3 } }).length > 0, 'the global tolerance is gone');
});
