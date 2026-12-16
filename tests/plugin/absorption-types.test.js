'use strict';

// The three types of absorption (the owner, 2026-12-14: "Let's add these concepts to absorption skill"; an order flow book,
// Chapter 6, "Confirmation: What the Flow Must Show When the Story Fits"). absorption owns the concept and its three types;
// the net as effort is momentum-and-volume's (a healthy impulse) and exhaustion's (a deteriorating one), each linked, never
// defined twice; the narrow range's price shape stays compression's, Type 3 owns its flow read, each pointing to the other.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const flat = t => t.replace(/\s+/g, ' ');
const read = s => flat(fs.readFileSync(path.join(ROOT, 'skills', s, 'SKILL.md'), 'utf8'));
const has = (text, pin) => assert.ok(text.includes(pin), `missing: ${pin}`);
const howItWorks = t => t.slice(t.indexOf('## How It Works'), t.indexOf('## Examples'));

test('absorption: the concept measures the result; the move after is in proportion to what was contained', () => {
  const t = read('absorption');
  has(t, 'It measures the result: limit size that holds traps price; the move after the aggression runs out is in proportion to what was contained.');
});

test('absorption Type 1: at an extreme, abrupt, buyers absorbed is a short (the mirror a long), only with the 4h/1h bias or on a rotational day', () => {
  const t = howItWorks(read('absorption'));
  has(t, '**Type 1, at an extreme** (reversals)');
  has(t, 'stops abruptly');
  has(t, 'price does not move a tick while the buyers\' net grows → a passive seller fills them; they run out → buyers absorbed, short (at a low: sellers absorbed, long).');
  // The never-counter rule binds Type 1 (the owner: the 4h/1h rule stays).
  has(t, 'Type 1 only with the 4h/1h bias, or as the side rule allows with no 4h/1h trend (`htf-to-ltf`; never counter).');
});

test('absorption Type 2: on a pullback, gradual not abrupt; its stages and its end (the first bar with a clear net the bias\'s way) are flow-reading\'s one sequence', () => {
  const t = howItWorks(read('absorption'));
  has(t, '**Type 2, on a pullback** (defends the bias)');
  has(t, 'gradual, not abrupt like Type 1');
  // feat/reads-book-ch7-9 (the owner: no redundancy): its stages (the net shrinking while price holds, the turn) are the one
  // sequence in flow-reading, pointed to; the trigger there is the first run the bias's way.
  has(t, 'its stages: `flow-reading` (Approach, absorption, trigger) → sellers absorbed, long (mirror: short).');
  has(read('flow-reading'), 'the net shrinking, then neutral or slightly its way while price holds');
  has(read('flow-reading'), 'trigger: the first bar with a clear net turned (small: none)');
});

test('absorption Type 3: two-sided, a state; no direction inside it; act on one side exhausted and the break with volume and the net its way', () => {
  const t = howItWorks(read('absorption'));
  has(t, '**Type 3, two-sided** (a state, not a turn or continuation)');
  has(t, 'heavy volume over 3-5 ticks, the net swinging both ways, the running value zigzags sideways');
  has(t, 'Inside it: observe, never a side (the trap)');
  has(t, 'act when one side is exhausted and the break of the range edge has volume and the net its way.');
  // Single responsibility: the box's shape is compression's; each links the other in one line.
  has(t, 'Its shape: `compression`.');
  has(read('compression'), 'Two-sided absorption in it: `absorption` Type 3.');
});

test('the net as effort: a healthy impulse is momentum-and-volume\'s, a deteriorating one exhaustion\'s; absorption links both, defines neither', () => {
  has(read('momentum-and-volume'), '**A healthy impulse**: the net rising bar by bar with congruent volume, price advancing without friction');
  has(read('momentum-and-volume'), 'price advancing without friction; deteriorating: `exhaustion`.');
  has(read('exhaustion'), '**A deteriorating impulse**: price rises but the net shrinks, each tick costs more effort');
  has(read('exhaustion'), 'When the net and price decouple, a surface read of the number is not enough');
  has(read('exhaustion'), 'a surface read of the number is not enough; healthy: `momentum-and-volume`.');
  const a = read('absorption');
  has(a, 'Effort: `momentum-and-volume` (healthy), `exhaustion` (fading).');
  assert.doesNotMatch(a, /congruent volume|each tick costs more effort/, 'one owner per concept');
  for (const s of ['momentum-and-volume', 'exhaustion']) assert.doesNotMatch(read(s), /Type [123]\b/, s);
});

