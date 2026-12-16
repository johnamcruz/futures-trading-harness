'use strict';

// A cycle's situational skills (scripts/lib/situational-skills.js): the skills each fact of the account and the bar
// briefing needs, by decision stage, embedded whole in the cycle's prompt within a byte budget, attested by the run's
// environment; a cycle in no situation as before, byte for byte.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const SS = require('../../scripts/lib/situational-skills');
const HP = require('../../scripts/lib/head-prompt');
const SM = require('../../scripts/lib/learning/setup-moments');
const { validateConfig, prompts, childEnv, cycleLoaded } = require('../../scripts/lib/autotrader');
const { tmpDir } = require('../helpers');

const ROOT = path.resolve(__dirname, '..', '..');
const NOW = new Date('2026-04-23T14:03:00.000Z');
const ITEMS = [{ symbol: 'MNQ', bar: { t: '2026-04-23T14:00:00.000Z', c: 21500, file: '/tmp/bars.json', contractId: 'MNQ' } }];
const FLAT = { id: 7, at: NOW.toISOString(), balance: 50000, positions: [], workingOrders: 0 };
const OPEN = { ...FLAT, positions: [{ contractId: 'MNQ', type: 1, size: 1, averagePrice: 21500 }], workingOrders: 2, openTrades: ['Open trade MNQ long 1 @ 21500.'] };
const LONG_RULE = 'Trend rule: LONG allowed (prevailing 4h up); short only as a reversal';
const brief = m3 => ({ symbol: 'MNQ', minutes: 3, sections: { m3: { data: { windowEntries: 'allowed', trendRule: LONG_RULE, ...m3 } } } });
const expanding = (dir, levels = []) => ({ '15m': { state: 'expanding', box: { low: 21480, high: 21490, levels }, break: { dir, expansion: true } } });
const ids = facts => facts.map(f => f.id);
const LOADED = cycleLoaded(validateConfig({ harness: 'claude' }));

test('the table: every entry a known stage, its skills real skills, its facts fields a built briefing produces', () => {
  const { readBarsArg } = require('../../scripts/lib/backtest/data');
  const B = require('../../scripts/lib/trading/briefing');
  const bars = readBarsArg(path.join(__dirname, '..', 'fixtures', 'parity', 'NQ-3m.csv'));
  const m3 = B.buildBriefing({ symbol: 'MNQ', contractId: 'MNQ', bars: bars.slice(0, 400), minutes: 3 }).sections.m3.data;
  for (const e of SS.TABLE) {
    assert.ok(SS.STAGES.includes(e.stage), e.id);
    for (const s of e.skills || []) assert.ok(fs.existsSync(path.join(ROOT, 'skills', s, 'SKILL.md')), `${e.id}: ${s}`);
    // 'tape' is the briefing's own field (the runner's tape step writes it beside the sections: runner-wiring.js tapeRecorder).
    for (const f of e.facts) assert.ok(f === 'account' || f === 'tape' || f in m3, `${e.id}: ${f} is no briefing field`);
  }
  // The reading order (the context first, then the setup, its entry, its risk): the day's bias, location, flow, the structure, the account's own room, then the setup.
  assert.deepStrictEqual(SS.STAGES, ['management', 'bias', 'location', 'flow', 'structure', 'account', 'setup', 'entry', 'risk']);
  // The section is read from the skill itself: the "Declared yet?" part of trend-vs-range, whole, nothing after it.
  const text = SS.sectionOf(ROOT, SS.SECTIONS.declared);
  assert.ok(text.startsWith('**Declared yet?**') && HP.skillBody(ROOT, 'trend-vs-range').includes(text) && !text.includes('## Examples'), text);
});

test('each situation\'s facts: an open position is management only; a listed setup brings its setup, entry, risk and location stages; a refused window, bias only', () => {
  assert.deepStrictEqual(ids(SS.factsOf({ state: OPEN })), ['open']);
  assert.deepStrictEqual(ids(SS.factsOf({ state: OPEN, briefings: [brief({ compression: expanding('up') })] })), ['open', 'day'], 'no flat stage while a trade is open');
  assert.deepStrictEqual(ids(SS.factsOf({ state: FLAT, briefings: [brief({ compression: expanding('up') })] })), ['compression', 'entry', 'risk', 'trend', 'day']);
  assert.deepStrictEqual(ids(SS.factsOf({ state: FLAT, briefings: [brief({ compression: expanding('up', [{ name: 'overnight low', edge: 'top' }]) })] })), ['compression', 'entry', 'risk', 'level', 'trend', 'day'], 'at a key level: its location stage too');
  assert.deepStrictEqual(ids(SS.factsOf({ state: FLAT, briefings: [brief({ compression: expanding('down') })] })), ['trend', 'day'], 'a break against the trend rule lists nothing');
  assert.deepStrictEqual(ids(SS.factsOf({ state: FLAT, briefings: [brief({ cisd: { '15m': { dir: 'bullish', status: 'touched' } } })] })), ['cisd', 'entry', 'risk', 'trend', 'day']);
  assert.deepStrictEqual(ids(SS.factsOf({ state: FLAT, briefings: [brief({ cisd: { '15m': { dir: 'bullish', status: 'waiting' } } })] })), ['trend', 'day'], 'a CISD not yet live lists nothing');
  assert.deepStrictEqual(ids(SS.factsOf({ state: { ...FLAT, attempts: [{ account: 'x' }] }, briefings: [brief({ compression: expanding('up') })] })), ['compression', 'entry', 'risk', 'attempt', 'trend', 'day']);
  assert.deepStrictEqual(ids(SS.factsOf({ state: FLAT, briefings: [brief({ windowEntries: 'refused', compression: expanding('up') })] })), ['day', 'window']);
  assert.deepStrictEqual(ids(SS.factsOf({ state: FLAT, briefings: [brief({ fvgs: { '5m': [{ retest: 'closed inside' }] }, sweeps: [{ name: 'equal highs' }], vwap: { side: 'above' }, lastBreak: { last: { kind: 'BOS' } } })] })), ['fvg', 'reaction', 'sweep', 'vwap', 'trend', 'day', 'structure'], 'a sweep: its reaction read too (candle-reading)');
  // Any candle's rejected or broke relation, or its sweep of the previous candle, setup listed or not: the reaction read.
  for (const c of [{ relations: [{ name: 'prior VAH', rel: 'rejected', dir: 'down' }] }, { relations: [{ name: 'IB high', rel: 'broke', dir: 'up' }] }, { sweep: { of: 'previous 15m high', closedBack: true } }]) {
    assert.ok(ids(SS.factsOf({ state: FLAT, briefings: [brief({ candles: { '15m': c } })] })).includes('reaction'), JSON.stringify(c));
  }
  assert.ok(!ids(SS.factsOf({ state: FLAT, briefings: [brief({ candles: { '15m': { relations: [{ name: 'VWAP (rth)', rel: 'touched' }] } } })] })).includes('reaction'), 'a touch only: none');
  assert.ok(!ids(SS.factsOf({ state: OPEN, briefings: [brief({ candles: { '15m': { relations: [{ name: 'prior VAH', rel: 'rejected', dir: 'down' }] } } })] })).includes('reaction'), 'a trade open: management only');
  assert.deepStrictEqual(ids(SS.factsOf({ state: FLAT, briefings: [brief({ declared: { long: { vwapAtr: 1, ema20Atr: 1, overnight: 'inside', dayMoveAtr: 1, regime: 'with' }, short: { vwapAtr: -1, ema20Atr: -1, overnight: 'inside', dayMoveAtr: -1, regime: 'against' } } })] })), ['declared', 'trend', 'day']);
  // No briefing and flat: nothing. An entry working: its outcome; flat with working orders: the leftovers.
  assert.deepStrictEqual(SS.factsOf({ state: FLAT }), []);
  assert.deepStrictEqual(ids(SS.factsOf({ state: { ...FLAT, entryLines: ['entry MNQ buy 1 @ 21490'] } })), ['open', 'working']);
  assert.deepStrictEqual(ids(SS.factsOf({ state: { ...FLAT, workingOrders: 2 } })), ['leftover']);
});

