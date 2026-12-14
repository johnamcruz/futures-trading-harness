'use strict';

// The A/B comparison of two finished replay runs (scripts/lib/train/ab-compare.js, scripts/ab-compare.js): the setup
// record and its refusals, the pairing, the paired verdicts, and the looks of held-back runs.
const test = require('node:test');
const PF = require('../fixtures/preflight');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tmpDir } = require('../helpers');
const { resolveReplay } = require('../../scripts/lib/replay/config');
const X = require('../../scripts/lib/learning/experience-index');
const AB = require('../../scripts/lib/train/ab-compare');

const REPO = path.resolve(__dirname, '..', '..');

/** A tiny harness tree: its skills and scripts digested, so a change is one file. */
function fakeRoot(dir, { skill = 'v1', code = 'v1' } = {}) {
  const root = path.join(dir, `root-${skill}-${code}`);
  fs.mkdirSync(path.join(root, 'skills', 'a'), { recursive: true });
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'skills', 'a', 'SKILL.md'), `skill ${skill}\n`);
  fs.writeFileSync(path.join(root, 'scripts', 'x.js'), `// ${code}\n`);
  return root;
}

/** A user home with a replay broker "sim" (its data setting SIM_DATA, and a credential it must never record). */
function world() {
  const dir = tmpDir();
  const live = path.join(dir, 'live');
  fs.mkdirSync(live);
  fs.writeFileSync(path.join(live, 'brokers.json'), JSON.stringify({ brokers: { sim: { command: ['node', '/opt/sim/server.js'], replay: true, journalEnv: 'SIM_JOURNAL', env: ['SIM_DATA', 'SIM_API_KEY'] } } }));
  const env = { PATH: process.env.PATH, FTH_HOME: live, FTH_BROKERS_FILE: path.join(live, 'brokers.json'), SIM_DATA: '/data/a', SIM_API_KEY: 'fake-credential-value' };
  return { dir, env, roots: { base: fakeRoot(dir), skill: fakeRoot(dir, { skill: 'v2' }), code: fakeRoot(dir, { code: 'v2' }) } };
}

const config = (w, runId, over = {}) => ({
  runId, workDir: path.join(w.dir, 'replays'), broker: 'sim', start: '2023-03-06T14:00:00Z', end: '2023-03-06T20:00:00Z', premarket: false, latency: false,
  practice: { seed: 3 },
  autotrader: { harness: 'custom', command: ['true', '{prompt}'], symbols: ['MNQ'], account: '7', timeframe: 3, sessions: ['09:30-15:50@America/New_York'], eodAt: '15:50@America/New_York' },
  ...over,
});

/** The run resolved, its home seeded with the user's brokers (as replay.js run seeds it before recording the setup). */
function resolve(w, runId, { over = {}, root = w.roots.base, env = w.env } = {}) {
  const run = resolveReplay(config(w, runId, over), { env, home: w.dir, root });
  fs.mkdirSync(run.paths.runDir, { recursive: true });
  fs.copyFileSync(env.FTH_BROKERS_FILE, path.join(run.paths.runHome, 'brokers.json'));
  return run;
}

const BARS = Array.from({ length: 30 }, (_, i) => new Date(Date.parse('2023-03-06T14:30:00Z') + i * 180000).toISOString());
const decision = (bar, { entered = true, R = 1, reads = ['true', 'true'], hidden = false } = {}) => ({
  v: 1, id: `${bar}`, root: 'MNQ', bar, day: bar.slice(0, 10), decision: entered ? 'entered' : 'passed',
  reads: reads.map((check, i) => ({ step: `s${i}`, skill: 'a', read: `read ${i}`, check })), outcome: hidden ? null : { R: entered ? R : null }, ...(hidden ? { hidden: true } : {}),
});
const card = (bar, category) => ({ t: bar, symbol: 'MNQZ3', category });

/** A finished run: its setup recorded as replay.js run records it, its experience log, scorecard and learning decision. */
function makeRun(w, runId, { over, root, env, decisions = [], scorecard = null, gate = { learning: true, role: 'practice-train', look: null, hideOutcomes: false }, finished = true, setup = true } = {}) {
  const run = resolve(w, runId, { over, root, env });
  fs.mkdirSync(run.paths.runDir, { recursive: true });
  const rec = setup ? AB.recordSetup(run, { env: env || w.env, fresh: true }) : null;
  // The manifest's hash is the run's config hash, as the driver writes it.
  fs.writeFileSync(run.paths.manifest, JSON.stringify({ v: 1, runId, hash: rec ? rec.configHash : 'none', start: run.start.toISOString(), end: run.end.toISOString(), finished }));
  const exp = path.join(run.paths.runHome, 'experience');
  fs.mkdirSync(exp, { recursive: true });
  fs.writeFileSync(path.join(exp, 'decisions.jsonl'), decisions.map(d => `${JSON.stringify({ ...d, runId })}\n`).join(''));
  if (scorecard) fs.writeFileSync(path.join(run.paths.runDir, 'scorecard.jsonl'), scorecard.map(r => `${JSON.stringify(r)}\n`).join(''));
  if (gate) fs.writeFileSync(path.join(run.paths.runDir, 'learning-run.json'), JSON.stringify(gate));
  return run;
}

const recordOf = run => JSON.parse(fs.readFileSync(path.join(run.paths.runDir, AB.SETUP_FILE), 'utf8'));
const compare = (a, b, opts = {}) => AB.compareRuns(a.paths.runHome, b.paths.runHome, { env: {}, deps: { skillUsage: null, mc: null }, ...opts });

