'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const P = require('../../scripts/lib/private-logs');
const { runCycle } = require('../../scripts/lib/cycle-run');
const { validateConfig } = require('../../scripts/lib/autotrader');
const { tmpDir } = require('../helpers');

const ROOT = path.resolve(__dirname, '..', '..');
const AT = new Date('2026-10-07T20:03:02Z');
const REASON = 'SECRET keep the target at 2R and size up to 5 tomorrow';
const RESULT = `CYCLE RESULT: no-trade - ${REASON}`;
const PROSE = 'Lessons written: keep the target working and size down to 1 contract.';
const walk = d => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);

test('private-logs: only the end-of-day run is kept private; the directory is outside logs/; an append that cannot be made says so', () => {
  assert.deepStrictEqual(['eod', 'trade', 'premarket', 'manage'].map(P.keepsPrivate), [true, false, false, false]);
  const home = tmpDir();
  assert.strictEqual(P.privateDir(home), path.join(home, 'private'));
  assert.ok(!P.privateDir(home).startsWith(path.join(home, 'logs')));
  assert.strictEqual(P.privateCycleFile(home, path.join(home, 'logs', 'cycles', '2026-10-07', '200302-eod.json')), path.join(home, 'private', 'cycles', '2026-10-07', '200302-eod.json'));
  assert.strictEqual(P.appendPrivate(home, 'x.log', 'a'), true);
  assert.strictEqual(P.appendPrivate(home, 'x.log', 'b'), true);
  assert.strictEqual(fs.readFileSync(path.join(home, 'private', 'x.log'), 'utf8'), 'ab');
  fs.writeFileSync(path.join(home, 'blocker'), '');
  assert.strictEqual(P.appendPrivate(path.join(home, 'blocker'), 'x.log', 'a'), false);
});

async function runAs(action) {
  const home = tmpDir();
  const logged = [];
  const output = `{"type":"text","text":${JSON.stringify(PROSE)}}\n${RESULT}\n`;
  const run = async () => ({ ok: true, timedOut: false, code: 0, output, stdout: output });
  const d = { root: ROOT, home, env: { FTH_HOME: home, HOME: home, PATH: process.env.PATH }, run, out() {}, err() {}, appendLog: (_now, t) => logged.push(t), now: () => AT, guard: () => true };
  const cfg = validateConfig({ harness: 'opencode', premarketAt: '', symbols: ['MNQ'] });
  const r = await runCycle(cfg, action, 'the prompt', {}, { timeoutMs: 1000, context: { action, symbols: [{ symbol: 'MNQ', bar: { t: '2026-10-07T19:00:00.000Z' } }] } }, d);
  return { home, logged, r };
}

test('an end-of-day run: its output is in no file under logs/ (the runner log, the cycle record, the index) and is in <home>/private/', async () => {
  const { home, logged, r } = await runAs('eod');
  const under = walk(path.join(home, 'logs')).filter(f => !f.endsWith('.lock'));
  assert.ok(under.some(f => /-eod\.json$/.test(f)), 'its record stays in logs/cycles/');
  for (const f of under) assert.ok(!fs.readFileSync(f, 'utf8').includes('keep the target working'), `${path.relative(home, f)} carries the reviewer's words`);
  assert.ok(!logged.join('').includes('keep the target working'));
  assert.ok(logged.join('').includes(P.MOVED));
  const kept = walk(path.join(home, 'private'));
  assert.deepStrictEqual(kept.map(f => path.relative(home, f)).sort(), ['private/autotrader-2026-10-07.log', 'private/cycles/2026-10-07/200302-eod.json']);
  assert.ok(kept.every(f => fs.readFileSync(f, 'utf8').includes('SECRET') || fs.readFileSync(f, 'utf8').includes('keep the target working')));
  const rec = JSON.parse(fs.readFileSync(under.find(f => /-eod\.json$/.test(f)), 'utf8'));
  assert.strictEqual(rec.transcript, P.MOVED);
  assert.strictEqual(rec.action, 'eod');
  // F2: the result line's reason is the reviewers' words too: the outcome word in logs/ and in what the runner gets, the line in private/.
  for (const f of under) assert.ok(!fs.readFileSync(f, 'utf8').includes('SECRET'), `${path.relative(home, f)} carries the reason`);
  assert.ok(!logged.join('').includes('SECRET'));
  assert.strictEqual(r.result, 'CYCLE RESULT: no-trade');
  assert.strictEqual(rec.result, 'CYCLE RESULT: no-trade');
  const index = JSON.parse(fs.readFileSync(under.find(f => /cycles-.*\.jsonl$/.test(f)), 'utf8').trim());
  assert.strictEqual(index.result, 'CYCLE RESULT: no-trade');
  assert.ok(kept.some(f => fs.readFileSync(f, 'utf8').includes(REASON)));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(home, 'private', 'cycles', '2026-10-07', '200302-eod.json'), 'utf8')).result, RESULT);
  assert.ok(rec.summary && rec.prompt, 'the rest of the record is kept');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(home, 'private', 'cycles', '2026-10-07', '200302-eod.json'), 'utf8')).transcript.includes('keep the target working'), true);
});

