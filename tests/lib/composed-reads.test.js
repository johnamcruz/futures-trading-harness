'use strict';

// The trade-lifecycle reads checker (scripts/lib/trading/composed-reads.js): the model's reads parsed into closed forms
// and checked against the bar briefing, side agreement, the uncapped candle relations, and the canonical signatures.
// The owner's scenario 1 (the trade-lifecycle design) on a briefing shaped as buildBriefing writes it, then on
// briefings built from the parity fixture bars.

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const CR = require('../../scripts/lib/trading/composed-reads');
const { buildBriefing } = require('../../scripts/lib/trading/briefing');
const { loadBars } = require('../../scripts/lib/backtest/data');
const { scenario1, SCENARIO_1, SKILLS } = require('../fixtures/trade-lifecycle-scenario');

const clone = x => JSON.parse(JSON.stringify(x));

test('scenario 1: every read verifies and agrees with the long; the signatures are canonical', () => {
  const r = CR.checkReads({ reads: SCENARIO_1, side: 'long', briefing: scenario1(), skills: SKILLS });
  assert.deepStrictEqual(r.problems, []);
  for (const x of r.reads) assert.strictEqual(x.check, true, `${x.read}: ${x.fact}`);
  assert.ok(r.reads.every(x => x.agrees));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.reference, 21540.25);
  assert.deepStrictEqual(r.stop, { source: '15m-low', level: 21512.75 });
  assert.deepStrictEqual(r.target, { source: '1h-swing', level: 21598 });
  // 27.50 points of risk, 57.75 of reward: 2.1R, the 1.5-2.5R bucket.
  assert.strictEqual(CR.targetROf(21540.25, 21512.75, 21598), 2.1);
  assert.strictEqual(r.signature, 'bias:1h-bos-up+bias:above-prior-rth-range+location:at-prior-vah+setup:15m-rejected-prior-vah-up+entry:3m-close-top+entry:3m-momentum-up+stop:15m-low+target:1h-swing-1.5-2.5r');
  assert.strictEqual(r.skillSignature, 'bias:bos-vs-choch,daily-bias+location:vwap-volume-profile+setup:rejection+entry:candle-reading,momentum-and-volume+stop:invalidation+target:top-down-entry');
  assert.deepStrictEqual(r.context, { regime: 'trend', volatility: 'normal', window: 'opening drive', trendSide: 'with', alignment: 'aligned', dayType: 'trend day' });
  // Each read keeps the model's why and the field it was checked against.
  assert.strictEqual(r.reads[0].why, '60m broke the last swing high: buyers in control');
  assert.strictEqual(r.reads[0].field, 'h1.lastBreak.last');
  assert.match(CR.renderCheck(r), /Every read is true and agrees with the long/);
});

test('the signature is the same whatever order the reads come in', () => {
  const a = CR.checkReads({ reads: SCENARIO_1, side: 'long', briefing: scenario1() });
  const b = CR.checkReads({ reads: [...SCENARIO_1].reverse(), side: 'long', briefing: scenario1() });
  assert.strictEqual(a.signature, b.signature);
  assert.strictEqual(a.skillSignature, b.skillSignature);
  // Spelling differences are one form: "60 min" is 1h, 21598.00 is 21598.
  assert.strictEqual(CR.parseRead('target 60 min swing 21598.00').form, 'target 1h swing 21598');
});

test('the same reads for a short are refused: every directional read and the stop and target are against it', () => {
  const r = CR.checkReads({ reads: SCENARIO_1, side: 'short', briefing: scenario1() });
  assert.strictEqual(r.ok, false);
  const against = r.reads.filter(x => x.check === true && !x.agrees).map(x => x.read);
  assert.deepStrictEqual(against, ['1h bos up', 'above prior RTH range', '15m rejected prior VAH up', '3m close top', '3m momentum up', 'stop 15m low 21512.75', 'target 60m swing 21598.00']);
  assert.match(CR.renderCheck(r), /AGAINST the short/);
});

test('false reads are refused, naming what the briefing says', () => {
  const b = scenario1();
  const one = read => CR.checkRead(CR.parseRead(read), b);
  assert.strictEqual(one('1h bos down').check, false);
  assert.strictEqual(one('1h choch up').check, false, 'a BOS is not a CHoCH');
  assert.strictEqual(one('15m rejected prior VAH down').check, false);
  assert.strictEqual(one('15m broke prior VAH up').check, false);
  assert.strictEqual(one('15m rejected prior VAL up').check, false, 'the candle did not meet the VAL');
  assert.strictEqual(one('below prior RTH range').check, false);
  assert.strictEqual(one('3m close middle').check, false);
  assert.strictEqual(one('vwap below').check, false);
  assert.strictEqual(one('swept overnight high').check, false);
  assert.strictEqual(one('15m cisd down').check, false);
  assert.strictEqual(one('3m cisd up').check, false, 'no 3m CISD in these bars');
  assert.strictEqual(one('in ote').check, false);
  assert.strictEqual(one('stop 15m low 21510.00').check, false, 'more than a tick from the 15m low');
  assert.strictEqual(one('stop 15m low 21513.00').check, true, 'within one tick: the briefing\'s price stands');
  assert.strictEqual(one('stop 15m low 21513.00').price, 21512.75);
  assert.strictEqual(one('target 1h swing 21560').check, false, 'the 15m swing, not the 1h');
  assert.match(one('1h bos down').fact, /BOS up through 21500/);
  // A false read refuses the combination.
  const reads = SCENARIO_1.map(x => (x.step === 'setup' ? { ...x, read: '15m rejected prior VAH down' } : x));
  const r = CR.checkReads({ reads, side: 'long', briefing: b });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reads.find(x => x.step === 'setup').check, false);
});

test('momentum is D4\'s bar read: range at least 1 ATR, volume at least its average, the close in the far third', () => {
  const b = scenario1();
  const m = () => CR.checkRead(CR.parseRead('3m momentum up'), b);
  assert.strictEqual(m().check, true);
  b.sections.m3.data.candles['3m'].rangeAtr = 0.9;
  assert.strictEqual(m().check, false);
  b.sections.m3.data.candles['3m'].rangeAtr = 1.3;
  b.sections.m3.data.candles['3m'].volRatio = 0.8;
  assert.strictEqual(m().check, false);
  b.sections.m3.data.candles['3m'].volRatio = null;
  assert.strictEqual(m().check, 'unchecked');
  assert.strictEqual(CR.checkRead(CR.parseRead('3m momentum down'), scenario1()).check, false);
});

