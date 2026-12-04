'use strict';

/**
 * The prompt size budget: what the model is given, in bytes, measured on a tree and compared with the BASE branch's.
 * No size lives in code or in a test. Growth over the base is deliberate and expires: an item may grow only up to an entry of
 * config/runner.json prompt.approvedGrowth ({ base, max, why }) whose base is exactly the base's measured size, so after a merge
 * the entry no longer applies (and a test notes it, to delete). Every item also has an absolute ceiling in config (headMaxBytes,
 * rolesMaxBytes, itemsMaxBytes), the measured size plus a small headroom. Parallel changes no longer conflict on a number.
 *
 *   measure(root)                 { item: bytes } for the head prompt (opencode index mode), each role's prompt in full and
 *                                 index mode, the head trader's reading paths and per-cycle load, the watched skills and the
 *                                 quoted section; measured by the tree's OWN code in a child process (prompt-measure.js)
 *   baseSizes(repo, ref, {tmp})   measure() of the tree at `git merge-base HEAD <ref>` (git archive into a temp dir under tmp,
 *                                 removed); THROWS when the base cannot be read or measured (fail closed; CI: fetch-depth 0)
 *   compare(base, head, cfg)      { rows, problems, notes }: growth without an approved entry, a ceiling passed or missing, a typo'd
 *                                 entry (problems); an entry that no longer applies (notes)
 *   allowed(item, base, cfg)      the most an item of `base` bytes may reach: its approvedGrowth max when that entry's base is this one
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { LISTS } = require('./prompt-budget-items');

const HEAD = LISTS.HEAD;
const ROLE = LISTS.ROLE;
const { PATHS, EVERY_CYCLE, CYCLE_CORE, CYCLE_LOAD, SKILLS, SECTIONS } = LISTS;
const PROBE = path.join(__dirname, 'prompt-measure.js');

/**
 * { item: bytes } on the tree at `root`, measured by that tree's own code in a child process (a fresh module graph):
 * the same prompts the order gate, the runner and opencode read from it. Throws when the tree cannot be measured.
 */
function measure(root) {
  const r = spawnSync(process.execPath, [PROBE, root], { cwd: root, encoding: 'utf8', maxBuffer: Infinity });
  if (r.status !== 0) throw new Error(`the prompts of ${root} can't be measured: ${(r.stderr || r.error || r.status).toString().trim().split('\n').slice(-3).join(' | ')}`);
  return JSON.parse(r.stdout);
}

/** The most an item may reach over `base` bytes: its approved growth when the entry applies from exactly this base, else the base. */
function allowed(item, base, cfg) {
  const e = (cfg.approvedGrowth || {})[item];
  return e && e.base === base ? e.max : base;
}

/** The ceiling of an item from cfg, or undefined when it has none. */
function ceilingOf(item, cfg) {
  if (item === HEAD) return cfg.headMaxBytes;
  for (const [mode, p] of Object.entries(ROLE)) if (item.startsWith(p)) return ((cfg.rolesMaxBytes || {})[mode] || {})[item.slice(p.length)];
  return (cfg.itemsMaxBytes || {})[item];
}

/**
 * Growth over the base is deliberate: an item may exceed its base size only up to an approvedGrowth entry that names that base
 * size (it expires when the base moves). Every item has an absolute ceiling. Returns { rows, problems, notes }: a note is an
 * entry that no longer applies (its base differs from the measured one) and is to be deleted; an entry for an item that is
 * not measured at all is a problem (a typo).
 */
function compare(base, head, cfg) {
  const rows = [];
  const problems = [];
  const notes = [];
  for (const [item, now] of Object.entries(head)) {
    const was = Object.prototype.hasOwnProperty.call(base, item) ? base[item] : null;
    const cap = was === null ? null : allowed(item, was, cfg);
    const ceiling = ceilingOf(item, cfg);
    rows.push({ item, base: was, head: now, allowed: cap, ceiling: ceiling === undefined ? null : ceiling });
    if (cap !== null && now > cap) {
      const e = (cfg.approvedGrowth || {})[item];
      problems.push(e && e.base === was
        ? `${item}: ${now} bytes, over its approved ${e.max} (config/runner.json prompt.approvedGrowth)`
        : `${item}: ${now} bytes, ${now - was} over the base's ${was}: growth needs an entry in config/runner.json prompt.approvedGrowth ({ base: ${was}, max: ${now}, why })`);
    }
    if (ceiling === undefined) problems.push(`${item}: no ceiling in config/runner.json (prompt.headMaxBytes, rolesMaxBytes or itemsMaxBytes)`);
    else if (now > ceiling) problems.push(`${item}: ${now} bytes, over the ceiling ${ceiling} in config/runner.json`);
  }
  for (const [item, e] of Object.entries(cfg.approvedGrowth || {})) {
    if (!Object.prototype.hasOwnProperty.call(head, item)) problems.push(`approvedGrowth.${item}: not a measured item`);
    else if (!Object.prototype.hasOwnProperty.call(base, item) || base[item] !== e.base) notes.push(`approvedGrowth.${item}: applies from ${e.base} bytes, the base is ${base[item]}: stale, delete it`);
  }
  return { rows, problems, notes };
}

/** The base's tree sizes; throws when the base cannot be read or measured. The temp tree is always removed, and its removal never masks an error. */
function baseSizes(repo, ref = 'origin/main', { tmp = os.tmpdir() } = {}) {
  const git = (args, opts = {}) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: Infinity, ...opts });
  const mb = git(['merge-base', 'HEAD', ref]);
  if (mb.status !== 0) throw new Error(`the base branch can't be read (git merge-base HEAD ${ref}: ${(mb.stderr || '').trim() || mb.status}): fetch ${ref} (CI: actions/checkout fetch-depth: 0)`);
  const base = mb.stdout.trim();
  const dir = fs.mkdtempSync(path.join(tmp, 'fth-prompt-base-'));
  try {
    const ar = git(['archive', '--format=tar', base, '--', '.', ':(exclude)tests', ':(exclude)docs'], { encoding: 'buffer' });
    if (ar.status !== 0) throw new Error(`the base ${base} can't be exported: ${String(ar.stderr || '').trim()}`);
    const tar = spawnSync('tar', ['-x', '-C', dir], { input: ar.stdout });
    if (tar.status !== 0) throw new Error(`the base ${base} can't be unpacked: ${String(tar.stderr || '').trim()}`);
    return measure(dir);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch { /* a leftover temp dir never hides the real error */ }
  }
}

module.exports = { HEAD, ROLE, PATHS, EVERY_CYCLE, CYCLE_CORE, CYCLE_LOAD, SKILLS, SECTIONS, measure, baseSizes, compare, allowed };