test('choose: stage order under the budget, nothing the prompt already holds, the rest named (never dropped)', () => {
  const facts = SS.factsOf({ state: FLAT, briefings: [brief({ compression: expanding('up', [{ name: 'overnight low', edge: 'top' }]), vwap: { side: 'above' } })] });
  const all = SS.choose(ROOT, facts, { budget: 1e9, loaded: LOADED });
  assert.deepStrictEqual(all.skills, ['mtf-bias-filter', 'daily-bias', 'levels-and-reactions', 'vwap-volume-profile', 'compression', 'candle-reading', 'momentum-and-volume', 'top-down-entry', 'invalidation', 'take-profit', 'position-sizing']);
  assert.deepStrictEqual(all.stages, ['bias', 'location', 'setup', 'entry', 'risk']);
  for (const s of all.skills) assert.ok(!LOADED.includes(s), `${s} is in the prompt already`);
  assert.strictEqual(all.bytes, all.skills.reduce((n, s) => n + Buffer.byteLength(HP.block(s, HP.skillBody(ROOT, s))), 0));
  // The head prompt's CORE holds invalidation: with it, never embedded twice.
  assert.ok(!SS.choose(ROOT, facts, { budget: 1e9, loaded: [...LOADED, ...HP.CORE] }).skills.includes('invalidation'));
  // A budget for the context only (the day's bias, location): the setup, entry and risk named, in order (candle-reading, required, held apart: see below).
  const size = s => Buffer.byteLength(HP.block(s, HP.skillBody(ROOT, s)));
  const small = SS.choose(ROOT, facts, { budget: size('mtf-bias-filter') + size('daily-bias') + size('levels-and-reactions') + size('vwap-volume-profile') + size('compression'), loaded: LOADED });
  assert.deepStrictEqual(small.skills, ['mtf-bias-filter', 'daily-bias', 'levels-and-reactions', 'vwap-volume-profile', 'compression', 'candle-reading']);
  assert.deepStrictEqual(small.over, ['momentum-and-volume', 'top-down-entry', 'invalidation', 'take-profit', 'position-sizing']);
  const text = SS.situationText(ROOT, small);
  assert.ok(text.endsWith(' Also relevant now, read with your skill tool (or skill_lookup, without one): `momentum-and-volume`, `top-down-entry`, `invalidation`, `take-profit`, and `position-sizing`.'), text.slice(-200));
  // Strictly in order: a later skill small enough to fit after one that didn't is named, never taken in its place.
  const context = size('mtf-bias-filter') + size('daily-bias') + size('levels-and-reactions') + size('vwap-volume-profile') + size('compression');
  assert.ok(size('top-down-entry') < size('momentum-and-volume'));
  const strict = SS.choose(ROOT, facts, { budget: context + size('top-down-entry'), loaded: LOADED });
  assert.deepStrictEqual(strict.skills, ['mtf-bias-filter', 'daily-bias', 'levels-and-reactions', 'vwap-volume-profile', 'compression', 'candle-reading'], 'top-down-entry would fit, but it comes after momentum-and-volume');
  assert.strictEqual(strict.over[0], 'momentum-and-volume');
  // A skill the gate requires of the head (candle-reading, skills-loaded.js SITUATIONAL): never cut for the soft budget,
  // even after one that didn't fit; only the hard room (the prompt's limit) can leave it out, then named.
  const setupOnly = facts.filter(f => f.stage === 'setup' || f.stage === 'entry');
  const soft = SS.choose(ROOT, setupOnly, { budget: size('compression'), loaded: LOADED });
  assert.deepStrictEqual(soft.skills, ['compression', 'candle-reading'], 'past the soft budget, still embedded');
  const hard = SS.choose(ROOT, setupOnly, { budget: size('compression'), hard: size('compression'), loaded: LOADED });
  assert.deepStrictEqual([hard.skills, hard.over[0]], [['compression'], 'candle-reading']);
  // The prompt's line works on every harness: the skill tool, or skill_lookup where the head trader has none (opencode).
  for (const harness of ['claude', 'opencode']) {
    const p = prompts(validateConfig({ harness, account: '7', sessions: ['09:30-12:00@America/New_York'] }), NOW, ROOT).trade(ITEMS, { state: FLAT, cycleSkills: SS.situationText(ROOT, hard) });
    assert.match(p, /Also relevant now, read with your skill tool \(or skill_lookup, without one\): `candle-reading`/, harness);
  }
  // Management first: an open trade's exit skills before any context.
  const open = SS.choose(ROOT, SS.factsOf({ state: OPEN, briefings: [brief({})] }), { budget: size('manage-position') + size('pullback-vs-reversal') + size('take-profit'), loaded: LOADED });
  assert.deepStrictEqual([open.skills, open.over, open.stages], [['manage-position', 'pullback-vs-reversal', 'take-profit'], ['daily-bias'], ['management']]);
  // The committed budget (75534 since feat/pullback-concept: every trigger at once fits, pullback-vs-reversal's read grown;
  // 76367 since feat/chop-read: its pause-vs-chop line, bos-vs-choch's core rule; 76692 with the Market state redesign:
  // bos-vs-choch's reading and pvr's 15m CHoCH back as a turn, at the measured need; 76969 with round 15: bos-vs-choch's
  // protected swings and the current 15m BOS, pvr's strong 15m CISD, at the measured need; 77163 with its Depth row's
  // Market state clause, Fable round 16; 78204 with round 20: bos-vs-choch's three layers, at the measured need; 78389 with
  // the follow-up to #340: bos-vs-choch's CHoCH-then-BOS transition and reversal wording, at the measured need; 78402 with
  // feat/displacement: bos-vs-choch's Fields name the last break's `quality` and the 15m last break's `protected`; 78726
  // with swing-holds: bos-vs-choch's two broken-word lines, +324 bytes, the measured need; 78788 after its review, 81995 with feat/mtf-structure (bos-vs-choch's Multi-timeframe structure section, pullback-vs-reversal's pointer, +3207, owner-approved 2026-11-17), 83180 with its SPEC v3 bullets (+1185, owner-approved 2026-11-18), 82971 with SPEC v4 (-209, lowered: the Above bullet removed, the below line's frame named),
  // owner-approved 2026-11-17: the closed-back line in every state, +62).
  // 90431 with feat/p1-mtf-entries (the mtf-entry skill embedded in an MTF entry arm, +7460, the measured need of the owner's selection skill; arm D never embeds it).
  // 91061 with feat/context-skills (owner-approved 2026-11-26: the context the harness reads, +630: vwap-volume-profile's 80% rule at the measured 45% on 30m closes, its not-shown node line and moving-session line, absorption's who-is-aggressive read, levels-and-reactions' first touch or a later one; the measured need of every trigger at once).
  // 91238 with feat/level-state-flow-values (owner-approved 2026-11-28 (Level line states), measured: levels-and-reactions' Level
  // lines bullet, +177, the measured need of every trigger at once; set at 91239, tightened to the shorter bullet).
  // 91360 with feat/flow-read (owner-approved 2026-12-01, measured: vwap-volume-profile's pointer to the session profile's Level lines, +122, the measured need of every trigger at once).
  // 93514 with fix/flow-reading-gallery (owner delegated: improves context): breakout-vs-fakeout's sweep-alone wording (+109) is: the measured need of every trigger at once on fix/situational-fill-reading-order (the base needs 93405: 93404 fails; this branch 93514: 93513 fails; tests/lib/skill-delivery.test.js).
  // 93425 with the review fixes (owner-approved: improves context): the reading order header says "on its own" (93400 fails, 93425 holds); 93400 with feat/order-flow-skill layer H (owner-approved: improves context): the reading order section grew with the no-trigger line, the footprint and flip text (93350 fails, 93400 holds); 92800 with layer E (owner-approved: improves context, 2026-12-02): flow-reading's reading order (1435 bytes) is embedded as a SECTION after the bias skills in a cycle whose briefing carries described
  // broker bar fields (the structure skills keep their room); measured need of every trigger at once (92775 fails, 92800 holds).
  assert.strictEqual(require('../../scripts/lib/tunables').runner().prompt.situationalSkillBytes, 93514);
});

