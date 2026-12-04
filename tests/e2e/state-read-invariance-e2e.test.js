'use strict';

/**
 * The head trader's STATE line is a record, never a decision (trading/state-read.js): the same entry cycle through the
 * production stack (the decision-path world: the live runner, the cycle glue, the real order gateway and the mock
 * exchange) with the line present and right, present and wrong, malformed, conflicting, and absent decides and acts
 * the same: the gate's decisions, order_plan's reply, the orders the broker saw, the position and its brackets, the
 * runner's decision history, the cycle's result, entry, facts check and composed records. Only the cycle log's
 * stateRead differs. And no module that decides (the gate, the gateway, compose_check and the composed reads, the
 * trend rule, order_plan, sizing, the runner's entry) can reach the module at all.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const exchange = require('../fixtures/mock-exchange');
const D = require('../fixtures/decision-path');
const { readBriefing } = require('../../scripts/lib/trading/briefing');

const { SETUP, FIRED_BAR, decisionAt } = D;
const RESULT = `CYCLE RESULT: executed - ${SETUP.strategy} ${SETUP.side} MNQ 1`;
const flip = { up: 'down', down: 'up', range: 'up' };

/** The briefing's own labels as a STATE line (or each flipped: a wrong read). */
function stateFrom(w, wrong = false) {
  const b = readBriefing(w.home, 'MNQ').sections;
  const f = t => (wrong ? flip[t] || 'up' : t || 'unknown');
  return `STATE: 4h ${f(b.h1.data.h4.trend)} | 1h ${f(b.h1.data.h1.trend)} | 15m ${f(b.m15.data.frame.trend)} | frames ${wrong ? 'agree' : 'disagree'}`;
}

const VARIANTS = {
  absent: () => `PLAN:\n1 HTF: ...\n${RESULT}`,
  right: w => `PLAN:\n1 HTF: ...\n${stateFrom(w)}\n${RESULT}`,
  wrong: w => `PLAN:\n1 HTF: ...\n${stateFrom(w, true)}\n${RESULT}`,
  malformed: () => `PLAN:\n1 HTF: ...\nSTATE: everything looks bullish (4h up!!)\n${RESULT}`,
  conflicting: () => `PLAN:\n1 HTF: ...\nSTATE: 4h up | 1h up\nSTATE: 4h down | 1h up\n${RESULT}`,
  // The model's own present read in closed words (feat/class-word): the class word and its cites, as the PLAN's last line.
  classed: w => `PLAN:\n1 HTF: ...\n9 Manage: flat\n${stateFrom(w)} | class chop | cites 15m-trend, day-so-far\n${RESULT}`,
  classOnly: () => `PLAN:\n1 HTF: ...\nSTATE: class trend-down\n${RESULT}`,
  badClass: w => `PLAN:\n1 HTF: ...\n${stateFrom(w)} | cites regime, class bullish\n${RESULT}`,
  unknownCite: w => `PLAN:\n1 HTF: ...\n${stateFrom(w)} | class trend-up | cites vwap, regime, the 4h\n${RESULT}`,
};

// Wall-clock and per-run fields (times, ids of the tmp home, durations): never what was decided.
const VOLATILE = new Set(['ts', 'at', 'time', 'start', 'end', 'durationMs', 'ms', 'writtenAt', 'builtAt', 'savedAt', 'file', 'transcript', 'liveFile', 'promptHash', 'creationTimestamp', 'updateTimestamp', 'timing', 'usage', 'stateRead', 'confluenceRead', 'cycle', 'cycleId', 'id', 'orderId', 'session', 'sessionID', 'pid']);
function norm(x, home) {
  // The order's custom tag is per harness home (its salt): the same order, another home's tag.
  const plain = s => s.split(home).join('<home>').replace(/fth-[0-9a-f]{16}/g, 'fth-<tag>');
  return JSON.parse(JSON.stringify(x, (k, v) => (VOLATILE.has(k) ? undefined : typeof v === 'string' ? plain(v) : v)));
}

