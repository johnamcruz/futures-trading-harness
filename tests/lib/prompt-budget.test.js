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
const bud = (ceilings = {}, approvedGrowth = {}, retired = {}) => ({ ceilings, approvedGrowth, retired });
/** A budget with a huge ceiling for each given item. */
const big = (...items) => bud(Object.fromEntries(items.map(i => [i, 1e9])));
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
  // The per-cycle load and every path, independently from the files' sizes.
  const fileBytes = n => fs.statSync(path.join(ROOT, 'skills', n, 'SKILL.md')).size;
  assert.strictEqual(m['head-cycle-load'], ['confluence-counting', 'htf-to-ltf', 'multi-timeframe-analysis', 'trade-lifecycle', 'trade-session', 'trader-process'].reduce((n, x) => n + fileBytes(x), 0));
  for (const [name, pieces] of Object.entries(B.PATHS)) assert.strictEqual(m[`path/${name}`], sz('workspace/AGENTS.md') + ['trade-session', ...B.EVERY_CYCLE, ...pieces].reduce((n, x) => n + fileBytes(x), 0), name);
  for (const name of Object.keys(B.SKILLS)) assert.ok(`skill/${name}` in m, name);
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
  assert.deepStrictEqual(JSON.parse(r.stdout), { items: B.measure(ROOT), unmeasured: {} });
  assert.strictEqual(B.PATHS, LISTS.PATHS);
  assert.strictEqual(B.HEAD, LISTS.HEAD);
});

test('the lists: the every-cycle skills are the gate\'s plus the three the head trader always reads', () => {
  assert.deepStrictEqual([...B.CYCLE_CORE, ...B.EVERY_CYCLE].sort(), [...new Set([...REQUIRED_FOR_ENTRY, 'trader-process', 'htf-to-ltf', 'autonomous-trading'])].sort());
  for (const s of [...B.CYCLE_CORE, ...B.EVERY_CYCLE, ...Object.values(B.PATHS).flat(), ...B.CYCLE_LOAD, ...Object.keys(B.SKILLS)]) assert.ok(fs.existsSync(path.join(ROOT, 'skills', s, 'SKILL.md')), s);
});