test('the Setups-to-check line: a compression break on an allowed side (at its key level when its box sits at one) and a tradeable 15m or 1h CISD, the stronger first; nothing against the trend rule, on the 3m or 5m, or outside the window', () => {
  // The 15m setup candle strong up (cisd.js's strong candle: its body, its close in the top third, its range), the 1h's not.
  const candles = { '15m': { closedAt: '2026-04-23T13:45:00.000Z', o: 100, h: 110, l: 99, c: 109.5, closeLocation: 'top', pattern: 'none', rangeAtr: 2 }, '1h': { closedAt: '2026-04-23T13:00:00.000Z', o: 100, h: 110, l: 99, c: 104, closeLocation: 'middle', pattern: 'bullish engulfing', rangeAtr: 2 } };
  const cisd = {
    '1h': { dir: 'bullish', status: 'bounced', displacement: 'strong', engulfing: false },
    '15m': { dir: 'bullish', status: 'touched', displacement: 'strong', engulfing: true, sweep: { name: 'overnight low', price: 21480 } },
    '5m': { dir: 'bullish', status: 'bounced', displacement: 'strong', engulfing: true },
    '3m': { dir: 'bearish', status: 'touched', displacement: 'strong', engulfing: false },
  };
  const m3 = brief({ candles, compression: expanding('up', [{ name: 'prior rth high', edge: 'inside' }, { name: 'overnight low', edge: 'top' }]), cisd }).sections.m3.data;
  assert.deepStrictEqual(SM.setupChecks(m3), [
    { kind: 'compression', tf: '15m', dir: 'up', side: 'long', read: '15m compression break up', level: 'overnight low' },
    { kind: 'cisd', tf: '15m', dir: 'up', side: 'long', read: '15m cisd up', status: 'touched OTE', displacement: 'strong', level: 'overnight low' },
    { kind: 'cisd', tf: '1h', dir: 'up', side: 'long', read: '1h cisd up', status: 'bounced OTE', displacement: 'strong' },
  ], 'the stronger setup candle first (its strength and close, an engulfing never ranked above it), then the higher frame; the 3m and 5m CISDs are no setups');
  assert.strictEqual(SM.checkLine({}, { barClose: 0, checks: SM.setupChecks(m3) }), '- Setups to check: "15m compression break up" (long, at overnight low); "15m cisd up" (long, strong displacement, touched OTE, at overnight low); "1h cisd up" (long, strong displacement, bounced OTE). Compose and check each (trade-lifecycle, compression, cisd); pass unless every read is true; SKIP each one you don\'t compose, with its reason.');
  // Only what can be traded now: waiting (unless freshly confirmed on the frame's last candle), void, expired: none.
  for (const status of ['waiting', 'void', 'expired', 'weak']) assert.deepStrictEqual(SM.setupChecks({ ...m3, compression: {}, cisd: { '15m': { ...cisd['15m'], status } } }), [], status);
  assert.deepStrictEqual(SM.setupChecks({ ...m3, compression: {}, cisd: { '15m': { ...cisd['15m'], status: 'waiting', confirmedClose: candles['15m'].closedAt } } }).map(c => c.status), ['fresh confirmation']);
  assert.deepStrictEqual(SM.setupChecks({ ...m3, compression: {}, cisd: { '15m': { ...cisd['15m'], status: 'waiting', confirmedClose: '2026-04-23T13:30:00.000Z' } } }), [], 'confirmed on an earlier candle: waiting, no setup yet');
  assert.deepStrictEqual(SM.setupChecks({ ...m3, cisd: {}, compression: expanding('up', [{ name: 'prior rth high', edge: 'inside' }]) }).map(c => c.level), [undefined], 'no level at an edge: none named');
  assert.deepStrictEqual(SM.setupChecks({ ...m3, windowEntries: 'refused' }), []);
  assert.deepStrictEqual(SM.setupChecks({ ...m3, trendRule: 'Trend rule: SHORT allowed (prevailing 4h down); long only as a reversal' }), [], 'against the trend rule: none (the 3m short CISD is no setup)');
  assert.strictEqual(SM.checkLine({}, { barClose: 0, checks: [] }), null);
  // A 3m or 5m CISD times the entry of a listed setup: the cisd skill in the entry stage.
  assert.ok(ids(SS.factsOf({ state: FLAT, briefings: [brief({ compression: expanding('up'), cisd: { '3m': cisd['5m'] } })] })).includes('cisd-timing'));
  assert.ok(!ids(SS.factsOf({ state: FLAT, briefings: [brief({ cisd: { '3m': cisd['5m'] } })] })).includes('cisd-timing'), 'no setup listed: nothing to time');
});

test('budgetFor and fit: the section gets what the prompt\'s limit leaves, never below 0; management kept first, the rest named, the whole within the limit', () => {
  assert.strictEqual(SS.budgetFor({ base: 2000, max: 126976, reserve: 48000 }), 76976);
  assert.strictEqual(SS.budgetFor({ base: 2000, max: 126976 }), 124976, 'no cycle data: nothing reserved');
  assert.strictEqual(SS.budgetFor({ base: 130000, max: 126976, reserve: 48000 }), 0);
  const facts = SS.factsOf({ state: OPEN, briefings: [brief({ vwap: { side: 'above' }, lastBreak: { last: { kind: 'BOS' } } })] });
  const size = s => Buffer.byteLength(HP.block(s, HP.skillBody(ROOT, s)));
  const exits = ['manage-position', 'pullback-vs-reversal', 'take-profit'];
  const base = 2000;
  const max = base + exits.reduce((n, s) => n + size(s), 0) + 1000;
  const got = SS.fit(ROOT, facts, { loaded: LOADED, base, max });
  assert.deepStrictEqual(got.skills, exits);
  assert.ok(got.over.length > 0, 'the rest named');
  assert.ok(base + Buffer.byteLength(SS.situationText(ROOT, got)) <= max);
  // With the cycle data's reserve too: still within the limit, the exit skills going last.
  const tight = SS.fit(ROOT, facts, { loaded: LOADED, base, max, reserve: size('take-profit') });
  assert.deepStrictEqual(tight.skills, ['manage-position', 'pullback-vs-reversal']);
  assert.ok(base + Buffer.byteLength(SS.situationText(ROOT, tight)) + size('take-profit') <= max);
  assert.deepStrictEqual(SS.fit(ROOT, facts, { loaded: LOADED, base: 1e6, max }).skills, [], 'no room: none embedded, every one named');
  // No slack: room for the exit skills' blocks but not the section's own words, so the last one goes.
  const exact = base + exits.reduce((n, s) => n + size(s), 0);
  const none = SS.fit(ROOT, facts, { loaded: LOADED, base, max: exact });
  assert.ok(!none.skills.includes('take-profit') && none.skills.length > 0, JSON.stringify(none.skills));
  assert.ok(base + Buffer.byteLength(SS.situationText(ROOT, none)) <= exact);
  // No slack beside a reserve (the cycle data still to come): the reserve is held in the fit, not only in the budget.
  const reserve = 5000;
  const held = SS.fit(ROOT, facts, { loaded: LOADED, base, max: exact + reserve, reserve });
  assert.ok(!held.skills.includes('take-profit') && held.skills.length > 0, JSON.stringify(held.skills));
  assert.ok(base + Buffer.byteLength(SS.situationText(ROOT, held)) + reserve <= exact + reserve);
});

