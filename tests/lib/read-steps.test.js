'use strict';

// The head plan's READ checker (the seed of the head-plan grader): a pure function over a plan's text. For each line of
// the READ block (trade-session, step 3: Day, At level, Lean, then `unknown:`) it reports whether the line is present and
// whether it cites a briefing fact or says `unknown`; no model call, no briefing needed.
const test = require('node:test');
const assert = require('node:assert');
const R = require('../../scripts/lib/trading/read-steps');

const GOOD = [
  'READ:',
  'Day: directional up, efficiency 0.82, RTH VWAP crosses 1; Market state class trend-up, matches',
  'At level: net buying 310 on the 10:03 bar, price up with it',
  'Lean: long inside bias long, the pullback held prior VAH',
  'unknown: no per-price volume',
  'PLAN:',
  '1 HTF: 4h up, 1h up',
].join('\n');
const swap = (label, text, base = GOOD) => R.gradeRead(base.replace(new RegExp(`^${label}:.*$`, 'm'), `${label}: ${text}`));

test('read-steps: the lines and their order are the trade-session template', () => {
  assert.deepStrictEqual(R.STEPS.map(s => s.label), ['Day', 'At level', 'Lean']);
  assert.strictEqual(R.UNKNOWN_LABEL, 'unknown');
  assert.deepStrictEqual(R.DAY_WORDS, ['directional up', 'directional down', 'mixed up', 'mixed down', 'rotational', 'too early']);
});

test('read-steps: a complete read has every line, cites a fact, ends with the unknown slot and is in order', () => {
  const g = R.gradeRead(GOOD);
  assert.deepStrictEqual([g.header, g.missing, g.inOrder, g.unknownSlot, g.complete], [true, [], true, true, true]);
  for (const s of R.STEPS) assert.strictEqual(g.steps[s.key].status, 'cited', s.key);
  assert.strictEqual(g.dayVsState, 'matches');
});

test('read-steps: a missing line is missing and the read is not complete (the gap: 85% of plans had no flow line)', () => {
  const g = R.gradeRead(GOOD.replace(/^At level:.*\n/m, ''));
  assert.deepStrictEqual(g.missing, ['level']);
  assert.strictEqual(g.complete, false);
});

test('read-steps: unknown is a legitimate answer; a placeholder, an empty line and prose are not', () => {
  assert.strictEqual(swap('At level', 'unknown (the broker values are null)').steps.level.status, 'unknown');
  assert.strictEqual(swap('At level', 'unknown (the broker values are null)').complete, true);
  assert.strictEqual(swap('At level', '<flow value, its bar, against price | unknown>').steps.level.status, 'empty');
  assert.strictEqual(swap('At level', '').steps.level.status, 'empty');
  assert.strictEqual(swap('At level', 'looks fine to me').steps.level.status, 'uncited');
  assert.strictEqual(swap('At level', 'looks fine to me').complete, false);
});

test('read-steps: a line that opens with unknown stays unknown whatever words or numbers its reason uses', () => {
  assert.strictEqual(swap('At level', 'unknown, price is above the level but no values are printed, 3 bars').steps.level.status, 'unknown');
});

test('read-steps: the At level line cites by a number alone; level and structure words are not a flow fact', () => {
  assert.strictEqual(swap('At level', 'prior VAH held, buyers in control').steps.level.status, 'uncited');
  assert.strictEqual(swap('At level', 'buyers are in control and price is above').steps.level.status, 'uncited');
  assert.strictEqual(swap('At level', 'the 10:03 bar shows more buying').steps.level.status, 'cited');
});

