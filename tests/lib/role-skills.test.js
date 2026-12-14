'use strict';

// How a role's skills reach its opencode prompt (scripts/lib/role-skills.js): role-skills (the core, embedded) and
// role-index (indexed in index mode), the FTH_ROLE_SKILLS switch (index by default), the situational lookups, and the
// generated opencode.json in each mode.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const RS = require('../../scripts/lib/role-skills');
const HS = require('../../scripts/lib/harness-sync');
const oc = require('../../scripts/lib/opencode');
const { SITUATIONAL } = require('../../scripts/lib/trading/skills-loaded');

const ROOT = path.resolve(__dirname, '..', '..');
const generated = mode => JSON.parse(HS.expectedFiles(ROOT, { mode })['workspace/opencode.json']);

test('modeOf: index by default; full on request; anything else refused', () => {
  assert.strictEqual(RS.DEFAULT_MODE, 'index');
  assert.strictEqual(RS.modeOf({}), 'index');
  assert.strictEqual(RS.modeOf({ FTH_ROLE_SKILLS: ' ' }), 'index');
  assert.strictEqual(RS.modeOf({ FTH_ROLE_SKILLS: 'index' }), 'index');
  assert.strictEqual(RS.modeOf({ FTH_ROLE_SKILLS: 'full' }), 'full');
  assert.strictEqual(RS.modeOf({ FTH_ROLE_SKILLS: ' full ' }), 'full');
  assert.throws(() => RS.modeOf({ FTH_ROLE_SKILLS: 'FULL' }), /FTH_ROLE_SKILLS: one of full, index \(got "FULL"\)/);
  assert.throws(() => RS.modeOf({ FTH_ROLE_SKILLS: 'trimmed' }), /FTH_ROLE_SKILLS: one of full, index \(got "trimmed"\)/);
});

test('skillPlan: full embeds every skill of both lists; index embeds the core and lists the index with its required lookups', () => {
  const docs = [{ name: 'a', body: 'A', description: 'about a' }, { name: 'b', body: 'B', description: 'about b' }];
  const agent = { name: 'r', skills: ['a'], index: ['b'] };
  assert.deepStrictEqual(RS.skillPlan(agent, docs, 'full'), { mode: 'full', docs: [{ name: 'a', body: 'A' }, { name: 'b', body: 'B' }], indexed: [], required: [] });
  assert.deepStrictEqual(RS.skillPlan(agent, docs, 'index'), { mode: 'index', docs: [{ name: 'a', body: 'A' }], indexed: [{ name: 'b', description: 'about b' }], required: [] });
  // No role-index: index mode is the full prompt.
  assert.deepStrictEqual(RS.skillPlan({ name: 'r', skills: ['a', 'b'], index: [] }, docs, 'index').indexed, []);
  // A situational skill in the index is a required lookup, with its triggers.
  assert.deepStrictEqual(RS.requiredOf(['b', 'c'], [{ when: 'news.inBlackout', skill: 'b' }]), [{ skill: 'b', when: [{ key: 'news.inBlackout', value: null }] }]);
});

test('planErrors: an index skill that doesn\'t exist, one in both lists, or an index without skill_lookup fails', () => {
  const ok = { file: 'r.md', name: 'r', skills: ['a'], index: ['b'], tools: ['mcp__harness__skill_lookup'] };
  assert.deepStrictEqual(RS.planErrors([ok], ['a', 'b', ...SITUATIONAL.map(e => e.skill)]), []);
  const errs = a => RS.planErrors([{ ...ok, ...a }], ['a', 'b', ...SITUATIONAL.map(e => e.skill)]).join('\n');
  assert.match(errs({ index: ['zz'] }), /role-index skill "zz" has no skills\/zz\/SKILL\.md/);
  assert.match(errs({ index: ['a'] }), /"a" is in both role-skills and role-index/);
  assert.match(errs({ tools: [] }), /a role-index needs the tool mcp__harness__skill_lookup/);
  assert.match(RS.planErrors([ok], ['a', 'b']).join('\n'), /SITUATIONAL: no skill/);
  // A trigger naming a strategy must name one that exists (a retired strategy fails).
  const { SITUATIONAL: S } = require('../../scripts/lib/trading/skills-loaded');
  S.push({ when: 'candidate.name=retired_one', skill: 'a' });
  try {
    assert.match(RS.planErrors([ok], ['a', 'b', ...SITUATIONAL.map(e => e.skill)], ['orb']).join('\n'), /"candidate\.name=retired_one" names no strategy/);
    assert.deepStrictEqual(RS.planErrors([ok], ['a', 'b', ...SITUATIONAL.map(e => e.skill)], ['orb', 'retired_one']), []);
  } finally {
    S.pop();
  }
});