test('the cycle prompt: a cycle in no situation is byte-identical to the prompt without a section; a situation\'s section sits before the result line', () => {
  const cfg = validateConfig({ harness: 'claude', account: '7', sessions: ['09:30-12:00@America/New_York'] });
  const P = prompts(cfg, NOW, ROOT);
  const flat = P.trade(ITEMS, { state: FLAT });
  assert.strictEqual(P.trade(ITEMS, { state: FLAT, cycleSkills: '' }), flat, 'no section: as before, byte for byte');
  assert.doesNotMatch(flat, /<skill name=/);
  assert.match(flat, /also load htf-to-ltf, confluence-counting, setup-judgment, trade-plan, and day-context before deciding/, 'day-context on the every-cycle load list');
  const chosen = SS.choose(ROOT, SS.factsOf({ state: OPEN }), { loaded: LOADED });
  const text = SS.situationText(ROOT, chosen);
  const managed = P.trade(ITEMS, { state: OPEN, cycleSkills: text });
  assert.ok(managed.includes(text) && /CYCLE RESULT: <[^>]+> - <reason>\.$/.test(managed));
  assert.deepStrictEqual(HP.embeddedSkills(managed, ROOT), ['manage-position', 'pullback-vs-reversal', 'take-profit']);
  assert.strictEqual(managed.length, P.trade(ITEMS, { state: OPEN }).length + text.length);
});

test('childEnv: the run that has a section writes and attests it for its cycle; never a role run, a probe, an inherited value, or without one', () => {
  const cfg = validateConfig({ harness: 'claude' });
  const home = tmpDir();
  const base = { FTH_HOME: home, FTH_CYCLE_SKILLS: 'stale' };
  const chosen = SS.choose(ROOT, SS.factsOf({ state: OPEN }), { loaded: LOADED });
  assert.ok(!('FTH_CYCLE_SKILLS' in childEnv(cfg, ROOT, base, {})), 'none: an inherited one dropped');
  const env = childEnv(cfg, ROOT, base, { cycleSkills: chosen });
  const att = SS.parseAttestation(env.FTH_CYCLE_SKILLS);
  assert.ok(att, env.FTH_CYCLE_SKILLS);
  assert.deepStrictEqual(att.skills, chosen.skills);
  assert.strictEqual(att.cycle, require('../../scripts/lib/trading/check-order').cycleId(env));
  assert.strictEqual(fs.readFileSync(att.config, 'utf8'), SS.situationText(ROOT, chosen));
  for (const context of [{ cycleSkills: chosen, roleRun: 'trade-executor' }, { cycleSkills: chosen, probe: true }, { cycleSkills: 'yes' }]) {
    assert.ok(!('FTH_CYCLE_SKILLS' in childEnv(cfg, ROOT, base, context)), JSON.stringify(context).slice(0, 60));
  }
  assert.ok(SS.parseAttestation(childEnv(validateConfig({ harness: 'opencode' }), ROOT, base, { cycleSkills: chosen }).FTH_CYCLE_SKILLS));
  for (const harness of ['qwen', 'codex']) assert.ok(!('FTH_CYCLE_SKILLS' in childEnv(validateConfig({ harness }), ROOT, base, { cycleSkills: chosen })), harness);
  // A section only (no whole skill): written, but nothing to attest.
  assert.ok(!('FTH_CYCLE_SKILLS' in childEnv(cfg, ROOT, base, { cycleSkills: { skills: [], sections: ['declared'] } })));
});

test('the attestation: one cycle, the runner\'s file name, the table\'s skills only; malformed values parse to null', () => {
  const home = tmpDir();
  const chosen = { skills: ['compression'], sections: [], over: [], why: ['a compression break on the Setups to check'] };
  const { file, text } = SS.writeSituation(home, ROOT, chosen);
  assert.match(path.basename(file), /^cycle-skills-[0-9a-f]{64}\.md$/);
  assert.strictEqual(SS.writeSituation(home, ROOT, chosen).file, file);
  assert.strictEqual(SS.writeSituation(home, ROOT, { skills: [] }), null);
  const att = SS.attestation({ file, text, root: ROOT, cycle: '0123456789abcdef' });
  assert.deepStrictEqual(SS.parseAttestation(JSON.stringify(att)), att);
  assert.strictEqual(SS.attestation({ file, text, root: ROOT, cycle: 'nope' }), null);
  for (const bad of ['', '{', '[]', JSON.stringify({ ...att, kind: 'x' }), JSON.stringify({ ...att, skills: [] }), JSON.stringify({ ...att, cycle: 'x' }), JSON.stringify({ ...att, sha256: 'abc' })]) {
    assert.strictEqual(SS.parseAttestation(bad), null, bad);
  }
});

test('the prompt\'s section sizes: a managed, a setup and a context-only cycle, each within the budget', () => {
  const budget = require('../../scripts/lib/tunables').runner().prompt.situationalSkillBytes;
  const cases = {
    managed: SS.factsOf({ state: OPEN, briefings: [brief({})] }),
    setup: SS.factsOf({ state: FLAT, briefings: [brief({ compression: expanding('up', [{ name: 'overnight low', edge: 'top' }]), vwap: { side: 'above' } })] }),
    context: SS.factsOf({ state: FLAT, briefings: [brief({ vwap: { side: 'above' } })] }),
  };
  for (const [name, facts] of Object.entries(cases)) {
    const chosen = SS.choose(ROOT, facts, { loaded: LOADED });
    assert.ok(chosen.bytes > 0 && chosen.bytes <= budget, `${name}: ${chosen.bytes}`);
    assert.ok(Buffer.byteLength(SS.situationText(ROOT, chosen)) < budget + 1000, name);
  }
});

