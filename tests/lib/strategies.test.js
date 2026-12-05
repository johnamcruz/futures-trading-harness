'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { compileRules } = require('../../scripts/lib/trading/rules');
const { loadStrategies, validateStrategy, scan, strategyDirs, checkStrategyForOrder, tradesRoot, rootRefusal, recentSignals } = require('../../scripts/lib/trading/strategies');
const { parseFrontmatter } = require('../../scripts/lib/frontmatter');
const { run } = require('../../scripts/strategies');
const { tmpDir, shippedPolicy, rootWithPolicies, FX_STRATEGIES, FX_GOLDEN } = require('../helpers');

test('the retired list is data (strategies/retired.json), validated at load: a malformed list throws (fails closed)', () => {
  const S = require('../../scripts/lib/trading/strategies');
  const file = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'strategies', 'retired.json'), 'utf8'));
  assert.deepStrictEqual({ ...S.RETIRED }, file);
  assert.ok(Object.isFrozen(S.RETIRED));
  for (const n of ['orb', 'cisd_ote', 'vwap_reclaim', 'crt_1h', 'crt_4h', 'value_area', 'value_area_reentry', 'value_area_breakout', 'prop_flow_1m']) assert.strictEqual(S.RETIRED[n], '2026-10-14', n);
  assert.strictEqual(S.RETIRED.prop_portfolio, undefined, 'prop_portfolio stays');
  for (const bad of [null, [], {}, 'x', { x: 'yesterday' }, { x: 20261014 }, { 'Bad Name': '2026-10-14' }]) assert.throws(() => S.parseRetired(bad), /retired\.json/, JSON.stringify(bad));
  assert.deepStrictEqual({ ...S.parseRetired({ x_y: '2026-10-14' }) }, { x_y: '2026-10-14' });
});

const ROOT = path.resolve(__dirname, '..', '..');
const BODY = '## When to Use\n## How It Works\n## Examples\n';

function writeStrategy(dir, name, fm, body = BODY) {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, name, 'STRATEGY.md'), `---\n${fm}\n---\n${body}`);
}

const VALID = [
  'name: extra', 'description: A user strategy that lives outside the plugin folder for testing.',
  'status: paper', 'instruments: [MES]', 'timeframe: 5m', 'signal: manual', 'risk:', '  stop: manual', '  min_rr: 1.5',
].join('\n');

test('the shipped strategies: prop_portfolio, trade_lifecycle and the setup it cites, valid; an old detector signal is refused with a hint', () => {
  const { strategies, problems } = loadStrategies(ROOT, {});
  assert.deepStrictEqual(problems, []);
  for (const s of strategies) assert.deepStrictEqual(s.errors, [], `${s.name}: ${s.errors.join('; ')}`);
  // Every rules strategy and prop_flow_1m retired on 2026-10-14: the policy strategy, the trade lifecycle (the model
  // composes it: signal: composed) and, since 2026-10-28, momentum_continuation, a rules setup the lifecycle cites.
  assert.deepStrictEqual(strategies.map(s => s.name), ['level_flow', 'momentum_continuation', 'prop_portfolio', 'trade_lifecycle']);
  // Since 2026-12-05, level_flow (disabled until the owner activates it), the playbook setup the lifecycle would cite the same way.
  assert.deepStrictEqual(strategies.filter(x => x.signal === 'rules').map(x => x.name), ['level_flow', 'momentum_continuation']);
  assert.deepStrictEqual(strategies.filter(x => x.signal === 'composed').map(x => x.name), ['trade_lifecycle']);
  const portfolio = strategies.find(s => s.name === 'prop_portfolio');
  assert.strictEqual(portfolio.account, 'topstep_100k');
  // A detector signal that is now rules: the hint never points at a strategy document that is gone.
  for (const signal of ['orb', 'cisd_ote', 'bos']) {
    const retired = validateStrategy({ name: 'x', description: 'x'.repeat(40), status: 'paper', instruments: ['MNQ'], timeframe: '3m', signal, risk: { stop: 'atr:0.5', min_rr: 2 } }, '## When to Use\n## How It Works\n## Examples', 'x');
    assert.ok(retired.some(e => new RegExp(`signal: ${signal} is no longer a code detector; .*the ${signal} strategy was retired`).test(e)), retired.join('; '));
    assert.ok(!retired.some(e => /strategies\/\w+\/STRATEGY\.md/.test(e)), retired.join('; '));
  }
});