test('read-steps: the Day line opens with a word the Day so far line prints, and cites its numbers', () => {
  for (const w of R.DAY_WORDS) assert.strictEqual(swap('Day', `${w}, efficiency 0.4; Market state class chop, differs`).steps.day.status, 'cited', w);
  assert.strictEqual(swap('Day', 'balanced, efficiency 0.4').steps.day.status, 'uncited', 'balanced is not a printed word');
  assert.strictEqual(swap('Day', 'directional, efficiency 0.4').steps.day.status, 'uncited', 'the direction is part of the word');
  assert.strictEqual(swap('Day', 'directional up, a clean trend').steps.day.status, 'uncited', 'no number');
  assert.strictEqual(swap('Day', 'unknown (too early)').steps.day.status, 'unknown');
});

test('read-steps: the Lean line is a long, short or none with a fact behind it; a wait or a decision word is not a lean', () => {
  assert.strictEqual(swap('Lean', 'long inside bias long, the pullback held prior VAH').steps.lean.status, 'cited');
  assert.strictEqual(swap('Lean', 'none inside bias long, no BOS yet').steps.lean.status, 'cited');
  assert.strictEqual(swap('Lean', 'long inside bias long').steps.lean.status, 'uncited');
  assert.strictEqual(swap('Lean', 'take it, prior VAH held').steps.lean.status, 'uncited');
});

test('read-steps: the unknown: slot is required; `none` fills it; a placeholder or empty slot does not', () => {
  assert.strictEqual(R.gradeRead(GOOD.replace(/^unknown:.*\n/m, '')).unknownSlot, false);
  assert.strictEqual(R.gradeRead(GOOD.replace(/^unknown:.*\n/m, '')).complete, false);
  assert.strictEqual(R.gradeRead(GOOD.replace(/^unknown:.*$/m, 'unknown: none')).unknownSlot, true);
  assert.strictEqual(R.gradeRead(GOOD.replace(/^unknown:.*$/m, 'unknown:')).unknownSlot, false);
  assert.strictEqual(R.gradeRead(GOOD.replace(/^unknown:.*$/m, 'unknown: <what the briefing does not show | none>')).unknownSlot, false);
});

test('read-steps: lines out of order are reported', () => {
  const lines = GOOD.split('\n');
  [lines[1], lines[2]] = [lines[2], lines[1]];
  const g = R.gradeRead(lines.join('\n'));
  assert.deepStrictEqual([g.inOrder, g.complete], [false, false]);
});

test('read-steps: the Day line says whether the Market state line matches or differs; none stated is null', () => {
  assert.strictEqual(R.gradeRead(GOOD.replace(', matches', ', differs: Day so far shows rotation 0.2')).dayVsState, 'differs');
  assert.strictEqual(R.gradeRead(GOOD.replace('; Market state class trend-up, matches', '')).dayVsState, null);
});

test('read-steps: markdown marks and bullets around a label are read; PLAN lines are not read lines', () => {
  const g = R.gradeRead(GOOD.replace('At level: ', '- **At level:** ').replace('Lean: ', '* __Lean:__ '));
  assert.deepStrictEqual([g.steps.level.status, g.steps.lean.status], ['cited', 'cited']);
});

test('read-steps: lines with no READ header are not a read: every step missing, never complete', () => {
  const g = R.gradeRead(GOOD.split('\n').slice(1, 5).join('\n'));
  assert.deepStrictEqual([g.header, g.missing.length, g.unknownSlot, g.complete], [false, R.STEPS.length, false, false]);
});

test('read-steps: a block stops at PLAN: (or STATE:): lines after it are not the block\'s, the unknown slot included', () => {
  const after = GOOD.replace(/^unknown:.*\n/m, '').replace('1 HTF: 4h up, 1h up', 'unknown: no per-price volume\nLean: long inside bias long, prior VAH held 3');
  const g = R.gradeRead(after);
  assert.strictEqual(g.unknownSlot, false);
  assert.strictEqual(g.steps.lean.line.includes('pullback held'), true, 'the Lean after PLAN: is not read');
  assert.strictEqual(R.gradeRead(`${GOOD.split('\n').slice(0, 3).join('\n')}\nSTATE: 4h up\nLean: long, prior VAH held 3\nunknown: none`).complete, false);
});