test('availability: on every bar a candle rejects, breaks or sweeps a level, candle-reading is in the head\'s context (embedded), or, past the hard limit only, named on the Also-relevant-now line and warned by compose_check', () => {
  const RL = require('../../scripts/lib/trading/reaction-lookup');
  const size = s => Buffer.byteLength(HP.block(s, HP.skillBody(ROOT, s)));
  const triggers = [
    { candles: { '15m': { relations: [{ name: 'prior VAH', price: 100, rel: 'rejected', dir: 'down' }] } } },
    { candles: { '1h': { relations: [{ name: 'IB high', price: 100, rel: 'broke', dir: 'up' }] } } },
    { candles: { '3m': { sweep: { of: 'previous 3m low', closedBack: true } } } },
    { sweeps: [{ name: 'prior RTH high' }] },
  ];
  for (const t of triggers) {
    const facts = SS.factsOf({ state: FLAT, briefings: [brief(t)] });
    // Any soft budget, even none: embedded while the hard limit has room.
    for (const budget of [1e9, 0]) assert.ok(SS.fit(ROOT, facts, { budget, base: 1000, max: 1e9, loaded: LOADED }).skills.includes('candle-reading'), `${JSON.stringify(t)}, budget ${budget}`);
    // The hard limit leaves no room: named, never dropped silently, and compose_check's warning names it.
    const tight = SS.fit(ROOT, facts, { base: 1000, max: 1000 + size('candle-reading') - 1, loaded: LOADED });
    assert.ok(!tight.skills.includes('candle-reading') && tight.over.includes('candle-reading'), JSON.stringify(t));
    assert.match(SS.situationText(ROOT, tight), /Also relevant now[^]*`candle-reading`/);
    assert.match(RL.warningFor(['15m rejected prior vah down'], { env: { FTH_AUTONOMOUS: '1' }, root: ROOT }), /candle-reading/);
  }
  // Hard room between compression's size and candle-reading's: compression embedded (nothing reserved for a skill that
  // can't fit), candle-reading named and warned.
  const both = SS.factsOf({ state: FLAT, briefings: [brief({ compression: expanding('up'), candles: { '15m': { relations: [{ name: 'prior VAH', price: 100, rel: 'rejected', dir: 'down' }] } } })] });
  const between = SS.fit(ROOT, both.filter(f => f.stage === 'setup' || f.stage === 'entry'), { base: 1000, max: 1000 + Math.floor((size('compression') + size('candle-reading')) / 2), loaded: LOADED });
  assert.ok(size('compression') < size('candle-reading'));
  assert.ok(between.skills.includes('compression') && !between.skills.includes('candle-reading') && between.over.includes('candle-reading'), JSON.stringify(between));
  assert.match(SS.situationText(ROOT, between), /Also relevant now[^]*`candle-reading`/);
  // A required skill is the last to go: the rest shrinks before it.
  const facts = SS.factsOf({ state: FLAT, briefings: [brief({ compression: expanding('up'), candles: { '15m': { relations: [{ name: 'prior VAH', price: 100, rel: 'rejected', dir: 'down' }] } } })] });
  const room = SS.fit(ROOT, facts, { base: 1000, max: 1000 + size('candle-reading') + 400, loaded: LOADED });
  assert.ok(room.skills.includes('candle-reading'), JSON.stringify(room.skills));
});

test('the Pullback line embeds pullback-vs-reversal, flat with entries allowed only, after the trend rule\'s skill and the day\'s bias', () => {
  const PB = { side: 'long', frame: '15m', prevailing: '4h up', leg: { origin: 21480, extreme: 21530.5 }, depth: 0.41 };
  assert.deepStrictEqual(ids(SS.factsOf({ state: FLAT, briefings: [brief({ pullback: PB })] })), ['trend', 'day', 'pullback']);
  assert.deepStrictEqual(ids(SS.factsOf({ state: FLAT, briefings: [brief({ pullback: null })] })), ['trend', 'day'], 'with the trend: nothing more');
  assert.deepStrictEqual(ids(SS.factsOf({ state: FLAT, briefings: [brief({ pullback: PB, windowEntries: 'refused' })] })), ['day', 'window'], 'no entries in the window: nothing');
  assert.deepStrictEqual(ids(SS.factsOf({ state: OPEN, briefings: [brief({ pullback: PB })] })), ['open', 'day'], 'a trade open: management (it embeds the skill already)');
  const facts = SS.factsOf({ state: FLAT, briefings: [brief({ pullback: PB })] });
  const all = SS.choose(ROOT, facts, { budget: 1e9, loaded: LOADED });
  assert.deepStrictEqual(all.skills, ['mtf-bias-filter', 'daily-bias', 'pullback-vs-reversal']);
  assert.match(SS.situationText(ROOT, all), /price against the prevailing side \(the Pullback line\)/);
  // A budget that fits the trend rule's skill and the day's bias but not it: they stay, it is named.
  const size = s => Buffer.byteLength(HP.block(s, HP.skillBody(ROOT, s)));
  const c = SS.choose(ROOT, facts, { budget: size('mtf-bias-filter') + size('daily-bias'), loaded: LOADED });
  assert.deepStrictEqual([c.skills, c.over], [['mtf-bias-filter', 'daily-bias'], ['pullback-vs-reversal']]);
  // Never required: the gate's table (skills-loaded.js SITUATIONAL) requires the skill only on its own trigger.
  const { SITUATIONAL } = require('../../scripts/lib/trading/skills-loaded');
  assert.ok(!SITUATIONAL.some(e => /pullback/.test(e.when)));
});

test('the flow reading-order section sits in its stage, after the day\'s bias and location and before the structure skills: a tight budget keeps it and names the structure skills', () => {
  const bytes = Buffer.byteLength(SS.sectionOf(ROOT, SS.SECTIONS.flow));
  const whole = fs.statSync(path.join(ROOT, 'skills', SS.SECTIONS.flow.skill, 'SKILL.md')).size;
  assert.ok(bytes < whole / 2, `the section is the reading order only, not the skill: ${bytes} of ${whole} bytes`); // its size: tests/plugin/prompt-budget.test.js (section/flow-reading)
  assert.ok(SS.sectionOf(ROOT, SS.SECTIONS.flow).includes('**Reading order**'), 'a section shrunk to a stub fails: it carries the reading order');
  const facts = [
    { id: 'structure', stage: 'structure', skills: ['bos-vs-choch', 'pullback-vs-reversal'], why: 'structure' },
    { id: 'flow', stage: 'flow', section: 'flow', why: 'flow' },
  ];
  // Room for the section but not for the structure skills: the section (the earlier stage) is kept, they are named.
  const tight = SS.choose(ROOT, facts, { budget: bytes + 100, loaded: [] });
  assert.deepStrictEqual([tight.skills, tight.sections], [[], ['flow']]);
  assert.deepStrictEqual(tight.over, ['bos-vs-choch', 'pullback-vs-reversal']);
  // Room for both: all in, the section before the structure skills in the prompt text.
  const wide = SS.choose(ROOT, facts, { budget: 1e6, loaded: [] });
  assert.deepStrictEqual([wide.skills, wide.sections, wide.over], [['bos-vs-choch', 'pullback-vs-reversal'], ['flow'], []]);
  const text = SS.situationText(ROOT, wide);
  assert.ok(text.indexOf('the reading order from your `flow-reading` skill') > 0 && text.indexOf('the reading order from your `flow-reading` skill') < text.indexOf('<skill name="bos-vs-choch">'), 'the flow section is rendered before the structure skills');
  assert.ok(!text.includes('<skill name="flow-reading">'));
  assert.match(text, /\*\*Reading order\*\*/);
  assert.doesNotMatch(text, /One vote, in context/);
  // Not enough for the section: named (its skill), and the strict order holds: nothing after it is taken in its place.
  const later = [...facts, { id: 'setup', stage: 'setup', skills: ['mtf-bias-filter'], why: 'a later, small skill' }];
  assert.ok(Buffer.byteLength(HP.block('mtf-bias-filter', HP.skillBody(ROOT, 'mtf-bias-filter'))) < bytes - 1, 'the later skill fits where the section does not');
  const small = SS.choose(ROOT, later, { budget: bytes - 1, loaded: [] });
  assert.deepStrictEqual([small.sections, small.skills], [[], []], 'the section that did not fit stops every later one, even a small one');
  assert.deepStrictEqual(small.over, ['flow-reading', 'bos-vs-choch', 'pullback-vs-reversal', 'mtf-bias-filter']);
  // Only the section before it: a later skill that would fit is still named (the strict order starts at the section).
  const only = SS.choose(ROOT, [facts[1], later[2]], { budget: bytes - 1, loaded: [] });
  assert.deepStrictEqual([only.sections, only.skills, only.over], [[], [], ['flow-reading', 'mtf-bias-filter']]);
  // The same for the declared section.
  const strict = SS.choose(ROOT, [{ id: 'structure', stage: 'structure', skills: ['bos-vs-choch'], why: 's' }, { id: 'declared', stage: 'bias', section: 'declared', why: 'd' }], { budget: 500, loaded: [] });
  assert.deepStrictEqual([strict.sections, strict.over], [['declared'], ['bos-vs-choch']]);
});

