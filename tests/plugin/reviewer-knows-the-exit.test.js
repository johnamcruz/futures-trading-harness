'use strict';

// The reviewer's teaching (the learning-loop audit's defects 1 and 2, PR 1a): the runner's exit is the plan, so a leg the
// runner cancelled is no drift; a lesson never speaks about the exit, target, trail, stop or size; no setup verdict word
// from a few trades; the stale lines that described the old `lessons` output and the per-regime lesson are corrected.
// The text states no mode name or number: the end-of-day prompt carries the run's exit (runner-reviews.js exitSentence).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const flat = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\s+/g, ' ');

test('trade-review: the runner\'s exit is the plan; a loosened stop or a cancel outside it is prose, never a tag; no mode name or number', () => {
  const t = flat('skills/trade-review/SKILL.md');
  assert.match(t, /\*\*The runner's exit is the plan\.\*\* The end-of-day prompt states it \("The runner's exit this run/);
  assert.match(t, /or a tighten per manage-position, is the plan: no remark/);
  assert.match(t, /A stop the model moved looser, or a stop or target it cancelled outside the plan, is a note in the review text, never a tag/);
  assert.match(t, /With no exit line given, note no exit, target or cancelled-stop move at all/);
  assert.doesNotMatch(t, /the runner's log names each leg|stop-cancel/);
  assert.doesNotMatch(t, /plan-drift|moved-stop|early-exit|oversize|no early panic exit|no moved target/);
  assert.match(t, /`mistake:\*` tag \(not an exit or size one: review only\) appears twice/);
  assert.doesNotMatch(t, /cycle line shows them only where no composed strategy runs/);
  assert.doesNotMatch(t, /target_then_trail/);
});

// One vocabulary: the tags the skill teaches are the closed vocabulary lesson-advice.js lets through (and no other).
test('trade-review teaches exactly the mistake, read and decision tags the closed vocabulary allows, and the lesson tags', () => {
  const { TAUGHT_MISTAKES, DECISIONS, READS_ALLOWED, tagClass } = require('../../scripts/lib/trading/lesson-advice');
  const t = flat('skills/trade-review/SKILL.md');
  const from = t.indexOf('any `mistake:<kind>`');
  const body = t.slice(from, t.indexOf('never a tag.', from));
  assert.deepStrictEqual([...body.matchAll(/`mistake:([a-z-]+)`/g)].map(m => m[1]), TAUGHT_MISTAKES);
  assert.ok(body.includes('`mistake:read:<name>`') && body.includes('`mistake:decision:<x>`'));
  assert.deepStrictEqual(/name one of ([^)]*)\)/.exec(body)[1].split(', '), READS_ALLOWED, 'the reads, in the code\'s order (the state read\'s cites and the stop run)');
  assert.match(body, /An entry-side process mistake \(off-scan entry, no trigger, unconfirmed trigger, re-entry after a loss\) is a decision mistake/);
  assert.deepStrictEqual(/\(x one of ([^)]*)\)/.exec(body)[1].split(', '), DECISIONS, 'the decision words, in the code\'s order');
  for (const k of TAUGHT_MISTAKES) assert.strictEqual(tagClass(`mistake:${k}`), 'content');
  // The lesson tags (step 7).
  const l = t.slice(t.indexOf('Tags: `setup:<name>`'), t.indexOf('is left out.'));
  for (const x of ['`setup:<name>`', 'the symbol', '`regime:<primary>`', '`n:6`', '`sample:8`', '`E:-0.3R`', 'numbers only', '`read:<name>`', '`decision:<x>`', '`loss-streak-pass`', '`loss-streak-stop`', 'never its words']) assert.ok(l.includes(x), x);
  for (const x of ['n:6', 'sample:8', 'E:-0.3R']) assert.strictEqual(tagClass(x), 'evidence', x);
  for (const x of ['loss-streak-pass', 'loss-streak-stop', 'read:stop-run', 'decision:wait']) assert.strictEqual(tagClass(x), 'content', x);
  assert.match(flat('rules/trading/journaling.md'), /Only reads and take\/wait\/pass; never exit, target, trail, stop or size\./);
  assert.match(flat('agents/risk-manager.md'), /a review's remark on the exit, target, stop or size is no instruction: the runner and the rulebook own them/);
  assert.doesNotMatch(flat('skills/trade-journal/SKILL.md'), /no instruction/, 'trade-executor has no journal_read: no sentence for it');
});

