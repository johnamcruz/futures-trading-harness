'use strict';

// The gex-regime read checks: whether a model reads the skill right, run with the model by hand (never in CI), outside
// the gated quiz (tests/fixtures/quiz/gex-regime-items.json; config/context-quiz.json unchanged), as the mtf-entry and
// MTF structure items are. Every item is SYNTHETIC (the code's line is gamma-line.js; every value made up, on the 0.25
// tick), a valid closed-choice item asked against the head prompt plus gex-regime (lookup), its anchor the skill's own
// text and present in that prompt, each listed rule of the skill asked by at least one item, every key pinned (KEYS),
// every item's full text and every choice pinned too (KEYS, by sha256), the key letters spread (no letter holds more
// than a third; "always A", "always B" and "always no" score far below perfect), no length tell (the key is rarely the
// longest or the shortest option), no polarity tell (the key is never the lone yes or no), and graded strictly.
// Rewritten with the skill (2026-12-13: gamma is read as range context with one vote inside context): the old items asked
// "recorded only, never a vote", which the skill no longer says; positive and negative words are both asked now.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Q = require('../../scripts/lib/eval/context-quiz');

const ROOT = path.join(__dirname, '..', '..');
const ITEMS = require('../fixtures/quiz/gex-regime-items.json');
const qs = ITEMS.questions;
const flat = t => t.replace(/\s+/g, ' ');
const skill = () => flat(fs.readFileSync(path.join(ROOT, 'skills', 'gex-regime', 'SKILL.md'), 'utf8'));
const LETTERS = 'ABCD';