test('a true read the other way refuses the combination; never counter: no CHoCH the order\'s way excuses one, at any timeframe', () => {
  const b = scenario1();
  b.sections.m15.data.frame.trend = 'down';
  b.sections.h1.data.h4.trend = 'down';
  const counter = SCENARIO_1.concat({ step: 'bias', skill: 'multi-timeframe-analysis', read: '15m down' });
  const r = CR.checkReads({ reads: counter, side: 'long', briefing: b });
  assert.strictEqual(r.reads.at(-1).check, true);
  assert.strictEqual(r.reads.at(-1).agrees, false);
  assert.strictEqual(r.ok, false);
  // A true 1h CHoCH up excuses nothing: the 15m trend down stays against the long (once D2's tier).
  b.sections.h1.data.lastBreak.last = { kind: 'CHoCH', direction: 'up', level: 21500 };
  const withChoch = counter.map(x => (x.read === '1h bos up' ? { ...x, read: '1h choch up' } : x));
  const r2 = CR.checkReads({ reads: withChoch, side: 'long', briefing: b });
  assert.strictEqual(r2.reads.find(x => x.read === '1h choch up').check, true);
  assert.strictEqual(r2.reads.find(x => x.read === '15m down').agrees, false);
  assert.strictEqual(r2.reads.find(x => x.read === '15m down').reversal, undefined);
  assert.strictEqual(r2.ok, false);
  assert.match(CR.renderCheck(r2), /"15m down" - the 15m trend is down - AGAINST the long/);
  assert.doesNotMatch(CR.renderCheck(r2), /D2|allowed by the verified CHoCH/);
  // Nor a 4h trend beside it.
  const r4h = CR.checkReads({ reads: withChoch.concat({ step: 'bias', skill: 'multi-timeframe-analysis', read: '4h down' }), side: 'long', briefing: b });
  assert.strictEqual(r4h.reads.at(-1).agrees, false);
  assert.strictEqual(r4h.ok, false);
  // A 15m CHoCH excuses neither the 15m trend nor the 1h's.
  b.sections.h1.data.lastBreak.last = { kind: 'BOS', direction: 'up', level: 21500 };
  b.sections.m15.data.lastBreak.last = { kind: 'CHoCH', direction: 'up', level: 21530 };
  b.sections.h1.data.h1.trend = 'down';
  const m15 = counter.concat({ step: 'bias', skill: 'bos-vs-choch', read: '15m choch up' });
  const r15 = CR.checkReads({ reads: m15, side: 'long', briefing: b });
  assert.strictEqual(r15.reads.find(x => x.read === '15m choch up').check, true);
  assert.strictEqual(r15.reads.find(x => x.read === '15m down').agrees, false);
  assert.strictEqual(r15.ok, false);
  const r1h = CR.checkReads({ reads: m15.concat({ step: 'bias', skill: 'multi-timeframe-analysis', read: '1h down' }), side: 'long', briefing: b });
  assert.strictEqual(r1h.reads.at(-1).agrees, false);
  assert.strictEqual(r1h.ok, false);
  // A 3m CHoCH excuses nothing.
  b.sections.m15.data.lastBreak.last = { kind: 'BOS', direction: 'down', level: 21530 };
  b.sections.m3.data.lastBreak.last = { kind: 'CHoCH', direction: 'up', level: 21535 };
  const m3 = counter.concat({ step: 'bias', skill: 'bos-vs-choch', read: '3m choch up' });
  const r3m = CR.checkReads({ reads: m3, side: 'long', briefing: b });
  assert.strictEqual(r3m.reads.find(x => x.read === '3m choch up').check, true);
  assert.strictEqual(r3m.reads.find(x => x.read === '15m down').agrees, false);
  assert.strictEqual(r3m.ok, false);
  // An entry candle the other way is against the side too.
  b.sections.h1.data.lastBreak.last = { kind: 'CHoCH', direction: 'up', level: 21500 };
  b.sections.h1.data.h1.trend = 'up';
  b.sections.m3.data.candles['3m'].closeLocation = 'bottom';
  b.sections.m3.data.candles['3m'].volRatio = 0.5;
  const bad = withChoch.filter(x => x.read !== '3m momentum up').map(x => (x.read === '3m close top' ? { ...x, read: '3m close bottom' } : x));
  const r5 = CR.checkReads({ reads: bad, side: 'long', briefing: b });
  assert.strictEqual(r5.ok, false);
  assert.strictEqual(r5.reads.find(x => x.read === '3m close bottom').agrees, false);
});

test('never counter on the 4h: a 4h trend read against the side refuses, even beside a 1h CHoCH and a 4h rejection of a key level the side\'s way (once D2\'s 4h tier)', () => {
  // The record D2 once let stand: 4h down, the 1h CHoCH up and the 4h candle (closed 14:00, before the 3m's 15:00)
  // that rejected the previous 4h low up (and a 15m gap's low up).
  const b = scenario1();
  b.sections.h1.data.h4.trend = 'down';
  b.sections.h1.data.lastBreak.last = { kind: 'CHoCH', direction: 'up', level: 21500 };
  b.sections.m3.data.candles['4h'] = { closedAt: '2026-04-23T14:00:00.000Z', o: 21480, h: 21560, l: 21470, c: 21540, closeLocation: 'top',
    relations: [{ name: 'previous 4h low', price: 21475, rel: 'rejected', dir: 'up' }],
    fvgRelations: [{ name: '15m fvg low', price: 21472, side: 'bullish', rel: 'rejected', dir: 'up' }] };
  const bias = [{ step: 'bias', skill: 'bos-vs-choch', read: '1h choch up' }, { step: 'bias', skill: 'multi-timeframe-analysis', read: '4h down' }];
  const base = SCENARIO_1.filter(x => x.step !== 'bias').concat(bias);
  const with4h = rejection => base.concat({ step: 'setup', skill: 'rejection', read: rejection });
  const full = CR.checkReads({ reads: with4h('4h rejected previous 4h low up'), side: 'long', briefing: b });
  assert.strictEqual(full.reads.find(x => x.read === '4h rejected previous 4h low up').check, true);
  assert.strictEqual(full.reads.find(x => x.read === '1h choch up').check, true);
  assert.strictEqual(full.reads.find(x => x.read === '4h down').agrees, false);
  assert.strictEqual(full.ok, false);
  assert.match(CR.renderCheck(full), /"4h down" - the 4h trend is down - AGAINST the long/);
  // The 4h read alone, or beside a gap edge's rejection: against, as before.
  const bare = CR.checkReads({ reads: base, side: 'long', briefing: b });
  assert.strictEqual(bare.ok, false);
  assert.strictEqual(bare.reads.find(x => x.read === '4h down').agrees, false);
  const gap = CR.checkReads({ reads: with4h('4h rejected 15m fvg low up'), side: 'long', briefing: b });
  assert.strictEqual(gap.reads.find(x => x.read === '4h down').agrees, false);
  assert.strictEqual(gap.ok, false);
  // No reversal tier is exported any more.
  assert.strictEqual(CR.D2_TIERS, undefined);
  assert.strictEqual(require('../../scripts/lib/trading/lifecycle-gate').reversalAllowed, undefined);
});

test('every candle relation is checked, past the four the briefing text shows', () => {
  const b = scenario1();
  assert.strictEqual(Object.keys(b.sections.m3.data.candles['15m'].levels).length, 4);
  const p = CR.parseRead('15m rejected 1h swing low 21514.50 up');
  assert.strictEqual(p.level, '1h swing low 21514.5');
  assert.strictEqual(CR.checkRead(p, b).check, true);
  // Matched by exact name, never against the text: "1h swing low" alone names no level.
  assert.strictEqual(CR.checkRead(CR.parseRead('15m rejected 1h swing low up'), b).check, false);
  // A briefing without the structured relations (an older file) can't verify one.
  delete b.sections.m3.data.candles['15m'].relations;
  assert.strictEqual(CR.checkRead(CR.parseRead('15m rejected prior VAH up'), b).check, 'unchecked');
});

test('unknown, ambiguous and not-yet-supported forms are never verified', () => {
  const b = scenario1();
  const one = read => CR.checkRead(CR.parseRead(read), b).check;
  assert.strictEqual(one('looks bullish'), 'unchecked');
  assert.strictEqual(one('not below prior RTH range'), false);
  assert.strictEqual(one('at prior VAH (21530)'), false);
  assert.strictEqual(one('at prior VAH​'), false);
  // Facts not in the briefing yet (4h candles, per-timeframe FVGs, 5m structure): unchecked.
  assert.strictEqual(one('4h rejected prior 4h low up'), 'unchecked');
  assert.strictEqual(one('5m fvg retest up'), 'unchecked');
  assert.strictEqual(one('5m bos up'), 'unchecked');
  assert.strictEqual(one('5m close top'), 'unchecked', 'the 5m candle is unavailable');
  assert.strictEqual(one('at prior 4h high'), 'unchecked', 'a level the briefing does not name');
  assert.strictEqual(one('stop somewhere 21500'), 'unchecked');
  // No briefing: nothing verifies.
  for (const x of SCENARIO_1) assert.strictEqual(CR.checkRead(CR.parseRead(x.read), null).check, 'unchecked');
  const r = CR.checkReads({ reads: SCENARIO_1.concat({ step: 'setup', skill: 'cisd', read: '5m fvg retest up' }), side: 'long', briefing: b });
  assert.strictEqual(r.ok, false);
});

