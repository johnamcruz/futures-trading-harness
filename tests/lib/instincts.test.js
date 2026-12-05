'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');
const { instincts, digest, reviewR, confidenceFor } = require('../../scripts/lib/trading/instincts');
const { FAKE_BROKERS, tmpDir, writeJournal } = require('../helpers');

const ROOT = path.resolve(__dirname, '..', '..');
let t = Date.parse('2026-09-01T14:00:00Z');
const review = (result, tags, text = '') => ({ ts: new Date((t += 3600000)).toISOString(), kind: 'review', text, tags: [`result:${result}`, ...tags] });

test('instincts: setup records by regime, recurring mistakes, and lessons, with confidence from evidence', () => {
  const journal = [
    ...Array.from({ length: 6 }, (_, k) => review(k < 4 ? 'win' : 'loss', ['setup:prop_portfolio', 'regime:trend-up', `r:${k < 4 ? 2 : -1}`])),
    ...Array.from({ length: 4 }, () => review('loss', ['setup:trade_lifecycle', 'regime:range', 'mistake:chased'], 'entered 3 bars late, R = -1.2')),
    review('win', ['setup:prop_portfolio', 'regime:range', 'paper', 'r:5']),
    { ts: new Date((t += 3600000)).toISOString(), kind: 'lesson', text: 'Keltner in range: 0W/4L over 4 trades. Skip.', tags: ['setup:trade_lifecycle', 'decision:pass'] },
  ];
  const now = new Date(t + 60000); // the harness clock, after the lesson
  const list = instincts(journal, { now });
  const orb = list.find(x => x.key === 'setup:prop_portfolio regime:trend-up');
  assert.match(orb.text, /prop_portfolio in trend-up: 6 trades, win 67%, E \+1R$/);
  assert.strictEqual(orb.confidence, 0.55);
  const kel = list.find(x => x.key === 'setup:trade_lifecycle regime:range');
  assert.match(kel.text, /4 trades, win 0%, E -1\.2R$/);
  const mistake = list.find(x => x.kind === 'mistake');
  assert.match(mistake.text, /^mistake:chased in 4 of the last 10 reviewed trades$/, 'a count, never the reviewer\'s remark');
  assert.ok(list.some(x => x.kind === 'lesson' && x.evidence === 4));
  assert.ok(!list.some(x => /prop_portfolio in range/.test(x.text)), 'paper reviews are not evidence');
  for (let k = 1; k < list.length; k += 1) assert.ok(list[k - 1].confidence >= list[k].confidence, 'strongest first');
  assert.strictEqual(digest(journal, 2, { now }).length, 3, 'the form of the recent trades, then the top 2');
  assert.match(digest(journal, 1, { now })[1], /^\(0\.\d\) /);
  // The cycle prompt's view: mistakes and lessons only (live results are in the track records), no form line.
  const { formSummary } = require('../../scripts/lib/trading/instincts');
  const prompt = digest(journal, 10, { kinds: ['mistake', 'lesson'], form: false, now });
  assert.ok(prompt.length > 0 && prompt.every(x => !/\d+ trades, win \d+%/.test(x) && !/^\(form\)/.test(x)), prompt.join(' | '));
  assert.ok(prompt.some(x => /mistake:chased/.test(x)));
  assert.ok(digest(journal, 10, { now }).some(x => /trade_lifecycle/.test(x)), 'the full digest (briefings, lessons.js) keeps them all');
  assert.ok(prompt.some(x => /^\(0\.\d\) lesson from \d{4}-\d{2}-\d{2} \(taken since n=0; [^)]*\): decision:pass$/.test(x)), 'the lesson, as its date, record and tags');
  assert.match(formSummary(journal), /^\d+W\/\d+L, E [+-][0-9.]+R$/);
  assert.strictEqual(formSummary([]), null);
  assert.deepStrictEqual([reviewR({ tags: ['r:-1.11'] }), reviewR({ text: 'R = 2.5' }), reviewR({ text: 'none' })], [-1.11, 2.5, null]);
  assert.deepStrictEqual([confidenceFor(1), confidenceFor(30)], [0.3, 0.9]);
});