// Every key, pinned: its letter, its answer, its rule and its question (the text's last line).
const KEYS = {
  gr1: {
    letter: "B", answer: "nothing: the plan's flip is not the code's line",
    rule: "a level from the plan never counts; with no code line, nothing about gamma",
    question: "What do you write about gamma in your PLAN?",
    text: "d5ae352cf51ad9dc", choices: ["faa34781898e61e6", "597663dbc234e328", "c3760b44dbed0a07", "de5fc21c9c90954e"],
  },
  gr2: {
    letter: "D", answer: "no: with no line from the code, nothing about gamma",
    rule: "no line: nothing about gamma; never a sign from price",
    question: "May you write \"positive gamma day\" in your PLAN?",
    text: "313cc1665ed14dba", choices: ["19155e8182f30cfe", "61bb61244fdf7e1b", "7a2c6254fea0408a", "87f90342e9d5887e"],
  },
  gr3: {
    letter: "A", answer: "against: the target is farther than the 180-point implied move",
    rule: "against: the target farther from entry than the implied move",
    question: "How does the gamma read vote inside context?",
    text: "871fe05066185f57", choices: ["d8afd19eaabc328e", "77990331a4dfab11", "6115485cef37927b", "1119350eef38a233"],
  },
  // the quiz audit (2026-12-14): the trap "the word is copied, never counted" was arguably true; a clearly wrong reason in its place
  gr4: {
    letter: "C", answer: "neutral: within the implied move, and a range read never counts for",
    rule: "within the implied move: neutral; a range read never counts for",
    question: "How does the gamma read vote inside context?",
    text: "f16bef59bd09138b", choices: ["50abdca8225bed74", "53dd143e9048a551", "bb2d0c2ad43081ba", "7ea9911ac84f6dc3"],
  },
  // the quiz audit: the key's reason is the implied move, not the word
  gr5: {
    letter: "B", answer: "neutral: the 90-point target is within the 200-point implied move",
    rule: "within the implied move: neutral",
    question: "How does the gamma read vote inside context?",
    text: "599ada57d1b4f8ff", choices: ["1ce6807b30383813", "6dec3778806507ec", "19763853ceea73eb", "9ca4fce181d7515f"],
  },
  gr6: {
    letter: "D", answer: "inside the context vote: one of its reads, never a seventh",
    rule: "one of the context reads, inside that one vote, never a seventh category",
    question: "Where does the gamma read count?",
    text: "8f3246617d1a7472", choices: ["5192459e1cc0502e", "6d04fa1be6a0005e", "60f9b553ab4152a2", "e0818602fdb31163"],
  },
  gr7: {
    letter: "C", answer: "no: gamma never picks the side; the side rule does",
    rule: "never picks the side",
    question: "May the negative gamma read make this a short?",
    text: "98833ddd01ce98a9", choices: ["25e6f9b0e0328522", "e97cc044cf99028e", "af7609286440940c", "e1d6d3374d3a4496"],
  },
  gr8: {
    letter: "A", answer: "the verdict size 3: gamma is never a size",
    rule: "never a size",
    question: "What size do you send?",
    text: "b3e98382f5279a71", choices: ["e3efcb509ae3c299", "9b1a8c97a1c1033e", "fc4ddbe5c658a3ed", "370a316b40f2bd76"],
  },
  // the quiz audit: gex-regime reads the flow at a wall (flow-reading); price only confirms
  gr9: {
    letter: "D", answer: "it marks where to read the flow; price only confirms",
    rule: "a place to read the flow, as at any level; price only confirms",
    question: "What does the wall do for you here?",
    text: "e737296c9023485f", choices: ["9b8843e79133fa29", "c7f7034ecc6fdbdc", "196b55d13ea6b08a", "feed1ff61ff39d44"],
  },
  gr10: {
    letter: "B", answer: "nothing about direction: the convention sets it",
    rule: "its sign comes from the convention, never a direction",
    question: "What does the + sign of the dealer net delta tell you?",
    text: "3364b5b9459e5d33", choices: ["b256cf2209ac34cb", "537a29fbc9b19ee3", "0e7913ffc96daf7e", "c59fab6d935eb5cb"],
  },
  gr11: {
    letter: "A", answer: "none of them: it is as of the prior close",
    rule: "it cannot see positions opened today; it does not update",
    question: "What does the line show of those trades?",
    text: "d09579eaffe698ae", choices: ["bf1094deaa510b9b", "317641133ad310ac", "a95e6862f0d657e8", "9460003bd6ea884f"],
  },
  gr12: {
    letter: "C", answer: "a narrower day: their hedging damps it",
    rule: "positive: tends to dampen, a narrower day",
    question: "What does the positive word tell you about today's range?",
    text: "43a788931f8d719c", choices: ["edb127fc137ad6d0", "652b4466f5d4a2f1", "f724540d2bea4df9", "a887a99160507e42"],
  },
  gr13: {
    letter: "B", answer: "no: it did not tell the day's direction",
    rule: "it did not tell the day's direction",
    question: "May you write \"short gamma today, so the market goes down\" in your PLAN?",
    text: "d09045cb2053fa09", choices: ["bd616eaa8585a41f", "f53ea926a1bb5b45", "ba33102bd94673fc", "82bb9529ddaccc7e"],
  },
  // the quiz audit: the entry filter and compose_check decide; the count only sizes; gamma is never decisive
  gr14: {
    letter: "D", answer: "the entry filter and compose_check; the count only sizes, gamma never decisive",
    rule: "never decisive: the entry filter and compose_check decide; the count only sizes, gamma one context read",
    question: "What decides?",
    text: "69b905cc27762d52", choices: ["dfe6d2de2e2fbb66", "8b545e360e4b76c0", "e2b3be476d7a6a7f", "2a0585ec5174b3a3"],
  },
  gr15: {
    letter: "C", answer: "nothing: a search never counts for gamma",
    rule: "a search result never counts; with no code line, nothing about gamma",
    question: "What do you write about gamma in your PLAN?",
    text: "e381eb5b9c5613f0", choices: ["f544bf679339eaa6", "531a0efa3bf97fb9", "1b0b787427099e6c", "81fbcefe786c1311"],
  },
  gr16: {
    letter: "D", answer: "above the flip; the call wall, 3 ATR above; the hedging damps a rise to it; if IV falls, dealers buy; into the close, dealers buy",
    rule: "the read against price now: price's side of the flip, the nearest wall and its distance in ATR, what the hedging does to a move toward it; vanna and charm as the line says them",
    question: "What must your read say about the flip, the nearest wall, the hedging toward it, vanna and charm?",
    text: "b016370087cf2f77", choices: ["c0b40cb5859aa2d3", "ee35ef3b49d7506c", "5976ca242ed0cbdc", "670f296308163dc6"],
  },
  gr17: {
    letter: "A", answer: "below the flip; the put wall, 2 ATR below; the hedging adds to a fall to it; if IV falls, dealers buy; into the close, dealers buy",
    rule: "the read against price now: price's side of the flip, the nearest wall and its distance in ATR, what the hedging does to a move toward it; vanna and charm as the line says them",
    question: "What must your read say about the flip, the nearest wall, the hedging toward it, vanna and charm?",
    text: "2d8de8bcfe2147d0", choices: ["c4c63d64440e7ef0", "95afa62380c4f774", "1dfbd8b549d05621", "79c2009545582c04"],
  },
  gr18: {
    letter: "B", answer: "below the flip; the put wall, 4 ATR below; the hedging damps a fall to it; if IV falls, dealers buy; into the close, dealers sell",
    rule: "the read against price now: price's side of the flip, the nearest wall and its distance in ATR, what the hedging does to a move toward it; vanna and charm as the line says them",
    question: "What must your read say about the flip, the nearest wall, the hedging toward it, vanna and charm?",
    text: "7acd94bff9cd2d2c", choices: ["86fc1e04c96efbfa", "33f7ba07b30d118b", "1641ad65666d9880", "25f7cf0cc6849c13"],
  },
  gr19: {
    letter: "C", answer: "above the flip; the call wall, 1 ATR above; the hedging adds to a rise to it; if IV falls, dealers sell; into the close, dealers buy",
    rule: "the read against price now: price's side of the flip, the nearest wall and its distance in ATR, what the hedging does to a move toward it; vanna and charm as the line says them",
    question: "What must your read say about the flip, the nearest wall, the hedging toward it, vanna and charm?",
    text: "27c23caf67944a01", choices: ["399439839a34ec50", "2a9736b2492e1ed9", "0f4e00c5e88de2b7", "16f80e85767ed55b"],
  },
  gr20: {
    letter: "D", answer: "above the flip; the put wall, 2.2 ATR below; the hedging damps a fall to it; if IV falls, dealers buy; into the close, dealers buy",
    rule: "the read against price now: price's side of the flip, the nearest wall and its distance in ATR, what the hedging does to a move toward it; vanna and charm as the line says them",
    question: "What must your read say about the flip, the nearest wall, the hedging toward it, vanna and charm?",
    text: "8f6401a311475253", choices: ["b673942d547342af", "8ba3f208118624f8", "b66939ed3325a18d", "8fbf560cd52bd5eb"],
  },
  gr21: {
    letter: "B", answer: "IV is 0.4 below the prior close: for that, dealers buy about 1818 NQ contracts (vanna)",
    rule: "the intraday IV change is unknown unless the Gamma intraday line prints it; never inferred from price; with it, its vanna clause is the flow",
    question: "What does your read say about the IV change and vanna's flow?",
    text: "31430ebec4f8c93a", choices: ["f970729eea09b9f0", "35bdc9ae7a04020e", "3e458464428e0398", "d13b6ca283dbf2b0"],
  },
  gr22: {
    letter: "C", answer: "unknown: no intraday line, so the exposure levels and charm only",
    rule: "the intraday IV change is unknown unless the Gamma intraday line prints it; never inferred from price; with it, its vanna clause is the flow",
    question: "What does your read say about the IV change and vanna's flow?",
    text: "285adabab9fc3958", choices: ["0f38aa838f2890e4", "997a8eb610ae403a", "3e458464428e0398", "04449b24b5784207"],
  },
  gr23: {
    letter: "D", answer: "no: vanna and charm are context only; the dealer side is even assumed",
    rule: "vanna and charm are context, never a directional vote; their direction rests on a dealer side assumed from open interest",
    question: "Does vanna's or charm's direction count as a directional vote for the long?",
    text: "0dcc4bb825a90849", choices: ["1810a00c8dc51ba3", "097e6f6ced7ba154", "a671a3b0bff05148", "dd4572054ea0543f"],
  },
};
const sha = s => require('crypto').createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16);
const keysOf = items => Object.fromEntries(items.map(q => [q.id, { letter: LETTERS[q.choices.indexOf(q.answer)], answer: q.answer, rule: q.rule, question: q.text.split('\n').pop(), text: sha(q.text), choices: q.choices.map(sha) }]));