test('the setup record: written at a run\'s fresh start, its pinned parts, and never a credential or a path', () => {
  const w = world();
  const run = resolve(w, 'a');
  assert.throws(() => AB.recordSetup(run, { env: w.env }), /whether the run is fresh/);
  assert.strictEqual(AB.recordSetup(run, { env: w.env, fresh: false }), null, 'a resume never writes a record its start didn\'t');
  assert.ok(!fs.existsSync(path.join(run.paths.runDir, AB.SETUP_FILE)));
  const rec = AB.recordSetup(run, { env: w.env, fresh: true });
  assert.match(rec.configHash, /^[0-9a-f]{64}$/);
  assert.deepStrictEqual(Object.keys(rec.pinned), [...AB.PINNED]);
  assert.strictEqual(rec.pinned.seed, 3);
  assert.match(rec.pinned.list, /^window 2023-03-06T14:00:00.000Z\.\.2023-03-06T20:00:00.000Z$/);
  assert.strictEqual(rec.pinned.index, 'without');
  assert.ok(rec.config['cfg.account'] && !('practice.seed' in rec.config) && !('cfg.dataDir' in rec.config), 'the seed is pinned, the run\'s own folders are no part of it');
  assert.ok(!JSON.stringify(rec).includes('fake-credential'), 'a credential never reaches the record');
  // Another data setting is other data; the credential's value is no part of the setup.
  assert.notStrictEqual(AB.setupRecord(run, { env: { ...w.env, SIM_DATA: '/data/b' } }).pinned.data, rec.pinned.data);
  assert.strictEqual(AB.setupRecord(run, { env: { ...w.env, SIM_API_KEY: 'other' } }).pinned.data, rec.pinned.data);
  // A resume keeps the record its run started with, and notes the code it resumed on.
  fs.writeFileSync(path.join(run.paths.runDir, AB.SETUP_FILE), JSON.stringify({ ...rec, runId: 'kept' }));
  const resumed = AB.recordSetup(run, { env: w.env, fresh: false });
  assert.deepStrictEqual([resumed.runId, resumed.setup, resumed.resumes.length, resumed.resumes[0].code, resumed.codeChanged], ['kept', rec.setup, 1, rec.code, false]);
  const moved = AB.recordSetup({ ...run, root: w.roots.code }, { env: w.env, fresh: false });
  assert.deepStrictEqual([moved.resumes.length, moved.codeChanged, moved.code], [2, true, rec.code]);
  assert.strictEqual(AB.recordSetup(run, { env: w.env, fresh: false }).codeChanged, true, 'once changed, always marked');
  // Path-valued settings (a *_DIRS gate variable, a path in the runner config) are kept as digests, never the path.
  const dirs = AB.setupRecord(resolve(w, 'p', { over: { autotrader: { ...config(w, 'p').autotrader, command: ['/opt/tool/bin', '{prompt}'] } } }), { env: { ...w.env, FTH_STRATEGIES_DIRS: 'my-strategies' } });
  assert.match(dirs.config['gate.FTH_STRATEGIES_DIRS'], /^sha256:[0-9a-f]{16}$/);
  assert.match(dirs.config['cfg.command'], /^sha256:[0-9a-f]{16}$/);
  assert.ok(!JSON.stringify(dirs).includes('my-strategies') && !JSON.stringify(dirs).includes('/opt/tool'));
  assert.strictEqual(dirs.config['cfg.account'], '"7"');
});

test('the replay broker\'s fill model is part of a run\'s data: a touch-fill run and a queue-fill run never pair', () => {
  // The committed replay broker passes BACKTESTER_FILL_MODEL to its server and fingerprints it (mcp-configs/brokers.json).
  const committed = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'mcp-configs', 'brokers.json'), 'utf8')).brokers.backtester;
  assert.ok(committed.replay && committed.env.includes('BACKTESTER_FILL_MODEL') && committed.fingerprintEnv.includes('BACKTESTER_FILL_MODEL'));
  // A world whose replay broker reads the committed entry's settings: two runs differing only in the fill model.
  const w = world();
  const file = w.env.FTH_BROKERS_FILE;
  fs.writeFileSync(file, JSON.stringify({ brokers: { sim: { command: ['node', '/opt/sim/server.js'], replay: true, journalEnv: 'SIM_JOURNAL', env: committed.env, fingerprintEnv: committed.fingerprintEnv } } }));
  const rec = (runId, model, root) => AB.setupRecord(resolve(w, runId, { root, env: { ...w.env, BACKTESTER_FILL_MODEL: model } }), { env: { ...w.env, BACKTESTER_FILL_MODEL: model } });
  const touch = rec('a', 'touch', w.roots.base);
  const queue = rec('b', 'queue', w.roots.skill);
  const r = AB.compareSetups(touch, queue);
  assert.strictEqual(r.ok, false);
  assert.match(r.refusals.join('\n'), /data differs/);
  // The same fill model on both: the data pairs (the documents are what differs).
  assert.deepStrictEqual(AB.compareSetups(rec('c', 'queue', w.roots.base), queue).refusals, []);
});

