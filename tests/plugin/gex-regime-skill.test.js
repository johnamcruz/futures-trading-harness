'use strict';

// The gex-regime skill: the code's gamma line read as the day's range context (the owner's decision of 2026-12-13: gamma
// and net delta are part of how the market is read). One job: read the line the code computes from its gamma source
// (trading/gamma-line.js; a plan, a search, price or memory never opens it) as range and day-type context, give it ONE
// place inside the context category's vote (confluence-counting: never a seventh category, never decisive), and keep it
// from ever picking the side, sizing, stopping, exiting or triggering. Its evidence is stated as measured outside this
// harness (range in every year, not direction; the intraday state did not tell continuation from reversal lately).
// Replaces the earlier "recorded only, never a vote" pins deliberately: the vote is now part of the skill, and the test
// pins its shape (inside context, against the Standard plan's target) and bans what would make it a direction call.
// Not embedded by the runner: on no role's list, no head-trader load list, no situational embed, no command; the gate's
// situational table requires it of the head trader only when the briefing carries the line, and the line itself ends with
// the pointer to it (gamma-line.test.js); confluence-counting names it in its context row, and no other skill does.
//
// Everything the skill states is unit tested: every sentence of its body is pinned (BODY, in order), so deleting any
// sentence or changing any digit fails (the generic mutation test, no allow-list); the rules that matter most are
// pinned again by meaning (RULES) and the words that would turn it into a direction call, a size, an exit or a trigger
// are banned (banned), each proved with a planted sentence.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseFrontmatter } = require('../../scripts/lib/frontmatter');
const { loadRoles } = require('../../scripts/lib/role-skills');

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = t => t.replace(/\s+/g, ' ');
const SKILL = 'skills/gex-regime/SKILL.md';
// The skills it relies on, each named by its folder: a rename breaks this test.
const RELIES_ON = ['day-context', 'confluence-counting', 'htf-to-ltf', 'levels-and-reactions', 'candle-reading', 'position-sizing', 'trade-plan'];

