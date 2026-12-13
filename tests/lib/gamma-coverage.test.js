'use strict';

// The gamma source's coverage before a run (trading/gamma-coverage.js): every session day complete, as of the prior close;
// a missing or incomplete day named with its reason; no source or a missing day fails unless FTH_GAMMA_OPTIONAL=1.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../helpers');
const C = require('../../scripts/lib/trading/gamma-coverage');

const INST = { net: -3100, gross: 10000, flip: 21650, callWall: 21900, putWall: 21200, netDelta: 338859, gammaPer1pct: -8987, sameDayStrike: 21500, sameDayShare: 0.15, impliedMove: 187, vannaPer1vol: 4544, charmPerHour: -211, atmIv30d: 16.3 };
function dirOf(days) {
  const dir = tmpDir();
  for (const [day, asOf, inst = INST] of days) fs.writeFileSync(path.join(dir, `${day}.json`), JSON.stringify({ day, asOf, positioning: 'unsigned-oi', convention: 'c_ntm0', instruments: { NQ: inst } }));
  return dir;
}

test('gamma coverage: session days skip weekends and closed dates; the prior session skips them too', () => {
  assert.deepStrictEqual(C.sessionDays('2026-03-05', '2026-03-10', ['2026-03-09']), ['2026-03-05', '2026-03-06', '2026-03-10']);
  assert.strictEqual(C.priorSession('2026-03-09'), '2026-03-06', 'Monday: the Friday');
  assert.strictEqual(C.priorSession('2026-03-10', ['2026-03-09']), '2026-03-06', 'after a holiday Monday');
  assert.deepStrictEqual(C.sessionDays('bad', '2026-03-10'), []);
});

test('gamma coverage: every day complete is ok, with the counts', () => {
  const dir = dirOf([['2026-03-05', '2026-03-04'], ['2026-03-06', '2026-03-05', { ...INST, flip: undefined, sameDayStrike: undefined, sameDayShare: undefined }]]);
  const r = C.gammaCheck({ env: { FTH_GAMMA_DIR: dir }, days: ['2026-03-05', '2026-03-06'] });
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.detail, '2/2 session days complete (1 without a stable flip, 1 without a same-day expiry)');
});

test('gamma coverage: a missing, stale, look-ahead, not-prior-close or incomplete day fails, named with its reason; FTH_GAMMA_OPTIONAL=1 warns', () => {
  const dir = dirOf([
    ['2026-03-05', '2026-03-04'],
    ['2026-03-06', '2026-03-05', { ...INST, netDelta: undefined }],
    ['2026-03-09', '2026-03-05'], // Friday 03-06 was a session
    ['2026-03-10', '2026-03-10'], // look-ahead
    ['2026-03-11', '2026-03-10', { ...INST, charmPerHour: undefined }],
  ]);
  const days = ['2026-03-05', '2026-03-06', '2026-03-09', '2026-03-10', '2026-03-11'];
  // A rule-based holiday is no session (MLK day 2021-01-18), whatever the closed list given; a skipped session with no file of
  // its own is still a stale file (a producer that missed days).
  const holiday = dirOf([['2021-01-19', '2021-01-15']]);
  assert.strictEqual(C.dayStatus({ dir: holiday, day: '2021-01-19' }).complete, true, 'MLK day: not a session');
  const missed = dirOf([['2026-03-05', '2026-03-02']]);
  assert.match(C.dayStatus({ dir: missed, day: '2026-03-05' }).reason, /asOf 2026-03-02, not the prior close \(2026-03-03 was a session\)/);
  assert.strictEqual(C.dayStatus({ dir: missed, day: '2026-03-05', closed: ['2026-03-03', '2026-03-04'] }).complete, true, 'closed days given');
  const r = C.gammaCheck({ env: { FTH_GAMMA_DIR: dir }, days });
  assert.strictEqual(r.status, 'fail');
  assert.deepStrictEqual(r.missing.map(x => [x.day, x.reason]), [
    ['2026-03-06', 'no netDelta'],
    ['2026-03-09', 'asOf 2026-03-05, not the prior close (2026-03-06 was a session)'],
    ['2026-03-10', 'no line (unreadable, stale, look-ahead or an invalid field)'],
    ['2026-03-11', 'no charmPerHour'],
  ]);
  assert.match(r.detail, /^GAMMA MISSING on 4 session day\(s\): 2026-03-06: no netDelta; /);
  assert.match(r.detail, /1\/5 session days complete .*\(set FTH_GAMMA_OPTIONAL=1 to run without gamma\)$/);
  assert.strictEqual(C.gammaCheck({ env: { FTH_GAMMA_DIR: dir, FTH_GAMMA_OPTIONAL: '1' }, days }).status, 'warn');
});