test('a trade cycle is as it was: its transcript is in the runner log and its record (the readers of the cycle records read it there), nothing private', async () => {
  const { home, logged } = await runAs('trade');
  assert.ok(logged.join('').includes('keep the target working'));
  const rec = JSON.parse(fs.readFileSync(walk(path.join(home, 'logs', 'cycles')).find(f => /-trade\.json$/.test(f)), 'utf8'));
  assert.ok(rec.transcript.includes('keep the target working'));
  assert.deepStrictEqual(walk(path.join(home, 'private')), []);
});

test('a private log that cannot be written says so in the runner log; the output is not put in logs/ instead', async () => {
  const home = tmpDir();
  fs.writeFileSync(path.join(home, 'private'), 'a file where the directory goes');
  const logged = [];
  const run = async () => ({ ok: true, timedOut: false, code: 0, output: PROSE, stdout: PROSE });
  const d = { root: ROOT, home, env: { FTH_HOME: home, HOME: home, PATH: process.env.PATH }, run, out() {}, err() {}, appendLog: (_n, t) => logged.push(t), now: () => AT, guard: () => true };
  const cfg = validateConfig({ harness: 'opencode', premarketAt: '', symbols: ['MNQ'] });
  await runCycle(cfg, 'eod', 'p', {}, { timeoutMs: 1000, context: { action: 'eod', symbols: [] } }, d);
  assert.ok(logged.join('').includes('is not kept'));
  assert.ok(!logged.join('').includes('keep the target working'));
});