// A flat cycle that shows every trigger at once, flow lines described: its reading order, the context first.
const ALL = () => {
  const described = { paths: ['a.b'], bars: [], shown: [{ path: 'a.b', meaning: 'm', values: [1] }] };
  const PB = { side: 'long', frame: '15m', prevailing: '4h up', leg: { origin: 21480, extreme: 21530.5 }, depth: 0.41 };
  const m3 = { compression: expanding('up', [{ name: 'overnight low', edge: 'top' }]), vwap: { side: 'above' }, pullback: PB, lastBreak: { last: { kind: 'BOS' } }, brokerFields: described,
    declared: { long: { vwapAtr: 1, ema20Atr: 1, overnight: 'inside', dayMoveAtr: 1, regime: 'with' }, short: { vwapAtr: -1, ema20Atr: -1, overnight: 'inside', dayMoveAtr: -1, regime: 'against' } } };
  return SS.factsOf({ state: FLAT, briefings: [brief(m3)] });
};
const READING_ORDER = ['declared', 'mtf-bias-filter', 'daily-bias', 'levels-and-reactions', 'vwap-volume-profile', 'FLOW', 'pullback-vs-reversal', 'bos-vs-choch', 'compression', 'candle-reading', 'momentum-and-volume', 'top-down-entry', 'invalidation', 'take-profit', 'position-sizing'];
const keptOf = c => READING_ORDER.filter(x => (x === 'FLOW' ? c.sections.includes('flow') : x === 'declared' ? c.sections.includes('declared') : c.skills.includes(x)));

test('fit in reading order: at any room the context (the day, location, flow, structure) is kept before the setup, entry and risk; what goes is the tail, named; the flow section and the structure skills are never first to go', () => {
  const must = new Set(require('../../scripts/lib/trading/skills-loaded').headSituationalSkills());
  const facts = ALL();
  const full = SS.fit(ROOT, facts, { loaded: LOADED, budget: 1e9, base: 0, max: 1e9 });
  assert.deepStrictEqual(keptOf(full), READING_ORDER, 'room for all: every trigger kept');
  assert.deepStrictEqual(full.stages, ['bias', 'location', 'flow', 'structure', 'setup', 'entry', 'risk']);
  const total = Buffer.byteLength(SS.situationText(ROOT, full));
  let tailDropped = 0;
  for (let room = total; room >= 0; room -= 250) {
    const c = SS.fit(ROOT, facts, { loaded: LOADED, budget: 1e9, base: 0, max: room });
    assert.ok(Buffer.byteLength(SS.situationText(ROOT, c)) <= room || !c.bytes, `room ${room}`);
    // Never silently dropped: every skill the cycle triggers is embedded or named.
    const named = [...c.skills, ...c.over, ...(c.sections.includes('flow') ? ['flow-reading'] : [])];
    for (const f of facts) for (const sk of f.skills || []) assert.ok(named.includes(sk) || LOADED.includes(sk), `${sk} at ${room}`);
    // The kept set is a prefix of the reading order (a required skill may stay past a gap: it is held apart).
    const kept = keptOf(c);
    let gap = false;
    for (const x of READING_ORDER) {
      if (!kept.includes(x)) { gap = true; continue; }
      if (gap) assert.ok(must.has(x), `${x} kept at ${room} though an earlier one went: ${kept}`);
    }
    if (kept.includes('compression') || kept.includes('top-down-entry') || kept.includes('position-sizing')) assert.ok(kept.includes('FLOW') && kept.includes('bos-vs-choch') && kept.includes('pullback-vs-reversal') && kept.includes('daily-bias'), `room ${room}: ${kept}`);
    if (!kept.includes('position-sizing')) tailDropped++;
  }
  assert.ok(tailDropped > 3, 'the tail goes first');
  // A room that is a little short of everything: the last of the risk skills goes, nothing of the context.
  const short = SS.fit(ROOT, facts, { loaded: LOADED, budget: 1e9, base: 0, max: total - 1500 });
  assert.ok(!short.skills.includes('position-sizing') && short.over.includes('position-sizing'));
  assert.ok(short.sections.includes('flow') && short.skills.includes('bos-vs-choch') && short.skills.includes('pullback-vs-reversal'));
});

test('the rendered prompt text is in the reading order: each skill block and section sits where its stage fills, the context before the setup, entry and risk', () => {
  const full = SS.fit(ROOT, ALL(), { loaded: LOADED, budget: 1e9, base: 0, max: 1e9 });
  const text = SS.situationText(ROOT, full);
  const at = x => { const i = text.indexOf(x); assert.ok(i >= 0, x); return i; };
  const where = READING_ORDER.map(x => x === 'FLOW' ? at('the reading order from your `flow-reading` skill') : x === 'declared' ? at('For the Trend declared? line') : at(`<skill name="${x}">`));
  assert.deepStrictEqual([...where].sort((a, b) => a - b), where, `rendered out of the reading order: ${READING_ORDER.join(', ')}`);
  // The same under a tight room: what is kept is rendered in order, the over-line last.
  const tight = SS.fit(ROOT, ALL(), { loaded: LOADED, budget: 1e9, base: 0, max: Buffer.byteLength(text) - 6000 });
  const t = SS.situationText(ROOT, tight);
  const kept = keptOf(tight).map(x => x === 'FLOW' ? t.indexOf('the reading order from your `flow-reading` skill') : x === 'declared' ? t.indexOf('For the Trend declared? line') : t.indexOf(`<skill name="${x}">`));
  assert.ok(kept.every(i => i >= 0) && [...kept].sort((a, b) => a - b).join() === kept.join());
  assert.ok(t.lastIndexOf('Also relevant now') > Math.max(...kept));
  // The intro naming every skill occurs once, before the first skill run; the run after a section only continues with a newline.
  assert.strictEqual(text.split('needs your skills').length - 1, 1, 'one intro, not one per run');
  assert.ok(text.includes(`${SS.sectionOf(ROOT, SS.SECTIONS.flow)}\n\n<skill name="pullback-vs-reversal">`), 'the run after the flow section starts with a newline and its skill block');
  // A partial order (one skill missing) is no order: skills, then sections, and no embedded skill is lost.
  const partial = SS.situationText(ROOT, { skills: ['compression', 'candle-reading'], sections: ['declared'], order: ['compression', 'section:declared'], over: [], why: ['w'] });
  assert.ok(partial.includes('<skill name="candle-reading">') && partial.includes('<skill name="compression">') && partial.indexOf('<skill name="candle-reading">') < partial.indexOf('Trend declared?'), 'a partial order falls back, losing nothing');
  // A choice without its order (the attestation tests'): skills, then sections, as before.
  assert.ok(SS.situationText(ROOT, { skills: ['compression'], sections: ['declared'], over: [], why: ['w'] }).indexOf('<skill name="compression">') < SS.situationText(ROOT, { skills: ['compression'], sections: ['declared'], over: [], why: ['w'] }).indexOf('Trend declared?'));
});

