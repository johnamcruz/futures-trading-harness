'use strict';

// The level a composed plan cited (scripts/lib/trading/cited-level.js): one reading for the entry-accuracy report and the
// gate's chase refusal. Its full semantics are tested through the report (tests/lib/entry-accuracy.test.js).

const test = require('node:test');
const assert = require('node:assert');
const { citedLevel } = require('../../scripts/lib/trading/cited-level');

const read = (step, kind, extra) => ({ step, kind, form: '', check: true, ...extra });
const rec = reads => ({ reads });

test('cited level: the location at read\'s accepted price first, then a setup level read naming a price; never the stop; a failed read never cited', () => {
  const at = read('location', 'at', { form: 'at day low', value: 21490.5, matched: 21490.5 });
  const rel = read('setup', 'relation', { form: '15m rejected 15m swing low 21480 up', value: 'rejected up' });
  const stop = read('stop', 'stop', { form: 'stop 15m low 21470', value: 21470 });
  assert.deepStrictEqual(citedLevel(rec([stop, rel, at])), { price: 21490.5, source: 'location:at:matched' });
  assert.deepStrictEqual(citedLevel(rec([stop, rel])), { price: 21480, source: 'setup:relation:form' });
  assert.deepStrictEqual(citedLevel(rec([stop, { ...rel, check: false }])), null);
  assert.strictEqual(citedLevel(rec([read('entry', 'momentum', { form: '3m momentum up' }), stop])), null);
  assert.strictEqual(citedLevel(null), null);
  // The replay's entry accuracy reads the same function.
  assert.strictEqual(require('../../scripts/lib/replay/entry-accuracy').citedLevel, citedLevel);
});