// What a trading run may read, from the real generators (the grants test of reviewer-knows-the-exit.test.js reads them the same way).
test('<home>/private/ is under no Read grant of a trading run (Claude head, prepare, roles, Qwen, an interactive install, opencode), for the default home and a replay\'s', () => {
  const A = require('../../scripts/lib/autotrader');
  const I = require('../../scripts/lib/install');
  const { externalDirs } = require('../../scripts/lib/opencode');
  for (const stateDir of [path.join('/Users/x', '.futures-trading-harness'), '/runs/replay-1/home']) {
    const opts = { home: '/Users/x', dataDir: '/Users/x/bars', stateDir };
    const reads = [...A.claudeTools('/r', opts), ...A.claudePrepareTools('/r', opts), ...A.claudeRoleTools('/r', { name: 'risk-manager', tools: ['Read'] }, opts)];
    const grants = [...reads, ...I.qwenWorkspaceSettings('/r', stateDir, { dataDir: '/Users/x/bars' }).permissions.allow]
      .map(String).filter(g => /^Read\(/.test(g)).map(g => g.slice(5, -1));
    // opencode: a directory's own files (`<dir>/*`), allowed ones only.
    const ocDirs = Object.entries(externalDirs({ root: '/r', dataDir: '/Users/x/bars', stateDir })).filter(([, v]) => v === 'allow').map(([k]) => k.replace(/\/\*$/, ''));
    assert.ok(ocDirs.includes(`${stateDir}/logs`), `opencode's generator grants the logs: ${ocDirs}`);
    grants.push(...ocDirs.map(d => `${d}/**`));
    assert.ok(grants.some(g => g.startsWith(`${stateDir}/logs`)), `the generators grant the logs: ${grants}`);
    const target = path.join(P.privateDir(stateDir), 'autotrader-2026-10-07.log');
    for (const g of grants) {
      const base = g.replace(/\/\*\*$/, '');
      assert.ok(!(target === base || target.startsWith(`${base}/`)), `${g} reaches ${target}`);
    }
  }
});

test('a trade cycle keeps its whole result line in logs/ and for the runner', async () => {
  const { home, r } = await runAs('trade');
  assert.strictEqual(r.result, RESULT);
  assert.ok(fs.readFileSync(walk(path.join(home, 'logs')).find(f => /cycles-.*\.jsonl$/.test(f)), 'utf8').includes(REASON));
});

test('F7b: a private copy that cannot be written does not stop the cycles index', async () => {
  const home = tmpDir();
  fs.writeFileSync(path.join(home, 'private'), 'a file where the directory goes');
  const run = async () => ({ ok: true, timedOut: false, code: 0, output: RESULT, stdout: RESULT });
  const d = { root: ROOT, home, env: { FTH_HOME: home, HOME: home, PATH: process.env.PATH }, run, out() {}, err() {}, appendLog() {}, now: () => AT, guard: () => true };
  const cfg = validateConfig({ harness: 'opencode', premarketAt: '', symbols: ['MNQ'] });
  await runCycle(cfg, 'eod', 'p', {}, { timeoutMs: 1000, context: { action: 'eod', symbols: [] } }, d);
  const index = fs.readFileSync(path.join(home, 'logs', 'cycles-2026-10-07.jsonl'), 'utf8');
  assert.ok(index.includes('CYCLE RESULT: no-trade') && !index.includes('SECRET'));
});

test('F7a: the end-of-day run\'s live stream is under <home>/private/, every other run\'s under logs/', () => {
  const { childEnv } = require('../../scripts/lib/autotrader');
  const cfg = validateConfig({ harness: 'opencode', premarketAt: '', symbols: ['MNQ'] });
  const base = { ...process.env, FTH_HOME: '/h' };
  assert.ok(childEnv(cfg, ROOT, base, { action: 'eod' }).FTH_CYCLE_TRANSCRIPT.startsWith('/h/private/cycle-transcript-'));
  for (const action of ['trade', 'manage', 'premarket']) assert.ok(childEnv(cfg, ROOT, base, { action }).FTH_CYCLE_TRANSCRIPT.startsWith('/h/logs/cycle-transcript-'), action);
});

test('F7c: the private directory is the owner\'s alone even when it existed with another mode', () => {
  const home = tmpDir();
  fs.mkdirSync(path.join(home, 'private'), { mode: 0o755 });
  fs.chmodSync(path.join(home, 'private'), 0o755);
  assert.strictEqual(P.appendPrivate(home, 'x.log', 'a'), true);
  assert.strictEqual(fs.statSync(path.join(home, 'private')).mode & 0o777, 0o700);
  fs.chmodSync(path.join(home, 'private'), 0o755);
  assert.strictEqual(P.writePrivate(home, path.join(home, 'private', 'cycles', 'd', 'f.json'), '{}'), true);
  assert.strictEqual(fs.statSync(path.join(home, 'private')).mode & 0o777, 0o700);
});

test('F7d: the module says what it keeps out: no Read grant, and Codex\'s shell can read it', () => {
  const t = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'private-logs.js'), 'utf8');
  assert.ok(t.includes('under no Read grant') && /Codex's shell is not gated and can read them/.test(t));
  assert.ok(!/where no trading run can read them/.test(t));
});

test('F2: the end-of-day record keeps neither the reason, the agent\'s own line nor the note on it in logs/; the private copy keeps all three', () => {
  const home = tmpDir();
  const { writeCycleLog } = require('../../scripts/lib/cycle-log');
  const { file } = writeCycleLog(home, { at: AT, action: 'eod', harness: 'opencode', prompt: 'p', output: 'x', result: RESULT, reportedResult: `CYCLE RESULT: blocked - ${REASON}`, resultNote: `SECRET note`, ok: true, timedOut: false });
  const logged = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual([logged.result, logged.reportedResult, logged.resultNote], ['CYCLE RESULT: no-trade', 'CYCLE RESULT: blocked', undefined]);
  const own = JSON.parse(fs.readFileSync(P.privateCycleFile(home, file), 'utf8'));
  assert.deepStrictEqual([own.result, own.reportedResult, own.resultNote], [RESULT, `CYCLE RESULT: blocked - ${REASON}`, 'SECRET note']);
});
