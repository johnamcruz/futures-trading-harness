'use strict';

// Step A of the expert-read arc: the head trader writes an expert flow trader's read in its plan. The READ block (Day, At
// level, Lean, unknown:) lives in trade-session step 3, head-only, above the PLAN, and adds only what the PLAN lacks
// (structure, levels and risk are PLAN lines 1, 3 and 7; the decision is line 8). The head and the three analysts open
// with the role. Each test names the gap it closes: it fails on the base branch (c0dbf2c23), passes here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseFrontmatter } = require('../../scripts/lib/frontmatter');
const R = require('../../scripts/lib/trading/read-steps');
const { daySoFarLine } = require('../../scripts/lib/trading/day-so-far');
const { conflictWords, readOf } = require('../../scripts/lib/eval/read-score');

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = t => t.replace(/\s+/g, ' ');
const TS = 'skills/trade-session/SKILL.md';
const TP = 'skills/trader-process/SKILL.md';
const ANALYSTS = ['market-structure-analyst', 'trend-momentum-analyst', 'volume-liquidity-analyst'];
const blocks = text => [...text.matchAll(/```text\nREAD:\n([^`]*)```/g)].map(m => m[1].trim().split('\n'));
const TEMPLATE = () => blocks(read(TS))[0];

test('gap: the head plan had no Day, flow or unknown: line. The READ template carries them, in order, in trade-session', () => {
  const t = TEMPLATE();
  assert.ok(t, 'the READ block');
  assert.deepStrictEqual(t.map(l => l.split(':')[0]), ['Day', 'At level', 'Lean', 'unknown']);
  assert.deepStrictEqual(R.STEPS.map(s => s.label), t.slice(0, 3).map(l => l.split(':')[0]));
  assert.strictEqual(R.UNKNOWN_LABEL, t[3].split(':')[0]);
  assert.ok(Buffer.byteLength(`READ:\n${t.join('\n')}`) <= 460, 'the template stays small');
  assert.ok(read(TS).indexOf('READ:\n') < read(TS).indexOf('PLAN block, every PLAN'), 'above the PLAN');
});

test('gap: READ duplicated the PLAN. It adds only what the PLAN lacks and points to PLAN lines 1, 3, 7 and 8', () => {
  const t = TEMPLATE().join('\n');
  assert.doesNotMatch(t, /^(Structure|Levels|Risk|Together|Decision):/m);
  const f = flat(read(TS));
  assert.ok(f.includes('structure, levels and risk are PLAN lines 1, 3 and 7; the decision is line 8'));
  assert.ok(f.includes('Each line cites what the briefing prints, or `unknown`; present tense, never a forecast.'));
});

test('gap: the READ decided. Lean is toward the setup; compose_check and PLAN line 8 decide, inside the bias, never counter', () => {
  const f = flat(read(TS));
  assert.ok(f.includes('Lean is toward the setup, never the decision: `compose_check` and PLAN line 8 decide, inside the 4h/1h bias; never counter.'));
  assert.match(TEMPLATE()[2], /^Lean: <long\|short\|none> inside bias <side>/);
  assert.doesNotMatch(TEMPLATE().join('\n'), /take|wait|pass/);
});

test('gap: the Day line used words the briefing never prints ("balanced"). Its options are exactly the Day so far line\'s words', () => {
  const printed = new Set();
  for (const [read, direction] of [['directional', 'up'], ['directional', 'down'], ['rotational', 'up'], ['mixed', 'down'], ['mixed', 'up']]) {
    const line = daySoFarLine({ status: 'read', bars: 20, read, direction, efficiency: 0.8, score: 3.1, vwapCrosses: 1, rangeAtr: 6 });
    printed.add(/\): ((?:(?:directional|mixed) (?:up|down))|rotational):/.exec(line)[1]);
  }
  printed.add(/\): (too early) \(/.exec(daySoFarLine({ status: 'too early', bars: 4, readFrom: 10, vwapCrosses: 0 }))[1]);
  const opts = /^Day: <([^>]+)>/.exec(TEMPLATE()[0])[1].split('|');
  assert.deepStrictEqual(opts.filter(o => o !== 'unknown').sort(), [...printed].sort());
  assert.strictEqual(opts[opts.length - 1], 'unknown');
  assert.deepStrictEqual([...R.DAY_WORDS].sort(), [...printed].sort());
  assert.doesNotMatch(read(TS), /balanced/);
});

test('gap: the example Day line quoted a net size the briefing does not print on that line. Its numbers are the line\'s own labels', () => {
  const ex = blocks(read(TS).slice(read(TS).indexOf('## Examples')))[0];
  assert.ok(ex, 'the example');
  const day = ex[0];
  const printedLine = daySoFarLine({ status: 'read', bars: 20, read: 'directional', direction: 'up', efficiency: 0.82, score: 3.1, vwapCrosses: 1, rangeAtr: 6 });
  for (const label of day.match(/\b(efficiency|RTH VWAP crosses|range|net|ATR)\b/g) || []) assert.ok(printedLine.includes(label) || label === 'range', label);
  assert.doesNotMatch(day, /\bnet\b|\bATR\b/, 'the net size is not on the Day so far line');
  const g = R.gradeRead(ex.length ? `READ:\n${ex.join('\n')}` : '');
  assert.strictEqual(g.complete, true, JSON.stringify(g));
  assert.strictEqual(g.dayVsState, 'matches');
});

test('gap: the head wrote the printed class as its day read. Step 3 asks for its own Day line, the class stays printed', () => {
  const f = flat(read(TS));
  for (const p of [
    'Day is your own read of the day from `Day so far`, in its printed word (`day-context`). The `Market state` line is evidence for the Day read only, not the answer; say when its class differs. A differing Day is recorded and acted on by nothing: no table row, no abstention (a printed pullback inside `trend-up` or `trend-down` with a `rotational` Day so far is expected, and the class stays the printed one). It never replaces the printed class in STATE and changes no row of the table below.',
    'Write the class the `Market state` line prints after `class`; your own 4h/1h/15m reads stay in STATE.',
  ]) assert.ok(f.includes(p), p);
});

test('gap: matches/differs had no mapping. A differing Day acts on nothing, and the pullback-in-trend case is named as expected', () => {
  const f = flat(read(TS));
  const at = f.indexOf('A differing Day is recorded and acted on by nothing');
  assert.ok(at > 0);
  const sentence = f.slice(at, f.indexOf('It never replaces', at));
  assert.match(sentence, /no table row, no abstention/);
  assert.match(sentence, /printed pullback inside `trend-up` or `trend-down`[^.]*`rotational`[^.]*expected/);
  // the evidence clause is scoped to the Day read: it may not read as a source for the class or the decision
  assert.match(f, /evidence for the Day read only, not the answer/);
  assert.doesNotMatch(f, /differs[^.]*(?:sit out|pass on|abstain|wait)/i);
  // no table row keys on the Day line
  assert.doesNotMatch(read(TS).slice(read(TS).indexOf('| class printed | action |'), read(TS).indexOf('Chop ends when the line')), /Day|differs|matches/);
});

test('gap: READ\'s slot was named like the volume analyst\'s report line. The report\'s `Flow:` stays the one format; At level is the head\'s', () => {
  assert.ok(!TEMPLATE().some(l => /^Flow:/.test(l)));
  const vol = read('agents/volume-liquidity-analyst.md');
  assert.strictEqual(vol.split('\nFlow: location <level>;').length, 2, 'the analyst\'s Flow line, once');
  for (const a of ANALYSTS) assert.doesNotMatch(read(`agents/${a}.md`), /READ|At level|Lean:/, `${a} points to no second shape`);
});

test('gap: the analyst paragraphs told analysts to write steps they must not (a cached report\'s day). They state the role and "unknown" only', () => {
  for (const a of ANALYSTS) {
    const { body } = parseFrontmatter(read(`agents/${a}.md`));
    const para = body.split('\n\n').find(p => p.includes('expert flow trader'));
    assert.ok(para, `${a}: the role paragraph`);
    assert.ok(para.includes('read before you report') && para.includes('write `unknown`, never a guess'), a);
    assert.doesNotMatch(para, /\bday\b|trader-process|step/i, `${a}: no step to write`);
    assert.ok(body.indexOf('expert flow trader') < body.indexOf('Your steps of the trader process'), `${a}: the role comes first`);
  }
});

test('gap: the head trader was not given a role. The operator instructions open with it, in every generated adapter', () => {
  const { workspaceAgentsMd } = require('../../scripts/lib/harness-sync');
  const role = 'You are an expert flow trader: you read the market before any trade, in the READ block of `trade-session` step 3. A value the briefing does not print is `unknown`, never invented.';
  for (const catalog of [true, false]) {
    const t = flat(workspaceAgentsMd(ROOT, { catalog }));
    assert.ok(t.includes('You are the head trader of an automated futures desk'));
    assert.ok(t.includes(role));
  }
  assert.ok(flat(read('workspace/AGENTS.md')).includes('You are an expert flow trader: you read the market before any trade'));
});

// The template's home is trade-session alone (the head's): a verbatim copy anywhere else is a second shape.
const copiesTemplate = text => TEMPLATE().filter(l => text.includes(l)).length >= 2;

test('the READ template is copied nowhere else; the detector fails on a verbatim copy in an agent or another skill', () => {
  const files = [];
  for (const d of fs.readdirSync(path.join(ROOT, 'skills'))) files.push(`skills/${d}/SKILL.md`);
  for (const f of fs.readdirSync(path.join(ROOT, 'agents'))) files.push(`agents/${f}`);
  for (const f of files) assert.strictEqual(copiesTemplate(read(f)), f === TS, f);
  // honesty: the same detector catches a copy in an agent and in trader-process
  const copy = `\n\`\`\`text\nREAD:\n${TEMPLATE().join('\n')}\n\`\`\`\n`;
  assert.ok(copiesTemplate(read('agents/market-structure-analyst.md') + copy));
  assert.ok(copiesTemplate(read(TP) + copy));
  assert.ok(!copiesTemplate(read(TP)));
});

