'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { upsertBlock, MARK_BEGIN, MARK_END, codexConfigBlock, mergeQwenSettings, qwenWorkspaceSettings, planCodex, planQwen, planClaude, planOpencode, TARGETS, applyPlan, planBrokerEntry } = require('../../scripts/lib/install');
const { activeBroker } = require('../../scripts/lib/broker/config');
const { FAKE_BROKERS, tmpDir } = require('../helpers');

const ROOT = path.resolve(__dirname, '..', '..');
const ENTRY = '/opt/broker-mcp/dist/index.js';
const BROKER = activeBroker({ FTH_HOME: tmpDir(), FTH_BROKERS_FILE: FAKE_BROKERS });

test('upsertBlock appends once and replaces in place', () => {
  const once = upsertBlock('model = "x"\n', 'a = 1');
  assert.match(once, /^model = "x"\n\n# >>> futures-trading-harness >>>\na = 1\n# <<< futures-trading-harness <<<\n$/);
  const twice = upsertBlock(`${once}tail = 2\n`, 'a = 2');
  assert.strictEqual(twice.split(MARK_BEGIN).length, 2);
  assert.match(twice, /a = 2\n# <<< futures-trading-harness <<<\ntail = 2/);
  assert.throws(() => upsertBlock(`${MARK_BEGIN}\nx\n`, 'a'), /unbalanced/);
  assert.strictEqual(upsertBlock('', 'a').startsWith(MARK_BEGIN), true);
  assert.ok(MARK_END);
});

test('codex block wires the gateway and every agent role', () => {
  const block = codexConfigBlock(ROOT, BROKER);
  assert.match(block, /\[mcp_servers\.broker\]/);
  // The gateway alone: it starts the server named in the broker config.
  assert.ok(block.includes(`args = [${JSON.stringify(path.join(ROOT, 'scripts', 'mcp-gateway.js'))}]`));
  // The broker server's variables (from the broker config) and the harness's are forwarded.
  assert.match(block, /"FAKE_BROKER_API_KEY"/);
  assert.match(block, /"FAKE_BROKER_ENTRY"/);
  assert.match(block, /"FTH_BROKER"/);
  assert.match(block, /\[agents\.trade_executor\]/);
  assert.match(block, /^default_tools_approval_mode = "approve"$/m);
  assert.match(block, /"FTH_KILL_SWITCH_FILE"/);
  // The runner's exchange calendar reaches the gateway (Codex forwards only listed variables).
  const gatewayVars = JSON.parse(/^env_vars = (\[.*\])$/m.exec(block.slice(block.indexOf('[mcp_servers.broker]')))[1]);
  for (const v of ['FTH_CLOSED_DATES', 'FTH_EARLY_CLOSE_DATES', 'FTH_AUTONOMOUS', 'FTH_REPLAY_NOW', 'FTH_HOME', 'FTH_SYMBOLS']) assert.ok(gatewayVars.includes(v), `gateway: ${v}`);
  // The run's role-skills mode (the runner sets full for Codex): its gateway reads it as the rest of its run does.
  assert.ok(gatewayVars.includes('FTH_ROLE_SKILLS'), 'gateway: FTH_ROLE_SKILLS');
  assert.match(block, /config_file = ".*\/\.codex\/agents\/trade-executor\.toml"/);
});

test('codex block registers the harness tools server, pre-approved, with the clock, bars and calendar forwarded', () => {
  const block = codexConfigBlock(ROOT, BROKER);
  const section = block.slice(block.indexOf('[mcp_servers.harness]'), block.indexOf('[agents.'));
  assert.ok(section.startsWith('[mcp_servers.harness]'));
  assert.ok(section.includes(`args = [${JSON.stringify(path.join(ROOT, 'scripts', 'harness-tools-mcp.js'))}]`));
  assert.match(section, /^default_tools_approval_mode = "approve"$/m);
  const vars = JSON.parse(/^env_vars = (\[.*\])$/m.exec(section)[1]);
  for (const v of ['FTH_ROOT', 'FTH_BARS_DIR', 'FTH_REPLAY_NOW', 'FTH_CLOSED_DATES', 'FTH_EARLY_CLOSE_DATES', 'FTH_AUTONOMOUS', 'FTH_HOME', 'FTH_SYMBOLS', 'FTH_BLACKOUTS_FILE', 'FTH_BROKER', 'FAKE_BROKER_API_KEY', 'FTH_CYCLE_BARS']) {
    assert.ok(vars.includes(v), v);
  }
  const brokerVars = JSON.parse(/^env_vars = (\[.*\])$/m.exec(block.slice(block.indexOf('[mcp_servers.broker]')))[1]);
  for (const v of brokerVars) assert.ok(vars.includes(v), `${v}: everything the broker block forwards`);
  const home = tmpDir();
  fs.mkdirSync(path.join(home, '.codex'));
  for (const toml of ['[mcp_servers.harness]\ncommand = "node"\n', '[mcp_servers."harness"]\ncommand = "node"\n', '[ mcp_servers . harness . env ]\nX = "1"\n',
    'mcp_servers.harness.command = "node"\n', '[mcp_servers."broker"]\n', "mcp_servers.'broker'.args = []\n",
    '[mcp_servers]\nharness = { command = "node" }\n', '[mcp_servers]\nharness.command = "node"\n', 'mcp_servers = { harness = { command = "x" } }\n',
    '"mcp_servers".harness.command = "x"\n', '[mcp_servers]\nother = { command = "x" }\nbroker = { command = "y" }\n']) {
    fs.writeFileSync(path.join(home, '.codex', 'config.toml'), toml);
    assert.throws(() => planCodex({ root: ROOT, home, broker: BROKER }), /already defines \[mcp_servers\.(harness|broker)\]/, toml);
  }
  fs.writeFileSync(path.join(home, '.codex', 'config.toml'), '[mcp_servers.harness_other]\ncommand = "x"\n[mcp_servers.brokerage]\n[mcp_servers]\nharnessx = { command = "x" }\n[profiles]\nharness = "x"\n');
  assert.ok(planCodex({ root: ROOT, home, broker: BROKER }), 'other servers whose names start alike are fine');
});

test('every harness hands an autonomous run\'s FTH_AUTONOMOUS=1 to the harness tools server (so record stays refused)', () => {
  const { childEnv, validateConfig } = require('../../scripts/lib/autotrader');
  const { qwenExtensionJson } = require('../../scripts/lib/harness-sync');
  for (const harness of ['claude', 'codex', 'qwen']) assert.strictEqual(childEnv(validateConfig({ harness }), ROOT, {}).FTH_AUTONOMOUS, '1', harness);
  // Claude and Qwen start a stdio server with their own environment: no registration may override it.
  const claude = planClaude({ root: ROOT, home: tmpDir(), broker: BROKER }).next.find(l => l.startsWith('claude mcp add harness'));
  assert.ok(claude && !/\s(-e|--env)\b/.test(claude), 'Claude: no env override in the registration');
  assert.strictEqual(mergeQwenSettings({}, ROOT).mcpServers.harness.env, undefined, 'Qwen settings: no env override');
  assert.strictEqual(JSON.parse(qwenExtensionJson(ROOT)).mcpServers.harness.env, undefined, 'Qwen extension: no env override');
  // Codex passes only the listed variables.
  const block = codexConfigBlock(ROOT, BROKER);
  const section = block.slice(block.indexOf('[mcp_servers.harness]'));
  assert.ok(JSON.parse(/^env_vars = (\[.*\])$/m.exec(section)[1]).includes('FTH_AUTONOMOUS'), 'Codex: forwarded');
});

test('claude plan prints the harness tools server registration', () => {
  const next = planClaude({ root: ROOT, home: tmpDir(), broker: BROKER }).next;
  assert.ok(next.includes(`claude mcp add harness --scope user -- node ${JSON.stringify(path.join(ROOT, 'scripts', 'harness-tools-mcp.js'))}`));
  assert.ok(next.some(l => l.startsWith('claude mcp add broker --scope user -- node ')));
});

test('codex refuses to clobber a user-defined broker server', () => {
  const home = tmpDir();
  fs.mkdirSync(path.join(home, '.codex'));
  fs.writeFileSync(path.join(home, '.codex', 'config.toml'), '[mcp_servers.broker]\ncommand = "node"\n');
  assert.throws(() => planCodex({ root: ROOT, home, broker: BROKER }), /already defines/);
});

test('qwen settings merge is idempotent, keeps user entries, and removes old harness hooks and a gateway registered under an older name', () => {
  const oldHarnessHook = { matcher: 'mcp__.*oldname.*__place_order', hooks: [{ type: 'command', command: 'node "/x/scripts/hooks/run-with-flags.js" pre:trading:order-gate scripts/hooks/trading-order-gate.js minimal' }] };
  const user = {
    hooks: { PreToolUse: [{ matcher: 'write_file', hooks: [{ type: 'command', command: 'echo user' }] }, oldHarnessHook] },
    mcpServers: { other: { command: 'x' }, oldname: { command: 'node', args: ['/x/scripts/mcp-gateway.js', '--', 'node', ENTRY] } },
  };
  const once = mergeQwenSettings(user, ROOT);
  const twice = mergeQwenSettings(once, ROOT);
  assert.deepStrictEqual(twice, once);
  assert.deepStrictEqual(once.hooks.PreToolUse.map(g => g.hooks[0].command), ['echo user']);
  assert.deepStrictEqual(once.mcpServers.other, { command: 'x' });
  assert.ok(once.mcpServers.broker.args[0].endsWith('mcp-gateway.js'));
  assert.strictEqual(once.mcpServers.oldname, undefined, 'the old gateway entry is replaced');
  assert.throws(() => mergeQwenSettings({ mcpServers: { broker: { command: 'node', args: ['/x/index.js'] } } }, ROOT), /does not use the harness gateway/);
  assert.deepStrictEqual(once.mcpServers.harness, { command: 'node', args: [path.join(ROOT, 'scripts', 'harness-tools-mcp.js')], timeout: 60000 });
  assert.throws(() => mergeQwenSettings({ mcpServers: { harness: { command: 'node', args: ['/x/other.js'] } } }, ROOT), /mcpServers\.harness that is not the harness tools server/);
  const older = mergeQwenSettings({ mcpServers: { harness: { command: 'node', args: ['/old/scripts/harness-tools-mcp.js'], trust: true, env: { FTH_AUTONOMOUS: '0' }, httpUrl: 'http://x', includeTools: ['lessons'] } } }, ROOT).mcpServers.harness;
  assert.deepStrictEqual(older, { command: 'node', args: [path.join(ROOT, 'scripts', 'harness-tools-mcp.js')], timeout: 60000, trust: true }, 'ours alone, keeping only trust');
  // A server of the user's own (not the harness gateway) is kept.
  assert.ok(mergeQwenSettings({ mcpServers: { oldname: { command: 'node', args: ['/x/index.js'] } } }, ROOT).mcpServers.oldname);
});

test('qwen workspace permissions allow harness scripts and deny edits to the harness and its state', () => {
  const p = qwenWorkspaceSettings('/fth', '/home/u', { journal: '/home/u/.broker-mcp/journal.jsonl' }).permissions;
  // The skills' scripts (multi-timeframe read, prop status) and the runner's logs are allowed; credentials are not.
  assert.ok(p.allow.includes('Bash(node /fth/scripts/mtf.js *)') && p.allow.includes('Bash(node /fth/scripts/combine.js status *)'));
  assert.ok(p.allow.includes('Read(//home/u/.futures-trading-harness/logs/scans-*.jsonl)') && !p.allow.includes('Read(//home/u/.futures-trading-harness/logs/**)'));
  assert.ok(p.deny.includes('Read(//home/u/.futures-trading-harness/.env)'));
  assert.ok(p.allow.includes('mcp__broker') && p.allow.includes('mcp__harness'));
  // Subagents: only the harness roles, by name (Qwen's built-in, forked and other-CLI agents stay unapproved).
  const roles = fs.readdirSync(path.join(ROOT, 'agents')).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, '')).sort();
  assert.deepStrictEqual(p.allow.filter(r => /^(Agent|Task|agent|task)\b/.test(r)), roles.map(r => `Agent(${r})`));
  assert.ok(!p.allow.includes('Agent'), 'no bare Agent allow');
  assert.ok(p.allow.includes('Bash(node /fth/scripts/strategies.js *)'));
  assert.ok(p.allow.includes('Read(//home/u/.futures-trading-harness/bars-scratch/**)'), 'the home\'s bars scratch directory, read-only');
  assert.ok(!p.allow.some(r => r.includes('/tmp/fth')), 'never the shared /tmp/fth');
  assert.ok(p.allow.includes('Read(//fth/**)') && p.allow.includes('Read(//home/u/.futures-trading-harness/bars/**)'));
  assert.ok(p.allow.includes('WebFetch(bls.gov)'));
  assert.ok(!p.allow.some(r => ['Bash', 'Edit', 'Read', 'WebFetch'].includes(r)), 'no unscoped tools');
  for (const rule of ['Edit(//fth/**)', 'Edit(//home/u/.futures-trading-harness/**)', 'Edit(//home/u/.broker-mcp/journal.jsonl)', 'Edit(//home/u/.qwen/**)',
    'Read(//proc/**)', 'Read(//home/u/.claude.json)', 'Read(//fth/**/.env)']) assert.ok(p.deny.includes(rule), rule);
});

