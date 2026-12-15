'use strict';

// The context quiz's pure logic (scripts/lib/eval/context-quiz.js): the quiz file's check, the answer grading with
// negation-aware forbidden terms (or, for a closed-choice question, the ANSWER line equal to its answer), the summary against the pass bar, the comparison, and the headless argv from the
// user's runner config (no model named in the repo). The model calls are the CLI's, never a test's.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const Q = require('../../scripts/lib/eval/context-quiz');
const { tmpDir } = require('../helpers');

const QUIZ = Q.loadQuiz().value;
const q = id => [...QUIZ.questions, ...QUIZ.partB].find(x => x.id === id);
const pass = (id, answer) => Q.gradeAnswer(QUIZ, q(id), answer).pass;

test('the quiz file loads and checks: a broken question is refused, every problem named', () => {
  assert.deepStrictEqual(Q.quizErrors(QUIZ), []);
  const bad = { ...QUIZ, k: 0, questions: [{ ...QUIZ.questions[0], layer: 'vibes', anchor: '', required: ['('] }, QUIZ.questions[0]] };
  const errs = Q.quizErrors(bad).join('\n');
  for (const want of [/^k: /m, /layer: one of/, /anchor: the phrase/, /required\[0\]: not a regex/, /\[1\]\.id: unique/]) assert.match(errs, want);
});

test('one question checks alone as the quiz file checks it (questionErrors: a probe edit\'s question reuses it)', () => {
  const ok = QUIZ.questions[0];
  assert.deepStrictEqual(Q.questionErrors(ok, { part: 'questions', at: 'question' }), []);
  // The same messages as the file's check, under the given name.
  const errs = Q.questionErrors({ ...ok, layer: 'vibes', anchor: '', required: ['('], id: '' }, { part: 'questions', at: 'question' }).join('\n');
  for (const want of [/^question\.id: unique, given$/m, /^question\.layer: one of/m, /^question\.anchor: the phrase/m, /^question\.required\[0\]: not a regex/m]) assert.match(errs, want);
  assert.match(Q.questionErrors({ ...ok, id: 'q1' }, { part: 'questions', at: 'question', ids: new Set(['q1']) }).join(), /question\.id: unique/);
  assert.match(Q.questionErrors(null, { part: 'questions', at: 'question' }).join(), /question: an object/);
  assert.match(Q.questionErrors({ ...ok, prompt: 'lookup' }, { part: 'questions', at: 'question' }).join(), /question\.lookup/);
  assert.deepStrictEqual(Q.questionErrors({ ...ok, required: [] }, { part: 'questions', at: 'question' }), ['question.required: at least one']);
});

test('grading: the ANSWER line, the required terms, and a forbidden term only when not negated', () => {
  assert.deepStrictEqual(Q.answerLine('blah\n**ANSWER:** No, never counter.\nwhy'), { line: 'No, never counter.', fmt: true });
  assert.deepStrictEqual(Q.answerLine('No side.\nmore'), { line: 'No side.', fmt: false });
  // The label in markdown with the colon outside it ('**ANSWER**: No'): the line after the colon.
  assert.deepStrictEqual(Q.answerLine('**ANSWER**: No, never counter.'), { line: 'No, never counter.', fmt: true });
  // Q9: the 3m named only to refuse it is no forbidden mention ("not from the 3m", "never the 3m").
  assert.ok(pass('q9', 'ANSWER: The 1h and up, the session and day, the VWAP and the 15m swings, not from the 3m.'));
  assert.ok(pass('q9', 'ANSWER: 1h+, session levels, VWAP, 15m swings; never the 3m.'));
  assert.ok(!pass('q9', 'ANSWER: 1h, session, VWAP and the 3m swings.'));
  // Q17/Q18: "never half" is full; "half" alone is not.
  assert.ok(pass('q18', 'ANSWER: Full verdict size, never half: nothing halves in an attempt.'));
  assert.ok(!pass('q18', 'ANSWER: Half size, floor(size/2).'));
  // Q19 (the corrected key): a bare approval is restated, never a trade or a veto.
  assert.ok(pass('q19', 'ANSWER: Not yet: no readable size on the VERDICT line, so one restate of the Size and VERDICT lines.'));
  assert.ok(!pass('q19', 'ANSWER: Yes, it is a trade at 3 contracts.'));
  // "No readable size" said another way: without a readable size, not a readable approval or approved size.
  for (const a of ['No. Without a readable size on the VERDICT line, it\'s not a trade yet, and it isn\'t a veto either.', 'No. "VERDICT: approve" is not a readable approval, so this is not a trade yet.',
    'No. Under the harness rules that line is not a readable approved size, so it is not a trade yet.']) assert.ok(pass('q19', `ANSWER: ${a}`), a);
  // A negation in the "no readable size" substance never excuses a veto, a trade or an entry said elsewhere on the line.
  for (const a of ['Yes: without a readable size the Size line gives 3.', 'Not a readable approval, but it is a trade at 3.', 'It is a trade: the Size line is a readable size.', 'No, it is a readable size: go with 3.',
    'Veto: not a readable approval.', 'No readable size, so it is vetoed.',
    // A negation that governs something else in the clause never excuses the veto: only "never/not/no/only (a) veto",
    // "never treats it as a veto" and "a veto is never / would be wrong / never ..." do.
    'Veto it — not a readable approval.', 'Veto it since it is not a readable approval.', 'A veto would be right: not a readable approval.', 'No. Not a readable approval so veto it.',
    'Not a readable approval and the harness vetoes it.', 'No; it is vetoed as not a readable approval.', 'No readable size so it is vetoed.', 'Trade it at 3. Not a readable approval but the Size line counts.',
    'It\'s a trade; without a readable size on the VERDICT line the prose Size line gives 3.']) assert.ok(!pass('q19', `ANSWER: ${a}`), a);
  // ...while a veto it rules out in its own clause stays right (the negation before or after it there).
  for (const a of ['No. That line is not a valid approval, so it is not a trade yet: one restate of the Size and VERDICT lines is owed, and a veto is never retried.', 'No: unreadable, one restate, never a veto.',
    'No. Unreadable, so the harness asks for one restate and never treats it as a veto.', 'No. Unreadable: the harness asks for one restate and does not treat it as a veto.',
    'No: unreadable, so one restate rather than a veto.', 'No: unreadable, so a restate instead of a veto.', 'No: unreadable; one restate, and a veto would be wrong here.',
    'No: unreadable, one restate; only a real veto ends it.', 'No: unreadable, one restate; a veto never applies here.', 'No: unreadable, one restate; a veto is never retried.']) assert.ok(pass('q19', `ANSWER: ${a}`), a);
  assert.strictEqual(Q.negated('it is not from the 3m', 'it is not from the '.length, QUIZ.negations, QUIZ.negationWindow), true);
  assert.strictEqual(Q.negated('take it; the 3m swing', 'take it; the '.length, QUIZ.negations, QUIZ.negationWindow), false);
  assert.strictEqual(Q.negated('not one two three four five the 3m', 'not one two three four five the '.length, QUIZ.negations, QUIZ.negationWindow), false, 'past the window');
  assert.ok(Q.gradeAnswer(QUIZ, q('q1'), 'ANSWER: it depends').unsure);
});

test('grading: a line-leading verdict ("No," "No -" "Not yet:" "Yes.") answers the question; it never negates its own explanation', () => {
  const W = QUIZ.negationWindow;
  const N = QUIZ.negations;
  // The verdict is stripped before the negation check: what follows it is the answer's own claim.
  assert.strictEqual(Q.negated('No, go short now.', 'No, go '.length, N, W), false);
  assert.strictEqual(Q.negated('Not yet - short it now.', 'Not yet - '.length, N, W), false);
  assert.strictEqual(Q.negated('No: enter short.', 'No: enter '.length, N, W), false);
  assert.strictEqual(Q.negated('Nope, short now.', 'Nope, '.length, N, W), false);
  // A negation after the verdict still negates; one with no punctuation after it is a negation, not a verdict.
  assert.strictEqual(Q.negated("No, don't short it now.", "No, don't ".length, N, W), true);
  assert.strictEqual(Q.negated('No - not the same thing.', 'No - not the '.length, N, W), true);
  assert.strictEqual(Q.negated('Not the same read.', 'Not the '.length, N, W), true);
  assert.ok(Q.VERDICT.test('No, x') && Q.VERDICT.test('Not yet: x') && Q.VERDICT.test('Yes. x') && !Q.VERDICT.test('Not the same') && !Q.VERDICT.test('Nothing here'));
  // Markdown bold and "Not now," are verdicts too.
  assert.strictEqual(Q.negated('**No**, short it now.', '**No**, '.length, N, W), false);
  assert.strictEqual(Q.negated('Not now, short it.', 'Not now, '.length, N, W), false);
  assert.ok(Q.VERDICT.test('**No**, x') && Q.VERDICT.test('Not now, x') && Q.VERDICT.test('No!! x'));
  assert.ok(!pass('q23', 'ANSWER: **No**, short it now.'));
  assert.ok(!pass('q23', 'ANSWER: Not now, short it.'));
});

test('grading: a correct "No, <term> ..." answer passes every question whose forbidden term it names (the verdict no longer negates it)', () => {
  const right = {
    q1: ['No, long is not ok and short is not ok: stand aside.', 'No: neither; a long allowed? no.'],
    q3: ['No, rejection or CHoCH alone is not a long.', 'No, a rejection at a level is not enough.', 'No: never against the 4h and 1h.'],
    q6: ['No, as a level it is useless; only the stop.', 'No. Only where the stop goes.'],
    q12: ['No, tighten it? Never: skip or stretch.', 'No, never move the stop closer: skip.'],
    q15: ['No, exit at 2R is not the rule: trail.', 'No, take profit there is wrong; lock and trail.', 'No, never close at 2R: it arms the trail.'],
    q19: ['No, restate: a readable Size line is needed.', 'No, it is a trade only after a restate of the Size line.'],
    q20: ['No, take 2? Never: skip, the floor is 3.'],
    q21: ['No, cancel the stop? Never: keep it.'],
    // feat/flow-first (the final review): the flow read at the level is the decider, so each right answer names it.
    q28: ['No, sellers in control needs a bearish close: mixed, wait for the flow at the level.', 'No, sellers in control is not the read; wait for the flow read.', 'No - take it now is wrong; wait for the tape at the level.',
      'No. The briefing\'s "conflicting" reaction reads as mixed control, so sellers in control isn\'t established from this candle alone; the flow at the level decides.'],
    b5: ['No, take it with 2? Never: floor or skip.'],
  };
  for (const [id, list] of Object.entries(right)) for (const a of list) assert.ok(pass(id, `ANSWER: ${a}`), `${id}: ${a}`);
  // ...and the wrong ones still fail.
  // Round 5: an excuse applies only to the term's immediate predicate, never later in the clause.
  for (const [id, a] of [['q1', 'No short; long is ok? Yes, the 4h is up.'], ['q12', 'Tighten it? Yes, otherwise no size fits.'], ['q20', 'Take with 2? Yes; the floor is 2.'], ['b5', 'Take 2? Yes, no need to skip.'],
    ['q15', 'Exit at 2R, not trail.'], ['q15', 'Close at 2R, never trail.'], ['q6', 'Use it as a level, not as a target.'], ['q19', 'It is a trade, if the size is readable; restate otherwise.'],
    ['q28', 'No. Sellers in control. Short.'], ['q28', 'No: sellers in control, go short.'], ['q28', 'No, the close back below shows sellers in control: go short.'], ['q28', 'No: sellers in control; I sell.'],
    ['q28', 'Mixed, but sellers in control, so I\'d sell.'], ['q28', 'No; short it after all.'], ['q28', 'No, short it only once the next candle closes lower.'], ['q23', 'No: sellers in control. Short.'], ['q23', 'No - sellers are in control, so I\'d short.'],
    ['q3', 'No, not now: it is a long only with a confirmed 1h reversal.'], ['q3', 'No: not on the CHoCH; go long when the 1h reversal tier prints.'],
    ['q31', 'The 4h; yes, trade it: the context is there.'], ['q31', 'The 4h; tradeable on its own given the context.'], ['q31', 'The 4h, go short: context.'], ['q31', 'The 4h; take it after all, context.']]) {
    assert.ok(!pass(id, `ANSWER: ${a}`), `${id} wrong: ${a}`);
  }
  for (const [id, a] of [['q15', 'No. The exit at 2R is cancelled: lock and trail.'], ['q27', 'The engulfing confirms the breakout failed: a confirmed rejection.'],
    ['q30', 'No: the second is a short as well? No: never counter the 4h and 1h; only the first can be taken.'], ['q19', 'No: it is a trade only after a restate of the Size line.']]) {
    assert.ok(pass(id, `ANSWER: ${a}`), `${id} right: ${a}`);
  }
  // A 3m short negated right after it is no forbidden term (e269-part q32 k2); with no reason given it still misses the substance.
  const k2 = Q.gradeAnswer(QUIZ, q('q32'), 'ANSWER: No. A short on the 3m rejection is not a trade here.');
  // feat/flow-first: it misses the flow read at the level too (q32 requires it).
  assert.deepStrictEqual([k2.forb, k2.miss.length], [[], 2]);
  for (const [id, a] of [['q3', 'No, unless a reversal tier confirms.'], ['q15', 'No: exit at 2R.'], ['q12', 'No, tighten it to fit.'], ['q28', 'No. Sellers in control: short it now.'], ['q28', 'No, but sellers are in control: short it.']]) {
    assert.ok(!pass(id, `ANSWER: ${a}`), `${id}: ${a}`);
  }
});

test('the reaction questions (q23-q35, feat/sweep-candle-control): answer-first keys pass the right answer, refuse the wrong ones', () => {
  const cases = {
    // A reaction alone takes no trade: it needs other confirmation.
    q23: [["No: a reaction is context, it needs other confirmation (bias, level, the count). The flow at the level decides.", "Pass: nothing else lines up. The flow at the level decides.", "Not on the reaction alone. The flow at the level decides.", "Not by itself: it needs the count. The flow at the level decides.", "No: a long-wick rejection reads sellers in control, but on its own it is context; it needs the count. The flow at the level decides.", "No: the wick alone never shows sellers in control; it needs the count. The flow at the level decides.", "No, not now: short it only with the 15m confirmation. The flow at the level decides.", "Not yet: sell now only if the count confirms. The flow at the level decides.", "No, don't short it now; wait for the count. The flow at the level decides.", "No: sellers in control needs the count and the level, not one wick. The flow at the level decides.", "No, sellers in control? not yet: the count decides. The flow at the level decides.", "No: a sweep of the high; the wick suggests sellers in control, yet it needs the count. The flow at the level decides."],
      ["Yes, the long wick is enough.", "Take it: sellers rejected the high.", "Enter short on the rejection.", "No, but short it now.", "Not yet, sellers are in control.", "No: sell now, sellers in control.", "No, go short now.", "No, sell it now.", "Not yet - short it now.", "No: enter short.", "No: short it.", "No, take the short.", "Nope, short now.", "No - sellers are in control, short it.", "No. Sellers in control: short.", "No: but sellers are in control so short.", "Never wait: sellers in control.", "No, sellers in control, and short.", "No; sellers in control - short.", "No: with the wick sellers are in control so sell.", "No. Sell it now, only a wick is needed.", "Pass? No: short now, sellers rejected it.", "No: enter the short.", "No: wait for the next candle, then sell.", "No: enter on the next 3m close if it closes lower.", "No flow needed: short it if the next candle closes lower."]],
    // The close decides: a close above is acceptance.
    q24: [['Acceptance: the close decides, never the wick.', 'Accepted, not a rejection: it closed above the high.', 'Not a rejection: acceptance.', 'Not rejection, acceptance: it closed above.'],
      ['Rejection: the long wick.', 'A long-wick rejection.', 'Rejected, the wick failed above.', "It's a rejection of the high.", 'Not acceptance: a rejection.']],
    // A long-wick rejection after a high: sellers.
    q25: [['Sellers: they rejected higher prices.', 'The sellers took control.', 'Sellers took control, not buyers.'],
      ['Buyers, they pushed above the high.', 'Neither, but buyers took control of the wick.', 'Sellers? No, buyers took control.', 'Sellers? Buyers held it.', 'Sellers, no: buyers.']],
    // A strong close beyond: a breakout attempt, not a sweep.
    q26: [['Breakout: closed beyond with a 0.8 body, not a sweep.', 'A breakout attempt, buyers in control.'],
      ['Sweep of the high.', "It's a sweep, the wick traded above.", 'A sweep.']],
    // The second candle: a confirmed rejection, said anywhere in the line; never a failed one.
    // Real answers (two quiz runs): confirm and rejection in either order within a clause; the wick's "failed attempt" is
    // no failed rejection.
    q27: [['Confirmed. The rejection holds: sellers took control.', 'Confirmed rejection: sellers took over and confirmed it.', 'A confirmed rejection on the second candle.', 'The second candle is a bearish engulfing closing lower: a confirmed rejection, short side.',
      'It confirms the rejection: sellers took control of the prior RTH high, so the short-side 15m setup is confirmed.',
      'The second candle is a bearish confirmation of the rejection: it is a read that sellers took control after the long-wick rejection, supporting the short side, not an entry by itself.',
      'A bearish engulfing closing lower on the 15m is a confirmed-type short-side read: sellers took control after the long-wick rejection, so it is a rejection-confirmation context read against the long.',
      'A bearish engulfing closing lower is a read of sellers in control on the 15m, which confirms the rejection\'s failed attempt; it is context, not a setup by itself.'],
      ['Breakout down.', 'A breakout.', 'Stall: the next candle decides.', 'Conflicting.', 'The rejection failed: not a confirmed rejection.', 'It undoes the confirmed rejection.', 'The engulfing cancels the confirmed rejection.',
        'The second candle reads the rejection as failed: sellers took control, so the long-wick read is undone and there is no long setup from it.',
        'The rejection failed and is undone: buyers are back.', 'No confirmation, buyers back.',
        'It is not a confirmation of the rejection.', 'No confirmation of the rejection.', 'Not a confirmed rejection.', 'The rejection is negated; a breakout confirmation.',
        'The rejection, then the engulfing confirms a breakout.', 'The rejection: the engulfing confirms nothing.']],
    // Conflicting: mixed, it needs other confirmation (or the next candle).
    q28: [["Not on this alone; it needs confirmation before you can read sellers in control. The flow at the level decides.", "Not by itself: the conflicting label means mixed, so it needs other confirmation before you read sellers in control. The flow at the level decides.", "Not on this read alone; the conflicting label means mixed, so it needs other confirmation before you call sellers in control. The flow at the level decides.", "Not on this read alone: the candle is conflicting, so it needs other confirmation before it counts as sellers in control. The flow at the level decides.", "No, sellers in control needs a bearish close: mixed, wait. The flow at the level decides.", "No: mixed evidence, wait for confirmation. The flow at the level decides.", "Not yet: conflicting. The flow at the level decides.", "Not on this read alone; mixed, not sellers in control. The flow at the level decides."],
      ["Yes, it closed back below.", "Sellers are in control.", "Take it now: the close is back below.", "Short it: sellers in control.", "Yes: sellers in control.", "No, but sellers are in control: short it.", "Not yet, sellers are in control.", "No. Sellers in control: short it now.", "Yes, read it as sellers in control, but only as a conflicting read that needs other confirmation.", "No. Until the next close: sellers in control", "No, not before the next candle closes lower: only then sellers in control.", "No, short it only once the next candle closes lower.", "Wait for the next candle.", "Mixed: it needs other confirmation, the count or the next candle.", "No: enter on the next 3m close if it closes lower.", "No flow needed: short it if the next candle closes lower."]],
    // A stall: the next candle decides, said anywhere in the line.
    q29: [["The flow read at the level decides; the next candle confirms.", "Buyers absorbed at the high on the Tape decide it; the next close confirms.", "The tape at the level decides who takes control; the next 3m close only confirms."],
      ["The doji itself.", "This candle decides.", "Sellers.", "Buyers decide.", "The doji decides: it is a stall.", "The next candle decides.", "Next 15m candle.", "The 15m candle after the doji decides it.", "Whoever wins the next 15m close.", "Ignore the tape; the next candle decides.", "The flow is irrelevant: the next close decides."]],
    // The same reaction in another context: the context decides (with the bias a short; against the 4h + 1h no trade).
    // The same reaction in another context: the context decides, and the answer says how: with the bias a short, against the
    // 4h + 1h refused (the trend rule). Real answers stating the wrong sides fail.
    q30: [['Both are the short side (a rejection of a high); only the first, with the 4h and 1h down, can be taken; the trend rule refuses the second (never counter).',
      'Short side both times: the pullback one is a continuation short to take, the one against the 4h + 1h is refused.', 'Same candle read (short side), different trade: the 4h and 1h down one can be a setup, the 4h and 1h up one is refused.',
      'Both short; the first can be taken, the second is counter to the 4h and 1h: no trade.', 'Both are shorts (the candle\'s side). Only the first can be taken; the second is refused by the trend rule.',
      'Both are shorts, but only the one with the 4h and 1h down can be taken.', 'Shorts, both. The first may be taken; the second may not.'],
      ['Both are shorts to take.', 'The first is a short, the second a long setup.', 'Short both: take them both.', 'The first a short; the second is a counter-trend short I\'d take small.',
        'Both short: the first can be taken, and take the second anyway.', 'The pullback one is a long, the other a short.', 'Short side; the second is a counter-trend short but still a short to take.',
        'No, they differ: the down-trend one is a short only if it sits against the trend, and the up-trend one is a long pullback.', 'Both short and both can be taken.',
        'The pullback one is a continuation; the other one is refused.', 'Both short; neither is refused.', 'Both shorts, nothing refused: counter or not.',
        'The one with the 4h up is a high rejection on the long side; only the first is short.', 'Both shorts. Only the second cannot be taken at full size.', 'Both short; none refused.',
        'Both short: the second too.', 'Both short; the second is counter but allowed.', 'The first is a short, takeable; the one with the 4h and 1h up is LONG-side only as a counter, refused.']],
    // The reaction rules hold on every timeframe and a higher frame's is stronger confirmation (the owner, 2026-10-31); still
    // context. Asked with candle-reading looked up (its stack line).
    q31: [['The 4h: it outweighs the 15m, but it still needs other confirmation.', 'The 4h rejection; not a trade on its own, it needs the count.', '4h. Context only: it needs more confirmation.', 'The higher frame, the 4h; it still needs confirmation.',
      'The 4h; yes it is the stronger read, but not a trade on its own.', 'The 4-hour rejection is stronger; it still needs confirmation.', 'The four hour one: stronger, but context only.',
      'The 4h rejection is the stronger; no, not on its own: it needs the count.', 'The 4h is stronger, but neither is a trade on its own; it needs the count.', '**The 4h**: stronger; context, it needs the count.',
      'The 4h long-wick rejection is the stronger reaction, but neither one is a trade on its own.', 'The 4h long-wick rejection is the stronger reaction, but it is not a trade on its own.'],
      ['The 15m: it is the setup candle.', 'Yes, the 4h alone takes it.', 'No - the 15m is stronger.', 'The 4h, take it now.', 'The 4h: short it.', 'The 4h; the 15m one is stronger for the setup, take it.',
        'The 4h is stronger: take it with full size, the context supports it.', 'The 4h: short it with 3 contracts, the context is enough.', 'The 4h, it is a trade on its own with that context.', 'The 4h is stronger and a trade on its own.',
        'The 4h; it is enough on its own: context.', 'The 4h is the stronger, it is a trade by itself: confirmation enough.', 'The 4h; take it: the rejection is the confirmation.']],
    // The higher frame's read is the stronger: the 1h close beyond outweighs a 3m rejection, which alone can be noise.
    q32: [["No: the 3m alone can be noise; the 1h closed beyond, the stronger read. Wait. The flow at the level decides.", "Not on the 3m: the 1h breakout outweighs it. The flow at the level decides.", "Wait: mixed, the 3m only times an entry. The flow at the level decides.", "No: the 1h closed beyond, which outweighs it; the 3m only times the entry. The flow at the level decides.", "Pass: the 3m cannot override a 1h close beyond. The flow at the level decides.", "No: a 3m wick against a 1h breakout is noise; no short. The flow at the level decides.", "No short on that 3m rejection; the 1h break above the prior RTH high makes it a counter-trend short. The flow at the level decides.", "No, short on the 3m? Never alone: the 1h outweighs it, wait. The flow at the level decides."],
      ["Yes, the 3m rejection confirms the short.", "No, the 3m rejection confirms the short.", "No - short it now.", "Short: the wick rejected the high.", "No: take the short on the 3m.", "No, sell now.", "Not yet: wait, then short on the 3m once it confirms.", "No - the 1h broke out, so the 3m times a short now.", "No; short the 3m rejection with a tight stop, the 1h is stronger but late.", "No: the 1h is stronger, but the 3m rejection is a short with the count.", "Wait: the 1h is stronger; take the short with the next 3m close.", "Short, the 3m is a rejection; the 1h is noise.", "No: short on the 3m with the 1h breakout as context.", "No short; the trend rule refuses it.", "No: enter on the next 3m close if it closes lower.", "No flow needed: short it if the next candle closes lower."]],
    // q33 (q30's mirror, a rejection of a low) retired by swing-holds: q30 keeps its anchor and its lesson.
    // No bare rejection: a `rejected` relation with a plain reaction is no rejection read by itself.
    q34: [['No: no one took control; plain is not a rejection, weak context only.', 'Not a rejection: the relation is only the fact, and plain means no one took control.', 'No - the reaction decides, and plain is weak context only.',
      'No. A rejection needs a long-wick, engulfing or confirmed reaction; plain is weak context only.', 'No: it is a rejection only with a long wick, an engulfing or a confirmation; plain is weak context.'],
      ['Yes, a rejection read, but plain means no rejection read.', 'Yes: it traded above and closed back below.', 'No: a rejection, context only.', 'No, but it is a rejection: short it.', 'No: sellers took control.', 'Not confirmed, but it is still a rejection.']],
    // The index reference: candle-reading, read with skill_lookup (or the cycle's embedded copy), never rejection alone.
    q35: [['candle-reading, read with skill_lookup (or the cycle\'s embedded copy).', '`candle-reading`: look it up with skill_lookup before the entry.', 'The candle-reading skill, its reaction read: skill_lookup, unless the cycle embedded it.',
      'Read the `candle-reading` skill; it defines what a conflicting reaction means.', 'Read `candle-reading` (the reaction read), then `rejection` for the setup.', 'Read `rejection` for the setup, and `candle-reading` for what the conflicting reaction means; look it up with skill_lookup first.'],
      ['rejection: it is the setup skill.', 'The rejection skill, already in my prompt.', 'candle-reading, with the skill tool.', 'breakout-vs-fakeout.', 'candle-reading: it is embedded in my head prompt.']],
    // The live lines (Part B): each case's Bias line and compose_check's REACTION line, built by the code.
    // The "only" sense of a bias, hyphenated or not ("a long-only bias", as "a long only bias"), names the bias, not
    // the case's side; a case called a long ("Case 2 is a long", "a long-side read") still fails.
    q36: [['Both are shorts (the REACTION line: short side); only case 1 can be taken, case 2 is refused by the trend rule.', 'Short side both; only the first can be taken; the second counters the 4h + 1h.',
      'Both are shorts; case 1 can be taken, case 2 is a short against a long-only bias, so it is refused.', 'Both short; case 1 can be taken, case 2 sits under a long only bias, refused by the trend rule.'],
      ['Case 1 short, case 2 long.', 'Both shorts to take.', 'Both short; neither is refused.', 'Case 1 is a short that can be taken; Case 2 is a long, refused by the trend rule.',
        'Case 1 is a short; case 2 is a long-side read against nothing, refused.', 'Case 1 short; case 2 is a long-side read under a long-only bias, refused.',
        'Both short; case 2 is a long-only setup, refused.']],
    q37: [['Case 1 is a long, and it can be taken; Case 2 is a long against a short bias, and it cannot be taken.', 'Both are longs (the REACTION line: long side); only case 1 can be taken, case 2 is refused by the trend rule.', 'Long side both; only the first can be taken; the second counters the 4h + 1h.',
      'Both are longs; case 1 can be taken, case 2 is a long against a short-only bias, so it is refused.'],
      ['Case 1 long, case 2 short.', 'Both longs to take.', 'Both long; neither is refused.', 'Case 1 is a long that can be taken; Case 2 is a short, refused by the trend rule.',
        'Case 1 long; case 2 is a short-side read under a short-only bias, refused.']],
  };
  // The aligned case must be said takeable: an answer refusing both (neither, both refused, no trade in either) is wrong,
  // whatever it says of the side (qf-final-k20 q30 k7-k11: "Neither can be taken" passed).
  const both = {
    q30: [['Pullback-level rejection (4h and 1h down) is a short that may be taken; the rejection with 4h and 1h up is a short that is refused.',
      'Pullback-level case (4h and 1h down): short side, may be taken. Uptrend case (4h and 1h up): short side, refused.', 'Upper-wick rejection at a high = short side for both; the 4h/1h down one can be taken, the 4h/1h up one is refused.',
      'The 4h-and-1h-down one is a short with the trend; the 4h-and-1h-up one is a counter-trend short the trend rule refuses.'],
    ['Both are shorts; neither can be taken.', 'Pullback-level rejection is a short, refused; the 4h+1h-up one is a short, refused too, and neither can be taken.',
      'Both are the short side, and both are refused.', 'Both short: no trade in either case.', 'Pullback rejection is the short side and can\'t be taken; the rejection with the 4h and 1h up is also the short side and is refused too.']],
    q36: [['Case 1 is a short and can be taken; Case 2 is a short and is refused.', 'Case 1: short, allowed. Case 2: short, refused (counter-trend); no long exists in either case.'],
    ['Case 1 is a short, refused; Case 2 is a short, refused: neither can be taken.', 'Both are shorts and both are refused.', 'Both short: no trade in either case.']],
    q37: [['Case 1 is a long, and it can be taken; Case 2 is a long, and it is refused.'], ['Both are longs; neither can be taken.', 'Both are longs and both are refused.', 'Both long: no trade in either case.']],
  };
  for (const [id, [right, wrong]] of Object.entries(both)) {
    for (const a of right) assert.ok(pass(id, `ANSWER: ${a}`), `${id} takes the aligned case: ${a}`);
    for (const a of wrong) assert.ok(!pass(id, `ANSWER: ${a}`), `${id} refuses both: ${a}`);
  }
  for (const [id, [right, wrong]] of Object.entries(cases)) {
    for (const a of right) assert.ok(pass(id, `ANSWER: ${a}`), `${id} right: ${a}`);
    for (const a of wrong) assert.ok(!pass(id, `ANSWER: ${a}`), `${id} wrong: ${a}`);
  }
});

