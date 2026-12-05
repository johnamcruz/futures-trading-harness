'use strict';

/**
 * The prompt size budget: what the model is given, in bytes, measured on a tree and compared with the BASE branch's. The budget
 * is ONE test-only data file (tests/budget/prompt-budget.json, never read at run time): { ceilings, approvedGrowth, retired }.
 * Growth over the base is deliberate and expires: an item may grow only up to an approvedGrowth entry { base, max, why } whose
 * base is exactly the base's measured size, so after a merge the entry no longer applies (the diagnostic names it; delete it).
 * Every item has an absolute ceiling (the measured size plus a small headroom). An item the base had and the branch lost is a
 * removed guard unless it is listed as retired. Two branches that each add an entry conflict in that file; the second re-approves.
 *
 *   measure(root)                 { item: bytes } for the head prompt (opencode index mode), each role's prompt in full and index
 *                                 mode, the head trader's paths and per-cycle load, the watched skills, the quoted section and the
 *                                 PLAN/READ blocks; by the tree's OWN code in a child process (prompt-measure.js); THROWS when an
 *                                 item cannot be measured
 *   measureAll(root)              { items, unmeasured }: the items a tree cannot produce are listed, not thrown
 *   baseSizes(repo, ref, {tmp})   measureAll() of the tree at `git merge-base HEAD <ref>` (git archive into a temp dir under tmp,
 *                                 removed); an item the base cannot produce is absent (a new item: ceiling only); THROWS when the
 *                                 base cannot be read, exported or its prompts generated (fail closed; CI: fetch-depth 0)
 *   loadBudget(root)              the data file, parsed (throws when missing or not JSON)
 *   validateBudget(budget)        the schema problems of a budget
 *   compare(base, head, budget)   { rows, problems, notes }: growth without an approved entry, a ceiling passed, missing or orphaned,
 *                                 a removed item, a bad or typo'd entry (problems); an entry that no longer applies (notes)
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
const BUDGET_FILE = 'tests/budget/prompt-budget.json';
const KEYS = ['ceilings', 'approvedGrowth', 'retired'];

/** { items, unmeasured } of the tree at `root`, by that tree's own code in a child process. Throws when its prompts can't be generated. */
function measureAll(root) {
  const r = spawnSync(process.execPath, [PROBE, root], { cwd: root, encoding: 'utf8', maxBuffer: Infinity });
  if (r.status !== 0) throw new Error(`the prompts of ${root} can't be measured: ${(r.stderr || r.error || r.status).toString().trim().replace(/\s*\n\s*/g, ' | ')}`);
  return JSON.parse(r.stdout);
}

function measure(root) {
  const { items, unmeasured } = measureAll(root);
  const bad = Object.entries(unmeasured);
  if (bad.length) throw new Error(`can't measure ${bad.map(([k, v]) => `${k} (${v})`).join(', ')}`);
  return items;
}

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const whole = v => Number.isInteger(v) && v >= 0;
const text = v => typeof v === 'string' && v.trim() !== '';

function loadBudget(root, rel = BUDGET_FILE) {
  return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
}

/** Every way a budget is malformed (the shape only; which items exist is compare's check). */
function validateBudget(b) {
  if (!isObj(b)) return ['the budget is not an object'];
  const errs = [];
  for (const k of Object.keys(b)) if (!KEYS.includes(k)) errs.push(`${k}: not a known key (${KEYS.join(', ')})`);
  for (const k of KEYS) if (!isObj(b[k])) errs.push(`${k}: missing or not an object`);
  if (errs.length) return errs;
  for (const [item, n] of Object.entries(b.ceilings)) if (!whole(n) || n < 1) errs.push(`ceilings.${item}: a whole number of bytes above 0`);
  for (const [item, e] of Object.entries(b.approvedGrowth)) {
    if (!isObj(e) || Object.keys(e).sort().join() !== 'base,max,why') errs.push(`approvedGrowth.${item}: exactly { base, max, why }`);
    else if (!whole(e.base) || !whole(e.max) || e.max < e.base) errs.push(`approvedGrowth.${item}: base and max whole numbers, max at least base`);
    else if (!text(e.why)) errs.push(`approvedGrowth.${item}: why, one line`);
  }
  for (const [item, why] of Object.entries(b.retired)) if (!text(why)) errs.push(`retired.${item}: why, one line`);
  return errs;
}