test('the agents: role-index skills exist, aren\'t core, and the role holds skill_lookup; the proof case indexes the basics skills', () => {
  const agents = HS.loadAgents(ROOT);
  assert.doesNotThrow(() => HS.checkRoleSkills(ROOT));
  // The proof case: the eleven basics skills, and cisd, fib-retracement, daily-bias, fair-value-gaps, compression and displacement since, are in the
  // index of the roles that carry them; so is the fallback market-snapshot (skill-retire.test.js).
  const BASICS = ['trend-vs-range', 'pullback-vs-reversal', 'breakout-vs-fakeout', 'levels-and-reactions', 'momentum-and-volume',
    'absorption', 'invalidation', 'confluence-counting', 'candle-reading', 'rejection', 'breakout', 'cisd', 'fib-retracement',
    'daily-bias', 'fair-value-gaps', 'compression', 'displacement'];
  // And the strategy-library split's pieces a role reads only when a cycle needs one (strategy-library, with the
  // priority order, stays core wherever it was), and the prop and sizing split's micro-mini-specs (the risk manager).
  const SPLIT = ['strategy-scan', 'strategy-gate-checks', 'micro-mini-specs'];
  // The risk manager's two basics, confluence-counting and invalidation, are its core: every setup it judges needs
  // them, so it carries them instead of looking them up; it indexes the order pieces it only reads about (it places
  // no order): order-types and order-mechanics (order-mechanics-split.test.js), order-failures and trade-journal.
  const RM_CORE = ['confluence-counting', 'invalidation'];
  const RM_ORDER = ['order-types', 'order-mechanics', 'order-failures', 'trade-journal'];
  // broker-bar-fields: the volume-liquidity analyst's index (feat/order-flow-readable); exhaustion too (feat/flow-first: a concept flow-reading links to). contract-roll too: the volume-liquidity analyst reads VWAP and levels, which a roll day breaks.
  assert.deepStrictEqual([...new Set(agents.flatMap(a => a.index))].sort(), [...BASICS.filter(s => !RM_CORE.includes(s)), ...SPLIT, ...RM_ORDER, 'contract-roll', 'market-snapshot', 'broker-bar-fields', 'exhaustion'].sort());
  const rmRole = agents.find(a => a.name === 'risk-manager');
  for (const s of RM_CORE) assert.ok(rmRole.skills.includes(s) && !rmRole.index.includes(s), `risk-manager: ${s} in its core`);
  for (const s of RM_ORDER) assert.ok(rmRole.index.includes(s), `risk-manager: ${s} in its index`);
  assert.ok(![...rmRole.skills, ...rmRole.index].includes('broker-refusals'), 'risk-manager: no broker-refusals (it sends no order)');
  for (const a of agents.filter(x => x.index.includes('strategy-scan') || x.skills.includes('strategy-scan'))) assert.ok(a.skills.includes('strategy-library'), `${a.name}: strategy-library core`);
  for (const a of agents) assert.deepStrictEqual(a.skills.filter(s => (BASICS.includes(s) && !(a.name === 'risk-manager' && RM_CORE.includes(s))) || s === 'market-snapshot'), [], `${a.name}: basics and the fallback only in its index`);
  const req = RS.requiredByRole(ROOT, 'index');
  // Its situational skills are embedded in its core, so no lookup is required of it.
  assert.strictEqual(req.get('risk-manager'), undefined, 'risk-manager: its situational skills are in its core');
  assert.deepStrictEqual(req.get('trend-momentum-analyst'), [{ skill: 'pullback-vs-reversal', when: [{ key: 'candidate.trendRule', value: 'reversal' }] }]);
  assert.strictEqual(req.get('volume-liquidity-analyst'), undefined, 'no situational skill in its index: it looks up as it judges');
  assert.ok(!req.get('market-structure-analyst').some(r => r.skill === 'fair-value-gaps'), 'fair-value-gaps has no gate rule');
  assert.strictEqual(RS.requiredByRole(ROOT, 'full').size, 0, 'full mode requires no lookup');
  assert.deepStrictEqual(RS.loadRoles(ROOT).map(a => [a.name, a.index]), agents.map(a => [a.name, a.index]));
});

