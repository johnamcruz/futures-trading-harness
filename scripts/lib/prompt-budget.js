'use strict';

/**
 * The prompt size budget: what the model is given, in bytes, measured on a tree and compared with the BASE branch's.
 * No size lives in code or in a test: growth is capped against the base (config/runner.json prompt.maxGrowthPct, with a
 * small floor for tiny items), and the few absolute ceilings are config keys too (prompt.headMaxBytes, prompt.rolesMaxBytes).
 * A prompt-changing change that grows an item past its cap fails until the one config key is edited on purpose
 * (visible in the diff); parallel changes no longer conflict on a number.
 *
 *   measure(root)                 { item: bytes } for the head prompt (opencode index mode), each role's prompt in full and
 *                                 index mode, the head trader's reading paths, its per-cycle load and the capped skills
 *   baseSizes(repo, ref)          measure() of the tree at `git merge-base HEAD <ref>` (git archive into a temp dir, removed);
 *                                 THROWS when the base cannot be read (fail closed; CI: fetch-depth 0)
 *   compare(base, head, cfg)      { rows, problems }: each item's growth over the base and every cap it passes; cfg is
 *                                 { maxGrowthPct, growthFloorBytes, headMaxBytes, rolesMaxBytes }
 *   allowed(base, cfg)            the most an item of `base` bytes may reach: the larger of base*(1+pct/100) and base+floor
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseFrontmatter } = require('./frontmatter');

const HEAD = 'head-prompt';
const ROLE = { full: 'role-full/', index: 'role-index/' };
/** The head trader's reading by path: the skills it reads besides the every-cycle load (trade-session split). */
/** The cycle's own skill, read on every path. */
const CYCLE_CORE = ['trade-session'];
const EVERY_CYCLE = ['multi-timeframe-analysis', 'strategy-library', 'strategy-scan', 'strategy-gate-checks', 'trader-process', 'htf-to-ltf', 'autonomous-trading'];
const PATHS = {
  'full cycle, no candidate': ['role-round', 'setup-judgment', 'day-context'],
  'lean cycle': ['lean-cycle'],
  'managing a position': ['manage-position'],
  'worst entry': ['leftover-orders', 'role-round', 'setup-judgment', 'day-context', 'trade-plan', 'entry-outcome'],
};
/** What the head trader loads every cycle (trade-session step 0, the strategy skills apart). */
const CYCLE_LOAD = ['confluence-counting', 'htf-to-ltf', 'multi-timeframe-analysis', 'trade-lifecycle', 'trade-session', 'trader-process'];
/** Skills embedded in prompts whose size is watched: how each is measured (the whole file, or the body after the frontmatter). */
const SKILLS = { 'trader-process': 'file', 'flow-reading': 'body', 'take-profit': 'body', 'gex-regime': 'body', 'broker-bar-fields': 'body', displacement: 'body' };

const bytes = text => Buffer.byteLength(text);
const flat = t => t.replace(/\s+/g, ' ');

/** { item: bytes } on the tree at `root`: the same prompts and files the order gate, the runner and opencode read from it. */
function measure(root) {
  const HS = require('./harness-sync');
  const { HEAD_AGENT } = require('./head-prompt');
  const out = {};
  const file = rel => fs.readFileSync(path.join(root, rel), 'utf8');
  const size = rel => fs.statSync(path.join(root, rel)).size;
  const index = JSON.parse(HS.expectedFiles(root)['workspace/opencode.json']).agent;
  out[HEAD] = bytes(index[HEAD_AGENT].prompt);
  for (const mode of Object.keys(ROLE)) {
    const agents = mode === 'index' ? index : JSON.parse(HS.opencodeJson(root, { mode })).agent;
    for (const [role, a] of Object.entries(agents)) if (role !== HEAD_AGENT && a.prompt) out[`${ROLE[mode]}${role}`] = bytes(a.prompt);
  }
  const common = [...CYCLE_CORE, ...EVERY_CYCLE].reduce((n, s) => n + size(`skills/${s}/SKILL.md`), 0);
  for (const [name, pieces] of Object.entries(PATHS)) {
    out[`path/${name}`] = size('workspace/AGENTS.md') + common + pieces.reduce((n, s) => n + size(`skills/${s}/SKILL.md`), 0);
  }
  out['head-cycle-load'] = CYCLE_LOAD.reduce((n, s) => n + bytes(file(`skills/${s}/SKILL.md`)), 0);
  for (const [name, kind] of Object.entries(SKILLS)) {
    const text = file(`skills/${name}/SKILL.md`);
    out[`skill/${name}`] = bytes(kind === 'file' ? text : parseFrontmatter(text).body);
  }
  const SS = require('./situational-skills');
  out['section/flow-reading'] = bytes(flat(SS.sectionOf(root, SS.SECTIONS.flow)));
  return out;
}