test('scripts/lessons.js prints the instincts from the journal', () => {
  const dir = tmpDir();
  const journal = Array.from({ length: 3 }, () => review('loss', ['setup:momentum_continuation', 'regime:range', 'r:-1']));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lessons.js')], { encoding: 'utf8', env: { ...process.env, FTH_BROKERS_FILE: FAKE_BROKERS, FAKE_BROKER_JOURNAL: writeJournal(dir, journal) } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /\[setup\] momentum_continuation in range: 3 trades, win 0%, E -1R$/m);
  const empty = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lessons.js')], { encoding: 'utf8', env: { ...process.env, FTH_BROKERS_FILE: FAKE_BROKERS, FAKE_BROKER_JOURNAL: writeJournal(tmpDir(), []) } });
  assert.match(empty.stdout, /No instincts yet/);
});

test('the trade prompt carries your mistakes and lessons as notes, not rules', () => {
  const { prompts, validateConfig } = require('../../scripts/lib/autotrader');
  const p = prompts(validateConfig({ harness: 'qwen', eodAt: '15:50@America/New_York' }), new Date(), '/r')
    .trade([{ symbol: 'MNQ' }], { lessons: ['(0.6) mistake:chased in 3 of the last 10 reviewed trades'] });
  assert.match(p, /Your recurring mistakes and lessons \(confidence; notes from your own past, not rules\): \(0\.6\) mistake:chased in 3 of the last 10 reviewed trades\./);
});

test('recent form and the last 10 trades: record, expectancy, and the mistakes that repeat', () => {
  const { recentTrades, recentForm } = require('../../scripts/lib/trading/instincts');
  const j = [
    ...Array.from({ length: 12 }, (_, k) => review(k % 3 ? 'loss' : 'win', ['setup:prop_portfolio', 'regime:range', `r:${k % 3 ? -1 : 2}`, ...(k >= 8 && k % 3 ? ['mistake:chased'] : [])], `orb long #${k}`)),
  ];
  const trades = recentTrades(j);
  assert.strictEqual(trades.length, 10);
  assert.strictEqual(trades[0], 'prop_portfolio long loss -1R in range');
  assert.match(trades.at(-1), /prop_portfolio long loss -1R in range \[mistake:chased\]/);
  assert.match(recentForm(j), /^last 10 trades: 3W\/7L, E -0\.1R; repeating: mistake:chased x3$/);
  assert.match(digest(j)[0], /^\(form\) last 10 trades/);
  assert.strictEqual(recentForm([]), null);
});

test('a grade review (no result, naming the order) adds its tags to the runner\'s factual review of that trade, never a second trade', () => {
  const { graded, recentTrades, formSummary } = require('../../scripts/lib/trading/instincts');
  const facts = id => ({ ts: new Date((t += 3600000)).toISOString(), kind: 'review', orderId: id, text: 'runner: orb long loss', tags: ['by:runner', 'result:loss', 'setup:prop_portfolio', 'MNQ', 'r:-1'] });
  const grade = id => ({ ts: new Date((t += 3600000)).toISOString(), kind: 'review', orderId: id, text: 'chased it', tags: ['grade:C', 'setup:prop_portfolio', 'regime:range', 'mistake:chased', 'result:win', 'r:3'].filter(x => !/^(result|r):/.test(x)) });
  const journal = [facts(1), grade(1), facts(2), grade(2), { ...grade(3), tags: ['mistake:other'] }];
  const list = graded(journal);
  assert.strictEqual(list.length, 2, 'two trades');
  assert.deepStrictEqual(list[0].tags, ['by:runner', 'result:loss', 'setup:prop_portfolio', 'MNQ', 'r:-1', 'grade:C', 'regime:range', 'mistake:chased']);
  assert.match(recentTrades(journal).join('\n'), /^prop_portfolio long loss -1R in range \[mistake:chased\]/);
  assert.strictEqual(formSummary(journal), '0W/2L, E -1R');
  assert.ok(instincts(journal).some(x => x.key === 'mistake:chased' && x.evidence === 2));
  // A second result review of the same order (the model's despite the runner's): one trade, the worst's result and r:,
  // the other's tags joined.
  const twice = [facts(7), { ...grade(7), tags: ['result:win', 'r:3', 'mistake:late'] }];
  assert.deepStrictEqual(graded(twice).map(r => r.tags), [['by:runner', 'result:loss', 'setup:prop_portfolio', 'MNQ', 'r:-1', 'mistake:late']]);
  const corrected = [{ ...facts(8), tags: ['by:runner', 'result:win', 'setup:prop_portfolio', 'MNQ', 'r:1.5'] }, { ...grade(8), tags: ['result:loss', 'r:-1.1', 'setup:prop_portfolio', 'grade:D'] }];
  assert.deepStrictEqual(graded(corrected).map(r => r.tags), [['result:loss', 'r:-1.1', 'setup:prop_portfolio', 'grade:D', 'MNQ']], 'the model\'s correcting loss counts, with the runner\'s other tags');
  assert.strictEqual(formSummary(corrected), '0W/1L, E -1.1R');
  assert.strictEqual(formSummary(twice), '0W/1L, E -1R');
  const { liveRecord } = require('../../scripts/lib/trading/track-record');
  assert.deepStrictEqual([liveRecord(twice, 'prop_portfolio').trades, liveRecord(twice, 'prop_portfolio').losses, liveRecord(twice, 'prop_portfolio').wins], [1, 1, 0], 'the track record counts it once');
});