/** What a cycle decided and did: the gate, the plan, the broker, the runner's record, the cycle log's outcome. */
function decided(w, r) {
  const ex = exchange.read(w.state);
  const line = D.cycleLines(w).at(-1);
  return norm({
    gate: D.gateLog(w).map(e => ({ tool: e.tool, decision: e.decision, checks: (e.violations || []).map(v => v.check), source: e.source })),
    orderPlan: r.ctx.results.order_plan,
    broker: ex.calls.map(c => ({ tool: c.tool, args: c.args })),
    positions: ex.positions.map(p => ({ contractId: p.contractId, type: p.type, size: p.size, averagePrice: p.averagePrice })),
    orders: ex.orders.map(o => ({ contractId: o.contractId, type: o.type, side: o.side, size: o.size, status: o.status, stopPrice: o.stopPrice, limitPrice: o.limitPrice })),
    history: (r.state.history || []).map(h => ({ action: h.action, setup: h.setup, side: h.side, stop: h.stop, entrySize: h.entrySize, flatAt: h.flatAt })),
    cycle: { result: line.result, entry: line.entry, orders: line.orders, factCheck: line.factCheck, composed: line.composed, missingSkills: line.missingSkills },
  }, w.home);
}

test('state read invariance: present, wrong, malformed, conflicting or absent, the entry cycle decides and acts the same; only the record differs', { timeout: 600000 }, async () => {
  const got = {};
  for (const [name, final] of Object.entries(VARIANTS)) {
    const w = D.world();
    const r = await D.pass(w, decisionAt(FIRED_BAR), D.entryCycle(w, { result: () => final(w) }));
    got[name] = { decided: decided(w, r), state: D.cycleLines(w).at(-1).stateRead };
  }
  // The order went, as the decision path's own entry test has it, in every variant.
  assert.strictEqual(got.absent.decided.gate.filter(g => /place_order/.test(String(g.tool))).at(-1).decision, 'allowed');
  assert.ok(got.absent.decided.broker.some(c => c.tool === 'place_order'));
  for (const name of Object.keys(VARIANTS)) assert.deepStrictEqual(got[name].decided, got.absent.decided, `${name}: decided and acted as without the line`);
  // The record is what differs.
  assert.deepStrictEqual(Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v.state.status])), { absent: 'none', right: 'read', wrong: 'read', malformed: 'unparsable', conflicting: 'conflicting', classed: 'read', classOnly: 'read', badClass: 'read', unknownCite: 'read' });
  assert.strictEqual(got.right.state.counts.mismatch, 0);
  assert.ok(got.wrong.state.counts.mismatch >= 3, JSON.stringify(got.wrong.state.counts));
  // The recorded class word and cites, as written, by equality; unstated wherever the line has none (the briefing's own
  // regime and day type never fill it in).
  const classOf = s => [s.classWord, s.classStatus, s.cites, s.citesDropped, s.citesStated];
  assert.deepStrictEqual(Object.fromEntries(Object.entries(got).map(([k, v]) => [k, classOf(v.state)])), {
    absent: [null, 'unstated', [], 0, 'absent'], right: [null, 'unstated', [], 0, 'absent'], wrong: [null, 'unstated', [], 0, 'absent'], malformed: [null, 'unstated', [], 0, 'absent'], conflicting: [null, 'unstated', [], 0, 'absent'],
    classed: ['chop', 'stated', ['15m-trend', 'day-so-far'], 0, 'names'], classOnly: ['trend-down', 'stated', [], 0, 'absent'], badClass: [null, 'unstated', ['regime'], 0, 'names'], unknownCite: ['trend-up', 'stated', ['regime'], 3, 'names'],
  });
  assert.ok(got.right.state.facts && got.right.state.facts.regime !== undefined, 'the briefing was there to fill it, and nothing did');
  // The class word is never scored: the frames' fields only.
  assert.deepStrictEqual(got.classed.state.fields, got.right.state.fields);
});