test('read-steps: only the LAST READ block counts', () => {
  const first = GOOD.split('\n').slice(0, 5).join('\n');
  const last = ['READ:', 'Day: rotational, efficiency 0.2; Market state class chop, matches', 'Lean: none inside bias long, no BOS 3', 'unknown: none'].join('\n');
  const g = R.gradeRead(`${first}\n\nlater:\n${last}`);
  assert.deepStrictEqual(g.missing, ['level']);
  assert.strictEqual(g.steps.day.line.startsWith('rotational'), true);
  assert.strictEqual(g.complete, false);
});

test('read-steps: no header, empty or non-string input never throws and is not complete', () => {
  for (const x of ['', null, undefined, 42, {}]) {
    const g = R.gradeRead(x);
    assert.deepStrictEqual([g.complete, g.missing.length], [false, R.STEPS.length]);
  }
});

test('read-steps: a Lean against the stated bias is not complete; none is allowed against any bias; a Lean needs its "inside bias" clause', () => {
  const lean = t => swap('Lean', t);
  assert.strictEqual(lean('short inside bias long, prior VAH held 3').steps.lean.status, 'against');
  assert.strictEqual(lean('short inside bias long, prior VAH held 3').complete, false);
  assert.strictEqual(lean('long inside bias short, prior VAH held 3').steps.lean.status, 'against');
  assert.strictEqual(lean('long inside bias neutral, prior VAH held 3').steps.lean.status, 'against');
  assert.strictEqual(lean('short inside bias short, prior VAL held 3').complete, true);
  assert.strictEqual(lean('none inside bias short, no BOS 3').complete, true);
  assert.strictEqual(lean('none, no BOS 3').steps.lean.status, 'uncited', 'none still names the bias it is inside');
  assert.strictEqual(lean('none, no BOS 3').complete, false);
  assert.strictEqual(lean('long, prior VAH held 3').steps.lean.status, 'uncited');
});

test('read-steps: a Day word is a whole word; a Day with no matches/differs clause is not complete (unless it is unknown)', () => {
  assert.strictEqual(swap('Day', 'directional upward, efficiency 0.4; Market state class chop, matches').steps.day.status, 'uncited');
  assert.strictEqual(swap('Day', 'rotationally, efficiency 0.4; Market state class chop, matches').steps.day.status, 'uncited');
  const bare = swap('Day', 'directional up, efficiency 0.82, RTH VWAP crosses 1');
  assert.deepStrictEqual([bare.steps.day.status, bare.dayVsState, bare.complete], ['cited', null, false]);
  assert.strictEqual(swap('Day', 'unknown (no 09:30 bar)').complete, true, 'an unknown Day needs no clause');
});

test('read-steps: duplicate labels in one block: the first line of each wins', () => {
  const dup = GOOD.replace('unknown: no per-price volume', 'At level: unknown\nLean: short inside bias long, prior VAH held 3\nunknown: no per-price volume');
  const g = R.gradeRead(dup);
  assert.strictEqual(g.steps.level.line.startsWith('net buying 310'), true);
  assert.strictEqual(g.steps.lean.line.startsWith('long inside bias long'), true);
  assert.strictEqual(g.complete, true);
});

test('read-steps: a Lean that opens with unknown does not get past the bias check; the template allows long, short or none only', () => {
  const g = swap('Lean', 'unknown, short inside bias long, prior VAH held 3');
  assert.strictEqual(g.steps.lean.status, 'uncited');
  assert.strictEqual(g.complete, false);
  assert.strictEqual(swap('Lean', 'unknown').complete, false);
  assert.strictEqual(swap('At level', 'unknown (no values)').complete, true, 'unknown stays legitimate where the template allows it');
});