const allowed = (base, cfg) => {
  const pct = base + Math.floor(base * cfg.maxGrowthPct / 100);
  const floor = base + cfg.growthFloorBytes;
  return pct > floor ? pct : floor;
};

/** The ceiling of an item from cfg, or undefined when it has none (growth against the base is its only cap). */
function ceilingOf(item, cfg) {
  if (item === HEAD) return cfg.headMaxBytes;
  for (const p of Object.values(ROLE)) if (item.startsWith(p)) return (cfg.rolesMaxBytes || {})[item.slice(p.length)];
  return undefined;
}

/** Every role item must have a ceiling in cfg (a role missing from the map is a problem, never a pass). */
function compare(base, head, cfg) {
  const rows = [];
  const problems = [];
  for (const [item, now] of Object.entries(head)) {
    const was = Object.prototype.hasOwnProperty.call(base, item) ? base[item] : null;
    const cap = was === null ? null : allowed(was, cfg);
    const ceiling = ceilingOf(item, cfg);
    rows.push({ item, base: was, head: now, allowed: cap, ceiling: ceiling === undefined ? null : ceiling });
    if (cap !== null && now > cap) problems.push(`${item}: ${now} bytes, ${now - was} over the base's ${was} (the cap is ${cap}: prompt.maxGrowthPct ${cfg.maxGrowthPct}%, floor ${cfg.growthFloorBytes}); raise it on purpose in config/runner.json`);
    if (item.startsWith(ROLE.full) || item.startsWith(ROLE.index) || item === HEAD) {
      if (ceiling === undefined) problems.push(`${item}: no ceiling in config/runner.json (prompt.${item === HEAD ? 'headMaxBytes' : 'rolesMaxBytes'})`);
      else if (now > ceiling) problems.push(`${item}: ${now} bytes, over the ceiling ${ceiling} in config/runner.json`);
    }
  }
  return { rows, problems };
}

/** The base's tree sizes; throws when the base cannot be read. The temp tree is always removed. */
function baseSizes(repo, ref = 'origin/main') {
  const git = (args, opts = {}) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: Infinity, ...opts });
  const mb = git(['merge-base', 'HEAD', ref]);
  if (mb.status !== 0) throw new Error(`the base branch can't be read (git merge-base HEAD ${ref}: ${(mb.stderr || '').trim() || mb.status}): fetch ${ref} (CI: actions/checkout fetch-depth: 0)`);
  const base = mb.stdout.trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fth-prompt-base-'));
  try {
    const ar = git(['archive', '--format=tar', base, '--', '.', ':(exclude)tests', ':(exclude)docs'], { encoding: 'buffer' });
    if (ar.status !== 0) throw new Error(`the base ${base} can't be exported: ${String(ar.stderr || '').trim()}`);
    const tar = spawnSync('tar', ['-x', '-C', dir], { input: ar.stdout });
    if (tar.status !== 0) throw new Error(`the base ${base} can't be unpacked: ${String(tar.stderr || '').trim()}`);
    return measure(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { HEAD, ROLE, PATHS, EVERY_CYCLE, CYCLE_LOAD, SKILLS, measure, baseSizes, compare, allowed };
