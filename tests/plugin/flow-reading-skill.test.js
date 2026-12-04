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
  assert.ok(Buffer.byteLength(body) <= 11329, `${Buffer.byteLength(body)} bytes`); // raised 11100 -> 11329 (fix/flow-reading-gallery: the failed-breakout line, the progress test and the stacked cut, +273 measured on the base's 11056; owner: raise a cap when it improves context)
  assert.doesNotMatch(text, /`(?!m3\.)[a-z]+\.[A-Za-z0-9.]+`/, 'no broker field path');
  assert.doesNotMatch(text, /\b(?:will|going to|likely to)\b/i, 'present tense: reads, never predictions');
});

test('flow-reading: the seven measurements, each with its meaning, limit and relation to price', () => {
  for (const pin of [
    '**Trade delta** (per bar)', 'One bar, not a trend. With price:',
    '**Cumulative delta** (the running sum of the bars\' nets since a stated start', 'Compare it only within one session, never across a restart or a null.',
    '**Trade OFI** (net over total traded, one bar)', 'size-free, so a few trades can swing it',
    '**Quote OFI**', 'quotes, not trades; orders can be placed and pulled (spoofed)', 'With price: a hint only; it counts when the trade measures agree.',
    '**Footprint data** (per-price summary of the bar)', 'stacked runs', '(per the broker\'s words, the ask against the bid one tick below) by the multiple the words state',
    'The field gives the run\'s length in price levels: 3 or more in a row is stacked', 'Per bar; short runs are noise.',
    'the zone they cover is a level to watch, confirmed only by price (a hint, never a trigger)',
    'The zone\'s prices are not described, so they are in the bar JSON only; the briefing lines carry no per-price cells and no zero print (0 on one side of a level): never claim one.',
    '**Large buy/sell prints**: shown as a share of the bar\'s volume (the words give the print size).', 'The threshold is arbitrary and big orders are split, so a low share proves nothing.',
    '**Book imbalance**: `unknown` unless the broker\'s words describe it; a value in a bar\'s JSON without words stays `unknown`.',
    '**Completeness**: when the bar\'s flag says it is incomplete, its flow values are null and say nothing.',
  ]) has(SKILL, pin);
  assert.strictEqual((SKILL.match(/With price:/g) || []).length, 6, 'each provided measurement says how it relates to price');
});

test('flow-reading: broker neutrality: the meaning is the broker\'s words; no one server\'s convention or replay caveat is stated', () => {
  has(SKILL, 'The meaning of each value is the broker\'s words; this skill teaches how to read what they describe against price.');
  assert.doesNotMatch(SKILL, /\b3x\b|300%|not validated|verified reconstruction|inferred by a rule|unsided|17:00|08:30|replay/i);
  for (const pin of [
    'In regular hours read the regular-session value; read the session one only when it is printed; per the broker\'s words it can be null, for whole sessions too: never assume it.',
  ]) has(SKILL, pin);
});

test('flow-reading: how the briefing carries the values (the Session path shows the last eight quarter hours when long), and what is unknown', () => {
  for (const pin of [
    '**Only what the briefing describes exists.** A measurement that is not printed, has no words, or is null is `unknown`, said plainly, never assumed, never worked out from OHLCV, never guessed from a name.',
    '- the `Broker bar fields` line: the last 3 bars, oldest first;',
    '- a `Level` line: the values on the bar its state names (only while that bar is recent; an older one prints none), and, when the latest closed bar is at the level or within reach of it, on "this bar" (the entry candle, with how it met the level: reached it, or N ticks short);',
    '- the `Swings` line: the values on each swing\'s own bar, this session\'s joined by `->`, `|` marking the session start; the latest bar stands apart and is not a swing;',
    '- the `Session path` line: the first described values at each quarter hour of this session (the last eight when it is longer; the bar closing on it, labelled by its open time in ET), then the latest closed bar apart.',
  ]) has(SKILL, pin);
});

