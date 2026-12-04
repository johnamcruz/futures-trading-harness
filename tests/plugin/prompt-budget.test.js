'use strict';

// The prompt size budget (scripts/lib/prompt-budget.js): no size number lives in a test. Every measured item (the head
// prompt, each role's prompt in both modes, the head trader's reading paths and per-cycle load, the watched skills) stays
// within config/runner.json prompt.maxGrowthPct of the BASE branch's size (git merge-base HEAD origin/main), and the head
// prompt and each role within their ceilings there. A change that grows one past its cap fails until that config key is
// edited on purpose (docs/TRAINING.md, "The prompt size budget"). An unreadable base fails: fetch origin/main (CI: fetch-depth 0).

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const B = require('../../scripts/lib/prompt-budget');

const ROOT = path.resolve(__dirname, '..', '..');

test('no measured prompt or watched skill grows past the cap over the base branch, and none passes its ceiling', () => {
  const cfg = require('../../scripts/lib/tunables').runner().prompt;
  const { problems, rows } = B.compare(B.baseSizes(ROOT), B.measure(ROOT), cfg);
  assert.ok(rows.length >= 20, 'the items are measured');
  assert.deepStrictEqual(problems, []);
});
