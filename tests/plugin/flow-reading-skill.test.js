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
const EXHAUST = flat(read('skills/exhaustion/SKILL.md'));
const MAV = flat(read('skills/momentum-and-volume/SKILL.md'));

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
    '**Trade delta** (per bar): one bar\'s net, not a trend. With price:',
    '**Cumulative delta** (the running sum of the bars\' nets since a stated start, as the words say)', 'compare it only within one session, never across a restart or a null;',
    '**Trade OFI** (one bar)', 'size-free, so a few trades can swing it',
    '**Quote OFI**', 'quotes, not trades; orders can be placed and pulled (spoofed)', 'With price: a hint only; it counts when the trade measures agree.',
    '**Footprint data** (per-price summary of the bar)', 'stacked runs', '3 or more in a row is stacked, unless the words state another convention; a take never needs a run of 3', 'short runs are noise',
    'their zone context (a hint, never a trigger)',
    'No per-price cell is described: never claim one or a zero print.',
    // A stacked run: only what is printed (its weakest level's ratio where described; its volume and volume vs normal), the book's lesson in those terms,
    // and the session baseline's bias (high early and on few baseline minutes), never an unsupported time-of-day rule.
    'Each run is the broker\'s flag at its words\' fixed ratio (an imbalance: the diagonal); its weakest level\'s ratio, where described: 4 or more strong, under 4 weak.',
    'Judge a run by its volume and volume vs normal together, with the bar\'s volume and net and the Tape: a run on a dozen contracts is noise; one on hundreds, high vs normal, at a marked level is read.',
    'Vs normal is against the session so far: it reads high early (runs are common in the regular open\'s first 15 minutes) and on few baseline minutes; weigh it by that.',
    // The Tape words line's `its normal:` (the reply's baseline as served), taught where the Tape is.
    '**Against normal**: over the normal its words name (`its normal:`, as served).',
    '**Large buy/sell prints**: a share of the bar\'s volume (the words give the print size).', 'Big orders are split, so a low share proves nothing.',
    '**Book imbalance**: `unknown` unless the broker\'s words describe it.',
    '**Completeness**: an incomplete bar\'s flow values are null and say nothing.',
  ]) has(SKILL, pin);
  assert.strictEqual((SKILL.match(/With price:/g) || []).length, 6, 'each provided measurement says how it relates to price');
});

test('flow-reading: broker neutrality: the meaning is the broker\'s words; no one server\'s convention or replay caveat is stated', () => {
  has(SKILL, 'The meaning of each value is the broker\'s words; this skill teaches how to read what they describe against price.');
  assert.doesNotMatch(SKILL, /same time of day|10:1|3:1 on/, 'no rule the printed data does not support');
  assert.doesNotMatch(SKILL, /\b3x\b|300%|not validated|verified reconstruction|inferred by a rule|unsided|17:00|08:30|replay/i);
  has(SKILL, 'in regular hours the regular-session value; it can be null, for whole sessions too.');
});

test('flow-reading: how the briefing carries the values (the Session path shows the last eight quarter hours), and what is unknown', () => {
  for (const pin of [
    '**Only what the briefing describes exists.** A measurement that is not printed, has no words, or is null is `unknown`, said plainly, never assumed, never worked out from OHLCV, never guessed from a name.',
    '`Broker bar fields`, the last 3 bars, oldest first;',
    'a `Level` line, the bar its state names (while recent) and "this bar" when the latest closed bar is at or within reach of the level;',
    '`Swings`, each swing\'s own bar, `->` joining this session\'s, `|` its start, the latest bar apart;',
    '`Session path`, the first values at each quarter hour (the last eight), the latest bar apart;',
    '`Tape`, each marked level in reach over its window (`no trades near`: no test), then the words.',
  ]) has(SKILL, pin);
});

