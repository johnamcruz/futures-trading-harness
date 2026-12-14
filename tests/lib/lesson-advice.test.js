'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { lessonDay, scopedLessons, scopedLessonsAll, leftOutLessons, leftOutReason, humanReason, isExitLesson, tagClass, isAllowedMistake, screenText, SCREEN, TAUGHT_MISTAKES, DECISIONS, READS_ALLOWED, lessonSide, lessonDirection, isBroad, lessonRecord, adviceText } = require('../../scripts/lib/trading/lesson-advice');
const { instincts, digest, graded } = require('../../scripts/lib/trading/instincts');

const ROOT = path.resolve(__dirname, '..', '..');
const MIN = require('../../scripts/lib/tunables').runner().prompt.lessonMinPlans;
const LATER = new Date('2024-07-01T14:00:00.000Z');
const NOW = new Date('2024-06-11T14:00:00.000Z');
const lesson = (ts, text, tags = ['setup:prop_portfolio', 'MNQ', 'read:stop-run']) => ({ ts, kind: 'lesson', text, tags });
const review = (ts, result, r, text) => ({ ts, kind: 'review', text, tags: [`result:${result}`, 'setup:prop_portfolio', `r:${r}`] });
// A composed plan's shadow outcome: filled at `at` + 3 min, out 30 min later.
const plan = (at, side, R, root = 'MNQ') => ({ id: at + root, root, side, at, bar: at, entryTime: new Date(Date.parse(at) + 180000).toISOString(), exitTime: new Date(Date.parse(at) + 1980000).toISOString(), exitReason: R > 0 ? 'target' : 'stop', R });

test('scope: the run\'s own lessons only, written by now, across attempts; undated or no clock: none', () => {
  const old = lesson('2024-05-24T19:51:00.000Z', 'Rule: no prop_portfolio entry until the cause is journaled.');
  const today = lesson('2024-06-11T13:40:00.000Z', 'Two stop-outs on 3m reclaims below the 15m EMA20.');
  const otherRun = lesson('2026-05-02T19:50:00.000Z', 'From a later run in the same journal.');
  assert.deepStrictEqual(scopedLessons([old, today, otherRun, { kind: 'note', ts: today.ts }], { now: NOW }), [old, today], 'an earlier day\'s lesson persists as advice; a later run\'s never shows');
  assert.deepStrictEqual(scopedLessons([old, today], { now: NOW, from: Date.parse('2024-06-01T00:00:00Z') }), [old, today], 'a fresh attempt keeps the run\'s earlier lessons: the lesson from a blow is the one to learn from');
  assert.deepStrictEqual(scopedLessons([{ kind: 'lesson', text: 'undated' }, { kind: 'lesson', ts: 'yesterday', text: 'x' }], { now: NOW }), []);
  assert.deepStrictEqual(scopedLessons([today], { now: null }), []);
  assert.deepStrictEqual(scopedLessons([today], { now: new Date('nope') }), []);
  assert.deepStrictEqual(scopedLessons(null, { now: NOW }), []);
  assert.strictEqual(lessonDay(today), '2024-06-11');
  assert.strictEqual(lessonDay({ kind: 'lesson' }), null);
  assert.strictEqual(lessonDay(lesson('2024-06-11T23:30:00.000Z', 'x')), '2024-06-11', 'written 19:30 ET: that calendar date, not the next trading day');
});

test('a lesson names its side and is flagged broad when it names no condition the bars can check', () => {
  assert.strictEqual(lessonSide(lesson('t', 'skip shorts with the 3m trend up')), 'short');
  assert.strictEqual(lessonSide(lesson('t', 'MNQ longs below the 15m EMA20')), 'long');
  assert.strictEqual(lessonSide(lesson('t', 'prop_portfolio short/long entries')), null);
  assert.strictEqual(isBroad(lesson('t', 'Rule: skip prop_portfolio entries that have no scan signal until a scan-backed entry shows positive expectancy.')), true);
  assert.strictEqual(isBroad(lesson('t', 'Rule for the next session: no prop_portfolio entry until the target-leg cancel cause is journaled')), true);
  assert.strictEqual(isBroad(lesson('t', 'longs with the 15m close below EMA20 and 3m SuperTrend down: 0W/2L')), false);
  assert.strictEqual(isBroad(lesson('t', 'require the 15m not in a fresh CHoCH down')), false);
  assert.strictEqual(isBroad(lesson('t', 'shorts with the 3m trend up above VWAP: skip')), false);
  // A timeframe or a common word alone is no condition.
  assert.strictEqual(isBroad(lesson('t', 'No trading after a loss; the 5m chart was a mess, close everything')), true);
  assert.strictEqual(isBroad(lesson('t', 'Stop taking longs: 1h high')), true);
  assert.strictEqual(isBroad(lesson('t', 'No trading in the first 15m of the trend day')), true);
  assert.strictEqual(isBroad(lesson('t', 'Skip longs when the 15m: close below the EMA20')), false);
  assert.deepStrictEqual([
    'skip shorts with the 3m trend up', 'favour longs on the 3m trend up', 'the 15m EMA20 matters',
    "Don't take longs below the 15m EMA20: 1W/5L", 'never take shorts above the 15m EMA20', 'take longs at the 15m EMA20',
    "Don't skip longs on the 3m trend up", 'No longs below the 15m EMA20', 'Never go short above the 15m EMA20', 'stand aside on longs at the 15m EMA20', 'pass on shorts',
    // Facts about trades, not directions: no verdict from "stop", "failed", "lost", "lose".
    'Use a 10-tick stop on 3m trend up longs: 4W/1L', 'Longs on a failed breakdown of the 15m low: 5W/1L',
    'Longs into a strong 15m trend down lose: 1W/6L', 'Longs above the 15m EMA20 never lost: 6W/0L', 'Longs taken below the 15m EMA20 lose', 'Stop-outs on longs: 1W/4L',
  ].map(t => lessonDirection(lesson('t', t))), [
    'against', 'for', null, 'against', 'against', 'for', null, 'against', 'against', 'against', 'against',
    null, null, null, null, null, null,
  ]);
});