test('a policy\'s exit mode: the shipped policy keeps each trade\'s own stop and target; tradeExitPlan merges the policy\'s exit with its component\'s', () => {
  const { exitPlan, tradeExitPlan } = require('../../scripts/lib/trading/strategies');
  const portfolio = loadStrategies(ROOT, {}).strategies.find(s => s.name === 'prop_portfolio');
  assert.ok(['target', 'target_then_trail'].includes(portfolio.exit.mode), 'never the tight R trail by default');
  // The shipped exit sets no target of its own (the compose record's bracket is it) and no trail before the target.
  const shipped = tradeExitPlan(portfolio);
  assert.deepStrictEqual([shipped.targetR, shipped.target, shipped.trailActivateR, shipped.maxBars], [null, null, null, null]);
  assert.strictEqual(exitPlan(portfolio).targetR, null, 'its own plan sets no min_rr target either');
  if (portfolio.exit.mode === 'target_then_trail') assert.ok(shipped.afterTarget && shipped.afterTarget.lockGivebackR > 0 && shipped.afterTarget.trailR > 0);
  // Mode target_then_trail: the component's own target, trailed past (afterTarget), its keys in that mode only.
  const after = { mode: 'target_then_trail', lock_giveback_r: 0.5, trail_by: 'structure', trail_r: 1, swing_tf: '15m' };
  assert.deepStrictEqual(tradeExitPlan({ risk: { stop: 'strategy', min_rr: 2 }, exit: after }, { risk: { min_rr: 2 }, exit: { target_r: 3 } }),
    { ...exitPlan({ risk: { min_rr: 2 }, exit: { target_r: 3 } }), afterTarget: { lockGivebackR: 0.5, trailBy: 'structure', trailR: 1, swingMinutes: 15 } });
  const component = { risk: { min_rr: 2 }, exit: { target_r: 3, max_bars: 5 } };
  const policy = exit => ({ risk: { stop: 'strategy', min_rr: 2 }, exit });
  // Mode target: the component's own plan; with a trail on top when the policy has one.
  assert.deepStrictEqual(tradeExitPlan(policy({ mode: 'target' }), component), exitPlan(component));
  assert.deepStrictEqual(tradeExitPlan(policy({ mode: 'target', trail_activate_r: 1, trail_giveback_r: 0.5 }), component), { ...exitPlan(component), trailActivateR: 1, trailGivebackR: 0.5 });
  // Mode trail, and a policy without a mode (as before): the trail replaces the component's exit.
  for (const exit of [{ mode: 'trail', trail_activate_r: 2, trail_giveback_r: 0.5 }, { trail_activate_r: 2, trail_giveback_r: 0.5 }]) {
    assert.deepStrictEqual(tradeExitPlan(policy(exit), component), { targetR: null, target: null, trailActivateR: 2, trailGivebackR: 0.5, maxBars: null });
  }
  // No policy: the strategy's own.
  assert.deepStrictEqual(tradeExitPlan(null, component), exitPlan(component));
  // The vocabulary: a mode is a policy's only, target or trail; mode trail needs the trail.
  const head = ['name: x', `description: ${'x'.repeat(40)}`, 'status: paper', 'instruments: [MNQ]', 'timeframe: 3m'];
  const rules = validateStrategy({ ...parseFrontmatter(`---\n${head.join('\n')}\nsignal: rules\n---\n`).data, rules: { long: ['close > open'] }, risk: { stop: 'atr:1', min_rr: 2 }, exit: { mode: 'target', target_r: 2 } }, BODY, 'x');
  assert.ok(rules.some(e => /exit.mode: only a policy strategy has one/.test(e)), rules.join('; '));
  const pol = exit => validateStrategy({ ...parseFrontmatter(`---\n${head.join('\n')}\nsignal: policy\n---\n`).data, strategies: [], account: portfolio.account, risk: { stop: 'strategy', min_rr: 2 }, exit }, BODY, 'x');
  assert.deepStrictEqual(pol({ mode: 'target' }), []);
  assert.deepStrictEqual(pol({ mode: 'target_then_trail', lock_giveback_r: 0.5, trail_by: 'r', trail_r: 1 }), []);
  assert.ok(pol({ mode: 'target_then_trail', lock_giveback_r: 0.5, trail_by: 'structure', trail_r: 1 }).some(e => /exit.swing_tf: one of 5m, 15m, 1h/.test(e)));
  assert.ok(pol({ mode: 'target', lock_giveback_r: 0.5 }).some(e => /exit.lock_giveback_r: only for exit mode target_then_trail/.test(e)));
  // The ratchet: on or off (left out: off), target_then_trail only; anything else refused.
  for (const r of ['on', 'off']) assert.deepStrictEqual(pol({ mode: 'target_then_trail', lock_giveback_r: 0.5, trail_by: 'r', trail_r: 1, ratchet: r }), [], r);
  for (const r of [true, 'yes', 1]) assert.ok(pol({ mode: 'target_then_trail', lock_giveback_r: 0.5, trail_by: 'r', trail_r: 1, ratchet: r }).some(e => /exit.ratchet: on or off/.test(e)), String(r));
  assert.ok(pol({ mode: 'target', ratchet: 'on' }).some(e => /exit.ratchet: only for exit mode target_then_trail/.test(e)));
  // The early lock: both keys or neither, in target_then_trail only; the warning giveback R; carried into the plan only when set.
  const ttt = x => pol({ mode: 'target_then_trail', lock_giveback_r: 0.5, trail_by: 'r', trail_r: 1, ...x });
  assert.deepStrictEqual(ttt({ lock_at_r: 1, lock_to_ticks: 2, warning_giveback_r: 0.5 }), []);
  assert.ok(ttt({ lock_at_r: 1 }).some(e => /exit: lock_at_r and lock_to_ticks go together/.test(e)));
  for (const v of [0, 1.5]) assert.ok(ttt({ lock_at_r: 1, lock_to_ticks: v }).some(e => /exit.lock_to_ticks: a whole number of ticks above 0/.test(e)));
  assert.ok(ttt({ lock_at_r: 0, lock_to_ticks: 2 }).some(e => /exit.lock_at_r: a number of R above 0/.test(e)));
  assert.ok(ttt({ warning_giveback_r: 0 }).some(e => /exit.warning_giveback_r: a number of R above 0/.test(e)));
  assert.ok(pol({ mode: 'target', lock_at_r: 1, lock_to_ticks: 2 }).some(e => /exit.lock_at_r: only for exit mode target_then_trail/.test(e)));
  const plan = x => require('../../scripts/lib/trading/evaluator').exitPlan({ risk: { min_rr: 2 }, exit: { mode: 'target_then_trail', lock_giveback_r: 0.5, trail_by: 'r', trail_r: 1, ...x } }).afterTarget;
  assert.deepStrictEqual([plan({ ratchet: 'on' }).ratchet, 'ratchet' in plan({}), 'ratchet' in plan({ ratchet: 'off' })], [true, false, false], 'on carried as true; off left out (the plan and its hash as before)');
  assert.deepStrictEqual([plan({ lock_at_r: 1, lock_to_ticks: 2 }).lockAtR, plan({ lock_at_r: 1, lock_to_ticks: 2 }).lockToTicks, 'lockAtR' in plan({}), 'warningGivebackR' in plan({})], [1, 2, false, false], 'the lock carried only when set (the plan and its hash as before without it)');
  assert.strictEqual(plan({ warning_giveback_r: 0.5 }).warningGivebackR, 0.5);
  assert.ok(pol({ mode: 'trail' }).some(e => /mode trail needs trail_activate_r and trail_giveback_r/.test(e)));
  assert.ok(pol({ mode: 'own' }).some(e => /exit.mode: target, target_then_trail, trail/.test(e)));
  assert.ok(pol({}).some(e => /exit: mode target or target_then_trail .*or trail_activate_r and trail_giveback_r/.test(e)));
});

test('prop_portfolio ships active with trade_lifecycle and the setup it cites, and is valid; a policy listing none has no setups', () => {
  const portfolio = loadStrategies(ROOT, {}).strategies.find(s => s.name === 'prop_portfolio');
  assert.strictEqual(portfolio.valid, true, portfolio.errors.join('; '));
  assert.strictEqual(portfolio.status, 'active');
  assert.strictEqual(portfolio.signal, 'policy');
  assert.deepStrictEqual(portfolio.strategies, ['trade_lifecycle', 'momentum_continuation']);
  // A composed component trades inside it under the same status rule (active goes; paper only in a paper run).
  const { componentRefusal } = require('../../scripts/lib/trading/strategies');
  const shipped = loadStrategies(ROOT, {}).strategies;
  assert.strictEqual(componentRefusal(portfolio, shipped, 'trade_lifecycle'), null);
  const registry = shipped.map(s => (s.name === 'trade_lifecycle' ? { ...s, status: 'paper' } : s));
  assert.strictEqual(componentRefusal(portfolio, registry, 'trade_lifecycle', { paper: true }), null);
  assert.match(componentRefusal(portfolio, registry, 'trade_lifecycle'), /status "paper"/);
  assert.match(componentRefusal(portfolio, shipped.map(s => (s.name === 'trade_lifecycle' ? { ...s, signal: 'manual' } : s)), 'trade_lifecycle'), /signal: manual; a policy trades rules strategies and composed ones only/);
  // Validation alone: an empty list is valid (no setups yet); a missing, duplicated or malformed one is not.
  const base = { name: 'p', description: 'x'.repeat(40), status: 'active', instruments: ['MNQ', 'NQ', 'MES', 'ES'], timeframe: '3m', signal: 'policy', strategies: [], account: 'acct', exit: { trail_activate_r: 2, trail_giveback_r: 0.5 }, risk: { stop: 'strategy', min_rr: 2 } };
  const body = '## When to Use\n## How It Works\n## Examples';
  assert.deepStrictEqual(validateStrategy(base, body, 'p'), []);
  for (const bad of [undefined, ['a', 'a'], ['Bad Name'], 'fx_break']) {
    assert.ok(validateStrategy({ ...base, strategies: bad }, body, 'p').some(e => /^strategies: /.test(e)), JSON.stringify(bad));
  }
  // Its scan: listed on every index it trades, never a candidate, and says it has no setups.
  const t = i => new Date(Date.UTC(2026, 9, 7, 14) + i * 180000).toISOString();
  const bars = Array.from({ length: 30 }, (_, k) => ({ t: t(k), o: 100 + k, h: 101 + k, l: 99 + k, c: 100.5 + k, v: 10 }));
  for (const symbol of ['MNQ', 'ES']) {
    const [r, ...rest] = scan([{ ...portfolio, strategies: [] }], bars, { symbol });
    assert.deepStrictEqual(rest, [], symbol);
    assert.strictEqual(r.signal, 'policy');
    assert.strictEqual(r.candidate, false);
    assert.match(r.note, /no strategies listed: no setups/);
  }
  assert.deepStrictEqual(recentSignals([{ ...portfolio, strategies: [] }], bars, { symbol: 'MNQ', count: 3 }).map(x => x.fired), [[], [], []]);
});