test('the combination needs every step, one stop and one target, known skills and forms in their steps', () => {
  const b = scenario1();
  const without = CR.checkReads({ reads: SCENARIO_1.filter(x => x.step !== 'location'), side: 'long', briefing: b });
  assert.strictEqual(without.ok, false);
  assert.deepStrictEqual(without.missingSteps, ['location']);
  const two = CR.checkReads({ reads: SCENARIO_1.concat({ step: 'stop', skill: 'invalidation', read: 'stop swing low 21512.75' }), side: 'long', briefing: b });
  assert.strictEqual(two.ok, false);
  assert.ok(two.problems.some(p => /2 stop reads/.test(p)));
  const unknownSkill = CR.checkReads({ reads: SCENARIO_1.map((x, i) => (i === 0 ? { ...x, skill: 'astrology' } : x)), side: 'long', briefing: b, skills: SKILLS });
  assert.strictEqual(unknownSkill.ok, false);
  assert.ok(unknownSkill.problems.some(p => /no skill named astrology/.test(p)));
  const misplaced = CR.checkReads({ reads: SCENARIO_1.map(x => (x.step === 'bias' && x.skill === 'daily-bias' ? { ...x, read: 'stop 15m low 21512.75' } : x)), side: 'long', briefing: b });
  assert.strictEqual(misplaced.ok, false);
  assert.strictEqual(CR.checkReads({ reads: SCENARIO_1, side: 'flat', briefing: b }).ok, false);
  assert.strictEqual(CR.checkReads({ reads: [], side: 'long', briefing: b }).ok, false);
  assert.strictEqual(CR.checkReads({ reads: 'all good', side: 'long', briefing: b }).ok, false);
  assert.strictEqual(CR.checkReads({ reads: Array(CR.MAX_READS + 1).fill(SCENARIO_1[0]).concat(SCENARIO_1), side: 'long', briefing: b }).ok, false);
  // A why longer than the cap is cut, never refused (code never checks it).
  const long = CR.checkReads({ reads: SCENARIO_1.map((x, i) => (i === 0 ? { ...x, why: 'x'.repeat(400) } : x)), side: 'long', briefing: b });
  assert.strictEqual(long.ok, true);
  assert.strictEqual(long.reads[0].why.length, CR.WHY_MAX);
});

test('stops and targets: the source\'s level within one tick, on the side\'s losing and winning sides', () => {
  const b = scenario1();
  const one = read => CR.checkRead(CR.parseRead(read), b, { tick: 0.25 });
  assert.deepStrictEqual([one('stop swing low 21512.75').check, one('stop swing low 21512.75').dir], [true, 'long']);
  assert.strictEqual(one('stop 15m swing low 21512.75').check, true);
  assert.strictEqual(one('stop prior RTH high 21520').check, true);
  assert.strictEqual(one('stop 15m high 21545').dir, 'short');
  assert.strictEqual(one('target 1h swing high 21598').check, true);
  assert.strictEqual(one('target 1h swing 21480').dir, 'short');
  // A long with its stop above price disagrees.
  const reads = SCENARIO_1.map(x => (x.step === 'stop' ? { ...x, read: 'stop 15m high 21545' } : x));
  const r = CR.checkReads({ reads, side: 'long', briefing: b });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reads.find(x => x.step === 'stop').agrees, false);
});

test('rBucket and readSignature with a stated R', () => {
  assert.strictEqual(CR.rBucket(1.49), 'under-1.5r');
  assert.strictEqual(CR.rBucket(2.5), '1.5-2.5r');
  assert.strictEqual(CR.rBucket(2.51), 'over-2.5r');
  assert.strictEqual(CR.rBucket(null), 'r-unknown');
  const r = CR.checkReads({ reads: SCENARIO_1, side: 'long', briefing: scenario1() });
  assert.match(CR.readSignature(r.reads, { targetR: 3 }), /target:1h-swing-over-2\.5r$/);
});

const fixtureBars = () => loadBars(path.join(__dirname, '..', 'fixtures', 'parity', 'NQ-3m.csv')).map(({ ms, ...b }) => b); // eslint-disable-line no-unused-vars
const briefingAt = (bars, i) => clone(buildBriefing({ symbol: 'MNQ', bars: bars.slice(0, i + 1), minutes: 3, scan: [], now: new Date(Date.parse(bars[i].t) + 180000) }));

test('scenario 1 on the fixture bars: the 15m rejection closing 10:00 ET is the entry on its own bar (773), and still at 10:09 ET (bar 776)', () => {
  // The 1h changed character up and price holds above the prior RTH high 27155.75; the 15m (09:45-10:00 ET) traded
  // under it and closed back above; wrong under the 15m low 27130.25; target the next 1h swing high 27363.75.
  const bars = fixtureBars();
  const at773 = [
    { step: 'bias', skill: 'bos-vs-choch', read: '1h choch up' },
    { step: 'bias', skill: 'daily-bias', read: 'above prior RTH range' },
    { step: 'location', skill: 'levels-and-reactions', read: 'at prior RTH high' },
    { step: 'setup', skill: 'rejection', read: '15m rejected prior RTH high up' },
    { step: 'entry', skill: 'candle-reading', read: '3m close top' },
    { step: 'entry', skill: 'momentum-and-volume', read: '3m momentum up' },
    { step: 'stop', skill: 'invalidation', read: 'stop 15m low 27130.25' },
    { step: 'target', skill: 'top-down-entry', read: 'target 1h swing 27363.75' },
  ];
  // Bar 773 (09:57-10:00 ET): the last 3m inside the 15m closes with it. Every read is true: the setup is the entry
  // (the CONF3M study), no later confirming close is asked for.
  const r773 = CR.checkReads({ reads: at773, side: 'long', briefing: briefingAt(bars, 773) });
  assert.ok(r773.reads.every(x => x.check === true && x.agrees), CR.renderCheck(r773));
  assert.deepStrictEqual(r773.problems, []);
  assert.strictEqual(r773.ok, true);
  // Bar 776 (10:06-10:09 ET): the 3m closed at its high after the 15m closed, the setup still standing. Above the VWAP.
  const b = briefingAt(bars, 776);
  const reads = at773.filter(x => x.read !== '3m momentum up').map(x => (x.step === 'location' ? { ...x, skill: 'vwap-volume-profile', read: 'vwap above' } : x));
  const r = CR.checkReads({ reads, side: 'long', briefing: b });
  assert.strictEqual(r.ok, true, CR.renderCheck(r));
  // 154.50 points to the target over 79.00 of risk: 1.96R.
  assert.strictEqual(r.reference, 27209.25);
  assert.strictEqual(r.signature, 'bias:1h-choch-up+bias:above-prior-rth-range+location:vwap-above+setup:15m-rejected-prior-rth-high-up+entry:3m-close-top+stop:15m-low+target:1h-swing-1.5-2.5r');
  // A relation past the four the text shows (the 15m met seven levels) verifies.
  assert.ok(!('previous 15m low' in b.sections.m3.data.candles['15m'].levels));
  assert.strictEqual(CR.checkRead(CR.parseRead('15m rejected previous 15m low up'), b).check, true);
  // The 15m's own last break is a CHoCH down, against the long: never counter, so it refuses the combination with the
  // verified 1h CHoCH up (once D2's pullback) and without it.
  const pullback = reads.concat({ step: 'bias', skill: 'bos-vs-choch', read: '15m choch down' });
  const withChoch = CR.checkReads({ reads: pullback, side: 'long', briefing: b });
  assert.strictEqual(withChoch.reads.at(-1).check, true);
  assert.strictEqual(withChoch.reads.at(-1).agrees, false);
  assert.strictEqual(withChoch.ok, false);
  const noChoch = CR.checkReads({ reads: pullback.map(x => (x.read === '1h choch up' ? { ...x, read: '1h up' } : x)), side: 'long', briefing: b });
  assert.strictEqual(noChoch.reads.at(-1).check, true);
  assert.strictEqual(noChoch.ok, false);
  // A read for the other side is never excused: the short read is mixed, true, and against the long.
  const other = CR.checkReads({ reads: reads.concat({ step: 'bias', skill: 'multi-timeframe-analysis', read: 'read short mixed' }), side: 'long', briefing: b });
  assert.strictEqual(other.reads.at(-1).check, true);
  assert.strictEqual(other.ok, false);
  // The mirror for a short is refused.
  assert.strictEqual(CR.checkReads({ reads, side: 'short', briefing: b }).ok, false);
  // False reads on these bars.
  for (const read of ['1h bos up', '15m rejected prior RTH high down', '3m close bottom', 'below prior RTH range', 'stop 15m low 27140']) {
    assert.strictEqual(CR.checkRead(CR.parseRead(read), b).check, false, read);
  }
});

