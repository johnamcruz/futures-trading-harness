'use strict';

// The broker-bar-fields skill: one job (what the briefing prints for any field the broker adds to its bars), generic (it gives no
// field a meaning: that is the broker's), no order-flow knowledge (flow-reading holds it all, feat/order-flow-skill); the lines it names
// are the briefing's; it is looked up from the volume analyst's index, never embedded.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseFrontmatter } = require('../../scripts/lib/frontmatter');
const { loadRoles } = require('../../scripts/lib/role-skills');
const { brokerFieldsText, brokerFieldWordsText, brokerFieldsAt, describedAt } = require('../../scripts/lib/trading/broker-fields');

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = t => t.replace(/\s+/g, ' ');
const SKILL = 'skills/broker-bar-fields/SKILL.md';

test('broker-bar-fields: the sections in order, small, no meaning of its own, no order-flow knowledge', () => {
  const text = read(SKILL);
  const { data } = parseFrontmatter(text);
  assert.strictEqual(data.name, 'broker-bar-fields');
  assert.match(data.description, /^Use when /);
  const at = ['## When to Use', '## How It Works', '## Examples'].map(h => text.indexOf(`\n${h}\n`));
  assert.ok(at.every(i => i > 0) && at[0] < at[1] && at[1] < at[2]);
  const f = flat(text);
  for (const pin of [
    'The broker computes them; the harness passes them through untouched and gives them no meaning.',
    'The harness states no meaning and neither does this skill.',
    'Never guess a meaning from a name, and never work one out from OHLCV.',
    'A field with no meaning printed is `unknown`.',
    '`all N described fields unknown (<why>)`: every field on every bar, one shared why;',
    '`Broker bar fields as the broker describes them`',
    'Reading the values that say who traded aggressively: `flow-reading`.',
  ]) assert.ok(f.includes(pin), pin);
  assert.doesNotMatch(text, /`(?!m3\.)[a-z]+\.[A-Za-z0-9.]+`/);
  assert.doesNotMatch(text, /delta|buyers|sellers|vote|veto|absorption|swing/i);
});

test('broker-bar-fields: the lines it names are the briefing\'s', () => {
  const line = brokerFieldsText({ paths: ['x.a'], bars: [{ t: '1', fields: { x: { a: 1 } } }, { t: '2', fields: null }, { t: '3', fields: { x: { a: 2 } } }] });
  assert.strictEqual(line, '- Broker bar fields (last 3 bars, oldest first): x.a 1/unknown (no fields on this bar)/2.');
  const f = { paths: ['x.a'], bars: [{ t: '1', fields: { x: { a: 5 } } }], shown: [{ path: 'x.a', per: 'v', meaning: 'the broker\'s words', values: [0.25] }] };
  assert.ok(brokerFieldsText(f).startsWith('- Broker bar fields as the broker describes them ') && !brokerFieldsText(f).includes('the broker\'s words)'));
  assert.strictEqual(brokerFieldWordsText(f), '- The broker\'s words for those fields: x.a per v (the broker\'s words).');
  assert.ok(read(SKILL).includes('`Broker bar fields as\nthe broker describes them`') || flat(read(SKILL)).includes('`Broker bar fields as the broker describes them`'));
});

test('broker-bar-fields: reached by its AGENTS.md index line; on the volume analyst\'s index only, never embedded in a role', () => {
  assert.match(read('workspace/AGENTS.md'), /^- `broker-bar-fields` \(skills\/broker-bar-fields\/SKILL\.md\): Use when /m);
  for (const r of loadRoles(ROOT)) {
    assert.ok(!r.skills.includes('broker-bar-fields'), `${r.name}: never in the embedded list`);
    assert.strictEqual(r.index.includes('broker-bar-fields'), r.name === 'volume-liquidity-analyst', r.name);
  }
});

