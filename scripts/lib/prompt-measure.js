'use strict';

/**
 * The measuring half of prompt-budget.js, run as a child process (`node prompt-measure.js <root>`): every module it needs is
 * required FROM <root>, so a tree is measured with its own code and its own data (the base branch's too), in a fresh module graph.
 * Prints { item: bytes } as JSON. Items (named in prompt-budget.js): the head prompt, each role's prompt in both modes, the head
 * trader's reading paths and per-cycle load, the watched skills, the flow-reading section.
 */

const fs = require('fs');
const path = require('path');

const root = path.resolve(process.argv[2] || '.');
const lib = name => require(path.join(root, 'scripts', 'lib', name));
const { LISTS } = require('./prompt-budget-items');

const bytes = text => Buffer.byteLength(text);
const flat = t => t.replace(/\s+/g, ' ');
const file = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const size = rel => fs.statSync(path.join(root, rel)).size;

const HS = lib('harness-sync');
const { HEAD_AGENT } = lib('head-prompt');
const { parseFrontmatter } = lib('frontmatter');
const SS = lib('situational-skills');
const out = {};
const generated = mode => JSON.parse(HS.expectedFiles(root, { mode })['workspace/opencode.json']).agent;
const index = generated('index');
out[LISTS.HEAD] = bytes(index[HEAD_AGENT].prompt);
for (const [mode, prefix] of Object.entries(LISTS.ROLE)) {
  const agents = mode === 'index' ? index : generated(mode);
  for (const [role, a] of Object.entries(agents)) if (role !== HEAD_AGENT && a.prompt) out[`${prefix}${role}`] = bytes(a.prompt);
}
const common = [...LISTS.CYCLE_CORE, ...LISTS.EVERY_CYCLE].reduce((n, s) => n + size(`skills/${s}/SKILL.md`), 0);
for (const [name, pieces] of Object.entries(LISTS.PATHS)) {
  out[`path/${name}`] = size('workspace/AGENTS.md') + common + pieces.reduce((n, s) => n + size(`skills/${s}/SKILL.md`), 0);
}
out['head-cycle-load'] = LISTS.CYCLE_LOAD.reduce((n, s) => n + bytes(file(`skills/${s}/SKILL.md`)), 0);
for (const [name, kind] of Object.entries(LISTS.SKILLS)) {
  const text = file(`skills/${name}/SKILL.md`);
  out[`skill/${name}`] = bytes(kind === 'file' ? text : parseFrontmatter(text).body);
}
for (const [name, key] of Object.entries(LISTS.SECTIONS)) out[`section/${name}`] = bytes(flat(SS.sectionOf(root, SS.SECTIONS[key])));
process.stdout.write(JSON.stringify(out));