test('the fill model as a broker setting moved every replay run\'s data and config hash, unset too: a run recorded before it never resumes or pairs with one after (docs/OPERATING.md)', () => {
  // The committed entry, and the entry as it was before the fill model was one of its settings (main before it).
  const committed = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'mcp-configs', 'brokers.json'), 'utf8')).brokers.backtester;
  const without = list => list.filter(n => n !== 'BACKTESTER_FILL_MODEL');
  const before = { ...committed, env: without(committed.env), fingerprintEnv: without(committed.fingerprintEnv) };
  const w = world();
  const file = w.env.FTH_BROKERS_FILE;
  const rec = (entry, runId, env) => {
    fs.writeFileSync(file, JSON.stringify({ brokers: { sim: { command: ['node', '/opt/sim/server.js'], replay: true, journalEnv: 'SIM_JOURNAL', env: entry.env, fingerprintEnv: entry.fingerprintEnv } } }));
    return AB.setupRecord(resolve(w, runId, { root: w.roots.base, env }), { env });
  };
  const unset = { ...w.env };
  delete unset.BACKTESTER_FILL_MODEL;
  const old = rec(before, 'a', unset);
  const now = rec(committed, 'b', unset);
  // Unset is recorded as a setting with no value (null), so the data digest and the run's config hash both moved: a
  // resume of the older run is refused (another config) and the two never pair (data differs). The same change of
  // scripts/ and skills/ that brought the setting moves the code and harness digests too, which refuse both anyway.
  assert.notStrictEqual(old.pinned.data, now.pinned.data);
  assert.notStrictEqual(old.configHash, now.configHash);
  assert.match(AB.compareSetups(old, now).refusals.join('\n'), /data differs/);
  // Unset and the server's default named explicitly are different settings by value: they don't pair either.
  const touch = rec(committed, 'c', { ...unset, BACKTESTER_FILL_MODEL: 'touch' });
  assert.match(AB.compareSetups(now, touch).refusals.join('\n'), /data differs/);
  // Two runs after it, both unset: the same data.
  assert.strictEqual(rec(committed, 'd', unset).pinned.data, now.pinned.data);
  // The committed entry's fingerprintEnv records it in each decision's version fingerprints (session/record.js): the
  // committed list itself, read here, so dropping the name from fingerprintEnv alone fails this.
  const { fingerprintSettings } = require('../../scripts/lib/broker/config');
  const salt = 'a'.repeat(64);
  const fp = model => fingerprintSettings({ name: 'backtester', env: committed.env, fingerprintEnv: committed.fingerprintEnv }, { BACKTESTER_FILL_MODEL: model }, { salt }).settings;
  assert.ok('BACKTESTER_FILL_MODEL' in fp('queue'), 'the fill model is a fingerprinted setting');
  assert.notStrictEqual(fp('queue').BACKTESTER_FILL_MODEL, fp('touch').BACKTESTER_FILL_MODEL);
  assert.notDeepStrictEqual(fp('queue'), fp(undefined));
});

