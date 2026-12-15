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
const { dayType, openingType } = require('../../scripts/lib/trading/day-context');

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
  out.add(/^- Day so far: (unknown) \(/.exec(daySoFarLine({ status: 'unknown', reason: 'no RTH bars' }))[1]);
  return out;
}
const sorted = x => [...x].sort();
// The word list a skill writes: `directional up|down`, `rotational`, `mixed up|down`, `too early`, expanded to the printed words.
function listed(text, from) {
  const seg = flat(text).slice(flat(text).indexOf(from));
  const words = new Set();
  for (const m of seg.slice(0, 400).matchAll(/`(directional|mixed) up\|down`|`(rotational)`|`(too early)|`(unknown)/g)) {
    if (m[1]) { words.add(`${m[1]} up`); words.add(`${m[1]} down`); } else words.add(m[2] || m[3] || m[4]);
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

test('gap: the volume analyst taught a climax number (3+); the climax read is the exhaustion skill\'s (the owner, 2026-12-14: one owner per flow concept)', () => {
  const t = flat(read('agents/volume-liquidity-analyst.md'));
  assert.doesNotMatch(t, /relative volume 3\+/);
  assert.match(t, /Flag climax bars \(`exhaustion`\)/);
});

test('gap: day-context taught the head to paraphrase the Day so far line; the printed words are the only ones', () => {
  const t = read(DC);
  assert.doesNotMatch(t, /trending down so far|rotating so far|mixed so far/);
  assert.deepStrictEqual(sorted(listed(t, 'write its printed word')), sorted(printedWords()));
  assert.match(t, /- `mixed up\|down`: between/);
  assert.doesNotMatch(t, /- `mixed`/);
  for (const w of R.DAY_WORDS) assert.ok(printedWords().has(w), w);
  assert.ok(printedWords().has('unknown'));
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
});

test('gap: bar-briefing listed `mixed` (the code prints `mixed up|down`); its list equals the printed words', () => {
  const t = read(BB);
  assert.deepStrictEqual(sorted(listed(t, '`directional up|down`')), sorted(printedWords()));
  assert.doesNotMatch(flat(t), /`mixed`/);
});

// What the code decides, probed (never restated): the extension, in IBs, at which a day turns trend, with and without an ADR.
function thresholds() {
  const ib = 10;
  const at = (ext, adr) => dayType(110, 100, 110 + ext, 100, adr);
  const flip = adr => { for (let k = 0.01; k < 10; k += 0.01) if (at(ib * k, adr).startsWith('trend')) return Math.round(k * 100) / 100; return null; };
  let narrowBelow = null; // the IB-to-ADR ratio under which one IB is already a trend (the first ratio that is not)
  for (let c = 1; c < 100 && narrowBelow === null; c += 1) if (!at(ib, ib / (c / 100)).startsWith('trend')) narrowBelow = c / 100;
  return { ibs: flip(null), narrowIbs: flip(ib / (narrowBelow - 0.01)), narrowBelow, neutral: dayType(110, 100, 112, 98), nv: dayType(110, 100, 112, 100) };
}
const dayTypePara = () => { const t = flat(read(DC)); return t.slice(t.indexOf('**The day so far**'), t.indexOf('**Day so far line**')); };

test('gap: "normal variation ... becomes trend at 2 IBs" was incomplete (1 IB from a narrow IB; neutral when the other side extends); the thresholds are the code\'s', () => {
  const th = thresholds();
  assert.strictEqual(th.neutral, 'neutral');
  assert.strictEqual(th.nv, 'normal variation up');
  const p = dayTypePara();
  assert.ok(p.includes(`one side extended ${th.ibs} IBs, or ${th.narrowIbs} IB from an IB under ${th.narrowBelow} ADR`), `${th.ibs} / ${th.narrowIbs} / ${th.narrowBelow}`);
  assert.match(p, /`normal variation up\|down`[^;]*`trend` once past that, `neutral` once the other side extends/);
});

test('gap: the day-type words are the code\'s printed strings (`inside the initial balance`, `neutral`, `trend up|down`), not "balance", "a neutral day", "trend day up"', () => {
  const printed = [dayType(110, 100, 109, 101), dayType(110, 100, 112, 98), dayType(110, 100, 130, 100), dayType(110, 100, 100, 79), dayType(110, 100, 112, 100)];
  assert.ok(printed.includes('inside the initial balance') && printed.includes('trend up') && printed.includes('trend down'));
  const t = flat(read(DC));
  assert.ok(t.includes('`inside the initial balance`') && t.includes('`trend up|down`') && t.includes('`neutral`'));
  assert.doesNotMatch(t, /is balance|a neutral day|trend day/);
});

test('gap: the earliest day-character cue (the open) had no present-tense teaching; it quotes the briefing\'s printed words', () => {
  const drive = openingType({ o: 100, h: 110, l: 100, c: 108, th: 5, tl: 0 });
  assert.strictEqual(drive, 'open-drive up');
  const p = dayTypePara();
  assert.ok(p.includes('`open-drive up|down`, after any open against the prior range (`above|below the prior range`, `inside the prior value area`), is one-sided so far'));
  assert.doesNotMatch(p, /after an open `above\|below the prior range` is/);
  const src = read('scripts/lib/trading/day-context.js');
  for (const w of ['above the prior range', 'below the prior range', 'inside the prior value area', 'open-drive']) assert.ok(src.includes(w), w);
  assert.doesNotMatch(p, /\boften\b|rotates back|made its move/);
});

test('gap: "never a paraphrase" is the instruction and no example breaks it', () => {
  const t = flat(read(DC));
  assert.ok(t.includes('write its printed word in your read'));
  assert.ok(t.includes('never a paraphrase'));
  const ex = read(DC).slice(read(DC).indexOf('## Examples'));
  for (const m of ex.matchAll(/-> Day: (.*)$/gm)) assert.ok([...printedWords()].some(w => m[1].startsWith(w)), m[1]);
  assert.doesNotMatch(ex, /so far"|"trending|"rotating/);
});

test('gap: the volume analyst\'s step 3 asked for VWAP crosses and the read, with no Output line to carry them; the step matches its output', () => {
  const body = parseFrontmatter(read('agents/volume-liquidity-analyst.md')).body;
  const step3 = body.slice(body.indexOf('3. VWAP'), body.indexOf('4. Participation'));
  const out = body.slice(body.indexOf('## Output'));
  assert.ok(step3.length > 0 && step3.length < 300, 'step 3 stays shorter than the 330 bytes it was');
  assert.doesNotMatch(step3, /the closes crossing|many = rotation|few = trend|rthCrossesLast30/);
  assert.match(step3, /for the Bias line/);
  assert.doesNotMatch(out, /^VWAP/m);
});

test('gap: the READ Day slot had no place for the opening type; the template names it and the grader accepts such a Day line', () => {
  const ts = read('skills/trade-session/SKILL.md');
  const tpl = /```text\nREAD:\n([^`]*)```/.exec(ts)[1].split('\n');
  // feat/flow-first: the pre-open hypothesis held or changed (day-context) sits before the Market state clause.
  assert.match(tpl[0], /^Day: <[^>]+>, <its printed numbers>, opening type if printed; hypothesis held\|changed; Market state class/);
  const day = 'directional down, efficiency 0.8, RTH VWAP crosses 1, opening type open-drive down; Market state class trend-down, matches';
  assert.strictEqual(R.gradeRead(`READ:\nDay: ${day}\nAt level: unknown\nLean: none inside bias none 100.00\nunknown: x\nPLAN:\n`).steps.day.status, 'cited');
  assert.ok(openingType({ o: 100, h: 100, l: 90, c: 92, th: 0, tl: 5 }) === 'open-drive down');
});

test('gap: the branch argued the number against the printed word; day-context says never a paraphrase or your reading of the number', () => {
  assert.ok(flat(read(DC)).includes('never a paraphrase or your reading of the number'));
});

test('gap: the RTH VWAP cross count had no gloss; the briefing prints it and day-context (the one home) says what it corroborates', () => {
  const line = daySoFarLine({ status: 'read', bars: 20, read: 'rotational', direction: 'up', efficiency: 0.2, score: 0.9, vwapCrosses: 7, rangeAtr: 6 });
  assert.match(line, /RTH VWAP crosses 7/);
  assert.ok(flat(read(DC)).includes('RTH VWAP crosses: many = rotation, few = trend; corroboration, never a trigger'));
  for (const f of ['skills/vwap-volume-profile/SKILL.md', 'skills/bar-briefing/SKILL.md', 'skills/trade-session/SKILL.md']) assert.doesNotMatch(flat(read(f)), /VWAP crosses: many = rotation/, f);
});

test('gap: the volume analyst\'s step 3 named the regime\'s session count with no output to carry it; it reads no regime field', () => {
  const body = parseFrontmatter(read('agents/volume-liquidity-analyst.md')).body;
  assert.doesNotMatch(body, /sessionVwapCrosses|session count/);
});

// Step B (curriculum step 3): the printed `directional` word is the day's character now; the IB label never vetoes it.
const dirBullet = () => { const t = flat(read(DC)); const i = t.indexOf('- `directional up|down`'); return t.slice(i, t.indexOf('- `rotational`', i)); };

test('gap: the `directional up|down` bullet never said the word is the day\'s character; it keeps it while the word holds', () => {
  const b = dirBullet();
  assert.match(b, /the day's character now is one-sided that way/);
  assert.match(b, /Keep it while the word holds/);
});

test('gap: the IB label vetoed the printed word (121 of 245 missed checkpoints); the labels the code prints never cancel it', () => {
  const b = dirBullet();
  assert.ok(dayType(110, 100, 112, 100).startsWith('normal variation') && dayType(110, 100, 109, 101) === 'inside the initial balance');
  assert.match(b, /`normal variation`, `inside the initial balance` or no IB yet never cancel it/);
});

test('gap: the character has an end; it drops when the word turns a word the code prints for a two-sided morning', () => {
  const b = dirBullet();
  assert.ok(printedWords().has('mixed up') && printedWords().has('rotational'));
  assert.match(b, /Drop it the cycle the word turns `mixed up\|down` or `rotational`/);
});

test('gap: the example carried "(a description, not a forecast)", which the model quoted as its veto; it is gone', () => {
  const ex = read(DC).slice(read(DC).indexOf('## Examples'));
  assert.doesNotMatch(flat(ex), /a description, not a forecast/);
  assert.match(ex, /-> Day: directional down, x sqrt\(bars\) 1\.55\n/);
});

// Step B2: on chop mornings the branch arm's one-sided calls on a non-`directional` printed word (11 of 60 replicates) read the IB extension,
// where price sits or the net move over the word. The weaker words say what they allow: no one-sided call.
const bullet = (from, to) => { const t = flat(read(DC)); const i = t.indexOf(from); return t.slice(i, t.indexOf(to, i + 1)); };
const rotBullet = () => bullet('- `rotational`', '- `mixed up|down`');
const mixedBullet = () => bullet('- `mixed up|down`', '- `too early');
const earlyBullet = () => bullet('- `too early', 'The day\'s move is');

test('gap: `rotational` did not say it is two-sided; it is two-sided so far', () => {
  assert.match(rotBullet(), /under 0\.34: two-sided so far: back and forth/);
});

test('gap: `mixed up|down` was "neither yet" (read as a lean to call); it is no call yet, a lean only on a printed fact', () => {
  const b = mixedBullet();
  assert.match(b, /between: no one-sided call yet/);
  assert.match(b, /a tilt of the Day read needs a printed fact/);
  assert.doesNotMatch(b, /neither yet/);
});

test('gap: `too early` was "no read"; it means no one-sided day call yet, and the read says `too early`', () => {
  const b = earlyBullet();
  assert.match(b, /no one-sided day call yet: say `too early`/);
  assert.match(b, /Reads on few bars are mostly noise\./);
});

test('gap: the directional bullet called `mixed` two-sided now; mixed is no call, only `rotational` is two-sided', () => {
  const b = dirBullet();
  assert.doesNotMatch(b, /two-sided now/);
  assert.match(b, /Drop it the cycle the word turns `mixed up\|down` or `rotational` \(no one-sided call then\)/);
});

test('gap: the weaker-word bullets are present tense and add no forecast word or threshold the code does not print', () => {
  for (const b of [rotBullet(), mixedBullet(), earlyBullet()]) {
    assert.doesNotMatch(b, /\b(will|likely|expect\w*|often|forecast\w*|later|next|probably|soon|turns? into)\b/i);
  }
  assert.ok(rotBullet().includes('0.34') && /0\.75/.test(dirBullet()));
});

// Step B2 review fixes.
const TUN = require('../../scripts/lib/tunables');
const readOf = bars => daySoFarLine({ status: 'read', bars, read: 'rotational', direction: 'up', efficiency: 0.2, score: 0.9, vwapCrosses: 3, rangeAtr: 4 });

test('gap: the mixed bullet said "a lean" (the READ\'s Lean slot follows the bias) and "outside prior value" (not printed); it says a tilt of the Day read, the printed words, and where the Lean follows', () => {
  const b = mixedBullet();
  assert.doesNotMatch(b, /a lean that way/);
  assert.match(b, /a tilt of the Day read needs a printed fact \(the extension past the IB, `N closes in a row above\|below prior value`\)/);
  assert.match(b, /The READ's `Lean:` follows the bias \(`trade-session`\)\./);
  const src = read('scripts/lib/trading/briefing.js');
  assert.ok(src.includes('closes in a row') && src.includes('prior value`'), 'the printed words');
  assert.doesNotMatch(b, /outside prior value/);
  assert.ok(flat(read('skills/trade-session/SKILL.md')).includes('Lean is toward the setup, never the decision'));
});

test('gap: 10:00 to 10:15 was undefined (the code prints a real word from bar 10); one rule, stated once, for directional and rotational alike', () => {
  const minBars = TUN.analysis().daySoFar.minBars;
  assert.strictEqual(minBars, 10);
  assert.match(readOf(minBars), /\): rotational:/); // a real word at bar 10 = 10:00 ET on 3m bars
  const t = flat(read(DC));
  const rule = 'from 10:00 ET (bar 10) write the printed word; its one-sided or two-sided character stands from 10:15 ET';
  assert.strictEqual(t.split(rule).length - 1, 1, 'stated once');
  assert.ok(t.indexOf(rule) < t.indexOf('- `directional up|down`'), 'before the bullets, so it covers both');
  assert.doesNotMatch(dirBullet(), /10:15/);
  assert.doesNotMatch(rotBullet(), /10:15/);
  assert.doesNotMatch(earlyBullet(), /10:15/);
  assert.match(earlyBullet(), /no one-sided day call yet: say `too early`\. Reads on few bars are mostly noise\.\s*$/);
});

test('gap: q79 anchored on a phrase that could read as two-sided and its rule said "too early is no read"; both say what the text says', () => {
  const QZ = JSON.parse(read('config/context-quiz.json'));
  const q = QZ.questions.find(x => x.id === 'q79');
  assert.strictEqual(q.anchor, '`too early (a read from 10 bars)`: no one-sided day call yet: say `too early`');
  assert.doesNotMatch(q.rule, /too early is no read/);
  assert.match(q.rule, /too early is no one-sided day call yet/);
  assert.ok(flat(read(DC)).includes(q.anchor));
});

test('gap: the "no threshold the code does not print" check only looked for two numbers; every decimal number in the four bullets is a configured daySoFar value', () => {
  const d = TUN.analysis().daySoFar;
  const allowed = new Set([d.rotational, d.directional].map(v => v.toFixed(2)));
  const found = [];
  for (const b of [dirBullet(), rotBullet(), mixedBullet(), earlyBullet()]) for (const m of b.matchAll(/\d+\.\d+/g)) found.push(m[0]);
  assert.ok(found.length >= 2);
  for (const n of found) assert.ok(allowed.has(n), `${n} is not a configured daySoFar value`);
  assert.ok(rotBullet().includes(d.rotational.toFixed(2)) && dirBullet().includes(d.directional.toFixed(2)));
  assert.ok(earlyBullet().includes(`a read from ${d.minBars} bars`));
});
