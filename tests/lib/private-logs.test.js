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
  const output = `{"type":"text","text":${JSON.stringify(PROSE)}}\nCYCLE RESULT: done - reviewed\n`;
  const run = async () => ({ ok: true, timedOut: false, code: 0, output, stdout: output });
  const d = { root: ROOT, home, env: { FTH_HOME: home, HOME: home, PATH: process.env.PATH }, run, out() {}, err() {}, appendLog: (_now, t) => logged.push(t), now: () => AT, guard: () => true };
  const cfg = validateConfig({ harness: 'opencode', premarketAt: '', symbols: ['MNQ'] });
  await runCycle(cfg, action, 'the prompt', {}, { timeoutMs: 1000, context: { action, symbols: [{ symbol: 'MNQ', bar: { t: '2026-10-07T19:00:00.000Z' } }] } }, d);
  return { home, logged };
}

test('an end-of-day run: its output is in no file under logs/ (the runner log, the cycle record, the index) and is in <home>/private/', async () => {
  const { home, logged } = await runAs('eod');
  const under = walk(path.join(home, 'logs')).filter(f => !f.endsWith('.lock'));
  assert.ok(under.some(f => /-eod\.json$/.test(f)), 'its record stays in logs/cycles/');
  for (const f of under) assert.ok(!fs.readFileSync(f, 'utf8').includes('keep the target working'), `${path.relative(home, f)} carries the reviewer's words`);
  assert.ok(!logged.join('').includes('keep the target working'));
  assert.ok(logged.join('').includes(P.MOVED));
  const kept = walk(path.join(home, 'private'));
  assert.deepStrictEqual(kept.map(f => path.relative(home, f)).sort(), ['private/autotrader-2026-10-07.log', 'private/cycles/2026-10-07/200302-eod.json']);
  assert.ok(kept.every(f => fs.readFileSync(f, 'utf8').includes('keep the target working')));
  const rec = JSON.parse(fs.readFileSync(under.find(f => /-eod\.json$/.test(f)), 'utf8'));
  assert.strictEqual(rec.transcript, P.MOVED);
  assert.strictEqual(rec.action, 'eod');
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
