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

test('trade-review: the runner\'s exit is the plan; plan-drift only for what the model moved; no mode name or number', () => {
  const t = flat('skills/trade-review/SKILL.md');
  assert.match(t, /\*\*The runner's exit is the plan\.\*\* The end-of-day prompt states it \("The runner's exit this run/);
  assert.match(t, /not the model's drift: no `mistake:` tag and no remark for it/);
  assert.match(t, /`mistake:plan-drift` is for a stop or target the model itself moved or cancelled/);
  assert.doesNotMatch(t, /target_then_trail/);
});

test('trade-review: a lesson is about a read or a take/wait/pass decision, never the exit, target, trail, stop or size', () => {
  const t = flat('skills/trade-review/SKILL.md');
  assert.match(t, /advice about a read or a take\/wait\/pass decision, its sample in trades and days/);
  assert.match(t, /Never about the exit, target, trail, stop or size \(the harness drops such a lesson\)/);
  assert.match(t, /no per-regime expectancy as a lesson/);
});

test('trade-reviewer role: points to the exit line and the lesson rule; the stale "form of the last 10" is gone', () => {
  const t = flat('agents/trade-reviewer.md');
  assert.match(t, /The runner's exit \(the prompt's "The runner's exit this run" line\) is the plan, not a drift/);
  assert.match(t, /about reads and take\/wait\/pass decisions/);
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

test('risk-manager step 8: a lesson in the count is advice to state, never a veto basis', () => {
  const t = flat('agents/risk-manager.md');
  assert.match(t, /8\. Analysts' reads against, lessons: in the count\. A lesson is advice to state, never a veto basis \(rules\/trading\/journaling\.md\)\./);
});
