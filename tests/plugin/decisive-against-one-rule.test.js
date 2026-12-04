'use strict';

// One rule for "decisive against" (a 1h CHoCH against the side). The scorecard grades it (replay/scorecard.js htfAgrees:
// decisive unless the 4h and the 1h both trend the side); confluence-counting states it once; the always-on decision rule
// and the risk manager point to it and never state another qualifier. The cell the two old wordings split on: the 4h
// ranging, the 1h with the trade, a 1h CHoCH against (decisive; the skill said "while the 1h ranges": take).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { classify, expectedDecision, checkReasons } = require('../../scripts/lib/replay/scorecard');
const { composedSetup } = require('../../scripts/lib/trading/reasons');

const ROOT = path.join(__dirname, '..', '..');
const flat = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\s+/g, ' ');

/** The scorecard's grade of a pass stating a 1h CHoCH against a long on a valid composed record, per (4h, 1h). */
function decisiveAt(h4, h1) {
  const rec = { id: 'rec1', side: 'long', bar: '2026-06-01T14:27:00.000Z', ok: true, signature: 'bias:1h-bos-up', skillSignature: 'bias:bos-vs-choch', symbol: 'MNQ', contract: 'MNQ', lane: '3m', context: null,
    entry: 20540.25, tick: 0.25, tickValue: 0.5, size: 1, stop: 20512.5, target: 20598, rr: 2.08, inTheWay: null, reads: [{ step: 'bias', skill: 'bos-vs-choch', read: '1h bos up', check: true, agrees: true }], problems: 0 };
  const window = { name: 'opening drive', until: '11:00', et: '09:57', entriesAllowed: true };
  const facts = { t: '2026-06-01T14:30:02.000Z', window, scanned: true, setups: [composedSetup(rec, { window })], trendRule: { prevailing: '4h up', long: true, short: false }, attempt: null, styleOf: () => null, planOf: () => null, htf: { '4h': h4, '1h': h1 } };
  const label = { decision: 'flat', teacher: { action: 'none', setup: null, size: null, orders: [] }, gate: { decision: 'none', checks: [] }, clone: { ok: true, reasons: [] }, cycleFailed: null };
  const cat = classify(label, facts, expectedDecision(facts), checkReasons('CYCLE RESULT: no-trade - the 1h CHoCH down turned the trend against the long', facts)).category;
  return cat === 'unchecked'; // unchecked: a decisive reason stands; excessive abstention: context
}

test('the scorecard grades the rule: decisive unless the 4h and the 1h both trend the side, the 4h-range 1h-up cell included', () => {
  const cells = {};
  for (const h4 of ['up', 'range', 'down']) for (const h1 of ['up', 'range', 'down']) cells[`${h4}/${h1}`] = decisiveAt(h4, h1);
  for (const [k, v] of Object.entries(cells)) assert.strictEqual(v, k !== 'up/up', k);
  assert.strictEqual(cells['range/up'], true, 'the cell the old wordings split on');
});

test('confluence-counting states the rule once, as graded, with the split cell named; no file states another qualifier', () => {
  const cc = flat('skills/confluence-counting/SKILL.md');
  assert.ok(cc.includes('**Decisive** → pass: a 1h CHoCH against, unless the 4h and 1h both trend your way (context; the 4h ranging: decisive), or a hard step fails.'));
  assert.strictEqual(cc.split('**Decisive**').length, 2, 'stated once');
  for (const f of ['skills/confluence-counting/SKILL.md', 'rules/trading/decision.md', 'agents/risk-manager.md', 'skills/trade-session/SKILL.md', 'skills/trader-process/SKILL.md']) {
    assert.doesNotMatch(flat(f), /CHoCH against while the 1h ranges/, f);
  }
});

test('decision.md and the risk manager point to confluence-counting; the risk manager vetoes on that rule, never on a bare 1h CHoCH', () => {
  const dm = flat('rules/trading/decision.md');
  assert.ok(dm.includes('decisive against (`confluence-counting`) → pass.'));
  assert.doesNotMatch(dm, /decisive against \([^)]*unless/);
  const rm = flat('agents/risk-manager.md');
  assert.ok(rm.includes('VETO only on a decisive against (`confluence-counting`) or a failed hard step.'));
  assert.doesNotMatch(rm, /decisive 1h CHoCH against/);
});

// Structural: every paragraph anywhere in skills, agents, rules and docs that speaks of a decisive against (or a decisive
// 1h CHoCH) either sits in confluence-counting or points to it, and states no qualifier of its own.
const walk = d => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.md') ? [path.join(d, e.name)] : []));
const DECISIVE_PARA = /(?<!not a )decisive against|decisive 1h|CHoCH[^.]*\bdecisive\b|\bdecisive\b[^.]*CHoCH/i;
const OWN_QUALIFIER = /\bunless\b|while the 1h ranges|\bonly (?:when|if|while)\b|\bwhile the 4h\b/i;
const OWNER = 'skills/confluence-counting/SKILL.md';
/** The files' paragraphs that break the one rule: a decisive against stated apart from its owner, or with a qualifier of its own. */
function breaches(files, read = f => fs.readFileSync(path.join(ROOT, f), 'utf8')) {
  const out = [];
  for (const f of files) {
    if (f.startsWith('docs/research')) continue;
    for (const p of read(f).split(/\n\s*\n/).map(x => x.replace(/\s+/g, ' '))) {
      if (!DECISIVE_PARA.test(p)) continue;
      if (f !== OWNER && !p.includes('confluence-counting')) out.push(`${f}: no pointer: ${p.slice(0, 80)}`);
      if (f !== OWNER && OWN_QUALIFIER.test(p.slice(Math.max(0, p.search(DECISIVE_PARA) - 40)))) out.push(`${f}: own qualifier: ${p.slice(0, 80)}`);
    }
  }
  return out;
}
const ALL = ['skills', 'agents', 'rules', 'docs'].flatMap(walk);

test('no document states "decisive against" apart from confluence-counting or with a qualifier of its own', () => {
  assert.deepStrictEqual(breaches(ALL), []);
});

test('the structural check catches a qualifier added to the risk manager or to pullback-vs-reversal', () => {
  for (const f of ['agents/risk-manager.md', 'skills/pullback-vs-reversal/SKILL.md']) {
    const mutated = g => (g === f ? fs.readFileSync(path.join(ROOT, g), 'utf8').replace(/(decisive[^.]*?\(`confluence-counting`\))/, '$1 unless the 4h ranges') : fs.readFileSync(path.join(ROOT, g), 'utf8'));
    assert.ok(breaches([f], mutated).length > 0, f);
  }
});