test('the context reads: the 80% rule at its measured 45% on 30m closes, nodes not shown on NQ, the moving session profile, flow may back the bias and never set it, first touch or a later one', () => {
  const vp = flat(read('skills/vwap-volume-profile/SKILL.md'));
  assert.ok(vp.includes('two 30m closes (a 15m close at :00 or :30) → rotation toward the far side: reached in 45% of NQ cases, not 80% (3m closes unmeasured; context, never a forecast)'));
  assert.doesNotMatch(vp, /far side is likely/);
  assert.ok(vp.includes('not shown on NQ (an LVN was touched no more often than a copy of it shifted away): judge a node by the reaction there'));
  assert.ok(vp.includes('moves as it builds: weigh it below the fixed prior-day levels. Its POC, VAH and VAL have `Level` lines: the read is the flow there (`flow-reading`).'));
  assert.ok(flat(read('skills/daily-bias/SKILL.md')).includes('Flow (`flow-reading`) may back bias, never set it.'));
  assert.ok(flat(read('skills/levels-and-reactions/SKILL.md')).includes('A level may be a first touch or a later one: say which, from the candles shown; else `unknown`.'));
});

test('the flow read at a zone starts at flow-reading, pointed to; one phrase for the vote lives in confluence-counting only', () => {
  // The owner (2026-12-14): flow-reading is the hub every flow read starts at; the setups point to it.
  assert.ok(flat(read('skills/absorption/SKILL.md')).includes('**Evidence**: flagged from minute bars it was rare and uninformative (outside research, NQ 2021-25): never confirms alone.'));
  assert.ok(flat(read('skills/cisd/SKILL.md')).includes('the 15m CISD is the confirmation). A candle closing back the CISD\'s way in it (`candle-reading`) or flow there (`flow-reading`) counts too.'));
  assert.ok(flat(read('skills/fib-retracement/SKILL.md')).includes('or, with the setup, the flow read there (`flow-reading`).'));
  assert.ok(flat(read('skills/confluence-counting/SKILL.md')).includes("the flow signal's strength (`flow-reading`; the signal itself is filter 3)"));
  for (const f of ['skills/market-snapshot/SKILL.md', 'skills/timeframe-sources/SKILL.md']) assert.doesNotMatch(flat(read(f)), /for the flow strategies/, f);
});

test('broker-bar-fields: its examples are the briefing\'s own output (unknown forms, the Level line\'s shared head), so the two never drift', () => {
  const f = flat(read(SKILL));
  const docs = { 'a.b': { meaning: 'one' }, 'a.c': { meaning: 'two' } };
  const bar = (i, a) => ({ t: new Date(Date.parse('2026-04-27T13:30:00Z') + i * 180000).toISOString(), o: 1, h: 2, l: 0, c: 1, v: 1, a });
  const bars = [bar(0, { b: 0.5, c: null }), bar(1, { b: null, c: null }), bar(2, { b: null, c: null })];
  const line = brokerFieldsText(brokerFieldsAt(bars, 2, { docs }));
  const values = line.slice(line.indexOf('): ') + 3, -1);
  assert.strictEqual(values, 'a.b 0.5/unknown (null)/unknown (null); a.c unknown (null)');
  assert.ok(f.includes(values), `the skill's example is the line's: ${values}`);
  const level = describedAt(bars, 0, docs);
  assert.strictEqual(level, 'a.{b 0.5; unknown (null): c}');
  assert.ok(f.includes(level), `the skill's Level example is describedAt's: ${level}`);
  assert.ok(f.includes('`unknown (<why>)`') && !/\(`null`: that bar had no value\)/.test(f), 'teaches unknown, not null');
  // The other forms the line prints, each taught in the words the code prints.
  const { seriesText, unknownOf } = require('../../scripts/lib/trading/broker-fields');
  const many = `a.b ${seriesText([unknownOf('null'), unknownOf('null'), unknownOf('null'), 0.5])}`;
  assert.strictEqual(many, 'a.b [unknown = null]: unknown/unknown/unknown/0.5');
  assert.ok(f.includes(many), many);
  assert.ok(f.includes('`[unknown = <why>]:`'));
  const none = brokerFieldsText(brokerFieldsAt([bar(0), bar(1), bar(2)].map(({ a: _a, ...x }) => x), 2, { docs }));
  assert.match(none, /: all 2 described fields unknown \(no fields on this bar\)\.$/);
  assert.ok(f.includes('`all N described fields unknown (<why>)`'));
  const dropped = brokerFieldsText(brokerFieldsAt([bar(0)].map(({ a: _a, ...x }) => x), 0, { last: 1, leftOut: ['a.b: over the 16 fields printed'] }));
  assert.match(dropped, /: none on these bars; not shown \(1\): a\.b/);
  assert.ok(f.includes('`none on these bars`'));
});