// The owner (2026-12-14): "The goal is order flow read should be concise", and "flow reading can refer to the other order
// flow concepts as link": the hub's reading order starts every flow read; each concept is one line linking to its skill.
test('flow-reading: who is aggressive now, and the reading order (level first; the signal by whether price moved for the volume; links to the concept skills; price confirms at its earliest)', () => {
  for (const pin of [
    '**Who is aggressive now**: buyers, sellers, or no read (near neutral, unknown, or the bars disagree)',
    '(an earlier NQ 1m measurement, not re-checked here: one-sided bars closed that way 93%, near-neutral ones 66%; the next bar followed 49%)',
    'state the side, not which; the reaction decides which.',
    '**Reading order** (the entry filter\'s flow step; never moves a stop or sizes a trade on its own; positive delta is not automatically bullish, nor negative delta bearish), prepared while price approaches a marked level, never mid-range',
    'observe, no signal, nothing to confirm',
    '1. **Location**: the marked level, and why (`levels-and-reactions`). A signal off a marked level → no trade (a level to watch; never one found after).',
    '2. **Context**: the day type and the range room (`day-context`; the gamma line); the running value\'s sign and slope (`Session path`: rising when above its value two quarter hours earlier). Context never upgrades a weak signal.',
    '3. **Arrival**: the nets and runs into it; a big candle on a small net → a move without aggression.',
    '4. **The reaction** to read at arrival, from the `Tape` line: absorbed or not, size refilling or pulled, the net fading or turning; on bars only, `exhaustion`\'s swings read.',
    'A first touch with no reaction read → no fade (the blind fade measured worst).',
    '5. **The signal**, or none: did price move for the volume traded?',
    '- aggression with progress → initiative (`momentum-and-volume`);',
    '- aggression taken, no progress → absorption (`absorption`);',
    '- aggression fading at an extension, or turning against the push → exhaustion, the other side stepping in (`exhaustion`);',
    '- weak, unknown or missing (bar volume alone too) → no signal: no trade.',
    '6. **The plan, written before arrival** (`trade-lifecycle`): the side and the entry; armed, the reaction it waits for (`order-plan`).',
    // The speed rule (the owner: "some price action concepts are after the fact so could be slow"): the earliest price
    // evidence, never a wait for a BOS, CHoCH or CISD; past K: missed (lesson L12).
    "7. **Enter (or arm) on the earliest price evidence its way**: price leaving the level (armed: the confirm-stop off the reaction's extreme, `order-plan`; else the first base-bar close back across it, or beyond it for initiative), never a wait for a BOS, CHoCH or CISD.",
    // compose_check still requires a 15m-or-higher setup read in an attempt (composed-reads.js): never an untrue read.
    "No 15m read true then (compose needs one): pass; never an untrue read. Past K ticks (`trade-lifecycle`'s `[chase]`): missed, pass (L12).",
  ]) has(SKILL, pin);
});

test('flow-reading: the reads that stay in the hub (pullback, failed breakout); each concept is linked, never restated', () => {
  for (const pin of [
    '**Failed breakout**: price trades through a level and closes back inside (`breakout-vs-fakeout`); the break\'s aggression fading or flipping confirms it; still printing at the close: no signal to fade, no trade. A failed breakdown is the mirror.',
    'a big net on a small move → `absorption`.', 'With price: a new extreme it does not make → `exhaustion`;',
    'at a level that does not move, `absorption`.',
  ]) has(SKILL, pin);
  // The concepts' own reads live in their skills only (one owner per concept).
  assert.doesNotMatch(SKILL, /effort without result|effort with result|very wide bar|delta divergence|The flip:|\*\*Genuine buying pressure\*\*|\*\*Exhaustion\*\*|\*\*Absorption\*\*/);
});

test('flow-reading: the rules; the read at a marked level, price confirms it, never a stop or a size; no vote in the count', () => {
  for (const pin of [
    // The owner's one-line rule (2026-12-14), here because the term lives only in this skill (no-order-flow-terms).
    'Order flow is the read at a marked level: the entry filter\'s flow step (`trader-process`). Price action confirms what we are reading from order flow. It never moves a stop and never sizes a trade on its own.',
    'positive delta is not automatically bullish, nor negative delta bearish',
    'Price against it (a close through the absorbed level, no progress after initiative) confirms nothing: the signal failed, no trade.',
    'Present tense: what the bars show, never what comes next.',
    '**Evidence**: as a mechanical confirmer not shown to work (an earlier 26-month measurement, not re-checked here); reading a stated meaning as the signal is untested; never an edge.',
  ]) has(SKILL, pin);
  assert.doesNotMatch(SKILL, /are against the trade|is not the timing|supports an entry|is no entry:|strongest confirmation|tends to hold|participation vote|participation sign/);
  // The signal is filter 3, never a vote: confluence-counting reads only its strength, for the size.
  has(COUNT, "the flow signal's strength (`flow-reading`; the signal itself is filter 3)");
  assert.doesNotMatch(SESSION, /one participation vote/);
});

test('flow-reading: one short tick-correct worked example (the owner: at most one); the divergence and flip example is exhaustion\'s', () => {
  // No trade: 21501.00 - 21500.00 = 4 ticks.
  has(SKILL, 'No trade: 4h and 1h down; at the prior POC 21500.00 a bar nets +520 and closes 21501.00 (4 ticks up) on a stacked buy run of 4: buyers aggressive, but a long is against the bias and a short has no signal. A signal never sets the side.');
  assert.strictEqual((read('skills/flow-reading/SKILL.md').split('## Examples')[1].match(/^\S/gm) || []).filter(l => l !== '`').length, 1, 'one example');
  // Long: 21480.00 - 21478.50 = 1.50 pts = 6 ticks; 21482.00 - 21480.00 = 2.00 = 8 ticks. The divergence compares the RUNNING value across swings.
  for (const pin of [
    'That is the delta divergence. The flip: the net turning to the buyers after the divergence, at the level, with price confirming (the mirror at highs), is a confirming hint for the timing.',
    'Price trades to 21478.50 (6 ticks below), the running value 3350 against 2900 at the prior low 21480.25: a lower low on a higher value (divergence).',
    'closes 21482.00 (8 ticks back above VAL): the flip, price confirms.',
  ]) has(EXHAUST, pin);
});


