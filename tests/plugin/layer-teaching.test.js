'use strict';

// The layer mapping the skills teach (feat/bias-bg, the owner's chain: chain.js), held so a later edit can't bring a
// contradiction back: the bias (4h + 1h) sets the side, never counter; the flow at a marked level is the read and the
// earliest price evidence its way is the entry (feat/flow-first, the owner 2026-12-14), with no 15m or 3m turn, break or
// confirmation to wait for; the 3m gives no level or target (its swings are for the
// stop only); the stop is compose's; the trail exits. A phrasing that teaches the opposite fails here, in any core skill.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const flat = t => t.replace(/\s+/g, ' ');
const read = s => flat(fs.readFileSync(path.join(ROOT, 'skills', s, 'SKILL.md'), 'utf8'));

// The core skills of the chain, each with the layer it teaches.
const LAYERS = {
  'htf-to-ltf': 'bias, setup, entry timing',
  'top-down-entry': 'bias, setup, entry timing, stop, exit',
  'multi-timeframe-analysis': 'bias',
  'bos-vs-choch': 'setup (structure)',
  cisd: 'setup',
  rejection: 'setup',
  breakout: 'setup',
  compression: 'setup',
  'candle-reading': 'setup candle, entry timing',
  'confluence-counting': 'the count',
  'take-profit': 'exit',
  'trade-lifecycle': 'every layer (the compose steps)',
};

// Phrasings that contradict the chain or never counter, each with what it would teach.
const FORBIDDEN = [
  [/wait (?:for|on) (?:a |the )?(?:3m|trigger timeframe|trigger)\b(?! to)[^.]*?(?:turn|shift|break|bos|choch|confirm)/i, 'a 3m turn to wait for'],
  [/(?:turns?|turned) back with the bias \(a shift, a reclaim\)/i, 'the old wait for the trigger timeframe'],
  [/3m (?:choch|bos)[^.;]*?(?:times the entry|ends the pullback|pullback ended|the pullback ends)/i, 'a 3m break as the setup or the entry'],
  [/a lower-timeframe choch back the htf way/i, 'a lower-timeframe CHoCH as the entry'],
  [/confirmed on 3m or 5m/i, 'a 3m/5m confirmation required'],
  [/target (?:the )?(?:next )?3m\b|3m swing (?:high|low)s? (?:is|are|as) (?:a )?(?:level|target)/i, 'a 3m level or target'],
  [/choch tier|\bD2\b|only as a reversal|reversal strategy may fade|fade it only at/i, 'a counter-trend exception'],
  [/target the first real level|aim for the next swing/i, 'a fixed level target in place of the trail'],
  [/only `?mtf: reversal`? strategies may fade/i, 'a reversal style exempt from the trend rule'],
  [/fade (?:extremes|VAH\/VAL)/i, 'fading a range\'s edges against the side rule'],
  [/small targets/i, 'a fixed small target in place of the trail'],
  // The setup is the entry (the CONF3M study): no confirming 3m close, read or trigger is required before entering.
  [/(?:needs?|requires?|wait(?:s|ing)? for) (?:a |the )?(?:3m |trigger )?(?:trigger|confirming|confirmation) (?:close|read|candle|bar)|no 3m trigger (?:has )?closed yet|entry read (?:is )?not in yet/i, 'a 3m confirming close required before entry'],
];

/** The forbidden phrasings a text holds: [what it teaches, the match]. */
const contradictions = text => FORBIDDEN.map(([re, what]) => [what, (re.exec(text) || [])[0]]).filter(([, m]) => m);

test('layer teaching: no core skill teaches a contradiction of the chain or of never counter', () => {
  for (const s of Object.keys(LAYERS)) assert.deepStrictEqual(contradictions(read(s)), [], s);
});

test('layer teaching: nor any other skill, agent, always-on rule or shipped strategy', () => {
  const docs = [
    ...fs.readdirSync(path.join(ROOT, 'skills')).map(s => `skills/${s}/SKILL.md`),
    ...fs.readdirSync(path.join(ROOT, 'agents')).filter(f => f.endsWith('.md')).map(f => `agents/${f}`),
    ...fs.readdirSync(path.join(ROOT, 'rules', 'trading')).filter(f => f.endsWith('.md')).map(f => `rules/trading/${f}`),
    ...fs.readdirSync(path.join(ROOT, 'strategies')).map(s => `strategies/${s}/STRATEGY.md`),
  ].filter(f => fs.existsSync(path.join(ROOT, f)));
  assert.ok(docs.length > 60, `${docs.length} documents`);
  for (const f of docs) assert.deepStrictEqual(contradictions(flat(fs.readFileSync(path.join(ROOT, f), 'utf8'))), [], f);
});