const DESCRIPTION = "Only with the code's gamma line, reads gamma as liquidity and range, vanna and charm as dealer flow, walls and flip as places; never a trigger.";
// Every sentence of the body, in order (split after . ; : on the flattened body): the skill's text, pinned.
const BODY = [
  "# Gamma Regime ## When to Use - The cycle prompt carries a line the code computed from its gamma source (`Gamma (code, ...)`):",
  "read it before any entry.",
  "- No such line:",
  "say nothing about gamma or dealer positioning.",
  "A sign or a level from the plan, a search, the news, price or memory never counts.",
  "## How It Works **What it is.** The dealers' options positioning as of the prior close.",
  "It cannot see positions opened today (same-day expiry trades among them), and it does not update through the day.",
  "Copy each value;",
  "never work one out from the others.",
  "**Gamma is liquidity, never a direction:** - `positive (soft)`, `gamma liquidity damped`:",
  "the dealers' hedging trades against the move.",
  "It tends to dampen:",
  "a narrower day.",
  "- `negative (soft)`, `gamma liquidity amplified`:",
  "it trades with the move.",
  "It tends to amplify:",
  "a wider day.",
  "- `unclear`:",
  "neither.",
  "- `implied move`:",
  "the options' one-day expected move (about one standard deviation, often exceeded).",
  "- IV:",
  "the 30-day ATM IV and the slope (same-day vs 30-day) are the state;",
  "same-day IV is noisy near expiry, so never over-read it;",
  "skew, when a line prints it, is demand for downside cover, never a side;",
  "the intraday change drives vanna.",
  "**The dealer flow reads (no direction shown, never the side):** - Vanna:",
  "the `vanna` clause says what the dealers trade if IV falls or rises 1 point.",
  "- Charm:",
  "the `charm` clause says what they trade per hour into the close at an unchanged price;",
  "it grows near the close and into expiry.",
  "- Their direction rests on the dealer side, assumed from open interest unless the line says signed positioning:",
  "they are context, never a directional vote;",
  "a signed source would not change that until measured.",
  "- Neither picks the side, triggers, or turns a read against into for.",
  "- The intraday IV change is `unknown` unless the `Gamma intraday` line prints it (its vanna clause is the flow for the change so far).",
  "Without it, vanna's direction from the IV change is unknown:",
  "the read uses the exposure levels and charm only.",
  "Never infer IV from price.",
  "- `dealer net delta`:",
  "the delta they hold hedged;",
  "its sign comes from the sign convention, never a direction.",
  "**Against price now** (the `Gamma levels vs price` line;",
  "copy it):",
  "- The side of the flip, and each wall's distance in ATR:",
  "the nearer wall is the first place to read.",
  "- Toward a wall, the hedging damps the move (long gamma) or adds to it (short gamma):",
  "how hedging works, not a measured edge.",
  "- Below the flip the hedging turns shorter;",
  "a large same-day share makes today's levels matter most until the close (hypotheses, not measured here).",
  "**Places, not triggers.** The walls, the flip and the same-day strike are levels (the `Level` lines name them).",
  "At one, read the flow as at any level (`levels-and-reactions`, `flow-reading`);",
  "price confirms (`candle-reading`).",
  "They are mapped from the options:",
  "zones, not exact ticks.",
  "**The vote.** One of the context reads (`confluence-counting`), inside that one vote, never a seventh.",
  "The Standard plan's target, from entry, against the implied move:",
  "- against:",
  "farther than the implied move;",
  "- else neutral (a range read never counts for).",
  "Walls, vanna and charm never vote (not measured).",
  "Never decisive.",
  "Never picks the side (`htf-to-ltf`);",
  "never a size, a stop or an exit (`position-sizing`).",
  "In the plan, the vote sits in context (`trade-plan`);",
  "the flow reads are written as read.",
  "**Evidence** (research outside this harness, NQ, 2021-25):",
  "- Signed dealer gamma and the IV level went with the day's range in every year, not its direction;",
  "the IV level carried most of it.",
  "- The intraday gamma state did not tell continuation from reversal in 2024-25.",
  "- Vanna and charm exposure levels, without the intraday IV change, did not tell direction in 2024-25.",
  "The live IV change, vanna's real driver, is untested.",
  "- The sign is soft:",
  "it depends on the dealer-sign convention assumed.",
  "So gamma reads range and day type (`day-context`), never a forecast of direction.",
  "## Examples ```text No gamma line from the code -> nothing about gamma.",
  "implied move 180 points.",
  "Long at 21800.25, target 22000.25 (200 points) -> farther than the implied move:",
  "gamma against (context).",
  "negative (soft);",
  "implied move 240 points.",
  "Short at 21650.00, target 21530.00 (120 points) -> within it:",
  "neutral.",
  "vanna:",
  "dealers buy about 4544 NQ contracts if IV falls 1 point;",
  "intraday IV change unknown -> the vanna flow is unknown;",
  "no vote, never the side.",
  "Price at the put wall 21200 -> read the flow;",
  "never a trigger.",
  "```",
];
const chunks = body => flat(body).trim().split(/(?<=[.;:])\s+/);

