'use strict';

// The Tape read and the prepared plan (docs/EXPERT-READS.md step 5, "Read correctness"): items in the context quiz's form,
// outside the gated quiz (its item count is bounded by the gate's Monte Carlo: tests/plugin/context-quiz.test.js), asked by
// hand with the model, graded by code. Offline here: every item is valid, its anchor (the owner skill's own sentence) is in
// the prompt it is asked against and goes missing when that sentence is cut, and its pinned good answer passes the grader
// while every pinned bad answer fails. The values are made up; no item states a fixed threshold.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const Q = require('../../scripts/lib/eval/context-quiz');

const ROOT = path.join(__dirname, '..', '..');
const ITEMS = require('../fixtures/quiz/tape-plan-items.json').questions;
const BASE = Q.loadQuiz().value;
const quiz = { ...BASE, questions: ITEMS.map(({ good: _good, bad: _bad, ...q }) => q), partB: [], passBar: { partA: { allCorrect: ITEMS.length, bothWays: 0 }, partB: { allCorrect: 0, bothWays: 0 } } };
const flat = t => String(t).replace(/\s+/g, ' ');

test('tape-plan items: valid context-quiz questions, unique ids, the Tape read and the plan both asked', () => {
  for (const q of quiz.questions) assert.deepStrictEqual(Q.questionErrors(q, quiz), [], q.id);
  assert.strictEqual(new Set(ITEMS.map(q => q.id)).size, ITEMS.length);
  assert.ok(ITEMS.some(q => (q.lookup || []).includes('flow-reading')) && ITEMS.some(q => (q.lookup || []).includes('order-plan')) && ITEMS.some(q => q.prompt === 'head'));
  for (const q of ITEMS) assert.doesNotMatch(q.text + q.rule, /\b(always|must) (fade|buy|sell)\b/i, `${q.id}: no hand rule`);
});

test('tape-plan items: every anchor is in the prompt it is asked against; cut from its skill, it goes missing', () => {
  const prompts = Q.buildPrompts(ROOT, quiz);
  assert.deepStrictEqual(Q.anchorsMissing(quiz, prompts), []);
  for (const q of quiz.questions) {
    const key = Q.promptKey(q);
    const cut = { ...prompts, [key]: flat(prompts[key]).split(flat(q.anchor)).join('') };
    assert.ok(Q.anchorsMissing(quiz, cut).includes(q.id), q.id);
  }
});

test('tape-plan items: graded by code: the pinned good answer passes, every pinned bad answer fails', () => {
  for (const item of ITEMS) {
    const q = quiz.questions.find(x => x.id === item.id);
    for (const a of item.good) assert.ok(Q.gradeAnswer(quiz, q, a).pass, `${item.id} good: ${a}`);
    for (const a of item.bad) assert.ok(!Q.gradeAnswer(quiz, q, a).pass, `${item.id} bad: ${a}`);
  }
});

test('tape-plan items: the chase item names K by its config key, never a number, and its price is past the configured K', () => {
  const K = require('../../scripts/lib/tunables').runner().armed.chaseTicks;
  const item = ITEMS.find(q => q.id === 'tp6');
  for (const t of [item.rule, ...item.good]) assert.doesNotMatch(t, /\b\d+ ticks?\b/, `tp6 states no K as a number: ${t}`);
  assert.match(item.rule, /armed\.chaseTicks/);
  const away = Number((item.text.match(/(\d+) ticks ago/) || [])[1]);
  assert.ok(Number.isInteger(away) && away > K, `tp6: price is ${away} ticks past the level, over K (${K})`);
});
