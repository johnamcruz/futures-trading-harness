'use strict';

// The day's character is read in one vocabulary, present tense (curriculum step 3). Each test names the gap it closes:
// it fails on the base branch (3e343fc7b), passes here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseFrontmatter } = require('../../scripts/lib/frontmatter');
const R = require('../../scripts/lib/trading/read-steps');
const { daySoFarLine } = require('../../scripts/lib/trading/day-so-far');

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = t => t.replace(/\s+/g, ' ');
const DC = 'skills/day-context/SKILL.md';
const BB = 'skills/bar-briefing/SKILL.md';
const ANALYSTS = ['market-structure-analyst', 'trend-momentum-analyst', 'volume-liquidity-analyst'];

function printedWords() {
  const out = new Set();
  for (const [r, direction] of [['directional', 'up'], ['directional', 'down'], ['rotational', 'up'], ['mixed', 'down'], ['mixed', 'up']]) {
    out.add(/\): ((?:(?:directional|mixed) (?:up|down))|rotational):/.exec(daySoFarLine({ status: 'read', bars: 20, read: r, direction, efficiency: 0.8, score: 3.1, vwapCrosses: 1, rangeAtr: 6 }))[1]);
  }
  out.add(/\): (too early) \(/.exec(daySoFarLine({ status: 'too early', bars: 4, readFrom: 10, vwapCrosses: 0 }))[1]);
  return out;
}
const sorted = x => [...x].sort();
// The word list a skill writes: `directional up|down`, `rotational`, `mixed up|down`, `too early`, expanded to the printed words.
function listed(text, from) {
  const seg = flat(text).slice(flat(text).indexOf(from));
  const words = new Set();
  for (const m of seg.slice(0, 400).matchAll(/`(directional|mixed) up\|down`|`(rotational)`|`(too early)/g)) {
    if (m[1]) { words.add(`${m[1]} up`); words.add(`${m[1]} down`); } else words.add(m[2] || m[3]);
  }
  return words;
}

test('gap: analysts wrote a "Day type so far" line (trend | rotation | undecided), words no code prints; analysts never write context', () => {
  for (const a of ANALYSTS) {
    const body = parseFrontmatter(read(`agents/${a}.md`)).body;
    const out = body.slice(body.indexOf('## Output'));
    assert.doesNotMatch(out, /^[ \t]*(day type|day so far|day)\b[^\n]*:/im, `${a} output names the day`);
    assert.doesNotMatch(out, /\btrend \| rotation\b/, a);
  }
});

test('gap: the volume analyst taught a climax number (3+); the climax read is the absorption skill\'s', () => {
  const t = flat(read('agents/volume-liquidity-analyst.md'));
  assert.doesNotMatch(t, /relative volume 3\+/);
  assert.match(t, /Flag climax bars \(`absorption`\)/);
});

test('gap: day-context taught the head to paraphrase the Day so far line; the printed words are the only ones', () => {
  const t = read(DC);
  assert.doesNotMatch(t, /trending down so far|rotating so far|mixed so far/);
  assert.deepStrictEqual(sorted(listed(t, 'write its printed word')), sorted(printedWords()));
  assert.match(t, /- `mixed up\|down`: between/);
  assert.doesNotMatch(t, /- `mixed`/);
  for (const w of R.DAY_WORDS) assert.ok(printedWords().has(w), w);
});

test('gap: day-context\'s example Day lines used paraphrases; each grades cited in a READ block', () => {
  const ex = read(DC).slice(read(DC).indexOf('## Examples'));
  const lines = [...ex.matchAll(/-> (Day: .*)$/gm)].map(m => m[1].replace(/\s*\(a description.*\)$/, ''));
  assert.ok(lines.length >= 2, 'example Day lines');
  for (const l of lines) {
    const g = R.gradeRead(`READ:\n${l}, differs\nAt level: unknown\nLean: none inside bias none 100.00\nunknown: x\nPLAN:\n`);
    assert.strictEqual(g.steps.day.status, 'cited', l);
  }
});

test('gap: the day-type paragraph forecast ("often", "rotates back", "has made its move"); it is present tense and quotes the code\'s thresholds', () => {
  const t = flat(read(DC));
  const para = t.slice(t.indexOf('**The day so far**'), t.indexOf('**Day so far line**'));
  assert.ok(para.length > 200);
  for (const w of ['often', 'rotates back', 'has made its move']) assert.ok(!para.includes(w), w);
  assert.ok(para.includes('`normal variation up|down` (one side extended, under 2 IBs) is the label so far and becomes `trend` at 2 IBs'));
});

test('gap: bar-briefing listed `mixed` (the code prints `mixed up|down`); its list equals the printed words', () => {
  const t = read(BB);
  assert.deepStrictEqual(sorted(listed(t, '`directional up|down`')), sorted(printedWords()));
  assert.doesNotMatch(flat(t), /`mixed`/);
});