test('read-steps: Lean accepts "inside the bias" and a none inside a bias with no side; a lean without the form or a fact stays uncited', () => {
  const lean = t => swap('Lean', t);
  assert.strictEqual(lean('none inside bias none, 4h and 1h range, no 15m setup').steps.lean.status, 'cited');
  assert.strictEqual(lean('none inside bias none, 4h and 1h range, no 15m setup').complete, true);
  assert.strictEqual(lean('long inside the bias long, reclaim held 3').steps.lean.status, 'cited');
  assert.strictEqual(lean('long inside the bias long, reclaim held 3').complete, true);
  assert.strictEqual(lean('none inside the bias neutral, no BOS 3').steps.lean.status, 'cited');
  assert.strictEqual(lean('short inside the bias long, prior VAH held 3').steps.lean.status, 'against');
  assert.strictEqual(lean('short inside bias long, VWAP').steps.lean.status, 'against');
  assert.strictEqual(lean('none inside bias none').steps.lean.status, 'uncited', 'no fact');
  assert.strictEqual(lean('none').steps.lean.status, 'uncited');
  assert.strictEqual(lean('none; 15m down and trend declared short, but 4h and 1h range, so bias none').steps.lean.status, 'uncited', 'no inside-bias form');
});

test('read-steps: the Bias line\'s own words (no side, no side yet) are the none side; a long or short Lean must name the resolved side, never "neutral"', () => {
  const lean = t => swap('Lean', t);
  assert.strictEqual(lean('none inside bias no side, 4h up 1h down').steps.lean.status, 'cited');
  assert.strictEqual(lean('none inside bias no side yet, 15m down 3').complete, true);
  assert.strictEqual(lean('long inside bias no side, 4h up 1h down').steps.lean.status, 'against');
  assert.strictEqual(lean('none inside the bias, 4h and 1h range 3').steps.lean.status, 'uncited', 'no side word after bias');
  // neutral is not a side: the Bias line resolves it ("neutral -> 15m down + declared short -> short only"), so the Lean names short
  assert.strictEqual(lean('short inside bias neutral, VWAP').steps.lean.status, 'against');
  assert.strictEqual(lean('short inside bias short, VWAP').steps.lean.status, 'cited');
});

test('read-steps: Lean accepts the Bias words backticked, a colon, and a neutral resolved by its printed side; a counter-bias Lean still is against', () => {
  const lean = t => swap('Lean', t);
  assert.strictEqual(lean('none inside bias `no side yet`, 15m down 3').steps.lean.status, 'cited');
  assert.strictEqual(lean('none inside bias: none, 4h and 1h range 3').steps.lean.status, 'cited');
  assert.strictEqual(lean('short inside bias neutral → short only, VWAP').steps.lean.status, 'cited');
  assert.strictEqual(lean('short inside bias neutral -> short only, VWAP').complete, true);
  assert.strictEqual(lean('long inside bias neutral → short only, VWAP').steps.lean.status, 'against');
  assert.strictEqual(lean('none inside bias neutral → short only, no BOS 3').steps.lean.status, 'cited');
  assert.strictEqual(lean('short inside bias neutral, VWAP').steps.lean.status, 'against', 'no side named: not shown to be inside it');
});

test('read-steps: trade-session step 3 teaches the no-side form once and the printed Bias words; no other skill, agent or rule holds it', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const top = path.join(__dirname, '..', '..');
  const step3 = fs.readFileSync(path.join(top, 'skills', 'trade-session', 'SKILL.md'), 'utf8').split('### 3.')[1].split('### 4.')[0];
  const form = 'Lean: none inside bias none, <fact>';
  assert.strictEqual(step3.split(form).length - 1, 1, 'in step 3, once');
  const taught = step3.split('\n').find(l => l.includes(form));
  for (const w of ['no side', 'no side yet', '<side> only', '`inside bias <side>` or none', 'The Trend rule says what may enter']) assert.ok(taught.includes(w), w);
  assert.ok(!/prop attempt/i.test(taught), 'no prop condition: the card never prints it');
  assert.ok(taught.length < 150, 'short');
  const files = [];
  for (const d of ['skills', 'agents', 'rules']) {
    const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).forEach(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : files.push(path.join(dir, e.name))));
    walk(path.join(top, d));
  }
  const hits = files.filter(f => fs.readFileSync(f, 'utf8').includes(form)).map(f => path.relative(top, f));
  assert.deepStrictEqual(hits, ['skills/trade-session/SKILL.md']);
});