test('compare: growth without an approved entry fails; with one it passes up to its max only; a shrink passes; a new item has no base', () => {
  const base = { 'head-prompt': 90000, 'skill/x': 10000 };
  const b = big('head-prompt', 'skill/x');
  assert.deepStrictEqual(B.compare(base, base, b).problems, []);
  assert.match(B.compare(base, { ...base, 'skill/x': 10001 }, b).problems.join('\n'), /skill\/x: 10001 bytes, 1 over the base's 10000: add to tests\/budget\/prompt-budget\.json approvedGrowth "skill\/x": \{ "base": 10000, "max": 10001/);
  const ok = bud(b.ceilings, { 'skill/x': { base: 10000, max: 10100, why: 'taught' } });
  assert.deepStrictEqual(B.compare(base, { ...base, 'skill/x': 10100 }, ok).problems, []);
  assert.match(B.compare(base, { ...base, 'skill/x': 10101 }, ok).problems.join('\n'), /skill\/x: 10101 bytes, over its approved 10100/);
  assert.deepStrictEqual(B.compare(base, { ...base, 'skill/x': 9000 }, b).problems, []);
  assert.deepStrictEqual(B.compare(base, { ...base, 'skill/y': 999999 }, big('head-prompt', 'skill/x', 'skill/y')).problems, []);
  assert.match(B.compare(base, { ...base, 'skill/y': 5 }, b).problems.join('\n'), /skill\/y: no ceiling/, 'a new item needs its ceiling');
});

test('compare: an entry expires once the base moves (ignored, noted); a typo\'d entry is a problem', () => {
  const ceil = { 'skill/x': 1e9 };
  const ok = bud(ceil, { 'skill/x': { base: 10000, max: 10100, why: 'taught' } });
  const moved = { 'skill/x': 10100 };
  const r = B.compare(moved, { 'skill/x': 10200 }, ok);
  assert.match(r.problems.join('\n'), /skill\/x: 10200 bytes, 100 over the base's 10100: add to/, 'the old entry does not cover it');
  assert.match(r.notes.join('\n'), /approvedGrowth\.skill\/x: applies from 10000 bytes, the base is 10100: stale, delete it from tests\/budget\/prompt-budget\.json/);
  assert.deepStrictEqual(B.compare(moved, moved, ok).problems, [], 'a stale entry alone is no failure');
  assert.match(B.compare(moved, { 'skill/x': 10200 }, bud(ceil, { 'skill/x': { base: 10000, max: 20000, why: 'old, generous' } })).problems.join('\n'), /add to/, 'an expired entry never covers the next base');
  assert.match(B.compare(moved, moved, bud(ceil, { 'skill/zzz': { base: 1, max: 2, why: 'typo' } })).problems.join('\n'), /approvedGrowth\.skill\/zzz: not a measured item/);
  assert.deepStrictEqual(B.compare({ 'skill/x': 10000 }, { 'skill/x': 10000 }, ok).notes, []);
});

test('compare: every item has a ceiling and may not pass it; an orphan ceiling is a problem', () => {
  const same = { 'head-prompt': 101, 'role-index/a': 101, 'skill/x': 101 };
  const p = B.compare(same, same, bud({ 'head-prompt': 100, 'role-index/a': 100, 'skill/x': 100 })).problems.join('\n');
  for (const item of Object.keys(same)) assert.match(p, new RegExp(`${item.replace('/', '\\/')}: 101 bytes, over its ceiling 100`));
  const none = { 'role-full/b': 5, 'path/p': 5 };
  const q = B.compare(none, none, bud({ 'path/other': 9 })).problems.join('\n');
  assert.match(q, /role-full\/b: no ceiling/);
  assert.match(q, /path\/p: no ceiling/);
  assert.match(q, /ceilings\.path\/other: not a measured item/);
  assert.match(B.compare({ 'role-index/a': 5 }, { 'role-index/a': 5 }, bud({ 'role-full/a': 9 })).problems.join(''), /role-index\/a: no ceiling/, 'the other mode\'s ceiling is not this one\'s');
});

test('compare: an item the base had and the branch lost is a removed guard, unless retired; a retired entry no longer needed is noted', () => {
  const base = { 'skill/x': 5, 'skill/gone': 7 };
  const head = { 'skill/x': 5 };
  assert.match(B.compare(base, head, big('skill/x')).problems.join('\n'), /skill\/gone: measured on the base, not on this branch: a removed guard/);
  assert.deepStrictEqual(B.compare(base, head, bud({ 'skill/x': 9 }, {}, { 'skill/gone': 'merged into x' })).problems, []);
  assert.match(B.compare(head, head, bud({ 'skill/x': 9 }, {}, { 'skill/gone': 'merged into x' })).notes.join('\n'), /retired\.skill\/gone: not a lost item any more/);
  assert.match(B.compare(base, { ...head, 'skill/gone': 7 }, bud({ 'skill/x': 9, 'skill/gone': 9 }, {}, { 'skill/gone': 'w' })).notes.join('\n'), /retired\.skill\/gone/);
});

test('validateBudget: the shape of the data file (keys, whole numbers, max at least base, a reason, nothing else)', () => {
  assert.deepStrictEqual(B.validateBudget(bud({ a: 1 }, { a: { base: 1, max: 2, why: 'taught' } }, { b: 'gone' })), []);
  for (const bad of [null, [], { ceilings: {}, approvedGrowth: {} }, { ...bud(), extra: {} }, bud({ a: 0 }), bud({ a: 1.5 }), bud({ a: '5' }),
    bud({}, { a: { base: 5, max: 4, why: 'w' } }), bud({}, { a: { base: 1, max: 2, why: ' ' } }), bud({}, { a: { base: 1, max: 2 } }), bud({}, { a: { base: 1.5, max: 2, why: 'w' } }),
    bud({}, { a: { base: 1, max: 2, why: 'w', extra: 1 } }), bud({}, { a: 7 }), bud({}, {}, { a: '' })]) {
    assert.ok(B.validateBudget(bad).length > 0, JSON.stringify(bad));
  }
  assert.ok(B.compare({ a: 1 }, { a: 1 }, bud({ a: 0 })).problems.some(p => /tests\/budget\/prompt-budget\.json: ceilings\.a/.test(p)), 'compare reports a bad budget and nothing else');
});

test('the data file: it validates, covers every measured item with a ceiling not below its size, holds no approval at rest that fails, and has no global tolerance', () => {
  const budget = B.loadBudget(ROOT);
  assert.deepStrictEqual(B.validateBudget(budget), []);
  const m = B.measure(ROOT);
  assert.deepStrictEqual(Object.keys(budget.ceilings).sort(), Object.keys(m).sort(), 'one ceiling per measured item');
  for (const [item, n] of Object.entries(m)) assert.ok(budget.ceilings[item] >= n, `${item}: ${n} over its ceiling ${budget.ceilings[item]}`);
  assert.deepStrictEqual(B.compare(m, m, budget).problems, []);
  assert.deepStrictEqual(Object.keys(budget).sort(), ['approvedGrowth', 'ceilings', 'retired']);
  const run = require('../../scripts/lib/tunables').runner().prompt;
  for (const k of ['maxGrowthPct', 'growthFloorBytes', 'headMaxBytes', 'rolesMaxBytes', 'itemsMaxBytes', 'approvedGrowth']) assert.ok(!(k in run), `${k}: the budget is test-only data, not a runtime tunable`);
});

/** A git repo holding a copy of this tree (no tests/docs/node_modules) as origin/main, with HEAD on a branch of it. */
function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fth-pb-test-'));
  const skip = new Set(['tests', 'docs', 'node_modules', '.git']);
  for (const n of fs.readdirSync(ROOT)) if (!skip.has(n)) fs.cpSync(path.join(ROOT, n), path.join(dir, n), { recursive: true, dereference: false });
  const git = (...a) => { const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' }); assert.strictEqual(r.status, 0, `${a.join(' ')}: ${r.stderr}`); return r.stdout; };
  const commit = msg => git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', msg);
  git('init', '-q', '-b', 'main');
  git('config', 'gc.auto', '0');
  git('config', 'maintenance.auto', 'false');
  git('add', '-A');
  commit('base');
  const publish = () => git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  publish();
  git('checkout', '-q', '-b', 'work');
  return { dir, git, commit, publish };
}
const edit = (dir, rel, fn) => { const f = path.join(dir, rel); fs.writeFileSync(f, fn(fs.readFileSync(f, 'utf8'))); };
const ceilingsFor = m => bud(Object.fromEntries(Object.keys(m).map(k => [k, 1e9])));
const withTemp = fn => () => { const r = tempRepo(); const tmp = priv(); try { fn({ ...r, tmp }); } finally { rm(r.dir); rm(tmp); } };

test('baseSizes: the merge-base tree, not the working tree; the temp export is removed; a skill grown on the branch fails the comparison', withTemp(({ dir, tmp }) => {
  const before = B.measure(dir);
  fs.appendFileSync(path.join(dir, 'skills', 'trader-process', 'SKILL.md'), `${'x'.repeat(2000)}\n`);
  const base = B.baseSizes(dir, 'origin/main', { tmp });
  assert.deepStrictEqual(base, { items: before, unmeasured: {} });
  assert.deepStrictEqual(fs.readdirSync(tmp), [], 'the temp tree is removed');
  const head = B.measure(dir);
  assert.ok(B.compare(base.items, head, ceilingsFor(head)).problems.some(p => /^skill\/trader-process/.test(p)));
}));

test('a tree is measured with its OWN code: a branch that changes only the head\'s CORE list grows the head prompt, and the comparison fails', withTemp(({ dir, tmp }) => {
  edit(dir, 'scripts/lib/head-prompt.js', t => { assert.ok(t.includes("'role-round', 'day-context',")); return t.replace("'role-round', 'day-context',", "'role-round', 'day-context', 'take-profit',"); });
  const base = B.baseSizes(dir, 'origin/main', { tmp }).items;
  const head = B.measure(dir);
  assert.ok(head['head-prompt'] > base['head-prompt'] + 3000, `${head['head-prompt']} vs ${base['head-prompt']}`);
  assert.ok(B.compare(base, head, ceilingsFor(head)).problems.some(p => /^head-prompt: .* over the base's/.test(p)));
}));

test('a legitimate change passes: a piece added to a path list is measured with each tree\'s own list (growth needs its approval, no crash); new list members are new items with only a ceiling', withTemp(({ dir, tmp }) => {
  fs.mkdirSync(path.join(dir, 'skills', 'new-piece'));
  fs.writeFileSync(path.join(dir, 'skills', 'new-piece', 'SKILL.md'), `---\nname: new-piece\ndescription: x\n---\n\n${'y'.repeat(500)}\n`);
  edit(dir, 'scripts/lib/prompt-budget-items.js', t => t.replace("'lean cycle': Object.freeze(['lean-cycle'])", "'lean cycle': Object.freeze(['lean-cycle', 'new-piece']), 'brand new path': Object.freeze(['new-piece'])")
    .replace("CYCLE_LOAD: Object.freeze(['confluence-counting',", "CYCLE_LOAD: Object.freeze(['new-piece', 'confluence-counting',").replace("SKILLS: Object.freeze({", "SKILLS: Object.freeze({ 'new-piece': 'body',"));
  const { items: base, unmeasured } = B.baseSizes(dir, 'origin/main', { tmp });
  assert.deepStrictEqual(unmeasured, {});
  const head = B.measure(dir);
  assert.ok(head['path/lean cycle'] > base['path/lean cycle'] && !('path/brand new path' in base) && !('skill/new-piece' in base));
  const bg = ceilingsFor(head);
  const p = B.compare(base, head, bg).problems.join('\n');
  assert.match(p, /path\/lean cycle: .* over the base's/);
  assert.match(p, /head-cycle-load: .* over the base's/);
  assert.doesNotMatch(p, /brand new path|skill\/new-piece/, 'new items need only a ceiling');
  const ok = bud(bg.ceilings, { 'path/lean cycle': { base: base['path/lean cycle'], max: head['path/lean cycle'], why: 'a new piece' }, 'head-cycle-load': { base: base['head-cycle-load'], max: head['head-cycle-load'], why: 'a new piece' } });
  assert.deepStrictEqual(B.compare(base, head, ok).problems, []);
  const { 'skill/new-piece': _drop, ...fewer } = bg.ceilings;
  assert.match(B.compare(base, head, bud(fewer, ok.approvedGrowth)).problems.join('\n'), /skill\/new-piece: no ceiling/);
}));

test('a base that cannot produce an item (no items file yet, a missing skill file, a renamed export) leaves it absent and says so; nothing is a stack trace', withTemp(({ dir, git, commit, publish, tmp }) => {
  fs.rmSync(path.join(dir, 'skills', 'take-profit', 'SKILL.md'));
  fs.rmSync(path.join(dir, 'scripts', 'lib', 'prompt-budget-items.js'));
  edit(dir, 'scripts/lib/situational-skills.js', t => t.replace(' SECTIONS, SKILLS,', ' SKILLS,'));
  git('add', '-A');
  commit('older base');
  publish();
  git('checkout', '-q', 'work');
  const { items, unmeasured } = B.baseSizes(dir, 'origin/main', { tmp });
  assert.deepStrictEqual(Object.keys(unmeasured).sort(), ['section/flow-reading', 'skill/take-profit']);
  assert.match(unmeasured['skill/take-profit'], /ENOENT/);
  assert.ok(!('skill/take-profit' in items) && !('section/flow-reading' in items) && 'skill/displacement' in items);
  for (const v of Object.values(unmeasured)) assert.ok(!/\n/.test(v) && !/at \S+ \(/.test(v), v);
  // The branch (the real tree's items) compares: the two items are new on this side.
  const head = B.measure(ROOT);
  assert.deepStrictEqual(B.compare(items, head, ceilingsFor(head)).problems.filter(p => /take-profit|flow-reading/.test(p)), []);
}));

test('a tree that cannot be measured at all is a failure: no head prompt, a missing base, an unreadable archive or tar, and the strict measure throws on an item it cannot produce', () => {
  const { dir, git, commit, publish } = tempRepo();
  const tmp = priv();
  const shim = priv();
  const savedPath = process.env.PATH;
  try {
    fs.rmSync(path.join(dir, 'skills', 'take-profit', 'SKILL.md'));
    assert.throws(() => B.measure(dir), /can't measure skill\/take-profit \(ENOENT/);
    git('checkout', '-q', '--', '.');
    git('rm', '-q', '-r', '--cached', 'scripts/lib/head-prompt.js');
    commit('drop');
    publish();
    assert.throws(() => B.baseSizes(dir, 'origin/main', { tmp }), /the generated prompts can't be produced/);
    assert.deepStrictEqual(fs.readdirSync(tmp), []);
    git('update-ref', '-d', 'refs/remotes/origin/main');
    assert.throws(() => B.baseSizes(dir, 'origin/main', { tmp }), /the base branch can't be read/);
    assert.throws(() => B.baseSizes(dir, 'origin/gone', { tmp }), /fetch origin\/gone/);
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

test('baseSizes: removal of the temp tree failing never hides the measure error', withTemp(({ dir, git, commit, publish, tmp }) => {
  git('rm', '-q', '-r', '--cached', 'scripts/lib/head-prompt.js');
  commit('drop');
  publish();
  const real = fs.rmSync;
  fs.rmSync = () => { throw new Error('EBUSY nope'); };
  try { assert.throws(() => B.baseSizes(dir, 'origin/main', { tmp }), /the generated prompts can't be produced/); } finally { fs.rmSync = real; }
}));
