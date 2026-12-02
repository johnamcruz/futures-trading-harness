'use strict';

// The one order-flow skill (owner-approved 2026-12-02, feat/order-flow-skill): flow-reading holds ALL order-flow knowledge;
// every other skill, agent or rule only references it and states its own decision. One pin per clause (mutation-checked:
// removing or flipping a clause fails its pin). Teaching only: no gate, rulebook, stop, trail, sizing or entry code reads it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseFrontmatter } = require('../../scripts/lib/frontmatter');
const { loadRoles } = require('../../scripts/lib/role-skills');
const { brokerFieldsText, brokerFieldWordsText } = require('../../scripts/lib/trading/broker-fields');

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = t => t.replace(/\s+/g, ' ');
const SKILL = flat(read('skills/flow-reading/SKILL.md'));
const AGENT = flat(read('agents/volume-liquidity-analyst.md'));
const COUNT = flat(read('skills/confluence-counting/SKILL.md'));
const SESSION = flat(read('skills/trade-session/SKILL.md'));
const ABSORB = flat(read('skills/absorption/SKILL.md'));
const BBF = flat(read('skills/broker-bar-fields/SKILL.md'));

const has = (text, pin) => assert.ok(text.includes(pin), `missing: ${pin}`);

test('flow-reading: frontmatter, title, sections in order, size, no broker field path, present tense', () => {
  const text = read('skills/flow-reading/SKILL.md');
  const { data, body } = parseFrontmatter(text);
  assert.strictEqual(data.name, 'flow-reading');
  assert.ok(data.description.length <= 160, String(data.description.length));
  // The description appears in catalogs outside the guard's carve-out: it names none of the guarded terms.
  assert.doesNotMatch(data.description, /order[ -]?flow|\bofi\b|footprint|imbalance|aggressor|cum(?:ulative)?[\s-]?delta/i);
  has(body, '# Order Flow Reading');
  const at = ['## When to Use', '## How It Works', '## Examples'].map(h => text.indexOf(`\n${h}\n`));
  assert.ok(at.every(i => i > 0) && at[0] < at[1] && at[1] < at[2]);
  assert.ok(Buffer.byteLength(body) <= 8600, `${Buffer.byteLength(body)} bytes`);
  assert.doesNotMatch(text, /`(?!m3\.)[a-z]+\.[A-Za-z0-9.]+`/, 'no broker field path');
  assert.doesNotMatch(text, /\b(?:will|going to|likely to)\b/i, 'present tense: reads, never predictions');
});

test('flow-reading: the owner\'s seven measurements, each with its meaning, limit and relation to price', () => {
  for (const pin of [
    '**Trade delta** (per bar)', 'One bar, not a trend; each trade\'s side is inferred by a rule the broker states.',
    '**Cumulative delta** (the running sum of the bars\' nets since a stated start', 'Compare it only within one session, never across a restart or a null.',
    '**Trade OFI** (net over total traded, one bar, -1 to 1)', 'size-free, so a few trades can swing it',
    '**Quote OFI**', 'quotes, not trades; orders can be placed and pulled (spoofed)', 'not validated against live. With price: a hint only; it counts when the trade measures agree.',
    '**Footprint data** (per-price summary of the bar)', 'stacked runs', 'a tick across by the multiple the words state', 'Per bar; short runs are noise.',
    '**Large buy/sell prints**', 'served as raw volumes, shown as a share of the bar\'s volume', 'The threshold is arbitrary and big orders are split, so a low share proves nothing.',
    '**Book imbalance**: not provided (the book is not a verified reconstruction): always `unknown`.',
    '**Completeness**: when the bar\'s flag says it is incomplete, its flow values are null and say nothing.',
  ]) has(SKILL, pin);
  assert.strictEqual((SKILL.match(/With price:/g) || []).length, 6, 'each provided measurement says how it relates to price');
});

test('flow-reading: the cumulative values (regular session in regular hours, the session one only when printed, never assumed)', () => {
  for (const pin of [
    'In regular hours read the regular-session value; read the session one only when it is printed',
    'as it stays null for whole sessions when an unsided print sits in its sum: never assume it.',
  ]) has(SKILL, pin);
});