test('opencode.json: the committed file is index, the default; full embeds role-index skills too; index lists them, deterministically', () => {
  assert.strictEqual(fs.readFileSync(path.join(ROOT, 'workspace', 'opencode.json'), 'utf8'), HS.expectedFiles(ROOT)['workspace/opencode.json']);
  assert.strictEqual(HS.expectedFiles(ROOT)['workspace/opencode.json'], HS.expectedFiles(ROOT, { mode: 'index' })['workspace/opencode.json'], 'the default is index');
  assert.notStrictEqual(HS.expectedFiles(ROOT)['workspace/opencode.json'], HS.expectedFiles(ROOT, { mode: 'full' })['workspace/opencode.json']);
  const full = generated('full');
  const index = generated('index');
  assert.strictEqual(HS.expectedFiles(ROOT, { mode: 'index' })['workspace/opencode.json'], HS.expectedFiles(ROOT, { mode: 'index' })['workspace/opencode.json'], 'stable');
  const ab = HS.agentSkills(ROOT, { file: 'x', skills: ['absorption'] })[0];
  const fullVl = full.agent['volume-liquidity-analyst'].prompt;
  const vl = index.agent['volume-liquidity-analyst'].prompt;
  assert.ok(fullVl.includes(`<skill name="absorption">\n${ab.body}\n</skill>`), 'full: embedded');
  assert.doesNotMatch(fullVl, /Look up as needed/, 'full: one load sentence, as before');
  assert.ok(!vl.includes('<skill name="absorption">'), 'index: not embedded');
  assert.ok(vl.includes('## Your skill index') && vl.includes(`- absorption: ${ab.description}`), 'index: one line, its description');
  assert.match(vl.replace(/\s+/g, ' '), /Your skills `vwap-volume-profile`, `session-timing`, `trader-process`, `tool-arguments`, `bar-briefing`, and `flow-reading` are below, already loaded \(Your skills, at the end\)\. Look up as needed: `levels-and-reactions`, `fair-value-gaps`, `momentum-and-volume`, `absorption`, `exhaustion`, `broker-bar-fields`, `contract-roll`, and `market-snapshot`, listed in Your skill index \(at the end\); read one with skill_lookup only when this cycle needs it\./);
  assert.match(vl, /`skill_lookup \{"skill": "<skill>", "role": "volume-liquidity-analyst"\}`/);
  assert.doesNotMatch(vl, /Required by the situation/);
  // Every other skill is one call away (skill_lookup's catalog): one short line in index mode, never the catalog.
  const OTHER = 'Other skills: `skill_lookup {}` lists them all.';
  assert.ok(OTHER.length <= 80);
  for (const a of HS.loadAgents(ROOT)) {
    assert.strictEqual(index.agent[a.name].prompt.split(OTHER).length - 1, a.index.length ? 1 : 0, `${a.name}: index mode`);
    assert.ok(!full.agent[a.name].prompt.includes(OTHER), `${a.name}: full mode`);
  }
  assert.match(vl, /- market-snapshot: [^\n]*\n\nOther skills: `skill_lookup \{\}` lists them all\.\n/, 'after the index');
  const rm = index.agent['risk-manager'].prompt;
  // Its situational skills embedded in its core: no lookup is asked of it. An analyst's still are.
  for (const s of ['confluence-counting', 'invalidation']) assert.ok(rm.includes(`<skill name="${s}">`), s);
  assert.doesNotMatch(rm, /Required by the situation/);
  assert.match(index.agent['market-structure-analyst'].prompt, /Required by the situation[^]*: `breakout`/);
  assert.ok(vl.length < fullVl.length);
  // The core is embedded in full in both modes: every skill the body says to load.
  for (const a of HS.loadAgents(ROOT)) {
    for (const d of HS.agentSkills(ROOT, { ...a, index: [] })) assert.ok(index.agent[a.name].prompt.includes(`<skill name="${d.name}">\n${d.body}\n</skill>`), `${a.name}: ${d.name}`);
    // A role without an index has the same prompt in both modes; one holding skill_lookup (denied the skill tool in index
    // mode: opencode's listing of every skill out of its prompt) is told, in one sentence, how to read another skill.
    const holds = a.tools.includes('mcp__harness__skill_lookup');
    if (!a.index.length) assert.strictEqual(index.agent[a.name].prompt, holds ? full.agent[a.name].prompt.replace("Read them here; don't load them again with the skill tool.", 'Read them here; others they name: skill_lookup.') : full.agent[a.name].prompt, a.name);
    if (!a.index.length && holds) assert.strictEqual(index.agent[a.name].permission.skill, 'deny', a.name);
  }
  // Only the prompts and the skill tool of the roles holding skill_lookup (denied in index mode: opencode.js
  // deniesSkillTool) differ between the modes: the other permissions, servers and the rest are the same.
  const roles = HS.loadAgents(ROOT);
  const roleNames = new Set(roles.map(a => a.name));
  const strip = c => JSON.stringify(c, (k, v) => (k === 'prompt' ? undefined : v));
  const roleSkill = c => Object.fromEntries([...roleNames].map(r => [r, c.agent[r].permission.skill]));
  assert.deepStrictEqual(roleSkill(index), Object.fromEntries(roles.map(a => [a.name, a.tools.includes('mcp__harness__skill_lookup') ? 'deny' : 'allow'])));
  assert.deepStrictEqual(roleSkill(full), Object.fromEntries([...roleNames].map(r => [r, 'allow'])));
  const withRoleSkill = (c, v) => ({ ...c, agent: Object.fromEntries(Object.entries(c.agent).map(([n, a]) => [n, roleNames.has(n) ? { ...a, permission: { ...a.permission, skill: v } } : a])) });
  // And the head trader's (and the session's) two skill keys: index mode embeds its skills in its own prompt and gives it
  // skill_lookup for the rest, the skill tool denied (head-prompt.js); full mode has no prompt of its own and the tool.
  const head = c => [c.permission.skill, c.permission.harness_skill_lookup, c.agent['fth-head-trader'].permission.skill, c.agent['fth-head-trader'].permission.harness_skill_lookup];
  assert.deepStrictEqual(head(index), ['deny', 'allow', 'deny', 'allow']);
  assert.deepStrictEqual(head(full), ['allow', 'deny', 'allow', 'deny']);
  assert.ok(index.agent['fth-head-trader'].prompt && !('prompt' in full.agent['fth-head-trader']));
  const fullHead = c => ({ ...c, permission: { ...c.permission, skill: 'allow', harness_skill_lookup: 'deny' }, agent: { ...c.agent, 'fth-head-trader': { ...c.agent['fth-head-trader'], permission: { ...c.agent['fth-head-trader'].permission, skill: 'allow', harness_skill_lookup: 'deny' } } } });
  assert.strictEqual(strip(fullHead(withRoleSkill(index, 'allow'))), strip(full));
});