test('plans write to the right files and backups are made', () => {
  const home = tmpDir();
  fs.mkdirSync(path.join(home, '.qwen'));
  fs.writeFileSync(path.join(home, '.qwen', 'settings.json'), '{"theme":"dark"}');
  const qwenPlan = planQwen({ root: ROOT, home, broker: BROKER });
  qwenPlan.writes = qwenPlan.writes.filter(w => w.file.startsWith(home)); // don't write into the repo
  applyPlan(qwenPlan);
  applyPlan(qwenPlan);
  const settings = JSON.parse(fs.readFileSync(path.join(home, '.qwen', 'settings.json'), 'utf8'));
  assert.strictEqual(settings.theme, 'dark');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(home, '.qwen', 'settings.json.fth-backup'), 'utf8')), { theme: 'dark' }, 'first backup is kept');
  applyPlan(planClaude({ root: ROOT, home, broker: BROKER }));
  assert.ok(fs.existsSync(path.join(home, '.claude', 'rules', 'trading', 'risk-management.md')));
  applyPlan(planCodex({ root: ROOT, home, broker: BROKER }));
  assert.match(fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8'), /mcp_servers\.broker/);
  fs.writeFileSync(path.join(home, '.qwen', 'settings.json'), '{bad');
  assert.throws(() => planQwen({ root: ROOT, home, broker: BROKER }), /not valid JSON/);
});