test('the worked takes: one per type, each with its side and the flow read stated', () => {
  const ex = fs.readFileSync(path.join(ROOT, 'skills', 'absorption', 'SKILL.md'), 'utf8').split('## Examples')[1];
  const takes = ex.split(/\n(?=\S)/).map(flat).filter(b => b.startsWith('Take'));
  assert.ok(takes.some(b => /^Take: Type 1,/.test(b) && /buyers absorbed/.test(b) && /\bshort at\b/.test(b)), 'Type 1: buyers absorbed, short');
  assert.ok(takes.some(b => /^Take: Type 2,/.test(b) && /sellers absorbed/.test(b) && /\blong at\b/.test(b)), 'Type 2: sellers absorbed, long');
  assert.ok(takes.some(b => /^Take: Type 3,/.test(b) && /Tape: buyers' initiative/.test(b) && /sellers exhausted/.test(b)), 'Type 3: one side exhausted, the break\'s initiative');
});

const examples = () => fs.readFileSync(path.join(ROOT, 'skills', 'absorption', 'SKILL.md'), 'utf8').split('## Examples')[1].split(/\n(?=\S)/).map(flat);
/** Takes whose stated 4h/1h bias disagrees with their side (never counter). */
const counterBias = blocks => blocks.filter(b => b.startsWith('Take')).filter(b => {
  const bias = /\b4h and 1h (up|down)\b/.exec(b);
  const side = /\b(long|short) at \d/i.exec(b);
  return !bias || !side || (bias[1] === 'up') !== (side[1].toLowerCase() === 'long');
});

test('every Take states its 4h/1h bias and its side agrees with it (never counter); a flipped bias fails', () => {
  assert.deepStrictEqual(counterBias(examples()), []);
  const ex = examples();
  const t1 = ex.map(b => (b.startsWith('Take: Type 1') ? b.replace('4h and 1h down', '4h and 1h up') : b));
  const t2 = ex.map(b => (b.startsWith('Take: Type 2') ? b.replace('4h and 1h up', '4h and 1h down') : b));
  assert.strictEqual(counterBias(t1).length, 1, 'Type 1 flipped to up fails');
  assert.strictEqual(counterBias(t2).length, 1, 'Type 2 flipped to down fails');
});

test('the Type 2 Take: a full compose (bias, location, setup, stop, target; the absorption read the entry), the sellers\' nets shrinking from the described values, the first bar with the buyers\' net', () => {
  const t2 = examples().find(b => b.startsWith('Take: Type 2'));
  const reads = /Reads: (.+?)\. Filter/.exec(t2)[1].split(', ');
  const { parseRead } = require('../../scripts/lib/trading/composed-reads');
  const kinds = reads.map(r => parseRead(r).kind);
  for (const k of ['trend', 'at', 'relation', 'stop', 'target', 'absorption']) assert.ok(kinds.includes(k), `${k}: ${reads.join('; ')}`);
  assert.ok(reads.includes('3m absorption at session poc up'));
  has(t2, "the bars' described values");
  assert.match(t2, /sellers' nets -\d+, -\d+, -\d+/, 'the sellers\' pressure shrinking, in numbers');
  assert.match(t2, /the first bar nets \+\d+/, 'the first bar with the buyers\' net ends the pullback');
});

test('the Loser names the Tape line as the source of its read; momentum-and-volume\'s Skip leaves it to judgement', () => {
  assert.ok(examples().find(b => b.startsWith('Loser')).includes('sellers absorbed at 21480.50 (the Tape line)'));
  has(read('momentum-and-volume'), 'no close or momentum confirmation its way; the priority order leaves it to judgement: skip.');
});

// Ch. 6 §4, "Imbalances: the microstructure of urgency" (the owner, 2026-12-14): the measurement's meaning is flow-reading's
// (the one skill that may name it); a real one is initiative (momentum-and-volume, pointed to), a noise one no signal.
test('flow-reading: an imbalance is read by its ratio and its volume together; real displaces in proportion (initiative), noise is no signal', () => {
  const t = read('flow-reading');
  const at = t.indexOf('**Footprint data**');
  const fp = t.slice(at, t.indexOf('- **Large buy/sell prints**', at));
  // The broker flags a run at a fixed ratio and now describes the run's volume and its ratio to the session's normal
  // (feat/flow-data-complete): the book's rule, ratio AND volume together, is stated in what the model has.
  has(fp, 'Each run is the broker\'s flag at its words\' fixed ratio (an imbalance: the diagonal); its weakest level\'s ratio: 4 or more strong, under 4 weak.');
  has(fp, 'Judge a run by its volume and volume vs normal together, with the bar\'s volume and net and the Tape: a run on a dozen contracts is noise; one on hundreds, high vs normal, at a marked level is read.');
  has(fp, 'Real when price displaced in proportion (`momentum-and-volume`).');
  has(fp, 'runs the move\'s way at its level confirm it');
  assert.doesNotMatch(fp, /Its cells' volume is not described|the bid one below/, 'no per-cell rule the broker does not describe, and no stale claim');
  // One owner: no other skill names the measurement (the order-flow terms guard holds it too).
  for (const s of ['momentum-and-volume', 'absorption', 'exhaustion']) assert.doesNotMatch(read(s), /imbalance|10:1|draws the eye/i, s);
});
