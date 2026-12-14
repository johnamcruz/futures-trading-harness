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
  assert.doesNotMatch(text, /`(?!m3\.)[a-z]+\.[A-Za-z0-9.]+`/, 'no broker field path');
  assert.doesNotMatch(text, /\b(?:will|going to|likely to)\b/i, 'present tense: reads, never predictions');
});

test('flow-reading: the seven measurements, each with its meaning, limit and relation to price', () => {
  for (const pin of [
    '**Trade delta** (per bar)', 'One bar, not a trend. With price:',
    '**Cumulative delta** (the running sum of the bars\' nets since a stated start, as the words say)', 'Compare it only within one session, never across a restart or a null.',
    '**Trade OFI** (one bar)', 'size-free, so a few trades can swing it',
    '**Quote OFI**', 'quotes, not trades; orders can be placed and pulled (spoofed)', 'With price: a hint only; it counts when the trade measures agree.',
    '**Footprint data** (per-price summary of the bar)', 'stacked runs', 'the run\'s length in price levels by the multiple the words state',
    '3 or more in a row is stacked, unless the words state another convention', 'Per bar; short runs are noise.',
    'the zone they cover is a level to watch, confirmed only by price (a hint, never a trigger)',
    'The zone\'s prices are not described: never claim a per-price cell or a zero print.',
    '**Large buy/sell prints**: a share of the bar\'s volume (the words give the print size).', 'The threshold is arbitrary and big orders are split, so a low share proves nothing.',
    '**Book imbalance**: `unknown` unless the broker\'s words describe it.',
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
    '- the `Session path` line: the first described values at each quarter hour of this session (the last eight when it is longer; the bar closing on it, labelled by its open time in ET), then the latest closed bar apart;',
    '- the `Tape` line: the level price is at or approaching, its values since the bar opened, then the broker\'s words for each (below).',
  ]) has(SKILL, pin);
});

test('flow-reading: who is aggressive now, and the reading order (the entry filter\'s flow step: the signal at a marked level, price confirms at its earliest)', () => {
  for (const pin of [
    '**Who is aggressive now**: buyers, sellers, or no read (near neutral, unknown, or the bars disagree)',
    '(an earlier NQ 1m measurement, not re-checked here: bars with a clear one-sided reading closed that way 93%, near-neutral ones 66%; the next bar followed 49%): never a forecast.',
    'state the side, not which; the reaction decides which.',
    // feat/flow-first (the owner, 2026-12-14): the flow at a marked level is the read; price only confirms it.
    '**Reading order** (the entry filter\'s flow step; never moves a stop or sizes a trade on its own; positive delta is not automatically bullish, nor negative delta bearish), prepared while price approaches a marked level, never mid-range',
    'observe, no signal, nothing to confirm',
    '1. **Context**: the day type and the range room (`day-context`; the gamma line); the running value\'s sign and slope, from the `Session path` (rising when above its value two quarter hours earlier).',
    '2. **Location**: the marked level, and why (`levels-and-reactions`). A signal off a marked level is no trade (never a signal first and a level found after); absorption there marks a level to watch.',
    '3. **Arrival**: the nets and runs into it; a big candle on a small net is a move without aggression.',
    '4. **The reaction** to read at arrival, from the `Tape` line: absorbed or not, size refilling or pulled (quoted size counts once it trades), the net fading or turning, each against normal.',
    'A first touch with no reaction read is no reason to fade it (the blind fade measured worst).',
    '5. **The signal**, or none: initiative (aggression with progress: effort and result agree), absorption, exhaustion, or the other side stepping in (the net turning against the push at the level). Weak, unknown or missing is no signal (bar volume alone too): no trade; good context never upgrades it.',
    '6. **The plan, written before arrival** (`trade-lifecycle`): the side and the entry; armed, the reaction it waits for (`order-plan`).',
    // The speed rule (the owner: "some price action concepts are after the fact so could be slow"): the earliest price
    // evidence, never a wait for a BOS, CHoCH or CISD; past K: missed (lesson L12).
    "7. **Enter (or arm) on the earliest price evidence its way**: price leaving the level (armed: the confirm-stop off the reaction's extreme, `order-plan`; else the first base-bar close back across it, or beyond it for initiative), never a wait for a BOS, CHoCH or CISD.",
    // compose_check still requires a 15m-or-higher setup read in an attempt (composed-reads.js): never an untrue read.
    "No 15m read true then (compose needs one): arm, or pass; never an untrue read. Past K ticks (`trade-lifecycle`'s `[chase]`): missed, pass (L12).",
    '**The swings line**: compare a running value only between swings of this session (null or a restart is no read).',
    'A higher high on a lower running value is a move that value does not back, a warning near highs; a lower low on a higher value, the same near lows.',
  ]) has(SKILL, pin);
});

