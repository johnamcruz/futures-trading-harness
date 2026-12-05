'use strict';

/**
 * The measuring half of prompt-budget.js, run as a child process (`node prompt-measure.js <root>`): every module it needs is
 * required FROM <root>, so a tree is measured with its own code and its own data, in a fresh module graph. The lists of what to
 * measure are the tree's own (<root>/scripts/lib/prompt-budget-items.js) when it has one, else this checkout's.
 * Prints { items: { name: bytes }, unmeasured: { name: why } } as JSON. The head prompt and the roles' prompts are the generated
 * files: a tree that cannot produce them is a failure (exit 1, one line). Every other item is measured on its own: one this tree
 * cannot produce (a missing file, a renamed function) is reported in `unmeasured`, never a stack trace.
 */

const fs = require('fs');
const path = require('path');

const root = path.resolve(process.argv[2] || '.');
const lib = name => require(path.join(root, 'scripts', 'lib', name));
const mine = require('./prompt-budget-items').LISTS;
const own = (() => { try { return require(path.join(root, 'scripts', 'lib', 'prompt-budget-items')).LISTS || {}; } catch { return {}; } })();
const LISTS = new Proxy({}, { get: (_, k) => (own[k] !== undefined ? own[k] : mine[k]) });

const bytes = text => Buffer.byteLength(text);
const flat = t => t.replace(/\s+/g, ' ');
const file = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const size = rel => fs.statSync(path.join(root, rel)).size;
const out = {};
const unmeasured = {};
const item = (name, fn) => { try { out[name] = fn(); } catch (e) { unmeasured[name] = String((e && e.message) || e).split('\n')[0]; } };

try {
  const HS = lib('harness-sync');
  const { HEAD_AGENT } = lib('head-prompt');
  const generated = mode => JSON.parse(HS.expectedFiles(root, { mode })['workspace/opencode.json']).agent;
  const index = generated('index');
  out[LISTS.HEAD] = bytes(index[HEAD_AGENT].prompt);
  for (const [mode, prefix] of Object.entries(LISTS.ROLE)) {
    const agents = mode === 'index' ? index : generated(mode);
    for (const [role, a] of Object.entries(agents)) if (role !== HEAD_AGENT && a.prompt) out[`${prefix}${role}`] = bytes(a.prompt);
  }
} catch (e) {
  process.stderr.write(`the generated prompts can't be produced: ${String((e && e.message) || e).split('\n')[0]}\n`);
  process.exit(1);
}

for (const [name, pieces] of Object.entries(LISTS.PATHS)) {
  item(`path/${name}`, () => size('workspace/AGENTS.md') + [...LISTS.CYCLE_CORE, ...LISTS.EVERY_CYCLE, ...pieces].reduce((n, s) => n + size(`skills/${s}/SKILL.md`), 0));
}
item('head-cycle-load', () => LISTS.CYCLE_LOAD.reduce((n, s) => n + bytes(file(`skills/${s}/SKILL.md`)), 0));
for (const [name, kind] of Object.entries(LISTS.SKILLS)) {
  item(`skill/${name}`, () => { const text = file(`skills/${name}/SKILL.md`); return bytes(kind === 'file' ? text : lib('frontmatter').parseFrontmatter(text).body); });
}
for (const [name, key] of Object.entries(LISTS.SECTIONS)) {
  item(`section/${name}`, () => { const SS = lib('situational-skills'); return bytes(flat(SS.sectionOf(root, SS.SECTIONS[key]))); });
}
// Text blocks the skills carry and a cycle prompt adds: the PLAN and READ templates, the sentence that names the PLAN.
const block = (rel, label) => { const m = new RegExp('```text\\n' + label + ':\\n([^`]*)```').exec(file(rel)); if (!m) throw new Error(`no ${label} block in ${rel}`); return m[1].trim().split('\n'); };
item('block/plan-template', () => bytes(`PLAN:\n${block(`skills/${LISTS.BLOCKS.plan}/SKILL.md`, 'PLAN').filter(l => !l.startsWith('STATE: ')).join('\n')}`));
item('block/read-template', () => bytes(`READ:\n${block(`skills/${LISTS.BLOCKS.read}/SKILL.md`, 'READ').join('\n')}`));
item('prompt-added/plan', () => {
  const A = lib('autotrader');
  const text = A.prompts(A.validateConfig({ harness: 'claude', premarketAt: '', account: '7' }), new Date('2026-04-27T14:33:05Z'), '/r').trade('MNQ');
  return bytes(/( Write the [\w-]+ skill's PLAN [^.]*\.)/.exec(text)[1]);
});
process.stdout.write(JSON.stringify({ items: out, unmeasured }));
