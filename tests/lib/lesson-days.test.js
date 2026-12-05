'use strict';

// Which days lessons may be learned from, and which judge them (config/schedule.json learning.reserved, read through
// scripts/lib/schedule.js; scripts/lib/learning/lesson-days.js). Learned only on teach days, judged only on the
// reserved judging days, never on a day that tuned anything or is sealed; the two sets can't meet.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const S = require('../../scripts/lib/schedule');
const splits = require('../../scripts/lib/learning/splits');
const { lessonUse, lessonDay, lessonDays, reservedRanges, embargoRefusals, monotonicRefusals, strengthRefusals, touchedDays, judgeWindowsOk, cleanDays, STRENGTH, SOURCES } = require('../../scripts/lib/learning/lesson-days');
const { HISTORY_HOURS } = require('../../scripts/lib/trading/mtf');

const ROOT = path.resolve(__dirname, '..', '..');
const FILE = path.join(ROOT, 'config', 'schedule.json');
const RAW = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const clone = v => JSON.parse(JSON.stringify(v));
const DAY = 86400000;
const days = (from, to) => {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += DAY) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
const next = d => new Date(Date.parse(`${d}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
const inWin = (d, w) => d >= w[0] && d < w[1];
function variant(edit) {
  const doc = clone(RAW);
  edit(doc);
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fth-lesson-days-')), 'schedule.json');
  fs.writeFileSync(f, JSON.stringify(doc));
  return () => S.load(f);
}

test('each day class maps to its use: teach learns, reserved days judge, everything that tuned or is sealed never', () => {
  const want = {
    '2021-05-24': 'learn', '2021-09-01': 'learn', '2022-02-15': 'learn', '2022-06-30': 'learn',  // the gallery teach split
    '2022-07-01': 'never', '2022-09-30': 'never',      // gallery dev month
    '2022-10-03': 'never', '2023-01-31': 'never',      // gallery test split
    '2023-02-01': 'judge', '2023-03-01': 'judge', '2023-06-30': 'judge',
    '2023-07-01': 'judge', '2023-07-05': 'judge', '2023-11-30': 'judge',
    '2023-12-01': 'never', '2023-12-31': 'never', '2024-01-02': 'never', // buffer and the first paired day
    '2024-01-10': 'never', '2024-03-01': 'never', '2024-05-31': 'never', '2024-06-28': 'never', // paired days and the rest of 2024-H1
    '2024-07-01': 'never', '2024-12-31': 'never',      // practice-validate
    '2025-03-03': 'never', '2026-06-02': 'never',      // test, final (sealed)
    '2020-06-01': 'never', '2021-05-01': 'never', '2027-01-05': 'never', // before the first session, after the schedule
  };
  for (const [d, u] of Object.entries(want)) assert.strictEqual(lessonDay(d), u, d);
});

test('every calendar day gets exactly one answer, and learn and judge never meet or reach a tuning or sealed day', () => {
  const s = S.current();
  const ranges = s.learning.reserved;
  const W = s.learning.windows;
  const learn = new Set();
  const judge = new Set();
  const held = new Set();
  for (const r of ranges) for (const d of days(r.window[0], r.window[1])) if (inWin(d, r.window)) ({ teach: learn, judge, held })[r.use].add(d);
  let n = 0;
  for (const d of days('2019-01-01', '2027-12-31')) {
    const u = lessonDay(d);
    assert.ok(['learn', 'judge', 'never'].includes(u), `${d}: ${u}`);
    assert.strictEqual(u, learn.has(d) ? 'learn' : judge.has(d) ? 'judge' : 'never', d);
    assert.ok(!(learn.has(d) && judge.has(d)), `${d} is in both sets`);
    if (judge.has(d)) { assert.ok(!held.has(d), `${d} judges and tuned`); assert.ok(inWin(d, W['practice-train']), `${d} judges outside practice-train`); }
    if (u !== 'never') assert.ok(inWin(d, W['practice-train']) && !inWin(d, W['practice-validate']) && !inWin(d, W.test) && !inWin(d, W.final), `${d} sealed or held back`);
    n += 1;
  }
  assert.ok(n > 3000);
  assert.ok(learn.size > 250 && judge.size > 200, `learn ${learn.size}, judge ${judge.size}: both sets exist`);
  // The gallery's dev and test months, the buffer and every paired-replay day are never.
  for (const d of [...days('2022-07-01', '2022-09-30'), ...days('2022-10-01', '2023-01-31'), ...days('2023-12-01', '2024-06-30'), ...days('2024-01-02', '2024-02-20'), ...days('2024-04-11', '2024-05-31')]) assert.strictEqual(lessonDay(d), 'never', d);
  for (const d of days('2023-02-01', '2023-11-30')) assert.strictEqual(lessonDay(d), 'judge', d);
  assert.ok([...learn].every(d => d < '2022-07-01'), 'no learn day after the gallery teach split');
});

test('the committed reserved ranges lie inside practice-train and on or after data.sessionsFrom, in order, with at least 90 weekdays each judge window', () => {
  const s = S.current();
  const train = s.learning.windows['practice-train'];
  for (const r of s.learning.reserved) {
    assert.ok(r.window[0] >= train[0] && r.window[1] <= train[1], `${r.name} is inside practice-train`);
    assert.ok(r.window[0] >= s.data.sessionsFrom || r.use === 'held', `${r.name} starts on or after data.sessionsFrom`);
  }
  for (const r of s.learning.reserved.filter(x => x.use === 'judge')) {
    const wk = days(r.window[0], r.window[1]).filter(d => d < r.window[1] && ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())).length;
    assert.ok(wk >= 90, `${r.name}: ${wk} weekdays`);
  }
});

test('the embargo: no judge day within the briefing history window of a learn day or of the first paired-replay day', () => {
  const hours = HISTORY_HOURS;
  assert.ok(hours >= 504, 'the runner keeps at least the briefing\'s 504 hours');
  assert.deepStrictEqual(embargoRefusals(S.current(), hours, '2024-01-02'), []);
  // A synthetic schedule that breaks it each way is refused.
  const near = variant(d => { d.learning.reserved[3].window[0] = '2022-07-10'; d.learning.reserved.splice(1, 2); })();
  assert.match(embargoRefusals(near, hours, '2024-01-02').join(), /judge-1 is 9 days from teach/);
  assert.match(embargoRefusals(near, hours, '2024-01-02').join(), new RegExp(`${hours}-hour`));
  const latePaired = variant(d => { d.learning.reserved.find(r => r.name === 'judge-2').window[1] = '2023-12-20'; d.learning.reserved.find(r => r.name === 'paired-and-buffer').window[0] = '2023-12-20'; })();
  assert.match(embargoRefusals(latePaired, hours, '2024-01-02').join(), /judge-2 ends 13 days before the first paired-replay day/);
  // The gaps the committed file has, spelled out: the last learn day to the first judge day, and the last judge day to the first paired day.
  const gap = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
  assert.ok(gap('2022-07-01', '2023-02-01') * 24 >= hours && gap('2023-12-01', '2024-01-02') * 24 >= hours);
});

test('a window is one use only when every day of it is: [from, to) with to exclusive; a mixed, reaching or open-ended window is never or refused', () => {
  assert.strictEqual(lessonUse('2021-06-01', '2022-07-01'), 'learn');
  assert.strictEqual(lessonUse(['2021-06-01', '2022-07-01']), 'learn');
  assert.strictEqual(lessonUse({ from: '2023-02-01', to: '2023-12-01' }), 'judge', 'two judging ranges join');
  assert.strictEqual(lessonUse('2022-06-30', '2022-07-02'), 'never', 'teach then gallery dev');
  assert.strictEqual(lessonUse('2023-01-31', '2023-02-02'), 'never', 'gallery test then judge');
  assert.strictEqual(lessonUse('2021-05-01', '2021-06-01'), 'never', 'starts before the first session');
  assert.strictEqual(lessonUse('2023-11-30', '2023-12-02'), 'never', 'judge then buffer');
  assert.strictEqual(lessonUse('2021-05-23', '2021-05-25'), 'never', 'starts in no range');
  assert.strictEqual(lessonUse('2021-05-24', '2021-05-25'), 'learn', 'a one-day window by its two ends');
  // A window starting in a learn or judge range and running into a day no range lists (or a sealed one) is never.
  const j = variant(d => { d.learning.reserved = d.learning.reserved.filter(r => r.name !== 'paired-and-buffer'); d.learning.reserved.find(r => r.name === 'judge-2').window[1] = '2024-07-01'; })();
  assert.strictEqual(lessonUse('2024-06-28', '2024-07-03', j), 'never', 'judge into practice-validate');
  assert.strictEqual(lessonUse('2024-06-28', '2024-07-01', j), 'judge');
  const gapped = variant(d => { d.learning.reserved.splice(3, 1); })();
  assert.strictEqual(lessonUse('2022-06-30', '2022-07-02', gapped), 'never', 'learn into an unlisted day (a gap between ranges)');
  assert.strictEqual(lessonUse('2023-01-15', '2023-02-02', gapped), 'never', 'unlisted into judge');
  assert.throws(() => lessonUse('2021-06-01'), /needs both ends/, 'no `to`: not a one-day window');
  assert.throws(() => lessonUse('2021-06-01', undefined), /needs both ends/);
  assert.throws(() => lessonUse(['2021-06-01']), /needs both ends/);
  assert.throws(() => lessonDay('2021-13-01'), /not an ISO date/);
  assert.throws(() => lessonUse('2021-09-05', '2021-09-05'), /empty range/);
  assert.strictEqual(lessonDay('2021-06-01'), lessonUse('2021-06-01', '2021-06-02'), 'a day is the one-day window');
});

test('lessonDays says why: the ranges a window touches, by name', () => {
  const r = lessonDays('2024-03-01', '2024-03-02');
  assert.strictEqual(r.use, 'never');
  assert.match(r.why, /paired-and-buffer/);
  assert.strictEqual(lessonDays('2023-03-01', '2023-03-02').use, 'judge');
  assert.match(lessonDays('2025-03-03', '2025-03-04').why, /no reserved range/);
  assert.match(lessonDays('2022-06-30', '2022-07-02').why, /touches/);
  assert.strictEqual(lessonDays('2021-06-01', '2021-06-02').use, 'learn');
});

test('lessonUse is pure: same answer twice, no input or schedule mutation', () => {
  const before = JSON.stringify(S.current().learning.reserved);
  const w = ['2023-03-01', '2023-04-01'];
  assert.strictEqual(lessonUse(w), lessonUse(w));
  assert.deepStrictEqual(w, ['2023-03-01', '2023-04-01']);
  assert.strictEqual(JSON.stringify(S.current().learning.reserved), before);
  assert.ok(Object.isFrozen(S.current().learning.reserved));
});

test('assertUse(lessons): learn only on teach days, judge only on reserved judging days; everything else refuses with its reason', () => {
  assert.deepStrictEqual(splits.assertUse('lessons', '2021-06-01', '2022-07-01', 'learn'), ['practice-train']);
  assert.deepStrictEqual(splits.assertUse('lessons', '2023-02-01', '2023-12-01', 'judge'), ['practice-train']);
  assert.throws(() => splits.assertUse('lessons', '2023-03-01', '2023-03-02', 'learn'), /lessons refused.*judge-1.*judge days/s, 'a judging day is never learned from');
  assert.throws(() => splits.assertUse('lessons', '2021-06-01', '2021-06-02', 'judge'), /lessons refused.*teach/s, 'a teach day never judges');
  assert.throws(() => splits.assertUse('lessons', '2024-01-10', '2024-01-11', 'learn'), /paired-and-buffer/);
  assert.throws(() => splits.assertUse('lessons', '2024-01-10', '2024-01-11', 'judge'), /paired-and-buffer/);
  assert.throws(() => splits.assertUse('lessons', '2023-12-05', '2023-12-06', 'judge'), /paired-and-buffer/, 'the buffer never judges');
  assert.throws(() => splits.assertUse('lessons', '2022-08-01', '2022-08-02', 'learn'), /gallery-dev/);
  assert.throws(() => splits.assertUse('lessons', '2022-11-01', '2022-11-02', 'judge'), /gallery-test/);
  assert.throws(() => splits.assertUse('lessons', '2024-08-01', '2024-08-02', 'learn'), /practice-validate/);
  assert.throws(() => splits.assertUse('lessons', '2025-03-03', '2025-03-04', 'judge'), /sealed/);
  assert.throws(() => splits.assertUse('lessons', '2026-06-01', '2026-06-02', 'learn'), /sealed/);
  assert.throws(() => splits.assertUse('lessons', '2021-06-01', '2021-06-02'), /learn or judge/, 'no mode: refused');
  assert.throws(() => splits.assertUse('lessons', '2021-06-01', '2021-06-02', 'both'), /learn or judge/);
  // The other uses are as they were (practice and index on held days: a known gap, PR 1b/4/5).
  assert.deepStrictEqual(splits.assertUse('practice', '2023-03-01', '2023-03-02'), ['practice-train']);
  assert.deepStrictEqual(splits.assertUse('validate', '2024-08-01', '2024-08-02'), ['practice-validate']);
});

test('the committed reserved part: named, with a reason, the sealed windows untouched', () => {
  const s = S.current();
  const names = s.learning.reserved.map(r => r.name);
  assert.deepStrictEqual(names, ['teach', 'gallery-dev', 'gallery-test', 'judge-1', 'judge-2', 'paired-and-buffer']);
  for (const r of s.learning.reserved) assert.ok(r.reason.length > 20, r.name);
  assert.deepStrictEqual(s.fingerprint.sealed, S.LEGACY.sealed, 'sealed learning and prop hashes are the first schedule\'s');
});

test('fail closed: a reserved part that is missing, overlapping, without a use or a name, or with no teach or judge range is refused whole', () => {
  assert.doesNotThrow(variant(() => {}));
  const bad = {
    'missing': [d => { delete d.learning.reserved; }, /reserved: missing/],
    'empty': [d => { d.learning.reserved = []; }, /teach|judge/],
    'no judge': [d => { d.learning.reserved = d.learning.reserved.filter(r => r.use !== 'judge'); }, /judge/],
    'no teach': [d => { d.learning.reserved = d.learning.reserved.filter(r => r.use !== 'teach'); }, /teach/],
    'overlap': [d => { d.learning.reserved[1].window[0] = '2022-06-01'; }, /overlaps/],
    'a bad use': [d => { d.learning.reserved[0].use = 'both'; }, /use/],
    'a duplicate name': [d => { d.learning.reserved[1].name = d.learning.reserved[0].name; }, /duplicate|unique/],
    'no reason': [d => { d.learning.reserved[0].reason = ''; }, /reason/],
    'an unknown key': [d => { d.learning.reserved[0].extra = 1; }, /not a schedule key/],
  };
  for (const [what, [edit, re]] of Object.entries(bad)) assert.throws(variant(edit), re, what);
});

test('a reserved range reaching past practice-train is clipped when read: no lesson day in validate or a sealed window; moving practice-train is allowed', () => {
  const wide = variant(d => { d.learning.reserved.at(-1).window[1] = '2025-02-01'; })();
  for (const d of ['2024-07-01', '2024-12-31', '2025-01-15', '2025-01-31']) { assert.strictEqual(lessonDay(d, wide), 'never', d); assert.match(lessonDays(d, d === '2024-12-31' ? '2025-01-01' : next(d), wide).why, /no reserved range/); }
  const j = variant(d => { d.learning.reserved.find(r => r.name === 'judge-2').window[1] = '2025-03-01'; d.learning.reserved.splice(5); })();
  for (const d of ['2023-11-30', '2024-02-02', '2024-06-28']) assert.strictEqual(lessonDay(d, j), 'judge', d);
  for (const d of ['2024-07-01', '2024-12-31', '2025-02-10', '2026-02-02']) assert.strictEqual(lessonDay(d, j), 'never', `judge widened over ${d}`);
  const early = variant(d => { d.learning.open['practice-train'][0] = '2021-06-01'; })();
  assert.strictEqual(lessonDay('2021-05-24', early), 'never', 'a day before the moved practice-train');
  assert.strictEqual(lessonDay('2021-06-01', early), 'learn');
});

test('monotonic rule, synthetic: held is final, a teach or judge day is never unlisted, teach and judge never swap, and two-step paths are refused', () => {
  const base = S.current();
  assert.deepStrictEqual(monotonicRefusals(base, base), []);
  const named = (d, n) => d.learning.reserved.find(r => r.name === n);
  // A quiz-learn style flip: the base's judge days turned into teach days.
  const flipped = variant(d => { named(d, 'judge-1').use = 'teach'; delete named(d, 'judge-1').touched; })();
  assert.match(monotonicRefusals(base, flipped).join(), /2023-02-01 is judge in the base schedule and teach in this one/);
  // The base's teach days turned into judge days.
  const teachToJudge = variant(d => { d.learning.reserved[0].use = 'judge'; d.learning.reserved[0].touched = []; named(d, 'judge-1').use = 'teach'; delete named(d, 'judge-1').touched; })();
  assert.match(monotonicRefusals(base, teachToJudge).join(), /is teach in the base schedule and judge in this one/);
  // Held days are final: never teach, judge or unlisted.
  for (const use of ['judge', 'teach']) {
    const released = variant(d => { named(d, 'gallery-test').use = use; if (use === 'judge') named(d, 'gallery-test').touched = []; })();
    assert.match(monotonicRefusals(base, released).join(), new RegExp(`is held in the base schedule and ${use} in this one`), use);
  }
  const dropHeld = variant(d => { d.learning.reserved = d.learning.reserved.filter(r => r.name !== 'gallery-dev'); })();
  assert.match(monotonicRefusals(base, dropHeld).join(), /2022-07-01 is held in the base schedule and unlisted in this one/);
  // A teach or judge day is never unlisted (removed, or clipped away by a shorter practice-train).
  for (const n of ['teach', 'judge-2']) {
    const dropped = variant(d => { d.learning.reserved = d.learning.reserved.filter(r => r.name !== n); if (n === 'teach') { d.learning.reserved[0] = { ...d.learning.reserved[0] }; d.learning.reserved.unshift({ name: 'teach2', use: 'teach', window: ['2021-05-24', '2021-06-01'], reason: 'x'.repeat(30) }); } })();
    assert.match(monotonicRefusals(base, dropped).join(), /in the base schedule and unlisted in this one/, n);
  }
  const clippedAway = variant(d => { d.learning.open['practice-train'][0] = '2021-09-01'; })();
  assert.match(monotonicRefusals(base, clippedAway).join(), /2021-05-24 is teach in the base schedule and unlisted in this one/, 'a practice-train that shrinks away a teach day');
  // Shrinking into held is the one allowed removal: a judge or teach day may become held.
  const shrunk = variant(d => { named(d, 'judge-2').use = 'held'; delete named(d, 'judge-2').touched; })();
  assert.deepStrictEqual(monotonicRefusals(base, shrunk), []);
  // Two-step paths, each step against its own base: teach -> unlisted -> judge, and judge -> held -> teach.
  const step1 = variant(d => { d.learning.reserved = d.learning.reserved.filter(r => r.name !== 'judge-2'); })();
  assert.match(monotonicRefusals(base, step1).join(), /judge in the base schedule and unlisted in this one/, 'step 1 of judge -> unlisted -> teach is refused');
  const step2 = variant(d => { named(d, 'judge-2').use = 'teach'; delete named(d, 'judge-2').touched; })();
  assert.match(monotonicRefusals(shrunk, step2).join(), /held in the base schedule and teach in this one/, 'step 2 of judge -> held -> teach is refused');
  const heldThenJudge = variant(d => { named(d, 'gallery-test').use = 'judge'; named(d, 'gallery-test').touched = []; })();
  assert.match(monotonicRefusals(base, heldThenJudge).join(), /held in the base schedule and judge/, 'held is not released');
  // Days the base left unlisted may become any use: new data.
  const older = variant(d => { d.learning.reserved = d.learning.reserved.filter(r => r.name !== 'judge-2'); })();
  assert.deepStrictEqual(monotonicRefusals(older, base), [], 'unlisted days in the base may be judge days');
});

test('the schedule file against the base branch: a changed file has a new version, the sealed parts are identical, and the reserved classes are monotonic', (t) => {
  const git = (...a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' });
  const mb = git('merge-base', 'HEAD', 'origin/main');
  if (mb.status !== 0) throw new Error('the base branch can\'t be read (git merge-base HEAD origin/main): fetch origin/main (CI: actions/checkout fetch-depth: 0)');
  const show = git('show', `${mb.stdout.trim()}:config/schedule.json`);
  if (show.status !== 0) { t.skip('the base has no schedule file'); return; }
  const base = JSON.parse(show.stdout);
  const cur = RAW;
  if (JSON.stringify(base) !== JSON.stringify(cur)) assert.notStrictEqual(cur.version, base.version, 'a changed config/schedule.json needs a new version');
  assert.deepStrictEqual(cur.learning.sealed, base.learning.sealed, 'learning.sealed never changes after a look');
  assert.deepStrictEqual(cur.prop.sealed, base.prop.sealed, 'prop.sealed never changes after a look');
  if (!base.learning || !base.learning.reserved) { t.diagnostic('the base has no learning.reserved yet: the monotonic rule starts at the first base that has it'); return; }
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fth-lesson-base-')), 'schedule.json');
  fs.writeFileSync(f, show.stdout);
  assert.deepStrictEqual(monotonicRefusals(S.load(f), S.current()), [], 'a base teach or held day is never judge, a base judge day never teach');
});

test('reservedRanges: the days no judging may touch, as { name, from, to } (teach and held; PR 2\'s `reserved` input)', () => {
  const r = reservedRanges();
  assert.deepStrictEqual(r.map(x => x.name), ['teach', 'gallery-dev', 'gallery-test', 'paired-and-buffer']);
  for (const x of r) assert.notStrictEqual(lessonDay(x.from), 'judge', x.name);
  assert.ok(Object.isFrozen(r));
});

test('a passed schedule is honoured in every argument form', () => {
  const alt = variant(d => { for (const n of ['judge-1', 'judge-2']) d.learning.reserved.find(r => r.name === n).touched = []; d.learning.reserved.find(r => r.name === 'judge-1').window[1] = '2023-06-01'; d.learning.reserved.find(r => r.name === 'judge-2').window[0] = '2023-06-01'; })();
  const lone = variant(d => { d.learning.reserved.find(r => r.name === 'judge-2').use = 'held'; delete d.learning.reserved.find(r => r.name === 'judge-2').touched; })();
  // Committed: judge-1 and judge-2 join; in `lone` judge-2 is held.
  assert.strictEqual(lessonUse('2023-06-01', '2023-08-01'), 'judge');
  assert.strictEqual(lessonUse('2023-06-01', '2023-08-01', lone), 'never');
  assert.strictEqual(lessonUse(['2023-06-01', '2023-08-01'], lone), 'never');
  assert.strictEqual(lessonUse({ from: '2023-06-01', to: '2023-08-01' }, lone), 'never');
  assert.strictEqual(lessonDays(['2023-06-01', '2023-08-01'], lone).use, 'never');
  assert.strictEqual(lessonDays({ from: '2023-06-01', to: '2023-08-01' }, lone).use, 'never');
  assert.strictEqual(lessonUse(['2023-06-01', '2023-08-01'], alt), 'judge');
  assert.strictEqual(lessonDay('2023-08-01', lone), 'never');
  assert.strictEqual(lessonDay('2023-08-01'), 'judge');
  assert.throws(() => lessonUse(['2023-06-01'], lone), /needs both ends/);
});

test('judgeWindowsOk: a window is fit to judge a lesson only when every day is a reserved judge day', () => {
  assert.deepStrictEqual(judgeWindowsOk('2023-02-01', '2023-07-01'), { ok: true, why: judgeWindowsOk('2023-02-01', '2023-07-01').why });
  assert.strictEqual(judgeWindowsOk('2023-02-01', '2023-12-01').ok, true);
  for (const w of [['2021-06-01', '2021-07-01'], ['2023-11-30', '2023-12-02'], ['2024-01-10', '2024-01-12'], ['2025-02-03', '2025-02-04']]) {
    const r = judgeWindowsOk(...w);
    assert.strictEqual(r.ok, false, w.join());
    assert.ok(r.why.length > 10);
  }
});

test('touched days: every judge range lists the sessions other work named, with a source from the closed list; validated', () => {
  const s = S.current();
  assert.deepStrictEqual([...SOURCES], ['replay', 'tuning-ledger', 'gallery', 'census', 'goal-regression', 'skill-example', 'quiz-pilot', 'study', 'fixture', 'research']);
  const j1 = touchedDays('judge-1');
  const j2 = touchedDays('judge-2');
  for (const [name, list] of [['judge-1', j1], ['judge-2', j2]]) {
    const r = s.learning.reserved.find(x => x.name === name);
    assert.deepStrictEqual(list.map(x => x.day), [...list.map(x => x.day)].sort(), 'sorted');
    assert.strictEqual(new Set(list.map(x => x.day)).size, list.length, 'one row per day');
    for (const x of list) { assert.ok(x.day >= r.window[0] && x.day < r.window[1], `${name} ${x.day} inside the range`); assert.ok(x.sources.length && x.sources.every(src => SOURCES.includes(src))); assert.ok(![0, 6].includes(new Date(`${x.day}T00:00:00Z`).getUTCDay()), `${x.day} is a weekday`); }
  }
  // The ledger covers every weekday of judge-1 and none of judge-2.
  assert.ok(j1.every(x => x.sources.includes('tuning-ledger')));
  assert.strictEqual(j1.length, 108, 'judge-1: the 108 weekdays');
  assert.ok(j2.every(x => !x.sources.includes('tuning-ledger')));
  // The research censuses cover every weekday of both windows, as the ledger's window does for judge-1.
  assert.ok(j1.every(x => x.sources.includes('research')) && j2.every(x => x.sources.includes('research')));
  assert.strictEqual(j2.length, 109, 'judge-2: the 109 weekdays');
  // The sessions other work named day by day, apart from the two window-level sources.
  const named = list => list.filter(x => x.sources.some(src => src !== 'tuning-ledger' && src !== 'research'));
  assert.strictEqual(named(j1).length, 94);
  assert.strictEqual(named(j2).length, 104);
  // A window or range name selects the days: sorted, with sources.
  const w = touchedDays({ from: '2023-05-12', to: '2023-05-20' });
  assert.deepStrictEqual(w.map(x => x.day), ['2023-05-12', '2023-05-15', '2023-05-16', '2023-05-17', '2023-05-18', '2023-05-19']);
  assert.ok(w[0].sources.includes('replay') && w[0].sources.includes('tuning-ledger'));
  assert.deepStrictEqual(touchedDays(['2023-05-12', '2023-05-13']).map(x => x.day), ['2023-05-12']);
  assert.deepStrictEqual(touchedDays('teach'), [], 'a range with no touched list has none');
  assert.throws(() => touchedDays('no-such-range'), /no reserved range/);
});

test('fail closed: a touched list that names a day outside its range, a weekend, an unknown source, or sits on a non-judge range is refused', () => {
  const bad = {
    'a day outside the range': [d => { d.learning.reserved.find(r => r.name === 'judge-1').touched.push({ source: 'replay', what: 'x', days: ['2023-07-03'] }); }, /outside|inside/],
    'a weekend day': [d => { d.learning.reserved.find(r => r.name === 'judge-1').touched.push({ source: 'replay', what: 'x', days: ['2023-03-04'] }); }, /weekday/],
    'an unknown source': [d => { d.learning.reserved.find(r => r.name === 'judge-1').touched[0].source = 'vibes'; }, /source/],
    'no what': [d => { d.learning.reserved.find(r => r.name === 'judge-1').touched[0].what = ''; }, /what/],
    'days and a window': [d => { d.learning.reserved.find(r => r.name === 'judge-1').touched[0].days = ['2023-03-01']; }, /days or a window/],
    'neither days nor window': [d => { delete d.learning.reserved.find(r => r.name === 'judge-1').touched[0].window; }, /days or a window/],
    'a window past the range': [d => { d.learning.reserved.find(r => r.name === 'judge-1').touched[0].window[1] = '2023-08-01'; }, /inside/],
    'touched on a teach range': [d => { d.learning.reserved[0].touched = []; }, /touched/],
    'a judge range with none': [d => { delete d.learning.reserved.find(r => r.name === 'judge-2').touched; }, /touched/],
    'a duplicate day': [d => { const e = d.learning.reserved.find(r => r.name === 'judge-2').touched[0]; e.days.splice(1, 0, e.days[0]); }, /sorted, no repeats/],
    'more entries than weekdays': [d => { const j = d.learning.reserved.find(r => r.name === 'judge-2'); for (let i = 0; i < 120; i += 1) j.touched.push({ source: 'census', what: 'x', days: ['2023-07-03'] }); }, /more than the range's \d+ weekdays/],
    'an unsorted day list': [d => { d.learning.reserved.find(r => r.name === 'judge-2').touched[0].days.reverse(); }, /order|sorted/],
    'an unknown key': [d => { d.learning.reserved.find(r => r.name === 'judge-2').touched[0].extra = 1; }, /not a schedule key/],
  };
  for (const [what, [edit, re]] of Object.entries(bad)) assert.throws(variant(edit), re, what);
});

test('touch has a strength: one closed map classifies every source; strong puts a model or a skill text on a day, weak never does', () => {
  assert.deepStrictEqual(Object.keys(STRENGTH).sort(), [...SOURCES].sort(), 'every schema source is classified, and nothing else');
  assert.ok(Object.isFrozen(STRENGTH));
  assert.deepStrictEqual(Object.entries(STRENGTH).filter(([, v]) => v === 'strong').map(([k]) => k).sort(), ['gallery', 'goal-regression', 'quiz-pilot', 'replay', 'skill-example', 'study']);
  assert.deepStrictEqual(Object.entries(STRENGTH).filter(([, v]) => v === 'weak').map(([k]) => k).sort(), ['census', 'fixture', 'research', 'tuning-ledger']);
});

const weekdaysOf = (a, b) => days(a, next(b)).filter(d => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) && d <= b);

test('touchedDays by strength; cleanDays: a day with only weak touches is untouched', () => {
  const any1 = touchedDays('judge-1');
  const strong1 = touchedDays('judge-1', { strength: 'strong' });
  const strong2 = touchedDays('judge-2', { strength: 'strong' });
  assert.strictEqual(strong1.length, 37);
  assert.strictEqual(strong2.length, 51);
  assert.ok(strong1.some(x => x.day === '2023-03-16'), 'the replay skill names 2023-03-16 too');
  for (const x of [...strong1, ...strong2]) assert.ok(x.sources.length && x.sources.every(src => STRENGTH[src] === 'strong'), `${x.day}: only strong sources are listed`);
  assert.strictEqual(any1.length, 108);
  assert.deepStrictEqual(touchedDays('judge-1', { strength: 'any' }), any1, 'any is the default');
  assert.throws(() => touchedDays('judge-1', { strength: 'weak' }), /strength/);
  // The clean days (no strong touch) of the caller's sessions: the judge days minus the strong ones.
  const wk1 = weekdaysOf('2023-02-01', '2023-06-30');
  const wk2 = weekdaysOf('2023-07-01', '2023-11-30');
  assert.strictEqual(wk1.length, 108);
  assert.strictEqual(wk2.length, 109);
  const clean = cleanDays('2023-02-01', '2023-07-01', { sessions: wk1 });
  assert.strictEqual(clean.length, 108 - 37);
  assert.ok(clean.every(d => !strong1.some(x => x.day === d)), 'no clean day has a strong touch');
  assert.strictEqual(cleanDays('2023-07-01', '2023-12-01', { sessions: wk2 }).length, 109 - 51);
  assert.strictEqual(cleanDays(['2023-07-01', '2023-12-01'], { sessions: wk2 }).length, 109 - 51);
  // A weak-only day is clean: 2023-02-03 is named only by weak sources (census, fixture, the ledger's window, the research censuses).
  assert.ok(any1.find(x => x.day === '2023-02-03').sources.every(src => STRENGTH[src] === 'weak'));
  assert.ok(cleanDays('2023-02-01', '2023-02-07', { sessions: ['2023-02-01', '2023-02-02', '2023-02-03', '2023-02-06'] }).includes('2023-02-03'));
  assert.ok(!cleanDays('2023-02-01', '2023-02-07', { sessions: ['2023-02-01', '2023-02-02', '2023-02-03', '2023-02-06'] }).includes('2023-02-01'), '2023-02-01 has a strong touch (a replay)');
  // Per judge window, day by day (the window-level ledger and research sources apart): strong, weak-only, nothing.
  const tally = (name, wk) => {
    const rows = touchedDays(name).filter(x => x.sources.some(src => src !== 'tuning-ledger' && src !== 'research'));
    const strong = rows.filter(x => x.sources.some(src => STRENGTH[src] === 'strong')).length;
    return { strong, weakOnly: rows.length - strong, nothing: wk.length - rows.length };
  };
  assert.deepStrictEqual(tally('judge-1', wk1), { strong: 37, weakOnly: 57, nothing: 14 });
  assert.deepStrictEqual(tally('judge-2', wk2), { strong: 51, weakOnly: 53, nothing: 5 });
});

test('cleanDays needs the caller\'s sessions (no weekday fallback), each a weekday inside the window; a day outside the judge ranges is never clean', () => {
  assert.throws(() => cleanDays('2023-02-01', '2023-07-01'), /needs \{ sessions \}/);
  assert.throws(() => cleanDays('2023-02-01', '2023-07-01', {}), /needs \{ sessions \}/);
  assert.throws(() => cleanDays('2023-02-01', '2023-02-10', { sessions: ['2023-02-04'] }), /not a weekday/);
  assert.throws(() => cleanDays('2023-02-01', '2023-02-10', { sessions: ['2023-03-01'] }), /outside the window/);
  assert.throws(() => cleanDays('2023-02-01', '2023-02-10', { sessions: ['2023-02-0x'] }), /not a session date/);
  assert.throws(() => cleanDays('2023-02-01', '2023-02-10', { sessions: [20230203] }), /not a session date/);
  assert.deepStrictEqual(cleanDays('2021-06-01', '2021-06-08', { sessions: ['2021-06-02'] }), [], 'a teach day is not a judge day');
});

test('options: unknown keys, a schedule passed positionally and Dates as window ends are handled, not silently misread', () => {
  const s = S.current();
  assert.throws(() => touchedDays('judge-1', { stength: 'strong' }), /unknown option stength/);
  assert.throws(() => touchedDays('judge-1', { strength: 'strong', extra: 1 }), /unknown option extra/);
  assert.throws(() => touchedDays('judge-1', s), /options, \{ schedule \}/);
  assert.throws(() => cleanDays('2023-02-01', '2023-02-10', s), /options, \{ schedule \}/);
  assert.strictEqual(touchedDays('judge-1', { schedule: s }).length, 108);
  // Two Dates are the window's ends, not options.
  const w = touchedDays(new Date('2023-05-12T12:00:00Z'), new Date('2023-05-20T12:00:00Z'));
  assert.deepStrictEqual(w.map(x => x.day), ['2023-05-12', '2023-05-15', '2023-05-16', '2023-05-17', '2023-05-18', '2023-05-19']);
  assert.deepStrictEqual(touchedDays('2023-05-12', '2023-05-20').map(x => x.day), w.map(x => x.day));
  assert.throws(() => touchedDays('2023-05-12'), /needs both ends/);
});

test('touched can only grow: a strong touch is never removed or downgraded, and a strength is never lowered', () => {
  const base = S.current();
  const named = (d, n) => d.learning.reserved.find(r => r.name === n);
  // Delete judge-1's replay entry: the days only it named lose their strong touch.
  const noReplay = variant(d => { const j = named(d, 'judge-1'); j.touched = j.touched.filter(e => e.source !== 'replay'); })();
  assert.match(monotonicRefusals(base, noReplay).join(), /has a strong touch in the base schedule and none in this one/);
  // Relabel goal-regression as fixture: a downgrade to a weak source.
  const downgraded = variant(d => { for (const n of ['judge-1', 'judge-2']) for (const e of named(d, n).touched) if (e.source === 'goal-regression') e.source = 'fixture'; })();
  assert.match(monotonicRefusals(base, downgraded).join(), /never removed or downgraded to a weak source/);
  // Relabelling among strong sources, and adding touches, are fine; so is a judge range turned held (its days leave the judge set).
  const relabelled = variant(d => { for (const e of named(d, 'judge-1').touched) if (e.source === 'study') e.source = 'replay'; named(d, 'judge-2').touched.push({ source: 'census', what: 'x', days: ['2023-07-03'] }); })();
  assert.deepStrictEqual(monotonicRefusals(base, relabelled), []);
  const toHeld = variant(d => { const j = named(d, 'judge-2'); j.use = 'held'; delete j.touched; })();
  assert.deepStrictEqual(monotonicRefusals(base, toHeld), []);
  // The strength map: a source strong in the base map is not weaker here.
  assert.deepStrictEqual(strengthRefusals(STRENGTH), []);
  assert.deepStrictEqual(strengthRefusals({ ...STRENGTH, extra: 'weak' }), [], 'a weak source in the base may stay weak or be raised');
  assert.match(strengthRefusals({ ...STRENGTH, census: 'strong' }).join(), /source census is strong in the base and weak here/);
  assert.match(strengthRefusals({ ...STRENGTH, vanished: 'strong' }).join(), /source vanished is strong in the base and missing here/);
  assert.match(strengthRefusals(STRENGTH, { ...STRENGTH, replay: 'weak' }).join(), /source replay is strong in the base and weak here/);
});

test('the strength map against the base branch: a source strong in the base is strong here (skipped while the base has none)', (t) => {
  const git = (...a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' });
  const mb = git('merge-base', 'HEAD', 'origin/main');
  if (mb.status !== 0) throw new Error('the base branch can\'t be read (git merge-base HEAD origin/main): fetch origin/main (CI: actions/checkout fetch-depth: 0)');
  const show = git('show', `${mb.stdout.trim()}:scripts/lib/learning/lesson-days.js`);
  if (show.status !== 0) { t.diagnostic('the base has no lesson-days.js yet: the strength map is pinned by the test above'); return; }
  const m = /const STRENGTH = Object\.freeze\((\{[\s\S]*?\})\);/.exec(show.stdout);
  if (!m) throw new Error('the base\'s lesson-days.js has no STRENGTH map the test can read: fail closed');
  const baseMap = Function(`"use strict"; return (${m[1]});`)();
  assert.deepStrictEqual(strengthRefusals(baseMap), []);
});