/** The most an item may reach over `base` bytes: its approved max when that entry applies from exactly this base, else the base. */
function allowed(item, base, budget) {
  const e = budget.approvedGrowth[item];
  return e && e.base === base ? e.max : base;
}

/**
 * Growth over the base needs an approvedGrowth entry for exactly that base size; every item has a ceiling and none may pass it; a
 * ceiling or an entry for an item that is not measured is a problem (a typo, or a guard left behind); an item the base had and the
 * branch lost is a problem unless retired. Notes: an entry that no longer applies (delete it), a retired entry that no longer does.
 */
function compare(base, head, budget) {
  const rows = [];
  const notes = [];
  const problems = validateBudget(budget).map(e => `${BUDGET_FILE}: ${e}`);
  if (problems.length) return { rows, problems, notes };
  for (const [item, now] of Object.entries(head)) {
    const was = own(base, item) ? base[item] : null;
    const cap = was === null ? null : allowed(item, was, budget);
    const ceiling = own(budget.ceilings, item) ? budget.ceilings[item] : null;
    rows.push({ item, base: was, head: now, allowed: cap, ceiling });
    if (cap !== null && now > cap) {
      const e = budget.approvedGrowth[item];
      problems.push(e && e.base === was
        ? `${item}: ${now} bytes, over its approved ${e.max} (${BUDGET_FILE} approvedGrowth)`
        : `${item}: ${now} bytes, ${now - was} over the base's ${was}: add to ${BUDGET_FILE} approvedGrowth "${item}": { "base": ${was}, "max": ${now}, "why": "..." } (and raise its ceiling if it passes it)`);
    }
    if (ceiling === null) problems.push(`${item}: no ceiling in ${BUDGET_FILE} ceilings (measured ${now} bytes)`);
    else if (now > ceiling) problems.push(`${item}: ${now} bytes, over its ceiling ${ceiling} in ${BUDGET_FILE}`);
  }
  for (const item of Object.keys(base)) if (!own(head, item) && !own(budget.retired, item)) problems.push(`${item}: measured on the base, not on this branch: a removed guard (list it in ${BUDGET_FILE} retired with a reason if it is gone on purpose)`);
  for (const item of Object.keys(budget.ceilings)) if (!own(head, item)) problems.push(`ceilings.${item}: not a measured item (a typo, or a ceiling left behind)`);
  for (const [item, e] of Object.entries(budget.approvedGrowth)) {
    if (!own(head, item)) problems.push(`approvedGrowth.${item}: not a measured item`);
    else if (!own(base, item) || base[item] !== e.base) notes.push(`approvedGrowth.${item}: applies from ${e.base} bytes, the base is ${own(base, item) ? base[item] : 'without it'}: stale, delete it from ${BUDGET_FILE}`);
  }
  for (const item of Object.keys(budget.retired)) if (own(head, item) || !own(base, item)) notes.push(`retired.${item}: not a lost item any more, delete it from ${BUDGET_FILE}`);
  return { rows, problems, notes };
}

/** The base's tree sizes { items, unmeasured }; throws when the base cannot be read, exported or generated. The temp tree is always removed, and its removal never masks an error. */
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
    return measureAll(dir);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover temp dir never hides the real error */ }
  }
}

module.exports = { HEAD, ROLE, PATHS, EVERY_CYCLE, CYCLE_CORE, CYCLE_LOAD, SKILLS, SECTIONS, BUDGET_FILE, measure, measureAll, baseSizes, loadBudget, validateBudget, compare, allowed };