test('gamma coverage: no source fails loudly, unless run without gamma on purpose', () => {
  const r = C.gammaCheck({ env: {}, days: ['2026-03-05'] });
  assert.strictEqual(r.status, 'fail');
  assert.match(r.detail, /no gamma source \(FTH_GAMMA_DIR unset\): the model reads no GEX or net delta/);
  assert.strictEqual(C.gammaCheck({ env: { FTH_GAMMA_OPTIONAL: '1' }, days: ['2026-03-05'] }).status, 'warn');
  assert.strictEqual(C.gammaCheck({ env: { FTH_GAMMA_OPTIONAL: 'yes' }, days: ['2026-03-05'] }).status, 'fail', 'only 1 is the flag');
});

test('gamma coverage: a replay without a source warns (requireSource false); its days are the run\'s New York session days', () => {
  const r = C.gammaCheck({ env: {}, days: ['2026-03-05'], requireSource: false });
  assert.strictEqual(r.status, 'warn');
  assert.match(r.detail, /no gamma source/);
  const dir = dirOf([]);
  assert.strictEqual(C.gammaCheck({ env: { FTH_GAMMA_DIR: dir }, days: ['2026-03-05'], requireSource: false }).status, 'fail', 'a source set: a missing day still fails');
  // 2026-03-05 23:30 ET is 03-06 04:30 UTC: still the 5th in New York.
  assert.deepStrictEqual(C.runDays(new Date('2026-03-05T14:00:00Z'), new Date('2026-03-06T04:30:00Z')), ['2026-03-05']);
  assert.deepStrictEqual(C.runDays(new Date('x'), new Date()), []);
});

test('gamma coverage: a dir that is not a directory fails; no day to check warns; every symbol\'s root is checked', () => {
  assert.match(C.gammaCheck({ env: { FTH_GAMMA_DIR: '/no/such/dir' }, days: ['2026-03-05'] }).detail, /^GAMMA SOURCE MISSING: FTH_GAMMA_DIR \/no\/such\/dir is not a directory/);
  assert.strictEqual(C.gammaCheck({ env: { FTH_GAMMA_DIR: '/no/such/dir' }, days: ['2026-03-05'] }).status, 'fail');
  const dir = dirOf([['2026-03-05', '2026-03-04']]);
  assert.deepStrictEqual(C.gammaCheck({ env: { FTH_GAMMA_DIR: dir }, days: [] }).status, 'warn');
  const two = C.gammaCheck({ env: { FTH_GAMMA_DIR: dir }, days: ['2026-03-05'], symbols: ['MNQ', 'MES'] });
  assert.strictEqual(two.status, 'fail', 'the file holds NQ only: MES has no line');
  assert.match(two.missing[0].reason, /^MES no line/);
  assert.strictEqual(C.gammaCheck({ env: { FTH_GAMMA_DIR: dir }, days: ['2026-03-05'], symbols: ['MNQ', 'NQ:2026-03'] }).status, 'ok', 'both NQ roots');
});

test('gamma coverage: the day to check is the file the cycle reads now (its New York date), or the next session\'s', () => {
  assert.strictEqual(C.dayToCheck(new Date('2026-03-04T23:30:00Z')), '2026-03-04', 'Wednesday 18:30 ET: the cycle still reads Wednesday\'s file');
  assert.strictEqual(C.dayToCheck(new Date('2026-03-07T15:00:00Z')), '2026-03-09', 'Saturday: Monday\'s');
  assert.strictEqual(C.dayToCheck(new Date('2026-03-08T23:30:00Z'), ['2026-03-09']), '2026-03-10', 'Sunday evening before a closed Monday: Tuesday\'s');
});