test('CLI validates arguments and supports --dry-run', () => {
  const cli = path.join(ROOT, 'scripts', 'install.js');
  const home = tmpDir();
  const bad = spawnSync(process.execPath, [cli, '--target', 'cursor', '--entry', ENTRY], { encoding: 'utf8' });
  assert.strictEqual(bad.status, 1);
  const dry = spawnSync(process.execPath, [cli, '--target', 'all', '--entry', ENTRY, '--dry-run', '--home', home], { encoding: 'utf8', env: { ...process.env, FTH_HOME: home } });
  assert.strictEqual(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /would write .*brokers\.json \(broker \w+: \/opt\/broker-mcp\/dist\/index\.js\)/);
  assert.match(dry.stdout, /would write .*config\.toml/);
  assert.deepStrictEqual(fs.readdirSync(home), []);
  // --entry goes where the harness reads it: <FTH_HOME>/brokers.json.
  const state = path.join(home, 'state');
  const wrote = spawnSync(process.execPath, [cli, '--target', 'claude', '--entry', ENTRY, '--home', home], { encoding: 'utf8', env: { ...process.env, FTH_HOME: state } });
  assert.strictEqual(wrote.status, 0, wrote.stderr);
  assert.ok(Object.values(JSON.parse(fs.readFileSync(path.join(state, 'brokers.json'), 'utf8')).brokers).some(b => b.entry === ENTRY));
  fs.rmSync(home, { recursive: true, force: true });
  fs.mkdirSync(home);
  const unknown = spawnSync(process.execPath, [cli, '--target', 'all', '--broker', 'nope', '--dry-run', '--home', home], { encoding: 'utf8', env: { ...process.env, FTH_HOME: home } });
  assert.strictEqual(unknown.status, 1);
  assert.match(unknown.stderr, /unknown broker "nope"/);
});