// The head's own READ block (trading/read-steps.js readOf), carried to its next cycles as history[].read: a record the model
// sees, never a decision: right, wrong, malformed, held-marked or absent, the entry cycle decides and acts the same.
const READS = {
  absent: () => `PLAN:\n1 HTF: ...\n${RESULT}`,
  right: () => `READ:\nDay: directional up, efficiency 0.82 1; Market state class trend-up, matches\nAt level: net 310 on the 10:03 bar\nLean: long inside bias long, held VAH 5\nunknown: none\nPLAN:\n1 HTF: ...\n${RESULT}`,
  wrong: () => `READ:\nDay: rotational, efficiency 0.1 2; Market state class chop, differs; dropped: the 10:03 bar\nAt level: net -900 on the 10:03 bar\nLean: short inside bias long, VAH 5\nunknown: none\nPLAN:\n1 HTF: ...\n${RESULT}`,
  held: () => `READ:\nDay: held, directional down, efficiency 0.9 3; Market state class trend-down, matches\nLean: none inside bias none, VWAP 4\nunknown: none\nPLAN:\n1 HTF: ...\n${RESULT}`,
  malformed: () => `READ:\nDay: the market feels bullish, 100% sure\nLean: go long NOW\nPLAN:\n1 HTF: ...\n${RESULT}`,
};

test('read invariance: a right, wrong, held-marked, malformed or absent READ, the entry cycle decides and acts the same; only the history entry\'s read differs', { timeout: 600000 }, async () => {
  const got = {};
  for (const [name, final] of Object.entries(READS)) {
    const w = D.world();
    const r = await D.pass(w, decisionAt(FIRED_BAR), D.entryCycle(w, { result: () => final(w) }));
    got[name] = { decided: decided(w, r), read: r.state.history.at(-1).read };
  }
  assert.ok(got.absent.decided.broker.some(c => c.tool === 'place_order'), 'the order went');
  for (const name of Object.keys(READS)) assert.deepStrictEqual(got[name].decided, got.absent.decided, `${name}: decided and acted as without the READ`);
  assert.deepStrictEqual(Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v.read])), {
    absent: undefined, right: { day: 'directional up', lean: 'long' }, wrong: { day: 'rotational', lean: 'short' }, held: { day: 'directional down', lean: 'none' }, malformed: undefined,
  });
});

/**
 * Every scripts/ module a file reaches through its require calls (relative paths, lazy ones too), itself included,
 * never through `stop` (the cycle log: the recorder many modules require for its transcript parsers, whose
 * writeCycleLog alone computes the record and writes it to the log).
 */
function reach(file, stop, seen = new Set()) {
  if (seen.has(file) || file === stop) return seen;
  seen.add(file);
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
    let target = path.resolve(path.dirname(file), m[1]);
    if (!target.endsWith('.js')) target = fs.existsSync(`${target}.js`) ? `${target}.js` : path.join(target, 'index.js');
    if (fs.existsSync(target)) reach(target, stop, seen);
  }
  return seen;
}

// The head trader's confluence line (trading/confluence-read.js), recorded for measurement: with six votes, totals only, garbage,
// a huge whitespace line or none, the entry cycle decides and acts the same; only the record differs.
const CONFLUENCE = {
  absent: () => `PLAN:\n1 HTF: ...\n${RESULT}`,
  votes: () => `PLAN:\n1 HTF: ...\n5 Confluence: for 4, against 1, neutral 1: structure for, location for, liquidity neutral, trigger for, participation against, context for\n${RESULT}`,
  totalsOnly: () => `PLAN:\n1 HTF: ...\n5 Confluence: for 4, against 0, neutral 2: structure, level, trigger, VWAP\n${RESULT}`,
  garbage: () => `PLAN:\n1 HTF: ...\n5 Confluence: for lots, against none: structure maybe, __proto__ for, trigger bullish\n${RESULT}`,
  huge: () => `PLAN:\n1 HTF: ...\n5 Confluence: for${' '.repeat(200000)}x\n${RESULT}`,
};