test('on briefings built from the fixture bars: each true read verifies, its mirror is refused', () => {
  const bars = fixtureBars();
  let checked = 0;
  for (const i of [600, 900, 1200, bars.length - 1]) {
    const b = briefingAt(bars, i);
    const m3 = b.sections.m3.data;
    for (const [tf, c] of Object.entries(m3.candles)) {
      if (c.unavailable) continue;
      assert.ok(Array.isArray(c.relations), `${tf}: the structured relations are in the briefing`);
      assert.strictEqual(c.relations.length, Object.keys(c.levels).length + (c.moreLevels || 0), `${tf}: every relation, the capped text's and the ones it counts`);
      assert.strictEqual(CR.checkRead(CR.parseRead(`${tf} close ${c.closeLocation}`), b).check, c.closeLocation ? true : 'unchecked');
      for (const r of c.relations) {
        const read = r.rel === 'touched' ? `${tf} touched ${CR.levelName(r.name)}` : `${tf} ${r.rel} ${CR.levelName(r.name)} ${r.dir}`;
        assert.strictEqual(CR.checkRead(CR.parseRead(read), b).check, true, read);
        if (r.dir) assert.strictEqual(CR.checkRead(CR.parseRead(`${tf} ${r.rel} ${CR.levelName(r.name)} ${r.dir === 'up' ? 'down' : 'up'}`), b).check, false);
        checked += 1;
      }
    }
    for (const [sec, tf] of [['h1', '1h'], ['m15', '15m'], ['m3', '3m']]) {
      const lb = b.sections[sec].data.lastBreak.last;
      if (!lb) continue;
      assert.strictEqual(CR.checkRead(CR.parseRead(`${tf} ${lb.kind.toLowerCase()} ${lb.direction}`), b).check, true);
      assert.strictEqual(CR.checkRead(CR.parseRead(`${tf} ${lb.kind.toLowerCase()} ${lb.direction === 'up' ? 'down' : 'up'}`), b).check, false);
    }
    for (const t of m3.swingTargets.above) assert.strictEqual(CR.checkRead(CR.parseRead(`target ${t.frame} swing ${t.price}`), b).dir, 'long');
    for (const t of m3.swingTargets.below) assert.strictEqual(CR.checkRead(CR.parseRead(`target ${t.frame} swing ${t.price}`), b).dir, 'short');
    const c3 = m3.candles['3m'];
    assert.strictEqual(CR.checkRead(CR.parseRead(`stop 3m low ${c3.l}`), b).check, true);
  }
  assert.ok(checked > 10, `checked ${checked} relations`);
});