// readOf: the head's own READ block as the carried read (the day's printed word, the lean's side); never invented.
const claudeSay = (text, extra = {}) => JSON.stringify({ type: 'assistant', ...extra, message: { content: [{ type: 'text', text }] } });

test('readOf: the printed Day word with its direction and the Lean side, from the last READ block only', () => {
  assert.deepStrictEqual(R.readOf(GOOD), { day: 'directional up', lean: 'long' });
  assert.deepStrictEqual(R.readOf(GOOD.replace('directional up', 'mixed down').replace('Lean: long', 'Lean: short')), { day: 'mixed down', lean: 'short' });
  assert.deepStrictEqual(R.readOf(GOOD.replace('directional up', 'rotational').replace('Lean: long', 'Lean: none')), { day: 'rotational', lean: 'none' });
  assert.deepStrictEqual(R.readOf(GOOD.replace('directional up', 'too early')).day, 'too early');
  // The last block counts, not an earlier one; bold marks and case are tolerated like gradeRead's.
  assert.deepStrictEqual(R.readOf(`${GOOD}\n\n${GOOD.replace('directional up', 'rotational').replace('Lean: long', 'Lean: none')}`), { day: 'rotational', lean: 'none' });
  assert.deepStrictEqual(R.readOf('**READ:**\n**Day:** Directional down, x 1\n**Lean:** Short inside bias short, y 2'), { day: 'directional down', lean: 'short' });
});

test('readOf: unknown when absent, a placeholder, a made-up word or an unknown line; a word is a whole word', () => {
  const U = { day: 'unknown', lean: 'unknown' };
  assert.deepStrictEqual(R.readOf(''), U);
  assert.deepStrictEqual(R.readOf(null), U);
  assert.deepStrictEqual(R.readOf('PLAN:\n1 HTF: 4h up'), U);
  assert.deepStrictEqual(R.readOf('Day: directional up, 3\nLean: long inside bias long, 4'), U, 'lines with no READ header are not a block');
  assert.deepStrictEqual(R.readOf('READ:\nDay: <directional up|rotational|unknown>, x\nLean: <long|short|none> inside bias <side>'), U);
  assert.deepStrictEqual(R.readOf('READ:\nDay: unknown (no bars)\nLean: unknown'), U);
  assert.deepStrictEqual(R.readOf('READ:\nDay: trending hard, 3\nLean: maybe long inside bias long'), U);
  assert.deepStrictEqual(R.readOf('READ:\nDay: directional upward, 3\nLean: longish inside bias long, 4'), U);
  // A line after the block's PLAN is not the block's.
  assert.deepStrictEqual(R.readOf('READ:\nDay: unknown\nPLAN:\nDay: rotational, 2\nLean: long inside bias long'), U);
  // One known, one not.
  assert.deepStrictEqual(R.readOf('READ:\nDay: mixed up, 3\nLean: unknown'), { day: 'mixed up', lean: 'unknown' });
});

test('readOf: the head\'s own text only; a subagent\'s READ-looking line is not the head\'s read', () => {
  const sub = 'READ:\nDay: directional up, 3\nLean: long inside bias long, 4';
  const out = [claudeSay(sub, { parent_tool_use_id: 't1' }), claudeSay(sub, { isSidechain: true }), claudeSay('PLAN:\nCYCLE RESULT: no-trade - x')].join('\n');
  assert.deepStrictEqual(require('../../scripts/lib/cycle-log').headRead(out), { day: 'unknown', lean: 'unknown' });
  const own = [claudeSay(sub.replace('directional up', 'rotational').replace('Lean: long', 'Lean: none')), claudeSay(sub, { parent_tool_use_id: 't1' })].join('\n');
  assert.deepStrictEqual(require('../../scripts/lib/cycle-log').headRead(own), { day: 'rotational', lean: 'none' });
  // A plain-text transcript is the model's text itself.
  assert.deepStrictEqual(require('../../scripts/lib/cycle-log').headRead(sub), { day: 'directional up', lean: 'long' });
});