test('a prop attempt: its pacing skill (the head\'s own judgement near the floor) is context: kept after the structure skills and before the setup, entry and risk, at any room', () => {
  const facts = SS.factsOf({ state: { ...FLAT, attempts: [{ account: 'x' }] }, briefings: [brief({ compression: expanding('up', [{ name: 'overnight low', edge: 'top' }]), vwap: { side: 'above' }, pullback: { side: 'long', frame: '15m', prevailing: '4h up', leg: { origin: 21480, extreme: 21530.5 }, depth: 0.41 }, lastBreak: { last: { kind: 'BOS' } } })] });
  const ORDER = ['mtf-bias-filter', 'daily-bias', 'levels-and-reactions', 'vwap-volume-profile', 'pullback-vs-reversal', 'bos-vs-choch', 'prop-challenge-pacing', 'compression', 'candle-reading', 'momentum-and-volume', 'top-down-entry', 'invalidation', 'take-profit', 'position-sizing'];
  const full = SS.fit(ROOT, facts, { loaded: LOADED, budget: 1e9, base: 0, max: 1e9 });
  assert.deepStrictEqual(full.skills, ORDER);
  const must = new Set(require('../../scripts/lib/trading/skills-loaded').headSituationalSkills());
  const total = Buffer.byteLength(SS.situationText(ROOT, full));
  for (let room = total; room >= 20000; room -= 500) {
    const c = SS.fit(ROOT, facts, { loaded: LOADED, budget: 1e9, base: 0, max: room });
    const kept = ORDER.filter(x => c.skills.includes(x));
    let gap = false;
    for (const x of ORDER) { if (!kept.includes(x)) gap = true; else if (gap) assert.ok(must.has(x), `${x} kept at ${room} though an earlier one went`); }
    // The pacing skill is never given up for a setup, entry or risk skill, nor before the structure skills.
    if (c.skills.includes('compression') || c.skills.includes('top-down-entry') || c.skills.includes('position-sizing')) assert.ok(c.skills.includes('prop-challenge-pacing') && c.skills.includes('bos-vs-choch'), `room ${room}: ${kept}`);
  }
  const text = SS.situationText(ROOT, full);
  assert.ok(text.indexOf('<skill name="bos-vs-choch">') < text.indexOf('<skill name="prop-challenge-pacing">') && text.indexOf('<skill name="prop-challenge-pacing">') < text.indexOf('<skill name="compression">'));
});

test('fit: a managed cycle keeps its exit skills first, then the flow section before the structure skills', () => {
  const described = { paths: ['a.b'], bars: [], shown: [{ path: 'a.b', meaning: 'm', values: [1] }] };
  const facts = SS.factsOf({ state: OPEN, briefings: [brief({ brokerFields: described, lastBreak: { last: { kind: 'BOS' } } })] });
  assert.ok(['open', 'flow-open', 'day', 'structure'].every(i => ids(facts).includes(i)), ids(facts));
  const size = s => Buffer.byteLength(HP.block(s, HP.skillBody(ROOT, s)));
  const flow = Buffer.byteLength(SS.sectionOf(ROOT, SS.SECTIONS.flow));
  const exits = ['manage-position', 'pullback-vs-reversal', 'take-profit'];
  const c = SS.fit(ROOT, facts, { loaded: LOADED, budget: 1e9, base: 0, max: exits.reduce((n, s) => n + size(s), 0) + size('daily-bias') + flow + 700 });
  assert.deepStrictEqual([c.skills, c.sections, c.over], [[...exits, 'daily-bias'], ['flow'], ['bos-vs-choch']]);
});

test('the flow section: flat with entries allowed embeds it, flat with entries refused does not, a position open embeds it (only the open table row); no described fields embeds nothing', () => {
  const FLAT = { positions: [], workingOrders: 0 };
  const OPEN = { positions: [{ contractId: 'MNQ', type: 1, size: 1, averagePrice: 21500 }], workingOrders: 1 };
  const described = { paths: ['a.b'], bars: [], shown: [{ path: 'a.b', meaning: 'm', values: [1] }] };
  const brief = (m3 = {}) => ({ symbol: 'MNQ', minutes: 3, sections: { m3: { data: { windowEntries: 'allowed', brokerFields: described, ...m3 } } } });
  const ids = facts => SS.factsOf(facts).map(f => f.id).filter(id => id.startsWith('flow'));
  assert.deepStrictEqual(ids({ state: FLAT, briefings: [brief()] }), ['flow']);
  assert.deepStrictEqual(ids({ state: FLAT, briefings: [brief({ windowEntries: 'none' })] }), [], 'entries refused: no entry flow section');
  assert.deepStrictEqual(ids({ state: OPEN, briefings: [brief({ windowEntries: 'none' })] }), ['flow-open'], 'managing a position: the open row, whatever the window');
  assert.deepStrictEqual(ids({ state: FLAT, briefings: [brief({ brokerFields: { paths: ['a.b'], bars: [] } })] }), [], 'fields without the server\'s words: nothing');
});

test('the whole flow-reading skill for a Tape line (EXPERT-READS step 5: the head trader reads the tape itself): a printed Tape line embeds it, with or without bar fields, its Reading order section not again; a tape that prints nothing embeds nothing', () => {
  const FLAT = { positions: [], workingOrders: 0 };
  const OPEN = { positions: [{ contractId: 'MNQ', type: 1, size: 1, averagePrice: 21500 }], workingOrders: 1 };
  const level = { name: 'prior val', price: 21480, reachTicks: 0 };
  const tape = { since: '2026-10-07T14:30:00Z', asOf: '2026-10-07T14:31:30Z', bandTicks: 2, words: { k: { meaning: 'the broker\'s words' } }, levels: [{ ...level, complete: true, values: { k: 3 }, note: null }] };
  const brief = (extra = {}) => ({ symbol: 'MNQ', minutes: 3, sections: { m3: { data: { windowEntries: 'allowed' } } }, ...extra });
  const ids = facts => SS.factsOf(facts).filter(f => f.upgrade === 'flow-reading').map(f => f.id);
  assert.deepStrictEqual(ids({ state: FLAT, briefings: [brief()] }), [], 'no fields, no tape: nothing');
  assert.deepStrictEqual(ids({ state: FLAT, briefings: [brief({ tape })] }), ['tape']);
  assert.deepStrictEqual(ids({ state: OPEN, briefings: [brief({ tape })] }), ['tape-open']);
  // An unknown line prints too (a failed read is never silent), so it is read with the skill as well.
  assert.deepStrictEqual(ids({ state: FLAT, briefings: [brief({ tape: { ...tape, levels: [{ ...level, complete: false, values: {}, note: 'no answer' }] } })] }), ['tape']);
  for (const bad of [{ ...tape, words: null }, { ...tape, levels: [] }, null]) assert.deepStrictEqual(ids({ state: FLAT, briefings: [brief({ tape: bad })] }), [], JSON.stringify(bad));
  // With bar fields as well: the whole skill, once; its Reading order section is in it, not embedded a second time.
  const described = { paths: ['a.b'], bars: [], shown: [{ path: 'a.b', meaning: 'm', values: [1] }] };
  const both = SS.factsOf({ state: FLAT, briefings: [{ ...brief({ tape }), sections: { m3: { data: { windowEntries: 'allowed', brokerFields: described } } } }] });
  const c = SS.fit(ROOT, both, { loaded: [], budget: 1e9, base: 0, max: 1e9 });
  assert.ok(c.skills.includes('flow-reading'));
  assert.deepStrictEqual(c.sections, []);
  const text = SS.situationText(ROOT, c);
  assert.match(text, /The reaction\*\* to read at arrival, from the `Tape` line/);
  assert.strictEqual(text.split('**Reading order**').length, 2, 'the Reading order once');
  // Bar fields without a Tape line: the section alone, as before.
  const fieldsOnly = SS.fit(ROOT, SS.factsOf({ state: FLAT, briefings: [{ ...brief(), sections: { m3: { data: { windowEntries: 'allowed', brokerFields: described } } } }] }), { loaded: [], budget: 1e9, base: 0, max: 1e9 });
  assert.deepStrictEqual([fieldsOnly.sections, fieldsOnly.skills.includes('flow-reading')], [['flow'], false]);
});

