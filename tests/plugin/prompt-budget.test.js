'use strict';

// The prompt size budget (scripts/lib/prompt-budget.js): no size number lives in a test. Every measured item (the head prompt,
// each role's prompt in both modes, the head trader's reading paths and per-cycle load, the watched skills, the quoted section)
// is measured with its tree's own code, on this tree and on the BASE branch's (git merge-base HEAD origin/main). An item may not
// exceed its base size unless config/runner.json prompt.approvedGrowth has an entry { base, max, why } for it whose base is that
// size (it expires when the base moves), and none may pass its ceiling there (headMaxBytes, rolesMaxBytes, itemsMaxBytes).
// An unreadable base fails: fetch origin/main (CI: fetch-depth 0). docs/TRAINING.md, "The prompt size budget".

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const B = require('../../scripts/lib/prompt-budget');

const ROOT = path.resolve(__dirname, '..', '..');

test('no measured prompt or watched skill grows over the base branch without an approved entry, and none passes its ceiling', t => {
  const cfg = require('../../scripts/lib/tunables').runner().prompt;
  const { problems, notes, rows } = B.compare(B.baseSizes(ROOT), B.measure(ROOT), cfg);
  assert.ok(rows.length >= 20, 'the items are measured');
  for (const n of notes) t.diagnostic(n);
  assert.deepStrictEqual(problems, []);
});