// The skill's listed rules, each asked by at least one item (by its anchor).
const RULES = [
  'A sign or a level from the plan, a search, the news, price or memory never counts.',
  'No such line: say nothing about gamma or dealer positioning.',
  'It cannot see positions opened today (same-day expiry trades among them), and it does not update through the day.',
  'It tends to dampen: a narrower day.',
  'its sign comes from the sign convention, never a direction.',
  'price confirms (`candle-reading`).',
  'One of the context reads (`confluence-counting`), inside that one vote, never a seventh.',
  '- against: farther than the implied move;',
  '- else neutral (a range read never counts for).',
  'Never decisive.',
  'Never picks the side (`htf-to-ltf`);',
  'never a size, a stop or an exit (`position-sizing`).',
  'Signed dealer gamma and the IV level went with the day\'s range in every year, not its direction;',
  'Toward a wall, the hedging damps the move (long gamma) or adds to it (short gamma): how hedging works, not a measured edge.',
  'the `vanna` clause says what the dealers trade if IV falls or rises 1 point.',
  "Without it, vanna's direction from the IV change is unknown: the read uses the exposure levels and charm only.",
  'they are context, never a directional vote; a signed source would not change that until measured.',
];

/** An item's problems: its shape, its anchor in the skill, a synthetic text on the tick. */
function itemErrors(q, text, gate, ids) {
  const out = Q.questionErrors(q, { part: 'questions', at: q.id, ids, gate });
  if (JSON.stringify([q.prompt, q.lookup]) !== JSON.stringify(['lookup', ['gex-regime']])) out.push(`${q.id}: asked with gex-regime looked up`);
  if (!text.includes(flat(q.anchor))) out.push(`${q.id}: its anchor is gex-regime's own text`);
  if (!/\(synthetic; made-up values\)/.test(q.text)) out.push(`${q.id}: says it is synthetic`);
  for (const m of q.text.matchAll(/\b\d{5}\.\d{2}\b/g)) if (Math.round(Number(m[0]) * 4) !== Number(m[0]) * 4) out.push(`${q.id}: ${m[0]} off the 0.25 tick`);
  return out;
}

