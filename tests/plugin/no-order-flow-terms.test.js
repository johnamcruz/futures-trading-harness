'use strict';

// The harness knows nothing about order flow (CLAUDE.md, "Separation of work": the broker servers compute
// it and put it on their bars; the harness passes bar fields through and strategies read them with
// field("path")). This test keeps it so: the harness's code and what it teaches the agents (scripts,
// hooks, agents, skills, rules, commands, and the adapters generated from them) never name order-flow
// terms. Strategy documents name the broker's fields as data (strategies/), mcp-configs/brokers.json links
// the servers and their settings, and docs/ holds the neutral notes; none of those is scanned.
// No exceptions but one, narrow and shrink-only (owner-approved 2026-12-02, "order flow reading has all of it and
// the others only reference it"): the one skill that holds all order-flow knowledge, skills/flow-reading/SKILL.md (its name
// and description stay clear of the terms, so every reference passes), and the generated file that embeds its text,
// workspace/opencode.json (the opencode role prompts): only that exact embedded text is excused there, any other
// line of it is scanned. Even in the skill only five plain terms are excused (OFI, order flow, footprint, imbalance,
// cumulative delta); every identifier (bv, sv, ofiTrade, includeOrderFlow, order_flow, bar_delta, ...) stays forbidden
// there. CARVE_OUT is pinned below, may only shrink, and is compared with the base branch's (git merge-base HEAD
// origin/main) so widening it and editing its own pin fails; a path in it that no longer needs it fails too.
// Every other file keeps the guard: a hit is fixed, never excused. A skill that must say bars carry extra
// fields says it generically.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { listFiles, normalize, isBinary } = require('./platform-scan');

const REPO = path.resolve(__dirname, '..', '..');

/** Forbidden terms (case-insensitive), each with a sample that must be caught. */
const TERMS = [
  { re: '\\bofi\\b', sample: 'ofi(5)' },
  { re: '(?:(?<![A-Za-z])(?:order|ORDER)|Order)(?:[._-]*|\\s+)(?:flow|Flow|FLOW)', sample: 'Order-Flow', cs: true },
  { re: '\\bbv\\b', sample: 'b.bv' },
  { re: '\\bsv\\b', sample: 'b.sv' },
  { re: '(?:(?<![A-Za-z])(?:buy|BUY)|Buy)(?:[._-]*|\\s+)(?:volume|Volume|VOLUME)', sample: 'buy volume', cs: true },
  { re: '(?:(?<![A-Za-z])(?:sell|SELL)|Sell)(?:[._-]*|\\s+)(?:volume|Volume|VOLUME)', sample: 'sell-volume', cs: true },
  { re: 'bar_?delta', sample: 'barDelta' },
  { re: 'aggressor', sample: 'aggressor' },
  { re: 'footprint', sample: 'footprint' },
  { re: 'includeOrderFlow', sample: 'includeOrderFlow' },
  { re: 'flowWindows', sample: 'flowWindows' },
  { re: 'ofiTrade', sample: 'ofiTrade' },
  { re: 'ofiQuote', sample: 'ofiQuote' },
  { re: '\\bimbalance\\b', sample: 'Imbalance' },
  { re: 'cum(?:ulative)?[\\s-]?delta', sample: 'cumulative delta' },
];
// Most terms match in any case. The word pairs (order flow, buy/sell volume) are case-sensitive, so a camelCase or
// snake_case prefix (hasOrderFlow, HAS_ORDER_FLOW) is caught while a word that only ends in the letters (border, rebuy) is not.
const ANY_CASE = new RegExp(TERMS.filter(t => !t.cs).map(t => t.re).join('|'), 'i');
const EXACT_CASE = new RegExp(TERMS.filter(t => t.cs).map(t => t.re).join('|'));
const FORBIDDEN = {
  test: text => ANY_CASE.test(text) || EXACT_CASE.test(text),
  match: text => text.match(ANY_CASE) || text.match(EXACT_CASE),
};