test('flow-reading: the five distinctions', () => {
  for (const pin of [
    '**Genuine buying pressure**: buyers aggressive, price makes progress', 'and structure holds', 'Selling pressure is the mirror.',
    '**Absorption**: aggression into a level with no progress (effort without result), the passive side (or a hidden order) taking it: read on the `Tape` line (traded, refilled, no progress); from bar volume it is `absorption`\'s read.', 'Confirmed when price then fails to progress or reacts back; alone it does not make an entry',
    '**Exhaustion**: aggression spikes then fades at an extension', 'a new extreme the running value or the bar\'s net does not back, or the tape\'s net fading while the push stalls',
    '**Failed breakout**: price trades through a level and closes back inside', 'A failed breakdown is the mirror.',
  ]) has(SKILL, pin);
});

test('flow-reading: the rules; the read at a marked level, price confirms it, never a stop or a size; no vote in the count', () => {
  for (const pin of [
    // The owner's one-line rule (2026-12-14), here because the term lives only in this skill (no-order-flow-terms).
    'Order flow is the read at a marked level: the entry filter\'s flow step (`trader-process`). Price action confirms what we are reading from order flow. It never moves a stop and never sizes a trade on its own.',
    'positive delta is not automatically bullish, nor negative delta bearish',
    'The same net can be a push or a bar absorbed. The signal is the read; price confirms it.',
    'Price against it (a close through the absorbed level, no progress after initiative) confirms nothing: the signal failed, no trade.',
    'Present tense: what the bars show, never what comes next.',
    '**Evidence**: as a mechanical confirmer it was not shown to work (an earlier 26-month measurement, not re-checked here); a model reading a stated meaning, as the signal, is untested; never an edge.',
  ]) has(SKILL, pin);
  assert.doesNotMatch(SKILL, /are against the trade|is not the timing|supports an entry|is no entry:|strongest confirmation|tends to hold|participation vote|participation sign/);
  // The signal is filter 3, never a vote: confluence-counting reads only its strength, for the size.
  has(COUNT, "the flow signal's strength (`flow-reading`; the signal itself is filter 3)");
  assert.doesNotMatch(SESSION, /one participation vote/);
});

test('flow-reading: the delta divergence and the flip, the composed procedure, and three tick-correct (the short mirror example dropped for the prompt budget: the mirror is stated in the swings read) worked examples', () => {
  for (const pin of [
    // The divergence is the sentence before it (a higher high on a lower running value; the mirror at lows): its restatement cut for the flow-first budget.
    'That is the delta divergence. The flip: the net turning to the buyers after the divergence, at the level, with price confirming (the mirror at highs), is a confirming hint for the timing.',
  ]) has(SKILL, pin);
  // Long: 21480.00 - 21478.50 = 1.50 pts = 6 ticks; 21482.25 - 21480.00 = 2.25 = 9 ticks. Short: 21551.75 - 21550.00 = 7 ticks; 21550.00 - 21548.50 = 6 ticks.
  // No trade: 21501.00 - 21500.00 = 4 ticks. The divergence examples compare the RUNNING value across swings (step 3), never per-bar nets.
  for (const pin of [
    'Price trades to 21478.50 (6 ticks below) and the running value there is 3350 against 2900 at the prior low 21480.25: a lower low on a higher value, the selling is not backed (divergence).',
    'closes 21482.25 (9 ticks back above VAL): the flip, at the level, price confirms.',
    'Tape, prepared: prior VAL 21480.00 ahead, 4h and 1h up. The Tape line (made-up values):',
    'No trade: 4h and 1h down; price at the prior POC 21500.00; a bar nets +520 and closes 21501.00 (4 ticks up) with a stacked buy run of 4: buyers are aggressive, but a long goes against the bias (no narrative that way) and a short has no signal. A signal never sets the side.',
    'book imbalance and any zero print: unknown.',
  ]) has(SKILL, pin);
});