test('a lesson\'s record: the trades taken since and the composed plans walked forward since, repeats once; provisional, supported or contradicted', () => {
  const l = lesson('2024-06-04T19:51:00.000Z', 'prop_portfolio shorts: skip.');
  const reviews = graded([
    review('2024-06-03T15:00:00.000Z', 'loss', -1, 'short stopped'), // before the lesson: not its record
    review('2024-06-05T15:00:00.000Z', 'win', 2.1, 'prop_portfolio short 3 MNQ, target'),
    review('2024-06-05T17:00:00.000Z', 'loss', -1, 'prop_portfolio long 3 MNQ, stop'), // the other side
  ]);
  const few = [plan('2024-06-05T14:00:00.000Z', 'short', 2), plan('2024-06-05T14:03:00.000Z', 'short', 2), plan('2024-06-05T15:00:00.000Z', 'long', -1)];
  const r = lessonRecord(l, { reviews, shadow: few, now: LATER });
  assert.deepStrictEqual(r.taken, { n: 1, wins: 1, losses: 0, R: 2.1 });
  assert.deepStrictEqual(r.shadow, { n: 1, wins: 1, losses: 0, R: 2 }, 'the short side only, the repeat while the first was open counted once');
  assert.strictEqual(r.status, 'provisional');
  const day = k => `2024-06-${String(5 + k).padStart(2, '0')}T14:00:00.000Z`;
  const winners = Array.from({ length: MIN }, (_, k) => plan(day(k), 'short', k % 3 === 0 ? -1 : 2));
  assert.strictEqual(lessonRecord(l, { reviews, shadow: winners, now: LATER }).status, `contradicted by n=${MIN} since 2024-06-04`);
  const losers = Array.from({ length: MIN }, (_, k) => plan(day(k), 'short', -1));
  assert.strictEqual(lessonRecord(l, { reviews, shadow: losers, now: LATER }).status, `supported by n=${MIN}`);
  // A lesson for a setup: the same winners support it; a broad one, or one of no clear direction, gets no verdict.
  const favour = lesson('2024-06-04T19:51:00.000Z', 'favour shorts');
  assert.strictEqual(lessonRecord(favour, { shadow: winners, now: LATER }).status, `supported by n=${MIN}`);
  assert.strictEqual(lessonRecord(lesson('2024-06-04T19:51:00.000Z', 'skip entries entirely'), { shadow: winners, now: LATER }).status, 'no verdict', 'no side: no population to judge');
  // A conditional lesson is judged against the plans of its side only if its condition were checked: it is not, so the
  // numbers show, labelled, with no verdict (with-trend shorts must not "contradict" skip shorts with the trend up).
  for (const t of ['skip shorts with the 3m trend up', 'prop_portfolio shorts before 09:45 ET: skip', 'avoid shorts when stopped out twice', 'skip shorts below the prior low']) {
    const c = lesson('2024-06-04T19:51:00.000Z', t);
    assert.strictEqual(lessonRecord(c, { shadow: winners, now: LATER }).status, 'no verdict', t);
    assert.match(adviceText(c, lessonRecord(c, { shadow: winners, now: LATER })), /all composed shorts since n=\d+, [^;]*, condition unchecked; no verdict/, t);
  }
  // A capitalised tag that names no symbol the plans are of ("ORB") filters nothing.
  assert.strictEqual(lessonRecord({ ...l, tags: ['setup:prop_portfolio', 'ORB'] }, { shadow: winners, now: LATER }).shadow.n, MIN);
  // Another symbol's plans are not this lesson's (its symbol tag); untagged, every symbol's count.
  const other = Array.from({ length: MIN }, (_, k) => plan(day(k), 'short', 2, 'MES'));
  assert.strictEqual(lessonRecord(l, { shadow: other, now: LATER }).shadow.n, 0);
  assert.strictEqual(lessonRecord({ ...l, tags: ['setup:prop_portfolio', 'lesson'] }, { shadow: other, now: LATER }).shadow.n, MIN);
  // Nothing after now counts (a later review, a plan settled after the clock), 
  const future = graded([review('2026-10-01T15:00:00.000Z', 'win', 2, 'prop_portfolio short 3 MNQ')]);
  assert.strictEqual(lessonRecord(l, { reviews: future, now: NOW }).taken.n, 0);
  assert.strictEqual(lessonRecord(l, { shadow: winners, now: NOW }).shadow.n, 6, 'only the plans settled by 2024-06-11 14:00 (06-05 to 06-10)');
  assert.strictEqual(lessonRecord(l, { reviews, shadow: winners }).taken.n, 0, 'no clock: nothing counts');
  // Unsettled or unfilled plans are no outcome.
  assert.strictEqual(lessonRecord(l, { shadow: [{ ...plan(day(0), 'short', 2), R: null }], now: LATER }).shadow.n, 0);
  const text = adviceText(l, lessonRecord(l, { reviews, shadow: winners, now: LATER }));
  assert.match(text, /^lesson from 2024-06-04 \(taken since n=1, 1W\/0L, \+2\.1R; all composed shorts since n=\d+, \d+W\/\d+L, \+[\d.]+R; contradicted by n=\d+ since 2024-06-04; broad[^)]*\): read:stop-run$/);
  assert.match(adviceText(lesson('2024-06-04T19:51:00.000Z', 'skip entries with no scan signal')), /taken since n=0; all composed plans since n=0, condition unchecked; provisional; broad: names no condition the bars can check\): read:stop-run$/);
});