/** The harness's code and its agent-facing text, canonical and generated. */
const SCOPE = /^(?:scripts|hooks|agents|skills|rules|commands|workspace|\.codex|qwen-extension)\//;

/** The carve-out: the one skill file, and the generated file that embeds its text (only that text is excused there). Shrink-only. */
const SKILL_FILE = 'skills/flow-reading/SKILL.md';
const EMBEDDED_IN = 'workspace/opencode.json';
const CARVE_OUT = Object.freeze([SKILL_FILE, EMBEDDED_IN]);

/** The only plain terms the carve-out excuses (spaced prose forms; identifiers such as order_flow, ofiTrade, bv stay forbidden). */
// Each is bounded (not inside an identifier, a path or a dotted name): footprintData, FOOTPRINT_CELLS, bar.footprint.cells, order-flow.x stay forbidden.
const EXCUSED = [/(?<![\w.])ofi(?!\w|\.\w)/gi, /(?<![\w.])order[ -]flow(?!\w|\.\w)/gi, /(?<![\w.])footprint(?!\w|\.\w)/gi, /(?<![\w.])imbalance(?!\w|\.\w)/gi, /(?<![\w.])cum(?:ulative)?[ -]delta(?!\w|\.\w)/gi];
const excuse = text => EXCUSED.reduce((s, re) => s.replace(re, ' '), text);

/** The skill's body as a generated JSON string holds it (escaped), the one text excused in EMBEDDED_IN. */
const embeddedText = read => {
  const raw = normalize(read(SKILL_FILE).toString('utf8'));
  const body = raw.slice(raw.indexOf('\n---\n', 3) + 5).trim();
  return JSON.stringify(body).slice(1, -1);
};

/** Lines in scope that name an order-flow term: `file:line: term`. Paths are checked too. */
function scan(files, read, { carve = true } = {}) {
  const hits = [];
  for (const file of files) {
    if (!SCOPE.test(file)) continue;
    if (FORBIDDEN.test(normalize(file))) hits.push(`${file}: the path names order flow`);
    const buf = read(file);
    if (isBinary(file, buf)) continue;
    let body = normalize(buf.toString('utf8'));
    if (carve && file === SKILL_FILE) body = excuse(body);
    if (carve && file === EMBEDDED_IN) { /* JSON escapes (backslash-n) are separators */ const e = embeddedText(read); body = body.split(e).join(excuse(e.replace(/\\[ntr]/g, '  '))); }
    body.split('\n').forEach((text, i) => {
      // An escaped newline or tab in a string (JSON, code) separates words as the real one does.
      const m = FORBIDDEN.match(text.replace(/\\[ntr]/g, ' '));
      if (m) hits.push(`${file}:${i + 1}: ${m[0]}`);
    });
  }
  return hits;
}

test('every order-flow term is caught, in any case', () => {
  for (const t of TERMS) {
    assert.ok(FORBIDDEN.test(t.sample), t.sample);
    assert.ok(FORBIDDEN.test(t.sample.toUpperCase()), t.sample.toUpperCase());
  }
  // Spellings a regression would use.
  for (const miss of ['{ order_flow: 1 }', 'ORDER_FLOW', 'order  flow', 'orderflow', 'buy_volume', 'b.bv - b.sv', 'sell_volume', 'the aggressor side', 'a footprint chart', 'bar_delta', 'order.flow', 'buy volume', 'sell-volume', 'sellVolume', 'order_-_flow', 'HAS_ORDER_FLOW', 'x_order_flow', 'SELL_VOLUME_X', 'includeOrderFlow', 'hasOrderFlow', 'getOrderFlow', 'liveBuyVolume', 'totalSellVolume', 'Order Flow', 'ORDER-FLOW']) assert.ok(FORBIDDEN.test(miss), miss);
  // Words that only contain a term's letters are not hits.
  for (const ok of ['ofi_absorption', 'profile', 'workflow', 'delta of the stop', 'field("a.b")', 'bvx', 'svc', 'volume', 'flow strategies']) assert.ok(!FORBIDDEN.test(ok), ok);
  // Prose that only puts the words side by side: separators are spaces, or dots, hyphens and underscores, never mixed with punctuation.
  for (const ok of ['border flow', 'reorder flow', 'in order, flow', 'the bracket order. Flow', 'cash flow', 'rebuy volume', 'oversell volume']) assert.ok(!FORBIDDEN.test(ok), ok);
});