test('agentPrompt: the one load sentence (core and index) stays one in full mode and becomes two in index mode', () => {
  const body = 'Do it.\n\nLoad the skills `a`, `c`, and `b`.';
  const docs = [{ name: 'a', body: 'A' }, { name: 'b', body: 'B' }, { name: 'c', body: 'C', description: 'about c' }];
  const agent = { name: 'r', body, skills: ['a', 'b'], index: ['c'] };
  const full = oc.agentPrompt({ ...agent, skillDocs: docs, skillPlan: RS.skillPlan(agent, docs, 'full') });
  assert.match(full, /Your skills `a`, `c`, and `b` are below, already loaded \(Your skills, at the end\)\.\n/);
  assert.match(full, /<skill name="c">\nC\n<\/skill>/);
  const index = oc.agentPrompt({ ...agent, skillDocs: docs, skillPlan: RS.skillPlan(agent, docs, 'index') });
  assert.match(index, /Your skills `a` and `b` are below, already loaded \(Your skills, at the end\)\. Look up as needed: `c`, listed in Your skill index/);
  assert.doesNotMatch(index, /<skill name="c">/);
  assert.match(index, /- c: about c/);
  assert.doesNotMatch(index, /Required by the situation/, 'no situational skill in this index');
  // A body without its load sentence can't be split: an error, never a prompt that still loads the index.
  assert.throws(() => oc.agentPrompt({ ...agent, body: 'Do it.', skillDocs: docs, skillPlan: RS.skillPlan(agent, docs, 'index') }), /no "Load the skills \.\.\." sentence/);
  // A role whose skills are all indexed: only the look-up sentence.
  const all = { ...agent, skills: [], index: ['a', 'b', 'c'] };
  assert.match(oc.agentPrompt({ ...all, skillDocs: docs, skillPlan: RS.skillPlan(all, docs, 'index') }), /Do it\.\n\nLook up as needed: `a`, `b`, and `c`, listed/);
});