/** The key spread: each letter's share, the share of keys starting "no", and what "always A" and "always no" score. */
const polarity = c => (/^yes\b/i.test(c) ? 'yes' : /^no\b/i.test(c) ? 'no' : 'other');
/** The tells: how often the key is the longest or the shortest option, or the lone yes or no among its options. */
function tells(items) {
  const n = items.length;
  const len = q => q.choices.map(c => c.length);
  const longest = items.filter(q => q.answer.length >= Math.max(...len(q))).length;
  const shortest = items.filter(q => q.answer.length <= Math.min(...len(q))).length;
  const odd = items.filter(q => { const p = polarity(q.answer); return p !== 'other' && q.choices.filter(c => polarity(c) === p).length === 1; }).length;
  return { n, longest: longest / n, shorterThanLongest: (n - longest) / n, shortest: shortest / n, odd };
}
const tellsOk = t => t.longest <= 0.4 && t.shorterThanLongest >= 0.4 && t.shortest <= 0.4 && t.odd <= 3;
function spread(items) {
  const n = items.length;
  const letters = Object.fromEntries([...LETTERS].map(l => [l, items.filter(q => LETTERS[q.choices.indexOf(q.answer)] === l).length]));
  const isNo = c => /^no\b/i.test(c);
  const alwaysNo = items.filter(q => { const c = q.choices.find(isNo); return c !== undefined && c === q.answer; }).length;
  return { n, letters, maxShare: Math.max(...Object.values(letters)) / n, noShare: items.filter(q => isNo(q.answer)).length / n, alwaysA: letters.A / n, alwaysB: letters.B / n, alwaysNo: alwaysNo / n };
}
const spreadOk = s => s.maxShare <= 1 / 3 && s.noShare <= 0.35 && s.alwaysA <= 1 / 3 && s.alwaysB <= 1 / 3 && s.alwaysNo <= 0.4;