test('flow-reading: how the briefing carries the values, and what is unknown', () => {
  for (const pin of [
    '**Only what the briefing describes exists.** A measurement that is not printed, has no words, or is null is `unknown`, said plainly, never assumed, never worked out from OHLCV, never guessed from a name.',
    '- the `Broker bar fields` line: the last 3 bars, oldest first;',
    '- a `Level` line: the values on the bar its state names, and, when the latest closed bar is at or through the level, on "this bar" (the entry candle',
    '- the `Session path` line: the first described values at each quarter hour since the session start (the bar closing on it, labelled by its open time in ET), then the latest closed bar apart.',
    '- the `Swings` line: the values on each swing\'s own bar, this session\'s joined by `->`, `|` marking the session start; the latest bar stands apart and is not a swing.',
  ]) has(SKILL, pin);
});

test('flow-reading: who is aggressive now, and the reading order', () => {
  for (const pin of [
    '**Who is aggressive now**: buyers, sellers, or no read (near neutral, unknown, or the bars disagree)',
    'bars with a clear one-sided reading closed that way 93%, near-neutral ones 66%; the next bar followed 49%): never a forecast.',
    'state the side, not which; it never delays a valid setup.',
    'at a level, never mid-range (mid-range, away from a mapped level, or in the day\'s balance: no flow read, nothing to confirm)',
    '1. **The session**: the running value\'s sign and slope say which side has pushed since its start.', 'Context for the day.',
    'The `Session path` line is its path a quarter hour apart: rising when above its value two quarter hours earlier (falling: below).',
    '2. **Location, then timing**', 'a big candle on a small net is a move without aggression. Runs against you at the level are against the trade.',
    '3. **The swings line**: compare a running value only between swings of this session (null or a restart is no read)',
    'A higher high on a lower running value is a move that value does not back, a warning near highs; a lower low on a higher value, the same near lows.',
    '4. **The POC\'s states**', 'crossed-back or repeated crossings is balance, a chop context.',
  ]) has(SKILL, pin);
});

test('flow-reading: the five distinctions', () => {
  for (const pin of [
    '**Genuine buying pressure**: buyers aggressive, price makes progress', 'and structure holds', 'Selling pressure is the mirror.',
    '**Absorption**: aggression into a level with no progress (effort without result;', 'Confirmed when the next bar fails to progress or reacts back; alone it is no entry',
    '**Exhaustion**: aggression spikes then fades at an extension', 'a new extreme the running value or the bar\'s net does not back',
    '**Failed breakout**: price trades through a level, the aggression with the break fades or flips, and price closes back inside', 'A failed breakdown is the mirror.',
    '**Aggression with no price movement**: absorption or a hidden opposite order. Wait for the reaction; it gives no direction by itself.',
  ]) has(SKILL, pin);
});

test('flow-reading: the rules (no automatic direction, confirmation, conflicts, never a trigger, one vote pointer, evidence)', () => {
  for (const pin of [
    'Order flow is a read: context for the count, never a setup and never an entry trigger. Its vote is one participation vote (`confluence-counting`).',
    'Positive delta is not automatically bullish, nor negative delta bearish',
    'No flow reading is a conclusion until price behaviour and structure agree.',
    'Conflict: price and structure outweigh flow.', 'it never overrules a decisive against and never starts a trade',
    'Present tense: what the bars show, never what comes next.',
    '**Evidence**: as a mechanical confirmer it was not shown to work (26 months); a model reading a stated meaning is untested; a context read, never an edge.',
  ]) has(SKILL, pin);
});

test('flow-reading: the examples are tick-correct MNQ reads', () => {
  has(SKILL, 'low 21480.00 tested; the bar\'s net -420 (sellers), closes 21481.25, up 5 ticks'); // 1.25 pts = 5 ticks of 0.25
  has(SKILL, 'price 21510.50, 2 ticks over the 21510.00 high'); // 0.50 pts = 2 ticks
  has(SKILL, 'Book imbalance: not provided.');
});