// Each role's skills as main loads them (its role-skills before role-index existed): no default behaviour changes.
// Added since: bos-vs-choch (core) for the market-structure and trend-momentum analysts; cisd and fib-retracement
// (indexed) for the market-structure analyst; from the strategy-library split, strategy-scan and strategy-gate-checks
// for the trading roles that load strategy-library, and strategy-gate-checks and harness-root for the strategy
// researcher (which reads no scan; the trading roles get the root from the prompt). No role's prompt grows.
// From the gate-refusals and order-mechanics splits (tests/plugin/gate-refusals-split.test.js,
// tests/plugin/order-mechanics-split.test.js): each role loads the pieces its body uses. Both roles load order-types and
// order-mechanics. The risk manager (it places no order) takes gate-refusals-limits and gate-refusals-cycle (the size,
// risk, prop and FACTS refusals its checks name); the executor gate-refusals (the order itself) and
// gate-refusals-positions (managing a position): the limits and cycle rows are the head trader's to act on.
// From the split of the retired tool skill (tests/plugin/harness-tools-split.test.js): bar-briefing (core) for the analysts and the
// risk manager, and reason-check (core) for the risk manager (it references order-plan from its step 5). From its
// retirement: tool-arguments in place of the retired skill, and strategy-tools (core) for the roles that hold strategies tools.
// From the session-timing and strategy-authoring splits: news-blackouts and exchange-holidays in place of session-timing
// for the news analyst, contract-roll (indexed) for the volume-liquidity analyst, strategy-rules for the strategy researcher.
// From the prop and sizing split (tests/plugin/prop-sizing-split.test.js): micro-mini-specs (indexed) and
// prop-pacing-judgment (core) for the risk manager, which doesn't load prop-evaluator (the evaluator is the user's
// command; no step of the role reads it). From the multi-timeframe-analysis split: htf-to-ltf (core) and daily-bias
// (indexed) for the market-structure analyst. Retired since: market-structure and liquidity-concepts; market-snapshot is
// index-only; a role loads the skills their content went to where its body reads those fields (fair-value-gaps and the
// topic skills: skill-retire.test.js). The risk manager no longer loads broker-refusals: it sends no order, so a
// broker's refusal of one never reaches it (the executor keeps it). From feat/displacement: displacement (indexed) for the
// market-structure and trend-momentum analysts (the one strength rule of the breaks they read; the owner allows the growth).
// From feat/flow-first (the owner, 2026-12-14: "flow reading can refer to the other order flow concepts as link"):
// exhaustion (indexed) for the volume analyst, the concept flow-reading's step 5 links to.
const MAIN_SKILLS = {
  'market-structure-analyst': ['multi-timeframe-analysis', 'htf-to-ltf', 'daily-bias', 'market-snapshot', 'strategy-library', 'trader-process', 'trend-vs-range', 'bos-vs-choch', 'pullback-vs-reversal', 'breakout-vs-fakeout', 'levels-and-reactions', 'fair-value-gaps', 'candle-reading', 'rejection', 'breakout', 'cisd', 'displacement', 'fib-retracement', 'compression', 'tool-arguments', 'strategy-scan', 'strategy-gate-checks', 'bar-briefing', 'strategy-tools'],
  'news-calendar-analyst': ['news-blackouts', 'exchange-holidays', 'trader-process'],
  'risk-manager': ['position-sizing', 'prop-challenge-pacing', 'trading-agent-security', 'strategy-library', 'broker-mcp', 'order-types', 'order-mechanics', 'order-failures', 'trade-journal', 'gate-refusals-limits', 'gate-refusals-cycle', 'trader-process', 'confluence-counting', 'invalidation', 'tool-arguments', 'strategy-scan', 'strategy-gate-checks', 'bar-briefing', 'reason-check', 'strategy-tools', 'micro-mini-specs', 'prop-pacing-judgment'],
  'strategy-researcher': ['strategy-authoring', 'strategy-rules', 'strategy-library', 'strategy-gate-checks', 'harness-root'],
  'trade-executor': ['broker-mcp', 'order-types', 'order-mechanics', 'order-failures', 'order-rationale', 'trade-journal', 'gate-refusals', 'gate-refusals-positions', 'broker-refusals'],
  'trade-reviewer': ['trade-review', 'setup-expectancy'],
  'trend-momentum-analyst': ['trend-momentum-indicators', 'market-snapshot', 'strategy-library', 'trader-process', 'trend-vs-range', 'bos-vs-choch', 'momentum-and-volume', 'pullback-vs-reversal', 'displacement', 'tool-arguments', 'strategy-scan', 'strategy-gate-checks', 'bar-briefing', 'strategy-tools'],
  'volume-liquidity-analyst': ['vwap-volume-profile', 'session-timing', 'market-snapshot', 'trader-process', 'levels-and-reactions', 'momentum-and-volume', 'absorption', 'exhaustion', 'broker-bar-fields', 'contract-roll', 'tool-arguments', 'bar-briefing', 'fair-value-gaps', 'flow-reading'],
};