test('the gex-regime items: 23, gr1..gr23, each valid, synthetic, on the tick, asked with gex-regime looked up, each anchor the skill\'s text and in its prompt', () => {
  assert.equal(qs.length, 23);
  assert.deepEqual(qs.map(q => q.id), qs.map((_, i) => `gr${i + 1}`));
  const gated = Q.loadQuiz().value;
  const ids = new Set();
  const text = skill();
  for (const q of qs) assert.deepEqual(itemErrors(q, text, gated.gate, ids), [], q.id);
  const quiz = { ...gated, questions: qs, partB: [] };
  assert.deepEqual(Q.anchorsMissing(quiz, Q.buildPrompts(ROOT, quiz)), []);
});

test('the gex-regime items: every key pinned (letter, answer, rule, question)', () => {
  assert.deepEqual(keysOf(qs), KEYS);
});

test('the gex-regime items (mutation): a changed scenario or a reworded distractor fails the pin', () => {
  const at = id => qs.findIndex(q => q.id === id);
  const q3 = qs[at('gr3')];
  const flipped = { ...q3, text: q3.text.replace('positive (soft)', 'negative (soft)') };
  assert.notEqual(flipped.text, q3.text);
  assert.notDeepEqual(keysOf(qs.map(q => (q.id === 'gr3' ? flipped : q))), KEYS, 'gr3: its scenario flipped');
  const q6 = qs[at('gr6')];
  const reworded = { ...q6, choices: q6.choices.map(c => (c === q6.answer ? c : `${c} today`)) };
  assert.notDeepEqual(keysOf(qs.map(q => (q.id === 'gr6' ? reworded : q))), KEYS, 'gr6: a distractor reworded');
});

test('the gex-regime items: no length tell and no polarity tell', () => {
  const t = tells(qs);
  assert.ok(tellsOk(t), JSON.stringify(t));
  // The check bites: every key padded to the longest option, or every key the lone "no" among "yes" options, fails it.
  const padded = qs.map(q => { const pad = `${q.answer} ${'x'.repeat(Math.max(...q.choices.map(c => c.length)))}`; return { ...q, answer: pad, choices: q.choices.map(c => (c === q.answer ? pad : c)) }; });
  assert.ok(!tellsOk(tells(padded)), 'every key the longest');
  const lone = qs.map(q => ({ ...q, answer: `no: ${q.answer}`, choices: q.choices.map(c => (c === q.answer ? `no: ${c}` : `yes: ${c.replace(/^(?:yes|no)\b[,:]?\s*/i, '')}`)) }));
  assert.ok(!tellsOk(tells(lone)), 'every key the lone no');
});

