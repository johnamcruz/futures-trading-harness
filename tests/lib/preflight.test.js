'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const P = require('../../scripts/lib/preflight');
const { tmpDir, homeBrokers } = require('../helpers');
const prop = require('../../scripts/lib/trading/prop-state');

const ROOT = path.resolve(__dirname, '..', '..');
const NOW = new Date('2026-10-07T14:00:00Z'); // Wednesday 10:00 ET: market open
const LIVE = { name: 'live', allowedAccountsEnv: 'LIVE_ALLOWED', apiUrlEnv: 'LIVE_API_URL', env: ['LIVE_ALLOWED', 'LIVE_API_URL'], paperEnv: { LIVE_TRADING: 'false' } };
const RAW = { harness: 'custom', command: ['agent', '{prompt}'], symbols: ['MNQ'], account: '7', paper: false, timeframe: 3 };
const PROFILE = { name: 'p100', starting_balance: 100000, max_loss: 3000, profit_target: 6000 };
const status = (results, check) => (results.find(x => x.check === check) || {}).status;

test('preflight config: valid, eodAt and sessions, a live run names its account; an invalid config fails', () => {
  const ok = P.configChecks(RAW);
  assert.deepStrictEqual(ok.results.map(x => x.status), ['ok', 'ok']);
  assert.match(ok.results[1].detail, /end of day 15:50@America\/New_York/);
  assert.strictEqual(status(P.configChecks({ ...RAW, account: '' }).results, 'account'), 'fail');
  assert.strictEqual(P.configChecks({ ...RAW, account: '', paper: true }).results.length, 2);
  const bad = P.configChecks({ ...RAW, eodAt: '' });
  assert.strictEqual(bad.cfg, null);
  assert.match(bad.results[0].detail, /eodAt: required/);
  assert.match(P.configChecks({ ...RAW, sessions: ['09:30-16:30@America/New_York'] }).results[0].detail, /sessions/);
});

test('preflight config: a declared adapter runs live only validated and current; pending, failed, stale or unreadable is refused', () => {
  const A = require('../../scripts/lib/learning/adapter');
  const H = { skills: '1'.repeat(64), prompt: '2'.repeat(64), code: '3'.repeat(64) };
  const sealed = status => A.sealValidation({
    kind: 'stage-1-exit-test', window: 'practice-validate', status, runs: ['a', 'b'], result: { exitTest: [{ test: 't', status: 'PASS' }], why: 'x' },
    evidence: { base: { runId: 'a', dir: '/no/such/run/a', setup: 'e'.repeat(64) }, adapted: { runId: 'b', dir: '/no/such/run/b', setup: 'f'.repeat(64) } },
  });
  const manifest = status => ({
    v: 1, name: 'm1', base: { model: 'the-base', folder: 'base-folder' }, harness: { commit: 'c'.repeat(40), ...H }, dataset: { fingerprint: 'd'.repeat(64) },
    training: { step: 1, method: 'lora', seed: 1, settings: { iters: 600 } },
    validation: status === 'pending' ? { kind: 'stage-1-exit-test', window: 'practice-validate', status } : sealed(status),
  });
  const read = (m, now = H) => ({ adapterManifest: () => m, adapterSpec: () => { throw new Error('none'); }, harnessDigests: () => now });
  const raw = { ...RAW, adapter: '/models/m1/manifest.json' };
  const one = (m, now) => P.configChecks(raw, { read: read(m, now) }).results.find(x => x.check === 'adapter');
  assert.strictEqual(one(manifest('passed')).status, 'ok');
  assert.strictEqual(one(manifest('pending')).status, 'fail', 'pending: only its practice-validate evaluation');
  assert.match(one(manifest('pending')).detail, /not validated yet/);
  assert.strictEqual(one(manifest('failed')).status, 'fail');
  assert.strictEqual(one(manifest('passed'), { ...H, skills: '9'.repeat(64) }).status, 'fail', 'stale');
  assert.strictEqual(one(manifest('passed'), { ...H, code: '9'.repeat(64) }).status, 'fail', 'stale code');
  // A passed written by hand (no evidence, or its hash not its record's) is refused live.
  const hand = { ...manifest('passed'), validation: { kind: 'stage-1-exit-test', window: 'practice-validate', status: 'passed', runs: ['a', 'b'], result: { why: 'x' } } };
  assert.match(one(hand).detail, /not backed by its evidence/);
  assert.strictEqual(one({ ...manifest('passed'), validation: { ...sealed('failed'), status: 'passed' } }).status, 'fail');
  assert.strictEqual(P.configChecks(raw, { read: { adapterManifest: () => { throw new Error('missing'); } } }).results.find(x => x.check === 'adapter').status, 'fail');
  // The default readers: the manifest from disk.
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'm.json'), JSON.stringify(manifest('pending')));
  assert.strictEqual(P.configChecks({ ...RAW, paper: true, adapter: path.join(dir, 'm.json') }).results.find(x => x.check === 'adapter').status, 'fail');
  // None declared: no adapter line.
  assert.strictEqual(P.configChecks(RAW).results.find(x => x.check === 'adapter'), undefined);
});