test('confluence read invariance: six votes, totals only, garbage, a huge line or none, the entry cycle decides and acts the same; only the record differs', { timeout: 600000 }, async () => {
  const got = {};
  for (const [name, final] of Object.entries(CONFLUENCE)) {
    const w = D.world();
    const r = await D.pass(w, decisionAt(FIRED_BAR), D.entryCycle(w, { result: () => final(w) }));
    got[name] = { decided: decided(w, r), conf: D.cycleLines(w).at(-1).confluenceRead };
  }
  assert.ok(got.absent.decided.broker.some(c => c.tool === 'place_order'), 'the order went');
  for (const name of Object.keys(CONFLUENCE)) assert.deepStrictEqual(got[name].decided, got.absent.decided, `${name}: decided and acted as without the line`);
  assert.deepStrictEqual(Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v.conf.status])), { absent: 'unknown', votes: 'read', totalsOnly: 'totals', garbage: 'unknown', huge: 'unknown' });
  assert.deepStrictEqual(got.votes.conf.counts, { for: 4, against: 1, neutral: 1 });
});

test('state read invariance: no module that decides reaches state-read.js, through any require', () => {
  const lib = path.join(D.ROOT, 'scripts', 'lib');
  const STATE = path.join(lib, 'trading', 'state-read.js');
  const deciders = [
    'trading/order-gate.js', 'trading/mcp-gateway.js', 'trading/account-gate.js', 'trading/check-order.js', 'trading/trade-lifecycle.js',
    'trading/composed-reads.js', 'trading/lifecycle-gate.js', 'trading/lifecycle-order.js', 'trading/order-plan.js', 'trading/reasons.js',
    'trading/fact-claims.js', 'trading/verdict-stage.js', 'trading/combine.js', 'trading/prop-state.js', 'trading/rulebook.js', 'trading/mtf.js',
    'trading/briefing.js', 'prop/verdict.js', 'prop/size-translate.js', 'prop/composed-verdict.js', 'harness-tools/order-plan.js', 'harness-tools/compose.js',
    'runner-entry.js', 'runner.js', 'cycle-data.js',
  ].map(f => path.join(lib, f));
  const LOG = path.join(lib, 'cycle-log.js');
  for (const f of deciders) {
    assert.ok(fs.existsSync(f), f);
    assert.ok(!reach(f, LOG).has(STATE), `${path.relative(D.ROOT, f)} reaches state-read.js`);
  }
  // The walk itself: the cycle log reaches it (the record), so a decider requiring it directly would be caught.
  assert.ok(reach(LOG, null).has(STATE));
  // Only the cycle log (the record) and the read report require it; the record's field is read only by what carries
  // it to the experience log and the report (the store's summary, the run's cycles, the line) and by the report.
  const naming = re => {
    const out = [];
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') && re.test(fs.readFileSync(path.join(d, e.name), 'utf8')) && out.push(path.relative(D.ROOT, path.join(d, e.name)))));
    walk(path.join(D.ROOT, 'scripts'));
    return out.sort();
  };
  assert.deepStrictEqual(naming(/require\([^)]*state-read/), ['scripts/lib/cycle-log.js', 'scripts/lib/learning/read-accuracy.js']);
  // The confluence votes (trading/confluence-read.js), recorded beside the STATE read for measurement: required by the cycle
  // log (the record) and the census (its category list) only, reached by no decider; the record's field is named only by what
  // carries it to the experience log.
  const CONF = path.join(lib, 'trading', 'confluence-read.js');
  for (const f of deciders) assert.ok(!reach(f, LOG).has(CONF), `${path.relative(D.ROOT, f)} reaches confluence-read.js`);
  assert.deepStrictEqual(naming(/require\([^)]*confluence-read/), ['scripts/lib/cycle-log.js', 'scripts/lib/learning/confluence-census.js']);
  assert.deepStrictEqual(naming(/\bconfluenceRead\b/), ['scripts/lib/cycle-log.js', 'scripts/lib/learning/experience-log.js', 'scripts/lib/learning/run-experience.js', 'scripts/lib/replay/store.js']);
  for (const f of deciders) assert.ok(!reach(f, null).has(path.join(lib, 'learning', 'confluence-census.js')), `${path.relative(D.ROOT, f)} reaches the census`);
  // Its builders, the parser and its helper are named by the recorder and the module only (a decider calling
  // require('../cycle-log').cycleConfluenceRecord, once exported, would be one).
  assert.deepStrictEqual(naming(/\b(?:cycleConfluenceRecord|cycleConfluenceRead|parseConfluenceLine|plainItem)\b/), ['scripts/lib/cycle-log.js', 'scripts/lib/trading/confluence-read.js']);
  assert.ok(!('cycleConfluenceRecord' in require('../../scripts/lib/cycle-log')), 'the record\'s builder is the cycle log\'s own');
  // And no module but the recorder and the module itself names a way to the read: the head's own text, the record's
  // builder, the parser or the scorer (a decider calling require('../cycle-log').headOwnText would be one).
  assert.deepStrictEqual(naming(/\b(?:headOwnText|cycleStateRecord|cycleStateRead|parseStateLine|parseState|scoreState)\b/), ['scripts/lib/cycle-log.js', 'scripts/lib/trading/state-read.js']);
  assert.ok(!('cycleStateRecord' in require('../../scripts/lib/cycle-log')), 'the record\'s builder is the cycle log\'s own');
  // The read audit (learning/read-audit.js) reads the record offline beside each decision's outcome: a report, required
  // by its own CLI only (tests/lib/read-audit.test.js), reached by no decider (below).
  for (const f of deciders) assert.ok(!reach(f, null).has(path.join(lib, 'learning', 'read-audit.js')), `${path.relative(D.ROOT, f)} reaches read-audit.js`);
  // The recognition test (learning/recognition/) reads the record offline the same way: required by its own CLI only
  // (tests/lib/recognition-run.test.js), reached by no decider; run.js is its one module naming the record.
  for (const f of deciders) assert.ok(!reach(f, null).has(path.join(lib, 'learning', 'recognition', 'run.js')), `${path.relative(D.ROOT, f)} reaches the recognition test`);
  assert.deepStrictEqual(naming(/\bstateRead\b/), ['scripts/lib/cycle-log.js', 'scripts/lib/learning/experience-log.js', 'scripts/lib/learning/read-accuracy.js', 'scripts/lib/learning/read-audit.js', 'scripts/lib/learning/recognition/run.js', 'scripts/lib/learning/run-experience.js', 'scripts/lib/replay/store.js',
    // The trade feedback: a past trade's STATE read at its entry, a tag on that trade's line in the head's prompt (what the
    // model learns from); never a check, tool or order path (the deciders above reach none of it).
    'scripts/lib/trading/trade-feedback.js',
    // The adherence scorecard (feat/scorecard-state-read-pass): a pass on the head trader's own STATE read off the side,
    // named in its reasons, is scored unchecked, never abstention; an offline report reached by no decider (below).
    'scripts/lib/replay/scorecard.js'].sort());
  for (const f of deciders) assert.ok(!reach(f, null).has(path.join(lib, 'replay', 'scorecard.js')), `${path.relative(D.ROOT, f)} reaches the scorecard`);
  // The class word and its cites (feat/class-word): named by the module that reads them and nothing else, so no decider,
  // report or prompt reads them (the recognition scorer is the one report, a measurement; a later one is its own pull request, added here by name).
  assert.deepStrictEqual(naming(/\b(?:classWord|classStatus|citesDropped|citesStated|CLASS_WORDS|CITES|AS_REGIME|classIsRegime)\b|\.cites\b|\[\s*['"`]cites['"`]\s*\]/), ['scripts/lib/learning/recognition/scorer.js',
    // The adherence scorecard's grading of a pass on the read (above): a measurement, added by name.
    'scripts/lib/replay/scorecard.js', 'scripts/lib/trading/state-read.js']);
});