test('a setup record bound to another run, another config hash, or a run whose code changed mid-run: refused', () => {
  const w = world();
  const a = makeRun(w, 'a', { decisions: [] });
  const b = makeRun(w, 'b', { root: w.roots.skill, decisions: [] });
  assert.strictEqual(compare(a, b).refused, false);
  const file = path.join(b.paths.runDir, AB.SETUP_FILE);
  const rec = recordOf(b);
  fs.writeFileSync(file, JSON.stringify({ ...rec, runId: 'x' }));
  assert.match(compare(a, b).refusals.join('\n'), /run b: its setup record is run x's/);
  fs.writeFileSync(file, JSON.stringify({ ...rec, configHash: 'f'.repeat(64) }));
  assert.match(compare(a, b).refusals.join('\n'), /run b: its setup record \(config ffffffffffff\) is not the run's own \(manifest [0-9a-f]{12}\)/);
  const { configHash: _c, ...older } = rec;
  fs.writeFileSync(file, JSON.stringify(older));
  assert.match(compare(a, b).refusals.join('\n'), /run b: its setup record \(config none\) is not the run's own/);
  fs.writeFileSync(file, JSON.stringify(rec));
  AB.recordSetup({ ...resolve(w, 'b', { root: w.roots.skill }), root: w.roots.code }, { env: w.env, fresh: false });
  assert.match(compare(a, b).refusals.join('\n'), /run b: code changed mid-run/);
  fs.writeFileSync(file, JSON.stringify({ ...rec, resumes: [{ code: 'other' }] }));
  assert.match(compare(a, b).refusals.join('\n'), /run b: code changed mid-run/, 'a resume on other code, unmarked, is still refused');
});

test('setups: refused unless they share stage, list or window, seed, market, data, index and code, and differ in one thing', () => {
  const w = world();
  const rec = (runId, o = {}) => AB.setupRecord(resolve(w, runId, o), { env: o.env || w.env });
  const base = rec('a');
  const idx = X.writeIndex(path.join(w.dir, 'idx'), X.buildIndex([], { reps: 20 }));
  const refused = (b, re, opts) => { const r = AB.compareSetups(base, b, opts); assert.strictEqual(r.ok, false); assert.match(r.refusals.join('\n'), re); return r; };
  refused(rec('b'), /the setups are identical/);
  refused(rec('b', { over: { practice: { seed: 4 } }, root: w.roots.skill }), /seed differs \(3 vs 4\)/);
  refused(rec('b', { over: { end: '2023-03-06T19:00:00Z' }, root: w.roots.skill }), /list differs \(window/);
  refused(rec('b', { over: { autotrader: { ...config(w, 'b').autotrader, symbols: ['MES'] } }, root: w.roots.skill }), /market differs/);
  refused(rec('b', { env: { ...w.env, SIM_DATA: '/data/b' }, root: w.roots.skill }), /data differs/);
  refused(rec('b', { over: { experienceIndex: idx }, root: w.roots.skill }), /index differs \(without vs with:[0-9a-f]{16}\)/);
  refused({ ...rec('b', { root: w.roots.skill }), pinned: { ...base.pinned, stage: 2 } }, /stage differs \(none vs 2\)/);
  refused(rec('b', { root: w.roots.code }), /the code \(scripts\/\) differs too/);
  // The documents alone: compared.
  const docs = AB.compareSetups(base, rec('b', { root: w.roots.skill }));
  assert.deepStrictEqual(docs.refusals, []);
  assert.match(docs.differs.join('; '), /harness digest [0-9a-f]{12} vs [0-9a-f]{12}; skills digest/);
  refused(rec('b', { root: w.roots.skill }), /the declared field cfg.model does not differ \(the harness and skills digests do\)/, { field: 'cfg.model' });
  // One config field: only declared, and only that one.
  const model = rec('b', { over: { autotrader: { ...config(w, 'b').autotrader, model: 'other' } } });
  refused(model, /config field cfg.model differs: declare it \(--field cfg.model\)/);
  refused(model, /the declared field cfg.harness is not the one that differs \(cfg.model\)/, { field: 'cfg.harness' });
  assert.deepStrictEqual(AB.compareSetups(base, model, { field: 'cfg.model' }).refusals, []);
  assert.match(AB.compareSetups(base, model, { field: 'cfg.model' }).differs.join(''), /cfg.model: "" vs "other"/);
  refused(rec('b', { over: { autotrader: { ...config(w, 'b').autotrader, model: 'other', bars: 300 } } }), /2 config fields differ \(cfg.bars, cfg.model\)/, { field: 'cfg.model' });
  refused(rec('b', { over: { autotrader: { ...config(w, 'b').autotrader, model: 'other' } }, root: w.roots.skill }), /the documents \(harness, skills\) and config \(cfg.model\) both differ/, { field: 'cfg.model' });
  // looks.js's library-display pair (the same setupBase): the display is its one dimension, no declaration needed.
  const shown = { ...base, setup: 'f'.repeat(64), config: { ...base.config, libraryDisplay: 'true' } };
  assert.deepStrictEqual(AB.compareSetups(base, shown).refusals, []);
  refused({ ...shown, base: 'e'.repeat(64) }, /config field libraryDisplay differs: declare it/);
  // A credential-like setting's value is never printed.
  assert.match(AB.compareSetups({ ...base, config: { ...base.config, 'gate.FTH_X_TOKEN': '"a"' } }, base, { field: 'gate.FTH_X_TOKEN' }).differs.join(''), /gate.FTH_X_TOKEN: \(redacted\) vs \(redacted\)/); // check-secrets: allow (a fake credential-like name)
});

test('a base and an adapted run differ in the one declared field `adapter`, by the manifest\'s digest (never its path)', () => {
  const w = world();
  const { configHash, setupHash } = require('../../scripts/lib/replay/config');
  const manifest = path.join(w.dir, 'adapters', 'm1', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, '{"v":1,"name":"m1"}\n');
  const adapted = o => resolve(w, 'b', { over: { autotrader: { ...config(w, 'b').autotrader, adapter: manifest } }, ...o });
  const base = AB.setupRecord(resolve(w, 'a'), { env: w.env });
  const rec = AB.setupRecord(adapted(), { env: w.env });
  assert.ok(!('adapter' in base.config) && !('cfg.adapter' in base.config), 'a base run\'s record names no adapter');
  assert.match(rec.config.adapter, /^"sha256:[0-9a-f]{16}"$/);
  assert.ok(!JSON.stringify(rec).includes(manifest), 'the path is never recorded');
  const r = AB.compareSetups(base, rec);
  assert.strictEqual(r.ok, false);
  assert.match(r.refusals.join(), /config field adapter differs: declare it \(--field adapter\)/);
  assert.deepStrictEqual(AB.compareSetups(base, rec, { field: 'adapter' }).refusals, []);
  // The hashes: an adapted run is another run and setup; a retrained adapter at the same path another again.
  const [h0, s0] = [configHash(resolve(w, 'a'), w.env), setupHash(resolve(w, 'a'))];
  const [h1, s1] = [configHash(adapted(), w.env), setupHash(adapted())];
  assert.notStrictEqual(h0, h1);
  assert.notStrictEqual(s0, s1);
  fs.writeFileSync(manifest, '{"v":1,"name":"m1","retrained":true}\n');
  assert.notStrictEqual(configHash(adapted(), w.env), h1);
  assert.notStrictEqual(setupHash(adapted()), s1);
  assert.notStrictEqual(AB.setupRecord(adapted(), { env: w.env }).config.adapter, rec.config.adapter);
  // A missing manifest never throws here: it is recorded as unreadable (the preflight refuses the run).
  fs.rmSync(manifest);
  assert.strictEqual(AB.setupRecord(adapted(), { env: w.env }).config.adapter, '"unreadable"');
});

test('pairing: one decision per (root, bar); an entry\'s legs averaged, a pass 0; another bar is not a pair', () => {
  const m = AB.decisionsByKey([decision(BARS[0], { R: 2 }), decision(BARS[0], { R: 1 }), decision(BARS[1], { entered: false }), { ...decision(BARS[2]), root: 'MES' }, decision(BARS[3], { R: null })]);
  assert.deepStrictEqual([...m.keys()], [`MNQ|${BARS[0]}`, `MNQ|${BARS[1]}`, `MES|${BARS[2]}`, `MNQ|${BARS[3]}`]);
  assert.strictEqual(m.get(`MNQ|${BARS[0]}`).R, 1.5);
  assert.strictEqual(m.get(`MNQ|${BARS[1]}`).R, 0);
  assert.strictEqual(m.get(`MNQ|${BARS[3]}`).R, null, 'an entry without a settled outcome has no R');
  const w = world();
  const a = makeRun(w, 'a', { decisions: [decision(BARS[0], { R: -1 }), decision(BARS[1], { R: -1 })] });
  const b = makeRun(w, 'b', { root: w.roots.skill, decisions: [decision(BARS[0], { R: 2 }), decision(BARS[2], { R: 2 })] });
  const r = compare(a, b, { metrics: ['r-trade'] });
  assert.strictEqual(r.refused, false, (r.refusals || []).join('\n'));
  assert.strictEqual(r.rows[0].n, 1, 'only the bar both runs decided');
  assert.strictEqual(r.rows[0].diff, 3);
});

test('entry rate: a pass the model didn\'t make (passClass: a veto, a missed fill) is its choice to take, never a pass; its realized R is 0', () => {
  const unplaced = (bar, passClass) => ({ ...decision(bar, { entered: false }), passClass });
  const m = AB.decisionsByKey([decision(BARS[0]), unplaced(BARS[1], 'vetoed'), unplaced(BARS[2], 'missed_fill'), unplaced(BARS[3], 'declined'), decision(BARS[4], { entered: false })]);
  assert.deepStrictEqual([...m.values()].map(x => [x.entered, x.took, x.R]), [[true, true, 1], [false, true, 0], [false, true, 0], [false, false, 0], [false, false, 0]]);
  const w = world();
  const a = makeRun(w, 'a', { decisions: [unplaced(BARS[0], 'vetoed'), decision(BARS[1], { entered: false })] });
  const b = makeRun(w, 'b', { root: w.roots.skill, decisions: [decision(BARS[0]), decision(BARS[1])] });
  const r = compare(a, b, { metrics: ['entries'] });
  assert.strictEqual(r.refused, false, (r.refusals || []).join('\n'));
  const e = r.rows.find(x => /^entry rate/.test(x.measure));
  assert.deepStrictEqual([e.a, e.b, e.measure], [0.5, 1, 'entry rate (taken of composed; B took 1 A passed, 0 the reverse)'], 'the veto A\'s choice to take: only bar 1 differs');
});

function scripted(w, { better }) {
  const decA = BARS.map((bar, i) => decision(bar, { R: i % 3 ? -1 : 1, reads: i < 12 ? ['true', 'false'] : ['true', 'true'] }));
  const decB = better ? BARS.map((bar, i) => decision(bar, { R: i % 3 ? 1.5 : 2, reads: ['true', 'true'] })) : decA;
  const cardA = BARS.map((bar, i) => card(bar, i < 10 ? 'excessive abstention' : 'right'));
  const cardB = better ? BARS.map(bar => card(bar, 'right')) : cardA;
  return [makeRun(w, 'a', { decisions: decA, scorecard: cardA }), makeRun(w, 'b', { root: w.roots.skill, decisions: decB, scorecard: cardB })];
}

test('passes on the head trader\'s own STATE read (unchecked, by hand) are counted per side, descriptive, never in the verdict', () => {
  const w = world();
  const cardA = BARS.map(bar => card(bar, 'right'));
  const cardB = BARS.map((bar, i) => (i < 3 ? { ...card(bar, 'unchecked'), stateReadPass: true } : card(bar, 'right')));
  const a = makeRun(w, 'a', { decisions: BARS.map(bar => decision(bar)), scorecard: cardA });
  const b = makeRun(w, 'b', { root: w.roots.skill, decisions: BARS.map(bar => decision(bar)), scorecard: cardB });
  const r = compare(a, b, { metrics: ['process'] });
  const row = r.rows.find(x => /state-read passes/.test(x.measure));
  assert.ok(row, r.rows.map(x => x.measure).join('\n'));
  assert.deepStrictEqual([row.measure, row.a, row.b, row.verdict], ['  state-read passes (unchecked, checked by hand)', 0, 3, 'descriptive']);
  // None on either side: no row.
  const w2 = world();
  const c = makeRun(w2, 'a', { decisions: BARS.map(bar => decision(bar)), scorecard: cardA });
  const d = makeRun(w2, 'b', { root: w2.roots.skill, decisions: BARS.map(bar => decision(bar)), scorecard: cardA });
  const none = compare(c, d, { metrics: ['process'] });
  assert.strictEqual(none.refused, false, (none.refusals || []).join('\n'));
  assert.ok(none.rows.some(x => x.measure.startsWith('process adherence')) && !none.rows.some(x => /state-read passes/.test(x.measure)));
});

test('a scripted pair where B is clearly better is "B better"; the same decisions are "no significant difference"; reversed is "B worse"', () => {
  const w = world();
  const [a, b] = scripted(w, { better: true });
  const r = compare(a, b);
  assert.strictEqual(r.refused, false, (r.refusals || []).join('\n'));
  const by = name => r.rows.find(x => x.measure.startsWith(name));
  assert.strictEqual(by('R per decision').verdict, AB.BETTER);
  assert.ok(by('R per decision').lo > 0 && by('R per decision').n === 30);
  assert.strictEqual(by('R per trade').verdict, AB.BETTER);
  assert.strictEqual(by('correct-read rate').verdict, AB.BETTER);
  assert.match(by('correct-read rate').test, /^judge: fixed 12, broke 0 of 30/);
  assert.strictEqual(by('process adherence').verdict, AB.BETTER);
  assert.match(by('entry rate').verdict, /descriptive/);
  assert.strictEqual(r.result, AB.BETTER);
  assert.match(AB.reportText(r), /\| R per decision \(realized; a pass 0\) \| 30 \|[^\n]*B better[\s\S]*Result: B better\n$/);
  // Swapped: B is A's worse.
  const back = AB.compareRuns(b.paths.runHome, a.paths.runHome, { env: {}, deps: { skillUsage: null, mc: null } });
  assert.strictEqual(back.result, AB.WORSE);
  assert.strictEqual(back.rows.find(x => x.measure.startsWith('process adherence')).verdict, AB.WORSE);
  // No change in what was decided: nothing significant.
  const w2 = world();
  const [c, d] = scripted(w2, { better: false });
  const same = compare(c, d);
  assert.strictEqual(same.result, AB.NONE);
  assert.ok(same.rows.every(x => ![AB.BETTER, AB.WORSE].includes(x.verdict)), JSON.stringify(same.rows));
  assert.strictEqual(same.rows.find(x => x.measure.startsWith('R per decision')).diff, 0);
});

test('one measure worse outweighs another better: the result is "B worse"', () => {
  const w = world();
  const a = makeRun(w, 'a', { decisions: BARS.map(bar => decision(bar, { R: -1 })), scorecard: BARS.map(bar => card(bar, 'right')) });
  const b = makeRun(w, 'b', { root: w.roots.skill, decisions: BARS.map(bar => decision(bar, { R: 2 })), scorecard: BARS.map((bar, i) => card(bar, i < 10 ? 'wrong-side entry' : 'right')) });
  const r = compare(a, b, { metrics: ['r-decision', 'process'] });
  assert.deepStrictEqual(r.rows.filter(x => !x.measure.startsWith(' ')).map(x => x.verdict), [AB.BETTER, AB.WORSE]);
  assert.strictEqual(r.result, AB.WORSE);
});

test('a small sample is never significant: an interval verdict needs the rule\'s minimum pairs', () => {
  const w = world();
  const a = makeRun(w, 'a', { decisions: BARS.slice(0, 5).map(bar => decision(bar, { R: -1 })) });
  const b = makeRun(w, 'b', { root: w.roots.skill, decisions: BARS.slice(0, 5).map(bar => decision(bar, { R: 3 })) });
  const r = compare(a, b, { metrics: ['r-decision'] });
  assert.match(r.rows[0].verdict, /^no significant difference \(5 pairs, under 20\)$/);
  assert.strictEqual(r.result, AB.NONE);
});

test('refused runs: unfinished, no setup record, or setups that differ in more than one thing; what differs is printed', () => {
  const w = world();
  const a = makeRun(w, 'a', { decisions: [] });
  const r1 = compare(a, makeRun(w, 'b', { root: w.roots.skill, finished: false }));
  assert.match(r1.refusals.join('\n'), /run b is not finished/);
  const r2 = compare(a, makeRun(w, 'c', { root: w.roots.skill, setup: false }));
  assert.match(r2.refusals.join('\n'), /run c has no setup record/);
  const r3 = compare(a, makeRun(w, 'd', { root: w.roots.code }));
  assert.ok(r3.refused && !r3.rows);
  assert.match(AB.reportText(r3), /differs: code digest [0-9a-f]{12} vs [0-9a-f]{12}\nrefused:\n- the code \(scripts\/\) differs too/);
  assert.throws(() => compare(a, a, { metrics: ['nope'] }), /--metric: one of/);
});

test('held-back windows: read only through the runs\' recorded looks; a reasoning-fix look hides the outcomes', () => {
  const w = world();
  const ledger = path.join(w.dir, 'looks.jsonl');
  const over = { start: '2025-03-03T14:00:00Z', end: '2025-03-03T20:00:00Z' };
  const bars = BARS.map(b => b.replace('2023-03-06', '2025-03-03'));
  const decs = R => bars.map(bar => decision(bar, { R }));
  const gate = (evaluation, purpose = 'judging') => ({ learning: true, role: 'test', look: { evaluation, candidate: 'c', purpose }, hideOutcomes: purpose === 'reasoning-fix', ledger });
  const lookLine = (run, evaluation, purpose = 'judging', cfg, fixed) => fs.appendFileSync(ledger, `${JSON.stringify({ kind: 'look', evaluation, candidate: 'c', purpose, runId: run.runId, arm: 'without', config: cfg === undefined ? recordOf(run).setup : cfg, ...(fixed ? { setup: fixed } : {}), from: '2025-03-03', to: '2025-03-04', role: 'test', at: '2026-10-14T00:00:00Z' })}\n`);
  // No learning decision on a test day: refused.
  const bare = makeRun(w, 'bare', { over, decisions: decs(1), gate: null });
  const other = makeRun(w, 'other', { over, root: w.roots.skill, decisions: decs(1), gate: gate('e2') });
  assert.match(compare(bare, other).refusals.join('\n'), /run bare holds held-back days \(practice-validate, test or final\) and no learning decision/);
  // A look the ledger doesn't hold (none at all, then another run's): refused, nothing read.
  const a = makeRun(w, 'a', { over, decisions: decs(-1), gate: gate('e1') });
  assert.match(compare(a, other).refusals.join('\n'), /its look's ledger can't be read/);
  lookLine(a, 'e1');
  lookLine({ runId: 'someone' }, 'e2', 'judging', 'x');
  assert.match(compare(a, other).refusals.join('\n'), /run other: its judging look \(evaluation e2\) is not in the ledger/);
  // Its look names another setup: refused.
  lookLine(other, 'e2', 'judging', 'f'.repeat(64));
  assert.match(compare(a, other).refusals.join('\n'), /run other: its look names setup ffffffffffff, not the one it recorded/);
  // Both looks recorded: compared, with the outcomes.
  const b = makeRun(w, 'b', { over, root: w.roots.skill, decisions: decs(2), gate: gate('e3') });
  lookLine(b, 'e3');
  // Its look names its setup but another setup without the code (setupFixed): refused.
  const c2 = makeRun(w, 'c2', { over, root: w.roots.skill, decisions: decs(2), gate: gate('e5') });
  lookLine(c2, 'e5', 'judging', undefined, 'e'.repeat(64));
  assert.match(compare(a, c2).refusals.join('\n'), /run c2: its look names setup/);
  const ok = compare(a, b);
  assert.strictEqual(ok.refused, false, (ok.refusals || []).join('\n'));
  assert.strictEqual(ok.rows.find(x => x.measure.startsWith('R per decision')).verdict, AB.BETTER);
  assert.match(AB.reportText(ok), /looks: A judging look e1, B judging look e3/);
  // A reasoning-fix look on either side: every outcome measure hidden, the process measures kept.
  const fix = makeRun(w, 'fix', { over, root: w.roots.skill, decisions: bars.map(bar => decision(bar, { hidden: true })), gate: gate('e4', 'reasoning-fix') });
  lookLine(fix, 'e4', 'reasoning-fix');
  const hid = compare(a, fix, { deps: { skillUsage: null, mc: () => assert.fail('the Monte Carlo reads outcomes') } });
  assert.strictEqual(hid.refused, false, (hid.refusals || []).join('\n'));
  for (const m of ['R per decision', 'R per trade']) assert.deepStrictEqual([hid.rows.find(x => x.measure === m).verdict, hid.rows.find(x => x.measure === m).test], ['N/A', 'hidden: a reasoning-fix look hides outcomes']);
  assert.ok(hid.rows.some(x => x.measure.startsWith('correct-read rate') && x.n === 30));
  assert.ok(!JSON.stringify(hid.rows).includes('"a":-1'), 'no outcome of A shows either');
  assert.match(AB.reportText(hid), /\(outcomes hidden\)/);
  for (const run of [a, fix]) fs.writeFileSync(path.join(run.paths.runDir, AB.SETUP_FILE), JSON.stringify({ ...recordOf(run), pinned: { ...recordOf(run).pinned, stage: 2 } }));
  const mcHidden = compare(a, fix, { metrics: ['mc'], deps: { mc: () => assert.fail('the Monte Carlo reads outcomes') } });
  assert.deepStrictEqual([mcHidden.rows[0].verdict, mcHidden.rows[0].test], ['N/A', 'hidden: a reasoning-fix look hides outcomes']);
  // A window that can't be read is held back (fail closed); two roles are never paired.
  const garbled = { runId: 'g', manifest: { start: 'garbage', end: 'garbage' }, gate: null, setup: null };
  assert.match(AB.checkLooks(garbled, garbled).refusals.join('\n'), /run g holds held-back days/);
  const after = role => ({ runId: role, manifest: { start: '2027-03-01T14:00:00Z', end: '2027-03-01T20:00:00Z' }, gate: { learning: false, role, look: null }, setup: null });
  assert.deepStrictEqual(AB.checkLooks(after(null), after(null)).refusals, []);
  assert.match(AB.checkLooks(after('practice-train'), after(null)).refusals.join('\n'), /different windows \(practice-train vs none\)/);
  // Two windows: refused.
  const train = makeRun(w, 'train', { root: w.roots.skill, decisions: decs(1) });
  assert.match(compare(a, train).refusals.join('\n'), /list differs/);
});

test('stage 2: the paired Monte Carlo (B minus A) when the branch has it; N/A otherwise; skill usage when present', () => {
  const w = world();
  const a = makeRun(w, 'a', { decisions: [] });
  const b = makeRun(w, 'b', { root: w.roots.skill, decisions: [] });
  const mcRow = r => r.rows.find(x => x.measure.includes('Monte Carlo'));
  assert.match(mcRow(compare(a, b, { metrics: ['mc'] })).test, /stage 2 runs only \(stage none\)/);
  for (const run of [a, b]) fs.writeFileSync(path.join(run.paths.runDir, AB.SETUP_FILE), JSON.stringify({ ...recordOf(run), pinned: { ...recordOf(run).pinned, stage: 2 } }));
  assert.match(mcRow(compare(a, b, { metrics: ['mc'] })).test, /pairRuns\) is not on this branch/);
  const iv = (diff, lo, hi) => ({ diff, lo, hi, n: 100 });
  const res = { verdict: 'A better', a: { resampled: { passRate: 0.5, blowRate: 0, medianDaysToPass: 12 } }, b: { resampled: { passRate: 0.3, blowRate: 0.1, medianDaysToPass: 15 } }, diff: { resampled: { passRate: iv(0.2, 0.1, 0.3), blowRate: iv(-0.1, -0.15, -0.05), medianDaysToPass: iv(-3, -5, -1) } } };
  const seen = [];
  const r = compare(a, b, { metrics: ['mc'], deps: { mc: (x, y) => { seen.push(x.runId, y.runId); return res; } } });
  assert.deepStrictEqual(seen, ['a', 'b']);
  const pass = r.rows.find(x => x.measure === 'MC pass within 30 days');
  assert.deepStrictEqual([pass.diff, pass.lo, pass.hi, pass.verdict], [-0.2, -0.3, -0.1, AB.WORSE], 'A minus B turned into B minus A');
  assert.strictEqual(r.rows.find(x => x.measure === 'MC blow rate').lo, 0.05);
  assert.strictEqual(r.result, AB.WORSE);
  assert.match(mcRow(compare(a, b, { metrics: ['mc'], deps: { mc: () => { throw new Error('no account'); } } })).test, /^no account$/);
  // Skill usage: N/A without a reader, descriptive rows with one.
  assert.match(compare(a, b, { metrics: ['skills'] }).rows[0].test, /no skill-usage reader given/);
  const usage = dir => ({ skills: [{ skill: 'cisd', usedRate: dir === a.paths.runDir ? 0.5 : 0.75, correctRate: 0.8, missed: dir === a.paths.runDir ? 4 : 1, used: 2, available: 4, correct: 4, reads: 5 }] });
  const s = compare(a, b, { metrics: ['skills'], deps: { skillUsage: usage } });
  assert.match(s.rows[0].measure, /skill cisd: used \+0\.25, correct 0, missed -3/);
  assert.strictEqual(s.result, AB.NONE);
});

test('the CLI: a table and one line, and exit code 0 even when refused or misused', () => {
  const w = world();
  const [a, b] = scripted(w, { better: true });
  const cli = args => spawnSync(process.execPath, [path.join(REPO, 'scripts', 'ab-compare.js'), ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: w.dir } });
  const out = path.join(w.dir, 'ab.json');
  const ok = cli([a.paths.runHome, b.paths.runHome, '--metric', 'r-decision,process', '--out', out]);
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /\| measure \| n \| A \| B \| B - A \[90%\] \| verdict \| test \|[\s\S]*Result: B better/);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(out, 'utf8')).rows.filter(x => !x.measure.startsWith(' ')).map(x => x.measure.split(' (')[0]), ['R per decision', 'process adherence']);
  const same = cli([a.paths.runHome, a.paths.runDir]);
  assert.strictEqual(same.status, 0);
  assert.match(same.stdout, /refused:\n- the setups are identical/);
  const bad = cli([a.paths.runHome]);
  assert.strictEqual(bad.status, 0);
  assert.match(bad.stderr, /usage: ab-compare.js/);
});