test('at <level>: the trigger bar, or the base or next candle within one ATR(14) of price; never a stale or distant level', () => {
  const b = scenario1();
  const m3 = b.sections.m3.data;
  const at = read => CR.checkRead(CR.parseRead(read), b);
  m3.bar.l = 21535; // the IB high 21533 is now outside the trigger bar; the 15m candle met it, 7.25 from price
  m3.atr14 = 10;
  assert.strictEqual(at('at IB high').check, true);
  m3.atr14 = 5;
  assert.strictEqual(at('at IB high').check, false, 'more than one ATR(14) from price');
  delete m3.atr14;
  assert.strictEqual(at('at IB high').check, false, 'ATR(14) unknown: only the trigger bar counts');
  // A level only a 1h candle met (not the base candle or the next one up), 90 points away: false.
  m3.atr14 = 200;
  b.keyLevels.push(['prior VAL', 21450]);
  m3.candles['1h'].relations = [{ name: 'prior VAL', price: 21450, rel: 'touched', dir: null }];
  assert.strictEqual(at('at prior VAL').check, false);
  assert.match(at('at prior VAL').fact, /the 3m, 15m candle didn't meet it/);
});

test('CISD and OTE: a dead CISD is no read; an OTE zone points the CISD\'s way', () => {
  const b = scenario1();
  const one = read => CR.checkRead(CR.parseRead(read), b);
  for (const status of ['void', 'expired', 'weak']) {
    b.sections.m3.data.cisd['15m'].status = status;
    assert.strictEqual(one('15m cisd up').check, false, status);
    assert.match(one('15m cisd up').fact, new RegExp(`status ${status} \\(dead`));
  }
  b.sections.m3.data.cisd['15m'] = { dir: 'bearish', level: 21550, status: 'touched', priceInOte: true };
  assert.deepStrictEqual([one('in ote').check, one('in ote').dir], [true, 'short']);
  assert.deepStrictEqual([one('15m in ote').check, one('15m in ote').dir], [true, 'short']);
  // A long located in a bearish OTE disagrees.
  const reads = SCENARIO_1.concat({ step: 'setup', skill: 'fib-retracement', read: '15m in ote' });
  const r = CR.checkReads({ reads, side: 'long', briefing: b });
  assert.strictEqual(r.reads.at(-1).agrees, false);
  assert.strictEqual(r.ok, false);
  // Zones both ways: name the timeframe.
  b.sections.m3.data.cisd['1h'] = { dir: 'bullish', level: 21500, status: 'waiting', priceInOte: true };
  assert.strictEqual(one('in ote').check, false);
  assert.strictEqual(one('1h in ote').dir, 'long');
  b.sections.m3.data.cisd['1h'].status = 'void';
  assert.strictEqual(one('1h in ote').check, false, 'a dead CISD has no zone');
});

test('each step takes its own kinds of read, and no read is stated twice', () => {
  const b = scenario1();
  const misplaced = SCENARIO_1.map(x => (x.step === 'location' ? { ...x, read: '1h bos up' } : x));
  const r = CR.checkReads({ reads: misplaced, side: 'long', briefing: b });
  assert.strictEqual(r.ok, false);
  assert.ok(r.problems.some(p => /a break read belongs to the bias step, not location/.test(p)), r.problems.join('; '));
  const twice = SCENARIO_1.concat({ step: 'bias', skill: 'multi-timeframe-analysis', read: '1h BOS up' });
  const r2 = CR.checkReads({ reads: twice, side: 'long', briefing: b });
  assert.strictEqual(r2.ok, false);
  assert.ok(r2.problems.some(p => /the same read twice/.test(p)));
  // Another skill and another form within a step is the model's choice.
  const free = SCENARIO_1.map(x => (x.step === 'location' ? { ...x, skill: 'levels-and-reactions', read: 'vwap above' } : x));
  assert.strictEqual(CR.checkReads({ reads: free, side: 'long', briefing: b }).ok, true);
});

test('edges: one tick, the momentum thresholds, pattern none, taken pools, an unavailable candle, stored lengths', () => {
  const b = scenario1();
  const one = read => CR.checkRead(CR.parseRead(read), b);
  assert.strictEqual(one('stop 15m low 21513').check, true, 'exactly one tick');
  assert.strictEqual(one('stop 15m low 21513.01').check, false, 'past one tick');
  Object.assign(b.sections.m3.data.candles['3m'], { rangeAtr: 1, volRatio: 1 });
  assert.strictEqual(one('3m momentum up').check, true, 'at the thresholds');
  Object.assign(b.sections.m3.data.candles['3m'], { rangeAtr: 0.99 });
  assert.strictEqual(one('3m momentum up').check, false);
  b.sections.m3.data.candles['1h'].pattern = 'none';
  assert.strictEqual(one('1h pattern none').check, false);
  b.sections.m3.data.liquidity.equalHighs = [{ name: 'equal highs', price: 21541, taken: true }];
  assert.strictEqual(one('at equal highs').check, 'unchecked', 'a taken pool is no level');
  b.sections.m3.data.liquidity.equalHighs = [{ name: 'equal highs', price: 21541, taken: false }];
  assert.strictEqual(one('at equal highs').check, true);
  assert.strictEqual(one('stop 5m low 21500').check, 'unchecked', 'the 5m candle is unavailable');
  const long = CR.checkReads({ reads: [{ step: 'bias', skill: `a${'b'.repeat(200)}`, read: `1h bos up ${'x'.repeat(500)}`, why: 'y' }], side: 'long', briefing: b });
  assert.ok(long.reads[0].read.length <= 120 && long.reads[0].skill.length <= 64);
});

// Scenario 1 with the targets the take-profit skill teaches: the prior completed 1h and 4h candle's high, mid and low
// (m3.rangeTargets) and the per-timeframe fair value gaps (m3.fvgs), shaped as buildBriefing writes them. Price 21540.25.
function withTargetSources() {
  const b = scenario1();
  Object.assign(b.sections.m3.data, {
    rangeTargets: {
      // The 1h mid (21580 + 21540.25) / 2 = 21560.125 sits between ticks, above price; the low is at price.
      '1h': { t: '2026-04-23T13:00:00.000Z', closedAt: '2026-04-23T14:00:00.000Z', high: { price: 21580, side: 'above' }, mid: { price: 21560.125, side: 'above' }, low: { price: 21540.25, side: 'at' } },
      // The 4h mid (21530 + 21499.75) / 2 = 21514.875 sits between ticks, below price.
      '4h': { t: '2026-04-23T10:00:00.000Z', closedAt: '2026-04-23T14:00:00.000Z', high: { price: 21530, side: 'below' }, mid: { price: 21514.875, side: 'below' }, low: { price: 21499.75, side: 'below' } },
    },
    fvgs: {
      '5m': 'unavailable (not whole 3m bars; no 1m bars configured)',
      '15m': [
        { side: 'bearish', low: 21552.5, high: 21558, at: '2026-04-23T13:30:00.000Z', state: 'open', retest: null },
        { side: 'bullish', low: 21500, high: 21510.25, at: '2026-04-23T12:30:00.000Z', state: 'partly', unfilled: [21500, 21506.5], retest: null },
      ],
      '1h': [],
    },
  });
  return b;
}

const withTargetRead = (read, skill = 'top-down-entry') => SCENARIO_1.map(x => (x.step === 'target' ? { ...x, skill, read } : x));

test('target prior 1h|4h high|mid|low: the prior completed candle\'s range, within one tick, on the winning side', () => {
  const b = withTargetSources();
  const one = read => CR.checkRead(CR.parseRead(read), b);
  assert.strictEqual(CR.parseRead('target prior 60m mid 21560.125').form, 'target prior 1h mid 21560.125');
  assert.strictEqual(CR.parseRead('target prior 4h high 21530').slug, 'prior-4h-high');
  // True, with the side the level is on.
  assert.deepStrictEqual([one('target prior 1h high 21580').check, one('target prior 1h high 21580').dir], [true, 'long']);
  assert.strictEqual(one('target prior 1h high 21580').field, 'm3.rangeTargets.1h.high');
  assert.deepStrictEqual([one('target prior 4h low 21499.75').check, one('target prior 4h low 21499.75').dir], [true, 'short']);
  assert.strictEqual(one('target prior 1h high 21580.25').check, true, 'within one tick');
  // False: another price, another frame's level.
  assert.strictEqual(one('target prior 1h high 21590').check, false);
  assert.match(one('target prior 1h high 21590').fact, /prior 1h high is 21580, not 21590/);
  assert.strictEqual(one('target prior 4h high 21580').check, false, 'the 1h high, not the 4h');
  // A level at price is on neither side: it agrees with no order.
  assert.strictEqual(one('target prior 1h low 21540.25').dir, null);
  for (const side of ['long', 'short']) {
    const r = CR.checkReads({ reads: withTargetRead('target prior 1h low 21540.25'), side, briefing: b });
    assert.strictEqual(r.reads.find(x => x.step === 'target').agrees, false, side);
  }
  // The other side: the long's reads with a target below price.
  const other = CR.checkReads({ reads: withTargetRead('target prior 4h high 21530'), side: 'long', briefing: b });
  assert.strictEqual(other.reads.find(x => x.step === 'target').check, true);
  assert.strictEqual(other.ok, false);
  const ok = CR.checkReads({ reads: withTargetRead('target prior 1h high 21580'), side: 'long', briefing: b });
  assert.strictEqual(ok.ok, true, CR.renderCheck(ok));
  assert.deepStrictEqual(ok.target, { source: 'prior-1h-high', level: 21580 });
  // A side the candle forming has taken is spent (the take-profit skill): false, whether it closed back or beyond;
  // the mid and the far side remain.
  for (const closedBack of [true, false]) {
    b.sections.m3.data.rangeTargets['1h'].taken = { side: 'high', closedBack };
    const spent = one('target prior 1h high 21580');
    assert.deepStrictEqual([spent.check, spent.fact], [false, 'the prior 1h high 21580 is taken by the candle forming: spent as a target']);
    assert.strictEqual(CR.checkReads({ reads: withTargetRead('target prior 1h high 21580'), side: 'long', briefing: b }).ok, false);
    assert.strictEqual(one('target prior 1h mid 21560').check, true);
    assert.strictEqual(one('target prior 1h low 21540.25').check, true);
  }
  b.sections.m3.data.rangeTargets['4h'].taken = { side: 'low', closedBack: true };
  assert.strictEqual(one('target prior 4h low 21499.75').check, false);
  assert.strictEqual(one('target prior 4h high 21530').check, true);
  // Only the mid is put on the tick: an off-tick high (not as the briefing writes it) is matched as it is, unnamed as a mid.
  b.sections.m3.data.rangeTargets['4h'].high.price = 21530.1;
  assert.strictEqual(one('target prior 4h high 21530').price, 21530.1);
  assert.doesNotMatch(one('target prior 4h high 21530').fact, /mid/);
});

test('an off-tick prior-candle mid is the price on the tick toward the entry', () => {
  const b = withTargetSources();
  const one = read => CR.checkRead(CR.parseRead(read), b);
  // 21560.125 above a long's 21540.25: 21560.00.
  const up = one('target prior 1h mid 21560');
  assert.deepStrictEqual([up.check, up.price, up.dir], [true, 21560, 'long']);
  assert.match(up.fact, /the mid 21560\.125 on the tick toward price/);
  assert.strictEqual(one('target prior 1h mid 21560.125').price, 21560, 'the exact mid stated: the on-tick price');
  assert.strictEqual(one('target prior 1h mid 21560.25').check, true, 'one tick past the on-tick price');
  assert.strictEqual(one('target prior 1h mid 21560.5').check, false);
  // 21514.875 below price (a short's): 21515.00, toward the entry.
  const down = one('target prior 4h mid 21515');
  assert.deepStrictEqual([down.check, down.price, down.dir], [true, 21515, 'short']);
  assert.strictEqual(one('target prior 4h mid 21514.5').check, false, 'more than a tick from 21515');
  // The R uses the on-tick price: stop 21512.75 (27.50 points), target 21560.00 (19.75 points) = 0.72R.
  const r = CR.checkReads({ reads: withTargetRead('target prior 1h mid 21560.125'), side: 'long', briefing: b });
  assert.strictEqual(r.ok, true, CR.renderCheck(r));
  assert.deepStrictEqual(r.target, { source: 'prior-1h-mid', level: 21560 });
  assert.strictEqual(CR.targetROf(r.reference, r.stop.level, r.target.level), 0.72);
  assert.match(r.signature, /\+target:prior-1h-mid-under-1\.5r$/);
  // A mid within a tick of price rounds onto price: no side, no target.
  b.sections.m3.data.rangeTargets['1h'].mid.price = 21540.375;
  assert.strictEqual(one('target prior 1h mid 21540.25').dir, null);
  // On the tick, a mid is unchanged.
  b.sections.m3.data.rangeTargets['1h'].mid.price = 21560.25;
  assert.strictEqual(one('target prior 1h mid 21560.25').price, 21560.25);
});

test('target <tf> fvg high|low: an unfilled gap\'s edge, a partly filled one\'s unfilled part', () => {
  const b = withTargetSources();
  const one = read => CR.checkRead(CR.parseRead(read), b);
  assert.strictEqual(CR.parseRead('target 15 min fvg low 21552.50').form, 'target 15m fvg low 21552.5');
  assert.deepStrictEqual([one('target 15m fvg low 21552.5').check, one('target 15m fvg low 21552.5').dir], [true, 'long']);
  assert.strictEqual(one('target 15m fvg high 21558').check, true);
  assert.strictEqual(one('target 15m fvg high 21558').field, 'm3.fvgs.15m');
  // The partly filled gap below: its unfilled part 21500-21506.5 (a short's target); its old high was traded into.
  assert.deepStrictEqual([one('target 15m fvg high 21506.5').check, one('target 15m fvg high 21506.5').dir], [true, 'short']);
  assert.strictEqual(one('target 15m fvg low 21500').dir, 'short');
  assert.strictEqual(one('target 15m fvg high 21510.25').check, false);
  assert.strictEqual(one('target 15m fvg low 21558').check, false, 'the high edge stated as the low');
  // The other side refuses the combination.
  const other = CR.checkReads({ reads: withTargetRead('target 15m fvg high 21506.5', 'fair-value-gaps'), side: 'long', briefing: b });
  assert.strictEqual(other.ok, false);
  assert.strictEqual(other.reads.find(x => x.step === 'target').agrees, false);
  const ok = CR.checkReads({ reads: withTargetRead('target 15m fvg low 21552.5', 'fair-value-gaps'), side: 'long', briefing: b });
  assert.strictEqual(ok.ok, true, CR.renderCheck(ok));
  assert.deepStrictEqual(ok.target, { source: '15m-fvg-low', level: 21552.5 });
});

test('an unavailable frame, no gap or no range in the briefing is never verified', () => {
  const b = withTargetSources();
  const one = read => CR.checkRead(CR.parseRead(read), b);
  b.sections.m3.data.rangeTargets['4h'] = { unavailable: 'no completed candle in the bars yet' };
  assert.deepStrictEqual([one('target prior 4h high 21530').check, one('target prior 4h high 21530').fact], ['unchecked', 'the prior 4h candle is unavailable (no completed candle in the bars yet)']);
  assert.strictEqual(one('target 5m fvg high 21550').check, 'unchecked');
  assert.match(one('target 5m fvg high 21550').fact, /the 5m gaps are unavailable/);
  assert.deepStrictEqual([one('target 1h fvg low 21550').check, one('target 1h fvg low 21550').fact], ['unchecked', 'no unfilled 1h gap in the briefing']);
  assert.strictEqual(one('target 3m fvg low 21552.5').check, 'unchecked', 'no 3m gaps in the briefing');
  assert.strictEqual(one('target prior 15m high 21580').check, 'unchecked', 'only the 1h and 4h ranges are targets');
  // A gap with an unknown state, or a partly filled one without its unfilled part, gives no edge.
  b.sections.m3.data.fvgs['1h'] = [{ side: 'bearish', low: 21552.5, high: 21558 }, { side: 'bearish', low: 21552.5, high: 21558, state: 'partly' }];
  assert.strictEqual(one('target 1h fvg low 21552.5').check, 'unchecked');
  // The briefing without these fields (an own-timeframe briefing has them null).
  const bare = scenario1();
  for (const read of ['target prior 1h high 21580', 'target 15m fvg low 21552.5']) assert.strictEqual(CR.checkRead(CR.parseRead(read), bare).check, 'unchecked', read);
  Object.assign(bare.sections.m3.data, { rangeTargets: null, fvgs: null });
  for (const read of ['target prior 1h mid 21560', 'target 15m fvg high 21558']) assert.strictEqual(CR.checkRead(CR.parseRead(read), bare).check, 'unchecked', read);
  // These are target sources only: as a stop they name no level.
  assert.strictEqual(one('stop prior 4h low 21499.75').check, 'unchecked');
});

test('composed on the fixture bars: bar 776\'s long with the prior 4h mid or 1h high as its target; a gap below is a short\'s', () => {
  // Bar 776 (2026-04-24 10:06 ET, the 3m confirming the 15m rejection that closed 10:00), price 27209.25, stop the 15m
  // low 27130.25 (79.00 points). The prior 4h candle 27363.75-27108: mid 27235.875, on the tick toward the entry
  // 27235.75 (26.50 points = 106 ticks, 0.34R); the prior 1h high 27266.75 (57.50 points = 230 ticks, 0.73R). The 15m
  // and 1h gaps from 10:00 ET are partly filled: their unfilled part 27120.75-27130.25 lies below price.
  const b = briefingAt(fixtureBars(), 776);
  const m3 = b.sections.m3.data;
  assert.strictEqual(m3.rangeTargets['4h'].mid.price, 27235.875);
  assert.deepStrictEqual(m3.fvgs['15m'][0].unfilled, [27120.75, 27130.25]);
  const base = [
    { step: 'bias', skill: 'bos-vs-choch', read: '1h choch up' },
    { step: 'bias', skill: 'daily-bias', read: 'above prior RTH range' },
    { step: 'location', skill: 'vwap-volume-profile', read: 'vwap above' },
    { step: 'setup', skill: 'rejection', read: '15m rejected prior RTH high up' },
    { step: 'entry', skill: 'candle-reading', read: '3m close top' },
    { step: 'stop', skill: 'invalidation', read: 'stop 15m low 27130.25' },
  ];
  const withTarget = (read, skill = 'top-down-entry') => base.concat({ step: 'target', skill, read });
  const mid = CR.checkReads({ reads: withTarget('target prior 4h mid 27235.875'), side: 'long', briefing: b });
  assert.strictEqual(mid.ok, true, CR.renderCheck(mid));
  assert.deepStrictEqual(mid.target, { source: 'prior-4h-mid', level: 27235.75 });
  assert.strictEqual(CR.targetROf(mid.reference, mid.stop.level, mid.target.level), 0.34);
  assert.match(mid.signature, /\+target:prior-4h-mid-under-1\.5r$/);
  const high = CR.checkReads({ reads: withTarget('target prior 1h high 27266.75'), side: 'long', briefing: b });
  assert.strictEqual(high.ok, true, CR.renderCheck(high));
  assert.strictEqual(CR.targetROf(high.reference, high.stop.level, high.target.level), 0.73);
  // The partly filled gap's unfilled high is below price: true, a short's target, against the long.
  const gap = CR.checkReads({ reads: withTarget('target 1h fvg high 27130.25', 'fair-value-gaps'), side: 'long', briefing: b });
  assert.strictEqual(gap.reads.at(-1).check, true);
  assert.strictEqual(gap.reads.at(-1).dir, 'short');
  assert.strictEqual(gap.ok, false);
  // Its old high 27134.75 was traded into: no longer the gap's edge. The 1h low is no 1h high.
  for (const read of ['target 15m fvg high 27134.75', 'target prior 1h high 27130.25', 'target prior 4h mid 27236.25']) {
    assert.strictEqual(CR.checkRead(CR.parseRead(read), b).check, false, read);
  }
  assert.strictEqual(CR.checkRead(CR.parseRead('target 5m fvg low 27120.75'), b).check, 'unchecked', 'no 1m bars: no 5m gaps');
});

test('on briefings built from the fixture bars: every range target and gap edge verifies on its side', () => {
  const bars = fixtureBars();
  let checked = 0;
  let spent = 0;
  for (const i of [600, 900, 1200, bars.length - 1]) {
    const b = briefingAt(bars, i);
    const m3 = b.sections.m3.data;
    const sideOf = p => (p > m3.price ? 'long' : p < m3.price ? 'short' : null);
    for (const [tf, r] of Object.entries(m3.rangeTargets || {})) {
      if (r.unavailable) continue;
      for (const part of ['high', 'mid', 'low']) {
        const c = CR.checkRead(CR.parseRead(`target prior ${tf} ${part} ${r[part].price}`), b);
        if (r.taken && r.taken.side === part) {
          assert.strictEqual(c.check, false, `${i} ${tf} ${part}: taken, spent`);
          spent += 1;
          continue;
        }
        assert.strictEqual(c.check, true, `${i} ${tf} ${part}`);
        assert.ok(Math.abs(c.price - r[part].price) < 0.25 && Number.isInteger(c.price / 0.25), `${i} ${tf} ${part}: on the tick`);
        assert.strictEqual(c.dir, sideOf(c.price), `${i} ${tf} ${part}`);
        // The same tick the briefing counts to (candle-facts.js targetAt floors the distance toward price).
        assert.strictEqual(Math.round(Math.abs(c.price - m3.price) / 0.25), r[part].ticks, `${i} ${tf} ${part}: the briefing's ticks`);
        checked += 1;
      }
    }
    for (const [tf, list] of Object.entries(m3.fvgs || {})) {
      if (!Array.isArray(list)) continue;
      for (const g of list) {
        const [lo, hi] = g.state === 'open' ? [g.low, g.high] : g.unfilled;
        for (const [edge, p] of [['low', lo], ['high', hi]]) {
          const c = CR.checkRead(CR.parseRead(`target ${tf} fvg ${edge} ${p}`), b);
          assert.deepStrictEqual([c.check, c.dir], [true, sideOf(p)], `${i} ${tf} fvg ${edge} ${p}`);
          checked += 1;
        }
      }
    }
  }
  assert.ok(checked > 30, `checked ${checked} targets`);
  assert.ok(spent >= 3, `${spent} spent sides (bars 600 and 1200 have taken ones)`);
});

// ---- A cited setup: `<strategy> fired up|down`, checked against the scan's candidates (m3.candidates) ----
const LCX = require('../fixtures/lifecycle');

test('fired: "<strategy> fired up|down" parses as a setup read, TRUE only when the scan fired that way on this bar', () => {
  const p = CR.parseRead('momentum_continuation fired up');
  assert.deepStrictEqual([p.kind, p.name, p.value, p.slug], ['fired', 'momentum_continuation', 'up', 'momentum_continuation-fired-up']);
  assert.deepStrictEqual(CR.STEP_KINDS.fired, ['setup']);
  const b = LCX.s2Briefing();
  const up = CR.checkRead(p, b);
  assert.deepStrictEqual([up.check, up.dir, up.field], [true, 'long', 'm3.candidates']);
  assert.match(up.fact, /^momentum_continuation fired long on this bar \(stop 11\.5 pts, target 2R\)$/);
  const down = CR.checkRead(CR.parseRead('momentum_continuation fired down'), b);
  assert.deepStrictEqual([down.check, down.dir, down.fact], [false, 'short', 'momentum_continuation fired long, not short']);
  assert.match(CR.checkRead(CR.parseRead('momentum_continuation fired up'), LCX.briefing()).fact, /did not fire on this bar/);
  // The scan failed or the bar wasn't scanned: unknown, never false or true.
  const unscanned = LCX.briefing({ m3: { candidates: null, scanError: 'the scan failed this bar' } });
  assert.strictEqual(CR.checkRead(p, unscanned).check, 'unchecked');
  // Only in the setup step.
  const wrongStep = CR.checkReads({ reads: LCX.S2_READS.map(r => (r.step === 'setup' ? { ...r, step: 'entry' } : r)), side: 'long', briefing: b, cited: ['momentum_continuation'] });
  assert.ok(wrongStep.problems.some(x => /a fired read belongs to the setup step, not entry/.test(x)), wrongStep.problems.join('; '));
});

test('a cited setup: with the strategy in `cited`, the combination carries its own plan (stop points, 2R) and its target read is its own 2R; not cited, or a level target, NOT OK', () => {
  const b = LCX.s2Briefing();
  const r = CR.checkReads({ reads: LCX.S2_READS, side: 'long', briefing: b, cited: ['momentum_continuation'] });
  assert.deepStrictEqual(r.problems, []);
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.setup, { name: 'momentum_continuation', stopPoints: 11.5, targetR: 2, entry: 'market' });
  // The 2R mark is its own target here, though the briefing names levels ahead (the 2R mark alone would be false).
  const t = r.reads.find(x => x.step === 'target');
  assert.deepStrictEqual([t.check, t.mark, t.dir], [true, true, 'long']);
  assert.match(t.fact, /^momentum_continuation's own target: 2R from its stop/);
  assert.strictEqual(CR.checkReads({ reads: LCX.S2_READS, side: 'long', briefing: b }).reads.find(x => x.step === 'target').check, false, 'uncited, the 2R mark is judged as ever');
  // Not cited (no policy lists it beside the composed strategy): NOT OK, saying so.
  for (const cited of [null, [], new Set(['other'])]) {
    const no = CR.checkReads({ reads: LCX.S2_READS, side: 'long', briefing: b, cited });
    assert.strictEqual(no.ok, false);
    assert.ok(no.problems.some(x => /momentum_continuation is not a setup this trade cites/.test(x)), String(cited));
    assert.strictEqual(no.setup, undefined);
  }
  assert.ok(CR.checkReads({ reads: LCX.S2_READS, side: 'long', briefing: b, cited: new Set(['momentum_continuation']) }).ok, 'a Set works as a list');
  // A level target is not its target.
  const level = LCX.S2_READS.map(x => (x.step === 'target' ? { ...x, read: 'target 1h swing 21598.00' } : x));
  const lv = CR.checkReads({ reads: level, side: 'long', briefing: b, cited: ['momentum_continuation'] });
  assert.ok(lv.problems.some(x => /momentum_continuation trades its own target \(2R from its stop\): state "target 2r"/.test(x)), lv.problems.join('; '));
  // Two fired setups: one per record.
  const two = { ...b, sections: { ...b.sections, m3: { ...b.sections.m3, data: { ...b.sections.m3.data, candidates: [LCX.S2_CANDIDATE, { ...LCX.S2_CANDIDATE, name: 'other_setup' }] } } } };
  const both = [...LCX.S2_READS, { step: 'setup', skill: 'momentum-and-volume', read: 'other_setup fired up' }];
  assert.ok(CR.checkReads({ reads: both, side: 'long', briefing: two, cited: ['momentum_continuation', 'other_setup'] }).problems.some(x => /2 fired setups: a record cites one/.test(x)));
  // A candidate without a fixed target in R can't be cited.
  const noR = { ...b, sections: { ...b.sections, m3: { ...b.sections.m3, data: { ...b.sections.m3.data, candidates: [{ ...LCX.S2_CANDIDATE, exit: { targetR: null } }] } } } };
  assert.ok(CR.checkReads({ reads: LCX.S2_READS, side: 'long', briefing: noR, cited: ['momentum_continuation'] }).problems.some(x => /has no stop and fixed target \(in R\) on this bar/.test(x)));
});

test('at <level> by the names the briefing shows: a gap\'s edge, a level with or without its trailing price (within one tick); a wrong price, a missing level or a name for two levels refused', () => {
  const b = scenario1();
  const m3 = b.sections.m3.data;
  const at = read => CR.checkRead(CR.parseRead(read), b);
  // The bar 21529.75-21541, price 21540.25.
  // A gap's edge: what is left of the gap (m3.fvgs), as the target form reads it; met by the candles' fvgRelations.
  m3.fvgs = { '1h': [{ state: 'open', low: 21520, high: 21535 }], '15m': [{ state: 'partly', low: 21500, high: 21560, unfilled: [21550, 21560] }] };
  assert.strictEqual(at('at 1h fvg high').check, true, 'the edge 21535 is inside the bar');
  assert.strictEqual(at('at 1h FVG high').check, true, 'the briefing\'s capitals read the same');
  assert.strictEqual(at('at 1h fvg high 21535').check, true);
  assert.strictEqual(at('at 1h fvg high 21535.25').check, true, 'within one tick');
  assert.strictEqual(at('at 1h fvg high 21540').check, false, 'a price that is not the edge\'s');
  assert.match(at('at 1h fvg high 21540').fact, /1h fvg high is at 21535, not 21540/);
  assert.strictEqual(at('at 1h fvg low').check, false, 'the edge 21520 is outside the bar and no candle met it');
  m3.atr14 = 25;
  m3.candles['15m'].fvgRelations = [{ name: '1h fvg low', price: 21520, rel: 'touched', dir: null }];
  assert.strictEqual(at('at 1h fvg low').check, true, 'met by the 15m candle, within one ATR(14) of price');
  m3.candles['15m'].fvgRelations = [{ name: '1h fvg low', price: 21510, rel: 'touched', dir: null }];
  assert.strictEqual(at('at 1h fvg low').check, false, 'the candle met another 1h gap\'s low (21510), not this one\'s');
  m3.candles['15m'].fvgRelations = [{ name: '1h fvg low', price: 21520, rel: 'touched', dir: null }];
  m3.atr14 = 10;
  assert.strictEqual(at('at 1h fvg low').check, false, 'met, but more than one ATR(14) from price');
  assert.strictEqual(at('at 15m fvg low').check, false, 'a partly filled gap\'s unfilled part (21550) is away from the bar');
  // Two gaps: one edge near price but met by no candle, the other met but far: neither is at price.
  const saved = [m3.fvgs['1h'], m3.candles['15m'].fvgRelations, m3.atr14];
  m3.atr14 = 25;
  m3.fvgs['1h'] = [{ state: 'open', low: 21500, high: 21525 }, { state: 'open', low: 21380, high: 21400 }];
  for (const edge of ['high', 'low']) {
    m3.candles['15m'].fvgRelations = [{ name: `1h fvg ${edge}`, price: edge === 'high' ? 21400 : 21380, rel: 'touched', dir: null }];
    assert.strictEqual(at(`at 1h fvg ${edge}`).check, false, `${edge}: the met edge is far, the near one unmet`);
  }
  m3.candles['15m'].fvgRelations = [{ name: '1h fvg high', price: 21525, rel: 'touched', dir: null }];
  assert.strictEqual(at('at 1h fvg high').check, true, 'the near edge met');
  assert.match(at('at 1h fvg high').fact, /21525 was met by the 15m candle/);
  [m3.fvgs['1h'], m3.candles['15m'].fvgRelations, m3.atr14] = saved;
  assert.strictEqual(at('at 4h fvg high').check, 'unchecked', 'no 4h gaps: no such level');
  m3.fvgs['1h'] = [{ state: 'filled', low: 21520, high: 21535 }];
  assert.strictEqual(at('at 1h fvg high').check, 'unchecked', 'a filled gap is gone');
  // A key level with its trailing price: the same level, only within one tick of its price.
  assert.strictEqual(at('at IB high 21533').check, true);
  assert.strictEqual(at('at IB high 21533.25').check, true, 'within one tick');
  assert.strictEqual(at('at IB high 21533.5').check, false, 'two ticks off: refused');
  assert.match(at('at IB high 21540').fact, /ib high is at 21533, not 21540/);
  assert.strictEqual(at('at prior VAH 21530.25').check, true, 'the profile level shown on the tick (21530.13)');
  assert.strictEqual(at('at overnight high 21535').check, 'unchecked', 'a level the briefing doesn\'t name, whatever its price');
  // Away from price: the at-level distance rule holds for every name.
  m3.bar.l = 21536;
  m3.atr14 = 5;
  assert.strictEqual(at('at IB high 21533').check, false, 'outside the bar, and the 15m candle\'s touch is more than one ATR(14) away');
  m3.bar.l = 21529.75;
  // A level whose own name carries its price (a swing): with it, within a tick of it, or without it when one is so named.
  m3.atr14 = 30;
  assert.strictEqual(at('at 1h swing low 21514.5').check, true, 'met by the 15m candle, 25.75 from price');
  assert.strictEqual(at('at 1h swing low 21514.75').check, true, 'within one tick');
  assert.strictEqual(at('at 1h swing low').check, true, 'one 1h swing low named');
  assert.strictEqual(at('at 1h swing low 21600').check, false);
  m3.atr14 = 10;
  assert.strictEqual(at('at 1h swing low').check, false, 'more than one ATR(14) from price');
  m3.atr14 = 30;
  m3.candles['15m'].relations.push({ name: '1h swing low 21490', price: 21490, rel: 'touched', dir: null });
  assert.strictEqual(at('at 1h swing low').check, false, 'two 1h swing lows: the name alone is ambiguous');
  assert.match(at('at 1h swing low').fact, /names 2 levels/);
  assert.strictEqual(at('at 1h swing low 21514.5').check, true, 'its price names the one');
  // Brackets stay refused (the validator is not loosened).
  assert.strictEqual(at('at VWAP (rth)').check, false);
  assert.strictEqual(at('at vwap rth').check, true);
});

test('every level name a built briefing shows (its session levels, candle relations, gap edges, the room\'s and the swings\'), in an at read by its read name, parses and resolves to a level', () => {
  const bars = fixtureBars();
  let names = 0;
  for (const i of [773, 776, 900, 1100]) {
    const b = briefingAt(bars, i);
    const m3 = b.sections.m3.data;
    const shown = new Set([
      ...(b.keyLevels || []).map(x => x[0]),
      ...Object.values(m3.candles || {}).flatMap(c => [...(c.relations || []), ...(c.fvgRelations || [])].map(r => r.name)),
      ...Object.entries(m3.fvgs || {}).filter(([, v]) => Array.isArray(v) && v.some(g => g.state !== 'filled')).flatMap(([tf]) => [`${tf} fvg high`, `${tf} fvg low`]),
    ]);
    for (const name of shown) {
      const read = `at ${CR.levelName(name)}`;
      const p = CR.parseRead(read);
      assert.strictEqual(p.kind, 'at', read);
      const c = CR.checkRead(p, b);
      assert.notStrictEqual(c.check, 'unchecked', `${read} (bar ${i}): ${c.fact}`);
      // Written as the briefing writes it (a capital, a trailing price), unless a bracket (refused by design: "VWAP (rth)").
      if (!/[()]/.test(name)) assert.strictEqual(CR.parseRead(`at ${name}`).kind, 'at', name);
      names += 1;
    }
  }
  assert.ok(names > 20, `${names} names`);
});

test('at <level> with a price: a candle that met another level of the same name doesn\'t make it met', () => {
  const b = scenario1();
  const m3 = b.sections.m3.data;
  m3.atr14 = 60;
  // The 15m candle met the 1h swing low 21514.5; another 1h swing low 21490, outside the bar, that no candle met.
  b.keyLevels.push(['1h swing low 21490', 21490]);
  const at = read => CR.checkRead(CR.parseRead(read), b);
  assert.strictEqual(at('at 1h swing low 21514.5').check, true);
  assert.strictEqual(at('at 1h swing low 21490.25').check, false, 'within one ATR, but no candle met 21490');
});

test('at <level>: the check names the one price it accepted (matched); value keeps the first price listed; two accepted, or none, match nothing', () => {
  const b = scenario1();
  const m3 = b.sections.m3.data;
  const at = read => CR.checkRead(CR.parseRead(read), b);
  // Two open 1h gaps, lows 21440 and 21499; the bar 21498-21503: only 21499 is inside it, so the read holds on 21499.
  Object.assign(m3, { bar: { ...m3.bar, l: 21498, h: 21503 }, price: 21500, atr14: 10 });
  m3.fvgs = { '1h': [{ state: 'open', low: 21440, high: 21460 }, { state: 'open', low: 21499, high: 21520 }] };
  const r = at('at 1h fvg low');
  assert.deepStrictEqual([r.check, r.value, r.matched], [true, 21440, 21499], 'value unchanged (the gate reads it); matched the accepted price');
  // Both lows inside the bar: two accepted prices, no single one.
  m3.fvgs['1h'] = [{ state: 'open', low: 21499, high: 21520 }, { state: 'open', low: 21501, high: 21530 }];
  assert.deepStrictEqual([at('at 1h fvg low').check, at('at 1h fvg low').matched], [true, null]);
  // Not at the level: nothing accepted.
  m3.fvgs['1h'] = [{ state: 'open', low: 21440, high: 21460 }];
  assert.deepStrictEqual([at('at 1h fvg low').check, at('at 1h fvg low').matched], [false, null]);
});