test('the lesson-only pre-read keeps every lesson however the instincts rank; "NW/ML" is a lesson\'s evidence', () => {
  const { lessons } = require('../../scripts/lib/harness-tools/lessons');
  const home = tmpDir();
  const reviews = Array.from({ length: 16 }, (_, k) => ({ ts: `2026-09-0${1 + (k % 8)}T15:${String(k).padStart(2, '0')}:00.000Z`, kind: 'review', text: `orb long #${k}`, tags: ['result:loss', 'setup:prop_portfolio', 'regime:range', 'r:-1', ...(k < 5 ? [`mistake:m${k}`] : [])] }));
  const ls = [
    { ts: '2026-09-09T20:00:00.000Z', kind: 'lesson', text: 'ORB on MNQ before 09:45 ET: 2W/7L', tags: ['setup:prop_portfolio', 'MNQ', 'read:stop-run'] },
    { ts: '2026-09-09T20:05:00.000Z', kind: 'lesson', text: 'Skip shorts into the 15m EMA20: 1W/3L', tags: ['setup:prop_portfolio', 'decision:pass'] },
    { ts: '2026-12-01T20:00:00.000Z', kind: 'lesson', text: 'a later run: skip longs', tags: [] },
  ];
  const env = { FTH_BROKERS_FILE: FAKE_BROKERS, FTH_HOME: home, FAKE_BROKER_JOURNAL: writeJournal(home, [...reviews, ...ls]) };
  const now = () => new Date('2026-09-10T14:00:00.000Z');
  // A continuous combine's second attempt (historyFrom after both lessons): the lessons are still shown.
  const prop = require('../../scripts/lib/trading/prop-state');
  prop.startAttempt(home, { name: 'acct', startBalance: 50000, profitTarget: 3000, maxLossLimit: 2000 }, new Date('2026-09-09T21:00:00.000Z'), { historyFrom: new Date('2026-09-09T21:00:00.000Z') });
  const all = lessons({ kind: 'lesson' }, { env, now }).text.trim().split('\n');
  // The reviews' invented mistake tags (mistake:m0..) are outside the closed vocabulary: left out and said so, counted.
  assert.match(all.at(-1), /^Not shown: 0 lesson\(s\), \d+ mistake tag\(s\), \d+ other tag\(s\)\.$/);
  const out = all.slice(0, -1);
  assert.strictEqual(out.length, 2, out.join(' | '));
  assert.match(out[0], /: read:stop-run$/);
  assert.match(out[1], /: decision:pass$/);
  assert.ok(out.every(l => !/ORB on MNQ|Skip shorts/.test(l)), 'tags and a record, never the reviewer\'s words');
  assert.ok(out.every(l => !/a later run/.test(l)), 'another run\'s (future-dated) lesson is not shown');
  assert.strictEqual(lessons({ kind: 'lesson' }, { env: { ...env, FAKE_BROKER_JOURNAL: writeJournal(tmpDir(), []) }, now }).text, 'No lessons yet.\n');
  assert.throws(() => lessons({ kind: 'mistake' }, { env, now }), /kind: lesson/);
  // The rank: "2W/7L" is nine trades of evidence, not one.
  assert.deepStrictEqual(instincts(ls, { now: now() }).filter(x => x.kind === 'lesson').map(x => x.evidence).sort(), [4, 9]);
});