test('preflight allow-list: live needs the account on the list; paper and a replay broker do not', () => {
  const cfg = P.configChecks(RAW).cfg;
  assert.strictEqual(P.allowListChecks(cfg, LIVE, { LIVE_ALLOWED: '7' })[0].status, 'ok');
  assert.match(P.allowListChecks(cfg, LIVE, {})[0].detail, /LIVE_ALLOWED is empty/);
  assert.match(P.allowListChecks(cfg, LIVE, { LIVE_ALLOWED: '8' })[0].detail, /account 7 is not in LIVE_ALLOWED/);
  assert.match(P.allowListChecks(cfg, { name: 'x' }, {})[0].detail, /allowedAccountsEnv/);
  assert.strictEqual(P.allowListChecks({ ...cfg, paper: true }, LIVE, {})[0].status, 'ok');
  assert.strictEqual(P.allowListChecks(cfg, { ...LIVE, replay: true }, {})[0].status, 'ok');
});

test('preflight harness: the CLI command resolves on PATH; its version is a warning only; no model is probed', () => {
  const cfg = P.configChecks(RAW).cfg;
  const dir = tmpDir();
  const bin = path.join(dir, 'agent');
  fs.writeFileSync(bin, '#!/bin/sh\necho agent 1.2\n', { mode: 0o755 });
  assert.strictEqual(P.resolveCommand('agent', { PATH: dir }), bin);
  assert.strictEqual(P.resolveCommand('agent', { PATH: tmpDir() }), null);
  assert.strictEqual(P.resolveCommand(bin, {}), bin);
  const r = P.harnessChecks(cfg, ROOT, { PATH: dir }, { version: () => ({ ok: true, text: 'agent 1.2' }) });
  assert.deepStrictEqual(r.map(x => [x.check, x.status]), [['harness command', 'ok'], ['harness version', 'ok']]);
  assert.strictEqual(P.harnessChecks(cfg, ROOT, { PATH: dir }, { version: () => ({ ok: false, text: 'exit 2' }) })[1].status, 'warn');
  const missing = P.harnessChecks(cfg, ROOT, { PATH: tmpDir() }, { version: () => assert.fail('not run when missing') });
  assert.deepStrictEqual(missing.map(x => x.status), ['fail']);
  assert.match(missing[0].detail, /agent \(harness "custom"\) is not on PATH/);
  // A named harness: its own CLI.
  const qwen = P.configChecks({ ...RAW, harness: 'qwen', command: null }).cfg;
  assert.match(P.harnessChecks(qwen, ROOT, { PATH: tmpDir() })[0].detail, /^qwen /);
});

test('preflight server: a live run needs a server that trades the account it lists; the clock agrees; a replay broker\'s server says replay', () => {
  const cfg = P.configChecks(RAW).cfg;
  const config = { tradingEnabled: true, allowedAccountIds: [7], serverTime: NOW.toISOString() };
  const run = (over = {}, env = { LIVE_ALLOWED: '7' }, broker = LIVE, c = cfg) => P.serverChecks({ cfg: c, broker, config: { ...config, ...over }, env, now: NOW });
  assert.deepStrictEqual(run().map(x => x.status), ['ok', 'ok']);
  assert.match(run({ tradingEnabled: false })[0].detail, /trading disabled/);
  assert.match(run({ allowedAccountIds: 'any' })[0].detail, /allows any account/);
  assert.match(run({}, {})[0].detail, /LIVE_ALLOWED is empty/);
  assert.strictEqual(run({ serverTime: new Date(NOW.getTime() + 6 * 60000).toISOString() })[1].status, 'fail');
  assert.strictEqual(run({ serverTime: undefined })[1].status, 'fail');
  assert.strictEqual(run({ tradingEnabled: false }, {}, LIVE, { ...cfg, paper: true })[0].status, 'ok', 'paper');
  const replay = run({ replay: true, allowedAccountIds: [] }, {}, { ...LIVE, replay: true });
  assert.deepStrictEqual(replay.map(x => x.status), ['ok', 'ok']);
  const fake = run({}, {}, { ...LIVE, replay: true });
  assert.ok(fake.some(x => x.check === 'replay server' && x.status === 'fail'));
});