test('layer teaching: the guard catches each contradiction (each phrasing fails a skill it is put in)', () => {
  const base = read('htf-to-ltf');
  for (const bad of [
    'A rules strategy: wait for the trigger timeframe to turn back with the bias (a shift, a reclaim).',
    'm3 CHoCH up: the 3m choch up ends the pullback.',
    'A 15m rejection confirmed on 3m or 5m is strongest.',
    'Target the next 3m swing high.',
    'A composed entry against the trend needs the CHoCH tier.',
    'Target the first real level at 2:1.',
    'Only `mtf: reversal` strategies may fade it.',
    'Rotation day; fade extremes, small targets.',
    'Inside value: fade VAH/VAL toward the POC.',
    'The 15m setup needs a 3m confirming close before entry.',
    'Pass: no 3m trigger closed yet.',
  ]) assert.notDeepStrictEqual(contradictions(`${base} ${bad}`), [], bad);
});

test('layer teaching: the head trader\'s skills say each layer the one way', () => {
  const { CORE } = require('../../scripts/lib/head-prompt');
  const head = CORE.map(read).join(' ');
  for (const [phrase, layer] of [
    ['The bias (4h + 1h) sets the side', 'bias'],
    ['never counter', 'bias'],
    ['the flow at a marked level is the read', 'setup'],
    ['never a later BOS, CHoCH or CISD', 'entry timing'],
    ['no further structure close to wait for', 'entry timing'],
    ['compose places it one tick beyond the level your stop read names', 'stop'],
    ['the 2R mark that arms the trail, not the exit', 'exit'],
    ['In a prop attempt nothing halves', 'size'],
  ]) assert.ok(head.includes(phrase), `${layer}: ${phrase}`);
  for (const s of Object.keys(LAYERS)) assert.ok(fs.existsSync(path.join(ROOT, 'skills', s, 'SKILL.md')), s);
});