test('the lines the skill names are the briefing\'s own', () => {
  const f = { paths: ['x.a'], bars: [{ t: '1', fields: { x: { a: 5 } } }], shown: [{ path: 'x.a', per: 'v', meaning: 'the broker\'s words', values: [0.25] }] };
  assert.ok(brokerFieldsText(f).startsWith('- Broker bar fields as the broker describes them '));
  assert.ok(brokerFieldWordsText(f).startsWith('- The broker\'s words for those fields:'));
  const lines = flat(`${read('scripts/lib/trading/swing-fields.js')} ${read('scripts/lib/trading/level-states.js')}`);
  has(lines, '- Swings and the broker\'s values on their own bars');
  has(lines, 'this bar (');
  has(flat(read('scripts/lib/trading/session-path.js')), '- Session path (the bar closing on each');
  assert.ok(read('skills/flow-reading/SKILL.md').includes('`Swings` line') && read('skills/flow-reading/SKILL.md').includes('"this bar"'));
});

test('volume analyst: the skill is embedded, the step only references it, the Flow line is neutral', () => {
  const role = loadRoles(ROOT).find(r => r.name === 'volume-liquidity-analyst');
  assert.ok(role.skills.includes('flow-reading') && !role.index.includes('flow-reading'));
  has(AGENT, '`bar-briefing`, `flow-reading`, `levels-and-reactions`');
  for (const pin of [
    '7. Flow (the `flow-reading` skill): read the briefing\'s flow values with it and report what they show: each provided measurement\'s value, bar and time, and its read against price and structure (the skill\'s categories).',
    'A measurement the briefing does not describe, or leaves null, is `not provided`. Reads, never advice or a trigger.',
    '## Output (keep it under 315 words)',
    'Flow: <per measurement shown: value, bar, its read against price and structure; not provided: <list>>',
  ]) has(AGENT, pin);
  assert.ok(AGENT.indexOf('Value: prior POC') < AGENT.indexOf('Flow: <per') && AGENT.indexOf('Flow: <per') < AGENT.indexOf('Reads for <the trend'));
  // The analyst states no flow knowledge of its own.
  const step = AGENT.slice(AGENT.indexOf('7. Flow'), AGENT.indexOf('## Output'));
  assert.doesNotMatch(step, /delta|bullish|bearish|absorption|exhaustion|OFI|stacked/i);
});

test('volume analyst: the output stays within its measured word budget with a full flow line', () => {
  const text = read('agents/volume-liquidity-analyst.md');
  const at = text.indexOf('```text', text.indexOf('## Output'));
  const words = text.slice(at, text.indexOf('```\n', at + 8)).split(/\s+/).filter(Boolean).length;
  // 250 before the Flow line + 65 for a worst-case Flow line (six measurements with value, bar and read, and the not-provided list) = 315.
  assert.ok(words <= 315 - 150, `the template is ${words} words, leaving 150 for the numbers`);
});

test('head trader: the plan entry says how flow supports or contradicts the trade, by reference; the rules stay in the skill', () => {
  for (const pin of [
    '**Flow in the decision** (`flow-reading`): the plan entry says how the volume analyst\'s `Flow:` line supports or contradicts the proposed trade, in the skill\'s categories',
    '(the value, its bar, what it says, against price and structure). It is one participation vote (`confluence-counting`).',
    'A measurement not provided or unreliable is `unknown`, said in the plan entry.',
  ]) has(SESSION, pin);
  has(COUNT, '| participation | volume, absorption, flow values at a level (`flow-reading`): one participation vote, never decisive; thin is neutral |');
  // The vote rule is stated once, in confluence-counting; no other skill restates it.
  for (const [name, text] of [['flow-reading', SKILL], ['absorption', ABSORB], ['broker-bar-fields', BBF], ['trade-session', SESSION]]) assert.doesNotMatch(text, /never decisive/, name);
});

test('SRP: absorption holds the volume read only, broker-bar-fields only the generic mechanism, neither states flow knowledge', () => {
  has(ABSORB, 'Who traded, and how aggressive, is `flow-reading`; from bars alone absorption is a guess at who traded, never a measurement.');
  assert.doesNotMatch(ABSORB, /delta|aggressive now|93%|Reading order|stacked|running/i);
  has(BBF, 'The harness states no meaning and neither does this skill.');
  has(BBF, 'Reading the values that say who traded aggressively: `flow-reading`.');
  assert.doesNotMatch(BBF, /delta|buyers|sellers|vote|veto|absorption|reading order|swing/i);
  assert.match(read('workspace/AGENTS.md'), /^- `flow-reading` \(skills\/flow-reading\/SKILL\.md\): Use when /m);
});