// The audit's defect 2 (docs: LEARNING-LOOP audit B4): a handful of trades never steers a side. Counts only, no verdict word.
test('no instinct text carries a verdict word from a handful of trades: counts, win rate and E only', () => {
  const journal = [
    ...Array.from({ length: 3 }, () => review('loss', ['setup:prop_portfolio', 'regime:trend-down', 'r:-1'])),
    ...Array.from({ length: 3 }, () => review('win', ['setup:prop_portfolio', 'regime:trend-up', 'r:2'])),
    ...Array.from({ length: 3 }, () => review('scratch', ['setup:trade_lifecycle', 'regime:range', 'r:0'])),
    ...Array.from({ length: 3 }, () => review('win', ['setup:momentum_continuation', 'regime:range'])),
  ];
  const list = instincts(journal, { now: new Date(t + 60000) }).filter(x => x.kind === 'setup');
  assert.ok(list.length >= 4);
  for (const x of list) assert.doesNotMatch(x.text, /favour|avoid|be careful|no edge yet|->/i, x.text);
  assert.match(list.find(x => x.key === 'setup:prop_portfolio regime:trend-down').text, /^prop_portfolio in trend-down: 3 trades, win 0%, E -1R$/);
});

test('an exit, target, trail, stop or size lesson is in no digest, line or instinct; a read lesson stays', () => {
  const { lessonLines } = require('../../scripts/lib/trading/instincts');
  const at = (k, text, tags = ['setup:prop_portfolio']) => ({ ts: new Date(Date.parse('2026-09-01T10:00:00Z') + k * 60000).toISOString(), kind: 'lesson', text, tags });
  const journal = [
    at(1, 'Keep the target working or journal the change first: 0W/5L over 5 trades'),
    at(2, 'Journal the replacement exit before cancelling a target (3 trades)'),
    at(3, 'Wait for the 15m close above the VWAP before a long: 1W/4L over 5 trades', ['setup:prop_portfolio', 'decision:wait']),
  ];
  const now = new Date('2026-09-02T10:00:00Z');
  const shown = [
    ...digest(journal, 10, { now }), ...lessonLines(journal, { n: 10, now }), ...instincts(journal, { now }).map(x => x.text),
  ].join(' | ');
  assert.match(shown, /: decision:wait/, 'the read lesson shows as its tags and record');
  assert.doesNotMatch(shown, /target|replacement exit|Wait for the 15m close/i, 'no reviewer prose');
  assert.strictEqual(lessonLines(journal, { n: 10, now }).leftOut.lessons, 2, 'the two without a read or decision tag are counted');
});

// The mistake instinct is a second way an exit lesson reached the head (audit review): a tag about the exit or the size,
// and the review text it quotes, are filtered by lesson-advice.js's one list; what is dropped is counted.
test('a mistake tag about the exit or the size is in no instinct, digest, form or trade line; its count is left out, not silent', () => {
  const { leftOut, recentForm, recentTrades } = require('../../scripts/lib/trading/instincts');
  const journal = [
    ...Array.from({ length: 3 }, () => review('loss', ['setup:prop_portfolio', 'mistake:plan-drift', 'r:-1'], 'target cancelled 3 min after the fill with no journal reason; keep the target working')),
    review('loss', ['setup:prop_portfolio', 'mistake:oversize', 'r:-1'], 'long loss, four contracts'),
    review('loss', ['setup:prop_portfolio', 'mistake:moved-stop', 'r:-1'], 'moved the stop'),
    ...Array.from({ length: 3 }, () => review('loss', ['setup:prop_portfolio', 'mistake:chased', 'r:-1'], 'keep the target working; chased the 3m reclaim')),
  ];
  const now = new Date(t + 60000);
  const shown = [...digest(journal, 10, { kinds: ['mistake', 'lesson'], now }), ...instincts(journal, { now }).map(x => x.text), recentForm(journal), ...recentTrades(journal)].join(' | ');
  assert.doesNotMatch(shown, /plan-drift|oversize|moved-stop|target/i, shown);
  assert.match(shown, /mistake:chased in 3 of the last/, 'a read mistake stays, without the exit text it quoted');
  assert.deepStrictEqual(leftOut(journal, { now }), { lessons: 0, mistakes: 5, tags: 0 });
  assert.deepStrictEqual(digest(journal, 10, { now }).leftOut, { lessons: 0, mistakes: 5, tags: 0 });
  assert.deepStrictEqual(require('../../scripts/lib/trading/instincts').lessonLines(journal, { n: 5, now }).leftOut, { lessons: 0, mistakes: 5, tags: 0 });
});