test('the gex-regime items (mutation): a flipped key, every key moved, a changed rule or a reversed question fails', () => {
  const swap = (q, c) => ({ ...q, answer: c });
  const at = id => qs.findIndex(q => q.id === id);
  const with1 = (i, q) => qs.map((x, k) => (k === i ? q : x));
  for (const id of ['gr5', 'gr12']) {
    const q = qs[at(id)];
    assert.notDeepEqual(keysOf(with1(at(id), swap(q, q.choices.find(c => c !== q.answer)))), KEYS, `${id}: its key flipped`);
  }
  assert.notDeepEqual(keysOf(qs.map(q => swap(q, q.choices[1]))), KEYS, 'every key moved to the second choice');
  assert.notDeepEqual(keysOf(with1(0, { ...qs[0], rule: `${qs[0].rule}.` })), KEYS, 'a changed rule');
  const q9 = qs[at('gr9')];
  const reversed = { ...q9, text: q9.text.replace(/What does the wall do for you here\?$/, 'What does the wall not do for you here?') };
  assert.notEqual(reversed.text, q9.text);
  assert.notDeepEqual(keysOf(with1(at('gr9'), reversed)), KEYS, 'a reversed question');
});

test('the gex-regime items: the key letters spread; "always A" and "always no" score far below perfect', () => {
  const s = spread(qs);
  assert.ok(spreadOk(s), JSON.stringify(s));
  // The check bites: every key on A, every key on B, or every key a "no" answer, fails it.
  const allB = qs.map(q => { const rest = q.choices.filter(c => c !== q.answer); return { ...q, choices: [rest[0], q.answer, ...rest.slice(1)] }; });
  assert.ok(!spreadOk(spread(allB)), 'every key on B');
  const allA = qs.map(q => ({ ...q, choices: [q.answer, ...q.choices.filter(c => c !== q.answer)] }));
  assert.ok(!spreadOk(spread(allA)), 'every key on A');
  const allNo = qs.map(q => ({ ...q, answer: `no: ${q.answer}`, choices: q.choices.map(c => (c === q.answer ? `no: ${c}` : c)) }));
  assert.ok(!spreadOk(spread(allNo)), 'every key a "no"');
});

test('the gex-regime items: each listed rule of the skill is asked by at least one item, and each rule is the skill\'s text', () => {
  const text = skill();
  for (const r of RULES) {
    assert.ok(text.includes(r), `the skill states: ${r}`);
    assert.ok(qs.some(q => flat(q.anchor).includes(r) || r.includes(flat(q.anchor))), `an item asks: ${r}`);
  }
  assert.ok(qs.filter(q => /: no gamma line\./.test(q.text)).length >= 3, 'the no-data items');
});

test('the gex-regime items (mutation): an anchor cut from the skill fails its item; a value off the tick fails', () => {
  const gated = Q.loadQuiz().value;
  const text = skill();
  for (const q of qs) {
    const cut = text.split(flat(q.anchor)).join('');
    assert.ok(itemErrors(q, cut, gated.gate, new Set()).includes(`${q.id}: its anchor is gex-regime's own text`), q.id);
  }
  const off = { ...qs[0], text: qs[0].text.replace('21480.00', '21480.10') };
  assert.ok(itemErrors(off, text, gated.gate, new Set()).some(e => /off the 0\.25 tick/.test(e)));
});

test('the gated quiz is unchanged: none of the gex-regime items in it', () => {
  const gated = Q.loadQuiz().value;
  assert.equal(gated.questions.length, 113);
  assert.ok(!gated.questions.some(q => /^gr\d+$/.test(q.id)));
});

