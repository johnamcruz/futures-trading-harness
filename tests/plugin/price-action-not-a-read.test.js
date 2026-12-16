'use strict';

// Price action is never a read (the owner, 2026-12-15: "price action is not a read. Only for context. Order flow is main
// read."). The read is the order flow at a marked level (skills/flow-reading); a candle, a structure break (BOS, CHoCH,
// CISD), a close, a rejection, momentum or a frame's trend is context or the earliest confirmation, and the agent-facing
// text (skills, agents, rules, commands) never calls one a "read": no "15m read", "rejection read", "trend read",
// "price-action read", and no "<a price event> is the read". Compose's own vocabulary is a form ("the 15m setup form").
// ALLOWED names the lines that may still say it, each with why; it may only shrink.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');

/** The price-action words: a candle, a structure event, a frame, a price pattern. */
const PA = "(?:price[- ]action|price|structure|structural|candle|candlestick|CISD|BOS|CHoCH|engulf(?:ing)?|break(?:out|down)?|rejection|momentum|close|swing|trend|pattern|reversal|pullback|setup|confirmation|entry|bias|frame|displacement|sweep|wick|retest|HTF|LTF|step 4|(?:1|3|5|15)m|1h|4h)";
// "<price-action word> read(s)" as a noun ("the 15m read", "a rejection read", "the trend read"); a verb ("a close reads its
// displacement", "a CISD reads as a BOS") is not one.
const NOUN = new RegExp(`\\b${PA}(?:'s)? (?:read\\b|reads\\b(?! (?:its|as|the|like|inside|high|low)\\b))`, 'gi');
// "<price-action event> is the read" and "the read is <a price-action event>".
const IS_THE_READ = new RegExp(`\\b${PA}\\b[^.;]{0,30}\\bis (?:the|a|your) (?:main )?read\\b|\\bthe (?:main )?read is (?:the |a )?${PA}\\b|\\bcompose's read\\b`, 'gi');

/** Lines that may still say it, each with why (shrink-only). */
const ALLOWED = [
  // flow-reading's step 7 is the entry step the entry-limit change rewrites (feat/entry-limit-only); compose_check still
  // requires a 15m-or-higher setup form in an attempt (composed-reads.js), which the step names by its old word.
  { file: 'skills/flow-reading/SKILL.md', text: 'No 15m read true' },
  // displacement's text is pinned by hash to its build (tests/lib/mtf-structure-briefing.test.js): "a BOS's broken swing ends
  // that BOS's read" (the BOS's own trend) stays until that pin moves.
  { file: 'skills/displacement/SKILL.md', text: "ends that BOS's read" },
  { file: 'skills/displacement/SKILL.md', text: 'Displacement is a read, never a setup' },
];

const flat = t => t.replace(/\s+/g, ' ');

/** The agent-facing documents: every skill, agent, rule and command. */
function files() {
  const out = [];
  for (const dir of ['skills', 'agents', 'rules/trading', 'commands']) {
    for (const n of fs.readdirSync(path.join(ROOT, dir))) {
      const p = path.join(dir, n);
      if (fs.statSync(path.join(ROOT, p)).isDirectory()) { if (fs.existsSync(path.join(ROOT, p, 'SKILL.md'))) out.push(path.join(p, 'SKILL.md')); } else if (n.endsWith('.md')) out.push(p);
    }
  }
  return out;
}

/** Every place a text calls price action a read: `file: [match] context`, minus the allowed ones. */
function hits(texts, allowed = ALLOWED) {
  const out = [];
  for (const [file, raw] of Object.entries(texts)) {
    const t = flat(raw);
    for (const re of [NOUN, IS_THE_READ]) {
      for (const m of t.matchAll(re)) {
        // The flow named in the span is the read ("the flow at the entry level is the read"): not price action.
        // Its subject the flow ("the flow at the entry level is the read", "absorption at the swing low is the read"): the clause
        // opens on a flow word, unnegated.
        if (re === IS_THE_READ) {
          const clause = (t.slice(0, m.index) + m[0]).split(/[.;:,]/).pop().replace(/\s+is (?:the|a|your) (?:main )?read$/i, '').trim();
          if (/^(?:the |a |an )?(?:[\w']+ ){0,2}(?:flow|tape|absor\w*|signal)\b/i.test(clause) && !/\b(?:no|not|without|never)\b/i.test(clause)) continue;
        }
        const around = t.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40);
        if (allowed.some(a => a.file === file && around.includes(a.text))) continue;
        out.push(`${file}: [${m[0]}] ${around}`);
      }
    }
  }
  return out;
}

const texts = () => Object.fromEntries(files().map(f => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]));

test('no skill, agent, rule or command calls price action a read (the read is the flow at a marked level)', () => {
  assert.ok(files().length > 100, 'the scan sees the documents');
  assert.deepStrictEqual(hits(texts()), []);
});

test('the check catches each way of calling price action a read, and passes the flow read and the verbs', () => {
  for (const bad of ['the 15m read is context', 'no rejection read there', "ends that BOS's trend read", 'never override the price-action read',
    'a strong 15m CISD or a 15m BOS is the read', 'the read is the 15m close', 'the 15m candle\'s read', 'a 3m read stated', 'your own 4h/1h/15m reads stay',
    'No 15m read true then', 'the step 4 read gone', 'no close read yet', 'the engulfing read', 'the 15m setup read', 'the confirmation read', "compose's read: the 15m close", 'The bias is a read', 'Displacement is a read', 'no flow signal there: then the 15m rejection is the read', 'with no flow printed the 15m BOS is the read', 'the signal failed, so the candle close is the read', 'the 15m close, the entry signal, is the read', 'off the tape, the trend is your read']) {
    assert.strictEqual(hits({ 'skills/x/SKILL.md': bad }, []).length, 1, bad);
  }
  for (const ok of ['the flow at the level is the read', 'sellers absorbed: the read', 'a CISD reads as the same', 'an invalidating close reads its displacement',
    'the reaction to read at arrival', 'the multi-timeframe read', 'the flow at the entry level is the read', 'before any price confirmation, the flow is the read', 'absorption at the swing low is the read', "the entry filter's flow step is a read", 'the 15m setup form', 'the 15m confirmation', 'the Trade read governs', 'read the flow at the level']) {
    assert.deepStrictEqual(hits({ 'skills/x/SKILL.md': ok }, []), [], ok);
  }
});

test('every allowed line is still needed (shrink-only): an entry whose text is gone fails', () => {
  const t = texts();
  for (const a of ALLOWED) {
    assert.ok(flat(t[a.file] || '').includes(a.text), `stale allowance: ${a.file}: ${a.text}`);
    assert.ok(hits(t, ALLOWED.filter(x => x !== a)).some(h => h.startsWith(`${a.file}:`)), `the allowance is used: ${a.file}: ${a.text}`);
  }
});