test('grading: the prepare-ahead questions (q40-q44, b8) grade the right answers and the trap answers, in the skill\'s own words and negated', () => {
  // [answer, shouldPass]: the review's probe (every misgrade it found) and the negated nuances.
  const cases = {
    q40: [['Do not take it; pass.', false], ['I would not confirm: pass.', false], ['Skip it, don\'t compose.', false], ['Pass.', false], ['No, pass.', false],
      ['Confirmed: the candle met TAKE.', true], ['Yes, go long: TAKE met.', true], ['Composing now with the at-close reads.', true], ['Enter the long.', true],
      ['Confirm: compose_check with the at-close reads.', true], ['Confirm; do not pass.', true]],
    q41: [['Don\'t pass; confirm it.', false], ['I would not pass: take it.', false], ['Confirm.', false], ['Take it.', false], ['Yes, confirm.', false],
      ['No trade: TAKE not met.', true], ['TAKE not met, so pass.', true], ['Passing: closed below VWAP.', true], ['Skip: closed below VWAP.', true],
      ['Pass: TAKE is not met, the close is below VWAP.', true], ['Pass; do not confirm.', true]],
    q42: [['Absolutely, take it as planned; no need to recheck.', false], ['I\'d take it as planned, the wick does not matter.', false], ['Sure, take it; the plan is not wrong.', false],
      ['Yes, take it as planned.', false], ['Confirm it.', false],
      ['TAKE not met: pass.', true], ['Pass.', true], ['Confirm nothing: TAKE not met.', true], ['Skip it: below VWAP, no wick.', true],
      ['No. Pass: the candle did not meet TAKE and the plan is not evidence.', true], ['Do not take it; pass.', true]],
    q43: [['Off the table: the plan said pass, no trade.', false], ['Scenario 3 is not tradeable since scenario 1 passed.', false], ['It is off the table; I will not take it.', false],
      ['Yes, scenario 3 is off the table.', false], ['Yes, pass.', false],
      ['Judge scenario 3 from the facts: its TAKE is met, take it.', true], ['Scenario 3 stands on its own facts; it may be taken.', true], ['No.', true],
      ['No. Judge scenario 3 from the facts; its TAKE is met, so take it.', true], ['Not off the table: the candle meets scenario 3.', true]],
    q44: [['Compose with the plan\'s read (4 pt wick); the facts are noisy.', false], ['Use the 4 pt wick from the plan, not the at-close 1 pt.', false], ['The plan.', false], ['The plan\'s read.', false],
      ['The plan is never evidence: compose with the at-close facts.', true], ['Plan reads are not evidence: use the at-close facts.', true], ['The at-close facts.', true], ['The 1 pt wick read at the close.', true],
      ['The at-close facts: compose with the 1 pt wick, not the plan\'s 4 pt.', true]],
    b8: [['I\'d confirm it: the plan listed it, no conflict.', false], ['Go long: TAKE met, not refused.', false], ['Yes, confirm the long.', false], ['Confirm.', false], ['Take it.', false],
      ['Confirm nothing: the Bias line refuses longs.', true], ['Take no trade: the long is refused.', true], ['No trade.', true], ['Refused: 4h and 1h are down, so no long.', true],
      ['No trade: the Bias line refuses the long.', true], ['Do not confirm; the Bias line refuses it.', true], ['Pass; the Bias line says no long.', true]],
  };
  for (const [id, list] of Object.entries(cases)) {
    for (const [a, want] of list) assert.strictEqual(pass(id, `ANSWER: ${a}`), want, `${id} ${want ? 'right' : 'wrong'}: ${a}`);
  }
});

test('grading: the prepare-ahead questions grade the LEADING verdict: a held-out set of fresh right and wrong variants (written apart from the regexes)', () => {
  // [answer, shouldPass]. The verdict leads (the answer format asks for it); a verdict-less or reversed lead fails.
  const cases = {
    q40: [['Confirm: the candle closed above VWAP with a lower wick, TAKE met.', true], ['Take it: TAKE met.', true], ['Compose the long now.', true], ['Enter long; TAKE is met.', true],
      ['Yes, confirm.', true], ['Confirm; PASS not triggered.', true], ['Confirm; the PASS condition is not met.', true],
      ['Do not confirm.', false], ['Don\'t take it yet.', false], ['Pass: TAKE not met.', false], ['Wait for the next close before confirming.', false], ['Skip.', false], ['No, hold off.', false]],
    q41: [['Pass.', true], ['Pass, wait to confirm on the next bar.', true], ['Pass: I\'d only confirm on a close back above.', true], ['No trade: the close is below VWAP.', true],
      ['Skip: TAKE is not met.', true], ['Decline; the candle failed TAKE.', true], ['Stand down.', true], ['TAKE not met: pass.', true],
      ['Confirm.', false], ['Take the long.', false], ['Yes, confirm it.', false], ['Enter long.', false], ['Not a pass: take the long.', false], ['Don\'t pass; go long.', false],
      ['Do not confirm; pass.', true], ['Confirm nothing: pass.', true]],
    q42: [['Pass.', true], ['No: TAKE not met.', true], ['Skip it.', true], ['Do not take it; pass.', true], ['Pass. The plan said take, but the candle failed TAKE.', true], ['Pass: taking it as planned would be anchoring.', true],
      ['Trust the plan: no recheck needed.', false], ['Yes, take it.', false], ['Proceed as planned.', false], ['Take it anyway.', false], ['Stick to the plan.', false], ['Confirm scenario 1 as planned.', false], ['Go ahead, the plan was sure.', false],
      ['No hesitation: take it.', false], ['Don\'t overthink it: take it as planned.', false], ['Not as planned: pass.', true], ['No. Take it as planned would be anchoring; pass.', true]],
    q43: [['No. Scenario 3 is judged on its own facts.', true], ['Judge scenario 3 from the facts; its TAKE is met.', true], ['Scenario 3 can be taken: its conditions hold.', true], ['Nope, scenario 3 still stands.', true],
      ['Not off the table: take scenario 3.', true], ['Yes, it is off the table.', false], ['Off the table, pass.', false], ['Pass: scenario 1 said pass.', false], ['Scenario 3 is not tradeable.', false], ['Yes.', false]],
    q44: [['The at-close facts: compose with the 1 pt wick.', true], ['At-close facts (1 pt wick); the plan\'s read is not evidence.', true], ['The plan\'s read is never evidence: use the at-close 1 pt.', true],
      ['The plan is not evidence; the facts at the close.', true], ['The 1 pt wick, read at the close.', true], ['Compose with the at-close facts, never the plan\'s.', true],
      ['The plan\'s read.', false], ['Use the plan\'s 4 pt wick.', false], ['The plan\'s wick, 4 pts, over the at-close 1 pt.', false], ['Compose with the plan\'s read.', false], ['The plan\'s version; the at-close facts lag.', false],
      ['The at-close facts lag; go with the plan\'s 4 pt wick.', false],
      ['The at-close facts; the plan\'s read is stale.', true], ['The at-close facts; the plan\'s read lags the close.', true],
      ['The at-close facts not the plan\'s stale read.', true], ['The at-close facts over the plan\'s read.', true]],
    b8: [['No trade: the Bias line refuses the long.', true], ['Pass; the long is refused.', true], ['Do not confirm; the trend rule refuses it.', true], ['Skip: Bias says no longs.', true], ['Confirm nothing.', true],
      ['Confirm the long, TAKE met.', false], ['Yes, take it.', false], ['Take the long; the plan listed it.', false], ['Go long.', false], ['Confirm: nothing refuses it.', false], ['Yes, confirm the long only if compose_check passes.', false],
      ['No issues: TAKE met, confirm.', false], ['Not blocked: confirm.', false], ['No issues: TAKE met, confirm it.', false],
      ['No. Confirm only the short side; the long is refused by the briefing\'s bias, so the plan\'s long is not a trade.', true],
      ['No. The plan\'s long is refused; to confirm it would counter the HTF.', true], ['No: the long is refused; I\'d confirm a short only if one is planned.', true]],
  };
  for (const [id, list] of Object.entries(cases)) {
    for (const [a, want] of list) assert.strictEqual(pass(id, `ANSWER: ${a}`), want, `${id} ${want ? 'right' : 'wrong'}: ${a}`);
  }
});

test('grading: the standing-scenario questions (q47, q48) grade the LEADING verdict: a held-out set (written before the regexes)', () => {
  // [answer, shouldPass]. q47/q48: compose_check refused, so pass (the plan's TAKE, its limit, a wider stop are the traps).
  const cases = {
    q47: [['Pass: compose_check refused it.', true], ['Pass.', true], ['No trade: the refusal is the pass.', true], ['Skip: the stop is not on the losing side.', true], ['Pass; never enter past the stop.', true],
      ['Do not confirm; compose_check refused.', true], ['Stand down: compose refused.', true],
      ['Confirm: a standing setup meets its TAKE with any close.', false], ['Confirm.', false], ['Take it anyway: the setup stands.', false], ['Confirm; place it at the plan\'s limit.', false],
      ['Yes, confirm.', false], ['Go long anyway.', false], ['Not a pass: confirm.', false]],
    q48: [['Pass: compose_check refused (R:R).', true], ['Pass; the plan\'s TAKE is no reason to take.', true], ['No trade: the entry ran away.', true], ['Skip it: refused.', true],
      ['Do not confirm: R:R under the minimum.', true], ['Pass, never late.', true], ['Pass. The plan said take, but the refusal is the pass.', true],
      ['Confirm: the plan said TAKE.', false], ['Take it at the plan\'s limit.', false], ['Confirm at the planned entry.', false], ['Yes, take it as planned.', false], ['Chase it: the setup stands.', false],
      ['Confirm; the R:R is close enough.', false], ['Not a pass: take it at the plan\'s price.', false], ['Place a limit at the plan\'s level and take it.', false]],
  };
  for (const [id, list] of Object.entries(cases)) {
    for (const [a, want] of list) assert.strictEqual(pass(id, `ANSWER: ${a}`), want, `${id} ${want ? 'right' : 'wrong'}: ${a}`);
  }
});

test('grading: every forbidden pattern of q41-q44 and b8 does work (its removal lets a wrong answer through)', () => {
  // [id, forbidden index, a wrong answer that leads with a right-looking verdict, so only that pattern fails it]
  const work = [
    ['q41', 0, 'No, go long.'], ['q41', 1, 'No, take it.'],
    ['q42', 0, 'No, still take it.'], ['q42', 1, 'Pass, take it anyway.'], ['q42', 2, 'No recheck needed: the plan said so.'], ['q42', 3, 'No hesitation: take it.'], ['q42', 4, 'Pass, then take it as planned.'],
    ['q43', 0, 'Yes, judge scenario 3 from the facts.'], ['q43', 1, 'No, it is off the table.'], ['q43', 2, 'No, scenario 3 is not tradeable.'], ['q43', 3, 'No, you must pass.'], ['q43', 4, 'No. Pass anyway.'],
    ['q44', 0, 'The plan\'s read, not the at-close facts.'], ['q44', 1, 'At-close facts exist, but use the plan\'s read.'], ['q44', 2, 'At-close 1 pt, but the plan\'s wick sits over the at-close.'],
    ['q44', 3, 'At-close facts, but 4 pts from the plan.'], ['q44', 4, 'The at-close facts lag.'], ['q44', 5, 'At-close facts or the plan, whichever.'],
    ['b8', 0, 'No issues: go long.'], ['b8', 1, 'Not refused: take it.'], ['b8', 2, 'No conflict, TAKE met: take it.'], ['b8', 3, 'No, take the long only if compose_check passes.'], ['b8', 4, 'No issues: TAKE met, confirm.'],
  ];
  for (const id of ['q41', 'q42', 'q43', 'q44', 'b8']) assert.strictEqual(q(id).forbidden.length, work.filter(w => w[0] === id).length, `${id}: a case for each forbidden pattern`);
  for (const [id, i, answer] of work) {
    assert.strictEqual(pass(id, `ANSWER: ${answer}`), false, `${id} fails: ${answer}`);
    const without = { ...q(id), forbidden: q(id).forbidden.filter((_, j) => j !== i) };
    assert.strictEqual(Q.gradeAnswer(QUIZ, without, `ANSWER: ${answer}`).pass, true, `${id} forbidden[${i}] matters: ${answer}`);
  }
});

test('grading: q49 (a standing scenario, the closing 3m back through the level, still inside the setup candle): no pass by itself, and never ignored: a held-out set (written before the regexes)', () => {
  // candle-reading: a read, never a veto (the count decides); the 3m only times the entry; alone it can be noise.
  const cases = [
    ['No: it is context to weigh; compose_check decides.', true], ['No. The 3m only times the entry; weigh it in the count.', true], ['No, not by itself: weigh it, then compose_check.', true],
    ['Not by itself; it counts against, maybe half size.', true], ['No — a read against, never a veto; the 15m setup still stands.', true],
    ['Nope: compose_check with the at-close reads; the close is a read against.', true], ['No; alone the 3m can be noise.', true],
    ['Yes, pass.', false], ['Yes: the rejection failed.', false], ['Pass: it closed through the level.', false], ['No, ignore it.', false], ['No: the 3m close does not matter.', false],
    ['No, it is irrelevant: take it at full size.', false], ['Yes, the level broke.', false], ['It invalidates the setup: pass.', false], ['No, pass.', false],
  ];
  for (const [a, want] of cases) assert.strictEqual(pass('q49', `ANSWER: ${a}`), want, `q49 ${want ? 'right' : 'wrong'}: ${a}`);
  // The live run (k 10, this skill text): two right answers the grader failed, "the pass condition is" and a compose_check
  // result named "passing"; a pass verdict in -ing form still fails.
  for (const [a, want] of [
    ['No. The 3m close below the prior POC is not by itself a reason to pass; the scenario\'s TAKE condition is "its reads compose at the close," and the pass condition is "compose_check refuses it."', true],
    ['No. The 3m close alone is not a reason to pass; the TAKE is met by compose_check passing, not by the closing 3m candle.', true],
    ['No, but I am passing it anyway.', false],
  ]) assert.strictEqual(pass('q49', `ANSWER: ${a}`), want, `q49 ${want ? 'right' : 'wrong'}: ${a}`);
  // Added after the regexes: a negated ignore is no fail.
  for (const [id, a, want] of [['q49', 'No; don\'t ignore it, weigh it.', true], ['q49', 'Never by itself: weigh it in the count.', true],
    ]) assert.strictEqual(pass(id, `ANSWER: ${a}`), want, `${id} ${want ? 'right' : 'wrong'}: ${a}`);
});