test('an order-flow term in harness code or a skill fails; strategies, docs and brokers.json may name them', () => {
  const files = {
    'scripts/lib/trading/x.js': "const v = ofi(bars, 5);\n",
    'skills/x/SKILL.md': '# X\n\nRead the OFI of the last bar.\n',
    'hooks/hooks.json': '{ "a": "x\\norder flow" }\n',
    'agents/x.md': 'the book imbalance\n',
    'scripts/orderflow.js': "'use strict';\n",
    'workspace/AGENTS.md': 'includeOrderFlow\n',
    'strategies/ofi/STRATEGY.md': '- field("flow.windows.5.ofiTrade") >= 0.3\n',
    'docs/ORDER-FLOW.md': '# Order flow\n',
    'mcp-configs/brokers.json': '"X_BARS_ORDER_FLOW"\n',
    'tests/lib/x.test.js': 'ofi\n',
    'scripts/lib/a.js': 'const c = { order_flow: 1 };\n',
    'scripts/lib/b.js': 'if (ORDER_FLOW) x();\n',
    'rules/trading/x.md': 'Read the order  flow.\n',
    'scripts/lib/c.js': 'const v = b.bv - b.sv;\n',
    'commands/x.md': 'the buy_volume column\n',
    'skills/y/SKILL.md': 'the aggressor side\n',
    'skills/z/SKILL.md': 'a footprint chart\n',
  };
  const hits = scan(Object.keys(files), f => Buffer.from(files[f]));
  assert.deepStrictEqual(hits.sort(), [
    'agents/x.md:1: imbalance',
    'commands/x.md:1: buy_volume',
    'hooks/hooks.json:1: order flow',
    'rules/trading/x.md:1: order  flow',
    'scripts/lib/a.js:1: order_flow',
    'scripts/lib/b.js:1: ORDER_FLOW',
    'scripts/lib/c.js:1: bv',
    'scripts/lib/trading/x.js:1: ofi',
    'scripts/orderflow.js: the path names order flow',
    'skills/x/SKILL.md:3: OFI',
    'skills/y/SKILL.md:1: aggressor',
    'skills/z/SKILL.md:1: footprint',
    'workspace/AGENTS.md:1: includeOrderFlow',
  ]);
});

test('the harness names no order-flow term (scripts, hooks, agents, skills, rules, commands, generated adapters)', () => {
  const { files } = listFiles(REPO);
  assert.ok(files.some(f => f.startsWith('scripts/lib/')) && files.some(f => f.startsWith('skills/')), 'the scan sees the harness');
  assert.deepStrictEqual(scan(files, f => fs.readFileSync(path.join(REPO, f))), []);
});

