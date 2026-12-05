'use strict';

// The prompt size budget (scripts/lib/prompt-budget.js, data in tests/budget/prompt-budget.json): no size number lives in a test.
// Every measured item (the head prompt, each role's prompt in both modes, the head trader's paths and per-cycle load, the watched
// skills, the quoted section, the PLAN and READ blocks) is measured with its tree's own code, on this tree and on the BASE branch's
// (git merge-base HEAD origin/main). An item may not exceed its base size unless approvedGrowth has an entry { base, max, why } for it
// whose base is that size (it expires when the base moves), none may pass its ceiling, none the base had may vanish unless retired.
// An unreadable base fails: fetch origin/main (CI: fetch-depth 0). docs/TRAINING.md, "The prompt size budget".

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const B = require('../../scripts/lib/prompt-budget');

const ROOT = path.resolve(__dirname, '..', '..');

test('no measured prompt or watched skill grows over the base branch without an approved entry, none passes its ceiling, none is dropped', t => {
  const budget = B.loadBudget(ROOT);
  const base = B.baseSizes(ROOT);
  const { problems, notes, rows } = B.compare(base.items, B.measure(ROOT), budget);
  assert.ok(rows.length >= 20, 'the items are measured');
  for (const n of notes) t.diagnostic(`NOTE ${n}`);
  for (const [item, why] of Object.entries(base.unmeasured)) t.diagnostic(`NOTE the base cannot measure ${item} (${why}): it is new here, so only its ceiling applies`);
  assert.deepStrictEqual(problems, []);
});