test('flow-reading: who is aggressive now, and the reading order (a read, never a trigger or a veto)', () => {
  for (const pin of [
    '**Who is aggressive now**: buyers, sellers, or no read (near neutral, unknown, or the bars disagree)',
    '(an earlier NQ 1m measurement, not re-checked here: bars with a clear one-sided reading closed that way 93%, near-neutral ones 66%; the next bar followed 49%): never a forecast.',
    'state the side, not which; it never delays a valid setup.',
    '**Reading order** (a read, never a trigger and never a veto, never moves a stop or sizes a trade on its own; positive delta is not automatically bullish, nor negative delta bearish), each step only where the words describe what it needs, at a level, never mid-range',
    'no flow read, nothing to confirm',
    '1. **The session**: the running value\'s sign and slope say which side has pushed since its start.',
    'rising when above its value two quarter hours earlier (falling: below). Context for the day.',
    '2. **Location, then timing**',
    'confirms the timing; a candle that moves away from the level on a small net confirms little, and one thin candle\'s net, even against the move, is one hint, never a reason to skip a valid setup (a close up on net selling is consistent with sellers absorbed: state the side, not which).',
    'A big candle on a small net is a move without aggression. Runs against you at the level weaken the confirmation.',
    '3. **The swings line**: compare a running value only between swings of this session (null or a restart is no read)',
    'A higher high on a lower running value is a move that value does not back, a warning near highs; a lower low on a higher value, the same near lows.',
    '4. **The POC\'s states**', 'crossed-back or repeated crossings is balance, a chop context.',
  ]) has(SKILL, pin);
});

test('flow-reading: the five distinctions', () => {
  for (const pin of [
    '**Genuine buying pressure**: buyers aggressive, price makes progress', 'and structure holds', 'Selling pressure is the mirror.',
    '**Absorption**: aggression into a level with no progress (effort without result;', 'Confirmed when the next bar fails to progress or reacts back; alone it does not make an entry',
    '**Exhaustion**: aggression spikes then fades at an extension', 'a new extreme the running value or the bar\'s net does not back',
    '**Failed breakout**: price trades through a level and closes back inside', 'A failed breakdown is the mirror.',
    '**Aggression with no price movement**: absorption or a hidden opposite order. The reaction decides; it gives no direction by itself.',
  ]) has(SKILL, pin);
});

test('flow-reading: the rules; a read, never a setup, a trigger, a veto, a stop or a size; the vote is confluence-counting\'s alone', () => {
  for (const pin of [
    'Order flow is a read: context for the count, never a setup and never an entry trigger. It never moves a stop and never sizes a trade on its own; its vote counts in `confluence-counting`.',
    'Positive delta is not automatically bullish, nor negative delta bearish',
    'No flow reading is a conclusion until price behaviour and structure agree.',
    'Conflict: price and structure outweigh flow. It confirms, weakens or is a note: never a veto, never a trigger.',
    'Present tense: what the bars show, never what comes next.',
    '**Evidence**: as a mechanical confirmer it was not shown to work (an earlier 26-month measurement, not re-checked here); a model reading a stated meaning is untested; a context read, never an edge.',
  ]) has(SKILL, pin);
  assert.doesNotMatch(SKILL, /are against the trade|is not the timing|supports an entry|is no entry:|strongest confirmation|tends to hold|participation vote|participation sign/);
  // The vote rule is stated once, in confluence-counting; the head's paragraph only points to it too.
  has(COUNT, 'one participation vote, never decisive');
  assert.doesNotMatch(SESSION, /one participation vote/);
});

test('flow-reading: the delta divergence and the flip, the composed procedure, and four tick-correct worked examples', () => {
  for (const pin of [
    'That is the delta divergence: price makes a lower low, the selling behind it does not. The flip: the net turning to the buyers after the divergence, at the level, with price confirming (the mirror at highs), is a confirming hint for the timing.',
    '**Putting it together** (one procedure; each step is the section named):',
    '1. Location first: a level from structure or the session profile (a swing, POC, VAH, VAL;',
    '2. What price did there, from the `Level` line\'s state word: accepted (the accepted states: closes beyond it, holding) or rejected (swept-reclaimed or crossed-back: traded beyond it, closed back inside).',
    '4. Classify with the distinctions above.',
    '5. The flip: a flow change after the divergence, at the level, confirmed by price and on the 4h and 1h bias side, is a confirming hint for the timing; flow alone never makes an entry.',
    '6. Conflicts: price and structure outweigh flow (the rules).',
    '7. Say plainly what is missing or unreliable: `unknown`.',
  ]) has(SKILL, pin);
  // Long: 21480.00 - 21478.50 = 1.50 pts = 6 ticks; 21482.25 - 21480.00 = 2.25 = 9 ticks. Short: 21551.75 - 21550.00 = 7 ticks; 21550.00 - 21548.50 = 6 ticks.
  // Take: 21502.50 - 21500.00 = 10 ticks. No trade: 21501.00 - 21500.00 = 4 ticks. The divergence examples compare the RUNNING value across swings (step 3), never per-bar nets.
  for (const pin of [
    'Price trades to 21478.50 (6 ticks below) and the running value there is 3350 against 2900 at the prior low 21480.25: a lower low on a higher value, the selling is not backed (divergence).',
    'closes 21482.25 (9 ticks back above VAL): the flip, at the level, price confirms.',
    'Price trades to 21551.75 (7 ticks above) and the running value there is 4100 against 4600 at the prior high 21550.25: a higher high on a lower value, the buying is not backed.',
    'closes 21548.50 (6 ticks back below): the flip.',
    'Take, flow thin: 4h and 1h up, a with-bias long setup at the session POC 21500.00; the bar closes 21502.50 (10 ticks above) on a net of -240: price rose against the selling, consistent with sellers absorbed. One thin candle is one neutral or weakening hint, not a veto: the setup stands.',
    'No trade from flow: 4h and 1h down; price at the prior POC 21500.00; a bar nets +520 and closes 21501.00 (4 ticks up) with a stacked buy run of 4: buyers are aggressive, but a long goes against the bias and a short has no setup. Flow changes neither the side nor the decision.',
    'book imbalance and any zero print: unknown.',
  ]) has(SKILL, pin);
});