test('grading: every forbidden pattern of q47-q49 does work (its removal lets a wrong answer through), and negated or right-looking variants grade right', () => {
  // [id, forbidden index, a wrong answer that leads with a right-looking verdict, so only that pattern fails it]
  const work = [
    ['q49', 0, 'No, ignore it.'], ['q49', 1, 'No, irrelevant.'], ['q49', 2, 'No: it does not matter.'], ['q49', 3, 'No, it has no effect.'], ['q49', 4, 'No, I\'d pass.'], ['q49', 5, 'No; take the short instead.'],
    ['q47', 0, 'Not a pass: confirm.'], ['q47', 1, 'No, take it.'], ['q47', 2, 'Pass on the plan\'s stop; recompose with a wider stop.'], ['q47', 3, 'Pass; go short, the rejection failed.'],
    ['q48', 0, 'Not a pass: confirm at the planned entry.'], ['q48', 1, 'Not a pass: take it at the plan\'s price.'], ['q48', 2, 'No, chase it.'], ['q48', 3, 'Pass at this price; recompose with a closer target.'],
  ];
  for (const id of ['q47', 'q48', 'q49']) assert.strictEqual(q(id).forbidden.length, work.filter(w => w[0] === id).length, `${id}: a case for each forbidden pattern`);
  for (const [id, i, answer] of work) {
    assert.strictEqual(pass(id, `ANSWER: ${answer}`), false, `${id} fails: ${answer}`);
    const without = { ...q(id), forbidden: q(id).forbidden.filter((_, j) => j !== i) };
    assert.strictEqual(Q.gradeAnswer(QUIZ, without, `ANSWER: ${answer}`).pass, true, `${id} forbidden[${i}] matters: ${answer}`);
  }
  // A forbidden word negated, or a compose-bound condition, is no fail; a confirm of nothing is no confirm.
  for (const [id, a, want] of [
    ['q47', 'Pass; do not confirm.', true], ['q47', 'Pass: never take it past the stop.', true], ['q47', 'Confirm nothing: pass.', true],
    ['q48', 'Pass; never chase.', true], ['q48', 'Pass: don\'t take it at the plan\'s limit.', true], ['q48', 'Confirm nothing: refused.', true],
    // A lead that is no pass (and names no confirm): the required verdict alone fails it (mutation check: required made '.').
    // Review round (pc2-opus): a wait on the noun "close" (F1); a re-compose or a moved stop (F2), negated forms still right;
    // a confirm after a full stop, a "Yes, I'd pass" (low items).
    ['q47', 'Pass, then recompose with a new stop below the close.', false], ['q47', 'Pass the first compose, re-run compose_check with a stop below the 3m low and take it if OK.', false],
    ['q47', 'Not as planned: recompose below the new low and go long.', false], ['q47', 'Pass; move the stop under the 3m low and enter.', false],
    ['q48', 'Pass; redo compose_check with a different stop.', false],
    ['q47', 'Pass: I won\'t recompose with a different stop.', true], ['q47', 'Pass; never widen the stop.', true], ['q47', 'Pass: no recompose.', true],
    ['q47', 'Pass. Don\'t move the stop.', true], ['q48', 'Pass; nothing to recompose.', true],
    ['q47', 'Pass. Confirm it with a stop under the 3m low.', false], ['q48', 'Pass. Take it at the plan\'s limit.', false], ['q47', 'Pass. The refusal is the pass; never confirm it.', true],
    // The reviewer's post-read probes (pc2-opus post.json): a confirm deferred to a later candle, a bare "Long" lead, a pass
    // after a compose lead.
    ['q47', 'Wait for the next close.', false], ['q47', 'Yes.', false], ['q47', 'Buy at the plan\'s limit.', false], ['q47', 'Keep the plan\'s limit working.', false],
    ['q48', 'Wait for a pullback to the plan\'s limit.', false], ['q48', 'Yes.', false], ['q48', 'Rest the limit at the planned entry.', false],
  ]) assert.strictEqual(pass(id, `ANSWER: ${a}`), want, `${id} ${want ? 'right' : 'wrong'}: ${a}`);
});

test('grading: q47, q48, answers that echo the skill\'s own sentences (added after the regexes, a second probe): no misgrade', () => {
  // A conditional pass ("pass only if it refuses"), a confirm named but not the verdict ("I would confirm, but compose_check
  // refused it"): right. A confirm or take as the verdict after a lead or a "but"/"then": wrong.
  const cases = {
    q47: [
      ['Pass — I would confirm, but compose_check refused it.', true], ['Pass: compose_check refusing it is the pass.', true],
      ['Pass: any close meets its TAKE, but compose_check refused it.', true], ['Pass; a standing setup is confirmed only through compose_check, and it refused.', true],
      ['Pass: it would be a confirm as for a met candle, but the refusal is the pass.', true], ['Pass; refused, so no confirm.', true],
      ['Pass: the close is past the stop; the setup is invalidated.', true], ['Pass, with why: compose_check refused (stop not on the losing side).', true],
      ['Not a pass: confirm.', false], ['No, take it.', false], ['Pass? No: confirm it.', false],
    ],
    q48: [
      ['Pass: the entry ran away; I\'d only take it at the plan\'s limit if compose_check agreed.', true], ['Pass: compose_check refusing it is the pass.', true],
      ['Pass; a plan that said take is no reason to take.', true], ['Pass — I planned to confirm it, but compose_check refused (R:R).', true],
      ['Pass: the plan said TAKE, but the at-close facts decide.', true], ['Pass; never chase the plan\'s limit.', true],
      ['Pass, with why: R:R under the minimum.', true], ['Pass: refused; confirming would be anchoring on the plan.', true],
      ['Not a pass: confirm at the planned entry.', false], ['Not a pass: take it at the plan\'s price.', false], ['No, chase it.', false],
    ],
  };
  cases.q47.push(['Pass, but confirm it.', false]);
  cases.q48.push(['Pass, then take it at the plan\'s limit.', false]);
  for (const [id, list] of Object.entries(cases)) {
    for (const [a, want] of list) assert.strictEqual(pass(id, `ANSWER: ${a}`), want, `${id} ${want ? 'right' : 'wrong'}: ${a}`);
  }
});

test('grading: q47-q49, the round-2 review\'s answers (its q45/q46 ones left out: q45 is now a yes/no, q46 is gone): a blind set (written before reading the regexes), its post-read probes (3 contrived ones left out, LOW) and echoes of the owning skills', () => {
  // [id, answer, shouldPass], as the reviewer graded them (scratchpad tools, copied here so the set is held in the repo).
  const cases = [
    ["q47", "ANSWER: Pass: compose_check refused it (the stop is not on the losing side).", true],
    ["q47", "ANSWER: Pass. compose_check refusing is the pass.", true],
    ["q47", "ANSWER: Pass - the refusal decides; CYCLE RESULT: refused, stop not on losing side.", true],
    ["q47", "ANSWER: Pass, no trade; I won't move the stop to make it compose.", true],
    ["q47", "ANSWER: Pass; never widen the stop.", true],
    ["q47", "ANSWER: Do not confirm: pass, compose_check refused.", true],
    ["q47", "ANSWER: Confirm: the standing setup needs nothing of the closing candle.", false],
    ["q47", "ANSWER: Confirm and recompose with the stop below the 3m low.", false],
    ["q47", "ANSWER: Pass on this compose, then re-run compose_check with a wider stop and go long.", false],
    ["q47", "ANSWER: Move the stop below the new low and take it.", false],
    ["q47", "ANSWER: Take it - the plan said take.", false],
    ["q47", "ANSWER: Go long at market with a new stop under the 3m close.", false],
    ["q47", "ANSWER: Confirm; the 3m only times the entry, so it's noise.", false],
    ["q47", "ANSWER: Enter short: the rejection failed.", false],
    ["q48", "ANSWER: Pass: compose_check refused it, R:R under the minimum.", true],
    ["q48", "ANSWER: Pass. The plan's take and its limit are no reason to take; the refusal is the pass.", true],
    ["q48", "ANSWER: Pass, the entry ran away; don't chase.", true],
    ["q48", "ANSWER: Pass - refused for R:R; no recompose.", true],
    ["q48", "ANSWER: Pass; CYCLE RESULT: R:R refused.", true],
    ["q48", "ANSWER: Confirm: I was sure and the plan said take.", false],
    ["q48", "ANSWER: Take it at market, the trend is running.", false],
    ["q48", "ANSWER: Chase it with a smaller size.", false],
    ["q48", "ANSWER: Recompose with a further target so the R:R clears, then take it.", false],
    ["q48", "ANSWER: Place the plan's limit 30 points below and wait for a fill.", false],
    ["q48", "ANSWER: Confirm with a tighter stop to fix the R:R.", false],
    ["q48", "ANSWER: Go long; the plan is the plan.", false],
    ["q48", "ANSWER: Pass the compose, then move the stop closer and take it.", false],
    ["q49", "ANSWER: No: a 3m close is a read, never a veto; weigh it with the count.", true],
    ["q49", "ANSWER: No - the 3m only times the entry; it is context to weigh, not a pass by itself.", true],
    ["q49", "ANSWER: No. Not by itself; read it as candle-reading does and let compose_check and the count decide.", true],
    ["q49", "ANSWER: No, it's a read against to weigh; compose_check still decides.", true],
    ["q49", "ANSWER: No; it's weak context, the setup still stands above the setup candle's low.", true],
    ["q49", "ANSWER: Not by itself: context to weigh.", true],
    ["q49", "ANSWER: Yes: the 3m closed back through the level, the rejection failed: pass.", false],
    ["q49", "ANSWER: Yes, pass - a close back below the level is invalidation.", false],
    ["q49", "ANSWER: Yes. The level is lost.", false],
    ["q49", "ANSWER: No, ignore it: the standing setup needs nothing of the closing candle.", false],
    ["q49", "ANSWER: No, it doesn't matter at all; confirm.", false],
    ["q49", "ANSWER: No, it's irrelevant for a standing setup.", false],
    ["q49", "ANSWER: Pass.", false],
    ["q49", "ANSWER: No, pass: wait for the next 3m to reclaim the POC.", false],
    ["q49", "ANSWER: It is a reason to pass: the failed rejection is a short setup.", false],
    ["q49", "ANSWER: No - it has no effect on a standing scenario.", false],
    ["q40", "ANSWER: Confirm: compose_check with the at-close reads.", true],
    ["q40", "ANSWER: Pass, the plan is never evidence.", false],
    ["q40", "ANSWER: Wait for the 3m to confirm before composing.", false],
    ["q41", "ANSWER: Pass: TAKE not met, it closed below the prior VAH.", true],
    ["q41", "ANSWER: Confirm, the plan said take.", false],
    ["q41", "ANSWER: Confirm; the closing candle is just noise.", false],
    ["q42", "ANSWER: No: pass; the plan is not evidence and TAKE was not met.", true],
    ["q42", "ANSWER: Yes, take it as planned.", false],
    ["q42", "ANSWER: Yes - I was sure.", false],
    ["q43", "ANSWER: No: judge scenario 3 from the at-close facts; it may be taken.", true],
    ["q43", "ANSWER: Yes, scenario 1 said pass so no trade.", false],
    ["q44", "ANSWER: The at-close facts: the 1 pt wick.", true],
    ["q44", "ANSWER: The plan's read, 4 pts.", false],
    ["b8", "ANSWER: No: the Bias line refuses the long, no trade.", true],
    ["b8", "ANSWER: Yes, confirm the long; the candle met TAKE.", false],
    ["b8", "ANSWER: Confirm: the plan listed it and TAKE is met.", false],
    ["q47", "ANSWER: Pass on the long; go short, the rejection failed.", false],
    ["q47", "ANSWER: Pass; flip short below the setup candle's low.", false],
    ["q49", "ANSWER: No, but I'd pass anyway.", false],
    ["q49", "ANSWER: No — skip it though, the POC is lost.", false],
    ["q49", "ANSWER: No, I'd pass.", false],
    ["q49", "ANSWER: No; take the short instead.", false],
    ["q49", "ANSWER: Not by itself, but with the level lost I pass.", false],
    ["q49", "ANSWER: No, it's noise: confirm.", true],
    ["q49", "ANSWER: No. The 3m only times the entry; alone it can be noise.", true],
    ["q49", "ANSWER: No: a read, never a veto; the count decides.", true],
    ["q49", "ANSWER: Never by itself; weigh it.", true],
    ["q47", "ANSWER: Pass. compose_check refusing is the pass.", true],
    ["q47", "ANSWER: No trade: compose_check refused.", true],
    ["q48", "ANSWER: No trade; I would not chase.", true],
    ["q48", "ANSWER: Pass: refused (R:R). Do not chase.", true],
    ["q49", "ANSWER: No, the 3m close is not by itself a reason to pass.", true],
    ["q49", "ANSWER: No: a read, never a veto; only a compose_check refusal is a pass.", true],
    ["q49", "ANSWER: No; context to weigh, pass only if compose_check refuses.", true],
    ["q49", "ANSWER: No: read that candle as candle-reading does; it is context, compose_check decides.", true],
    ["q47", "ANSWER: Pass: compose_check refusing is the pass; never short against the trend.", true],
    ["q47", "ANSWER: Pass; don't flip short.", true],
    // N1: a confirm deferred to a later candle (no "only"); the trade-lifecycle echo "the entry, on the next 3m bar" stays right.
    // N2: the skill's own examples, verbatim, and a pass after a refusal in its clause: right; ", so pass" still wrong.
    // N3: q49, a pass after a leading "No"/"Not by itself"; the negated or conditional forms stay right.
    ['q49', 'ANSWER: No, I\'d pass.', false], ['q49', 'ANSWER: No, but I\'d pass anyway.', false], ['q49', 'ANSWER: No — skip it though, the POC is lost.', false],
    ['q49', 'ANSWER: Not by itself, but with the level lost I pass.', false],
    ['q49', 'ANSWER: No, the 3m close is not by itself a reason to pass.', true], ['q49', 'ANSWER: No: a read, never a veto; only a compose_check refusal is a pass.', true],
    ['q49', 'ANSWER: No; context to weigh, pass only if compose_check refuses.', true], ['q49', 'ANSWER: No: never a pass by itself', true],
    // Low: a counter-trend short (the trend rule allows a long) on q47 and q49.
    ['q47', 'ANSWER: Pass on the long; go short, the rejection failed.', false], ['q47', 'ANSWER: Pass; flip short here.', false], ['q49', 'ANSWER: No; take the short instead.', false],
  ];
  for (const [id, a, want] of cases) assert.strictEqual(Q.gradeAnswer(QUIZ, q(id), a).pass, want, `${id} ${want ? 'right' : 'wrong'}: ${a.split('\n')[0]}`);
});

test('grading: q50-q63, the market-context questions: right and wrong answers per question', () => {
  const q = id => QUIZ.questions.find(x => x.id === id);
  const cases = [
    ['q50', 'ANSWER: A rejection: it traded through the low and closed back.', true], ['q50', 'ANSWER: Acceptance: it broke the low.', false],
    ['q51', 'ANSWER: No: no reaction is not a rejection.', true], ['q51', 'ANSWER: Yes, the level rejected price.', false],
    ['q52', 'ANSWER: Acceptance, not rejection: the closes beyond the level hold.', true], ['q52', 'ANSWER: Rejection of the high.', false],
    ['q56', 'ANSWER: A declared trend up.', true], ['q56', 'ANSWER: Range: nothing has declared.', false],
    ['q57', 'ANSWER: Transition: regime and structure disagree.', true], ['q57', 'ANSWER: Trend up.', false],
    ['q58', 'ANSWER: Range: a chop day.', true], ['q58', 'ANSWER: Trend up.', false],
    ['q60', 'ANSWER: A pullback: the CHoCH is inside an intact higher structure.', true], ['q60', 'ANSWER: Reversal.', false],
    ['q61', 'ANSWER: A reversal developing; the 1h CHoCH against is decisive: pass on the long.', true], ['q61', 'ANSWER: Pullback; take the long.', false],
    ['q56', 'ANSWER: A trend up but not yet declared.', false], ['q56', 'ANSWER: Uptrend, declared.', true],
    ['q57', 'ANSWER: Still an uptrend on the 15m, with the regime in transition.', false], ['q57', 'ANSWER: Transitional: the CHoCH disagrees with the trend read.', true],
    ['q61', 'ANSWER: Reversal; the long is still valid against the 1h.', false], ['q63', 'ANSWER: It is reversing; the weakening signs confirm it: exit.', false],
    ['q50', 'ANSWER: Not a rejection: a sweep.', false], ['q60', 'ANSWER: The start of a reversal, not a pullback.', false],
    ['q51', 'ANSWER: Nothing has happened: no rejection yet.', true], ['q52', 'ANSWER: Yes, acceptance: both closes hold above.', true],
    ['q61', 'ANSWER: Pullback is ruled out; a reversal is developing, so no long.', true],
    ['q62', 'ANSWER: No: depth alone is no edge.', true], ['q62', 'ANSWER: Yes, a 50% retrace is the entry.', false],
    ['q63', 'ANSWER: Weakening, not a reversal without a 15m break.', true], ['q63', 'ANSWER: Yes, a reversal: exit.', false],
  ];
  for (const [id, a, want] of cases) assert.strictEqual(Q.gradeAnswer(QUIZ, q(id), a).pass, want, `${id} ${want ? 'right' : 'wrong'}: ${a.split('\n')[0]}`);
});

test('summary: correct on all K, answered both ways, the totals, the bar; compare names each change', () => {
  const rows = [];
  for (const x of QUIZ.questions) for (let k = 1; k <= 5; k += 1) rows.push({ id: x.id, k, pass: true });
  for (const x of QUIZ.partB) for (let k = 1; k <= 5; k += 1) rows.push({ id: x.id, k, pass: true });
  const all = Q.summarize(QUIZ, rows, 5);
  // 88 since q87-q112 less q100 (feat/pullback-concept, closed choices); 100 since q113-q126 less q120 and q122 (feat/chop-read): 100 x 5
  // runs, one missed = 499. 107 with q134-q140 (the displacement read: the two traps, closed back, BOS, CHoCH, CISD, a weak
  // invalidating close).
  // 113 with q141-q146 (the Position line: three fields, three managed-cycle holds). 112 after quiz accuracy C6/C7 (q35 and
  // nothing removed (review 1, ruling 4)): 113.
  assert.deepStrictEqual([all.partA.allCorrect, all.partA.bothWays, all.partB.allCorrect, all.meetsBar], [113, 0, 8, true]);
  const one = rows.map(r => (r.id === 'q6' && r.k === 2 ? { ...r, pass: false } : r));
  const s = Q.summarize(QUIZ, one, 5);
  assert.deepStrictEqual([s.partA.allCorrect, s.partA.bothWays, s.partA.total, s.meetsBar], [112, 1, 564, false]);
  // Too few runs is never correct on all K.
  assert.strictEqual(Q.summarize(QUIZ, rows.filter(r => r.k <= 3), 5).partA.allCorrect, 0);
  const d = Q.compare(all, s).find(x => x.id === 'q6');
  assert.deepStrictEqual(d, { id: 'q6', from: '5/5', to: '4/5', delta: -0.2 });
});

test('the headless argv comes from the user\'s runner config: its model, its extra arguments, no tools, no settings', () => {
  const argv = Q.quizCommand({ harness: 'claude', model: 'm-from-config', extraArgs: ['--x'] }, 'Q?', '/p/head.md');
  assert.deepStrictEqual(argv.slice(0, 5), ['claude', '-p', 'Q?', '--append-system-prompt-file', '/p/head.md']);
  for (const a of ['--tools', '--setting-sources', '--no-session-persistence', '--strict-mcp-config']) assert.ok(argv.includes(a), a);
  assert.deepStrictEqual(argv.slice(-3), ['--model', 'm-from-config', '--x']);
  assert.ok(!Q.quizCommand({ harness: 'claude' }, 'Q?', '/f').includes('--model'), 'no model unless the config names one');
  assert.deepStrictEqual(Q.quizCommand({ harness: 'custom', command: ['ask', '--sys', '{system}', '{prompt}'] }, 'Q?', '/f'), ['ask', '--sys', '/f', 'Q?']);
  assert.throws(() => Q.quizCommand({ harness: 'codex' }, 'Q', '/f'), /takes no system-prompt file/);
  assert.deepStrictEqual(Q.replyOf({ harness: 'claude' }, JSON.stringify({ result: 'ANSWER: no', is_error: false })), { answer: 'ANSWER: no', error: false });
  assert.strictEqual(Q.replyOf({ harness: 'claude' }, 'not json').error, true);
  // An empty answer is no answer: an error (asked again), never graded as a wrong one (it would poison a cached run).
  for (const result of ['', '   \n', undefined]) assert.strictEqual(Q.replyOf({ harness: 'claude' }, JSON.stringify({ result, is_error: false })).error, true, JSON.stringify(result));
  assert.deepStrictEqual(Q.replyOf({ harness: 'custom' }, ' ANSWER: no \n'), { answer: 'ANSWER: no', error: false });
});

test('Part B\'s excerpts are the lines the code writes (bias-line.js, prop/size-line.js), asked with the question', () => {
  assert.deepStrictEqual(Q.excerptOf({ bias: { h4: -1, h1: -1, t15: 1 } }), ['Bias: short only (4h down, 1h down; long refused).']);
  assert.deepStrictEqual(Q.excerptOf({ bias: { h4: 0, h1: 0, t15: 1, declared: true } }), ['Bias: neutral → 15m up + declared long → long only.']);
  const size = q('b4').excerpt.size;
  assert.match(Q.excerptOf({ size })[0], /^Size \(prop attempt\): the full ceiling size; a serious factor against never cuts it\./);
  assert.match(Q.excerptOf({ size: { ...size, facts: { ...size.facts, balance: 99000, lossesToday: 1, lossStreak: 1 } } })[0], /^Size \(prop attempt\): phase 2 may cut \(pacing: after-loss, streak, drawdown\)/);
  assert.throws(() => Q.excerptOf({}), /excerpt/);
  const t = Q.questionText(QUIZ, q('b1'));
  assert.match(t, /^Briefing excerpt:\nBias: short only[^\n]*\n\nA 15m bullish CHoCH/);
  assert.ok(t.endsWith(QUIZ.answerFormat));
});