test('scripts/replay.js run records the setup at the run\'s start, the one its look names; a refused run records none', () => {
  const user = tmpDir();
  const run = (start, end, flags = []) => {
    fs.writeFileSync(path.join(user, 'replay.json'), JSON.stringify({
      runId: 'r', workDir: path.join(user, 'replays'), broker: 'replaymock', start, end, premarket: false,
      autotrader: PF.AUTOTRADER, noWeb: true,
    }));
    // The training preflight runs first: the run's 1m bars (--bars) and a 1m data lane (tests/fixtures/preflight.js).
    flags = [...flags, '--bars', `MNQ=${PF.writeMinuteBars(path.join(user, 'MNQ-1m.csv'), start.slice(0, 10))}`];
    fs.mkdirSync(path.join(user, 'live'), { recursive: true });
    fs.writeFileSync(path.join(user, 'live', 'brokers.json'), JSON.stringify({ brokers: { replaymock: { command: [process.execPath, path.join(REPO, 'tests', 'fixtures', 'broker-mcp-server.js')], replay: true, limits: { dailyLoss: 'FAKE_MAX_DAILY', maxOrderSize: 'FAKE_MAX_ORDER', maxPositionSize: 'FAKE_MAX_POSITION' }, journalEnv: 'MOCK_JOURNAL', env: ['MOCK_JOURNAL', 'FAKE_REPLAY_NOW'] } } }));
    return spawnSync(process.execPath, [path.join(REPO, 'scripts', 'replay.js'), 'run', '--config', path.join(user, 'replay.json'), ...flags], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: user, FTH_HOME: path.join(user, 'live'), FAKE_REPLAY_NOW: '2022-03-07T14:30:00Z' }, timeout: 60000 });
  };
  const file = path.join(user, 'replays', 'r', 'replay', 'r', AB.SETUP_FILE);
  run('2024-08-05T14:30:00Z', '2024-08-05T15:00:00Z');
  assert.ok(!fs.existsSync(file), 'refused by the gate: nothing recorded');
  run('2024-08-05T14:30:00Z', '2024-08-05T15:00:00Z', ['--validate']);
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  const [look] = fs.readFileSync(path.join(user, '.futures-trading-harness', 'learning', 'looks.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepStrictEqual([rec.runId, rec.setup, rec.fixed, rec.arm, rec.pinned.index], ['r', look.config, look.setup, look.arm, 'without']);
  // A resume (the same run again) never rewrites it: it notes the code it resumed on.
  run('2024-08-05T14:30:00Z', '2024-08-05T15:00:00Z', ['--validate']);
  const again = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual([again.setup, again.resumes.length, again.resumes[0].code === rec.code, again.codeChanged], [rec.setup, 1, true, false]);
});