// The rules by meaning, each also a part of BODY: a cut one is named.
const RULES = [
  "The cycle prompt carries a line the code computed from its gamma source",
  "No such line: say nothing about gamma or dealer positioning.",
  "A sign or a level from the plan, a search, the news, price or memory never counts.",
  "as of the prior close. It cannot see positions opened today",
  "it does not update through the day.",
  "**Gamma is liquidity, never a direction:**",
  "It tends to dampen: a narrower day.",
  "It tends to amplify: a wider day.",
  "Neither picks the side, triggers, or turns a read against into for.",
  "**The dealer flow reads (no direction shown, never the side):**",
  "it grows near the close and into expiry.",
  "The intraday IV change is `unknown` unless the `Gamma intraday` line prints it",
  "Without it, vanna's direction from the IV change is unknown: the read uses the exposure levels and charm only.",
  "Never infer IV from price.",
  "its sign comes from the sign convention, never a direction.",
  "At one, read the flow as at any level (`levels-and-reactions`, `flow-reading`); price confirms (`candle-reading`).",
  "zones, not exact ticks.",
  "One of the context reads (`confluence-counting`), inside that one vote, never a seventh.",
  "The Standard plan's target, from entry, against the implied move:",
  "- against: farther than the implied move;",
  "- else neutral (a range read never counts for).",
  "Walls, vanna and charm never vote (not measured).",
  "Never decisive.",
  "Never picks the side (`htf-to-ltf`); never a size, a stop or an exit (`position-sizing`).",
  "Signed dealer gamma and the IV level went with the day's range in every year, not its direction;",
  "The intraday gamma state did not tell continuation from reversal in 2024-25.",
  "Vanna and charm exposure levels, without the intraday IV change, did not tell direction in 2024-25.",
  "The live IV change, vanna's real driver, is untested.",
  "The sign is soft: it depends on the dealer-sign convention assumed.",
  "never a forecast of direction.",
  "never a trigger.",
  "Toward a wall, the hedging damps the move (long gamma) or adds to it (short gamma): how hedging works, not a measured edge.",
  "(hypotheses, not measured here).",
  "Their direction rests on the dealer side, assumed from open interest unless the line says signed positioning: they are context, never a directional vote; a signed source would not change that until measured.",
  "same-day IV is noisy near expiry, so never over-read it;",
  "the intraday change drives vanna.",
];

/** Words that turn the read into a direction call, a size, an exit, a trigger or a forecast: the hits. */
function banned(body) {
  const all = flat(body);
  const out = [];
  const outside = (re, ...allowed) => { let t = all; for (const a of allowed) t = t.split(a).join(''); if (re.test(t)) out.push(String(re)); };
  outside(/\bforecast\w*/i, 'never a forecast of direction');
  outside(/\btends? to\b/i, 'It tends to dampen', 'It tends to amplify');
  outside(/\d+(?:\.\d+)?%/, 'per 1% move');
  outside(/\b20\d\d\b/, '2021-25', '2024-25', '2021-22');
  outside(/\bdecisive\b/i, 'Never decisive');
  outside(/\b(?:will|likely|expect(?:s|ed)?|probabl[ey]|predict\w*|pinn\w*|magnet\w*)\b/i, 'one-day expected move');
  outside(/\btrigger\w*/i, 'Places, not triggers', 'never a trigger', 'Neither picks the side, triggers,');
  for (const re of [
    /size up/i, /size down/i, /\bskip\w*/i, /\bhalve\w*/i, /widen\w* the stop/i, /hold\w* longer/i, /\bfavou?r\w*/i, /\bis a trend day\b/i,
    /\b(?:go|goes|going) (?:long|short)\b/i, /\b(?:buy|sell) (?:the|at|it)\b/i, /\bfade\b/i, /\btake the other side\b/i,
    /\bprice\s+(?:stalls|runs|will|pins|reverses|breaks|holds|extends|trends|stops)\b|\bmeans price\b/i,
    /\bits own vote\b|\ba category of its own\b/i,
    /\b(?:tailwind|headwind|drift\w*|bias\w*|lifts?|prefer\w*)\b/i,
    /\b(?:bullish|bearish|support|resistance|bounce\w*|lean\w*)\b/i, /\b(?:buy|sell)s? into\b/i,
    /^\s*Plan: gamma/m, /[+-]\d*\.\d+R\b/,
  ]) if (re.test(re.flags.includes('m') ? body : all)) out.push(String(re));
  return out;
}