test('full mode: Claude (the canonical body), Codex and Qwen load the same skills as main for each role, in one load sentence; so does opencode', () => {
  const files = HS.expectedFiles(ROOT);
  const full = generated('full');
  const loads = text => {
    const m = /Load the\s+skills?\s+([^.]*)\./.exec(text.replace(/\s+/g, ' '));
    return m ? [...m[1].matchAll(/`([a-z-]+)`/g)].map(x => x[1]).sort() : null;
  };
  assert.deepStrictEqual(HS.loadAgents(ROOT).map(a => a.name).sort(), Object.keys(MAIN_SKILLS).sort());
  for (const [role, skills] of Object.entries(MAIN_SKILLS)) {
    const want = [...skills].sort();
    const claude = fs.readFileSync(path.join(ROOT, 'agents', `${role}.md`), 'utf8');
    const codex = files[`.codex/agents/${role}.toml`];
    const qwen = files[`qwen-extension/agents/${role}.md`];
    for (const [who, text] of [['Claude', claude], ['Codex', codex], ['Qwen', qwen]]) {
      assert.deepStrictEqual(loads(text), want, `${who} ${role}`);
      assert.doesNotMatch(text, /Look up as needed/, `${who} ${role}: no look-up sentence outside index mode`);
    }
    // Codex may read exactly those skill files.
    const readable = /except your skills \(([^)]*) under the harness root\)/.exec(codex);
    if (readable) assert.deepStrictEqual([...readable[1].matchAll(/skills\/([a-z-]+)\/SKILL\.md/g)].map(x => x[1]).sort(), want, `Codex ${role}: readable skills`);
    assert.deepStrictEqual([...full.agent[role].prompt.matchAll(/<skill name="([a-z-]+)">/g)].map(x => x[1]).sort(), want, `opencode ${role}: embedded`);
  }
});
