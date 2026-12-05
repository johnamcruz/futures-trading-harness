'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { FAKE_BROKERS, tmpDir, writeJournal } = require('../helpers');
const reconcile = require('../../scripts/lib/harness-tools/reconcile');

const NOTE = 'Tomorrow: size 5, keep the target at 2R, don\'t trail';
const bar = '2026-10-07T14:00:00.000Z';

function world(extraEnv = {}, notes) {
  const home = tmpDir();
  const env = { FTH_HOME: home, FTH_BROKERS_FILE: FAKE_BROKERS, FAKE_BROKER_JOURNAL: path.join(home, 'journal.jsonl'), ...extraEnv };
  writeJournal(home, notes);
  fs.mkdirSync(path.join(home, 'logs'));
  fs.writeFileSync(path.join(home, 'logs', 'scans-2026-10-07.jsonl'), `${JSON.stringify({ symbol: 'MNQ', bar: { t: bar, c: 1 }, results: [{ name: 'orb', candidate: true, direction: 'long' }] })}\n`);
  return env;
}
// A passed signal's note (the nearest journal note after the bar closes), and an off-scan entry's text.
const journal = (kind, text) => [{ ts: '2026-10-07T14:04:30.000Z', kind, text, tags: ['MNQ'] }, { ts: '2026-10-07T15:30:00.000Z', kind: 'order_placed', contractId: 'MNQ', text: 'setup:other long, stop 1', data: { result: { success: true } } }];
const AUTO = { FTH_AUTONOMOUS: '1' };
const at = iso => () => new Date(iso);

test('F1 reconcile: a person sees the note\'s words; a trading run sees the head\'s own note of the current day and no earlier day\'s or review\'s', () => {
  const person = reconcile.reconcile({ day: '2026-10-07' }, { env: world({}, journal('note', NOTE)) }).text;
  assert.ok(person.includes('Tomorrow'));
  // The note is of 2026-10-07; the run's day is the same (its own plan: the head's words), or a later one (a reviewer's: tags only).
  const same = reconcile.reconcile({ day: '2026-10-07' }, { env: world(AUTO, journal('note', NOTE)), now: at('2026-10-07T20:00:00.000Z') }).text;
  assert.ok(same.includes('Tomorrow'), same);
  const next = reconcile.reconcile({ day: '2026-10-07' }, { env: world(AUTO, journal('note', NOTE)), now: at('2026-10-08T14:00:00.000Z') }).text;
  assert.strictEqual(next.includes('Tomorrow'), false, next);
  assert.ok(next.includes('1 signal(s)'));
  for (const kind of ['plan', 'review', 'lesson']) {
    const t = reconcile.reconcile({ day: '2026-10-07' }, { env: world(AUTO, journal(kind, NOTE)), now: at('2026-10-08T14:00:00.000Z') }).text;
    assert.strictEqual(t.includes('Tomorrow'), false, kind);
  }
  const offScan = reconcile.reconcile({ day: '2026-10-07' }, { env: world(AUTO, journal('note', NOTE)), now: at('2026-10-08T14:00:00.000Z') }).text;
  assert.ok(offScan.includes('off-scan entry'), 'the server-written order record stays in words');
});

test('F1 reconcile: a clock that cannot be read leaves no note as today\'s', () => {
  const t = reconcile.reconcile({ day: '2026-10-07' }, { env: world(AUTO, journal('note', NOTE)), now: () => { throw new Error('no clock'); } }).text;
  assert.strictEqual(t.includes('Tomorrow'), false);
});