/** Every problem with a skill text: an empty list when it holds. */
function problems(text) {
  const { data, body } = parseFrontmatter(text);
  const out = [];
  if (data.name !== 'gex-regime') out.push('name');
  if (data.description !== DESCRIPTION) out.push('description');
  const at = ['## When to Use', '## How It Works', '## Examples'].map(h => body.indexOf(`\n${h}\n`));
  if (!(at.every(i => i >= 0) && at[0] < at[1] && at[1] < at[2])) out.push('sections');
  const how = flat((body.split('## How It Works')[1] || '').split('## Examples')[0]).trim();
  if (!how.startsWith('**What it is.** The dealers\' options positioning as of the prior close.')) out.push('How It Works opens with what it is');
  const when = flat((body.split('## When to Use')[1] || '').split('## How It Works')[0]).trim();
  if (!when.startsWith(`- ${RULES[0]}`)) out.push('When to Use first line');
  for (const pin of RULES) if (!flat(body).includes(pin)) out.push(pin);
  const now = chunks(body);
  if (JSON.stringify(now) !== JSON.stringify(BODY)) {
    const i = now.findIndex((c, k) => c !== BODY[k]);
    out.push(`body differs at sentence ${i}: ${JSON.stringify(now[i])} (pinned ${JSON.stringify(BODY[i])})`);
  }
  out.push(...banned(body));
  return out;
}
const split = text => /^(---\n[\s\S]*?\n---\n)([\s\S]*)$/.exec(text).slice(1);

test('gex-regime: the skill holds: description, sections, every sentence, the rules, no banned word', () => {
  const text = read(SKILL);
  assert.deepStrictEqual(problems(text), []);
  assert.ok(parseFrontmatter(text).data.description.length <= 160);
});

test('gex-regime: generic mutation: deleting any sentence or changing any digit fails (no allow-list)', () => {
  const [fm, body] = split(read(SKILL));
  const all = chunks(body);
  let caught = 0;
  for (let i = 0; i < all.length; i++) {
    const cut = all.filter((_, k) => k !== i).join(' ');
    assert.notDeepStrictEqual(problems(fm + cut), [], `delete sentence ${i}: ${all[i]}`);
    caught++;
  }
  const digits = [...body.matchAll(/\d/g)];
  for (const m of digits) {
    const d = String((Number(m[0]) + 1) % 10);
    assert.notDeepStrictEqual(problems(fm + body.slice(0, m.index) + d + body.slice(m.index + 1)), [], `digit at ${m.index}`);
    caught++;
  }
  assert.strictEqual(caught, all.length + digits.length);
  assert.ok(all.length >= 60 && digits.length >= 8, `${all.length} sentences, ${digits.length} digits`);
});

test('gex-regime: every rule is caught by meaning when cut', () => {
  const [fm, body] = split(read(SKILL));
  for (const pin of RULES) {
    assert.ok(flat(body).includes(pin), pin);
    assert.ok(problems(fm + flat(body).replace(pin, '')).includes(pin), `cut: ${pin}`);
  }
  assert.ok(problems(read(SKILL).replace('never a trigger.', 'a trigger.')).includes('description'));
  assert.ok(problems(read(SKILL).replace('**What it is.**', '')).includes('How It Works opens with what it is'));
});

test('gex-regime: a planted direction call, size, exit, fade, forecast, trigger, own category or number is banned', () => {
  const body = split(read(SKILL))[1];
  assert.deepStrictEqual(banned(body), []);
  const plant = s => body.replace('\n## Examples\n', `\n${s}\n\n## Examples\n`);
  for (const s of [
    'Negative gamma: go long on the break.', 'Positive gamma: sell the call wall.', 'A negative book will extend the move.', 'Traders expect a trend on such days.',
    'It predicts a trend day.', 'Positive gamma is likely to pin price.', 'price runs further; size up one contract',
    'a positive book means price stalls', 'unclear: fade the edges', 'Skip entries on positive days.', 'Halve the size on a positive day.',
    'On a negative day widen the stop.', 'favour the breakout side and hold longer.', 'Negative gamma is a trend day.', 'Size down on unclear days.',
    'A forecast: negative days run.', 'median |net| was 12.6% of gross.', 'the gap was +0.10R a trade.', 'mostly 2022.',
    'Plan: gamma negative -> enter.', 'A wall touch is the trigger.', 'Gamma is decisive on wide days.', 'Gamma has its own vote.',
    'Price tends to stall at walls.', 'Skew is fear, so lean short.', 'the flip is a magnet.', 'take the other side at the wall.',
    'The call wall is resistance.', 'Expect a bounce at the put wall.', 'Lean short below the flip.', 'Dealers sell into the rise to the call wall.', 'A bearish book.', 'Charm is a tailwind for longs.', 'A long bias into the close.', 'Falling IV lifts price.', 'Prefer longs on vanna days.',
  ]) assert.notDeepStrictEqual(banned(plant(s)), [], s);
});