test('the template parses and only fails on its placeholder name', () => {
  const file = path.join(ROOT, 'strategies', '_template', 'STRATEGY.md');
  const { data, body } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual(validateStrategy(data, body, 'my_strategy'), []);
});

test('validation reports every schema problem', () => {
  const errors = validateStrategy({
    name: 'Bad Name', description: 'short', status: 'live', instruments: ['mnq'], timeframe: '3 min', signal: 'rsi',
    sessions: ['9-10'], filters: { adx_minimum: 3 }, params: { nope: 1 }, risk: { stop: 'tight' },
  }, '', 'bad');
  for (const frag of ['name:', 'must match its folder', 'description', 'status', 'instruments', 'timeframe', 'signal',
    'sessions', 'filters.adx_minimum', 'params.nope', 'risk.stop', 'risk.min_rr', 'When to Use']) {
    assert.ok(errors.some(e => e.includes(frag)), `expected an error mentioning ${frag}: ${errors.join(' | ')}`);
  }
});

test('extra strategy directories load, cannot shadow bundled names, and templates are skipped', () => {
  const dir = tmpDir();
  writeStrategy(dir, 'extra', VALID);
  writeStrategy(dir, 'prop_portfolio', VALID.replace('name: extra', 'name: prop_portfolio'));
  writeStrategy(dir, '_draft', VALID.replace('name: extra', 'name: _draft'));
  writeStrategy(dir, 'broken', 'name: broken\nthis is not yaml');
  const { strategies, problems } = loadStrategies(ROOT, { FTH_STRATEGIES_DIRS: dir });
  assert.ok(strategies.find(s => s.name === 'extra').valid);
  assert.strictEqual(strategies.find(s => s.name === 'prop_portfolio').file, path.join(ROOT, 'strategies', 'prop_portfolio', 'STRATEGY.md'));
  assert.ok(problems.some(p => /duplicate strategy "prop_portfolio"/.test(p.error)));
  assert.ok(!strategies.some(s => s.name === '_draft'));
  assert.strictEqual(strategies.find(s => s.name === 'broken').valid, false);
  assert.deepStrictEqual(strategyDirs('/p', { FTH_STRATEGIES_DIRS: ' /a , /b ' }), [path.join('/p', 'strategies'), '/a', '/b']);
});

test('scan reports mechanical candidates with filters and sessions, and lists manual strategies', () => {
  const bars = [];
  let t = Date.UTC(2026, 9, 6, 22, 0);
  const push = (o, h, l, c) => { bars.push({ t: new Date(t).toISOString(), o, h, l, c, v: 100 }); t += 180000; };
  while (t < Date.UTC(2026, 9, 7, 13, 30)) push(100, 100.5, 99.5, 100);
  for (let i = 0; i < 5; i += 1) push(100, 101, 99, 100);
  push(100, 101.2, 99.9, 100.8);
  push(100.8, 102, 100.7, 101.9); // closes above the 101 OR high at 09:48 ET
  // The fixture fx_orb (the retired orb's rules: session-bound, ADX-gated) and a manual strategy on MNQ.
  const dir = tmpDir();
  writeStrategy(dir, 'by_hand', VALID.replace('name: extra', 'name: by_hand').replace('instruments: [MES]', 'instruments: [MNQ]').replace('timeframe: 5m', 'timeframe: 3m'));
  const { strategies } = loadStrategies(ROOT, { FTH_STRATEGIES_DIRS: `${FX_GOLDEN},${dir}` });
  // Without its ADX rule (flat data has no trend).
  const noAdx = r => r.filter(x => !/^adx/.test(x));
  const looseRules = s => compileRules({ long: noAdx(s.rules.long), short: noAdx(s.rules.short) }).compiled;
  const loose = strategies.map(s => (s.name === 'fx_orb' ? { ...s, filters: {}, compiledRules: looseRules(s), regimes: undefined } : s));
  const results = scan(loose, { bars }, { symbol: 'MNQ' });
  const orb = results.find(r => r.name === 'fx_orb');
  assert.strictEqual(orb.direction, 'long');
  assert.strictEqual(orb.inSession, true);
  assert.strictEqual(orb.candidate, true);
  assert.ok(orb.stopDistance > 0);
  assert.strictEqual(results.find(r => r.name === 'by_hand').signal, 'manual');
  assert.strictEqual(results.find(r => r.name === 'by_hand').direction ?? null, null);
  assert.deepStrictEqual(scan(loose, { bars }, { symbol: 'MCL' }), []);
  const strict = scan(strategies, { bars }, { symbol: 'MNQ' }).find(r => r.name === 'fx_orb');
  assert.strictEqual(strict.candidate, false); // ADX gate fails on flat data
});

test('CLI list, show, validate, and errors', () => {
  let out = '';
  const capture = s => { out += s; };
  assert.strictEqual(run(['list', '--json'], { env: {}, out: capture }), 0);
  assert.ok(JSON.parse(out).some(s => s.name === 'prop_portfolio'));
  out = '';
  run(['show', 'prop_portfolio'], { env: {}, out: capture });
  assert.match(out, /^---\nname: prop_portfolio/);
  out = '';
  // A retired name: unknown, as any name no strategy folder defines.
  assert.throws(() => run(['show', 'orb'], { env: {}, out: capture }), /unknown strategy/);
  out = '';
  assert.strictEqual(run(['validate'], { env: {}, out: capture }), 0);
  const dir = tmpDir();
  writeStrategy(dir, 'broken', 'name: broken');
  assert.strictEqual(run(['validate'], { env: { FTH_STRATEGIES_DIRS: dir }, out: () => {} }), 1);
  assert.throws(() => run(['show', 'nope'], { env: {}, out: capture }), /unknown strategy/);
  assert.throws(() => run(['bogus'], { env: {}, out: capture }), /usage/);
});