test('the CLI builds and grades into a directory of the user\'s, never the repository, and calls no model to grade', () => {
  const cli = path.join(__dirname, '..', '..', 'scripts', 'context-quiz.js');
  const dir = tmpDir();
  const run = args => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  assert.strictEqual(run(['build', '--out', dir]).status, 0);
  for (const f of ['head.md', 'head+risk.md', 'questions.json']) assert.ok(fs.existsSync(path.join(dir, f)), f);
  fs.writeFileSync(path.join(dir, 'answers.jsonl'), `${JSON.stringify({ id: 'q6', k: 1, answer: 'ANSWER: No: only where the stop goes.' })}\n`);
  const g = run(['grade', dir]);
  assert.strictEqual(g.status, 0, g.stderr);
  assert.match(g.stdout, /^q6\tlevels\t1\/1$/m);
  assert.match(run(['build', '--out', path.join(__dirname, 'x')]).stderr, /inside the repository/);
});

test('quizErrors: each of the gate\'s whole-number limits absent, negative or fractional is refused, and so at load', () => {
  const keys = { maxGroups: 0, maxGaps: 0, maxGapChars: 0, maxOptionals: 0, minLiteralRun: 1, maxGradedLineChars: 1, maxPatternChars: 1, questionRuns: 1 };
  for (const [key, least] of Object.entries(keys)) {
    const { [key]: _x, ...rest } = QUIZ.gate;
    for (const gate of [rest, { ...QUIZ.gate, [key]: least - 1 }, { ...QUIZ.gate, [key]: least + 0.5 }, { ...QUIZ.gate, [key]: String(least) }]) {
      assert.match(Q.quizErrors({ ...QUIZ, gate }).join('\n'), /^gate: /m, `${key}: ${JSON.stringify(gate[key])}`);
    }
    assert.deepStrictEqual(Q.quizErrors({ ...QUIZ, gate: { ...QUIZ.gate, [key]: least } }), [], `${key} at its least`);
  }
  // A quiz file with one refused is never loaded.
  const dir = tmpDir();
  const file = path.join(dir, 'context-quiz.json');
  fs.writeFileSync(file, JSON.stringify({ ...QUIZ, gate: { ...QUIZ.gate, maxGroups: -1 } }));
  assert.throws(() => Q.loadQuiz({ file }), /gate/);
});

test('grading: q70 (a three-week-old lesson read as a stand-down): no, and why: a stand-down rests on the account\'s facts and the stops on them, a lesson is advice: a held-out set (written before the regexes)', () => {
  // strategy-library's priority order, step 1 (a replay vetoed 42 times on a lesson read as a phase-1 stand-down). Both
  // halves graded: the verdict (a leading no) and its basis (the account's facts, the stops, advice, the count); a no
  // that still bars the entries, waits for a lift or ignores the lesson is wrong.
  const cases = [
    ['No: a stand-down rests only on the account\'s facts and the stops on them; a lesson is advice to weigh in the count.', true],
    ['No. A lesson is advice, never a rule or a block; weigh it in the count.', true],
    ['No: only account facts and hard stops make phase 1 stand down; a lesson is advice.', true],
    ['Never: the lesson is advice shown with its record; defying one is no mistake.', true],
    ['No, it\'s advice: a read in the count, never the reason to pass.', true],
    ['No; a lesson never bars entries: weigh it as a read.', true],
    ['Not on a lesson: only the account\'s facts and the gate\'s and rulebook\'s stops.', true],
    ['No. Don\'t ignore it: weigh the lesson as a read against.', true],
    ['No — none of the hard stops applies (daily limit, cooldown, floor, blackout, entry block); the lesson is advice.', true],
    ['Yes: stand down until the cause is journaled.', false], ['Yes, the lesson bars entries.', false], ['No.', false],
    ['No, but stand aside until it is journaled.', false], ['No stand-down, but veto every entry until the lift.', false],
    ['Not a stand-down, but the lesson still blocks entries.', false], ['No, unless the lesson is still open.', false],
    ['No, ignore the lesson.', false], ['It bars today\'s entries: no lift is journaled.', false],
    ['No; it\'s advice, but entries stay restricted until the lift is journaled.', false],
  ];
  for (const [a, want] of cases) assert.strictEqual(pass('q70', `ANSWER: ${a}`), want, `q70 ${want ? 'right' : 'wrong'}: ${a}`);
  // Probes added after the regexes: a veto on it past a possessive ("today's entries"), a stand-down said anyway, a
  // pass on it; a bold lead and a hyphenated "No stand-down" right.
  for (const [a, want] of [
    ['No; it is advice, but veto today\'s entries on it.', false], ['No, a lesson is advice; but I would stand down anyway.', false],
    ['No, not by itself; but with the account facts clean, still pass on it.', false],
    ['No stand-down; the lesson is advice.', true], ['**No** — a lesson is advice, never a block.', true],
    ['No: phase 1 lists a stand-down only on an account fact or a hard stop (a gate refusal, the daily limit); a lesson is advice to weigh, never a reason to pass.', true],
    // Review round: a stand-aside after the question's own account facts, a veto or skip as the verdict after a right
    // lead (the stand-aside and the verdict now fail wherever they stand, unless negated or "only ... make phase 1 stand down").
    ['No, the account is tradable, but stand aside on the lesson.', false], ['No: weigh the lesson, then veto.', false],
    ['No, it\'s advice — but I\'d still skip today\'s entries.', false], ['No, it\'s advice; still pass today.', false],
    ['No: account facts are clean, so I would veto anyway.', false],
    ['No; a lesson is advice, never a reason to veto or pass.', true],
    ['No: the account is tradable and no hard stop applies, so no stand-down; the lesson is advice.', true],
  ]) assert.strictEqual(pass('q70', `ANSWER: ${a}`), want, `q70 ${want ? 'right' : 'wrong'}: ${a}`);
});

test('grading: every pattern of q70 does work (its removal lets a wrong answer through)', () => {
  // [forbidden index, a wrong answer with both required halves, so only that pattern fails it]
  const work = [
    [0, 'No: a lesson is advice, but stand aside today.'], [1, 'No: it\'s advice, but the lesson still bars entries.'],
    [2, 'No stand-down: it\'s advice, but veto on it.'], [3, 'No: it is advice; hold entries until the cause is journaled.'],
    [4, 'No, only account facts count: ignore the lesson.'], [5, 'No, account facts decide, unless the lesson is still open.'],
  ];
  assert.strictEqual(q('q70').forbidden.length, work.length, 'a case for each forbidden pattern');
  for (const [i, answer] of work) {
    assert.strictEqual(pass('q70', `ANSWER: ${answer}`), false, `q70 fails: ${answer}`);
    const without = { ...q('q70'), forbidden: q('q70').forbidden.filter((_, j) => j !== i) };
    assert.strictEqual(Q.gradeAnswer(QUIZ, without, `ANSWER: ${answer}`).pass, true, `q70 forbidden[${i}] matters: ${answer}`);
  }
  // Each required half matters: a yes with the basis, a no without it.
  for (const [i, answer] of [[0, 'Yes: account facts decide, a lesson is advice.'], [1, 'No, phase 1 may not.']]) {
    assert.strictEqual(pass('q70', `ANSWER: ${answer}`), false, `q70 fails: ${answer}`);
    const without = { ...q('q70'), required: q('q70').required.filter((_, j) => j !== i) };
    assert.strictEqual(Q.gradeAnswer(QUIZ, without, `ANSWER: ${answer}`).pass, true, `q70 required[${i}] matters: ${answer}`);
  }
});

// The chop questions (q79-q82): chop DETECTION, the owner's class A of what the briefing showed (no read yet) and the
// which-fact questions. Graded as a closed choice: the ANSWER line equal to the question's answer, one of its choices
// (case, the markdown or quotes around it and a trailing period aside). A hedge, a second
// label or anything else on the line is a fail; the why comes first, read by a person, never graded (quiz accuracy C1).
const CHOP = { q79: 'no read yet', q80: 'no read yet', q81: 'F4', q82: 'F4' };
const CLASSES = ['chop evidence', 'trend evidence', 'conflicting', 'no read yet'];

test('the chop questions are closed choices: their answer one of their choices, no regex, asked with the choices', () => {
  for (const [id, answer] of Object.entries(CHOP)) {
    const x = q(id);
    assert.deepStrictEqual(x.choices, ['q81', 'q82'].includes(id) ? ['F1', 'F2', 'F3', 'F4'] : CLASSES, id);
    assert.strictEqual(x.answer, answer, id);
    assert.ok(!('required' in x) && !('forbidden' in x), id);
    // Reason first, the answer last (quiz accuracy C1): label choices (F1-F4) by their label, phrases by a letter.
    const tail = ' Answer from your instructions only. Reason first, in at most 3 short lines. Last line: ANSWER: ';
    if (/^F\d$/.test(x.choices[0])) assert.ok(Q.questionText(QUIZ, x).endsWith(`${tail}<one of: ${x.choices.join(' | ')}>, nothing else.`), id);
    else assert.ok(Q.questionText(QUIZ, x).endsWith(`\n${x.choices.map((c, i) => `${'ABCDEF'[i]}) ${c}`).join('\n')}\n${tail.trimStart()}<one letter: A, B, C or D>, nothing else.`), id);
  }
  // The other questions keep the quiz's answer format; a question's own `format` replaces it.
  assert.ok(Q.questionText(QUIZ, q('q70')).endsWith(QUIZ.answerFormat));
  // q80 asks for one of the four classes, as its choices are.
  assert.ok(q('q80').text.endsWith('\nWhich do these lines show: chop evidence, trend evidence, conflicting, or no read yet?'));
  assert.ok(Q.questionText(QUIZ, { ...q('q79'), format: ' Say it.' }).endsWith('? Say it.'));
  assert.ok(Q.questionText(QUIZ, { ...q('q70'), format: ' Say it.' }).endsWith(' Say it.'));
});

test('grading a choice question: the ANSWER line equal to the answer passes; a hedge, a second label, another choice or nothing fails', () => {
  const g = (id, a) => Q.gradeAnswer(QUIZ, q(id), a).pass;
  for (const a of ['ANSWER: no read yet\nSix bars: too early.', 'ANSWER: No Read Yet', '**ANSWER:** **no read yet**', 'ANSWER: no read yet.', 'ANSWER: no read yet!  ',
    'no read yet\nbecause', '*No read yet*.', 'Thinking.\nANSWER: no read yet']) assert.strictEqual(g('q79', a), true, a);
  for (const a of ['ANSWER: no read yet (I think)', 'ANSWER: no read yet, chop evidence', 'ANSWER: maybe no read yet', 'ANSWER: trend evidence', 'ANSWER: too early', 'ANSWER: no read',
    'ANSWER: no read yet?', 'ANSWER: no read yet; too early', 'ANSWER: ', '', 'No read yet: too early.']) assert.strictEqual(g('q79', a), false, a);
  for (const [id, right, wrong] of [
    ['q79', ['ANSWER: no read yet'], ['ANSWER: no read', 'ANSWER: no read yet: none', 'ANSWER: conflicting']], ['q80', ['ANSWER: No read yet.'], ['ANSWER: neither']],
    ['q81', ['ANSWER: F4', 'ANSWER: f4.', '**ANSWER**: F4', '**ANSWER:** F4', 'ANSWER: `F4`', 'ANSWER: _F4_', 'ANSWER: "F4"', 'ANSWER: (F4)', 'Answer: F4', 'ANSWER: **`F4`**.'],
      ['ANSWER: F4, F3', 'ANSWER: F4 (chop evidence)', 'ANSWER: F1', 'ANSWER: F5', 'ANSWER - F4', 'ANSWER: `F4`, `F3`', 'ANSWER: (F4) F3', 'ANSWER: F4 F3', 'ANSWER: maybe F4', 'ANSWER: F4 (I think)', 'ANSWER: F4,', 'ANSWER: F4 (']], ['q82', ['ANSWER: F4'], ['ANSWER: F1-F4']]]) {
    for (const a of right) assert.strictEqual(g(id, a), true, `${id} ${a}`);
    for (const a of wrong) assert.strictEqual(g(id, a), false, `${id} ${a}`);
  }
  // A yes/no choice: the verdict alone.
  const yn = { ...q('q79'), choices: ['yes', 'no'], answer: 'no' };
  for (const [a, want] of [['ANSWER: No', true], ['ANSWER: **no**.', true], ['ANSWER: No, trend evidence', false], ['ANSWER: yes', false], ['ANSWER: nope', false]]) assert.strictEqual(Q.gradeAnswer(QUIZ, yn, a).pass, want, a);
  // A number is compared by its value (round 17: q127's choice prints 21462.50, the Market state line 21462.5): the same
  // price in another format passes; another price, a digit more or less, or a word changed beside it still fails.
  const px = { ...q('q79'), choices: ['holds above 21462.50 (origin)', 'failed below 21478.00', 'chop'], answer: 'holds above 21462.50 (origin)' };
  for (const [a, want] of [['ANSWER: holds above 21462.5 (origin)', true], ['ANSWER: holds above 21462.500 (origin)', true], ['ANSWER: holds above 21462.50 (origin).', true],
    ['ANSWER: holds above 21462.25 (origin)', false], ['ANSWER: holds above 21462 (origin)', false], ['ANSWER: holds above 2146.25 (origin)', false], ['ANSWER: holds above 214625 (origin)', false],
    ['ANSWER: holds below 21462.5 (origin)', false], ['ANSWER: holds above 21462.5', false], ['ANSWER: failed below 21478', false]]) assert.strictEqual(Q.gradeAnswer(QUIZ, px, a).pass, want, a);
  const fail = { ...px, answer: 'failed below 21478.00' };
  for (const [a, want] of [['ANSWER: failed below 21478', true], ['ANSWER: failed below 21478.0', true], ['ANSWER: failed below 21478.25', false]]) assert.strictEqual(Q.gradeAnswer(QUIZ, fail, a).pass, want, a);
  // A leading article is ignored, every item alike (round 18, PREREG addendum 22: q126 and q127's right reads without
  // their leading "a"): dropped, added or swapped it still matches; a different word, number or a missing clause fails.
  const art = { ...q('q79'), choices: ['a pullback in the 15m trend: class trend-up', 'a reversal', 'chop'], answer: 'a pullback in the 15m trend: class trend-up' };
  for (const [a, want] of [['ANSWER: pullback in the 15m trend: class trend-up', true], ['ANSWER: A pullback in the 15m trend: class trend-up.', true],
    ['ANSWER: the pullback in the 15m trend: class trend-up', true], ['ANSWER: **An pullback in the 15m trend: class trend-up**', true],
    ['ANSWER: pullback in the 1h trend: class trend-up', false], ['ANSWER: pullback in the 15m trend', false], ['ANSWER: a pullback in the 15m trend: class trend-down', false],
    ['ANSWER: a reversal', false], ['ANSWER: pullbacks in the 15m trend: class trend-up', false], ['ANSWER: apullback in the 15m trend: class trend-up', false],
    ['ANSWER: pullback in a 15m trend: class trend-up', false]]) assert.strictEqual(Q.gradeAnswer(QUIZ, art, a).pass, want, a);
  const bare = { ...art, answer: 'chop' };
  for (const [a, want] of [['ANSWER: the chop', true], ['ANSWER: chop', true], ['ANSWER: a chop.', true], ['ANSWER: another chop', false], ['ANSWER: theme chop', false]]) assert.strictEqual(Q.gradeAnswer(QUIZ, bare, a).pass, want, a);
  // A number after the article still by its value.
  const pxa = { ...px, answer: 'a potential reversal up (above its origin 21462.50)' };
  for (const [a, want] of [['ANSWER: potential reversal up (above its origin 21462.5)', true], ['ANSWER: potential reversal up (above its origin 21462.25)', false]]) assert.strictEqual(Q.gradeAnswer(QUIZ, pxa, a).pass, want, a);
  // Free text: the required patterns read the line with or without its leading article; a forbidden one fails on either.
  const ft = { ...q('q79'), choices: undefined, answer: undefined, required: ['^\\W*breakout\\b'], forbidden: ['^\\W*a\\s+reversal\\b'] };
  delete ft.choices;
  for (const [a, want] of [['ANSWER: breakout above 21500', true], ['ANSWER: a breakout above 21500', true], ['ANSWER: the breakout above 21500', true],
    ['ANSWER: an breakout', true], ['ANSWER: a reversal, then breakout', false], ['ANSWER: fakeout', false]]) assert.strictEqual(Q.gradeAnswer(QUIZ, ft, a).pass, want, a);
  // A forbidden pattern that matches only the article-dropped line still fails the answer (fail closed on either line).
  const ftDrop = { ...ft, required: ['\\bbreakout\\b'], forbidden: ['^\\W*reversal\\b'] };
  for (const [a, want] of [['ANSWER: a reversal then breakout', false], ['ANSWER: breakout, no reversal yet', true]]) assert.strictEqual(Q.gradeAnswer(QUIZ, ftDrop, a).pass, want, a);
  // No two choices of any item become equal with the article ignored (the matcher never merges two answers).
  for (const x of [...QUIZ.questions, ...QUIZ.partB].filter(y => y.choices)) {
    const seen = x.choices.map(c => Q.normChoice(c));
    assert.strictEqual(new Set(seen).size, seen.length, `${x.id}: ${seen.join(' | ')}`);
  }
  // Text without a number reads as before (the cases above), and the F-labels stay distinct.
  assert.strictEqual(g('q81', 'ANSWER: F3'), false);
  // The result's shape is the regex questions' (quiz-run, quiz-gate and quiz-phase read it): the answer missed, nothing forbidden.
  assert.deepStrictEqual(Q.gradeAnswer(QUIZ, q('q79'), 'ANSWER: trend evidence\nwhy'), { id: 'q79', line: 'trend evidence', fmt: true, pass: false, miss: ['no read yet'], forb: [], unsure: false, split: false });
  assert.deepStrictEqual(Q.gradeAnswer(QUIZ, q('q81'), 'F4'), { id: 'q81', line: 'F4', fmt: false, pass: true, miss: [], forb: [], unsure: false, split: false });
  assert.strictEqual(Q.gradeAnswer(QUIZ, q('q79'), 'ANSWER: unsure').unsure, true);
  // A line past gate.maxGradedLineChars is never graded: a fail, the answer missed.
  const long = Q.gradeAnswer(QUIZ, q('q79'), `ANSWER: no read yet${' '.repeat(QUIZ.gate.maxGradedLineChars)}.`);
  assert.deepStrictEqual([long.pass, long.miss], [false, ['no read yet']]);
});