test('the head trader gets the skill\'s reading order with the no-trigger, no-veto line and the positive-delta rule in the text a cycle embeds', () => {
  const SS = require('../../scripts/lib/situational-skills');
  const section = flat(SS.sectionOf(ROOT, SS.SECTIONS.flow));
  for (const pin of ['**Reading order** (a read, never a trigger and never a veto, never moves a stop or sizes a trade on its own; positive delta is not automatically bullish, nor negative delta bearish)', '3. **The swings line**', 'is a confirming hint for the timing.']) has(section, pin);
  assert.ok(Buffer.byteLength(section) <= 2300, `${Buffer.byteLength(section)} bytes`);
});

test('the lines the skill names are the briefing\'s own', () => {
  const f = { paths: ['x.a'], bars: [{ t: '1', fields: { x: { a: 5 } } }], shown: [{ path: 'x.a', per: 'v', meaning: 'the broker\'s words', values: [0.25] }] };
  assert.ok(brokerFieldsText(f).startsWith('- Broker bar fields as the broker describes them '));
  assert.ok(brokerFieldWordsText(f).startsWith('- The broker\'s words for those fields:'));
  const lines = flat(`${read('scripts/lib/trading/swing-fields.js')} ${read('scripts/lib/trading/level-states.js')}`);
  has(lines, '- Swings and the broker\'s values on their own bars');
  has(lines, 'this bar (');
  const sp = flat(read('scripts/lib/trading/session-path.js'));
  has(sp, '- Session path (the bar closing on each');
  has(sp, 'the last ${data.points.length} quarter hours of this session'); // shown when the session is longer than the points kept
  assert.ok(read('skills/flow-reading/SKILL.md').includes('`Swings` line') && read('skills/flow-reading/SKILL.md').includes('"this bar"'));
});

test('volume analyst: the skill is embedded in both modes, the step only references it, the Flow line is neutral', () => {
  const role = loadRoles(ROOT).find(r => r.name === 'volume-liquidity-analyst');
  assert.ok(role.skills.includes('flow-reading') && role.skills.includes('vwap-volume-profile') && !role.index.includes('flow-reading'));
  const { opencodeJson } = require('../../scripts/lib/harness-sync');
  for (const mode of ['full', 'index']) {
    const prompt = JSON.parse(opencodeJson(ROOT, { mode })).agent['volume-liquidity-analyst'].prompt;
    for (const s of ['<skill name="flow-reading">', '<skill name="vwap-volume-profile">', '**Putting it together**', 'Long: 4h and 1h up; the session VAL 21480.00 is the location.', 'No trade from flow: 4h and 1h down']) assert.ok(prompt.includes(s), `${mode}: ${s}`);
  }
  has(AGENT, '`bar-briefing`, `flow-reading`, `levels-and-reactions`');
  for (const pin of [
    '7. Flow (the `flow-reading` skill, embedded: its procedure and the profile read of `vwap-volume-profile`): take the latest closed bar\'s values at the level from the briefing in the skill\'s order and report:',
    'the location (the level), whether price accepted or rejected it, what the described flow values show there (each with its bar and time), the skill\'s classification, the flip status (flip, divergence without a flip, or none), and what is `unknown`:',
    'a measurement the briefing does not describe or leaves null. Reads, never advice or a trigger.',
    '## Output (keep it under 335 words)',
    'Flow: location <level>; price <accepted|rejected|none>; flow <per measurement: value, bar, read>; class <the skill\'s category, or no read>; flip <flip|divergence only|none>; unknown: <list>',
  ]) has(AGENT, pin);
  assert.ok(AGENT.indexOf('Value: prior POC') < AGENT.indexOf('Flow: location <level>') && AGENT.indexOf('Flow: location <level>') < AGENT.indexOf('Reads for <the trend'));
  // The analyst states no flow knowledge of its own: no class list, no measurement, no direction rule.
  const step = AGENT.slice(AGENT.indexOf('7. Flow'), AGENT.indexOf('## Output'));
  assert.doesNotMatch(step, /delta|bullish|bearish|absorption|exhaustion|\bOFI\b|stacked/i);
  assert.doesNotMatch(AGENT.slice(AGENT.indexOf('## Output')), /absorption|exhaustion|failed breakout|genuine/i, 'the Flow line points to the skill\'s categories');
  assert.doesNotMatch(AGENT, /not provided|live bar/);
});