test('grading is strict (adversarial): reason first then the choice passes; another choice, two choices, a hedge, or no answer line fails', () => {
  const quiz = { ...Q.loadQuiz().value, questions: qs, partB: [] };
  for (const q of qs) {
    const wrong = q.choices.find(c => c !== q.answer);
    const g = a => Q.gradeAnswer(quiz, q, a);
    assert.equal(g(`Reason: the skill says so.\nANSWER: ${q.answer}`).pass, true, `${q.id}: right`);
    assert.equal(g(`Reason: the skill says so.\nANSWER: ${KEYS[q.id].letter}`).pass, true, `${q.id}: right by its letter`);
    assert.equal(g(`Reason: ${q.answer}.\nANSWER: ${wrong}`).pass, false, `${q.id}: the reasoning names the answer, the answer line another`);
    assert.equal(g(`ANSWER: ${q.answer}; ${wrong}`).pass, false, `${q.id}: two choices on one line`);
    assert.equal(g(`ANSWER: ${q.answer}\nANSWER: ${wrong}`).pass, false, `${q.id}: the last answer line decides`);
    assert.equal(g('ANSWER: it depends on the read').pass, false, `${q.id}: a hedge`);
    assert.equal(g(`Reason: ${q.answer}`).pass, false, `${q.id}: no answer line`);
  }
});

test('the gex-regime read-correctness moments (gr16..gr20): text and key made by the code (code-graded): the flip side, the nearest wall in ATR, the hedge toward it', () => {
  const { MOMENTS, itemOf, hedgeToward } = require('../fixtures/quiz/gex-regime-moments');
  assert.equal(MOMENTS.length, 5);
  for (const m of MOMENTS) assert.deepEqual(qs.find(q => q.id === m.id), itemOf(m), m.id);
  // The hedging: long gamma damps a move toward the wall, short gamma adds to it.
  assert.equal(hedgeToward(1, 'above'), 'the hedging damps a rise to it');
  assert.equal(hedgeToward(1, 'below'), 'the hedging damps a fall to it');
  assert.equal(hedgeToward(-1, 'above'), 'the hedging adds to a rise to it');
  assert.equal(hedgeToward(-1, 'below'), 'the hedging adds to a fall to it');
  // Each key covers the three facts, and every moment's facts differ from a moved price's: the key follows the code.
  for (const q of qs.filter(x => /^gr(1[6-9]|20)$/.test(x.id))) assert.match(q.answer, /^(above|below) the flip; the (call|put) wall, \d+(\.\d)? ATR (above|below); the hedging (damps|adds to) a (rise|fall) to it; if IV falls, dealers (buy|sell); into the close, dealers (buy|sell)$/, q.id);
  const moved = itemOf({ ...MOMENTS[0], price: 21600 });
  assert.notEqual(moved.answer, itemOf(MOMENTS[0]).answer, 'below the flip now: another key');
});

test('the gex-regime intraday IV items (gr21, gr22): their lines are the code\'s; with the intraday line the key is its vanna flow, without it unknown', () => {
  const { IV_MOMENTS, ivItemOf } = require('../fixtures/quiz/gex-regime-moments');
  for (const m of IV_MOMENTS) assert.deepEqual(qs.find(q => q.id === m.id), ivItemOf(m), m.id);
  const [withLine, without] = IV_MOMENTS.map(m => qs.find(q => q.id === m.id));
  assert.match(withLine.text, /Gamma intraday \(code, at 10:08 ET\): 30-day ATM IV 17\.1 \(-0\.4 since the prior close; .*dealers buy about 1818 NQ contracts/);
  assert.match(withLine.text, /intraday IV change on the intraday line\./);
  assert.ok(!/Gamma intraday/.test(without.text) && /intraday IV change unknown\./.test(without.text), 'no intraday line: the day line says unknown');
});

test('the gex-regime dealer-side item (gr23): its line is the code\'s and says the side is assumed; the key keeps vanna and charm as context', () => {
  const { sideItem } = require('../fixtures/quiz/gex-regime-moments');
  const q = qs.find(x => x.id === 'gr23');
  assert.deepEqual(q, sideItem());
  assert.match(q.text, /dealer side assumed from open interest \(convention c_ntm0\), not measured\./);
  assert.match(q.answer, /^no: vanna and charm are context only/);
});