test('a rules strategy written only in Markdown validates and fires in scan', () => {
  const dir = tmpDir();
  writeStrategy(dir, 'md_breakout', [
    'name: md_breakout', 'description: Markdown-only breakout test strategy, long when close crosses above the prior 5-bar high.',
    'status: active', 'instruments: [MNQ]', 'timeframe: 3m', 'signal: rules',
    'rules:', '  long:', '    - close crosses_above highest(5)[1]', '    - volume > 0',
    'risk:', '  stop: atr:1', '  min_rr: 2',
  ].join('\n'));
  writeStrategy(dir, 'md_broken', [
    'name: md_broken', 'description: Markdown rules with a typo in a series name should be invalid.',
    'status: active', 'instruments: [MNQ]', 'timeframe: 3m', 'signal: rules',
    'rules:', '  long:', '    - close crosses_above hihgest(5)',
    'risk:', '  stop: atr:1', '  min_rr: 2',
  ].join('\n'));
  const { strategies } = loadStrategies(ROOT, { FTH_STRATEGIES_DIRS: dir });
  assert.match(strategies.find(s => s.name === 'md_broken').errors.join(), /unknown function "hihgest/);
  const md = strategies.filter(s => s.name === 'md_breakout');
  assert.ok(md[0].valid, md[0].errors.join());
  const t = i => new Date(Date.UTC(2026, 9, 7, 14, 0) + i * 180000).toISOString();
  // highest(5)[1] is the 5-bar high as of the previous bar, so a jump above it fires.
  const bars = [100, 100, 100, 100, 100, 100, 105].map((c, i) => ({ t: t(i), o: c, h: c, l: c, c, v: 10 }));
  const [r] = scan(md, { bars }, { symbol: 'MNQ' });
  assert.strictEqual(r.signal, 'rules');
  assert.ok(Array.isArray(r.rules.long));
  assert.strictEqual(r.rules.long[1].ok, true);
  assert.strictEqual(r.direction, 'long');
});

test('scan marks strategies out of regime and never makes them candidates', () => {
  const regimes = { fx_break: ['trend'], fx_cross: ['range', 'transition'] };
  const strategies = loadStrategies(ROOT, { FTH_STRATEGIES_DIRS: FX_STRATEGIES }).strategies.map(s => (regimes[s.name] ? { ...s, regimes: regimes[s.name] } : s));
  const t = i => new Date(Date.UTC(2026, 9, 7, 13, 30) + i * 180000).toISOString();
  const ranging = Array.from({ length: 160 }, (_, k) => { const c = 100 + Math.sin(k / 2) * 2; return { t: t(k), o: c, h: c + 1, l: c - 1, c, v: 1 }; });
  const results = scan(strategies, { bars: ranging }, { symbol: 'MNQ', now: new Date(Date.UTC(2026, 9, 7, 15, 0)) });
  const out = results.find(r => r.name === 'fx_break');
  assert.strictEqual(out.regime, 'range');
  assert.strictEqual(out.inRegime, false);
  assert.strictEqual(out.candidate, false);
  assert.strictEqual(results.find(r => r.name === 'fx_cross').inRegime, true);
});

test('unknown keys, risk keys, and out-of-range params are rejected with hints', () => {
  const { data, body } = parseFrontmatter(`---\n${VALID}\nsesions: [rth]\nparams:\n  swingK: 0\n  orbMinutes: 2.5\n  stMult: -1\n  constructor_x: 1\n---\n${BODY}`);
  data.risk.minrr = 2;
  const errors = validateStrategy(data, body, 'extra');
  assert.ok(errors.some(e => /unknown key "sesions" \(did you mean sessions\?\)/.test(e)), errors.join('; '));
  assert.ok(errors.some(e => /risk\.minrr: unknown key \(did you mean min_rr\?\)/.test(e)), errors.join('; '));
  assert.ok(errors.some(e => /params\.swingK: a whole number/.test(e)));
  assert.ok(errors.some(e => /params\.orbMinutes: a whole number/.test(e)));
  assert.ok(errors.some(e => /params\.stMult: a number above 0/.test(e)));
  assert.ok(errors.some(e => /params\.constructor_x: unknown/.test(e)));
});

test('oversized files are refused and symlinked strategy folders are followed', () => {
  const dir = tmpDir();
  const real = tmpDir();
  writeStrategy(real, 'linked', VALID.replace('name: extra', 'name: linked'));
  fs.symlinkSync(path.join(real, 'linked'), path.join(dir, 'linked'));
  writeStrategy(dir, 'huge', VALID.replace('name: extra', 'name: huge'), BODY + 'x'.repeat(300 * 1024));
  const { strategies } = loadStrategies(ROOT, { FTH_STRATEGIES_DIRS: dir });
  const linked = strategies.find(s => s.name === 'linked');
  assert.ok(linked && linked.valid, 'symlinked folder loads');
  const huge = strategies.find(s => s.name === 'huge');
  assert.ok(huge && !huge.valid && /larger than/.test(huge.errors[0]));
});

test('one strategy that throws during a scan does not stop the others', () => {
  const b = Array.from({ length: 80 }, (_, i) => ({ t: new Date(Date.UTC(2026, 9, 7, 14, i * 3)).toISOString(), o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i, v: 10 }));
  const good = { name: 'good', valid: true, status: 'active', instruments: ['MNQ'], sessions: [], signal: 'manual', risk: { stop: 'manual' } };
  const bad = { ...good, name: 'bad', signal: 'rules', compiledRules: null };
  const res = scan([bad, good], b, { symbol: 'MNQ' });
  assert.ok(res.find(r => r.name === 'bad').error);
  assert.ok(res.find(r => r.name === 'good'));
});

test('a rules strategy with no short rules cannot be used to sell into an entry', () => {
  const s = { name: 'longonly', valid: true, status: 'active', instruments: ['MNQ'], sessions: [], compiledRules: { long: [{}], short: [] } };
  const now = new Date(Date.UTC(2026, 9, 7, 15, 0));
  assert.match(checkStrategyForOrder([s], 'longonly', 'MNQ', now, 'sell'), /no short rules/);
  assert.strictEqual(checkStrategyForOrder([s], 'longonly', 'MNQ', now, 'buy'), null);
});

test('tradesRoot: a rules strategy trades the selected leg of a micro/mini family it lists, never the other; unknown selection: exactly its list', () => {
  const rules = list => ({ signal: 'rules', instruments: list });
  const micro = rules(['MNQ', 'MES']);
  // Selected MNQ: MNQ, not NQ. Selected NQ: NQ (listing MNQ covers it), not MNQ.
  assert.strictEqual(tradesRoot(micro, 'MNQ', ['MNQ']), true);
  assert.strictEqual(tradesRoot(micro, 'NQ', ['MNQ']), false);
  assert.strictEqual(tradesRoot(micro, 'NQ', ['NQ']), true);
  assert.strictEqual(tradesRoot(micro, 'nq', ['NQ']), true);
  assert.strictEqual(tradesRoot(micro, 'MNQ', ['NQ']), false);
  assert.strictEqual(rootRefusal(micro, 'MNQ', ['NQ', 'MES']), 'trades NQ (the selected contract), not MNQ');
  assert.strictEqual(rootRefusal(micro, 'NQ', ['MNQ']), 'trades MNQ (the selected contract), not NQ');
  // Listing both legs doesn't let it alternate: only the selected one.
  assert.strictEqual(tradesRoot(rules(['MNQ', 'NQ']), 'MNQ', ['NQ']), false);
  assert.strictEqual(tradesRoot(rules(['MNQ', 'NQ']), 'NQ', ['NQ']), true);
  // Each family by its own selection: ES selected, MNQ (no Nasdaq leg selected) is its list.
  assert.strictEqual(tradesRoot(micro, 'ES', ['ES']), true);
  assert.strictEqual(tradesRoot(micro, 'MES', ['ES']), false);
  assert.strictEqual(tradesRoot(micro, 'MNQ', ['ES']), true);
  assert.strictEqual(tradesRoot(micro, 'NQ', ['ES']), false);
  // Unknown selection, both legs listed: neither (which one is the user's to say).
  for (const r of ['MNQ', 'NQ']) assert.match(rootRefusal(rules(['MNQ', 'NQ']), r, null), /^lists both MNQ and NQ, and neither is selected: .*FTH_SYMBOLS=/, r);
  assert.strictEqual(tradesRoot(rules(['MNQ', 'NQ', 'MES']), 'MES', null), true, 'another family: its list');
  // Unknown selection (fails closed): exactly the roots listed, with how to select the other leg.
  assert.strictEqual(tradesRoot(micro, 'MNQ', null), true);
  assert.strictEqual(tradesRoot(micro, 'NQ', null), false);
  assert.match(rootRefusal(micro, 'NQ', null), /^does not trade NQ \(instruments: MNQ, MES\); .*select NQ \(the runner's symbols, or FTH_SYMBOLS=NQ\)$/);
  // Nothing outside its families, selected or not.
  for (const r of ['MYM', 'YM', 'GC', 'MGC', 'CL', 'MCL', '', null, undefined, 'MNQX', 'fake:ENQ:Z25']) {
    assert.strictEqual(tradesRoot(micro, r, [r ? String(r) : 'GC']), false, String(r));
    assert.strictEqual(tradesRoot(micro, r, null), false, String(r));
  }
  assert.strictEqual(tradesRoot(rules(['GC']), 'MGC', ['MGC']), true);
  assert.strictEqual(tradesRoot(rules(['SIL']), 'SI', ['SI']), true);
  assert.strictEqual(tradesRoot(rules(['GC']), 'SI', ['SI']), false);
  assert.strictEqual(tradesRoot(rules(['CL']), 'CL', ['CL']), true);
  assert.strictEqual(tradesRoot(rules(['CL']), 'MCL', ['MCL']), false);
  // Manual strategies: exactly what they list, whatever is selected.
  assert.strictEqual(tradesRoot({ signal: 'manual', instruments: ['MNQ'] }, 'NQ', ['NQ']), false);
  // Policy strategies: within what they list, the selected leg only; none selected, either leg listed.
  const policy = { signal: 'policy', instruments: ['MNQ', 'NQ', 'MES', 'ES'] };
  assert.strictEqual(tradesRoot({ signal: 'policy', instruments: ['MNQ'] }, 'NQ', ['NQ']), false);
  assert.strictEqual(rootRefusal(policy, 'NQ', ['MNQ']), 'trades MNQ (the selected contract), not NQ');
  assert.strictEqual(rootRefusal(policy, 'MNQ', ['NQ', 'MES']), 'trades NQ (the selected contract), not MNQ');
  assert.strictEqual(tradesRoot(policy, 'MNQ', ['MNQ']), true);
  assert.strictEqual(tradesRoot(policy, 'NQ', ['NQ']), true);
  assert.strictEqual(tradesRoot(policy, 'ES', ['MNQ']), true, 'no leg of its family selected: its list');
  for (const r of ['MNQ', 'NQ']) assert.strictEqual(tradesRoot(policy, r, null), true, `none selected: ${r}, its sizing's leg`);
  assert.strictEqual(tradesRoot({ signal: 'rules' }, 'MNQ', ['MNQ']), false, 'no instruments: nothing');
});

test('selection: FTH_SYMBOLS is one contract per index; anything else is an error the gate refuses on', () => {
  const { parseSelection, selectedSymbols } = require('../../scripts/lib/trading/contracts');
  assert.deepStrictEqual(parseSelection(undefined), { symbols: null });
  assert.deepStrictEqual(parseSelection('  '), { symbols: null });
  assert.deepStrictEqual(parseSelection('NQ, mes'), { symbols: ['NQ', 'MES'] });
  assert.match(parseSelection('MNQ,NQ').error, /selects two contracts of one index \(MNQ, NQ\)/);
  assert.match(parseSelection('MNQ,,MES').error, /not a comma-separated list/);
  assert.match(parseSelection('MNQ;rm -rf').error, /not a comma-separated list/);
  assert.throws(() => selectedSymbols({ FTH_SYMBOLS: 'ES,MES' }), /two contracts of one index/);
  assert.strictEqual(selectedSymbols({}), null);
  // An autonomous run's runner always sets it: unset there, the selection is lost (an error, never "its list").
  assert.throws(() => selectedSymbols({ FTH_AUTONOMOUS: '1' }), /FTH_SYMBOLS is not set in this autonomous run, .*a harness config installed before it was forwarded, which the user fixes by re-running node scripts\/install\.js --target <harness> \(e\.g\. codex\)$/);
  assert.deepStrictEqual(selectedSymbols({ FTH_AUTONOMOUS: '1', FTH_SYMBOLS: 'NQ' }), ['NQ']);
  assert.match(parseSelection('', { required: true }).error, /not set/);
  assert.deepStrictEqual(parseSelection('MNQLONGROOT'), { symbols: ['MNQLONGROOT'] }, 'any root the runner accepts');
});

test('order check: a rules strategy trades the selected leg only; an unreadable selection refuses every entry', () => {
  const s = { name: 'micro', valid: true, status: 'active', signal: 'rules', instruments: ['MNQ', 'MES'], sessions: [], compiledRules: { long: [{}], short: [{}] } };
  const now = new Date(Date.UTC(2026, 9, 7, 15, 0));
  const sel = symbols => ({ symbols });
  assert.strictEqual(checkStrategyForOrder([s], 'micro', 'NQ', now, 'buy', sel(['NQ'])), null);
  assert.strictEqual(checkStrategyForOrder([s], 'micro', 'MNQ', now, 'buy', sel(['MNQ'])), null);
  assert.strictEqual(checkStrategyForOrder([s], 'micro', 'NQ', now, 'buy', sel(['MNQ'])), 'setup:micro trades MNQ (the selected contract), not NQ.');
  assert.strictEqual(checkStrategyForOrder([s], 'micro', 'MNQ', now, 'buy', sel(['NQ'])), 'setup:micro trades NQ (the selected contract), not MNQ.');
  // Unknown selection: its list only (the default when none is passed).
  assert.strictEqual(checkStrategyForOrder([s], 'micro', 'MNQ', now, 'buy'), null);
  assert.match(checkStrategyForOrder([s], 'micro', 'NQ', now, 'buy'), /^setup:micro does not trade NQ \(instruments: MNQ, MES\); .*FTH_SYMBOLS=NQ\)\.$/);
  for (const r of ['RTY', 'M2K', 'GC', 'CL']) assert.match(checkStrategyForOrder([s], 'micro', r, now, 'buy', sel([r])), new RegExp(`^setup:micro does not trade ${r} \\(instruments: MNQ, MES\\)`), r);
  // The other checks still apply on the selected mini: status, sides.
  assert.match(checkStrategyForOrder([{ ...s, status: 'paper' }], 'micro', 'NQ', now, 'buy', sel(['NQ'])), /status "paper"/);
  assert.match(checkStrategyForOrder([{ ...s, compiledRules: { long: [{}], short: [] } }], 'micro', 'NQ', now, 'sell', sel(['NQ'])), /no short rules/);
  // An unreadable selection: refused, whatever the strategy.
  assert.match(checkStrategyForOrder([s], 'micro', 'MNQ', now, 'buy', { error: 'FTH_SYMBOLS selects two contracts of one index (MNQ, NQ): select one per index, e.g. MNQ or NQ' }), /^FTH_SYMBOLS selects two contracts .*No entries until it is fixed\.$/);
});

test('scan and recent signals follow the selected leg: NQ selected, NQ\'s bars get the micro-listed rules strategies and MNQ\'s none', () => {
  const { readBarsArg } = require('../../scripts/lib/backtest/data');
  // Bars where the fixtures fx_break and fx_cross fired long (the parity bar, tests/e2e/mock-trading-e2e.test.js).
  const parity = readBarsArg(path.join(ROOT, 'tests', 'fixtures', 'parity', 'NQ-3m.csv')).filter(x => Date.parse(x.t) <= Date.parse('2026-04-28T04:09:00.000Z'));
  const { strategies } = loadStrategies(ROOT, { FTH_STRATEGIES_DIRS: FX_STRATEGIES });
  const at = new Date(Date.parse(parity.at(-1).t) + 180000);
  const strip = rs => rs.map(r => JSON.stringify(r));
  const micro = scan(strategies, parity, { symbol: 'MNQ', now: at, selected: ['MNQ'] });
  assert.ok(micro.find(r => r.name === 'fx_break').candidate, 'fx_break fired');
  assert.deepStrictEqual(strip(scan(strategies, parity, { symbol: 'NQ', now: at, selected: ['NQ'] })), strip(micro));
  assert.deepStrictEqual(strip(scan(strategies, parity, { symbol: 'MNQ', now: at })), strip(micro), 'unknown selection: its list');
  // The leg not selected: only the policy strategies (which list both legs; their sizing picks one).
  const policyOnly = rs => rs.every(r => r.signal === 'policy');
  assert.ok(policyOnly(scan(strategies, parity, { symbol: 'NQ', now: at, selected: ['MNQ'] })));
  assert.ok(policyOnly(scan(strategies, parity, { symbol: 'MNQ', now: at, selected: ['NQ'] })));
  assert.ok(policyOnly(scan(strategies, parity, { symbol: 'NQ', now: at })), 'unknown selection: no micro-listed rules strategy on NQ');
  assert.deepStrictEqual(scan(strategies, parity, { symbol: 'GC', now: at, selected: ['GC'] }), [], 'no bundled strategy lists gold');
  const recentMicro = recentSignals(strategies, parity, { symbol: 'MNQ', count: 3, selected: ['MNQ'] });
  assert.ok(recentMicro.at(-1).fired.includes('fx_break long'), JSON.stringify(recentMicro));
  assert.deepStrictEqual(recentSignals(strategies, parity, { symbol: 'NQ', count: 3, selected: ['NQ'] }), recentMicro);
  for (const [symbol, selected] of [['NQ', ['MNQ']], ['MNQ', ['NQ']], ['NQ', null], ['GC', ['GC']]]) {
    assert.ok(recentSignals(strategies, parity, { symbol, count: 3, selected }).every(x => x.fired.length === 0), `${symbol} ${selected}`);
  }
});

test('timeframes, empty sessions, and zero ATR stops are rejected', () => {
  const bad = VALID.replace('timeframe: 5m', 'timeframe: 0m').replace('  stop: manual', '  stop: atr:0') + '\nsessions: ["09:45-09:45@America/New_York"]';
  const { data, body } = parseFrontmatter(`---\n${bad}\n---\n${BODY}`);
  const errors = validateStrategy(data, body, 'extra');
  assert.ok(errors.some(e => /^timeframe/.test(e)), errors.join('; '));
  assert.ok(errors.some(e => /^sessions/.test(e)), errors.join('; '));
  assert.ok(errors.some(e => /^risk\.stop/.test(e)), errors.join('; '));
});

test('policy strategies: the prop keys live only on them, and their strategies must be valid rules on the same timeframe', () => {
  const base = { name: 'p', description: 'x'.repeat(40), status: 'paper', instruments: ['MNQ', 'NQ'], timeframe: '3m', signal: 'policy', strategies: ['ema_cross'], account: 'topstep_100k', exit: { trail_activate_r: 2, trail_giveback_r: 0.5 }, risk: { stop: 'strategy', min_rr: 2 } };
  const body = '## When to Use\n## How It Works\n## Examples';
  assert.deepStrictEqual(validateStrategy(base, body, 'p'), []);
  assert.ok(validateStrategy({ ...base, contracts: 'nano' }, body, 'p').some(e => /contracts: micro \| mini \| auto/.test(e)));
  assert.ok(validateStrategy({ ...base, risk: { stop: 'atr:1', min_rr: 2 } }, body, 'p').some(e => /risk.stop: strategy/.test(e)));
  assert.ok(validateStrategy({ ...base, exit: { target_r: 3 } }, body, 'p').some(e => /trail_activate_r/.test(e)));
  assert.ok(validateStrategy({ ...base, account: undefined }, body, 'p').some(e => /account:/.test(e)));
  assert.ok(validateStrategy({ ...base, sizing: { cushion_frac: 1.5 } }, body, 'p').some(e => /at most 1/.test(e)));
  // The stop's expected slippage in sizing: at least the backtester's tick (more is stricter, less is refused).
  assert.deepStrictEqual(validateStrategy({ ...base, sizing: { stop_slippage_ticks: 2 } }, body, 'p'), validateStrategy(base, body, 'p'));
  assert.ok(validateStrategy({ ...base, sizing: { stop_slippage_ticks: 0 } }, body, 'p').some(e => /stop_slippage_ticks: at least 1/.test(e)));
  const rules = { name: 'r', description: 'x'.repeat(40), status: 'paper', instruments: ['MNQ'], timeframe: '3m', signal: 'rules', rules: { long: ['close > 1'] }, risk: { stop: 'atr:1', min_rr: 2 } };
  for (const k of ['account', 'sizing', 'strategies', 'contracts']) {
    assert.ok(validateStrategy({ ...rules, [k]: k === 'sizing' ? { cushion_frac: 0.2 } : k === 'strategies' ? ['x'] : k === 'contracts' ? 'auto' : 'topstep_100k' }, body, 'r').some(e => e.startsWith(`${k}: only a policy strategy`)), k);
  }
  // priority (which policy goes first when lanes' policies collide in one cycle): a policy's own, 1 to 99, optional.
  for (const ok of [1, 2, 99]) assert.deepStrictEqual(validateStrategy({ ...base, priority: ok }, body, 'p'), [], String(ok));
  for (const bad of [0, 100, 1.5, -1, '1', null, true]) {
    assert.ok(validateStrategy({ ...base, priority: bad }, body, 'p').some(e => /^priority: a whole number 1 to 99/.test(e)), String(bad));
  }
  assert.ok(validateStrategy({ ...rules, priority: 1 }, body, 'r').some(e => e.startsWith('priority: only a policy strategy')));
  assert.ok(validateStrategy({ ...rules, signal: 'manual', rules: undefined, priority: 1 }, body, 'r').some(e => e.startsWith('priority: only a policy strategy')));
  // The trained policy is retired: `policy: { bundle }` is no key of any strategy, a policy strategy included.
  for (const x of [base, rules]) {
    assert.ok(validateStrategy({ ...x, policy: { bundle: 'b' } }, body, x.name).some(e => /^unknown key "policy"/.test(e)), x.name);
  }
  // Cross-checks against the other strategies, at load time.
  const dir = tmpDir();
  const write = (name, fm) => {
    fs.mkdirSync(path.join(dir, name), { recursive: true });
    fs.writeFileSync(path.join(dir, name, 'STRATEGY.md'), `---\n${fm}\n---\n${body}\n`);
  };
  const head = n => [`name: ${n}`, `description: ${'x'.repeat(40)}`, 'status: paper', 'instruments: [MNQ, NQ]', 'signal: policy', 'account: topstep_100k',
    'risk:', '  stop: strategy', '  min_rr: 2'];
  const rulesDoc = (n, extra = {}) => [`name: ${n}`, `description: ${'x'.repeat(40)}`, `status: ${extra.status || 'active'}`, `instruments: [${extra.instruments || 'MNQ'}]`,
    `timeframe: ${extra.timeframe || '3m'}`, 'signal: rules', 'rules:', '  long:', '    - close > 1', 'risk:', '  stop: atr:1', '  min_rr: 2'].join('\n');
  write('p_ok', [...head('p_ok'), 'timeframe: 3m', 'strategies: [fx_break, fx_cross]'].join('\n'));
  write('p_empty', [...head('p_empty'), 'timeframe: 3m', 'strategies: []'].join('\n'));
  write('one_min', rulesDoc('one_min', { timeframe: '1m' }));
  write('p_tf', [...head('p_tf'), 'timeframe: 3m', 'strategies: [one_min]'].join('\n'));
  write('p_none', [...head('p_none'), 'timeframe: 3m', 'strategies: [nope]'].join('\n'));
  write('p_retired', [...head('p_retired'), 'timeframe: 3m', 'strategies: [orb]'].join('\n'));
  write('nq_only', rulesDoc('nq_only'));
  write('p_es', [...head('p_es'), 'timeframe: 3m', 'strategies: [nq_only]'].join('\n').replace('instruments: [MNQ, NQ]', 'instruments: [MYM, YM]'));
  write('off_rules', rulesDoc('off_rules', { status: 'disabled' }));
  write('p_off', [...head('p_off'), 'timeframe: 3m', 'strategies: [off_rules]'].join('\n'));
  // Each listed in its account's rulebook, which sizes and exits it (a policy states neither itself).
  const account = shippedPolicy().account;
  const root = rootWithPolicies(Object.fromEntries(['p_ok', 'p_empty', 'p_tf', 'p_none', 'p_retired', 'p_es', 'p_off'].map(n => [n, account])));
  const { strategies } = loadStrategies(root, { FTH_STRATEGIES_DIRS: `${dir},${FX_STRATEGIES}` });
  const by = n => strategies.find(s => s.name === n);
  assert.strictEqual(by('p_ok').valid, true, by('p_ok').errors.join());
  assert.strictEqual(by('p_empty').valid, true, by('p_empty').errors.join());
  assert.match(by('p_tf').errors.join(), /one_min trades 1m bars, not 3m/);
  assert.match(by('p_none').errors.join(), /nope is not a strategy/);
  assert.match(by('p_retired').errors.join(), /orb is not a strategy \(retired on 2026-10-14/);
  assert.match(by('p_es').errors.join(), /none of its strategies trades MYM's index/);
  assert.match(by('p_off').errors.join(), /off_rules is disabled/);
});

test('mtf: trend (the default) or reversal; a policy strategy takes it from its setups', () => {
  const base = ['name: x', 'description: A test strategy long enough to pass the description rule.', 'status: active', 'instruments: [MNQ]',
    'timeframe: 3m', 'signal: manual', 'risk:', '  stop: manual', '  min_rr: 1'];
  const errs = extra => validateStrategy(parseFrontmatter(`---\n${[...base, ...extra].join('\n')}\n---\n${BODY}`).data, BODY, 'x');
  assert.deepStrictEqual(errs([]), []);
  assert.deepStrictEqual(errs(['mtf: reversal']), []);
  assert.match(errs(['mtf: sideways']).join(), /mtf: trend \| reversal/);
  const { strategies } = loadStrategies(ROOT, {});
  const byName = Object.fromEntries(strategies.map(s => [s.name, s]));
  assert.strictEqual(byName.prop_portfolio.mtf, undefined);
});

test('scan: never counter: a strategy that fires against a trending 4h or 1h is not a candidate, a reversal one neither', () => {
  const dir = tmpDir();
  const rules = style => [
    `name: ${style}_up`, `description: Fires long on every bar, a ${style} test of the multi-timeframe trend rule.`,
    'status: active', 'instruments: [MNQ]', 'timeframe: 3m', 'signal: rules', `mtf: ${style}`,
    'rules:', '  long:', '    - volume > 0', 'risk:', '  stop: atr:1', '  min_rr: 2',
  ].join('\n');
  writeStrategy(dir, 'trend_up', rules('trend'));
  writeStrategy(dir, 'reversal_up', rules('reversal'));
  const mine = loadStrategies(ROOT, { FTH_STRATEGIES_DIRS: dir }).strategies.filter(s => /_up$/.test(s.name));
  // 6000 3-minute bars falling in waves: a 4h downtrend.
  const bars = Array.from({ length: 6000 }, (_, k) => {
    const c = 20000 - 0.3 * k + 40 * Math.sin((2 * Math.PI * k) / 320);
    return { t: new Date(Date.UTC(2026, 8, 1, 13) + k * 180000).toISOString(), o: c, h: c + 1, l: c - 1, c, v: 10 };
  });
  const r = Object.fromEntries(scan(mine, { bars }, { symbol: 'MNQ', now: new Date(Date.UTC(2026, 8, 13, 14)) }).map(x => [x.name, x]));
  assert.strictEqual(r.trend_up.direction, 'long');
  assert.strictEqual(r.trend_up.candidate, false);
  assert.ok(r.trend_up.filtersFailed.some(f => /^mtf: against the 4h down trend/.test(f)), r.trend_up.filtersFailed.join());
  assert.deepStrictEqual([r.trend_up.mtf.prevailing, r.trend_up.mtf.longAllowed, r.trend_up.mtf.shortAllowed], ['4h down', false, true]);
  assert.strictEqual(r.reversal_up.candidate, false);
  assert.ok(r.reversal_up.filtersFailed.some(f => /^mtf: against the 4h down trend/.test(f)), r.reversal_up.filtersFailed.join());
  assert.deepStrictEqual([r.reversal_up.mtf.style, r.reversal_up.mtf.longAllowed], ['reversal', false]);
});

test('CLI scan reads CSV bars as well as get_bars JSON', () => {
  const out = [];
  run(['scan', path.join(ROOT, 'tests', 'fixtures', 'parity', 'NQ-3m.csv'), '--symbol', 'MNQ', '--now', '2026-04-28T14:00:00Z'], { env: { FTH_STRATEGIES_DIRS: `${FX_STRATEGIES},${FX_GOLDEN}` }, out: s => out.push(s) });
  const results = JSON.parse(out.join(''));
  assert.ok(results.length > 3 && results.every(x => x.name));
  assert.ok(results.some(x => x.mtf && x.mtf.ready), 'scan results carry the trend rule');
});

test('scan: each strategy that fired lists the others firing with it and against it on its timeframe', () => {
  const dir = tmpDir();
  const mk = (name, side) => writeStrategy(dir, name, [
    `name: ${name}`, `description: Fires ${side} on every bar, a confluence test strategy for the scan.`, 'status: active', 'instruments: [MNQ]',
    'timeframe: 3m', 'signal: rules', 'mtf: reversal', 'rules:', `  ${side}:`, '    - volume > 0', 'risk:', '  stop: atr:1', '  min_rr: 2',
  ].join('\n'));
  mk('up_a', 'long');
  mk('up_b', 'long');
  mk('down_c', 'short');
  const mine = loadStrategies(ROOT, { FTH_STRATEGIES_DIRS: dir }).strategies.filter(s => ['up_a', 'up_b', 'down_c'].includes(s.name));
  // Enough bars for the 4h read (every frame ranging: both sides open outside a prop attempt).
  const bars = Array.from({ length: 400 }, (_, k) => ({ t: new Date(Date.UTC(2026, 9, 7, 14) + (k - 340) * 180000).toISOString(), o: 100, h: 101, l: 99, c: 100, v: 10 }));
  const r = Object.fromEntries(scan(mine, { bars }, { symbol: 'MNQ' }).map(x => [x.name, x]));
  assert.deepStrictEqual(r.up_a.confluence, { with: ['up_b'], against: ['down_c'] });
  assert.deepStrictEqual(r.down_c.confluence, { with: [], against: ['up_a', 'up_b'] });
  const { prompts, validateConfig } = require('../../scripts/lib/autotrader');
  const p = prompts(validateConfig({ harness: 'qwen', eodAt: '15:50@America/New_York' }), new Date(), '/r')
    .trade([{ symbol: 'MNQ', bar: { t: bars[399].t, c: 100, file: '/f', contractId: 'C' }, scan: Object.values(r) }]);
  assert.match(p, /MNQ fired on this bar .*: down_c short; against up_a, up_b \| up_a long with up_b; against down_c/);
  assert.match(p, /Strategies disagree on the side: stand aside/);
});

test('the gate\'s trigger check: a counter fire the trend rule refuses is no disagreement; an allowed opposite candidate still is', () => {
  // Never counter (feat/bias-bg): strategies.js withConfluence counts candidates only, and a fire against a trending 4h
  // or 1h is none, so it no longer stands in the way of a with-trend rules entry ([trigger-fired], signal-state.js
  // checkTrigger). No shipped strategy has mtf: reversal: nothing changes in production.
  const { buildSignals, writeSignals, checkTrigger } = require('../../scripts/lib/trading/signal-state');
  const dir = tmpDir();
  const mk = (name, side, style) => writeStrategy(dir, name, [
    `name: ${name}`, `description: Fires ${side} on every bar, a test of the trend rule against confluence.`, 'status: active', 'instruments: [MNQ]',
    'timeframe: 3m', 'signal: rules', `mtf: ${style}`, 'rules:', `  ${side}:`, '    - volume > 0', 'risk:', '  stop: atr:1', '  min_rr: 2',
  ].join('\n'));
  mk('with_up', 'long', 'trend');
  mk('counter_down', 'short', 'reversal');
  const mine = loadStrategies(ROOT, { FTH_STRATEGIES_DIRS: dir }).strategies.filter(s => ['with_up', 'counter_down'].includes(s.name));
  const gate = bars => {
    const results = scan(mine, { bars }, { symbol: 'MNQ' });
    const home = tmpDir();
    const last = bars[bars.length - 1];
    const now = new Date(Date.parse(last.t) + 180000 + 1000);
    writeSignals(home, buildSignals(results, { symbol: 'MNQ', bar: last, stepMs: 180000, now }));
    return checkTrigger(home, { root: 'MNQ', side: 'buy', strategy: 'with_up', timeframe: '3m', now });
  };
  // A 4h uptrend (rising waves): the short is against it, refused, no candidate: the long's entry goes.
  const up = Array.from({ length: 6000 }, (_, k) => {
    const c = 20000 + 0.3 * k + 40 * Math.sin((2 * Math.PI * k) / 320);
    return { t: new Date(Date.UTC(2026, 8, 1, 13) + k * 180000).toISOString(), o: c, h: c + 1, l: c - 1, c, v: 10 };
  });
  assert.strictEqual(gate(up), null);
  // Every frame ranging: both sides allowed, the short is a candidate against the long: refused.
  const flat = Array.from({ length: 400 }, (_, k) => ({ t: new Date(Date.UTC(2026, 9, 7, 14) + (k - 340) * 180000).toISOString(), o: 100, h: 101, l: 99, c: 100, v: 10 }));
  assert.match(String(gate(flat)), /conflicts with counter_down firing the other side/);
});

test('recent: what fired on each of the last bars, as the scan judged each at its close', () => {
  const { recentSignals } = require('../../scripts/lib/trading/strategies');
  const out = [];
  run(['recent', path.join(ROOT, 'tests', 'fixtures', 'parity', 'NQ-3m.csv'), '--symbol', 'MNQ', '--bars', '3'], { env: { FTH_STRATEGIES_DIRS: FX_STRATEGIES }, out: s => out.push(s) });
  const rows = JSON.parse(out.join(''));
  assert.strictEqual(rows.length, 3);
  assert.deepStrictEqual(rows[1], { bar: '2026-04-28T04:09:00.000Z', fired: ['fx_break long', 'fx_cross long'] });
  assert.ok(typeof recentSignals === 'function');
  assert.throws(() => run(['recent', path.join(ROOT, 'tests', 'fixtures', 'parity', 'NQ-3m.csv'), '--bars', '99'], { out: () => {} }), /--bars: 1 to 50/);
});

test('snapshot context: the numbers the skip rules talk about', () => {
  const { snapshot } = require('../../scripts/lib/trading/market-snapshot');
  const { readBarsArg } = require('../../scripts/lib/backtest/data');
  const c = snapshot(readBarsArg(path.join(ROOT, 'tests', 'fixtures', 'parity', 'NQ-3m.csv'))).context;
  for (const k of ['emaCrossesLast30', 'adxFallingBars', 'keltnerWidthVsAvg20', 'supertrendFlipsLast20', 'range5Atr', 'session', 'volVsAvg60']) assert.ok(k in c, k);
  assert.ok(Number.isInteger(c.emaCrossesLast30) && c.session.high >= c.session.low);
  assert.ok(!('flow' in c), 'the harness computes no order flow: a broker puts it on its bars');
});

test('composedExit: a composed strategy trades the exit of the policy that lists it, with or without an attempt; else its brackets', () => {
  const { composedExit, exitPlan, tradeExitPlan } = require('../../scripts/lib/trading/strategies');
  const lifecycle = { name: 'life', valid: true, signal: 'composed', risk: { stop: 'structure', min_rr: 2 } };
  const exit = { mode: 'target_then_trail', lock_giveback_r: 0.5, trail_by: 'r', trail_r: 1 };
  const policy = { name: 'pol', valid: true, signal: 'policy', strategies: ['life'], risk: { min_rr: 2 }, exit };
  const got = composedExit(lifecycle, [lifecycle, policy]);
  assert.deepStrictEqual(got, { plan: tradeExitPlan(policy, null), mode: 'target_then_trail' });
  assert.deepStrictEqual(got.plan.afterTarget, { lockGivebackR: 0.5, trailBy: 'r', trailR: 1, swingMinutes: null });
  const brackets = { plan: exitPlan(lifecycle), mode: 'brackets' };
  // No policy lists it, an invalid one, or two that disagree: its own brackets.
  assert.deepStrictEqual(composedExit(lifecycle, [lifecycle]), brackets);
  assert.deepStrictEqual(composedExit(lifecycle, [lifecycle, { ...policy, valid: false }]), brackets);
  assert.deepStrictEqual(composedExit(lifecycle, [lifecycle, policy, { ...policy, name: 'p2', exit: { ...exit, trail_r: 2 } }]), brackets);
  // Two that agree: theirs. A rules strategy keeps its own plan whatever lists it.
  assert.deepStrictEqual(composedExit(lifecycle, [lifecycle, policy, { ...policy, name: 'p2' }]), got);
  const rules = { name: 'life', valid: true, signal: 'rules', risk: { min_rr: 2 }, exit: { target_r: 3 } };
  assert.deepStrictEqual(composedExit(rules, [rules, policy]), { plan: exitPlan(rules), mode: 'brackets' });
});