test('fit: a required skill (MUST) is never cut for the flow section nor held to the soft budget: the section is judged on the room beyond it', () => {
  const must = require('../../scripts/lib/trading/skills-loaded').headSituationalSkills()[0];
  const facts = [{ id: 'flow', stage: 'flow', section: 'flow', why: 'flow' }, { id: 'must', stage: 'entry', skills: [must], why: 'required' }];
  const section = Buffer.byteLength(SS.sectionOf(ROOT, SS.SECTIONS.flow));
  const mustBytes = Buffer.byteLength(SS.situationText(ROOT, SS.fit(ROOT, facts.slice(1), { budget: 1e6, base: 0, max: 1e9, reserve: 0, loaded: [] })));
  assert.ok(mustBytes > 3 * section, 'the required skill is the larger part');
  // The soft budget is only a little above the section: the required skill is above it by itself, but it is not charged against it.
  const r = SS.fit(ROOT, facts, { budget: section + 200, base: 0, max: 1e9, reserve: 0, loaded: [] });
  assert.ok(r.skills.includes(must), 'the required skill stays');
  assert.deepStrictEqual(r.sections, ['flow']);
  // The prompt's hard limit leaves room for the required skill only: it stays, the section is named.
  const hard = SS.fit(ROOT, facts, { budget: 1e6, base: 0, max: mustBytes + 100, reserve: 0, loaded: [] });
  assert.ok(hard.skills.includes(must) && !hard.sections.length && hard.over.includes('flow-reading'), JSON.stringify(hard));
  // Without room for the section itself it is named, never embedded.
  const small = SS.fit(ROOT, facts, { budget: section - 1, base: 0, max: 1e9, reserve: 0, loaded: [] });
  assert.deepStrictEqual(small.sections, []);
});

test('fit: a Tape line keeps the flow section when the whole flow-reading does not fit (the upgrade never costs the reading order), and the upgrade never closes the budget for later facts', () => {
  const FLAT = { positions: [], workingOrders: 0 };
  const level = { name: 'prior val', price: 21480, reachTicks: 0 };
  const tape = { since: 'a', asOf: 'b', bandTicks: 2, words: { k: { meaning: 'w' } }, levels: [{ ...level, complete: false, values: {}, note: 'no answer' }] };
  const described = { paths: ['a.b'], bars: [], shown: [{ path: 'a.b', meaning: 'm', values: [1] }] };
  const b = { symbol: 'MNQ', minutes: 3, sections: { m3: { data: { windowEntries: 'allowed', brokerFields: described, cisd: {}, candidates: [] } } }, tape };
  const facts = SS.factsOf({ state: FLAT, briefings: [b] });
  const flowOnly = facts.filter(x => x.stage === 'flow');
  // The reviewer's case: a room of 9000 bytes cannot hold the whole skill; the section stays.
  const tight = SS.fit(ROOT, facts, { base: 0, max: 9000, reserve: 0, loaded: [] });
  assert.deepStrictEqual(tight.sections, ['flow']);
  assert.ok(!tight.skills.includes('flow-reading'));
  assert.match(SS.situationText(ROOT, tight), /\*\*Reading order\*\*/);
  // The soft budget too: just above the section, below the whole skill.
  const section = Buffer.byteLength(SS.sectionOf(ROOT, SS.SECTIONS.flow));
  const soft = SS.choose(ROOT, flowOnly, { budget: section + 50, loaded: [] });
  assert.deepStrictEqual([soft.sections, soft.skills.includes('flow-reading')], [['flow'], false]);
  // A failed upgrade does not close the budget: a later fact that fits is still embedded.
  const later = SS.choose(ROOT, [...flowOnly, { id: 'x', stage: 'risk', skills: ['position-sizing'], why: 'x' }], { budget: section + 50 + Buffer.byteLength(SS.situationText(ROOT, SS.choose(ROOT, [{ id: 'x', stage: 'risk', skills: ['position-sizing'], why: 'x' }], { budget: 1e9 }))), loaded: [] });
  assert.ok(later.skills.includes('position-sizing'), JSON.stringify(later));
  // Strict order: once an earlier fact did not fit (`full`), the upgrade is not embedded either, even with room left.
  // A skill larger than flow-reading (feat/reads-book-ch7-9: flow-reading outgrew pullback-vs-reversal, the old pick).
  const big = { id: 'big', stage: 'bias', skills: ['trade-session'], why: 'big' };
  const room = Buffer.byteLength(SS.situationText(ROOT, SS.choose(ROOT, [{ id: 'u', stage: 'flow', skills: ['flow-reading'], why: 'u' }], { budget: 1e9 }))) + 50;
  const after = SS.choose(ROOT, [big, ...flowOnly], { budget: room, loaded: [] });
  assert.deepStrictEqual([after.skills, after.sections], [[], []], JSON.stringify(after));
  // Decided last: a later fact that does not fit leaves the section as it is, even with room for the difference.
  const skillBytes = SS.choose(ROOT, [{ id: 'u', stage: 'flow', skills: ['flow-reading'], why: 'u' }], { budget: 1e9 }).bytes;
  const dropped = SS.choose(ROOT, [...flowOnly, { ...big, stage: 'risk' }], { budget: skillBytes + 100, loaded: [] });
  assert.deepStrictEqual([dropped.sections, dropped.skills, dropped.over], [['flow'], [], ['trade-session']], JSON.stringify(dropped));
  // Exactly the whole skill's bytes: it fits in the section's place (the section's bytes counted once).
  const exact = SS.choose(ROOT, flowOnly, { budget: skillBytes, loaded: [] });
  assert.deepStrictEqual([exact.sections, exact.skills, exact.bytes], [[], ['flow-reading'], skillBytes]);
  // Room for it: the whole skill, its section not twice.
  const roomy = SS.choose(ROOT, flowOnly, { budget: 1e9, loaded: [] });
  assert.deepStrictEqual([roomy.sections, roomy.skills.includes('flow-reading')], [[], true]);
  assert.ok(roomy.why.some(w => /Tape line/.test(w)) && roomy.stages.includes('flow'), 'the upgrade is recorded with its fact');
});

test('the upgrade: a required skill\'s bytes are not charged against the soft budget, and the whole skill takes the section\'s place in the reading order', () => {
  const FLAT = { positions: [], workingOrders: 0 };
  const tape = { since: 'a', asOf: 'b', bandTicks: 2, words: { k: { meaning: 'w' } }, levels: [{ name: 'p', price: 1, reachTicks: 0, complete: true, values: { k: 1 }, note: null }] };
  const facts = SS.factsOf({ state: FLAT, briefings: [{ symbol: 'MNQ', minutes: 3, sections: { m3: { data: { windowEntries: 'allowed' } } }, tape }] });
  // A required skill (MUST: candle-reading) beside the Tape line: the soft budget holds the rest alone (fit reserves the
  // required ones apart), so at the bytes of everything else the upgrade still happens.
  const must = { id: 'm', stage: 'structure', skills: ['candle-reading'], why: 'm' };
  assert.ok(require('../../scripts/lib/trading/skills-loaded').headSituationalSkills().includes('candle-reading'), 'candle-reading is required (MUST)');
  // The budget: exactly what everything but the required skill needs with the upgrade (measured, not a literal size).
  const need = SS.choose(ROOT, facts, { budget: 1e9 }).bytes;
  const withMust = SS.choose(ROOT, [...facts, must], { budget: need });
  assert.deepStrictEqual([withMust.sections, withMust.skills.includes('flow-reading'), withMust.skills.includes('candle-reading')], [[], true, true], JSON.stringify(withMust));
  // In the section's place: bias, then the Tape line's skill where its section stood, then structure.
  const bias = { id: 'b', stage: 'bias', skills: ['daily-bias'], why: 'b' };
  const structure = { id: 's', stage: 'structure', skills: ['pullback-vs-reversal'], why: 's' };
  const c = SS.choose(ROOT, [bias, ...facts, structure], { budget: 1e9 });
  assert.deepStrictEqual(c.order, ['daily-bias', 'mtf-bias-filter', 'flow-reading', 'pullback-vs-reversal']);
});