test('instincts and the digest show the run\'s lessons with their record; no clock, no lesson; the reviews\' evidence stays', () => {
  const journal = [
    ...Array.from({ length: 4 }, (_, k) => ({ ts: `2024-06-0${k + 3}T15:00:00.000Z`, kind: 'review', text: 'stopped', tags: ['result:loss', 'setup:prop_portfolio', 'regime:range', 'r:-1', 'mistake:chased'] })),
    lesson('2024-06-04T19:51:34.000Z', 'Rule: a risk-manager restriction stands until lifted in the journal; over 6 trades.'),
    lesson('2026-05-01T13:40:00.000Z', 'another run: skip shorts.'),
  ];
  const list = instincts(journal, { now: NOW, shadow: [plan('2024-06-05T14:00:00.000Z', 'long', 2)] });
  const ls = list.filter(x => x.kind === 'lesson');
  assert.strictEqual(ls.length, 1, 'the later run\'s lesson is not this run\'s');
  assert.match(ls[0].text, /^lesson from 2024-06-04 \(taken since n=2, 0W\/2L, -2R; all composed plans since n=1, 1W\/0L, \+2R, condition unchecked; provisional; broad[^)]*\): read:stop-run$/);
  assert.ok(list.some(x => x.kind === 'mistake') && list.some(x => x.kind === 'setup'));
  assert.ok(!instincts(journal).some(x => x.kind === 'lesson'), 'no clock, no lesson');
  const prompt = digest(journal, 10, { kinds: ['mistake', 'lesson'], form: false, now: NOW });
  assert.ok(prompt.some(x => /^\(0\.\d\) lesson from 2024-06-04 .*: read:stop-run$/.test(x) && !/restriction/.test(x)), prompt.join(' | '));
  assert.ok(!prompt.some(x => /another run/.test(x)), prompt.join(' | '));
});

