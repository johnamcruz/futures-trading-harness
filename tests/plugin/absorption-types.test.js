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
  has(t, '**Type 1, at an extreme** (most frequent in reversals)');
  has(t, 'stops abruptly');
  has(t, 'price does not move a tick while the buyers\' net grows → a passive seller fills them; they run out → buyers absorbed, short (at a low: sellers absorbed, long).');
  // The never-counter rule binds Type 1 (the owner: the 4h/1h rule stays).
  has(t, 'Type 1 only with the 4h/1h bias, or on a rotational day, no 4h/1h trend (never counter).');
});

test('absorption Type 2: on a pullback, gradual not abrupt, the first pressure bar the bias\'s way ends the pullback', () => {
  const t = howItWorks(read('absorption'));
  has(t, '**Type 2, on a pullback** (defends the bias; frequent on trend days)');
  has(t, 'gradual, not abrupt like Type 1');
  has(t, 'the net turns neutral or slightly positive with price still at the level');
  has(t, 'The first bar with the buyers\' pressure the bias\'s way → the pullback is over: sellers absorbed, long (mirror: short).');
});

test('absorption Type 3: two-sided, a state; no direction inside it; act on one side exhausted and the break with volume and the net its way', () => {
  const t = howItWorks(read('absorption'));
  has(t, '**Type 3, two-sided** (a state, not a turn or continuation)');
  has(t, 'heavy volume over 3-5 ticks, the net swinging both ways, the running value flat');
  has(t, 'Inside it: observe, never a side (the trap)');
  has(t, 'act when one side is exhausted and the break of the range edge has volume and the net its way.');
  // Single responsibility: the box's shape is compression's; each links the other in one line.
  has(t, 'The range\'s shape: `compression`.');
  has(read('compression'), 'Two-sided absorption in it: `absorption` Type 3.');
});

test('the net as effort: a healthy impulse is momentum-and-volume\'s, a deteriorating one exhaustion\'s; absorption links both, defines neither', () => {
  has(read('momentum-and-volume'), '**A healthy impulse**: the net rising bar by bar with congruent volume, price advancing without friction');
  has(read('momentum-and-volume'), 'price advancing without friction; deteriorating: `exhaustion`.');
  has(read('exhaustion'), '**A deteriorating impulse**: price rises but the net shrinks, each tick costs more effort');
  has(read('exhaustion'), 'When the net and price decouple, a surface read of the number is not enough');
  has(read('exhaustion'), 'a surface read of the number is not enough; healthy: `momentum-and-volume`.');
  const a = read('absorption');
  has(a, 'Net effort: `momentum-and-volume` (healthy), `exhaustion` (fading).');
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