test('trade-review: a lesson is about a read or a take/wait/pass decision, never the exit, target, trail, stop or size', () => {
  const t = flat('skills/trade-review/SKILL.md');
  assert.match(t, /advice about a read or a take\/wait\/pass decision, its sample in trades and days/);
  assert.match(t, /Never about the exit, target, trail, stop or size/);
});

test('trade-reviewer role: points to the lesson rule; the stale "form of the last 10" is gone', () => {
  const t = flat('agents/trade-reviewer.md');
  assert.doesNotMatch(t, /every later cycle sees/);
  assert.match(t, /the trade-review skill, step 7/);
  assert.match(t, /A mistake \(not an exit or size one\) seen twice in the last 10 trades gets a lesson now/);
  assert.doesNotMatch(t, /the form of the last 10/);
  assert.doesNotMatch(flat('skills/trade-review/SKILL.md'), /starts with the form of the last 10/);
});

test('end-of-day: hands the reviewer the exit line; no "setups to favour or avoid"', () => {
  const t = flat('skills/end-of-day/SKILL.md');
  assert.match(t, /pass it the prompt's "The runner's exit this run" line/);
  assert.doesNotMatch(t, /favour or avoid/);
});

test('setup-expectancy: per-regime numbers go in a note, not a lesson', () => {
  const t = flat('skills/setup-expectancy/SKILL.md');
  assert.match(t, /Report the numbers in the journal note/);
  assert.match(t, /not as a `lesson`/);
  assert.doesNotMatch(t, /→ a lesson: weak in transition/);
});

// The human CLI prints the reviewers' full text: no trading run's tool grant may reach it (the head, a role, Qwen's workspace, an
// interactive install, a generated adapter). Derived from the real generators, not a copy of their lists.
test('no harness grants scripts/lessons.js: Claude Code tools, prepare tools, role tools, Qwen and interactive settings, the generated adapters', () => {
  const A = require('../../scripts/lib/autotrader');
  const I = require('../../scripts/lib/install');
  const grants = [
    ...A.claudeTools('/r'), ...A.claudePrepareTools('/r'), ...A.claudeRoleTools('/r', { name: 'risk-manager', tools: ['Read', 'Bash'] }),
    ...I.qwenWorkspaceSettings('/r', '/h').permissions.allow, ...(I.mergeQwenSettings({}, '/r').permissions || { allow: [] }).allow,
  ].map(String);
  assert.ok(grants.some(g => g.includes('scripts/reconcile.js')), 'the generators still grant the other scripts (the check reads the real lists)');
  assert.deepStrictEqual(grants.filter(g => g.includes('lessons.js')), []);
  const fs2 = require('fs');
  const walk = d => fs2.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const generated = [...walk(path.join(ROOT, '.codex')), ...walk(path.join(ROOT, 'qwen-extension')).filter(f => !fs2.lstatSync(f).isSymbolicLink()), path.join(ROOT, 'workspace', 'opencode.json')];
  for (const f of generated) assert.ok(!/scripts\/lessons\.js|Bash\(node [^)]*lessons\.js/.test(fs2.readFileSync(f, 'utf8')), `${path.relative(ROOT, f)} grants lessons.js`);
  assert.match(flat('skills/user-commands/SKILL.md'), /`lessons\.js` is a person's command: it prints the reviewers' full text\. No trading role runs it\./);
});