test('trader-process holds only the pointer: the head\'s row names READ and trade-session, no template or example', () => {
  const t = read(TP);
  assert.ok(flat(t).includes('| head trader | the PLAN, and READ (`trade-session`) |'));
  assert.doesNotMatch(t, /READ:\n|### The read/);
});

test('the READ template does not trip the read scorer: conflictWords is false on it and on a filled Day line that differs', () => {
  assert.strictEqual(conflictWords(`READ:\n${TEMPLATE().join('\n')}`), false);
  assert.match(TEMPLATE()[0], /Market state class <class>, <matches\|differs>; held\|dropped: <change>$/, 'the words the scorer does not read as a conflict (the hold slot included)');
  const filled = 'READ:\nDay: rotational, efficiency 0.2; Market state class trend-up, differs\nAt level: unknown\nLean: none inside bias long, no BOS 3\nunknown: none';
  assert.strictEqual(conflictWords(filled), false);
  assert.strictEqual(readOf(filled, {}).conflictWords, false);
  // honesty: the scorer does fire on the word the template used to carry, next to a state word
  assert.strictEqual(conflictWords('Market state class trend-up, disagrees'), true);
});

test('the head prompt embeds the READ template once (trade-session is core) and still prints the class once', () => {
  const H = require('../../scripts/lib/head-prompt');
  const head = flat(H.headPrompt(H.headPlan(ROOT, 'index')));
  assert.strictEqual(head.split('READ: Day: <directional up').length, 2, 'READ template, once');
  assert.strictEqual(head.split('Write the class the `Market state` line prints after `class`').length, 2, 'class sentence, once');
});