test('gex-regime: points to each skill it relies on, by a name that exists', () => {
  const text = read(SKILL);
  for (const s of RELIES_ON) {
    assert.ok(text.includes(`\`${s}\``), `names \`${s}\``);
    assert.ok(fs.existsSync(path.join(ROOT, 'skills', s, 'SKILL.md')), `skills/${s} exists`);
  }
});

test('gex-regime: restates none of the owning skills\' rule sentences', () => {
  const sentences = t => flat(parseFrontmatter(t).body.replace(/^#.*$/gm, '')).split(/(?<=[.:;])\s+/).map(s => s.trim()).filter(s => s.split(' ').length >= 6);
  const mine = new Set(sentences(read(SKILL)));
  for (const s of RELIES_ON) {
    const dup = sentences(read(`skills/${s}/SKILL.md`)).filter(x => mine.has(x));
    assert.deepStrictEqual(dup, [], `restates ${s}`);
  }
  // Positive control: a rule sentence of confluence-counting planted in the skill is caught.
  const theirs = sentences(read('skills/confluence-counting/SKILL.md'));
  const planted = new Set(sentences(read(SKILL).replace('\n## Examples\n', `\n${theirs[3]}\n\n## Examples\n`)));
  assert.ok(theirs.length > 3 && planted.has(theirs[3]) && !mine.has(theirs[3]), 'the check catches a restated sentence');
});

test('gex-regime: confluence-counting names it inside the context category (one vote, six categories), and no other skill points to it', () => {
  const cc = read('skills/confluence-counting/SKILL.md');
  assert.match(cc, /^\| context \| [^\n]*the code's gamma line \(`gex-regime`\) \|[^\n|]*\|$/m, 'a context read, in the context row');
  assert.match(cc, /\*\*Six independent categories\*\*/, 'still six categories');
  assert.ok(!/^\| gamma/m.test(cc), 'no gamma category of its own');
  for (const s of fs.readdirSync(path.join(ROOT, 'skills')).filter(n => !['gex-regime', 'confluence-counting'].includes(n) && fs.existsSync(path.join(ROOT, 'skills', n, 'SKILL.md')))) {
    assert.ok(!read(`skills/${s}/SKILL.md`).includes('gex-regime'), s);
  }
});

test('gex-regime: not embedded: no role, load list, runner embed, head core or command', () => {
  for (const r of loadRoles(ROOT)) assert.ok(![...r.skills, ...r.index].includes('gex-regime'), r.name);
  const SL = require('../../scripts/lib/trading/skills-loaded');
  for (const k of ['REQUIRED_FOR_ENTRY', 'REQUIRED_AT_ENTRY', 'REQUIRED_FOR_COMPOSED']) assert.ok(!(SL[k] || []).includes('gex-regime'), k);
  const { cycleLoaded } = require('../../scripts/lib/autotrader');
  for (const harness of ['claude', 'codex', 'opencode', 'qwen']) assert.ok(!cycleLoaded({ harness }).includes('gex-regime'), harness);
  const SS = require('../../scripts/lib/situational-skills');
  assert.ok(!SS.SKILLS.includes('gex-regime'), 'no situational embed');
  assert.ok(!require('../../scripts/lib/head-prompt').CORE.includes('gex-regime'), 'not in the head core');
  for (const f of fs.readdirSync(path.join(ROOT, 'commands'))) assert.ok(!read(`commands/${f}`).includes('gex-regime'), f);
  // The head prompt does not list it: the code's line carries the pointer (gamma-line.js POINTER), and the gate requires the
  // lookup only when the briefing shows the line (the situational table, factsOnly).
  assert.deepStrictEqual(require('../../scripts/lib/head-prompt').headRequired().filter(x => x.skill === 'gex-regime'), []);
  assert.match(read('workspace/AGENTS.md'), /^- `gex-regime` \(skills\/gex-regime\/SKILL\.md\): Only with the code's gamma line, reads gamma as liquidity /m);
});
