'use strict';

// scripts/lib/trading/read-cites.js: the names a STATE read may cite, one home; state-read.js re-exports it, and no require
// of a module that decides reaches state-read.js (tests/e2e/state-read-invariance-e2e.test.js).

const test = require('node:test');
const assert = require('node:assert');
const { READ_CITES: CITES } = require('../../scripts/lib/trading/read-cites');

test('CITES: the state read\'s own cites, frozen, and the one list state-read.js and lesson-advice.js use', () => {
  assert.deepStrictEqual(Object.keys(CITES), ['4h-trend', '1h-trend', '15m-trend', 'trend-rule', 'regime', 'day-type', 'day-so-far', 'pullback', '1h-break', '15m-break', '3m-break']);
  assert.ok(Object.isFrozen(CITES));
  assert.strictEqual(require('../../scripts/lib/trading/state-read').CITES, CITES);
  assert.deepStrictEqual(require('../../scripts/lib/trading/lesson-advice').READS_ALLOWED, [...Object.keys(CITES), 'stop-run', 'stop-hunt']);
});