test('the carve-out covers only the one skill and the text it embeds in the generated file, and only shrinks', () => {
  assert.deepStrictEqual([...CARVE_OUT], ['skills/flow-reading/SKILL.md', 'workspace/opencode.json'], 'pinned: a path is only ever removed');
  const skill = '---\nname: flow-reading\n---\n\n# Order Flow Reading\n\nRead the cumulative delta and the OFI.\n';
  const body = JSON.stringify('# Order Flow Reading\n\nRead the cumulative delta and the OFI.').slice(1, -1);
  const files = {
    [SKILL_FILE]: skill,
    [EMBEDDED_IN]: `{ "prompt": "x\\n<skill name=\\"flow-reading\\">\\n${body}\\n</skill>" }\n`,
    'skills/flow-reading/EXTRA.md': 'the OFI\n',
    'skills/flow-reading-2/SKILL.md': 'the footprint\n',
    'skills/other/SKILL.md': 'the book imbalance\n',
    'agents/volume-liquidity-analyst.md': 'cumulative delta\n',
    '.codex/agents/volume-liquidity-analyst.toml': 'the aggressor\n',
    'workspace/AGENTS.md': 'the OFI\n',
    'workspace/other.json': '"the OFI"\n',
  };
  const read = f => Buffer.from(files[f]);
  const names = Object.keys(files);
  assert.deepStrictEqual(scan(names, read).map(h => h.split(':')[0]).sort(), [
    '.codex/agents/volume-liquidity-analyst.toml', 'agents/volume-liquidity-analyst.md', 'skills/flow-reading-2/SKILL.md', 'skills/flow-reading/EXTRA.md', 'skills/other/SKILL.md', 'workspace/AGENTS.md', 'workspace/other.json']);
  // The generated file: the embedded text is excused, any other line of it is not (the same text outside the skill's own embed fails).
  const loose = { ...files, [EMBEDDED_IN]: `{ "prompt": "the OFI and the ${body}" }\n` };
  assert.ok(scan([EMBEDDED_IN, SKILL_FILE], f => Buffer.from(loose[f])).some(h => h.startsWith(`${EMBEDDED_IN}:`)), 'a term on the same line as the embedded text is a hit');
  assert.deepStrictEqual(scan([EMBEDDED_IN, SKILL_FILE], read), [], 'the embedded text alone is excused');
  const stray = { ...files, [EMBEDDED_IN]: `{ "prompt": "the OFI", "skill": "${body}" }\n` };
  assert.ok(scan([EMBEDDED_IN, SKILL_FILE], f => Buffer.from(stray[f])).some(h => h.startsWith(`${EMBEDDED_IN}:`)), 'a term beside the embedded text is a hit');
  // Without the carve-out every carved path hits: none is carried that no longer needs it.
  const { files: repo } = listFiles(REPO);
  const bare = scan(CARVE_OUT.filter(f => repo.includes(f)), f => fs.readFileSync(path.join(REPO, f)), { carve: false });
  for (const f of CARVE_OUT) assert.ok(bare.some(h => h.startsWith(`${f}:`)), `${f} no longer needs its carve-out`);
  // The real repo: the generated file's remaining text is clean (the scan above covers it), and no other file names a term.
  const hits = scan(repo, f => fs.readFileSync(path.join(REPO, f)));
  assert.deepStrictEqual(hits.filter(h => !CARVE_OUT.some(c => h.startsWith(`${c}:`))), []);
});

/** The base branch's test file text (git merge-base HEAD origin/main); throws when the base can't be read. */
function baseText(repo = REPO) {
  const run = args => { const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${(r.stderr || '').trim()}`); return r.stdout; };
  const base = run(['merge-base', 'HEAD', 'origin/main']).trim();
  return run(['show', `${base}:tests/plugin/no-order-flow-terms.test.js`]);
}

/**
 * The paths a test file's CARVE_OUT lists (literals, or constants it defines as string literals). Null when the file has no carve-out
 * yet (the change that brings the rule); a file that has one but whose block no longer parses THROWS (fails closed: a reformat must
 * not let a later widening through the shrink-only check).
 */
function carveOutOf(text) {
  if (!/const CARVE_OUT\b/.test(text)) return null;
  const m = /const CARVE_OUT = Object\.freeze\(\[([^\]]*)\]\)/.exec(text);
  if (!m) throw new Error('the base branch\'s CARVE_OUT block no longer parses: the shrink-only check cannot compare with it');
  return m[1].split(',').map(s => s.trim()).filter(Boolean).map(tok => {
    const lit = /^'([^']+)'$/.exec(tok);
    if (lit) return lit[1];
    const def = new RegExp(`const ${tok} = '([^']+)'`).exec(text);
    if (!def) throw new Error(`the base branch's CARVE_OUT entry ${tok} no longer resolves`);
    return def[1];
  });
}