// The speed rule (feat/flow-first, the owner 2026-12-14: "some price action concepts are after the fact so could be slow"):
// the entry is the earliest price evidence the flow's way at the level, never a wait for a 15m or 3m BOS, CHoCH or CISD.
// Its home is trader-process step 6 (and flow-reading step 7, where the read lives); every other home of the entry timing
// points to it, so no prompt holds the old waits (the CONF3M "no 3m turn" and the Pullback "first 3m BOS or CISD").
test('layer teaching: every home of the entry timing points to the speed rule (trader-process step 6), none to a 3m BOS or CISD', () => {
  const homes = [
    ['skills/trader-process/SKILL.md', /\*\*Entry\.\*\* The earliest price evidence the signal's way \(`flow-reading` step 7\) → `compose_check` now; never a later BOS, CHoCH or CISD\./],
    ['skills/flow-reading/SKILL.md', /on the earliest price evidence its way\*\*: price leaving the level[^.]*never a wait for a BOS, CHoCH or CISD/],
    ['skills/htf-to-ltf/SKILL.md', /the entry is the flow signal at the marked level with the earliest price evidence: no further structure close to wait for\. No 3m BOS, CISD or turn either \(`trader-process` step 6; waiting cost R\)/],
    ['skills/rejection/SKILL.md', /\*\*6 Entry\*\*: `trader-process` step 6/],
    ['skills/breakout/SKILL.md', /\*\*6 Entry\*\*: `trader-process` step 6/],
    ['skills/top-down-entry/SKILL.md', /\*\*Entry: the earliest price evidence\.\*\* The flow's way \(`trader-process` step 6\)/],
    ['skills/trade-lifecycle/SKILL.md', /optional\. The 15m read is narrative context and, until the entry-check code change, compose_check's precondition in a prop attempt; it never triggers the entry\. Once it is true, the entry is the flow signal at the marked level with the earliest price evidence: no further structure close to wait for \(`flow-reading` step 7\)\./],
    ['skills/confluence-counting/SKILL.md', /→ call `compose_check`\. Its timing: `trader-process` step 6\./],
    ['rules/trading/decision.md', /→ call `compose_check` \(`trader-process` step 6; never wait for a BOS, CHoCH or CISD\)\./],
    ['skills/cisd/SKILL.md', /ends it; the entry: the flow there and the earliest price evidence \(`trader-process`\)/],
    ['skills/multi-timeframe-analysis/SKILL.md', /a pullback: the flow at its level, then the earliest price evidence \(`trader-process`\)/],
    ['skills/pullback-vs-reversal/SKILL.md', /\*\*Entry\*\*: `trader-process` step 6: the flow signal at the level, then the earliest price evidence its way/],
  ];
  for (const [file, re] of homes) assert.match(flat(fs.readFileSync(path.join(ROOT, file), 'utf8')), re, file);
  // No home keeps the old waits: the Pullback entry on a 3m BOS or CISD, or the scope that sent it there.
  for (const [file] of homes) assert.doesNotMatch(flat(fs.readFileSync(path.join(ROOT, file), 'utf8')), /the first 3m BOS or (?:3m )?CISD|unless a `Pullback` line (?:is printed|prints)|watch for the BOS or CISD/, file);
  assert.match(read('pullback-vs-reversal'), /Start from the `Pullback` line \(steps 6-7 outlive it\)\./);
  // The always-on rule reaches every harness: the generated workspace instructions carry it.
  assert.match(flat(fs.readFileSync(path.join(ROOT, 'workspace', 'AGENTS.md'), 'utf8')), /never wait for a BOS, CHoCH or CISD/);
});

// The 15m turn is narrative (the pullback ended), one definition in pullback-vs-reversal, with "strong" on the CISD
// (compose_check counts only a live strong one); trade-session's chain names it as compose's read; a late break is no entry.
test('layer teaching: the 15m turn is narrative and compose\'s read, stated with "strong" where it is defined; a late break is no entry', () => {
  assert.ok(read('pullback-vs-reversal').includes("4. **The 15m turn** (narrative: the pullback ended): a live strong 15m CISD, a 15m BOS, a 15m CHoCH back or a 15m reaction at the level, the side's way"), 'pullback-vs-reversal: the 15m turn');
  assert.ok(read('trade-session').includes("compose's 15m read (a live strong 15m CISD, BOS, CHoCH back or reaction at the level; a weak CISD is none)"), 'trade-session: the chain');
  assert.ok(read('trade-session').includes("The 15m turn and 3m breaks are narrative, never a wait: the entry is `trader-process` step 6's."), 'trade-session: no wait');
  assert.ok(read('htf-to-ltf').includes('A 15m break far past value (RTH VWAP or EMA20 beyond about ±0.5): late, not an entry.'), 'htf-to-ltf: late');
  assert.ok(read('pullback-vs-reversal').includes('Far past the level, no retest: late, not an entry'), 'pullback-vs-reversal: late');
  for (const s of ['pullback-vs-reversal', 'htf-to-ltf', 'trade-session']) assert.doesNotMatch(read(s), /a live 15m CISD|a CISD strong or weak/, `${s}: no CISD turn without "strong"`);
  // README's Setup row (merged from #407, updated here): the flow signal at a marked level is the setup; the 15m turn is
  // narrative and compose's 15m read, with "strong" on the CISD.
  const readme = flat(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'));
  assert.ok(readme.includes("| Setup | A flow signal the side's way at a marked level (`flow-reading`). The 15m pullback turning (a live strong 15m CISD, a 15m BOS, a 15m CHoCH back, or a 15m reaction at the level): The 15m read is narrative context and, until the entry-check code change, compose_check's precondition in a prop attempt; it never triggers the entry. Once it is true, the entry is the flow signal at the marked level with the earliest price evidence: no further structure close to wait for. |"), 'README: the Setup row');
  assert.doesNotMatch(readme, /one vote|never decisive on its own|the default entry is a confirming 3m close/, 'README: no old-order sentence');
  assert.match(read('pullback-vs-reversal'), /5\. A 3m CHoCH back the side's way: the 3m counter-move ended \(narrative\)\./);
});

// A CISD's strength (the owner: "cisd with last candle being engulfing is strong") is its displacement, never a pattern
// name, so candle-reading's "a name adds no strength" and the CISD read say the same thing in all three homes.
test('layer teaching: a strong CISD (an engulfing confirming candle included) is displacement strength, not a pattern name, in candle-reading, cisd and pullback-vs-reversal', () => {
  assert.match(read('pullback-vs-reversal'), /the CISD line's `strong` is its displacement's strength, not a pattern name/);
  assert.match(read('candle-reading'), /a CISD's `strong` is the CISD's own strength rule \(`cisd`\), not a name\./);
  assert.match(read('cisd'), /an engulfing ranks with other strong ones/);
});