// Round-4 review: the trade line, the setup instinct and the lesson key took their values from the tags' free text (three
// mutants survived). Each surface now fails on the free value, with the closed value beside it.
test('the trade line shows only a loaded strategy as its setup and only a regime word as its regime; a free value is ? and no regime', () => {
  const { tradeLine, recentTrades } = require('../../scripts/lib/trading/instincts');
  const rv = (setup, regime) => review('loss', [`setup:${setup}`, ...(regime ? [`regime:${regime}`] : []), 'r:-1'], 'long');
  assert.strictEqual(tradeLine(rv('prop_portfolio', 'range')), 'prop_portfolio long loss -1R in range');
  assert.strictEqual(tradeLine(rv('orb-hold-to-3R', 'hold-winners-3R')), '? long loss -1R');
  assert.strictEqual(tradeLine(rv('prop_portfolio', 'let-it-run')), 'prop_portfolio long loss -1R');
  assert.doesNotMatch(recentTrades([rv('size-down-to-1-MNQ', 'trend-up'), rv('prop_portfolio', 'size-up')]).join('|'), /size|hold|orb/);
});

test('the lessons tool shows a lesson\'s key from its content tags only, and counts the free setup, regime and evidence values it drops', () => {
  const { lessons } = require('../../scripts/lib/harness-tools/lessons');
  const home = tmpDir();
  const ls = [{ ts: '2026-09-09T20:00:00.000Z', kind: 'lesson', text: 'Hold winners to 3R; size down to 1 MNQ after a loss.', tags: ['setup:orb-hold-to-3R', 'regime:hold-winners-3R', 'evidence:size-down-to-1-MNQ', 'E:+2R-if-held', 'read:3m-break', 'MNQ'] }];
  const env = { FTH_BROKERS_FILE: FAKE_BROKERS, FTH_HOME: home, FAKE_BROKER_JOURNAL: writeJournal(home, ls) };
  const out = JSON.parse(lessons({ json: true }, { env, now: () => new Date('2026-09-10T14:00:00.000Z') }).text);
  assert.deepStrictEqual(out.filter(x => x.kind === 'lesson').map(x => x.key), ['read:3m-break']);
  assert.doesNotMatch(JSON.stringify(out), /orb|hold|size-down|if-held|1-MNQ/i);
  assert.match(out.at(-1).text, /Not shown: 0 lesson\(s\), 0 mistake tag\(s\), 4 other tag\(s\)\./);
});

test('scripts/lessons.js prints the reviewers\' full text to a person, and the tags-and-counts view inside a trading run (FTH_AUTONOMOUS=1)', () => {
  const dir = tmpDir();
  const journal = [{ ts: '2026-10-05T14:00:00.000Z', kind: 'lesson', text: 'Wait for the 15m close above the VWAP before a long.', tags: ['setup:prop_portfolio', 'decision:wait'] }];
  const run = extra => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lessons.js'), '--json'], { encoding: 'utf8', env: { ...process.env, FTH_BROKERS_FILE: FAKE_BROKERS, FAKE_BROKER_JOURNAL: writeJournal(dir, journal), FTH_NOW: '2026-10-06T14:00:00Z', ...extra } });
  const person = run({ FTH_AUTONOMOUS: '' });
  assert.strictEqual(person.status, 0, person.stderr);
  assert.match(person.stdout, /Wait for the 15m close above the VWAP/);
  const trading = run({ FTH_AUTONOMOUS: '1' });
  assert.strictEqual(trading.status, 0, trading.stderr);
  assert.doesNotMatch(trading.stdout, /Wait for the 15m close|advice, weigh it/);
  assert.match(trading.stdout, /decision:wait/);
});

test('the lessons tool decides which setup: values are strategies from its own call\'s environment (FTH_STRATEGIES_DIRS), not the process\'s', () => {
  const { lessons } = require('../../scripts/lib/harness-tools/lessons');
  const { FX_STRATEGIES } = require('../helpers');
  const home = tmpDir();
  const ls = [{ ts: '2026-09-09T20:00:00.000Z', kind: 'lesson', text: 'x', tags: ['setup:fx_break', 'read:3m-break'] }];
  const env = { FTH_BROKERS_FILE: FAKE_BROKERS, FTH_HOME: home, FAKE_BROKER_JOURNAL: writeJournal(home, ls) };
  const call = e => JSON.parse(lessons({ json: true }, { env: e, now: () => new Date('2026-09-10T14:00:00.000Z') }).text);
  assert.match(call(env).at(-1).text, /1 other tag\(s\)/, 'fx_break is no strategy of the default set');
  assert.strictEqual(call({ ...env, FTH_STRATEGIES_DIRS: FX_STRATEGIES }).some(x => x.kind === 'left-out'), false, 'it is one of the call\'s own set');
  assert.match(call(env).at(-1).text, /1 other tag\(s\)/, 'and the next call without it is as before');
});