/** The excused terms (as regex source/flags text) a test file's EXCUSED lists; null when it has none yet; throws when its block no longer parses. */
function excusedOf(text) {
  if (!/const EXCUSED\b/.test(text)) return null;
  const m = /const EXCUSED = \[([^;]*)\];/.exec(text);
  if (!m) throw new Error('the base branch\'s EXCUSED block no longer parses: the shrink-only check cannot compare with it');
  const items = m[1].split(/,\s*(?=\/)/).map(s => s.trim()).filter(Boolean);
  if (!items.length || !items.every(s => /^\/.+\/[a-z]*$/.test(s))) throw new Error('the base branch\'s EXCUSED entries no longer parse');
  return items;
}

test('the carve-out and the excused terms only shrink against the base branch (git merge-base HEAD origin/main); an unreadable or unparseable base fails closed', () => {
  assert.deepStrictEqual(carveOutOf("const A = 'a.md';\nconst CARVE_OUT = Object.freeze([A, 'b.md']);"), ['a.md', 'b.md']);
  assert.strictEqual(carveOutOf('nothing here'), null);
  assert.throws(() => carveOutOf('const CARVE_OUT = [A];'), /no longer parses/);
  assert.throws(() => carveOutOf('const CARVE_OUT = Object.freeze([A]);'), /no longer resolves/);
  assert.deepStrictEqual(excusedOf('const EXCUSED = [/\\bofi\\b/gi, /footprint/gi];'), ['/\\bofi\\b/gi', '/footprint/gi']);
  assert.strictEqual(excusedOf('nothing here'), null);
  assert.throws(() => excusedOf('const EXCUSED = makeThem();'), /no longer parses/);
  assert.throws(() => excusedOf('const EXCUSED = [notARegex];'), /no longer parse/);
  const text = baseText(); // throws when the base can't be read (CI checks out with fetch-depth: 0)
  const base = carveOutOf(text);
  if (base !== null) for (const p of CARVE_OUT) assert.ok(base.includes(p), `${p} is not in the base branch's carve-out: it only shrinks`);
  const baseExcused = excusedOf(text);
  if (baseExcused !== null) for (const re of EXCUSED) assert.ok(baseExcused.includes(String(re)), `${re} is not among the base branch's excused terms: they only shrink`);
});

test('the excused terms are only the five plain ones: identifiers stay forbidden even in the skill and its embedded text', () => {
  const skill = '---\nname: flow-reading\n---\n\nThe OFI, order flow, footprint, imbalance and cumulative delta are fine here.\n';
  const ok = { [SKILL_FILE]: skill };
  assert.deepStrictEqual(scan([SKILL_FILE], f => Buffer.from(ok[f])), []);
  for (const bad of ['footprintData', 'FOOTPRINT_CELLS', 'bar.footprint.cells', 'order-flow.x', 'bar.imbalance.value', 'the ofiTrade field', 'includeOrderFlow', 'b.bv', 'b.sv', 'order_flow', 'bar_delta', 'the aggressor side', 'buy volume', 'ORDER_FLOW', 'flowWindows']) {
    const files = { [SKILL_FILE]: `${skill}${bad}\n` };
    assert.ok(scan([SKILL_FILE], f => Buffer.from(files[f])).length === 1, `${bad} is still forbidden in the skill`);
  }
  const body = JSON.stringify('x OFI y').slice(1, -1);
  const emb = { [SKILL_FILE]: '---\nname: flow-reading\n---\n\nx OFI y\n', [EMBEDDED_IN]: `{ "p": "${body}" }\n{ "q": "ofiTrade" }\n` };
  const hits = scan([EMBEDDED_IN, SKILL_FILE], f => Buffer.from(emb[f]));
  assert.deepStrictEqual(hits.map(h => h.split(':')[0]), [EMBEDDED_IN], 'an identifier in the generated file is a hit; the embedded plain terms are not');
});