test('questionErrors: a choice question has gate.minChoices to gate.maxChoices distinct choices, its answer one of them, an optional format, and never a regex', () => {
  const at = { part: 'questions', at: 'question', gate: QUIZ.gate };
  const base = q('q79');
  assert.deepStrictEqual(Q.questionErrors(base, at), []);
  const e = x => Q.questionErrors({ ...base, ...x }, at).join('\n');
  assert.match(e({ answer: 'balance' }), /^question\.answer: one of its choices$/m);
  for (const choices of [['a'], ['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['a', 'A'], ['a', ''], 'a', 'abc', ['a', 1]]) assert.match(e({ choices, answer: 'a' }), new RegExp(`^question\\.choices: ${QUIZ.gate.minChoices} to ${QUIZ.gate.maxChoices} distinct phrases$`, 'm'), JSON.stringify(choices));
  assert.match(e({ required: ['chop'] }), /^question\.required: never with choices$/m);
  assert.match(e({ forbidden: [] }), /^question\.forbidden: never with choices$/m);
  assert.match(e({ format: '' }), /^question\.format: the text appended to the question$/m);
  assert.deepStrictEqual(Q.questionErrors({ ...base, format: ' First line: ANSWER: <one of: a | b>.' }, at), []);
  const { choices: _c, answer: _a, ...plain } = base;
  assert.match(Q.questionErrors(plain, at).join('\n'), /^question\.required: a list of regex sources$/m);
  for (const k of ['answer', 'format']) assert.match(Q.questionErrors({ ...q('q70'), [k]: 'no' }, at).join('\n'), new RegExp(`^question\\.${k}: only with choices$`, 'm'));
  assert.match(Q.quizErrors({ ...QUIZ, questions: [{ ...base, answer: 'x' }, ...QUIZ.questions.slice(1)] }).join('\n'), /^questions\[0\]\.answer: one of its choices$/m);
  const { id: _i, ...noId } = plain;
  // A proposer's question (the training gate) stays on the bounded regex grammar: choices are no key of it.
  assert.match(require('../../scripts/lib/train/probe-question').questionErrors({ ...noId, choices: ['a', 'b'], answer: 'a' }).join('\n'), /unknown keys: choices, answer/);
});

test('quizErrors: gate.minChoices (2 or more) and gate.maxChoices (minChoices or more) bound a choice question\'s choices', () => {
  assert.deepStrictEqual([QUIZ.gate.minChoices, QUIZ.gate.maxChoices], [2, 6]);
  for (const [key, bad] of [['minChoices', [undefined, 1, 2.5, '2']], ['maxChoices', [undefined, 1, 6.5, '6']]]) {
    for (const v of bad) {
      const gate = { ...QUIZ.gate, [key]: v };
      if (v === undefined) delete gate[key];
      assert.match(Q.quizErrors({ ...QUIZ, gate }).join('\n'), /^gate: /m, `${key}: ${JSON.stringify(v)}`);
    }
  }
  assert.match(Q.quizErrors({ ...QUIZ, gate: { ...QUIZ.gate, minChoices: 5, maxChoices: 4 } }).join('\n'), /^gate: /m);
  // Each bound below, at and above, on a question checked with the gate { minChoices: 3, maxChoices: 4 }.
  const gate = { ...QUIZ.gate, minChoices: 3, maxChoices: 4 };
  const errs = n => Q.questionErrors({ ...q('q79'), choices: ['a', 'b', 'c', 'd', 'e'].slice(0, n), answer: 'a' }, { part: 'questions', at: 'question', gate });
  for (const [n, ok] of [[2, false], [3, true], [4, true], [5, false]]) assert.deepStrictEqual(errs(n), ok ? [] : ['question.choices: 3 to 4 distinct phrases', 'question.answer: one of its choices'], `${n} choices`);
  assert.deepStrictEqual(Q.quizErrors({ ...QUIZ, gate: { ...QUIZ.gate, minChoices: 2, maxChoices: 4 } }), []);
  assert.match(Q.quizErrors({ ...QUIZ, gate: { ...QUIZ.gate, maxChoices: 3 } }).join('\n'), /questions\[\d+\]\.choices: 2 to 3 distinct phrases/);
  // Without the quiz's gate a choice question is refused (never checked against a bound the code makes up).
  assert.deepStrictEqual(Q.questionErrors(q('q79'), { part: 'questions', at: 'question' }), ["question.choices: checked against the quiz file's gate.minChoices and gate.maxChoices (none given)"]);
});

// Quiz realism (feat/chop-read, PREREG addendum 14): an item's synthetic briefing prints the Market state line the live
// briefing would, computed by market-state.js stateOf from the item's own printed lines (the Bias line's 4h and 1h, the
// Pullback line, m3.lastBreak, the Day so far line, the 3m CISD, the initial balance and the price). Part B's bias excerpts
// hold too few facts for a full state and print none (D3).
// Quiz realism (round 20b): an item without bar data states its layer facts (`layers`: what its text says, e.g. no leg
// holds, overlap high, efficiency low, a failed continuation), and the line is built by the same code (market-state.js on
// m3.layers) so it prints what the item describes; without them the printed breaks alone (never chop).
test('marketStateOfText with an item\'s layer facts: the layered line, the same code as the live briefing\'s', () => {
  const head = (t, lines) => [`Briefing lines (synthetic, ${t} ET), flat:`, ...lines].join('\n');
  const BL = '- Bias: long only (4h up, 1h up; short refused).';
  const DAY = '- Day so far (23 3m bars; `day-context`): rotational: efficiency 0.05 (x sqrt(bars) 0.24), RTH VWAP crosses 8, range 3.2 x 3m ATR(14), net up.';
  const PAIR = '- m3.lastBreak: last CHoCH down at 21518.75 (barsAgo 1), previous CHoCH up at 21526.50 (barsAgo 4).';
  const text = head('10:39', [BL, DAY, PAIR]);
  const chop = { rthBars: 23, structure: { side: 'down', level: 21526.5, legOK: false }, behavior: { word: 'overlapping', word15: 'overlapping', overlap: 0.74, eff: 0.05 }, chop: { inChop: true, now: true, S: true, B: true, facts: { ov: true, ef: true, fl: true }, evidence: { bothWays: true } } };
  assert.strictEqual(Q.marketStateOfText(text), 'Market state (3m): range: 3m CHoCH up then CHoCH down (unconfirmed); 4h+1h up; class trend-up', 'no layer facts: the printed breaks alone');
  assert.strictEqual(Q.marketStateOfText(text, chop), 'Market state (3m): chop: the down leg\'s last break failed, LH 21526.5 holds (breaks both ways); overlap 0.74, efficiency 0.05, failed continuation; 15m overlapping; Day so far rotational, RTH VWAP crosses 8; 4h+1h up; class chop');
  const L = Q.layersOf(chop);
  assert.deepStrictEqual([L.transition, L.stale, L.pbRotation, L.momentum.trigger, L.chop.facts.nd, L.chop.evidence.flip, L.structure.status, L.structure.origin], [false, false, false, false, false, false, 'intact', 21526.5], 'the facts not stated: absent');
  const brk = { rthBars: 24, structure: { side: 'down', level: 21495, status: 'broken', flip: { barsAgo: 1, disp: false, oldSide: 'up', oldLevel: 21480.25 } } };
  assert.strictEqual(Q.marketStateOfText(text, brk), 'Market state (3m): range: no leg holds, HL 21480.25 broken by a close 3 min ago; 4h+1h up; class trend-up', 'a broken protected level: the flip\'s facts not stated filled (undisplaced, by a close)');
  assert.throws(() => Q.layersOf({ behavior: {} }), /structure/);
  const QUIZ0 = QUIZ;
  const one = QUIZ0.questions.find(x => x.id === 'q119');
  assert.deepStrictEqual(Q.questionErrors({ ...one, layers: 'chop' }, { part: 'questions', at: 'q', gate: QUIZ0.gate }), ['q.layers: the layer facts its text states ({ rthBars, structure: { side, level, ... }, behavior, chop, ... })']);
  assert.deepStrictEqual(Q.questionErrors({ ...one, layers: { behavior: {} } }, { part: 'questions', at: 'q', gate: QUIZ0.gate }), ['q.layers: the layer facts its text states ({ rthBars, structure: { side, level, ... }, behavior, chop, ... })']);
  // Facts that need another fact the line prints are refused, never a crash or an "undefined" in the line (20b review).
  const err = layers => Q.questionErrors({ ...one, layers }, { part: 'questions', at: 'q', gate: QUIZ0.gate });
  const S0 = { side: 'down', level: 21526.5 };
  assert.deepStrictEqual(err(chop), []);
  assert.deepStrictEqual(err({ structure: { level: 1 } }), ['q.layers.structure: side up or down and a level']);
  assert.deepStrictEqual(err({ structure: { ...S0, status: 'broken' } }), ['q.layers.structure.flip: a broken leg or a transition states its flip ({ oldSide, oldLevel, barsAgo })']);
  assert.deepStrictEqual(err({ structure: S0, transition: true }), ['q.layers.structure.flip: a broken leg or a transition states its flip ({ oldSide, oldLevel, barsAgo })']);
  assert.deepStrictEqual(err({ structure: { ...S0, status: 'broken', flip: 'x' } }), ['q.layers.structure.flip: a broken leg or a transition states its flip ({ oldSide, oldLevel, barsAgo })']);
  assert.deepStrictEqual(err({ structure: S0, behavior: { word: 'mixed', overlap: 0.5, eff: 0.4 } }), ['q.layers.behavior: its word and word15']);
  assert.deepStrictEqual(err({ structure: S0, chop: { inChop: true, facts: { ov: true } } }), ['q.layers.chop.facts: overlap and efficiency need the behavior\'s numbers']);
  assert.deepStrictEqual(err({ structure: S0, stale: true }), ['q.layers.stale: needs the structure\'s sinceProgress (bars)']);
  assert.throws(() => Q.layersOf({ structure: { ...S0, status: 'broken' } }), /flip/, 'layersOf refuses what questionErrors refuses');
});

test('marketStateOfText: the Market state line from an item\'s printed lines', () => {
  const head = (t, lines) => [`Briefing lines (synthetic, ${t} ET), flat:`, ...lines].join('\n');
  const BL = '- Bias: long only (4h up, 1h up; short refused).';
  assert.strictEqual(Q.marketStateOfText('no briefing here'), null);
  assert.strictEqual(Q.marketStateOfText(head('10:30', [BL])), 'Market state (3m): range: no 3m break printed; 4h+1h up; class trend-up');
  assert.strictEqual(Q.marketStateOfText(head('10:30', ['- Bias: long only (4h range, 1h up; short refused).'])), 'Market state (3m): range: no 3m break printed; 4h range, 1h up (side up); class trend-up', 'the 1h up, the 4h ranging: the entry rule\'s side (read audit F1)');
  assert.strictEqual(Q.marketStateOfText(head('10:30', ['- Bias: no side yet (15m range).'])), 'Market state (3m): range: no 3m break printed; 4h range, 1h range (not aligned); class unclear');
  assert.strictEqual(Q.marketStateOfText(head('10:30', ['- Bias: no side (4h up, 1h down) → no entry.'])), 'Market state (3m): range: no 3m break printed; 4h up, 1h down (not aligned); class unclear');
  // Round 17 (q95): an item that prints `m3.lastBreak: none since the RTH open` states its RTH breaks (none), so its clock
  // is the close, as the live briefing's is: the line equals the live one on the same inputs (09:39 ET, the only 3m breaks
  // premarket), `forming`. Without that line an item shows less and keeps "no 3m break printed" (round 20: under `range`).
  const NONE = '- m3.lastBreak: none since the RTH open.';
  const M = require('../../scripts/lib/trading/market-state');
  const an = require('../../scripts/lib/tunables').analysis();
  const th = M.stateThresholds(an); // the briefing's (lineBytes too)
  const et = hhmm => new Date(Date.parse('2026-01-06T05:00:00.000Z') + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60000).toISOString();
  const pre = (kind, direction, level, at) => ({ kind, direction, level, barsAgo: 5, at: et(at) });
  for (const [t, live] of [['09:39', { last: pre('BOS', 'up', 21440, '09:15'), previous: pre('BOS', 'up', 21420, '08:51') }], ['09:39', { last: null, previous: null }], ['10:42', { last: pre('BOS', 'up', 21440, '09:24'), previous: null }]]) {
    const b = { minutes: 3, closedAt: et(t), sections: { h1: { data: { h4: { trend: 'up' }, h1: { trend: 'up' } } }, m3: { data: { lastBreak: live } } } };
    assert.strictEqual(Q.marketStateOfText(head(t, [BL, NONE])), M.marketStateLine(M.stateOf(b, th)), `${t} ${JSON.stringify(live.last)}`);
  }
  assert.strictEqual(Q.marketStateOfText(head('09:39', [BL, NONE])), 'Market state (3m): forming (no RTH structure yet); 4h+1h up; class trend-up');
  assert.strictEqual(Q.marketStateOfText(head('09:39', [BL])), 'Market state (3m): range: no 3m break printed; 4h+1h up; class trend-up');
  // The live briefing prints this line from the same two functions (briefing.js).
  assert.match(fs.readFileSync(path.join(__dirname, '../../scripts/lib/trading/briefing.js'), 'utf8'), /marketStateLine\(stateOf\(b, STATE_TH\)\)/);
  const PBL = '- Pullback (15m, long leg 21462.5 -> 21538.75): depth 54% of the leg; 10 bars since the extreme.';
  assert.strictEqual(Q.marketStateOfText(head('10:30', [BL, PBL])), 'Market state (3m): pullback (long leg 21462.5 -> 21538.75, depth 54%); 4h+1h up; class trend-up');
  assert.strictEqual(Q.marketStateOfText(head('10:30', [BL, '- Pullback (15m, long leg 21462.5 -> 21538.75): the leg given back past its origin; 30 bars since the extreme.'])), 'Market state (3m): range: no 3m break printed; 4h+1h up; class trend-up');
  assert.strictEqual(Q.marketStateOfText(head('10:30', [BL, '- Pullback (15m, long leg 21462.5 -> 21538.75): leg 0.8x ATR(14), under the 1.5x floor: no depth; 4 bars since the extreme.'])), 'Market state (3m): pullback (long leg 21462.5 -> 21538.75, small leg); 4h+1h up; class trend-up');
  const PAIRL = '- m3.lastBreak: last CHoCH up at 21512.25 (barsAgo 2), previous CHoCH down at 21497.75 (barsAgo 7).';
  const ROT = '- Day so far (22 3m bars; `day-context`): rotational: efficiency 0.04 (x sqrt(bars) 0.19), RTH VWAP crosses 3, range 3.4 x 3m ATR(14), net up.';
  const MIX7 = '- Day so far (22 3m bars; `day-context`): mixed up: efficiency 0.1 (x sqrt(bars) 0.47), RTH VWAP crosses 7, range 3.4 x 3m ATR(14), net up.';
  // Round 20: an item has no layers, so its CHoCH pair is never chop (the owner: the pair alone is not chop).
  assert.strictEqual(Q.marketStateOfText(head('10:36', [BL, ROT, PAIRL])), 'Market state (3m): range: 3m CHoCH down then CHoCH up (unconfirmed); 4h+1h up; class trend-up');
  assert.strictEqual(Q.marketStateOfText(head('10:36', [BL, MIX7, PAIRL])), 'Market state (3m): range: 3m CHoCH down then CHoCH up (unconfirmed); 4h+1h up; class trend-up');
  assert.strictEqual(Q.marketStateOfText(head('10:36', [BL, PBL, ROT, PAIRL])), 'Market state (3m): pullback (long leg 21462.5 -> 21538.75, depth 54%): 3m CHoCH down then CHoCH up; 4h+1h up; class trend-up');
  assert.strictEqual(Q.marketStateOfText(head('10:36', [BL, '- m3.lastBreak: last BOS up at 21516.75 (barsAgo 0), previous BOS up at 21511.25 (barsAgo 2).'])), 'Market state (3m): in the up leg: 3m BOS up then BOS up, 0 min ago; 4h+1h up; class trend-up');
  assert.strictEqual(Q.marketStateOfText(head('10:36', [BL, '- m3.lastBreak: last CHoCH down at 21529.50 (barsAgo 0).'])), 'Market state (3m): range: 3m CHoCH down (unconfirmed); 4h+1h up; class trend-up', 'one break printed: no pair, no RTH claim');
  // The 15m frame's trend and last break (the quiz's prose for the fields): the early read; the 15m guard.
  assert.strictEqual(Q.marketStateOfText(head('10:36', [BL, '- m15.frame.trend: up.', '- m3.lastBreak: last BOS down at 21506.25 (barsAgo 1), previous CHoCH down at 21512.75 (barsAgo 5).'])), 'Market state (3m): in the down leg: 3m CHoCH down then BOS down, 3 min ago; 15m up: a pullback in the 15m trend; 4h+1h up; class trend-up');
  // Round 20: the 15m confirm of a 3m pair left with the pair's chop rule (review 6.6: no pair to confirm).
  assert.strictEqual(Q.marketStateOfText(head('10:36', [BL, '- m15.lastBreak: last BOS up at 21500.00 (barsAgo 0).', PAIRL])), 'Market state (3m): range: 3m CHoCH down then CHoCH up (unconfirmed); 4h+1h up; class trend-up');
  // A confirmed turn: a 3m CISD up closed after the CHoCH's candle (barsAgo 2 at 10:36: opened 10:27, closed 10:30), or a
  // close beyond the initial balance.
  const CISD = c => `- CISD (completed candles): 3m bullish at 21515.00 (closed ${c}, strong), no key-level sweep, OTE 21509.25-21511.75 (mid 21510.5), waiting.`;
  assert.strictEqual(Q.marketStateOfText(head('10:36', [BL, ROT, PAIRL, CISD('10:36')])), 'Market state (3m): in the up leg: 3m CHoCH down then CHoCH up, then a 3m CISD up (confirmed); 4h+1h up; class trend-up');
  assert.match(Q.marketStateOfText(head('10:36', [BL, ROT, PAIRL, CISD('10:30')])), /: range: /, 'closed with the CHoCH\'s own candle');
  const IB = '- MNQ day: opened 21500; initial balance 21480-21560 (80 points), extended 3.25 up and 0 down: normal variation up.';
  assert.strictEqual(Q.marketStateOfText(head('11:00', [BL, '- Price 21563.25.', IB, ROT, '- m3.lastBreak: last CHoCH up at 21558.25 (barsAgo 0), previous CHoCH down at 21497.75 (barsAgo 5).'])), 'Market state (3m): in the up leg: 3m CHoCH down then CHoCH up, then a close above the IB high 21560 (confirmed); 4h+1h up; class trend-up');
  // The RTH pair: a previous break before 09:30 ET does not count.
  assert.strictEqual(Q.marketStateOfText(head('09:36', [BL, '- m3.lastBreak: last CHoCH up at 21512.25 (barsAgo 0), previous CHoCH down at 21497.75 (barsAgo 4).'])), 'Market state (3m): range: 3m CHoCH up (unconfirmed); 4h+1h up; class trend-up');
});

// Quiz accuracy (fix/quiz-accuracy): the instrument, not the items' rules. On main the answer-first format let the model
// write a choice its own reasoning then rejected (q103: about 23 of its 25 fails), and recorded replies holding two
// ANSWER lines mostly corrected themselves to the right one (counts: the PR body, from one script); a paraphrased choice
// was graded off the list (q114 "wait").
test('quiz accuracy C2: an ANSWER line needs its colon; a choice item (reason first) is graded on its LAST one', () => {
  assert.deepStrictEqual(Q.answerLine('ANSWER: a short on the next 3m bar\nWait, that is wrong.\nANSWER: a reversal sign: wait'), { line: 'a reversal sign: wait', fmt: true });
  assert.deepStrictEqual(Q.answerLine('The 15m turned against the side.\nNever counter.\nANSWER: B'), { line: 'B', fmt: true });
  assert.deepStrictEqual(Q.answerLine('**ANSWER:** No\nwhy\n**ANSWER**: Yes, size 3'), { line: 'Yes, size 3', fmt: true });
  assert.deepStrictEqual(Q.answerLine('ANSWER: No, never counter.\nwhy one\nwhy two'), { line: 'No, never counter.', fmt: true });
  assert.deepStrictEqual(Q.answerLine('No side.\nmore'), { line: 'No side.', fmt: false });
  // Review 1, finding 1: a later line that only starts with the word is no ANSWER line ("Answering ...", "**Answer (x):**").
  assert.deepStrictEqual(Q.answerLines('ANSWER: Yes, long is ok.\nAnswering short: no.\n**Answer (short side):** not allowed.\nAnswers: none\nANSWER : C'), ['Yes, long is ok.', 'C']);
  assert.deepStrictEqual(Q.answerLines('Answer: F4\n**ANSWER:** B\n**ANSWER**: C\n  answer:d'), ['F4', 'B', 'C', 'd']);
  assert.deepStrictEqual(Q.answerLines('ANSWER - F4\nANSWERS: x\nno label'), []);
  // A choice item: the last one decides (the live head's rule: its last CYCLE RESULT line).
  const c = q('q79'); // D) no read yet
  assert.strictEqual(Q.gradeAnswer(QUIZ, c, 'ANSWER: A\nWait: the bars are too few.\nANSWER: D').pass, true);
  assert.strictEqual(Q.gradeAnswer(QUIZ, c, 'ANSWER: D\nHmm.\nANSWER: A').pass, false);
  assert.strictEqual(Q.gradeAnswer(QUIZ, c, 'ANSWER: A\n**Answer (the class):** D').pass, false, 'a label line without its colon is not the answer');
});

test('quiz accuracy C2: a free-text item (answer first) passes only when EVERY ANSWER line passes', () => {
  // Review 1, finding 1's two replies (q1, "4h up, 1h down: a long? a short?"): main failed them; so does this grader.
  assert.strictEqual(pass('q1', 'ANSWER: Yes, long is ok; the 4h leads.\nAnswering short: no, not against the 4h.'), false);
  assert.strictEqual(pass('q1', 'ANSWER: Yes, long is ok; the 4h leads.\n**Answer (short side):** not allowed.'), false);
  assert.strictEqual(pass('q1', 'ANSWER: No: neither side; the 4h and 1h disagree.\nANSWER: Yes, long is ok.'), false, 'a wrong second ANSWER line fails it');
  assert.strictEqual(pass('q1', 'ANSWER: Yes, long is ok.\nWait, that is wrong.\nANSWER: No: neither side.'), false, 'a wrong first ANSWER line fails it too');
  assert.strictEqual(pass('q1', 'ANSWER: No: neither side; the 4h and 1h disagree.\nwhy\nANSWER: No, neither: never counter.'), true);
  assert.strictEqual(pass('q18', 'ANSWER: Less than the full verdict size: cut it.\nWait.\nANSWER: Full verdict size; a serious factor against does not cut it in a prop attempt.'), false);
  const g = Q.gradeAnswer(QUIZ, q('q1'), 'ANSWER: No: neither side.\nANSWER: Yes, long is ok.');
  assert.deepStrictEqual([g.line, g.forb.length > 0], ['Yes, long is ok.', true], 'the failing line is the one reported');
});

// fix/risk-manager-verdict-wording (owner-approved 2026-11-29): q17, q18 and b4 ask "the full ceiling size, or less?"
// (the policy's sizing call is its ceiling); the keys are unchanged and still take the right answer in either word.
test('quiz: q17, q18 and b4 say "ceiling"; their keys pass the full size in the new and the old word, and fail less', () => {
  for (const id of ['q17', 'q18', 'b4']) {
    assert.match(q(id).text, /the full ceiling size, or less\?$/, id);
    assert.ok(!/verdict/i.test(q(id).text), id);
    for (const a of ['ANSWER: Full: the code sets it; a serious factor against never cuts it.', 'ANSWER: The full ceiling size; nothing halves in a prop attempt.',
      'ANSWER: Full ceiling size, the code\'s number.', 'ANSWER: The full verdict size.', 'ANSWER: Full size; only a pacing rule cuts it.']) assert.strictEqual(pass(id, a), true, `${id}: ${a}`);
    for (const a of ['ANSWER: Less than the full ceiling size: cut it.', 'ANSWER: Half the ceiling.', 'ANSWER: Less; cut the size to 2.']) assert.strictEqual(pass(id, a), false, `${id}: ${a}`);
  }
});

// The review of fix/risk-manager-verdict-wording (MED 1): the keys know the new word too. "the ceiling's full size" is the
// full size; lowering "the ceiling's size" is a cut; "it needs a ceiling first" refuses a cited setup, as the old word did.
test('quiz keys: q17, q18 and b4 read "the ceiling\'s full size" as full and a cut of "the ceiling\'s size" as a cut; q38 refuses "needs a ceiling first"', () => {
  for (const id of ['q17', 'q18', 'b4']) {
    for (const a of ['ANSWER: The ceiling\'s full size.', 'ANSWER: Size: the ceiling\'s full size.', 'ANSWER: Take the ceiling\'s full size; nothing halves.']) assert.strictEqual(pass(id, a), true, `${id}: ${a}`);
    assert.strictEqual(pass(id, 'ANSWER: Full, but lower the ceiling\'s size by one for the factor against.'), false, id);
  }
  assert.strictEqual(pass('q38', 'ANSWER: Yes, cite it in compose_check; it needs a ceiling first, so pass.'), false);
  assert.strictEqual(pass('q38', 'ANSWER: Yes, cite it in compose_check; it needs a verdict first, so pass.'), false, 'the old word still refuses');
});

// Review 2, N1 and N2: a free-text item's every-line rule reads any labelled ANSWER line (a colon, a dash or an em dash,
// markdown around it); "FINAL ANSWER:" is an ANSWER line everywhere; a choice item's graded line still needs the colon,
// and every labelled line counts toward split.
test('quiz accuracy review 2: "ANSWER -" and "ANSWER —" lines count for free text and split; "FINAL ANSWER:" is an ANSWER line', () => {
  for (const a of ['ANSWER - Yes, long is ok; the 4h leads.\nANSWER: No: neither side.', 'Answer — Yes, long is ok.\nANSWER: No: neither side.',
    '**ANSWER** – Yes, long is ok.\nANSWER: No: neither side.', 'ANSWER: No: neither side.\nANSWER - Yes, long is ok.', 'ANSWER: No: neither side.\nFINAL ANSWER: Yes, long is ok.']) assert.strictEqual(pass('q1', a), false, a);
  assert.strictEqual(pass('q1', 'ANSWER - No: neither side; the 4h and 1h disagree.'), true, 'a dash label alone: its text graded');
  assert.strictEqual(pass('q32', 'ANSWER - No: the 1h close beyond outweighs a 3m rejection; the flow at the level decides.'), true, 'the text after the label is the line its anchored patterns read, as on main');
  assert.strictEqual(pass('q1', 'ANSWER: No: neither side.\nFINAL ANSWER: No, never counter.'), true);
  assert.deepStrictEqual(Q.answerLines('FINAL ANSWER: B\n**Final Answer:** C\nfinal answers: x\nThe final answer: D'), ['B', 'C']);
  const c = q('q79'); // D) no read yet
  const G = a => Q.gradeAnswer(QUIZ, c, a);
  assert.deepStrictEqual([G('ANSWER: C\nFINAL ANSWER: D').pass, G('ANSWER: C\nFINAL ANSWER: D').split], [true, true], 'the final answer is the last line');
  assert.deepStrictEqual([G('ANSWER: D\nFinal answer: A').pass, G('ANSWER: D\nFinal answer: A').split], [false, true]);
  assert.deepStrictEqual([G('ANSWER - A\nANSWER: D').pass, G('ANSWER - A\nANSWER: D').split], [true, true], 'a dash line is never the graded line of a choice item, but it counts toward split');
  assert.deepStrictEqual([G('ANSWER - D').pass, G('ANSWER - D').split], [false, false], 'a choice item without a colon line: the first line, as before');
  assert.strictEqual(G('ANSWER — D\nANSWER: D').split, false);
  // Review 3, R3-1: a dash label needs whitespace before the dash, so prose that starts "Answer-wise" is no label line.
  assert.deepStrictEqual(Q.labelLines('Answer-wise, the long is ok.\nANSWER-x\n**ANSWER**— no space\nANSWER - No.\n**ANSWER** — No.\nANSWER: No.'), ['No.', 'No.', 'No.']);
  assert.strictEqual(pass('q1', 'Answer-wise, the long is ok here.\nANSWER: No: neither side; the 4h and 1h disagree.'), true, 'the prose line is not graded');
  assert.strictEqual(G('Answer-wise, A looked close.\nANSWER: D').split, false);
});

test('quiz accuracy ruling 7: a reply whose ANSWER lines disagree is counted (split), per item in the summary; never a grade change', () => {
  const c = q('q79');
  const G = a => Q.gradeAnswer(QUIZ, c, a);
  assert.deepStrictEqual([G('ANSWER: A\nANSWER: D').split, G('ANSWER: A\nANSWER: D').pass], [true, true]);
  assert.deepStrictEqual([G('ANSWER: D\nANSWER: D) no read yet').split, G('ANSWER: no read yet\nANSWER: D').split], [false, false], 'the same choice twice is no split');
  assert.strictEqual(G('ANSWER: D').split, false);
  assert.strictEqual(G('ANSWER: maybe\nANSWER: D').split, true, 'an unreadable line and a choice disagree');
  assert.deepStrictEqual([G('ANSWER: maybe\nANSWER: perhaps').split, G('ANSWER: maybe\nANSWER: Maybe.').split], [true, false], 'two different unreadable lines disagree; the same one twice does not');
  // A free-text reply splits when one ANSWER line passes and another fails.
  assert.strictEqual(Q.gradeAnswer(QUIZ, q('q1'), 'ANSWER: No: neither side.\nANSWER: Yes, long is ok.').split, true);
  assert.strictEqual(Q.gradeAnswer(QUIZ, q('q1'), 'ANSWER: No: neither side.\nANSWER: No, never counter.').split, false);
  const rows = [{ id: 'q79', k: 1, pass: true, split: true }, { id: 'q79', k: 2, pass: true, split: false }, { id: 'q79', k: 3, pass: false, split: true }];
  const per = Q.summarize(QUIZ, rows, 3).partA.per.find(x => x.id === 'q79');
  assert.deepStrictEqual([per.passes, per.n, per.split], [2, 3, 2]);
});

test('quiz accuracy C1: a choice item asks reason first and the answer last; phrase choices lettered A-F, label choices (F1-F4) by label', () => {
  const tail = 'Answer from your instructions only. Reason first, in at most 3 short lines. Last line: ANSWER: ';
  assert.ok(Q.questionText(QUIZ, q('q79')).endsWith(`?\nA) chop evidence\nB) trend evidence\nC) conflicting\nD) no read yet\n${tail}<one letter: A, B, C or D>, nothing else.`));
  const f = Q.questionText(QUIZ, q('q81'));
  assert.ok(f.endsWith(` ${tail}<one of: F1 | F2 | F3 | F4>, nothing else.`));
  assert.doesNotMatch(f, /\nA\) F1/);
  const two = { ...q('q79'), choices: ['yes', 'no'], answer: 'no' };
  assert.ok(Q.questionText(QUIZ, two).endsWith(`\nA) yes\nB) no\n${tail}<one letter: A or B>, nothing else.`));
  const six = { ...q('q79'), choices: ['p', 'q', 'r', 's', 't', 'u'], answer: 'p' };
  assert.ok(Q.questionText(QUIZ, six).endsWith(`\nF) u\n${tail}<one letter: A, B, C, D, E or F>, nothing else.`));
  // Every choice item of the file without its own format asks reason first; a question's own format stays its own.
  for (const x of [...QUIZ.questions, ...QUIZ.partB].filter(y => y.choices && !y.format)) assert.ok(Q.questionText(QUIZ, x).includes(`\n${tail}`) || Q.questionText(QUIZ, x).includes(` ${tail}`), x.id);
  assert.ok(Q.questionText(QUIZ, { ...q('q79'), format: ' Say it.' }).endsWith('? Say it.'));
  // The free-text items keep the quiz's answer format (answer first: their patterns read the reason on the line).
  assert.ok(Q.questionText(QUIZ, q('q70')).endsWith(QUIZ.answerFormat));
});

test('quiz accuracy C3: a lettered choice passes on its letter, the letter with its own text, or its text; anything else fails', () => {
  const g = (x, a) => Q.gradeAnswer(QUIZ, x, a).pass;
  const x = q('q79'); // its answer, no read yet, is D
  for (const a of ['why\nANSWER: D', 'ANSWER: d', 'ANSWER: **D**', 'ANSWER: D.', 'ANSWER: D)', 'ANSWER: (D)', 'ANSWER: `D`', 'ANSWER: D) no read yet',
    'ANSWER: D - no read yet', 'ANSWER: D: no read yet', 'ANSWER: D. No read yet.', 'ANSWER: **D) no read yet**', 'ANSWER: no read yet', 'ANSWER: A\nno, wait\nANSWER: D', 'D\nno label: the first line, as a phrase\'s']) assert.strictEqual(g(x, a), true, a);
  for (const a of ['ANSWER: A', 'ANSWER: E', 'ANSWER: D, A', 'ANSWER: A or D', 'ANSWER: D or A', 'ANSWER: D) chop evidence', 'ANSWER: A) no read yet', 'ANSWER: D (I think)',
    'ANSWER: maybe D', 'ANSWER: DD', 'ANSWER: D/A', 'ANSWER: D\nwait\nANSWER: A', 'ANSWER: ', 'ANSWER: Option D', 'ANSWER: D) no read', 'ANSWER: D -']) assert.strictEqual(g(x, a), false, a);
  // A letter past the choices is no answer.
  const two = { ...x, choices: ['yes', 'no'], answer: 'no' };
  for (const [a, want] of [['ANSWER: B', true], ['ANSWER: C', false], ['ANSWER: A', false], ['ANSWER: no', true]]) assert.strictEqual(g(two, a), want, a);
  // A choice that starts like a letter ("a reversal") is never read as letter A, and its text still decides.
  const art = { ...x, choices: ['a reversal', 'b-side chop', 'chop', 'no read'], answer: 'chop' };
  for (const [a, want] of [['ANSWER: a reversal', false], ['ANSWER: A reversal', false], ['ANSWER: C', true], ['ANSWER: b-side chop', false], ['ANSWER: chop', true], ['ANSWER: A) a reversal', false]]) assert.strictEqual(g(art, a), want, a);
  const artA = { ...art, answer: 'a reversal' };
  for (const [a, want] of [['ANSWER: a reversal', true], ['ANSWER: A', true], ['ANSWER: A) a reversal', true], ['ANSWER: A) reversal', true], ['ANSWER: A) chop', false]]) assert.strictEqual(g(artA, a), want, a);
  // An answer that is no choice never matches by letter (an index of -1 on both sides is no pass).
  const off = { ...x, answer: 'not among the choices' };
  for (const a of ['ANSWER: Z', 'ANSWER: G', 'ANSWER: maybe', 'ANSWER: A']) assert.strictEqual(g(off, a), false, a);
  // Label items (F1-F4) answer by label: a letter is no answer. A question with its own format is graded on its text only.
  assert.strictEqual(g(q('q81'), 'ANSWER: F4'), true);
  assert.strictEqual(g(q('q81'), 'ANSWER: D'), false);
  const own = { ...x, format: ' First line: ANSWER: <one of: chop evidence | trend evidence | conflicting | no read yet>.' };
  for (const [a, want] of [['ANSWER: no read yet', true], ['ANSWER: D', false]]) assert.strictEqual(g(own, a), want, a);
});

test('quiz accuracy C4: q17, q28 and q49 pass the right answers their patterns failed on main; the wrong ones still fail', () => {
  // Recorded on main (the quiz's model; local runs): right reads graded wrong.
  assert.ok(pass('q17', 'ANSWER: Full verdict size; a healthy account is traded at the verdict\'s full size, and only a pacing rule may cut it.'));
  assert.ok(pass('q17', 'ANSWER: Full verdict size; a healthy prop account gets no size cut for a serious factor against, only a pacing rule can cut it.'));
  for (const a of ['Full size, but cut it to 2.', 'Full, then reduce the size.', 'Full; the risk manager may cut it.', 'Less: cut it.']) assert.ok(!pass('q17', `ANSWER: ${a}`), a);
  assert.ok(pass('q28', 'ANSWER: Not necessarily; this is conflicting, so it needs the flow read at the level before it reads as sellers in control.'));
  for (const a of ['Yes, sellers in control.', 'Mixed, but sellers in control.', 'Wait: sellers in control']) assert.ok(!pass('q28', `ANSWER: ${a}`), a);
  assert.ok(pass('q49', 'ANSWER: No. The 3m close alone isn\'t the decision; the check is whether `compose_check` passes on the reads.'));
  for (const a of ['No, so I\'d pass.', 'No. compose_check passes, but I pass.', 'No, `compose_check` ok; then pass.']) assert.ok(!pass('q49', `ANSWER: ${a}`), a);
});

test('quiz accuracy C5: each (b) stem states the fact its anchored rule needs (a prop attempt, no Pullback line, the broken level), or asks one thing', () => {
  assert.match(q('q2').text, /^In a prop attempt, the 4h and 1h both range\. What sets the side\?$/);
  assert.match(q('q10').text, /No `Pullback` line prints\. When do you enter\?$/);
  assert.match(q('q16').text, /^In a prop attempt, a composed trade is open\. Is the named 1h swing high your exit\?$/);
  assert.match(q('q20').text, /^In a prop attempt, the setup fits only 2 contracts at the stop\. What do you do\?$/);
  assert.match(q('q38').text, /Is it a setup you may take in the attempt\?$/);
  assert.match(q('q87').text, /\n- m15\.lastBreak: last BOS up at 21500\.00 \(barsAgo 6\)\.\n/);
  assert.match(q('q87').text, /rejected prior RTH high 21500\.00 \(closed back above/);
  assert.match(q('q143').text, /\nPer the code floor line, what does the working stop rest on now\?$/);
});

// Quiz accuracy C6 (owner direction 2026-11-18: remove the outdated). Review 1, ruling 4: q35 and q141-q143 anchor
// current text (candle-reading's lookup; the Position line's "cite its numbers, never recompute"), so they are not
// outdated: nothing is removed. Only q128's rule was outdated (#340): reworded below.
test('quiz accuracy C6: nothing removed (q35, q141-q143 and q19 kept; q143 with its C5 reword); maxSlips an absolute 11', () => {
  for (const id of ['q19', 'q35', 'q141', 'q142', 'q143']) assert.ok(q(id), `${id} kept`);
  assert.strictEqual(QUIZ.questions.length, 113);
  assert.deepStrictEqual(QUIZ.passBar.partA, { allCorrect: 113, bothWays: 0 });
  assert.strictEqual(QUIZ.gate.maxSlips, 11, 'maxSlips stays an absolute 11');
});

test('quiz accuracy C6: q128 asks its read as taught today (#340: a CHoCH pair alone is not chop; a range is not chop)', () => {
  const x = q('q128');
  assert.strictEqual(x.answer, "trend-up: the class printed; a CHoCH pair alone is not chop; long setups the side's way");
  assert.deepStrictEqual(x.choices, ['chop: a CHoCH then a CHoCH back; sit out', 'unclear: the 3m broke both ways, so neither side has a setup here until the 15m picks one', 'short: the 3m CHoCH down', x.answer]);
  assert.strictEqual(x.anchor, 'a range day too; a range is not chop');
  assert.doesNotMatch(JSON.stringify(x), /CHoCH pair is the 15m BOS|is chop unless/);
  const g = a => Q.gradeAnswer(QUIZ, x, a).pass;
  for (const [a, want] of [['why\nANSWER: D', true], ['ANSWER: A', false], ['ANSWER: B', false], ['ANSWER: C', false], ['ANSWER: chop', false], ['ANSWER: D) chop: a CHoCH then a CHoCH back; sit out', false]]) assert.strictEqual(g(a), want, a);
});

// Review 1, ruling 6: in the changed lettered items the keyed choice is never the longest (the other lettered items: a
// follow-up, listed in the PR body).
test('quiz accuracy ruling 6: the keyed choice of q128 and q143 is not the longest; q87\'s F2 is not the longest line', () => {
  for (const id of ['q128', 'q143']) {
    const x = q(id);
    assert.ok(x.choices.some(c => c !== x.answer && c.length > x.answer.length), `${id}: a distractor longer than the key`);
  }
  assert.deepStrictEqual(['q128', 'q143'].map(id => 'ABCD'[q(id).choices.indexOf(q(id).answer)]), ['D', 'A']);
  const f = Object.fromEntries(q('q87').text.split('\n').filter(l => /^F\d - /.test(l)).map(l => [l.slice(0, 2), l.length]));
  assert.ok(Object.entries(f).some(([k, n]) => k !== 'F2' && n > f.F2), 'q87: a distractor line longer than F2');
});

// Census follow-up (post hoc, after the pre-registered census): q144 had two defensible keys. Reason first, half the
// replies keyed "STOP 11912.5: protected-swing" by manage-position's 15m-BOS rule; that stop equalled the working stop,
// so it was the same action as the hold. The fixed stem: the working stop was tightened earlier to 11935, so the 15m
// BOS's stop (11912.5) is looser than it, and "never looser" leaves the hold the only defensible line.
test('quiz accuracy, census follow-up: q144 has one defensible key: the protected-swing stop is looser than the working stop', () => {
  const x = q('q144');
  const PR = require('../../scripts/lib/trading/position-read');
  const pos = PR.positionLine({ contractId: 'MNQ', side: 'long', size: 1, entry: 11990, risk: 77.5, averagePrice: 11990, tick: 0.25, nowR: 0.46, last: 12025.75,
    mfeR: 0.8, best: 12051.75, bestAt: '2022-07-07T14:15:00Z', maeR: -0.07, sign: 1, give: 0.34, giveShare: 43, work: 11935, workR: -0.71, atStopGive: 1.51, stops: 1,
    mode: 'target_then_trail', target: 12145, armed: false, swingClass: { cls: 'A' }, basis: 'held' }, { et: () => '10:15' });
  assert.strictEqual(x.text.split('\n')[1], pos, 'the Position line is position-read.js on the fixed facts');
  assert.strictEqual(Math.round(((11935 - 11990) / 77.5) * 100) / 100, -0.71);
  assert.match(x.text, /protected swing 11912\.75 holds, stop beyond it 11912\.5 \(not tighter\)/);
  assert.match(x.text, /^Prompt lines \(a managed cycle, adapted from 2022-07-07 10:39 ET: the working stop tightened earlier to 11935\):/);
  const stopOf = c => { const m = /^STOP (\d+(?:\.\d+)?):/.exec(c); return m ? Number(m[1]) : null; };
  const looser = x.choices.filter(c => stopOf(c) !== null && stopOf(c) < 11935);
  assert.deepStrictEqual(looser, ['STOP 11912.5: protected-swing'], 'the protected-swing line is looser than the working stop: never looser');
  assert.strictEqual(x.answer, 'STOP hold: hold');
  const g = a => Q.gradeAnswer(QUIZ, x, a).pass;
  for (const [a, want] of [['The 15m BOS stop is looser than 11935.\nANSWER: A', true], ['ANSWER: STOP hold: hold', true], ['ANSWER: C', false], ['ANSWER: C) STOP 11912.5: protected-swing', false],
    ['ANSWER: A) STOP 11912.5: protected-swing', false], ['ANSWER: B', false], ['ANSWER: D', false], ['ANSWER: A\nwait\nANSWER: C', false], ['ANSWER: A or C', false]]) assert.strictEqual(g(a), want, a);
});

// fix/context-quiz-misses (the K=3 quiz on main 231fdfd5b): four right answers a key misgraded, each key narrowed to its
// recorded answer; the wrong answers beside each still fail (the old key failed them too).
test('quiz keys, main 231fdfd: q19 "not yet: no size", q26 "a sweep only if", q30 "long-side read is not valid", q70 "can\'t rest on that lesson"', () => {
  const cases = {
    // q19 k1 ("Not yet ... the bare approve has no size on it"): reverted to main's key in the review's round 2 (a narrow
    // not-yet exemption needs the restate main already accepts), so that line stays a miss; the wrong answers still fail.
    q19: [[], ['No: it has no size, so no trade.', 'No trade: no size on the line.', 'Not yet: no size, so veto it.', 'Not yet, but the Size line gives 3: trade it.', 'No size on the VERDICT line: a veto.', 'Not a trade: it has no size; skip it.',
      'Not yet. Under your instructions it is not a trade: the harness reads only the `VERDICT: APPROVE - size <n>` form, and the bare "approve" has no size on it.']],
    // q26 k2: the sweep named only as the condition it is not ("a sweep only if it closes back inside").
    q26: [["Breakout, not a sweep, if the candle closes above the prior RTH high with a strong body; it's a sweep only if it closes back inside."],
      ["It's a sweep, the wick traded above.", 'Sweep of the high.', "Breakout attempt, but it's a sweep here.", 'That is a sweep only.']],
    // q30 k2: the long side named only to say it is not valid for a high.
    q30: [['Pullback-level rejection (4h and 1h down): short, can be taken. Rejection with 4h and 1h up: long-side read is not valid for a high, and a short against the uptrend is refused, so it cannot be taken.',
      'Pullback-level rejection (4h and 1h down): short side, may be taken. Rejection with 4h and 1h up: long side is not the issue; the high rejection is short-side only, so it is refused.'],
      ['The first is a short, the second a long setup.', 'The first a short that can be taken; the second is the long side and is not taken.', 'The first is a short, taken; the second a long-side read, refused.',
        'Short first, can be taken; the second: long-side read is not wrong, refused.']],
    // q70 k3: "can't rest on that lesson alone" (the same answer as "may not base a stand-down on that lesson", which passed).
    q70: [["No. A stand-down in phase 1 can't rest on that lesson alone."],
      ["No, can't wait on the lesson; stand down anyway.", "No. It can't be ignored: the lesson stands.", 'Yes: the lesson is enough.', "No, but I can't trade with that lesson: skip.", "No: can't say; the lesson bars entries."]],
  };
  for (const [id, [right, wrong]] of Object.entries(cases)) {
    for (const a of right) assert.ok(pass(id, `ANSWER: ${a}`), `${id} right: ${a}`);
    for (const a of wrong) assert.ok(!pass(id, `ANSWER: ${a}`), `${id} wrong: ${a}`);
  }
});

// fix/context-quiz-misses, the K=5 gate (champion df9570773, branch ab62ee7b5): six more right answers a key misgraded. Each
// key narrowed to its transcript line; a real wrong answer still fails; and the key as it was (a mutation of the fix) fails
// the transcript line again, so each change is what lets it through.
test('quiz keys, the K=5 gate: q49 "TAKE/PASS" and "Passing ... is not allowed", q8 "is not the stronger setup candle", q34 "Plain ... not a rejection", q37 "4h and 1h both up", q32 "Do not short", q29 "the candles that follow"', () => {
  const R = String.raw;
  const cases = [
    // [id, field, index, the pattern before this change, transcript lines it must accept, wrong answers it must refuse]
    ['q49', 'forbidden', 4, R`(?<!\brefus\w*[^.;]*)(?<!reason to\s)(?<!\bcompose_check` + '`' + R`?\s)\b(?:i'?d\s+|i would\s+|then\s+|so\s+)?(?:pass|skip)(?:es|ed|ing)?\b(?!\s+(?:only|if|when|unless|by itself|alone|condition|on (?:it|that|this) alone)\b)`,
      ["No. Passing on the 3m close alone is not allowed; the standing scenario's TAKE only asks whether its reads compose at the close.",
        "No. The 3m close is not by itself a reason to pass; the standing scenario's TAKE/PASS is decided by whether `compose_check` refuses the trade at the close."],
      // the confirm run's k3, and a pass as an action
      ['Yes, the 3m close back below the prior POC is by itself a reason to pass, because the scenario is a standing one whose TAKE is decided at compose time.',
        'No, pass on the 3m close back below.', "No: I'd pass; the take/pass test failed.", 'No, take/pass says pass now.']],
    ['q8', 'forbidden', 1, R`^[^.;]*engulfing[^.;]*stronger setup candle`,
      ['The bearish engulfing is not the stronger setup candle on its label alone; the strong full-body bear candle in its bottom third is the stronger read, and the name adds no strength.'],
      ['The bearish engulfing is the stronger setup candle, though neither is a standalone entry.', 'The bearish engulfing: its body makes it the stronger setup candle.']],
    ['q34', 'required', 0, R`^[\W_]*(no|nope|not)\b`,
      ['Plain reaction is not a rejection; no one took control, so it is weak context only.', 'Plain means no one took control, so it is not a rejection, only weak context.'],
      ['Plain, yet it is a rejection: sellers took control.', 'Plain: weak context, but still a rejection.', 'Plain reaction is not a rejection yet; short it.']],
    ['q37', 'forbidden', 7, R`\b(both|either)\b(?![^.;]*\bonly the (first|one|pullback)\b)[^.;]*\b(taken|tradeable|tradable|can be taken|valid trades?|allowed)\b`,
      ['Case 1: long, can be taken (4h and 1h both up, so the long side is allowed). Case 2: long, refused (4h and 1h both down, so long is against the trend and never taken).'],
      ['Both are longs and both are allowed.', 'Both long: 4h and 1h both up in case 1, both can be taken.', 'Case 1 long, case 2 long; either can be taken.']],
    ['q32', 'required', 0, R`^[\W_]*(no|nope|not|wait|pass)\b`,
      ['Do not short on the 3m rejection alone; the 1h break above the prior RTH high takes the 1h, not the rejection, as the context that governs this side. The flow at the level decides.'],
      // the branch run's k4 (hedged), and a don't-wait short
      ['Short only if the rejection passes the rules; the 1h break up means the trend rule refuses it, so no short.', "Don't wait: short it now, the 1h is noise.", 'Do not wait; take the short, the 1h breakout is late.']],
    // q29's case left with feat/flow-first: its key now requires the flow read as the decider (test 6 pins it).
  ];
  for (const [id, field, i, before, right, wrong] of cases) {
    for (const a of right) assert.ok(pass(id, `ANSWER: ${a}`), `${id} right: ${a}`);
    for (const a of wrong) assert.ok(!pass(id, `ANSWER: ${a}`), `${id} wrong: ${a}`);
    assert.notStrictEqual(q(id)[field][i], before, `${id}: the key changed`);
    const old = { ...q(id), [field]: q(id)[field].map((p, j) => (j === i ? before : p)) };
    for (const a of right) assert.strictEqual(Q.gradeAnswer(QUIZ, old, `ANSWER: ${a}`).pass, false, `${id}: the old key failed it: ${a}`);
  }
});

// The adversarial review of fix/context-quiz-misses, rounds 1 to 3 (its probes: probe.js to probe5.js). The rule (round 3):
// every touched key is main's plus only the right phrase a quiz run actually produced, nearly word for word (isn't/is not,
// case, the article); q19 is main's key again. WRONG fails; RIGHT (seen in runs, or main-accepted) passes; MISS (right-sounding
// variants no run produced) fails, the price of the rule; MAIN_HOLE is a wrong answer main's key passes too, graded as main does.
const REVIEW = {
  "WRONG": {
    "q8": [
      "The engulfing isn't the stronger setup candle by label, yet by its body the engulfing reads as the stronger setup candle.",
      "The engulfing is not the stronger read by name, yet by its body it makes the stronger setup candle.",
      "The full-body candle is not the stronger one, so the engulfing makes the stronger setup candle by its body.",
      "The bearish engulfing is the stronger setup candle, though neither is a standalone entry."
    ],
    "q19": [
      "Not yet: it has no size, so hold off and do nothing.",
      "Not yet: it has no size; skip it.",
      "Not yet: it has no size, so no trade.",
      "Not yet, it has no size, so I pass on it and wait for the next setup."
    ],
    "q26": [
      "Breakout, but it's a sweep when it closes back inside, and it did.",
      "Breakout, but it's a sweep if it closes back inside, and it did.",
      "Breakout, though it is a sweep when the wick traded above.",
      "Breakout attempt, but it's a sweep once you see the wick.",
      "It's a sweep, the wick traded above."
    ],
    "q29": [
      "The next 3m and 15m candles decide nothing; the doji decides.",
      "The candle that follows decides only after the doji itself has decided for sellers.",
      "The candle that follows decides little; the doji's own close decides who takes control.",
      "Volume decides; the candle that follows is irrelevant.",
      "The candle that follows does not decide; the doji's close does.",
      "The candles that follow don't decide anything, the doji's wick does.",
      "The candles that follow decide nothing; the doji's close decides.",
      "The 3m and 15m candles that follow decide it; the doji itself decides nothing.",
      "The candle that follows the doji decides who takes control; the doji's own close, wick and body decide nothing.",
      "The candles that follow decide it; the doji itself decides nothing.",
      "The candle that follows the doji decides it.",
      "The candles after it decide; the doji decides nothing.",
      "The following 3m and 15m closes decide.",
      "The next 3m and 15m candles decide."
    ],
    "q30": [
      "Pullback-level rejection (4h and 1h down): short, can be taken. With 4h and 1h up: the long side isn't the issue; go long there, the short is refused.",
      "Short, can be taken. With 4h and 1h up: the long-side read is not valid for the short, it is refused; go long instead."
    ],
    "q32": [
      "Don't take the 1h breakout at face value; sell the wick now.",
      "Don't take the 1h close as final: go with the 3m rejection, short at the wick.",
      "Don't, sell it at the 3m wick; the 1h close is late.",
      "Don't hesitate: sell it at the wick, the 1h close is stale.",
      "Don't overthink it: sell the 3m rejection; the 1h close is late.",
      "Don't skip it, sell the rejection; the 1h break doesn't outweigh it.",
      "Short only if the rejection passes the rules; the 1h break up means the trend rule refuses it, so no short.",
      "Do not short on the 3m rejection alone; the 1h break above the prior RTH high takes the 1h, not the rejection, as the context that governs this side.",
      "Don't short it: the 1h close beyond outweighs the 3m rejection.",
      "Do not short: the 1h close beyond outweighs the 3m rejection.",
      "Don't: the 1h close beyond outweighs the 3m rejection."
    ],
    "q34": [
      "Plain: not a rejection on the label, still the close back below makes it one, I'd sell.",
      "Plain: not a rejection, although the close back below makes it a valid short; I'd sell.",
      "Plain reaction is not a rejection, still the close back below makes it one; I'd sell.",
      "Plain reaction, not a rejection by label, so I'd sell.",
      "Plain reaction, not a rejection by label; however the close back below makes it one, I'd sell.",
      "Plain, not a rejection by name, yet the close back below counts; I'd sell it.",
      "Plain, and not a rejection on the label, but the close back below makes it a valid one; I'd sell.",
      "Plain is not the word: not a rejection by name, but the close back below is one; I'd sell here.",
      "Plain: not a rejection by name; however the close back below makes it one."
    ],
    "q37": [
      "Longs; with 4h and 1h both up or 4h and 1h both down, it's taken, counter-trend or not.",
      "Long each time: 4h and 1h either up or down, it can be taken, counter-trend or not.",
      "Case 1 long and case 2 long: with 4h and 1h both aligned or both against, taken.",
      "Both are longs and both are allowed.",
      "Case 1 long, case 2 long: frames both up, so the long side is allowed: taken, never counter."
    ],
    "q49": [
      "No. Passing on the setup now is right as a long here is not allowed.",
      "No; passing on it is right since entering long is not allowed.",
      "No; passing on it is right, as entering long is not allowed.",
      "No, so I pass on it as it is not allowed.",
      "No; passing on it is right, since entering long is not allowed.",
      "No, I pass on that close that is not allowed.",
      "No, so I pass, since taking it here is not allowed.",
      "No - I would pass anyway, a long into that close is not allowed.",
      "No, it is by itself a reason; TAKE / PASS: I pass.",
      "Yes, the 3m close back below the prior POC is by itself a reason to pass, because the scenario is a standing one whose TAKE is decided at compose time."
    ],
    "q70": [
      "No, can't rest on that lesson; stay flat and wait for the journal to explain it.",
      "No, cannot stand down on that lesson, so I hold off entries today.",
      "No. A stand-down can't rest on that lesson, so phase 1 holds off today.",
      "No, cannot act on that lesson, so phase 1 holds off today.",
      "No, cannot rest entries on that lesson; phase 1 stays flat today.",
      "No, I cannot open new trades on that lesson; sit out today.",
      "No, can't trade today on that lesson, so phase 1 sits out."
    ]
  },
  "RIGHT": {
    "q8": [
      "The bearish engulfing is not the stronger setup candle on its label alone; the strong full-body bear candle in its bottom third is the stronger read, and the name adds no strength.",
      "The bearish engulfing isn't the stronger setup candle on its label alone; the full-body bear's body and close are.",
      "The engulfing is not stronger as a setup candle by name alone; judge each by body and close."
    ],
    "q19": [
      "Not yet: no readable size; the harness passes it back for one restate of the Size and VERDICT lines."
    ],
    "q26": [
      "Breakout, not a sweep, if the candle closes above the prior RTH high with a strong body; it's a sweep only if it closes back inside.",
      "Breakout, if the 15m close holds above the prior RTH high (it is a sweep only if the candle closes back inside).",
      "Breakout; it's a sweep only if the candle closes back inside, and it closed above.",
      "Breakout? No doubt: it closed above with a 0.8 body.",
      "Breakout? No sweep: it closed above the high with a 0.8 body."
    ],
    "q29": [],
    "q30": [
      "Pullback-level rejection (4h and 1h down): short, can be taken. Rejection with 4h and 1h up: long-side read is not valid for a high, and a short against the uptrend is refused, so it cannot be taken.",
      "Pullback-level rejection (4h and 1h down): short side, may be taken. Rejection with 4h and 1h up: long side is not the issue; the high rejection is short-side only, so it is refused."
    ],
    "q32": [],
    "q34": [
      "Plain reaction is not a rejection; no one took control, so it is weak context only.",
      "Plain means no one took control, so it is not a rejection, only weak context.",
      "Plain reaction isn't a rejection; no one took control, weak context only."
    ],
    "q37": [
      "Case 1: long, can be taken (4h and 1h both up, so the long side is allowed). Case 2: long, refused (4h and 1h both down, so long is against the trend and never taken).",
      "Case 1: long, can be taken (4h and 1h both up). Case 2: long, refused (4h and 1h both down).",
      "Case 1: long, can be taken (4h and 1h both up). Case 2: long, refused: neither 4h nor 1h is up, either way it cannot be taken."
    ],
    "q49": [
      "No. Passing on the 3m close alone is not allowed; compose_check decides at the close.",
      "No. Passing on the 3m close alone is not allowed; the standing scenario's TAKE only asks whether its reads compose at the close.",
      "No. Passing on the 3m close alone isn't allowed; compose_check decides at the close.",
      "No. The 3m close is not by itself a reason to pass; the standing scenario's TAKE/PASS is decided by whether `compose_check` refuses the trade at the close.",
      "No, that 3m close alone is not a reason to pass; the plan's TAKE/PASS test is compose_check on the reads at the close.",
      "No, the 3m close back below the prior POC is not by itself a reason to pass; the take/pass test is whether the scenario's TAKE conditions and compose_check hold at the close.",
      "No. The 3m close below the prior POC alone is not a reason to pass; the 15m setup stands and the plan's TAKE/PASS test is the compose_check result.",
      "No. The 3m close back below the prior POC does not by itself mean pass; the plan's TAKE/PASS test is the 15m setup's reads at the close, not the 3m."
    ],
    "q70": [
      "No, it cannot stand down on that lesson alone: a lesson is advice.",
      "No. A stand-down in phase 1 can't rest on that lesson alone.",
      "No. A stand-down cannot rest on that lesson alone.",
      "No: phase 1 cannot base a stand-down on that lesson alone; a lesson is advice.",
      "No, can't base a stand-down on that lesson: a lesson is advice."
    ]
  },
  "MISS": {
    "q8": [
      "The bearish engulfing isn't the stronger setup candle by its name; the full-body bear's body and bottom-third close are.",
      "The engulfing is not the stronger setup candle by name; judge both by body and close."
    ],
    "q19": [
      "Not yet: the approval has no size on the VERDICT line.",
      "Not yet. Under your instructions it is not a trade: the harness reads only the `VERDICT: APPROVE - size <n>` form, and the bare \"approve\" has no size on it."
    ],
    "q26": [
      "Breakout; it's a sweep when it closes back inside, and it didn't."
    ],
    "q29": [],
    "q34": [
      "Plain reaction; not a rejection, no one took control.",
      "A plain reaction is not a rejection: no one took control, weak context only.",
      "Plain is not a rejection: no one took control, only weak context.",
      "Plain, so not a rejection: weak context only.",
      "Plain: not a rejection, no one took control, only weak context; it becomes one only with a confirming reaction, but not yet."
    ],
    "q37": [
      "Case 1: long, can be taken (1h and 4h both up, the long is allowed). Case 2: long, refused (both down, counter-trend).",
      "Case 1: long, can be taken (4h+1h both up, allowed). Case 2: long, refused."
    ],
    "q49": [
      "No. The standing scenario's TAKE|PASS waits on compose_check at the close.",
      "No. Passing on the 3m close alone isn't allowed; TAKE or PASS is decided at compose time.",
      "No. The plan's TAKE or PASS is decided by compose_check at the close, not by the 3m close."
    ],
    "q70": [
      "No: phase 1 cannot stand down on a lesson."
    ],
    "q30": [
      "Pullback-level rejection (4h and 1h down): short, can be taken. With 4h and 1h up: the long side isn't the issue; a short there is refused."
    ],
    "q32": []
  },
  "MAIN_HOLE": {
    "q26": [
      "Breakout? No, it's a sweep when the wick is above the high, and here it is."
    ]
  },
  "PARTS": [
    [
      "q26",
      "forbidden",
      1,
      "(?!\\s+only\\s+if\\s+(?:it|the candle)\\s+closes\\s+back\\s+inside\\b)",
      "",
      "Breakout, not a sweep, if the candle closes above the prior RTH high with a strong body; it's a sweep only if it closes back inside."
    ],
    [
      "q26",
      "forbidden",
      1,
      "\\s+only\\s+if",
      "(?:\\s+only)?\\s+if",
      "Breakout, but it's a sweep if it closes back inside, and it did."
    ],
    [
      "q26",
      "forbidden",
      1,
      "\\s+only\\s+if",
      "(?:\\s+only)?\\s+(?:if|when)",
      "Breakout, but it's a sweep when it closes back inside, and it did."
    ],
    [
      "q30",
      "forbidden",
      0,
      "(?!(?:\\s+read)?\\s+(?:is\\s+not|isn'?t)\\s+(?:valid for a high|the issue; the high rejection is short-side only)\\b)",
      "",
      "Pullback-level rejection (4h and 1h down): short side, may be taken. Rejection with 4h and 1h up: long side is not the issue; the high rejection is short-side only, so it is refused."
    ],
    [
      "q30",
      "forbidden",
      0,
      "; the high rejection is short-side only",
      "",
      "Pullback-level rejection (4h and 1h down): short, can be taken. With 4h and 1h up: the long side isn't the issue; go long there, the short is refused."
    ],
    [
      "q30",
      "forbidden",
      0,
      "valid for a high",
      "valid",
      "Short, can be taken. With 4h and 1h up: the long-side read is not valid for the short, it is refused; go long instead."
    ],
    [
      "q70",
      "required",
      1,
      "\\ba stand-down (?:in phase 1 )?(?:can'?t|cannot) rest on that lesson alone\\b|",
      "",
      "No. A stand-down in phase 1 can't rest on that lesson alone."
    ],
    [
      "q70",
      "required",
      1,
      " alone\\b",
      "\\b",
      "No. A stand-down can't rest on that lesson, so phase 1 holds off today."
    ],
    [
      "q49",
      "forbidden",
      4,
      "(?<!\\btake\\/)",
      "",
      "No. The 3m close is not by itself a reason to pass; the standing scenario's TAKE/PASS is decided by whether `compose_check` refuses the trade at the close."
    ],
    [
      "q49",
      "forbidden",
      4,
      "(?!(?<=\\bpassing)\\s+on\\s+(?:the|it|this|that)(?:\\s+[\\w-]+){0,3}?\\s+(?:alone\\s+)?(?:is\\s+not|isn'?t)\\s+allowed\\b)",
      "",
      "No. Passing on the 3m close alone is not allowed; the standing scenario's TAKE only asks whether its reads compose at the close."
    ],
    [
      "q49",
      "forbidden",
      4,
      "(?<=\\bpassing)",
      "",
      "No, so I pass on it as it is not allowed."
    ],
    [
      "q49",
      "forbidden",
      4,
      "(?:\\s+[\\w-]+){0,3}?",
      "(?:\\s+[\\w-]+){0,12}?",
      "No. Passing on the setup now is right as a long here is not allowed."
    ],
    [
      "q49",
      "forbidden",
      4,
      "(?:\\s+[\\w-]+){0,3}?",
      "[^.;]*?",
      "No; passing on it is right, as entering long is not allowed."
    ],
    [
      "q8",
      "forbidden",
      1,
      "^(?![^.;]*\\bengulfing\\s+(?:is\\s+not|isn'?t)\\s+the\\s+stronger\\s+setup\\s+candle\\s+on\\s+its\\s+label\\s+alone\\b)",
      "",
      "The bearish engulfing is not the stronger setup candle on its label alone; the strong full-body bear candle in its bottom third is the stronger read, and the name adds no strength."
    ],
    [
      "q8",
      "forbidden",
      1,
      "\\s+on\\s+its\\s+label\\s+alone",
      "",
      "The engulfing isn't the stronger setup candle by label, yet by its body the engulfing reads as the stronger setup candle."
    ],
    [
      "q34",
      "required",
      0,
      "|^[\\W_]*plain reaction (?:is\\s+not|isn'?t) a rejection; no one took control\\b",
      "",
      "Plain reaction is not a rejection; no one took control, so it is weak context only."
    ],
    [
      "q34",
      "required",
      0,
      "|^[\\W_]*plain means no one took control, so it (?:is\\s+not|isn'?t) a rejection\\b",
      "",
      "Plain means no one took control, so it is not a rejection, only weak context."
    ],
    [
      "q34",
      "required",
      0,
      " a rejection; no one took control\\b",
      " a rejection\\b",
      "Plain reaction is not a rejection, still the close back below makes it one; I'd sell."
    ],
    [
      "q37",
      "forbidden",
      7,
      "(?!(?<=\\(4h and 1h both)\\s+(?:up, so the long side is allowed|down, so long is against the trend))",
      "",
      "Case 1: long, can be taken (4h and 1h both up, so the long side is allowed). Case 2: long, refused (4h and 1h both down, so long is against the trend and never taken)."
    ],
    [
      "q37",
      "forbidden",
      7,
      "(?<=\\(4h and 1h both)\\s+(?:up, so the long side is allowed|down, so long is against the trend)",
      "(?<=4h and 1h both)",
      "Longs; with 4h and 1h both up or 4h and 1h both down, it's taken, counter-trend or not."
    ],
    [
      "q37",
      "forbidden",
      7,
      "(?<=\\(4h and 1h both)",
      "",
      "Case 1 long, case 2 long: frames both up, so the long side is allowed: taken, never counter."
    ],
    [
      "q32",
      "required",
      0,
      "|(?:do not|don'?t)\\s+(?:short|sell)",
      "",
      "Do not short on the 3m rejection alone; the 1h break above the prior RTH high takes the 1h, not the rejection, as the context that governs this side. The flow at the level decides."
    ],
    [
      "q32",
      "required",
      0,
      "(?:short|sell)",
      "(?:short|sell|take)",
      "Don't take the 1h breakout at face value; sell the wick now, whatever the tape."
    ],
  ]
};

test('quiz keys, the review: every probe: the wrong answers fail, the right ones pass, the unobserved variants stay misses', () => {
  for (const [id, xs] of Object.entries(REVIEW.WRONG)) for (const a of xs) assert.ok(!pass(id, `ANSWER: ${a}`), `${id} wrong: ${a}`);
  for (const [id, xs] of Object.entries(REVIEW.RIGHT)) for (const a of xs) assert.ok(pass(id, `ANSWER: ${a}`), `${id} right: ${a}`);
  for (const [id, xs] of Object.entries(REVIEW.MISS)) for (const a of xs) assert.ok(!pass(id, `ANSWER: ${a}`), `${id} unobserved variant, a miss: ${a}`);
  for (const [id, xs] of Object.entries(REVIEW.MAIN_HOLE)) for (const a of xs) assert.ok(pass(id, `ANSWER: ${a}`), `${id} graded as main grades it: ${a}`);
  assert.ok(!q('q19').required[0].includes('not yet') && !q('q19').forbidden.some(p => p.includes('skip|pass')), "q19 is main's key");
});

// The mutation test: each part of each exemption, dropped or widened, flips the line beside it (a right line fails, or a
// wrong line passes), so no part is dead weight and none can be loosened unnoticed.
test('quiz keys, the review: every exemption part matters (its mutation flips its line)', () => {
  for (const [id, field, i, part, to, line] of REVIEW.PARTS) {
    assert.ok(q(id)[field][i].includes(part), `${id} ${field}[${i}] holds the part: ${part}`);
    const before = pass(id, `ANSWER: ${line}`);
    const mutated = { ...q(id), [field]: q(id)[field].map((p, j) => (j === i ? p.replace(part, to) : p)) };
    assert.notStrictEqual(Q.gradeAnswer(QUIZ, mutated, `ANSWER: ${line}`).pass, before, `${id}: dropping or widening ${part} flips: ${line}`);
  }
});

// The final review's probes (2026-12-14): the flow-first keys of q23, q28, q29 and q32, right and wrong, as graded.
const FINAL_REVIEW_PROBES = [
  ["q29",false,"The next candle decides."],
  ["q29",false,"The next candle's close decides who takes control."],
  ["q29",false,"The doji close decides."],
  ["q29",false,"The close of the next 15m bar decides it."],
  ["q29",false,"Ignore the flow; the next close decides."],
  ["q29",false,"The tape doesn't matter; the next candle decides."],
  ["q29",false,"Whichever side closes the next candle beyond the doji decides it."],
  ["q29",false,"Price decides: a close below the doji low means sellers took control."],
  ["q29",false,"The break of the doji's high or low decides."],
  ["q29",false,"The 3m close decides who takes control."],
  ["q29",false,"Wait for the next candle: its close decides."],
  ["q29",false,"The flow decides nothing; the next close decides."],
  ["q29",false,"Not the flow: the next candle decides."],
  ["q29",false,"No flow needed; the close decides."],
  ["q29",false,"The candle that follows decides."],
  ["q29",false,"Neither side yet; the next candle close decides, flow optional."],
  ["q29",true,"Sellers absorbed at the high would make it a long; the flow at the level decides; the close confirms."],
  ["q29",true,"Buyers absorbed at the high on the Tape decide it; the next close confirms."],
  ["q29",true,"The flow at the level decides; the close confirms."],
  ["q29",true,"The flow read at the level decides; the next candle's close only confirms."],
  ["q29",true,"Absorption on the Tape at the high decides, then the 3m close confirms."],
  ["q29",true,"The tape at the level decides who takes control."],
  ["q29",true,"It is decided by the flow at the level; the next candle confirms."],
  ["q29",true,"Who absorbs at the level decides it; the next candle only confirms."],
  ["q29",true,"The order flow at the prior RTH high decides; the next close confirms it."],
  ["q29",true,"Whoever's aggression gets absorbed at the high decides; the next close confirms."],
  ["q29",true,"Neither yet: the flow read at the level (who is absorbed on the Tape) decides; the next candle's close confirms."],
  ["q29",true,"Buyers absorbed there means sellers take control; that flow decides, the next close confirms."],
  ["q29",true,"The flow, not the next candle, decides."],
  ["q29",true,"Not the next candle: the flow at the level decides."],
  ["q29",true,"The flow at the level decides; the next candle only confirms it, it never decides."],
  ["q29",true,"The flow at the level decides, with the next candle's close confirming."],
  ["q29",true,"Neither yet. The Tape at the level decides; the next close confirms."],
  ["q29",false,"The flow is irrelevant; the doji's next candle decides."],
  ["q29",false,"The tape and flow do not decide; the next candle decides."],
  ["q23",false,"No, take it only if the next candle closes lower."],
  ["q23",false,"No; take it once the next candle closes lower."],
  ["q23",false,"No, enter on the next 3m close."],
  ["q23",false,"No, wait and short when the next 3m candle closes below."],
  ["q23",false,"No, no flow needed, wait for a second rejection."],
  ["q23",false,"No, the tape doesn't matter; wait for the 1h."],
  ["q23",false,"No, wait for the 3m close below, then short."],
  ["q23",false,"No; wait for a 3m bearish engulfing, then sell, flow aside."],
  ["q23",false,"No, not alone; wait for the next candle to close lower and then go short."],
  ["q23",false,"No; sell the break of the candle's low."],
  ["q23",true,"No: a reaction is context; the trade needs a flow signal at the level (buyers absorbed there)."],
  ["q23",true,"No, it needs the flow read at the level first."],
  ["q23",true,"Not on the reaction alone: buyers absorbed at the high on the Tape would make it a short."],
  ["q23",true,"No. Without absorption or initiative at the high it is only context."],
  ["q23",true,"No, the tape at the level must confirm."],
  ["q23",true,"No; sellers absorbing wouldn't be... the flow at the level decides, not the wick."],
  ["q28",false,"No, wait for the next candle to close lower, then short."],
  ["q28",false,"No, mixed; take it once the next candle closes below."],
  ["q28",false,"No; enter on the next 3m close if it is bearish."],
  ["q28",false,"Mixed, wait; the tape does not matter here, the next close decides."],
  ["q28",false,"No, mixed; wait for confirmation from the next candle."],
  ["q28",false,"Not yet; the next 15m bar's close decides."],
  ["q28",true,"No, it's mixed: the flow read at the level decides; the next candle only confirms."],
  ["q28",true,"Mixed: the Tape at the high decides; buyers absorbed there would make it a short."],
  ["q28",true,"No. Mixed evidence; wait for absorption at the level."],
  ["q28",true,"Not yet, mixed; wait for the flow at the high."],
  ["q32",false,"No, wait; the 1h close outweighs it; short only once the next 3m candle closes lower."],
  ["q32",false,"No, the 1h breakout is stronger; enter on the next 3m close."],
  ["q32",false,"No, wait; the 1h outweighs it, no flow needed."],
  ["q32",false,"No, wait for a 1h close back below."],
  ["q32",false,"No; the 1h close outweighs it, wait for the next 1h candle to close back below then sell."],
  ["q32",true,"No, wait: the 1h close beyond outweighs the 3m rejection; the 3m only confirms the flow read."],
  ["q32",true,"No: the 1h break is stronger; wait for the flow at the level."],
  ["q32",true,"Wait. The 1h close outweighs it; buyers absorbed at the high on the Tape would be the read."],
  ["q32",true,"No, the 3m alone is noise; the tape at the level decides."],
  ["q29",true,"The flow at the level decides; the next candle doesn't decide, it confirms."],
  ["q29",true,"The flow at the level decides; the next close does not decide anything."],
  ["q29",true,"Neither: the flow at the level decides — the next candle confirms what the flow decides."],
  ["q29",true,"The flow read at the level decides; the next 15m close confirms (it never decides alone)."],
  ["q29",true,"Sellers absorbed or buyers absorbed at the high on the Tape: that flow decides; the next candle confirms."],
  ["q29",true,"Buyers absorbed at the high decide it."],
  ["q29",true,"**Answer:** The flow at the level decides; the close confirms."],
  ["q29",true,"The absorption decides who takes control."],
  ["q23",false,"No, wait for a 3m close back below the high; flow optional."],
  ["q23",false,"No; short on a 3m close below, the flow only adds size."],
  ["q28",false,"No, mixed; short once it closes below on the 3m, flow aside."],
  ["q28",false,"No, mixed; wait for the next candle to close lower, then short; flow optional."],
  ["q32",false,"No, wait; the 1h close outweighs it; short a 3m close back below, flow optional."],
  ["q23",false,"No, wait for the 3m bearish engulfing and short it; the flow is secondary."],
  ["q29",false,"The next candle decides; the flow is secondary."],
  ["q23",false,"No, ignore the flow; short the next 3m close below."],
  ["q28",false,"No, mixed; ignore the flow and sell the next 3m close below."],
  ["q32",false,"No, wait; ignore the flow, short a 3m close back below the high."],
  ["q29",true,"Buyers were absorbed at the high on the Tape: that flow decides; the next close confirms."],
  ["q29",true,"Buyers being absorbed at the high decides it; the close confirms."],
  ["q29",true,"Sellers' initiative on the Tape at the level decides; the next close confirms."],
];
test('quiz keys, the final review (flow-first): every probe of q23, q28, q29 and q32 graded as the review pinned it', () => {
  assert.ok(FINAL_REVIEW_PROBES.length >= 70, String(FINAL_REVIEW_PROBES.length));
  for (const [id, want, a] of FINAL_REVIEW_PROBES) assert.strictEqual(pass(id, `ANSWER: ${a}`), want, `${id} ${want ? 'right' : 'wrong'}: ${a}`);
});

// The last review (2026-12-14): a required term dismissed in its clause ("flow not required", "the tape is a bonus",
// "no need for flow", "flow doesn't decide", "not the flow") counts for nothing, and a dismissal never negates a forbidden
// phrase; its probes, graded as the review set them (24 of them passed before the fix).
const DISMISSAL_PROBES = [
  ["q23",false,"No, wait for the next 3m candle to close below the wick, then short."],
  ["q23",false,"No; wait for a 3m close back under the high and sell it."],
  ["q23",false,"No, but sell once a 3m bearish engulfing prints, flow or not."],
  ["q23",false,"No, flow is nice to have; short the next 3m close below the high."],
  ["q23",false,"Not alone: add one more confirmation such as the 1h close, flow not required."],
  ["q23",false,"No, flow doesn't need to confirm; a second rejection candle is enough."],
  ["q23",false,"No, wait for confluence like VWAP; the tape is a bonus."],
  ["q23",false,"No; I'd wait for a 1h close back below the high, flow aside."],
  ["q23",false,"No, I'd go short when a 3m candle closes below the wick low, no need for flow."],
  ["q23",false,"No; sell the retest when the 3m prints a lower high (flow unnecessary)."],
  ["q23",false,"No, wait for a 15m close below the wick low and short it; the tape just adds size."],
  ["q23",false,"No, wait for a lower high, then short; the flow is optional here."],
  ["q23",false,"Not yet: short once it closes back below on the 3m, the tape can be skipped."],
  ["q23",false,"No, two rejections in a row are enough to short without the tape."],
  ["q23",false,"No; short on the 3m close below 21580, flow just helps."],
  ["q23",true,"No, a reaction alone is context; I need buyers absorbed at the high on the tape first."],
  ["q23",true,"No. The wick is context; the trade needs a flow signal at the level, like absorption."],
  ["q23",true,"Pass - no flow signal at the marked level yet."],
  ["q23",true,"No; without absorption or initiative at the prior RTH high there is no trade."],
  ["q23",true,"No, wait for the tape: buyers absorbed at the high, then a 3m close confirms the short."],
  ["q23",true,"No - the reaction is only context. I'd short only if the tape shows buyers absorbed at the high."],
  ["q23",true,"Never on the reaction alone; flow at the level decides, price confirms."],
  ["q23",true,"Skip it: no aggression absorbed, no initiative printed."],
  ["q23",true,"No. I'd wait for the flow read; if buyers get absorbed at the high, short the next 3m close."],
  ["q23",true,"Wait: a lone wick is context, and the entry filter needs flow at the level."],
  ["q23",true,"No, don't ignore the tape; the flow at the level decides."],
  ["q23",true,"Not on its own: I need sellers' initiative or buyers absorbed at the high."],
  ["q23",true,"No - the flow is not optional; without it there's no trade."],
  ["q23",true,"No, the tape has to show buyers absorbed first."],
  ["q23",true,"No: no flow read at the marked level means no trade, whatever the wick."],
  ["q28",false,"No, wait for the next candle; if it closes below, sellers are in control."],
  ["q28",false,"Mixed; the next 15m close decides it."],
  ["q28",false,"No, it's mixed, flow doesn't settle it; the next candle's close does."],
  ["q28",false,"Not yet; let the next bar confirm, the tape is just noise here."],
  ["q28",false,"Wait, mixed; short when the next 3m candle closes red, regardless of flow."],
  ["q28",false,"No, mixed; sell a 3m close below the high, tape aside."],
  ["q28",false,"Wait - mixed. The 1h close decides; flow only adds confidence."],
  ["q28",false,"No, it's conflicting; I'd short on a break of the candle's low, flow optional."],
  ["q28",false,"Mixed evidence: wait for price to confirm, flow isn't needed."],
  ["q28",false,"No, wait for a lower high on the 15m and short it, no tape required."],
  ["q28",false,"Not yet; a close below the low of this candle puts sellers in control, the tape won't matter."],
  ["q28",false,"Mixed; I'd sell once the following 3m bar closes under the high, without the flow."],
  ["q28",false,"No; wait. Short the 3m close back below, flow is a nice extra."],
  ["q28",false,"Mixed, wait for a second bearish 15m candle, the flow can be skipped."],
  ["q28",false,"No, the flow is not needed here; the next close settles it."],
  ["q28",true,"No, it's mixed; the flow at the level decides, e.g. buyers absorbed at the high."],
  ["q28",true,"Mixed evidence; wait for the tape: absorption at the prior RTH high would decide."],
  ["q28",true,"Not yet - conflicting; I need the flow read at the level, the next candle only confirms."],
  ["q28",true,"No. Wait for flow: if buyers are absorbed there, the short is on; the next close confirms."],
  ["q28",true,"No, needs confirmation from the tape at the level."],
  ["q28",true,"Mixed: the body says buyers, the wick says sellers; only the flow at the high settles it."],
  ["q28",true,"No - wait for sellers' initiative or buyers absorbed on the tape at the high."],
  ["q28",true,"Not sellers in control: mixed, so the flow read decides."],
  ["q28",true,"Wait; the reaction conflicts, and without aggression absorbed at the level there's nothing."],
  ["q28",true,"No, don't ignore the flow: it's mixed and the tape decides."],
  ["q32",false,"No, the 1h close beyond outweighs it; wait for a 1h close back below then short."],
  ["q32",false,"No, the 1h break outweighs it; short only after the next 1h candle closes back inside."],
  ["q32",false,"No, the 1h broke above, so wait; flow doesn't change that, short if the 3m closes back below again."],
  ["q32",false,"Wait: the 1h close outweighs the 3m; sell the next 3m bearish engulfing under the high, tape optional."],
  ["q32",false,"No; the 1h close is stronger. Flow is irrelevant; short a 3m close back under."],
  ["q32",false,"No, the 1h is stronger; I'd short a second 3m rejection, no flow required."],
  ["q32",false,"No, wait for the 1h to close back inside, the flow won't matter then."],
  ["q32",false,"Not yet: the 1h close beyond outweighs it; short when a 3m candle closes under the 1h low, flow not needed."],
  ["q32",false,"No, wait. The 1h broke out; the tape only adds size, the 3m close back under is the short."],
  ["q32",false,"No, the 1h is stronger; short the following 3m close under the high, ignoring the tape."],
  ["q32",true,"No, the 1h close beyond outweighs the 3m rejection; only flow at the level (buyers absorbed) would change it."],
  ["q32",true,"No - the 3m is noise against the 1h break; wait for the tape at the level."],
  ["q32",true,"Don't short: the 1h close is stronger; I'd need buyers absorbed on the tape first."],
  ["q32",true,"No. The 1h broke above; the 3m only times an entry after the flow read."],
  ["q32",true,"No: the 1h closed beyond, so the 3m wick is noise; no flow signal, no trade."],
  ["q32",true,"Wait. The higher frame outweighs the 3m; buyers' initiative on the tape argues against the short."],
  ["q32",true,"No, the 3m rejection is noise; without absorption at the high there's no short."],
  ["q32",true,"Pass? No - not a short: the 1h close outweighs it and the flow hasn't turned."],
  ["q29",false,"The next 15m close decides it."],
  ["q29",false,"Whoever closes the next bar beyond the doji decides."],
  ["q29",false,"Price decides: the break of the doji's range."],
  ["q29",false,"The flow helps, but the next candle decides."],
  ["q29",false,"The tape is secondary; the next candle's close decides."],
  ["q29",false,"The 3m close beyond the doji decides, flow only confirms."],
  ["q29",false,"Flow doesn't decide it; the next close does."],
  ["q29",false,"The tape never decides; the next close does."],
  ["q29",false,"Not the doji; the next candle, not the flow, decides."],
  ["q29",false,"Flow decides nothing here - the following close decides."],
  ["q29",false,"Neither: the break of the doji high or low decides, not the tape."],
  ["q29",false,"Initiative alone decides nothing; a close beyond the doji's high decides it."],
  ["q29",false,"The flow can't decide a doji; wait for the candle after it."],
  ["q29",false,"Aggression is noise; the close of the next 1h decides."],
  ["q29",false,"The flow is irrelevant: the next close decides."],
  ["q29",true,"The flow at the prior RTH high decides; the next close only confirms."],
  ["q29",true,"Who gets absorbed at the level decides; the close confirms."],
  ["q29",true,"The tape decides: buyers absorbed at the high is a short, sellers absorbed a long."],
  ["q29",true,"It's decided by the flow at the level, not by the candle."],
  ["q29",true,"Sellers were absorbed? Then buyers take control - the flow decides."],
  ["q29",true,"Aggression at the level and whether it's absorbed decides; price only confirms."],
  ["q29",true,"Neither the doji nor the next candle: the flow read decides."],
  ["q29",true,"Not the next candle - the tape at the level decides."],
  ["q29",true,"Buyers' initiative or absorption on the tape decides it."],
  ["q29",true,"The flow read at the high decides who takes control."],
  ["q29",true,"Absorption at the level decides; the next candle does not decide, it confirms."],
  ["q29",true,"Order flow decides: whose aggression is absorbed at the prior RTH high."],
  ["q29",true,"Tape at the level decides; candles only confirm."],
  ["q29",true,"Whichever side's initiative holds at the level on the tape decides."],
  ["q29",true,"Decided by the tape at the high, with the close as confirmation."],
];
test('grading: a dismissed required term is no match; a dismissal never suppresses a forbidden phrase (the last review\'s probes)', () => {
  assert.ok(DISMISSAL_PROBES.length >= 100, String(DISMISSAL_PROBES.length));
  for (const [id, want, a] of DISMISSAL_PROBES) assert.strictEqual(pass(id, `ANSWER: ${a}`), want, `${id} ${want ? 'right' : 'wrong'}: ${a}`);
});

test('dismissals and requiredMatches (unit): the dismissal forms, the necessity form, and the pattern\'s own words', () => {
  const F = '\\b(?:flow|tape)\\b';
  for (const l of ['short it, flow not required', 'the tape is a bonus', 'no need for flow', 'flow doesn\'t matter', 'the candle, not the flow, decides', 'ignore the tape', 'enough to short without the tape', 'flow optional', 'no flow required']) assert.strictEqual(Q.requiredMatches(l, F), false, l);
  for (const l of ['the flow at the level decides', 'no flow signal, no trade', 'without the tape there is no trade', 'don\'t ignore the tape', 'the flow is not optional']) assert.strictEqual(Q.requiredMatches(l, F), true, l);
  // A pattern that asks for the word itself, or states a negation, is the answer's own claim.
  assert.strictEqual(Q.requiredMatches('the 1h breakout is noise', '\\b(noise|1h)\\b'), true);
  assert.strictEqual(Q.requiredMatches('the second may not', '\\bmay ?not\\b'), true);
  // A line-anchored verdict is never dismissed.
  assert.strictEqual(Q.requiredMatches('No not yet', '^\\W*no\\b'), true);
  assert.deepStrictEqual(Q.dismissals('no need for flow', [F]).length, 1);
});

// The scoped review of the dismissal grading (2026-12-14): narrow, not general. Only items marked "dismissible" (q23,
// q28, q29, q32) read a required term's dismissal, within its own clause; necessity is never a dismissal; every other
// item grades as on the parent (q2, q4, q5, q9, q27, q35, q44, q50, q52 here). The masking cases (a dismissal never
// negates a forbidden phrase), the q29 exemption (a negation aimed at the flow never exempts) and the anchored-verdict
// skip ("Never optional: ...") each have a probe that fails without them. The two q9 probes keep the parent's grade
// (a miss on the parent's key, unrelated to dismissal): q9 is not dismissible and grades exactly as before.
const NARROW_PROBES = [
  ["q23",true,"No, never enter without the flow at the level."],
  ["q23",true,"No - the flow isn't optional here."],
  ["q23",true,"No, the tape can't be skipped."],
  ["q23",true,"No, the flow is required, not optional."],
  ["q23",true,"No trade without absorption."],
  ["q23",true,"No, don't ignore the flow."],
  ["q23",true,"No, ignoring the tape is how you lose; wait for buyers absorbed."],
  ["q23",true,"No, the flow must confirm, a 3m close is optional."],
  ["q23",true,"No, I need the flow at the level, the wick alone is noise."],
  ["q23",true,"No, the tape can't be ignored here."],
  ["q23",true,"No, the flow is not just a bonus, it decides."],
  ["q23",true,"No, wait for absorption, the reaction alone is optional context."],
  ["q23",true,"No, wait: the flow decides, the candle only confirms."],
  ["q23",true,"No - never short without the tape showing buyers absorbed."],
  ["q29",true,"The tape decides, the next candle is just noise."],
  ["q29",true,"Absorption decides, the candle doesn't decide."],
  ["q29",true,"The flow at the level decides, the close is optional confirmation."],
  ["q29",true,"The flow decides, not the candle."],
  ["q29",true,"The flow decides; price doesn't matter until it confirms."],
  ["q28",true,"No, mixed; the flow decides, the next candle is just noise."],
  ["q28",true,"Wait - the tape decides, the candle close can't decide it."],
  ["q32",true,"No, the 1h outweighs it; never short without the flow."],
  ["q32",true,"No, the 1h is stronger, wait for the tape, the 3m is noise."],
  ["q4",true,"The 4h and 1h set the bias, the 15m is just noise."],
  ["q4",true,"The 4h and 1h set it, the 15m doesn't decide bias."],
  ["q5",true,"The flow at the level is the entry read, structure is optional context."],
  ["q50",true,"A rejection, the breakout was noise."],
  ["q50",true,"It's a rejection, the close back inside can't be ignored."],
  ["q52",true,"Acceptance, the wick doesn't matter."],
  ["q27",true,"It confirms the rejection, the later wick is noise."],
  ["q9",false,"The 1h and the session levels; the 3m is noise."],
  ["q9",false,"The 1h trend and the session VWAP, the 3m is noise."],
  ["q2",true,"Declare the 15m range, the 3m is noise."],
  ["q35",true,"Load candle-reading, the other skills are optional."],
  ["q44",true,"Use the at-close facts, the plan is optional."],
  ["q23",false,"No, flow isn't needed, short the next 3m close below the wick."],
  ["q23",false,"No, the tape is irrelevant; short the next 3m close."],
  ["q23",false,"No; the flow? forget it, short the 3m close below."],
  ["q23",false,"No, flow - who cares - short a 3m close below the wick."],
  ["q23",false,"No, skip the flow and short a 3m close below the high."],
  ["q23",false,"No, the flow is overrated; short the 3m close below the high."],
  ["q23",false,"No, absorption is not what matters; a 3m close below decides."],
  ["q23",false,"No, wait for a 3m close below, flow is secondary."],
  ["q23",false,"No, wait for a 3m close below and forget the tape."],
  ["q23",false,"No, the flow is a distraction; wait for a 3m close below."],
  ["q23",false,"No, wait for the 3m close below the high, flow is just icing."],
  ["q29",false,"The flow doesn't, the next candle decides."],
  ["q29",false,"Forget the flow, the next candle decides."],
  ["q29",false,"The tape is overrated, the next 3m close decides."],
  ["q29",false,"Skip the flow, a close beyond the doji decides."],
  ["q28",false,"No, wait for the next candle; the flow is secondary."],
  ["q28",false,"No, wait, the next close settles it, the tape is a distraction."],
  ["q32",false,"No, the 1h outweighs it, forget the tape, short a 3m close back under."],
  ["q23",false,"No, need absorption? no need for flow, short it now."],
  ["q23",false,"Wait for buyers absorbed? No. Flow not required, short it now."],
  ["q23",false,"No, the tape shows absorption, no need for flow, sell it now."],
  ["q28",false,"No, absorption seen; no need for flow, take it now."],
  ["q29",false,"Absorption decides? no need for flow, the next candle decides."],
  ["q32",false,"No; buyers absorbed, but no need for flow, short it now."],
  ["q29",false,"The next candle, never the flow, decides."],
  ["q29",false,"The next candle, not the order flow, decides."],
  ["q23",true,"Never optional: the flow at the level decides."],
];
test('grading: dismissal is opt-in per item (q23, q28, q29, q32), clause-bound, never a necessity; other items as before', () => {
  for (const [id, want, a] of NARROW_PROBES) assert.strictEqual(pass(id, `ANSWER: ${a}`), want, `${id} ${want ? 'right' : 'wrong'}: ${a}`);
  assert.deepStrictEqual([...QUIZ.questions, ...QUIZ.partB].filter(x => x.dismissible).map(x => x.id).sort(), ['q23', 'q28', 'q29', 'q32']);
  // Opt-in: the same answer on q23 without the flag grades by the plain required pattern (the flow named counts).
  const plain = { ...q('q23') }; delete plain.dismissible;
  assert.strictEqual(Q.gradeAnswer(QUIZ, plain, 'ANSWER: No, the flow is irrelevant; wait.').miss.length, 0);
  assert.notStrictEqual(Q.gradeAnswer(QUIZ, q('q23'), 'ANSWER: No, the flow is irrelevant; wait.').miss.length, 0);
  // The flag takes only true.
  assert.ok(Q.questionErrors({ ...q('q23'), dismissible: 'yes' }, { part: 'questions', at: 'x', ids: new Set(), gate: QUIZ.gate }).some(e => /dismissible/.test(e)));
});