test('the held mark: after the word, before it, or alone is the Day line\'s own; the printed word is recorded and the line stays graded', () => {
  const base = GOOD.replace('Day: directional up, efficiency 0.82, RTH VWAP crosses 1; Market state class trend-up, matches', '<DAY>');
  const day = text => base.replace('<DAY>', `Day: ${text}`);
  const forms = {
    'directional up, efficiency 0.82, RTH VWAP crosses 1; Market state class trend-up, matches; held': 'directional up',
    'directional up, efficiency 0.82; Market state class trend-up, matches; dropped: the 10:30 bar closed below VWAP': 'directional up',
    'held, directional up, efficiency 0.82; Market state class trend-up, matches': 'directional up',
    'Held: directional up, efficiency 0.82; Market state class trend-up, matches': 'directional up',
    'rotational, efficiency 0.2; Market state class chop, matches; dropped: directional up -> rotational at 10:30': 'rotational',
    'mixed down, efficiency 0.3; Market state class chop, differs; **dropped**: 10:36 close below VWAP': 'mixed down',
  };
  for (const [line, word] of Object.entries(forms)) {
    assert.strictEqual(R.readOf(day(line)).day, word, line);
    const g = R.gradeRead(day(line));
    assert.strictEqual(g.steps.day.status, 'cited', line);
    assert.strictEqual(g.complete, true, line);
  }
  // The mark alone, or on an unknown, is no Day.
  assert.strictEqual(R.readOf(day('held, efficiency 0.8')).day, 'unknown');
  assert.strictEqual(R.readOf(day('held')).day, 'unknown');
  assert.strictEqual(R.readOf(day('unknown (no bars); held')).day, 'unknown');
  // A word that merely starts with held is not the mark.
  assert.strictEqual(R.readOf(day('heldover directional up, 3')).day, 'unknown');
});

test('a leading `dropped` or an arrow after the word is no Day: the call just dropped, or a change, is never carried; the Day line is not cited', () => {
  const base = GOOD.replace('Day: directional up, efficiency 0.82, RTH VWAP crosses 1; Market state class trend-up, matches', '<DAY>');
  const day = text => base.replace('<DAY>', `Day: ${text}`);
  const tail = '; Market state class chop, matches';
  const bad = [
    `dropped directional up, now rotational 0.2${tail}`,
    `dropped: directional up -> rotational, efficiency 0.2${tail}`,
    `dropped directional up; rotational 0.2${tail}`,
    `**Dropped**: directional up, efficiency 0.2${tail}`,
    `held, dropped directional up, efficiency 0.2${tail}`,
    `directional up -> mixed up, efficiency 0.4${tail}`,
    `directional up → mixed up, efficiency 0.4${tail}`,
    `**directional up** => rotational, efficiency 0.4${tail}`,
  ];
  for (const line of bad) {
    assert.strictEqual(R.readOf(day(line)).day, 'unknown', line);
    const g = R.gradeRead(day(line));
    assert.strictEqual(g.steps.day.status, 'uncited', line);
    assert.strictEqual(g.complete, false, line);
  }
  // An arrow later in the line (a number's change) and the trailing dropped clause are the line's own: the word is the Day.
  assert.strictEqual(R.readOf(day(`directional up, efficiency 0.8 -> 0.4${tail}; dropped: the 10:30 bar`)).day, 'directional up');
  assert.strictEqual(R.gradeRead(day(`directional up, efficiency 0.8 -> 0.4${tail}`)).steps.day.status, 'cited');
});