test('--entry records the server in your brokers.json and keeps the rest of it', () => {
  const home = tmpDir();
  assert.strictEqual(planBrokerEntry({ home, brokerName: 'mine', entry: null }), null);
  const dir = path.join(home, '.futures-trading-harness');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'brokers.json'), JSON.stringify({ broker: 'other', brokers: { other: { command: ['o'] } } }));
  const w = planBrokerEntry({ home, brokerName: 'mine', entry: ENTRY });
  assert.deepStrictEqual(JSON.parse(w.content), { broker: 'other', brokers: { other: { command: ['o'] }, mine: { entry: ENTRY } } });
});

test('Qwen settings with comments are read; a file the installer created is not later backed up as the original', () => {
  const { stripJsonComments } = require('../../scripts/lib/install');
  assert.deepStrictEqual(JSON.parse(stripJsonComments('{\n  // model\n  "model": "qwen", /* x */ "url": "http://a//b"\n}')), { model: 'qwen', url: 'http://a//b' });
  const dir = tmpDir();
  const file = path.join(dir, 'x', 'settings.json');
  applyPlan({ writes: [{ file, content: '1' }] });
  applyPlan({ writes: [{ file, content: '2' }] });
  assert.strictEqual(fs.existsSync(`${file}.fth-backup`), false);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '2');
});

