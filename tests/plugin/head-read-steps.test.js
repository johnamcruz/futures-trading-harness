'use strict';

// Step A of the expert-read arc: the head trader walks an expert order flow trader's steps and writes that read in its
// plan. The stepwise process is defined once (trader-process, "The read"); the head's READ block carries a Day line (its
// own present read; the Market state line is evidence), a Levels line, a Flow line and an `unknown:` slot; the head and
// the three analysts open with the ROLE. Each test names the gap it closes: it fails on the base branch, passes here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseFrontmatter } = require('../../scripts/lib/frontmatter');
const R = require('../../scripts/lib/trading/read-steps');

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = t => t.replace(/\s+/g, ' ');
const TP = 'skills/trader-process/SKILL.md';
const readBlock = text => { const m = /```text\nREAD:\n([^`]*)```/.exec(text); return m ? m[1].trim().split('\n') : null; };

test('gap: trader-process lacks the expert\'s steps. It now defines the six read steps once, in order, in one READ template', () => {
  const t = read(TP);
  assert.ok(t.includes('### The read'), 'the read section');
  const block = readBlock(t);
  assert.ok(block, 'the READ block');
  assert.strictEqual(t.split('READ:\n').length, 3, 'the template and the example, no third list');
  const names = ['Structure', 'Levels', 'Day', 'Flow', 'Together', 'Risk'];
  let at = t.indexOf('READ:\n');
  names.forEach(n => { const k = t.indexOf(`\n${n}: <`, at); assert.ok(k > at, `${n} in order`); at = k; });
});

test('gap: nothing said the steps cite the briefing or say unknown. The read section says it and the owner locks hold', () => {
  const t = flat(read(TP));
  for (const p of [
    'Each cites what the briefing prints, or `unknown`.',
    'Present tense, never a forecast.',
    'Flow is never a trigger or a veto (`flow-reading`).',
    'Together stays inside the 4h/1h bias; never counter.',
    'the `Market state` line is evidence, not the answer; say when it differs.',
    'unknown: <what the briefing does not show | none>',
  ]) assert.ok(t.includes(p), p);
});

test('gap: the head plan had no Day, Levels or Flow line. The READ template carries them in order with the unknown: slot', () => {
  const block = readBlock(read(TP));
  assert.ok(block, 'the READ block');
  assert.deepStrictEqual(block.map(l => l.split(':')[0]), ['Structure', 'Levels', 'Day', 'Flow', 'Together', 'Risk', 'unknown']);
  assert.ok(Buffer.byteLength(`READ:\n${block.join('\n')}`) <= 620, 'the template stays small');
  assert.match(block[2], /Market state says <class>, <agrees\|disagrees>/);
  // the checker's steps are the template's lines, one for one
  assert.deepStrictEqual(R.STEPS.map(s => s.label), block.slice(0, 6).map(l => l.split(':')[0]));
  assert.strictEqual(R.UNKNOWN_LABEL, block[6].split(':')[0]);
});

test('gap: the example plan fills the READ block and the checker finds it complete, citing facts', () => {
  const t = read(TP);
  const ex = t.slice(t.indexOf('## Examples'));
  const g = R.gradeRead(ex);
  assert.strictEqual(g.complete, true, JSON.stringify(g.missing));
  assert.strictEqual(g.dayVsState, 'agrees');
});

test('gap: the head wrote the printed class as its day read. Step 3 asks for its own Day line, the class stays printed', () => {
  const t = flat(read('skills/trade-session/SKILL.md'));
  for (const p of [
    'Write its READ block first (`trader-process`, "The read").',
    'Your READ block\'s Day line is your own present read of the day, from the briefing\'s facts (`Day so far`, the declared facts); when the `Market state` line differs from them, say so.',
    'The Day line never replaces the printed class in STATE and changes no row of the table below.',
  ]) assert.ok(t.includes(p), p);
  // the printed class pin is untouched
  assert.ok(t.includes('Write the class the `Market state` line prints after `class`; your own 4h/1h/15m reads stay in STATE.'));
});

test('gap: the head trader was not given a role. The operator instructions open with it, in every generated adapter', () => {
  const { workspaceAgentsMd } = require('../../scripts/lib/harness-sync');
  for (const catalog of [true, false]) {
    const t = flat(workspaceAgentsMd(ROOT, { catalog }));
    assert.ok(t.includes('You are the head trader of an automated futures desk'));
    assert.ok(t.includes('You are an expert flow trader: you read the market before any trade, in the steps of `trader-process`\'s read. A value the briefing does not print is `unknown`, never invented.'));
  }
  assert.ok(flat(read('workspace/AGENTS.md')).includes('You are an expert flow trader: you read the market before any trade'));
});

test('gap: the analysts were not given a role. Each opens with it, naming trader-process, and keeps its tools', () => {
  for (const a of ['market-structure-analyst', 'trend-momentum-analyst', 'volume-liquidity-analyst']) {
    const { data, body } = parseFrontmatter(read(`agents/${a}.md`));
    const f = flat(body);
    assert.ok(f.includes('You are an expert flow trader reading') && f.includes('`trader-process`\'s read') && f.includes('say `unknown` where the briefing prints nothing'), a);
    assert.ok(body.indexOf('expert flow trader') < body.indexOf('Your steps of the trader process'), `${a}: the role comes first`);
    assert.ok(/role-skills: \[.*trader-process/.test(read(`agents/${a}.md`)), a);
    assert.ok(data.tools.length > 0);
  }
});

test('the step list lives in trader-process only: agents and other skills point to it, never restate it', () => {
  const restated = /structure, levels and value|levels and value, the day|1\. \*\*Structure\.\*\*/i;
  const files = [];
  for (const d of fs.readdirSync(path.join(ROOT, 'skills'))) if (d !== 'trader-process') files.push(`skills/${d}/SKILL.md`);
  for (const f of fs.readdirSync(path.join(ROOT, 'agents'))) files.push(`agents/${f}`);
  files.push('workspace/AGENTS.md', 'workspace/CLAUDE.md', 'workspace/QWEN.md', 'qwen-extension/QWEN.md');
  for (const f of files) assert.doesNotMatch(flat(read(f)), restated, f);
});

test('the head prompt embeds the READ template once (trader-process is core) and still prints the class once', () => {
  const H = require('../../scripts/lib/head-prompt');
  const head = flat(H.headPrompt(H.headPlan(ROOT, 'index')));
  assert.strictEqual(head.split('READ: Structure: <4h, 1h').length, 2, 'READ template, once');
  assert.strictEqual(head.split('Write the class the `Market state` line prints after `class`').length, 2, 'class sentence, once');
});