test('the head trader gets the skill\'s reading order with the entry-filter line, the speed rule and the positive-delta rule in the text a cycle embeds', () => {
  const SS = require('../../scripts/lib/situational-skills');
  const section = flat(SS.sectionOf(ROOT, SS.SECTIONS.flow));
  for (const pin of ['**Reading order** (the entry filter\'s flow step; never moves a stop or sizes a trade on its own; positive delta is not automatically bullish, nor negative delta bearish)', '4. **The reaction** to read at arrival, from the `Tape` line', 'Weak, unknown or missing is no signal (bar volume alone too): no trade', 'never a wait for a BOS, CHoCH or CISD']) has(section, pin);
  // One procedure: the old second order is gone, and the Level state words are levels-and-reactions' alone.
  assert.ok(!SKILL.includes('Putting it together') && !SKILL.includes('crossed-back or repeated crossings'));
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
    for (const s of ['<skill name="flow-reading">', '<skill name="vwap-volume-profile">', '**Reading order**', 'Long: 4h and 1h up; the session VAL 21480.00 is the location.', 'No trade: 4h and 1h down']) assert.ok(prompt.includes(s), `${mode}: ${s}`);
  }
  has(AGENT, '`bar-briefing`, `flow-reading`, `levels-and-reactions`');
  for (const pin of [
    '7. Flow and the tape (the `flow-reading` skill, embedded: its reading order, and the profile read of `vwap-volume-profile`): you are the desk\'s tape reader for the level price is approaching or at (the `Tape` line\'s level).',
    'the reaction on the `Tape` line (by the broker\'s words), whether price accepted or rejected it, what the described bar values show there (each with its bar and time), the skill\'s signal (or none), the flip status (flip, divergence without a flip, or none), and what is `unknown`:',
    'a measurement the briefing does not describe or leaves null, or no `Tape` line. Reads, never advice or a trigger.',
    '## Output (keep it under 335 words)',
    'Flow: location <level, why>; arrival <read>; tape <per value: value, read | none>; price <accepted|rejected|none>; flow <per measurement: value, bar, read>; class <the skill\'s signal, or none>; flip <flip|divergence only|none>; unknown: <list>',
  ]) has(AGENT, pin);
  assert.ok(AGENT.indexOf('Value: prior POC') < AGENT.indexOf('Flow: location <level') && AGENT.indexOf('Flow: location <level') < AGENT.indexOf('Reads for <the trend'));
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

test('head trader: the READ\'s At level line carries the level and its signal, the analyst\'s Flow line is its evidence; the rules stay in the skill', () => {
  for (const pin of [
    "Day, At level, Lean: the entry filter's order (`trader-process`): the hypothesis held or changed (`day-context`); the marked level (none: the two price is between, observe); its signal (`flow-reading`; the volume analyst's `Flow:` line is evidence, its `unknown` stays `unknown`), none or unknown (Lean none).",
  ]) has(SESSION, pin);
  has(COUNT, "| participation | volume, absorption, the flow signal's strength (`flow-reading`; the signal itself is filter 3); thin is neutral |");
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
  for (const pin of ['never moves a stop or sizes a trade on its own', 'positive delta is not automatically bullish']) has(text, pin);
});