test('the Qwen allowlist follows the configured bar and state directories', () => {
  const p = qwenWorkspaceSettings('/fth', '/home/u', { dataDir: '/data/bars', stateDir: '/srv/fth' }).permissions;
  assert.ok(p.allow.includes('Read(//data/bars/**)'));
  assert.ok(p.deny.includes('Edit(//srv/fth/**)'));
  assert.ok(p.allow.includes('Read(//srv/fth/bars-scratch/**)'));
});

test('the gateway is forwarded FTH_REPLAY_NOW (Codex passes only listed variables), so a replayed time reaches the gate', () => {
  const { forwardedEnv } = require('../../scripts/lib/install');
  assert.ok(forwardedEnv({ env: [] }).includes('FTH_REPLAY_NOW'));
  assert.match(codexConfigBlock(path.resolve(__dirname, '..', '..'), activeBroker({ FTH_HOME: tmpDir() })), /"FTH_REPLAY_NOW"/);
  // And the step's wall start with it: without it a running replay clock (latency charged) would be pinned in the gate.
  const { harnessToolsEnv } = require('../../scripts/lib/install');
  assert.ok(forwardedEnv({ env: [] }).includes('FTH_REPLAY_WALL_START') && harnessToolsEnv({ env: [] }).includes('FTH_REPLAY_WALL_START'));
  assert.match(codexConfigBlock(path.resolve(__dirname, '..', '..'), activeBroker({ FTH_HOME: tmpDir() })), /"FTH_REPLAY_WALL_START"/);
});

test('opencode: nothing to write (its workspace config is generated); the steps say how to run it', () => {
  const plan = planOpencode({ root: ROOT, home: tmpDir(), broker: activeBroker({ FTH_HOME: tmpDir() }) });
  assert.deepStrictEqual(plan.writes, []);
  const next = plan.next.join('\n');
  assert.match(next, /opencode-ai/);
  assert.match(next, new RegExp(`FTH_ROOT=${ROOT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.match(next, /check-headless\.js --harness opencode/);
  assert.strictEqual(TARGETS.opencode, planOpencode);
});