test('preflight account: exists, can trade, balance read, and within the prop profile\'s size', () => {
  const cfg = P.configChecks(RAW).cfg;
  const acct = over => [{ id: 7, name: 'A', balance: 100250, canTrade: true, mcpTradingAllowed: true, ...over }];
  const ok = P.accountChecks({ cfg, accounts: acct(), profiles: [PROFILE] });
  assert.deepStrictEqual(ok.map(x => x.status), ['ok', 'ok', 'ok', 'ok']);
  assert.match(P.accountChecks({ cfg, accounts: [{ id: 8 }], profiles: [] })[0].detail, /account 7 is not among the broker's accounts \(8\)/);
  // Ids match as the gate matches them: "007" is account 7, and a non-id matches nothing.
  assert.strictEqual(P.accountChecks({ cfg: { ...cfg, account: '007' }, accounts: acct(), profiles: [] })[0].status, 'ok');
  assert.strictEqual(P.accountChecks({ cfg, accounts: acct({ id: '0007' }), profiles: [] })[0].status, 'ok');
  assert.strictEqual(P.accountChecks({ cfg: { ...cfg, account: '7x' }, accounts: acct(), profiles: [] })[0].status, 'fail');
  assert.strictEqual(P.accountChecks({ cfg, accounts: null, profiles: [] })[0].status, 'fail');
  assert.strictEqual(status(P.accountChecks({ cfg, accounts: acct({ canTrade: false }), profiles: [] }), 'account can trade'), 'fail');
  assert.strictEqual(status(P.accountChecks({ cfg: { ...cfg, paper: true }, accounts: acct({ canTrade: false }), profiles: [] }), 'account can trade'), 'ok');
  assert.strictEqual(status(P.accountChecks({ cfg, accounts: acct({ balance: 'n/a' }), profiles: [] }), 'balance'), 'fail');
  for (const balance of [50000, 97000, 106000, 150000]) {
    const r = P.accountChecks({ cfg, accounts: acct({ balance }), profiles: [PROFILE] });
    assert.strictEqual(status(r, 'account size (p100)'), 'fail', String(balance));
  }
  assert.strictEqual(P.accountChecks({ cfg: { ...cfg, account: '' }, accounts: acct(), profiles: [] })[0].status, 'fail');
  assert.strictEqual(P.accountChecks({ cfg: { ...cfg, account: '', paper: true }, accounts: acct(), profiles: [] })[0].status, 'warn');
});

test('preflight prop: every profile a policy strategy trades has its attempt started', () => {
  const home = tmpDir();
  assert.match(P.propChecks({ profiles: [PROFILE], home })[0].detail, /combine\.js start --account p100/);
  assert.match(P.propChecks({ profiles: [PROFILE], home })[0].detail, /refuses the entries its policy strategies size/);
  prop.startAttempt(home, PROFILE, NOW);
  assert.strictEqual(P.propChecks({ profiles: [PROFILE], home })[0].status, 'ok');
  assert.deepStrictEqual(P.propChecks({ profiles: [], home }), []);
});

test('preflight prop account: a run on an account marked as a prop account needs its profile\'s attempt; unmarked brokers add no row; a malformed marker fails', () => {
  const home = tmpDir();
  const accounts = [{ ...PROFILE, valid: true }];
  const cfg = { account: '7', paper: false };
  const at = (propAccounts, c = cfg) => P.propAccountChecks({ cfg: c, broker: { ...LIVE, ...(propAccounts === undefined ? {} : { propAccounts }) }, accounts, home });
  assert.deepStrictEqual(at(undefined), [], 'no marker: no row, as before');
  assert.deepStrictEqual(at({}), []);
  assert.deepStrictEqual([at({ 9: 'p100' })[0].status, at({ 9: 'p100' })[0].detail], ['ok', 'account 7 is not marked as a prop account']);
  const none = at({ '007': 'p100' })[0];
  assert.deepStrictEqual([none.check, none.status], ['prop account', 'fail']);
  assert.match(none.detail, /no p100 attempt is running.*combine\.js start --account p100; the gate refuses every entry on it until then/);
  assert.strictEqual(at({ 7: 'p100' }, { ...cfg, paper: true })[0].status, 'warn', 'a paper run enters nothing anyway');
  assert.strictEqual(at({ 7: 'p999' })[0].status, 'fail', 'a profile that is not one');
  const bad = at({ 7: 'p100', 8: 'p100' })[0];
  assert.deepStrictEqual([bad.status, /under one profile.*refuses every entry until it is fixed/.test(bad.detail)], ['fail', true]);
  prop.startAttempt(home, PROFILE, NOW);
  assert.deepStrictEqual(at({ 7: 'p100' }), [{ check: 'prop account', status: 'ok', detail: 'account 7 is a p100 prop account, its attempt running' }]);
  // A key the gate never reads: at the top level or in a shadowed home file, a failure for a live run (never a replay
  // broker's) and a warning otherwise; under another broker's entry, a warning in every mode. Each before the rest.
  const found = (kind, fix = 'move it under broker "live" in /x/brokers.json to mark the account') => ({ kind, message: `"propAccounts" found (${kind})`, fix });
  const statuses = (misplaced, c = cfg, b = LIVE) => P.propAccountChecks({ cfg: c, broker: b, accounts, home, misplaced }).map(x => x.status);
  for (const kind of ['top-level', 'shadowed']) {
    assert.deepStrictEqual(statuses([found(kind)]), ['fail'], kind);
    assert.deepStrictEqual(statuses([found(kind)], { ...cfg, paper: true }), ['warn'], kind);
    assert.deepStrictEqual(statuses([found(kind)], cfg, { ...LIVE, replay: true }), ['warn'], kind);
  }
  for (const c of [cfg, { ...cfg, paper: true }]) assert.deepStrictEqual(statuses([found('other-broker', null)], c), ['warn']);
  const rows = P.propAccountChecks({ cfg, broker: LIVE, accounts, home, misplaced: [found('top-level'), found('other-broker', null)] });
  assert.deepStrictEqual(rows.map(x => x.detail), ['"propAccounts" found (top-level); move it under broker "live" in /x/brokers.json to mark the account', '"propAccounts" found (other-broker)'], 'the fix only where it applies');
  assert.deepStrictEqual(statuses([found('top-level')], cfg, { ...LIVE, propAccounts: { 7: 'p100' } }), ['fail', 'ok'], 'with the marked account\'s own row');
});

test('preflight bar fields: an active rules strategy on the runner\'s timeframe needs its field() paths on the broker\'s bars (a warning)', () => {
  const cfg = P.configChecks(RAW).cfg;
  const strat = (over = {}) => ({ name: 's', valid: true, status: 'active', signal: 'rules', timeframe: '3m', rules: { long: ['field("a.b") > 0', { any: ['field(\'c\') < 1', 'close > open'] }], short: ['close < open'] }, ...over });
  assert.deepStrictEqual(P.fieldPaths(strat()), ['a.b', 'c']);
  assert.deepStrictEqual(P.fieldPaths(strat({ rules: { long: ['close > open'] } })), []);
  const bars = [{ t: '1', a: { b: 0.5 } }, { t: '2', c: 0 }];
  assert.deepStrictEqual(P.barFieldChecks({ strategies: [strat()], cfg, barsBySymbol: { MNQ: bars } }).map(x => x.status), ['ok']);
  const missing = P.barFieldChecks({ strategies: [strat()], cfg, barsBySymbol: { MNQ: [{ t: '1', a: { b: null } }] } });
  assert.strictEqual(missing[0].status, 'warn');
  assert.match(missing[0].detail, /carry no a\.b, c/);
  assert.strictEqual(P.barFieldChecks({ strategies: [strat()], cfg, barsBySymbol: { MNQ: 'no contract' } })[0].status, 'warn');
  // Not checked: another timeframe, disabled, invalid, or no field().
  for (const over of [{ timeframe: '1m' }, { status: 'disabled' }, { valid: false }, { rules: { long: ['close > open'] } }]) {
    assert.deepStrictEqual(P.barFieldChecks({ strategies: [strat(over)], cfg, barsBySymbol: { MNQ: [] } }), [], JSON.stringify(over));
  }
});

test('preflight local: market hours (a warning when closed) and the kill switch (a failure when on)', () => {
  assert.deepStrictEqual(P.localChecks({ now: NOW, killSwitchFile: '/x/STOP', exists: () => false }).map(x => x.status), ['ok', 'ok']);
  const sat = P.localChecks({ now: new Date('2026-10-10T15:00:00Z'), killSwitchFile: '/x/STOP', exists: () => true });
  assert.deepStrictEqual(sat.map(x => x.status), ['warn', 'fail']);
});

test('preflight run: every check through fakes, read-only (no order tool is ever called); any failure fails it', async () => {
  const home = tmpDir();
  const env = { PATH: tmpDir(), FTH_HOME: home, FTH_KILL_SWITCH_FILE: path.join(home, 'STOP'), LIVE_ALLOWED: '7', LIVE_API_URL: 'https://api.example.test', FTH_LOCK_DIR: tmpDir(), FTH_TEST_LOCKS: '1' };
  homeBrokers(home, { live: { command: ['live-mcp'], allowedAccountsEnv: 'LIVE_ALLOWED', apiUrlEnv: 'LIVE_API_URL', env: ['LIVE_ALLOWED', 'LIVE_API_URL'] } }, { env });
  const calls = [];
  const mcp = {
    listTools: async () => { throw new Error('down'); },
    call: async name => {
      calls.push(name);
      if (name === 'get_server_config') return { apiUrl: 'https://api.example.test', tradingEnabled: true, allowedAccountIds: [7], serverTime: NOW.toISOString() };
      if (name === 'list_accounts') return [{ id: 7, name: 'A', balance: 50000, canTrade: true, mcpTradingAllowed: true }];
      if (name === 'search_contracts') return [{ id: 'MNQ', name: 'MNQZ6', tickSize: 0.25, tickValue: 0.5, activeContract: true }];
      if (name === 'get_bars') return { bars: [] };
      throw new Error(`unexpected ${name}`);
    },
    close: () => calls.push('close'),
  };
  const { createAdapter } = require('../../scripts/lib/broker/adapter');
  const open = () => ({ mcp, adapter: createAdapter({ mcp, writeMcp: { call: n => assert.fail(`order call ${n}`), close: () => {} } }) });
  const report = await P.runPreflight({ raw: RAW, root: ROOT, env, home, deps: { now: () => NOW, open, resolve: () => '/bin/agent' } });
  assert.strictEqual(report.ok, false);
  // The gamma source row, through the whole preflight: no source here, so it fails loudly.
  assert.strictEqual(status(report.results, 'gamma source'), env.FTH_GAMMA_OPTIONAL === '1' ? 'warn' : 'fail');
  const failed = report.results.filter(x => x.status === 'fail').map(x => x.check);
  assert.ok(failed.includes('broker: tools/list'), failed.join(', '));
  assert.ok(failed.some(c => /^prop attempt/.test(c)), 'the repo\'s policy strategies trade a prop profile, none started here');
  assert.ok(failed.some(c => /^account size/.test(c)), 'a 50k balance is not the profile\'s size');
  assert.strictEqual(status(report.results, 'allow-list'), 'ok');
  assert.strictEqual(status(report.results, 'broker trading'), 'ok');
  assert.strictEqual(status(report.results, 'clock'), 'ok');
  // The runner's lane and each agent role's timeframe are reported (lanes.js).
  assert.strictEqual(status(report.results, 'lane 3m'), 'ok');
  assert.match(report.results.find(x => x.check === 'lane 3m').detail, /^3m bars, trigger bar; strategies: momentum_continuation, trade_lifecycle; policies: prop_portfolio \(from timeframe and trigger\)$/, 'the shipped tree: the trade lifecycle and the setup it cites on the 3m lane');
  assert.strictEqual(status(report.results, 'agent timeframes'), 'ok');
  assert.match(report.results.find(x => x.check === 'agent timeframes').detail, /risk-manager 3m/);
  assert.strictEqual(status(report.results, 'account lock'), 'ok');
  assert.strictEqual(status(report.results, 'prop account'), undefined, 'an unmarked broker adds no row');
  assert.ok(!calls.some(n => /order|close_position|journal_add/.test(n)), calls.join(', '));
  assert.ok(calls.includes('close'), 'the server is closed after');
  assert.match(P.formatReport(report), /FAIL broker: tools\/list[\s\S]*preflight FAILED: \d+ check\(s\)/);
  assert.match(P.formatReport({ ok: true, results: [{ check: 'x', status: 'warn', detail: 'y' }] }), /^warn x: y\npreflight passed/);
  // The account marked as a prop account under a profile with no attempt running: a failure before the session.
  const { loadAccounts } = require('../../scripts/lib/trading/accounts');
  const profile = loadAccounts(ROOT, env).accounts.find(a => a.valid).name;
  homeBrokers(home, { live: { command: ['live-mcp'], allowedAccountsEnv: 'LIVE_ALLOWED', apiUrlEnv: 'LIVE_API_URL', env: ['LIVE_ALLOWED', 'LIVE_API_URL'], propAccounts: { 7: profile } } }, { env });
  const marked = await P.runPreflight({ raw: RAW, root: ROOT, env, home, deps: { now: () => NOW, open, resolve: () => '/bin/agent' } });
  assert.strictEqual(status(marked.results, 'prop account'), 'fail');
  assert.match(marked.results.find(x => x.check === 'prop account').detail, new RegExp(`no ${profile} attempt is running`));
  // Misplaced markers, each found from the local files and named: at the top level and in the home's file while
  // FTH_BROKERS_FILE names another, a live run fails and a paper run warns; under another broker, a warning in every mode.
  const brokersFile = path.join(home, 'brokers.json');
  const shipped = JSON.parse(fs.readFileSync(brokersFile, 'utf8'));
  const liveEntry = { command: ['live-mcp'], allowedAccountsEnv: 'LIVE_ALLOWED', apiUrlEnv: 'LIVE_API_URL', env: ['LIVE_ALLOWED', 'LIVE_API_URL'] };
  const rowsOf = async (raw = RAW, e = env) => (await P.runPreflight({ raw, root: ROOT, env: e, home, deps: { now: () => NOW, open, resolve: () => '/bin/agent' } })).results.filter(x => x.check === 'prop account');
  fs.writeFileSync(brokersFile, JSON.stringify({ ...shipped, propAccounts: { 7: profile }, brokers: { ...shipped.brokers, live: liveEntry } }));
  let rows = await rowsOf();
  assert.deepStrictEqual(rows.map(x => x.status), ['fail']);
  assert.strictEqual(rows[0].detail, `"propAccounts" found at the top level of ${brokersFile}: only the active broker's entry is read ("live"); move it under broker "live" in ${brokersFile} to mark the account`);
  assert.deepStrictEqual((await rowsOf({ ...RAW, paper: true })).map(x => x.status), ['warn']);
  fs.writeFileSync(brokersFile, JSON.stringify({ ...shipped, brokers: { ...shipped.brokers, live: liveEntry, fake: { ...shipped.brokers.fake, propAccounts: { 7: profile } } } }));
  for (const raw of [RAW, { ...RAW, paper: true }]) {
    rows = await rowsOf(raw);
    assert.deepStrictEqual(rows.map(x => x.status), ['warn'], JSON.stringify(raw.paper));
    assert.strictEqual(rows[0].detail, `"propAccounts" found under broker "fake" in ${brokersFile}: not read while "live" is the active broker`);
  }
  const elsewhere = path.join(tmpDir(), 'brokers.json');
  fs.writeFileSync(elsewhere, JSON.stringify({ ...shipped, brokers: { ...shipped.brokers, live: liveEntry } }));
  fs.writeFileSync(brokersFile, JSON.stringify({ ...shipped, brokers: { ...shipped.brokers, live: { ...liveEntry, propAccounts: { 7: profile } } } }));
  rows = await rowsOf(RAW, { ...env, FTH_BROKERS_FILE: elsewhere });
  assert.deepStrictEqual(rows.map(x => x.status), ['fail']);
  assert.strictEqual(rows[0].detail, `"propAccounts" found under broker "live" in ${brokersFile}: not read while FTH_BROKERS_FILE names ${elsewhere} ("live" is the active broker); move it under broker "live" in ${elsewhere} to mark the account`);
  // A replay broker's run under its own file: a warning, with no advice to move the live mark into it.
  fs.writeFileSync(elsewhere, JSON.stringify({ ...shipped, brokers: { ...shipped.brokers, live: { ...liveEntry, replay: true } } }));
  rows = await rowsOf(RAW, { ...env, FTH_BROKERS_FILE: elsewhere });
  assert.deepStrictEqual(rows.map(x => [x.status, x.detail]), [['warn', `"propAccounts" found under broker "live" in ${brokersFile}: not read while FTH_BROKERS_FILE names ${elsewhere} ("live" is the active broker)`]]);
  // A top-level key while a replay broker is active: a warning, with no advice (moving it would mark the replay).
  fs.writeFileSync(brokersFile, JSON.stringify({ ...shipped, brokers: { ...shipped.brokers, live: { ...liveEntry, replay: true } } }));
  fs.writeFileSync(elsewhere, JSON.stringify({ ...shipped, propAccounts: { 7: profile }, brokers: { ...shipped.brokers, live: { ...liveEntry, replay: true } } }));
  rows = await rowsOf(RAW, { ...env, FTH_BROKERS_FILE: elsewhere });
  assert.deepStrictEqual(rows.map(x => [x.status, x.detail]), [['warn', `"propAccounts" found at the top level of ${elsewhere}: only the active broker's entry is read ("live")`]]);
  fs.writeFileSync(brokersFile, JSON.stringify(shipped));
  // A broken config stops before the broker is started.
  const bad = await P.runPreflight({ raw: { ...RAW, eodAt: '' }, root: ROOT, env, home, deps: { open: () => assert.fail('not opened') } });
  assert.deepStrictEqual(bad.results.map(x => x.status), ['fail']);
  // An unknown broker too.
  const unknown = await P.runPreflight({ raw: RAW, root: ROOT, env: { ...env, FTH_BROKER: 'nope' }, home, deps: { open: () => assert.fail('not opened') } });
  assert.match(unknown.results.find(x => x.check === 'broker config').detail, /unknown broker "nope"/);
});

test('preflight opens one read connection behind the translator and no write connection: every order call throws before any server', async () => {
  const opened = [];
  const sent = [];
  const createClient = opts => { opened.push(opts); return { call: async name => { sent.push(name); return []; }, listTools: async () => [], close: () => {} }; };
  const broker = { name: 'live', command: ['live-mcp', '--stdio'] };
  const { adapter } = P.openReadOnly({ broker, root: ROOT, env: {}, createClient });
  assert.strictEqual(opened.length, 1, 'one connection');
  assert.match(opened[0].args.join(' '), /contract-translator\.js --broker live -- live-mcp --stdio/);
  for (const [name, run] of [['cancel_order', () => adapter.cancelOrder(7, 9)], ['modify_order', () => adapter.modifyStop(7, 9, 21480)], ['close_position', () => adapter.closePosition(7, 'MNQ')]]) {
    await assert.rejects(run(), new RegExp(`preflight places no orders \\(${name}\\)`));
  }
  assert.deepStrictEqual(sent, [], 'no order call reached the server');
  await adapter.accountState(7);
  assert.deepStrictEqual(sent.sort(), ['list_open_orders', 'list_open_positions'], 'reads do');
});

test('preflight prop: only the profiles of policy strategies this run trades (not disabled, its timeframe, its symbols\' family)', () => {
  const accounts = [{ name: 'a', valid: true }, { name: 'b', valid: true }, { name: 'c', valid: true }, { name: 'd', valid: false }];
  const pol = over => ({ valid: true, signal: 'policy', status: 'active', timeframe: '1m', instruments: ['MNQ', 'NQ'], account: 'a', ...over });
  const strategies = [pol(), pol({ timeframe: '3m', account: 'b' }), pol({ status: 'disabled', account: 'c' }), pol({ account: 'd' }), pol({ instruments: ['MES'], account: 'c' }),
    { valid: true, signal: 'rules', status: 'active', timeframe: '1m', instruments: ['MNQ'], account: 'c' }];
  const cfg1 = P.configChecks({ ...RAW, timeframe: 1 }).cfg;
  assert.deepStrictEqual(P.propProfiles(strategies, accounts, cfg1).map(a => a.name), ['a']);
  assert.deepStrictEqual(P.propProfiles(strategies, accounts, { ...cfg1, symbols: ['NQ'] }).map(a => a.name), ['a'], 'the family');
  assert.deepStrictEqual(P.propProfiles(strategies, accounts, { ...cfg1, symbols: ['MES'] }).map(a => a.name), ['c']);
  assert.deepStrictEqual(P.propProfiles(strategies, accounts, P.configChecks(RAW).cfg).map(a => a.name), ['b']);
  assert.deepStrictEqual(P.propProfiles([pol({ status: 'paper' })], accounts, cfg1).map(a => a.name), ['a'], 'paper is not disabled');
});

test('preflight account lock: another runner (any harness home) on the account fails; a stale lock warns; paper and a confirmed replay are exempt; read only', async () => {
  const L = require('../../scripts/lib/account-lock');
  const os = require('os');
  const env = { FTH_LOCK_DIR: tmpDir(), FTH_TEST_LOCKS: '1', LIVE_API_URL: 'https://api.example.test' };
  const cfg = { account: '7', paper: false };
  const check = (over = {}) => P.accountLockChecks({ cfg, broker: LIVE, config: { replay: false, apiUrl: 'https://api.example.test' }, env, ...over });
  assert.deepStrictEqual(check().map(x => x.status), ['ok']);
  assert.deepStrictEqual(fs.readdirSync(env.FTH_LOCK_DIR), [], 'reads only');
  const held = L.acquireAccountLock({ env, broker: LIVE, accountId: '7', home: '/homes/a' });
  try {
    // Held by a live runner (this process stands in for it).
    const [res] = check({ status: o => L.lockStatus({ ...o, command: () => 'node /x/scripts/autotrader.js' }) });
    assert.strictEqual(res.status, 'fail');
    assert.match(res.detail, new RegExp(`account 7 on broker "live" is already traded by another runner \\(pid ${process.pid} on host .*, harness home /homes/a, started .*\\): one runner per broker account`));
    for (const [over, why] of [[{ cfg: { ...cfg, paper: true } }, /^paper/], [{ broker: { ...LIVE, replay: true }, config: { replay: true } }, /^replay/]]) {
      const [x] = check(over);
      assert.strictEqual(x.status, 'ok');
      assert.match(x.detail, why);
    }
    assert.strictEqual(check({ broker: { ...LIVE, replay: true }, config: { replay: false, apiUrl: 'https://api.example.test' }, status: o => L.lockStatus({ ...o, command: () => 'autotrader' }) })[0].status, 'fail', 'an unconfirmed replay is live');
  } finally {
    held.release();
  }
  const gone = require('child_process').spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
  fs.writeFileSync(held.file, JSON.stringify({ pid: Number(gone), host: os.hostname(), home: '/homes/old' }));
  const [stale] = check();
  assert.strictEqual(stale.status, 'warn');
  assert.match(stale.detail, /left by pid \d+ \(harness home \/homes\/old\), which is gone: the runner takes it over at start/);
  assert.ok(fs.existsSync(held.file), 'preflight never removes it');
  assert.deepStrictEqual(P.accountLockChecks({ cfg: { account: '', paper: false }, broker: LIVE, config: {}, env }), [], 'no account: the account check fails instead');
  const noApi = P.accountLockChecks({ cfg, broker: LIVE, config: { replay: false }, env });
  assert.deepStrictEqual(noApi.map(x => x.status), ['fail']);
  assert.match(noApi[0].detail, /reports no apiUrl/);
  const noEnv = P.accountLockChecks({ cfg, broker: { name: 'live' }, config: { apiUrl: 'https://api.example.test' }, env });
  assert.deepStrictEqual(noEnv.map(x => x.status), ['fail']);
  assert.match(noEnv[0].detail, /names no apiUrlEnv/);
  // An unreadable lock can't be judged: a failure, as at start.
  fs.writeFileSync(held.file, 'junk');
  const [unreadable] = check();
  assert.strictEqual(unreadable.status, 'fail');
  assert.match(unreadable.detail, /its lock file is unreadable/);
  // The lock directory: an override outside tests, or one that can't be written, fails.
  assert.match(P.accountLockChecks({ cfg, broker: LIVE, config: {}, env: { FTH_LOCK_DIR: env.FTH_LOCK_DIR } })[0].detail, /FTH_LOCK_DIR is set .*for tests only/);
  const unwritable = P.accountLockChecks({ cfg, broker: LIVE, config: {}, env, writable: () => '/x can\'t be written (EACCES)' });
  assert.deepStrictEqual(unwritable.map(x => [x.status, x.detail]), [['fail', 'the account lock directory: /x can\'t be written (EACCES)']]);
  // A run on the same API through another install (its apiUrl key held): a failure.
  fs.rmSync(held.file);
  const api = L.acquireAccountLocks({ env, broker: LIVE, servers: ['cmd:/elsewhere', 'api:https://api.example.test'], accountId: '7' });
  try {
    const [x] = check({ config: { apiUrl: 'https://api.example.test' }, status: o => L.lockStatus({ ...o, command: () => 'autotrader' }) });
    assert.strictEqual(x.status, 'fail');
  } finally {
    api.release();
  }
});

test('preflight states armed entries for every run; on against a live broker, a warning (shown first by runPreflight)', () => {
  const { armedCheck } = require('../../scripts/lib/preflight');
  assert.deepStrictEqual(armedCheck({}, { name: 'b', replay: true }), { check: 'armed entries', status: 'ok', detail: 'armedEntries off (replay broker)' });
  assert.deepStrictEqual(armedCheck({}, { name: 'b' }).detail, 'armedEntries off (live broker)');
  assert.match(armedCheck({ armedEntries: 'shadow' }, { name: 'b' }).detail, /armedEntries shadow, flowConfirm off \(arm B\) \(every step runs; the gateway sends nothing\) \(live broker\)/);
  const on = armedCheck({ armedEntries: 'on' }, { name: 'b' });
  assert.strictEqual(on.status, 'warn');
  assert.match(on.detail, /^ARMED ENTRIES ON with b, not a replay broker, flowConfirm off \(arm B\): the runner will place armed stop-entries \(plain stop orders/);
  assert.match(armedCheck({ armedEntries: 'on', armedFlowConfirm: 'on' }, { name: 'b', replay: true }).detail, /armedEntries on, flowConfirm on \(arm C: nothing arms until the broker describes at-level values\) \(replay broker\)/);
  assert.strictEqual(armedCheck({ armedEntries: 'on' }, { name: 'b', replay: true }).status, 'ok');
});

test('preflight gamma: the session\'s gamma file must be there and complete (every GEX and net delta field, as of the prior close); none fails unless FTH_GAMMA_OPTIONAL=1', async () => {
  const cfg = { symbols: ['MNQ'], closedDates: [] };
  const at = new Date('2026-03-05T15:00:00Z'); // Thursday 10:00 ET
  assert.strictEqual(P.gammaResult({ env: {}, now: at, cfg }).status, 'fail');
  assert.match(P.gammaResult({ env: {}, now: at, cfg }).detail, /no gamma source/);
  assert.strictEqual(P.gammaResult({ env: { FTH_GAMMA_OPTIONAL: '1' }, now: at, cfg }).status, 'warn');
  const dir = tmpDir();
  const inst = { net: -3100, gross: 10000, flip: 21650, callWall: 21900, putWall: 21200, netDelta: 338859, gammaPer1pct: -8987, sameDayStrike: 21500, sameDayShare: 0.15, impliedMove: 187, vannaPer1vol: 4544, charmPerHour: -211, atmIv30d: 16.3 };
  assert.match(P.gammaResult({ env: { FTH_GAMMA_DIR: dir }, now: at, cfg }).detail, /^GAMMA MISSING on 1 session day\(s\): 2026-03-05: no file/);
  fs.writeFileSync(path.join(dir, '2026-03-05.json'), JSON.stringify({ day: '2026-03-05', asOf: '2026-03-04', positioning: 'unsigned-oi', instruments: { NQ: inst } }));
  assert.deepStrictEqual(P.gammaResult({ env: { FTH_GAMMA_DIR: dir }, now: at, cfg }), { check: 'gamma source', status: 'ok', detail: '1/1 session days complete (0 without a stable flip, 0 without a same-day expiry)' });
  // The optional intraday file: one quiet ok row, present or not.
  assert.deepStrictEqual(P.gammaIntradayResult({ env: { FTH_GAMMA_DIR: dir }, now: at, cfg }), { check: 'gamma intraday', status: 'ok', detail: 'not available (optional: the read says the intraday IV change is unknown)' });
  assert.strictEqual(P.gammaIntradayResult({ env: {}, now: at, cfg }).status, 'ok', 'no source at all: still quiet');
  fs.mkdirSync(path.join(dir, 'intraday'));
  fs.writeFileSync(path.join(dir, 'intraday', '2026-03-05.json'), '{}');
  assert.match(P.gammaIntradayResult({ env: { FTH_GAMMA_DIR: dir }, now: at, cfg }).detail, /^a file for 2026-03-05/);
  // Saturday: the next session's file (Monday 03-09), not there: said.
  assert.match(P.gammaResult({ env: { FTH_GAMMA_DIR: dir }, now: new Date('2026-03-07T15:00:00Z'), cfg }).detail, /2026-03-09: no file/);
});