test('the head trader gets the skill\'s reading order with the entry-filter line, the speed rule and the positive-delta rule in the text a cycle embeds', () => {
  const SS = require('../../scripts/lib/situational-skills');
  const section = flat(SS.sectionOf(ROOT, SS.SECTIONS.flow));
  for (const pin of ['**Reading order** (the entry filter\'s flow step; never moves a stop or sizes a trade on its own; positive delta is not automatically bullish, nor negative delta bearish)', '4. **The reaction** to read at arrival, from the `Tape` line', 'weak, unknown or missing (bar volume alone too) → no signal: no trade', 'Context never upgrades a weak signal.', 'never a wait for a BOS, CHoCH or CISD']) has(section, pin);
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
    for (const s of ['<skill name="flow-reading">', '<skill name="vwap-volume-profile">', '**Reading order**', 'No trade: 4h and 1h down']) assert.ok(prompt.includes(s), `${mode}: ${s}`);
  }
  has(AGENT, '`bar-briefing`, `flow-reading`, `levels-and-reactions`');
  for (const pin of [
    '7. Flow and the tape (the `flow-reading` skill, embedded: its reading order, and the profile read of `vwap-volume-profile`): you are the desk\'s tape reader for the marked levels in reach (each `Tape` line\'s level).',
    'the reaction on its `Tape` line (by the broker\'s words), whether price accepted or rejected it, what the described bar values show there (each with its bar and time), the skill\'s signal (or none), the flip status (flip, divergence without a flip, or none), and what is `unknown`:',
    'a measurement the briefing does not describe or leaves null, or an `unknown` `Tape` line. Reads, never advice or a trigger.',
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
  has(COUNT, "| participation | volume, the flow signal's strength (`flow-reading`; the signal itself is filter 3); thin is neutral |");
});

test('SRP: each flow concept has one owner skill, in neutral words, pointing to flow-reading for the values; broker-bar-fields only the generic mechanism', () => {
  // The owner (2026-12-14): "flow reading can refer to the other order flow concepts as link". absorption owns effort
  // without result (and the bar read compose_check verifies), momentum-and-volume owns initiative (effort with result),
  // exhaustion owns exhaustion and the other side stepping in.
  has(ABSORB, '**Absorption** (effort without result): much traded into the level, little progress past it, the passive side (or a hidden order) taking it.');
  has(ABSORB, '`Tape` line: traded, size refilled, no progress → absorbed; size pulled before it trades → no defence.');
  has(ABSORB, 'Bars only → a guess at who traded, never a signal. Effort is volume');
  has(ABSORB, 'Volume about 1.5 times its neighbours with little progress, or bars pushing in on rising volume with no close beyond → absorption (a candidate; the signal is the Tape line\'s).');
  assert.doesNotMatch(ABSORB, /High volume with progress/, 'initiative is momentum-and-volume\'s: a pointer only');
  // One home for "price against the signal": the hub's rule (absorption does not restate it).
  assert.doesNotMatch(ABSORB, /close through the level/);
  has(MAV, '(closes beyond the level, else the prior bar\'s high; the mirror short)');
  has(ABSORB, 'At support → `up`; at resistance → `down`: `<tf> absorption at <level> up|down`');
  has(MAV, '**Initiative** (effort with result): aggression that moves the candle:');
  has(EXHAUST, '**Exhaustion**: aggression spikes then fades at an extension → a new extreme the running value or the bar\'s net does not back');
  has(EXHAUST, 'Bars only, a climax: a very wide bar (`m3.bar.rangeAtr`) on very high volume (`m3.participation`) after an extended move');
  // The concept skills are the signal, never "confirmation only" (the hub: price confirms what flow reads).
  for (const t of [ABSORB, EXHAUST]) { has(t, 'The flow signal at a marked level (`flow-reading` step 5); price confirms it (step 7)'); assert.doesNotMatch(t, /Confirmation only/); }
  has(EXHAUST, '**The other side steps in**: the net turns against the push at the level.');
  for (const [name, t] of [['absorption', ABSORB], ['exhaustion', EXHAUST], ['momentum-and-volume', MAV]]) {
    has(t, 'The values\' meaning is `flow-reading`\'s');
    assert.doesNotMatch(t, /aggressive now|93%|Reading order|\bOFI\b|footprint|quote/i, name);
  }
  has(BBF, 'The harness states no meaning and neither does this skill.');
  has(BBF, 'Reading the values that say who traded aggressively: `flow-reading`.');
  assert.doesNotMatch(BBF, /delta|buyers|sellers|vote|veto|absorption|reading order|swing/i);
  assert.match(read('workspace/AGENTS.md'), /^- `flow-reading` \(skills\/flow-reading\/SKILL\.md\): Use when /m);
  assert.match(read('workspace/AGENTS.md'), /^- `exhaustion` \(skills\/exhaustion\/SKILL\.md\): Use when /m);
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

test('one owner per flow concept (the owner, 2026-12-14): its defining words are in its skill only; the hub links, the others point', () => {
  // Each concept's defining words, and the one skill that holds them. The hub (flow-reading) names each concept in one
  // line with a link; naming a signal in an example ("sellers absorbed there (the signal)") is the filter applied.
  const OWNERS = {
    'effort without result': 'skills/absorption/SKILL.md',
    'effort with result': 'skills/momentum-and-volume/SKILL.md',
    'a very wide bar': 'skills/exhaustion/SKILL.md',
    'The other side steps in': 'skills/exhaustion/SKILL.md',
    'delta divergence': 'skills/exhaustion/SKILL.md',
    'a guess at who traded': 'skills/absorption/SKILL.md',
    // Paraphrases each concept's owner uses (the final review: a restatement in other words is a second home too).
    'traded, size refilled, no progress': 'skills/absorption/SKILL.md',
    'aggression that moves the candle': 'skills/momentum-and-volume/SKILL.md',
    'aggression spikes then fades': 'skills/exhaustion/SKILL.md',
    'the net turns against the push': 'skills/exhaustion/SKILL.md',
  };
  const files = [
    ...fs.readdirSync(path.join(ROOT, 'skills')).map(s => `skills/${s}/SKILL.md`).filter(f => fs.existsSync(path.join(ROOT, f))),
    ...fs.readdirSync(path.join(ROOT, 'agents')).filter(f => f.endsWith('.md')).map(f => `agents/${f}`),
    ...fs.readdirSync(path.join(ROOT, 'rules', 'trading')).filter(f => f.endsWith('.md')).map(f => `rules/trading/${f}`),
  ];
  assert.ok(files.length > 100, `${files.length} files`);
  const textOf = file => flat(read(file));
  /** Each concept's defining words found anywhere but in its one owner. */
  const homesProblems = texts => {
    const out = [];
    for (const [words, owner] of Object.entries(OWNERS)) {
      const homes = Object.keys(texts).filter(x => texts[x].toLowerCase().includes(words.toLowerCase()));
      if (homes.length !== 1 || homes[0] !== owner) out.push(`${words}: in ${homes.join(', ') || 'no file'}, owner ${owner}`);
    }
    return out;
  };
  const texts = Object.fromEntries(files.map(x => [x, textOf(x)]));
  const bad = homesProblems(texts);
  // The old restatements elsewhere stay gone (each a sentence that taught a concept outside its owner).
  const OLD = /High volume with little range: `absorption`|`absorption` there counts|absorption against it|volume or absorption at the level|held-absorbed = effort/;
  for (const x of files) if (OLD.test(texts[x])) bad.push(`${x}: restates a flow concept (${texts[x].match(OLD)[0]})`);
  assert.deepStrictEqual(bad, []);
  // The hub links every concept skill.
  for (const s of ['absorption', 'momentum-and-volume', 'exhaustion']) has(SKILL, `(\`${s}\`)`);
  // The guard sees what it is for: a concept restated in a second skill, or cut from its owner, fails.
  const twice = { ...texts, 'skills/rejection/SKILL.md': `${texts['skills/rejection/SKILL.md']} Much traded, effort without result.` };
  assert.ok(homesProblems(twice).some(p => /^effort without result: in .*rejection/.test(p)), 'a second home is caught');
  const cut = { ...texts, 'skills/exhaustion/SKILL.md': texts['skills/exhaustion/SKILL.md'].replace('delta divergence', '') };
  assert.ok(homesProblems(cut).some(p => /^delta divergence: in no file/.test(p)), 'a concept cut from its owner is caught');
  const para = { ...texts, 'skills/breakout/SKILL.md': `${texts['skills/breakout/SKILL.md']} Aggression that moves the candle.` };
  assert.ok(homesProblems(para).some(p => /^aggression that moves the candle: in .*breakout/.test(p)), 'a paraphrase in a second skill is caught');
  // Initiative is momentum-and-volume's: absorption names it only as a pointer.
  assert.doesNotMatch(texts['skills/absorption/SKILL.md'], /effort with result|aggression that moves|volume with progress/i);
});