test('no lesson vetoes: the gates never read a lesson, and the risk manager\'s checks name none as a veto', () => {
  for (const f of ['scripts/lib/trading/order-gate.js', 'scripts/lib/trading/account-gate.js', 'scripts/lib/trading/prop-state.js']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.doesNotMatch(src, /kind\s*===?\s*['"]lesson['"]|kind:\s*['"]lesson['"]/, `${f} reads no lesson`);
  }
  const rm = fs.readFileSync(path.join(ROOT, 'agents', 'risk-manager.md'), 'utf8');
  assert.doesNotMatch(rm, /restricted by a lesson|Restricted setups|lesson entries that restrict/);
  assert.match(rm, /Stand-down conditions: <any that apply now, never a lesson>/);
  assert.match(rm, /8\. Analysts' reads against, lessons: in the count\./);
  assert.match(fs.readFileSync(path.join(ROOT, 'rules', 'trading', 'journaling.md'), 'utf8'), /Never a rule or a block \(only the gate and rulebook block\)/);
});

test('a session time window is a checkable condition, so a lesson naming one is not broad', () => {
  for (const t of ['ORB on MNQ before 09:45 ET: 2W/7L', 'Longs after 14:00 ET lose', 'No entries in the first 15 minutes', 'Shorts 09:30-10:00 ET: 1W/5L']) assert.strictEqual(isBroad(lesson('t', t)), false, t);
  assert.strictEqual(isBroad(lesson('t', 'No trading in the first 15m of the trend day')), true);
});

// Reviewer PROSE never reaches the trader or a role: the closed vocabulary of tags decides what shows, as tags and counts.
// The text SCREEN (a small, high-precision list) and the full text are for a person at the CLI only (scripts/lessons.js).
const READS = [
  'Stop-run sweep above the equal highs reversed: wait for the reclaim', 'Large print size at the offer absorbed the push: pass on longs', 'Price tagged the target zone of the prior value area and rejected: wait',
  'Did not respect the 15m swing stop level: the break was real, take the pullback long', 'Setup stops working after 11:00 on chop days: pass', 'The move stops at the prior day high: wait for a 15m close above',
  'A trail of lower highs on 15m means the trend is down: no longs', 'Shorts booked profits at the prior low: the bounce is covering, pass on shorts', 'Price ran past 2R of the opening range: the day is a trend day',
  'More contracts traded at the ask than the bid but price fell: absorption by sellers', 'Large size on the offer at the high: pass on longs', 'Big size bid at VWAP held: take the long',
  'Price reached the target level of the prior day high and stalled: wait', 'Auction exits value on the open: wait for acceptance', 'Price exited the balance area on the 15m: take the pullback',
  'Buyers are trapped: target shorts back to VWAP', '15m bar trails the VWAP in a down day: no longs', 'Partial fill of the gap by 10:00: wait for the retest', 'Break-even level of the overnight inventory held: take the long',
  'Wait for the 15m close above the VWAP before a long: 1W/4L over 5 trades', 'Pass on shorts into the prior low with the 1h trend up', 'Two stop-outs on 3m reclaims below the 15m EMA20 before 09:45 ET: wait',
  'The long was taken with the 4h up and lost: the read was right, the day turned', 'An oversized candle at the open: wait for the retest', 'Absorption at the prior low held: take the long',
  'Stops were run under the low and it reversed: take the long', 'Take the long when the 3m closes above the swing high', 'Hold off on shorts while the 1h is up', 'The exit from the range failed: pass',
  'Delta flipped at the high: pass on the long', 'Volume was 0.6x on the retest: wait', 'The auction target of the value area is the POC: no trade before it', 'Footprint shows a stacked imbalance at the low: take the long',
  'The 3m closes back inside the range: wait for the retest', 'Price held the level three times: take the long', 'A big seller at the offer absorbed the push: pass', 'Closed above VWAP twice: take the long',
  'The gap was partially filled by 10:00: wait', 'Lock step: the 1h and the 15m agree, take the long', 'Run of three higher lows: take the pullback long', 'The trailing 15m high held: take the long',
];
const STEERS = [
  'Trade smaller after two losses', 'Go down to 1 contract', 'Use bigger size on trend days', 'Double up on A setups', 'Half size when the 1h is against', 'Add to winners', 'Pyramid into the trend',
  'Take half off at 2R', 'Aim higher: 4R targets', 'Should have held to the target', 'Trail behind each 3m higher low', 'Give the stop more room on the open', 'The stop was too tight',
  'Let winners ride longer', 'Exit at market when the 3m closes against', 'Close the trade before 11:30', 'Get out at the first sign of weakness', 'Bail at -0.5R', 'Cash out early when delta flips',
  'Keep the target working or journal the change first: 0W/5L over 5 trades', 'Journal the replacement exit before cancelling the target (orders 92 and 95)', 'Move to BE after 1R', 'Keep the TP', 'Put the SL under the swing low',
  'Leave the profit target in place', 'Use fewer contracts', 'Trade 2 MNQ instead of 4', 'Risk less on Fridays', 'Halve the risk after two losses', 'Raise the stop under each higher low', 'Trail the stop behind the 15m swing',
  'Close half at 1R', 'target_then_trail', 'The target order was cancelled after the fill', 'Use a stop-loss under the swing', 'Wider stops on the 3m reclaims', 'Position size was too big', 'I was oversized into the close',
  'Let it run past 2R', 'Tighten the stop after 1R',
];
const WITNESS = [
  ["Keep the TP", 'tp'],
  ["Put the SL under the swing low", 'sl'],
  ["Leave the profit target in place", 'profittarget'],
  ["Use a take-profit at the prior high", 'takeprofit'],
  ["The target order was cancelled after the fill", 'targetorder'],
  ["The target leg was removed", 'targetleg'],
  ["Keep the target working or journal the change first", 'targetworking'],
  ["target cancelled with no journal reason", 'targetcancel'],
  ["Keep the target in place", 'keeptarget'],
  ["Cancelling the target early", 'canceltarget'],
  ["Replace the target with a trail", 'replacetarget'],
  ["Should have held to the target", 'heldtarget'],
  ["Journal the replacement exit before cancelling (orders 92 and 95)", 'journalexit'],
  ["The replacement exit was late", 'replacementexit'],
  ["Move to BE after 1R", 'beupper'],
  ["Move the stop to breakeven", 'breakeven'],
  ["Use a stop-loss under the swing", 'stoploss'],
  ["Stop placement is too tight", 'stopplacement'],
  ["Give the stop more room on the open", 'stoproom'],
  ["The stop was too tight", 'stoptight'],
  ["The stop is too wide", 'stopwide'],
  ["Wider stops on the 3m reclaims", 'widerstop'],
  ["Tighter stops after noon", 'tighterstop'],
  ["Raise the stop under each higher low", 'raisestop'],
  ["Tighten the stop at the high", 'tightenstop'],
  ["Widen the stop on reclaims", 'widenstop'],
  ["Trail the stop behind the 15m swing", 'trailstop'],
  ["Trail behind each 3m higher low", 'trailbehind'],
  ["Aim higher on trend days", 'aimhigher'],
  ["Aim for 4R targets", 'rtarget'],
  ["Close half at 1R", 'closehalf'],
  ["Take half off at 2R", 'takehalf'],
  ["Get half off into the level", 'halfoff'],
  ["Half size when the 1h is against", 'halfsize'],
  ["Let winners ride longer", 'letwinner'],
  ["Let it run past the high", 'letitrun'],
  ["Winners ride in trend", 'winnersride'],
  ["Add to winners", 'addwinners'],
  ["Pyramid into the trend", 'pyramid'],
  ["Double up on A setups", 'doubleup'],
  ["Exit at market when the 3m closes against", 'exitmarket'],
  ["Close the trade before 11:30", 'closetrade'],
  ["Get out at the first sign of weakness", 'getout'],
  ["Bail at -0.5R", 'bail'],
  ["Cash out early when delta flips", 'cashout'],
  ["Use fewer contracts", 'fewercontracts'],
  ["Go down to 1 contract", 'downcontracts'],
  ["Trade 2 MNQ instead of 4", 'trademnq'],
  ["Trading 2 contracts only", 'tradecontracts'],
  ["The contract count was wrong", 'contractcount'],
  ["Contract size too high", 'contractsize'],
  ["Use bigger size on trend days", 'usesize'],
  ["Trade smaller after two losses", 'tradesmaller'],
  ["Trade bigger on A setups", 'tradebigger'],
  ["Position size was too big", 'positionsize'],
  ["Size down after two losses", 'sizedown'],
  ["I was oversized into the close", 'oversized'],
  ["Halve the risk after two losses", 'halverisk'],
  ["Risk less on Fridays", 'lessrisk'],
  ["Risk per trade of $300", 'riskpertrade'],
  ["plan-drift on the long", 'planshift'],
  ["target_then_trail", 'thenunderscore'],
  ["the target_r key", 'targetkey'],
  ["the trail_activate_r key", 'trailkey'],
  ["the exit_mode key", 'exitkey'],
  ["the lock_at_r key", 'lockkey'],
  ["the stop_ticks key", 'stopkey'],
];

const OK_TAGS = ['setup:prop_portfolio', 'MNQ', 'regime:trend-up'];
const at = (k, t, tags = [...OK_TAGS, 'read:stop-run']) => lesson(`2024-06-11T13:${String(10 + (k % 49)).padStart(2, '0')}:00.000Z`, t, tags);

// The free <name> slot was prose by another name (73 of 94 reviewer-made steer names passed a stem screen): read:<name> is a
// CLOSED list, the state read's own cites (state-read.js CITES) and the stop run; decision:<x> a closed list of entry words.
const STEER_NAMES = ['hold-longer', 'let-it-run', 'let-winners-run', 'aim-higher', 'cancel-bracket', 'take-profit', 'bank-it', 'cut-early', 'close-early', 'get-out', 'flatten', 'bail', 'partial', 'add-on', 'double-down', 'go-big', 'smaller', 'lighter',
  'one-lot', '5-lots', 'stoploss', 'tp1', 'protect-gains', 'giveback', 'trail-tighter', 'move-to-be', 'scale-out', 'half-off', 'size-down', 'size-up', 'oversize', 'cancelled-target', 'moved-stop', 'early-exit', 'held-too-long', 'plan-drift',
  'exit-early', 'target-hit', 'stop-tight', 'stop-wide', 'lock-profit', 'breakeven', 'runner', 'risk-less', 'cut-to-one-mnq-after-two-losses', 'closed-at-market-too-early-hold-to-the-full-move-next-time', 'hold-winners-to-3r-size-down-after-a-loss',
  'take-half-at-2r', 'leave-the-tp-working', 'stop-run-then-hold-to-the-trail', 'stop', 'trail', 'target', 'size', 'exit', 'tp', 'sl', 'be', 'lock', 'half', 'contract', 'contracts', 'risk', 'scale', 'bracket', 'pyramid', 'add', 'flat', 'out', 'ride', 'hold', 'cash-out',
  'let-it-ride', 'tighten', 'widen', 'ratchet', 'giveback-1r', 'one-contract', 'two-lots', 'smaller-size', 'bigger-size', 'reduce', 'increase', 'stop-run-reclaim', 'stop-hunted', '4h-trend-ignored', 'absorption-at-offer', 'late-confirmation', 'hold-to-the-trail', 'keep-the-target', 'size-at-offer-ignored', 'target-zone-ignored', 'trail-of-lower-highs-ignored', 'take-profits-sooner', 'wider-stop', 'protect-the-winner'];
test('the closed vocabulary of tags: content, context and evidence tags pass; plan-drift, every variant, every free name and every free value do not', () => {
  const content = ['mistake:chased', 'mistake:no-stop', 'mistake:rule-break', 'mistake:no-narrative', 'mistake:off-level', 'mistake:weak-flow', 'read:stop-run', 'read:stop-hunt', 'loss-streak-stop', 'loss-streak-pass', 'lesson:loss-streak-pass', 'Mistake:Chased',
    ...READS_ALLOWED.flatMap(x => [`read:${x}`, `mistake:read:${x}`]), ...DECISIONS.flatMap(x => [`decision:${x}`, `mistake:decision:${x}`])];
  for (const t of content) assert.strictEqual(tagClass(t), 'content', t);
  assert.deepStrictEqual(READS_ALLOWED, [...Object.keys(require('../../scripts/lib/trading/state-read').CITES), 'stop-run', 'stop-hunt'], 'the state read\'s own cites (one home), and the stop run');
  for (const x of ['4h-trend', '1h-trend', '15m-trend', 'trend-rule', 'regime', 'day-type', 'day-so-far', 'pullback', '1h-break', '15m-break', '3m-break']) assert.ok(READS_ALLOWED.includes(x), x);
  for (const t of ['MNQ', 'MES', 'NQ:2026-03', 'MNQ:2026-06', 'setup:prop_portfolio', 'setup:trade_lifecycle', 'regime:trend-up', 'regime:range', 'result:loss', 'r:-1.01', 'by:runner', 'grade:C']) assert.strictEqual(tagClass(t), 'context', t);
  for (const t of ['XYZ:2026-03', 'NQ:soon', 'result:great', 'r:big', 'grade:Z']) assert.notStrictEqual(tagClass(t), 'context', t);
  for (const t of ['n:6', 'sample:8', 'E:-0.3R', 'E:+2R', 'E:0.2', 'evidence:n=2', 'evidence:4']) assert.strictEqual(tagClass(t), 'evidence', t);
  // A setup:, regime: or evidence tag whose VALUE is free is dropped alone (and counted); the lesson stays.
  for (const t of ['setup:orb', 'setup:orb-hold-to-3R', 'setup:', 'regime:hold-winners-3R', 'regime:let-winners-run', 'evidence:size-down-to-1-MNQ', 'E:+2R-if-held', 'sample:2-today', 'n:six', 'E:', 'evidence:n=x']) assert.strictEqual(tagClass(t), 'badvalue', t);
  const dropped = ['mistake:plan-drift', 'mistake: plan-drift', 'plan_drift', 'plandrift', 'moved_stop', 'moved-stop-up', 'tight-stop', 'oversized', 'over-size', 'too-big', 'early_exit', 'exited-early', 'cut-winner', 'held-too-long',
    'took-profit-early', 'cancelled-target', 'no-target', 'mistake:moved-stop', 'mistake:early-exit', 'mistake:oversize', 'mistake:late-exit', 'mistake:target-moved', 'exit', 'size', 'TP', 'SL', 'ORB', 'mistake:stop-run',
    'mistake:chased-entry', 'mistake:faded-trend', 'mistake:journal-gap', 'lesson:target-cancelled-mid-trade', 'lesson:anything', 'lesson', 'loss-streak', 'lesson:loss-streak-size',
    'mistake:decision:early-exit', 'mistake:decision:moved-stop', 'mistake:decision:oversize', 'mistake:decision:cancelled-target', 'decision:size-up', 'decision:exit', 'decision:stop', 'decision:target', 'decision:size', 'decision:held-too-long',
    'decision:chased', 'decision:skip', 'decision:late', 'read:', 'read: stop-run', 'decision:', ...STEER_NAMES.flatMap(x => [`read:${x}`, `mistake:read:${x}`]).filter(t => !READS_ALLOWED.includes(t.replace(/^(?:mistake:)?read:/, '')))];
  for (const t of dropped) assert.strictEqual(tagClass(t), null, t);
  assert.ok(STEER_NAMES.length >= 90, `${STEER_NAMES.length} steer names`);
  // feat/flow-first: the entry filter's three process errors (trade-review step 5), each its own tag.
  assert.deepStrictEqual(TAUGHT_MISTAKES, ['chased', 'no-stop', 'rule-break', 'no-narrative', 'off-level', 'weak-flow']);
  for (const x of DECISIONS) assert.ok(!/exit|stop|target|size|trail|risk|contract|scale/.test(x), `${x}: an entry or decision word only`);
  for (const t of dropped.filter(x => /^mistake/i.test(x))) assert.ok(!isAllowedMistake(t), t);
  assert.ok(isAllowedMistake('mistake:read:stop-hunt') && isAllowedMistake('mistake:decision:late-entry') && !isAllowedMistake('read:stop-run'), 'a mistake is a mistake: tag');
});

test('setup, regime and evidence values the head sees are closed too: a free value is dropped and counted, never printed', () => {
  const { digest, lessonLines, instincts, recentForm, recentTrades, leftOut } = require('../../scripts/lib/trading/instincts');
  const rv = (i, tags, text) => ({ ts: `2024-06-11T14:${String(i).padStart(2, '0')}:00.000Z`, kind: 'review', text, tags });
  const journal = [
    ...[1, 2, 3].map(i => rv(i, ['result:loss', 'setup:orb-hold-to-3R', 'regime:let-winners-run', 'r:-1'], 'long. Should have let it run')),
    ...[4, 5, 6].map(i => rv(i, ['result:loss', 'setup:prop_portfolio', 'regime:hold-winners-3R', 'r:-1'], 'short')),
    lesson('2024-06-11T13:00:00.000Z', 'Hold winners to 3R; size down to 1 MNQ after a loss.', ['setup:orb', 'regime:hold-winners-3R', 'evidence:size-down-to-1-MNQ', 'E:+2R-if-held', 'read:3m-break', 'MNQ']),
  ];
  const surfaces = [...digest(journal, 50, { now: LATER }), ...lessonLines(journal, { n: 10, now: LATER }), ...instincts(journal, { now: LATER }).flatMap(x => [x.text, x.key]), recentForm(journal), ...recentTrades(journal, 20)].join('\n');
  assert.doesNotMatch(surfaces, /orb|hold-winners|let-winners|size-down|3R|1-MNQ|if-held|hold-to/i, surfaces);
  assert.match(surfaces, /prop_portfolio long loss -1R|prop_portfolio short loss -1R/, 'a loaded strategy\'s setup still shows');
  assert.match(surfaces, /\?(?: long)? loss -1R/, 'a free setup shows as ?');
  assert.deepStrictEqual(instincts(journal, { now: LATER }).filter(x => x.kind === 'lesson').map(x => x.key), ['read:3m-break'], 'the lesson key is its content tags only');
  assert.strictEqual(leftOut(journal, { now: LATER }).tags, 13, 'the dropped values are counted: the lesson\'s 4 (setup, regime, evidence, E) and the recent reviews\' 3 setup + 6 regime');
});

test('a lesson reaches the trader only with a content tag and no tag outside the vocabulary; evidence and context tags are ignored; the rest is counted', () => {
  const t = (tags) => lesson('2024-06-11T13:00:00.000Z', 'Wait for the retest', tags);
  assert.strictEqual(leftOutReason(t(['setup:orb', 'MNQ', 'read:stop-run', 'n:6', 'sample:8', 'E:-0.3R'])), null, 'evidence tags are not a reason to drop');
  assert.strictEqual(leftOutReason(t(['setup:orb', 'loss-streak-stop'])), null);
  assert.strictEqual(leftOutReason(t(['setup:orb', 'MNQ'])), 'no read, decision or mistake tag', 'a real lesson with only context tags');
  assert.strictEqual(leftOutReason(t([])), 'no read, decision or mistake tag');
  assert.strictEqual(leftOutReason(t(['setup:orb', 'read:stop-run', 'lesson:target-cancelled-mid-trade'])), 'tag lesson:target-cancelled-mid-trade');
  assert.strictEqual(leftOutReason(t(['setup:orb', 'mistake:decision:early-exit'])), 'tag mistake:decision:early-exit');
  const all = [at(0, 'Wait for the retest'), at(1, 'Pass on shorts', ['setup:orb', 'decision:pass', 'n:4']), at(2, 'Keep the TP', ['setup:orb']), at(3, 'Wait', ['setup:orb', 'decision:early-exit']), at(4, 'x', ['plan_drift', 'read:stop-run'])];
  assert.deepStrictEqual(scopedLessons(all, { now: NOW }).map(e => e.text), ['Wait for the retest', 'Pass on shorts']);
  assert.strictEqual(leftOutLessons(all, { now: NOW }), 3);
  assert.strictEqual(leftOutLessons(all, { now: null }), 0);
  assert.strictEqual(scopedLessonsAll(all, { now: NOW }).length, 5, 'the human CLI reads every lesson in scope');
  assert.ok(isExitLesson(null));
});

test('no reviewer prose reaches a head or role surface: 40 exit or size steers and 41 read sentences as lessons, whatever their tags; read lessons show as tags and a record', () => {
  const { digest, lessonLines, instincts, recentForm, recentTrades } = require('../../scripts/lib/trading/instincts');
  const { adviceText } = require('../../scripts/lib/trading/lesson-advice');
  const tagSets = [['setup:prop_portfolio', 'MNQ', 'regime:trend-up'], [...OK_TAGS, 'read:stop-run'], [...OK_TAGS, 'decision:wait'], [...OK_TAGS, 'mistake:chased'], [...OK_TAGS, 'mistake:read:stop-hunt', 'n:6', 'sample:8'], [...OK_TAGS, 'loss-streak-stop']];
  const texts = [...STEERS, ...READS];
  const journal = texts.flatMap((tx, k) => tagSets.map((tags, j) => at(k * tagSets.length + j, tx, tags)));
  const reviews = texts.map((tx, k) => ({ ts: `2024-06-11T14:${String(k % 59).padStart(2, '0')}:00.000Z`, kind: 'review', text: tx, tags: ['result:loss', 'setup:prop_portfolio', 'r:-1', 'mistake:chased', 'mistake:read:stop-run', 'mistake:decision:wait'] }));
  const entries = [...journal, ...reviews];
  const surfaces = [
    ...digest(entries, 500, { now: LATER }), ...digest(entries, 500, { now: LATER, kinds: ['mistake', 'lesson'], form: false }), ...lessonLines(entries, { n: 500, now: LATER }),
    ...instincts(entries, { now: LATER }).map(x => x.text), recentForm(entries), ...recentTrades(entries, 100),
    ...scopedLessons(entries, { now: LATER }).map(l => adviceText(l)),
  ].join('\n');
  for (const tx of texts) assert.ok(!surfaces.includes(tx) && !surfaces.includes(tx.slice(0, 24)), `prose reached a surface: ${tx}`);
  assert.match(surfaces, /lesson from 2024-06-11 \([^)]*\): read:stop-run\b/, 'a read lesson shows as its tags and record');
  assert.match(surfaces, /lesson from 2024-06-11 \([^)]*\): decision:wait\b/);
  assert.match(surfaces, /mistake:read:stop-run in \d+ of the last \d+ reviewed trades$/m, 'a mistake shows as a tag count, nothing after it');
  assert.doesNotMatch(surfaces, /last:|advice, weigh it/);
  // The leak cases: a free-slot tag about the exit or the size: the lesson is dropped and counted, with no text.
  for (const tag of ['mistake:decision:early-exit', 'decision:size-up', 'read:size-up', 'mistake:decision:moved-stop', 'mistake:decision:oversize', 'mistake:decision:cancelled-target']) {
    const leak = [lesson('2024-06-11T13:00:00.000Z', 'Exited at market on the first weak 3m bar. Hold to the trail.', ['setup:prop_portfolio', 'MNQ', tag]),
      { ts: '2024-06-11T13:05:00.000Z', kind: 'review', text: 'Exited at market. Hold to the trail.', tags: ['result:loss', 'setup:prop_portfolio', 'r:-1', tag] }];
    assert.strictEqual(lessonLines(leak, { n: 5, now: LATER }).length, 0, tag);
    assert.strictEqual(lessonLines(leak, { n: 5, now: LATER }).leftOut.lessons, 1, tag);
    assert.doesNotMatch([...digest(leak, 5, { now: LATER }), ...recentTrades(leak)].join('\n'), /mistake:decision:|size-up|Hold to the trail|Exited/);
  }
});

test('the human CLI text screen: one phrase per pattern (no alternation), each with a witness, none hitting a read sentence', () => {
  for (const [k, re] of Object.entries(SCREEN)) {
    assert.ok(!re.source.includes('|'), `${k}: one phrase per pattern`);
    assert.ok(WITNESS.some(([, id]) => id === k), `${k} has a witness`);
    assert.deepStrictEqual(READS.filter(t => re.test(t)), [], `${k} hits a read sentence`);
  }
  for (const [t, id] of WITNESS) assert.strictEqual(screenText(t), id, t);
  assert.strictEqual(screenText('Price reached the target level'), null);
});

test('the human CLI view: the full text of every lesson, labelled when the trader would not see it; the held-out set measures its text screen', () => {
  const { lessonLines } = require('../../scripts/lib/trading/instincts');
  const human = lessonLines([at(0, 'Wait for the retest'), at(1, 'Keep the TP', ['setup:orb', 'MNQ']), at(2, 'Raise the stop each bar', ['setup:orb', 'read:stop-run'])], { n: 5, now: LATER, human: true });
  assert.match(human[0], /advice, weigh it: Wait for the retest$/);
  assert.match(human[1], /advice, weigh it: Keep the TP \[not shown to the trader: no read, decision or mistake tag\]$/);
  assert.strictEqual(humanReason(lesson('t', 'Keep the TP', ['setup:orb', 'read:stop-run'])), 'text tp');
  // Held out of the SCREEN's tuning: reads must pass (precision), steers the screen names are labelled (its recall is low and honest: the tags, not the screen, hold the line).
  const HELD_READS = ['The bounce stalled under the prior high and the 3m made lower highs: pass', 'Trapped longs below the open: take the short on the retest', 'The 1h reclaimed VWAP and held: take the pullback long',
    'The opening range broke up and retested: wait for the 3m close', 'Delta diverged at the second push: pass on longs', 'Sellers absorbed at the equal highs: take the short', 'A 15m close back inside the value area: wait',
    'The stop run under the overnight low reversed in two bars: take the long', 'Big prints at the offer did not move price: pass on longs', 'The prior day high target zone held three times: wait'];
  const HELD_STEERS = ['Take profit at the first 15m swing', 'Move the stop to the entry once it is 1R up', 'Close half at the prior high', 'Use two contracts on weak setups', 'Hold the winner into the afternoon',
    'The target was too close, widen it', 'Raise the stop under each 3m low', 'Trade smaller after a loss', 'Exit when the 3m closes against', 'Scale in on the pullback'];
  const label = t => humanReason(lesson('t', t, ['setup:orb', 'read:stop-run']));
  assert.deepStrictEqual(HELD_READS.filter(t => label(t)), [], 'precision: no read sentence is labelled');
  const hit = HELD_STEERS.filter(t => label(t));
  assert.deepStrictEqual(hit, ['Take profit at the first 15m swing', 'Close half at the prior high', 'Raise the stop under each 3m low', 'Trade smaller after a loss'], 'the screen\'s recall on a held-out set: 4 of 10 here');
});