test('volume analyst: the output stays within its measured word budget with a full flow line', () => {
  const text = read('agents/volume-liquidity-analyst.md');
  const at = text.indexOf('```text', text.indexOf('## Output'));
  const words = text.slice(at, text.indexOf('```\n', at + 8)).split(/\s+/).filter(Boolean).length;
  // 250 before the Flow line + 70 for a worst-case Flow line (location, acceptance, six measurements with value, bar and read, class, flip, the unknown list) = 320.
  assert.ok(words <= 335 - 150, `the template is ${words} words, leaving 150 for the numbers`);
});

test('head trader: the plan entry says how flow supports or contradicts the trade, by reference; the rules stay in the skill', () => {
  for (const pin of [
    '**Flow in the decision** (`flow-reading`): the plan entry says how the volume analyst\'s `Flow:` line supports or contradicts the proposed trade, in the skill\'s categories',
    '(the value, its bar, what it says, against price and structure). Its vote and weight: `confluence-counting`.',
    'A measurement the report lists as `unknown` or unreliable stays `unknown`, said in the plan entry.',
  ]) has(SESSION, pin);
  has(COUNT, '| participation | volume, absorption, flow values at a level (`flow-reading`): one participation vote, never decisive; thin is neutral |');
});

test('SRP: absorption holds the volume read only, broker-bar-fields only the generic mechanism, neither states flow knowledge', () => {
  has(ABSORB, 'Who traded, and how aggressive, is `flow-reading`; from bars alone absorption is a guess at who traded, never a measurement.');
  assert.doesNotMatch(ABSORB, /delta|aggressive now|93%|Reading order|stacked|running/i);
  has(BBF, 'The harness states no meaning and neither does this skill.');
  has(BBF, 'Reading the values that say who traded aggressively: `flow-reading`.');
  assert.doesNotMatch(BBF, /delta|buyers|sellers|vote|veto|absorption|reading order|swing/i);
  assert.match(read('workspace/AGENTS.md'), /^- `flow-reading` \(skills\/flow-reading\/SKILL\.md\): Use when /m);
  // The retired F/G pieces stay out of this branch: no exception to the declared-trend rule, no flow sit-out, no exit sign.
  for (const [f, re] of [['skills/trade-session/SKILL.md', /one exception/], ['skills/manage-position/SKILL.md', /participation sign/], ['skills/day-context/SKILL.md', /session read of `flow-reading`/], ['skills/momentum-and-volume/SKILL.md', /A momentum candle is not the entry/]]) assert.doesNotMatch(flat(read(f)), re, f);
});

test('an OPEN cycle (a position held) embeds the reading order with the no-stop, no-size, no-trigger line (the managed cycle must not read a flow warning as an exit sign)', () => {
  const SS = require('../../scripts/lib/situational-skills');
  const OPEN = { positions: [{ contractId: 'MNQ', type: 1, size: 1, averagePrice: 21500 }], workingOrders: 1 };
  const described = { paths: ['a.b'], bars: [], shown: [{ path: 'a.b', meaning: 'm', values: [1] }] };
  const facts = SS.factsOf({ state: OPEN, briefings: [{ symbol: 'MNQ', minutes: 3, sections: { m3: { data: { windowEntries: 'none', brokerFields: described } } } }] });
  assert.ok(facts.some(f => f.id === 'flow-open'), 'the open row fires');
  const chosen = SS.fit(ROOT, facts, { budget: 1e6, base: 0, max: 1e9, reserve: 0, loaded: [] });
  assert.ok(chosen.sections.includes('flow'));
  const text = flat(SS.situationText(ROOT, chosen));
  for (const pin of ['never a trigger and never a veto, never moves a stop or sizes a trade on its own', 'positive delta is not automatically bullish']) has(text, pin);
});
