'use strict';

// The R ledger (scripts/lib/trading/r-ledger.js, scripts/r-ledger.js): R on the initial risk recorded at the order,
// net of fees and commissions, INVALID without it, metrics by side, setup and market condition.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const IR = require('../../scripts/lib/trading/initial-risk');
const L = require('../../scripts/lib/trading/r-ledger');
const cli = require('../../scripts/r-ledger');
const { tmpDir } = require('../helpers');

const ROOT = path.resolve(__dirname, '..', '..');
const FX = path.join(ROOT, 'tests', 'fixtures', 'r-ledger');
const SPEC = { tickSize: 0.25, tickValue: 0.5 };
let nextId = 1;
const T = (hhmm, day = '2026-10-07') => `${day}T${hhmm}:00Z`;
const fill = (orderId, ts, side, size, price, pnl, fees = 0, extra = {}) => ({ id: nextId++, contractId: 'MNQ', creationTimestamp: ts, price, profitAndLoss: pnl, fees, side, size, voided: false, orderId, ...extra });
const records = list => Object.fromEntries(list.map(a => { const r = IR.initialRiskRecord({ contractId: 'MNQ', type: 'market', ...a.args }, { orderId: a.orderId, at: Date.parse(a.at), spec: SPEC, root: 'MNQ' }); return [IR.riskKey(r.orderId, Date.parse(r.at)), r]; }));
const buy = (orderId, at, size, ticks, extra = {}) => ({ orderId, at, args: { side: 'buy', size, rationale: 'setup:orb long', stopLossBracket: ticks ? { ticks } : undefined, ...extra } });
const sell = (orderId, at, size, ticks, extra = {}) => ({ orderId, at, args: { side: 'sell', size, rationale: 'setup:fx_break short', stopLossBracket: ticks ? { ticks } : undefined, ...extra } });

test('long: R = net / (stop ticks x tick value x size), planned R from the target bracket', () => {
  const recs = records([buy(1, T('13:00'), 2, 40, { takeProfitBracket: { ticks: 120 } })]);
  const { rows, invalid, open } = L.buildLedger({ fills: [fill(1, T('13:00'), 0, 2, 21000, null), fill(9, T('13:10'), 1, 2, 21005, 20)], records: recs });
  assert.deepStrictEqual([invalid.length, open.length, rows.length], [0, 0, 1]);
  assert.deepStrictEqual([rows[0].side, rows[0].risk, rows[0].net, rows[0].R, rows[0].plannedR, rows[0].setup], ['long', 40, 20, 0.5, 3, 'orb']);
});

test('short: the same R on a short', () => {
  const recs = records([sell(1, T('13:00'), 1, 20)]);
  const { rows } = L.buildLedger({ fills: [fill(1, T('13:00'), 1, 1, 21000, null), fill(9, T('13:10'), 0, 1, 21005, -10)], records: recs });
  assert.deepStrictEqual([rows[0].side, rows[0].risk, rows[0].R], ['short', 10, -1]);
});

test('the initial risk is the denominator even when the stop is moved: the ledger reads no stop order, only the record', () => {
  const recs = records([buy(1, T('13:00'), 1, 40)]);
  const fills = [fill(1, T('13:00'), 0, 1, 21000, null), fill(9, T('13:30'), 1, 1, 21010, 20)];
  const before = L.buildLedger({ fills, records: recs }).rows[0];
  // The stop was later trailed to 4 ticks from the entry and the order's bracket re-sent: a second record of the id is ignored.
  const file = path.join(tmpDir(), 'r.jsonl');
  const first = Object.values(recs)[0];
  IR.recordInitialRisk(file, first);
  IR.recordInitialRisk(file, { ...first, stopTicks: 4, riskPerContract: 2, risk: 2 });
  const after = L.buildLedger({ fills, records: IR.readInitialRisk(file) }).rows[0];
  assert.deepStrictEqual([before.R, after.R, after.risk], [1, 1, 20]);
});

test('no initial-risk record, no stop bracket or no tick value: INVALID with its net listed, in no metric, counted', () => {
  const recs = records([buy(1, T('13:00'), 1, 40), buy(2, T('14:00'), 1, 0)]);
  const fills = [
    fill(1, T('13:00'), 0, 1, 21000, null), fill(9, T('13:10'), 1, 1, 21010, 20),
    fill(2, T('14:00'), 0, 1, 21000, null), fill(9, T('14:10'), 1, 1, 21010, 20),
    fill(3, T('15:00'), 0, 1, 21000, null), fill(9, T('15:10'), 1, 1, 21010, 20),
    fill(8, T('16:00'), 1, 1, 21000, 5), // closes a position from before: opening unknown
  ];
  const { rows, invalid } = L.buildLedger({ fills, records: recs });
  assert.strictEqual(rows.length, 1);
  assert.deepStrictEqual(invalid.map(i => [i.reason.slice(0, 15), i.net]), [['no stop bracket', 20], ['no initial-risk', 20], ['opening fill un', 5]]);
  assert.strictEqual(L.metrics(rows).n, 1, 'metrics only on the valid trade');
  assert.match(L.ledgerText({ rows, invalid, open: [] }), /1 valid trades, 3 INVALID/);
});

test('costs: net is the P&L less fees and commissions; a cost the broker reports as null flags the trade and is not guessed', () => {
  const recs = records([buy(1, T('13:00'), 1, 40), buy(2, T('14:00'), 1, 40), buy(3, T('15:00'), 1, 40)]);
  const fills = [
    fill(1, T('13:00'), 0, 1, 21000, null, 0.5), fill(9, T('13:10'), 1, 1, 21010, 20, 0.5, { commissions: 0.25 }),
    fill(2, T('14:00'), 0, 1, 21000, null, 0.5), fill(9, T('14:10'), 1, 1, 21010, 20, null),
    fill(3, T('15:00'), 0, 1, 21000, null, 0.5), fill(9, T('15:10'), 1, 1, 21010, 20, 0.5, { commissions: null }),
  ];
  const { rows } = L.buildLedger({ fills, records: recs });
  assert.deepStrictEqual(rows.map(r => [r.pnl, r.costs, r.net, r.costMissing]), [[20, 1.25, 18.75, false], [20, 0.5, 19.5, true], [20, 1, 19, true]]);
  assert.strictEqual(L.metrics(rows).costMissing, 2);
  assert.strictEqual(rows[0].R, 0.9375);
  assert.strictEqual(rows[0].grossR, 1);
});

test('slippage is in the fills\' prices (and so the net); the entry\'s slip against its own limit is reported apart', () => {
  const recs = records([buy(1, T('13:00'), 1, 40, { type: 'limit', limitPrice: 21000 }), sell(2, T('14:00'), 1, 40, { type: 'limit', limitPrice: 21000 })]);
  const fills = [
    fill(1, T('13:00'), 0, 1, 21000.5, null), fill(9, T('13:10'), 1, 1, 21010, 19),
    fill(2, T('14:00'), 1, 1, 20999.75, null), fill(9, T('14:10'), 0, 1, 20990, 19.5),
  ];
  const { rows } = L.buildLedger({ fills, records: recs });
  assert.deepStrictEqual(rows.map(r => r.entrySlipTicks), [2, 1], 'a long filled above its limit, a short below: adverse, in ticks');
});

test('partial exits and a scale-in: one trade, R on the whole initial risk (each order\'s own stop)', () => {
  const recs = records([buy(1, T('13:00'), 1, 10), buy(2, T('13:05'), 1, 20)]);
  const fills = [
    fill(1, T('13:00'), 0, 1, 21000, null), fill(2, T('13:05'), 0, 1, 21001, null),
    fill(9, T('13:20'), 1, 1, 21003, 6), fill(9, T('13:30'), 1, 1, 20999, -4),
  ];
  const { rows } = L.buildLedger({ fills, records: recs });
  assert.deepStrictEqual([rows.length, rows[0].size, rows[0].orders, rows[0].risk, rows[0].net, rows[0].R], [1, 2, 2, 15, 2, 0.1333]);
});

test('an order filled in several fills carries its risk per contract on each', () => {
  const recs = records([buy(1, T('13:00'), 3, 10)]);
  const fills = [fill(1, T('13:00'), 0, 1, 21000, null), fill(1, T('13:00'), 0, 2, 21000, null), fill(9, T('13:10'), 1, 3, 21001, 6)];
  assert.deepStrictEqual(L.buildLedger({ fills, records: recs }).rows.map(r => [r.size, r.risk, r.R]), [[3, 15, 0.4]]);
});

test('a fill through flat closes the trade and opens the next one, its cost split by size; a trade still open is listed, not a row', () => {
  const recs = records([buy(1, T('13:00'), 1, 40), sell(2, T('13:10'), 2, 40)]);
  const fills = [fill(1, T('13:00'), 0, 1, 21000, null, 1), fill(2, T('13:10'), 1, 2, 21010, 20, 2)];
  const { rows, open } = L.buildLedger({ fills, records: recs });
  assert.deepStrictEqual([rows.length, rows[0].costs, rows[0].net], [1, 2, 18]);
  assert.deepStrictEqual(open.map(o => [o.side, o.size]), [['short', 1]]);
});

test('voided fills are ignored; an unreadable fill stops the ledger (never a guess)', () => {
  const recs = records([buy(1, T('13:00'), 1, 40)]);
  const fills = [fill(1, T('13:00'), 0, 1, 21000, null), fill(7, T('13:01'), 0, 5, 1, null, 0, { voided: true }), fill(9, T('13:10'), 1, 1, 21010, 20)];
  assert.strictEqual(L.buildLedger({ fills, records: recs }).rows.length, 1);
  assert.throws(() => L.buildLedger({ fills: [{ ...fills[0], size: 0 }], records: recs }), /can't read/);
});

test('metrics: win rate, average win and loss R, expectancy, profit factor on net dollars, max drawdown in R and dollars', () => {
  const row = (R, net, exit) => ({ R, net, exitAt: exit, costMissing: false });
  const m = L.metrics([row(2, 40, 1), row(-1, -20, 2), row(-1, -20, 3), row(0.5, 10, 4)]);
  assert.deepStrictEqual(
    [m.n, m.wins, m.losses, m.winRate, m.avgWinR, m.avgLossR, m.expectancyR, m.netR, m.net, m.profitFactor, m.maxDrawdownR, m.maxDrawdown],
    [4, 2, 2, 0.5, 1.25, -1, 0.125, 0.5, 10, 1.25, 2, 40],
  );
  assert.strictEqual(L.metrics([]), null);
});

test('profit factor with no loss is null, never Infinity; no win leaves the average win null', () => {
  const m = L.metrics([{ R: 1, net: 20, costMissing: false }, { R: 2, net: 40, costMissing: false }]);
  assert.deepStrictEqual([m.profitFactor, m.avgLossR, m.maxDrawdownR, m.maxDrawdown], [null, null, 0, 0]);
  const l = L.metrics([{ R: -1, net: -20, costMissing: false }]);
  assert.deepStrictEqual([l.profitFactor, l.avgWinR, l.winRate], [0, null, 0]);
});

test('by setup, side and market condition (a label per trading day; unlabeled when none)', () => {
  const recs = records([buy(1, T('13:00'), 1, 40), sell(2, T('13:30'), 1, 40), buy(3, T('13:00', '2026-10-08'), 1, 40)]);
  const fills = [
    fill(1, T('13:00'), 0, 1, 21000, null), fill(9, T('13:10'), 1, 1, 21010, 20),
    fill(2, T('13:30'), 1, 1, 21000, null), fill(9, T('13:40'), 0, 1, 21010, -20),
    fill(3, T('13:00', '2026-10-08'), 0, 1, 21000, null), fill(9, T('13:10', '2026-10-08'), 1, 1, 21010, 20),
  ];
  const { rows } = L.buildLedger({ fills, records: recs, labels: { '2026-10-07': 'trend' } });
  assert.deepStrictEqual(Object.keys(L.groupMetrics(rows, 'condition')).sort(), ['trend', 'unlabeled']);
  assert.deepStrictEqual(Object.entries(L.groupMetrics(rows, 'setup')).map(([k, m]) => [k, m.n]), [['orb', 2], ['fx_break', 1]]);
  assert.deepStrictEqual(Object.entries(L.groupMetrics(rows, 'side')).map(([k, m]) => [k, m.n]), [['long', 2], ['short', 1]]);
});

test('fillsOfRun: a run\'s fills once each, in time order', () => {
  const a = fill(1, T('13:10'), 1, 1, 1, 1); const b = fill(2, T('13:00'), 0, 1, 1, null);
  assert.deepStrictEqual(L.fillsOfRun({ '2026-10-07': [{ trades: [a] }, { trades: [a, b] }, { trades: { error: 'x' } }, {}] }).map(f => f.id), [b.id, a.id]);
});

test('golden: the fixed fixture set prints exactly the recorded report', () => {
  const args = ['--fills', path.join(FX, 'fills.json'), '--risk', path.join(FX, 'initial-risk.jsonl'), '--labels', path.join(FX, 'labels.json'), '--rows'];
  assert.strictEqual(`${cli.main(args)}\n`, fs.readFileSync(path.join(FX, 'expected.txt'), 'utf8'));
});

test('the CLI: needs one fills source; a home picks its initial-risk file; --json writes the ledger', () => {
  assert.throws(() => cli.main([]), /exactly one of/);
  assert.throws(() => cli.main(['--fills']), /give its value/);
  assert.throws(() => cli.main(['--bogus']), /unknown argument/);
  const home = tmpDir();
  fs.copyFileSync(path.join(FX, 'initial-risk.jsonl'), path.join(home, 'initial-risk.jsonl'));
  const out = path.join(home, 'out.json');
  const text = cli.main(['--fills', path.join(FX, 'fills.json'), '--home', home, '--json', out]);
  assert.match(text, /^4 valid trades, 1 INVALID/);
  assert.strictEqual(JSON.parse(fs.readFileSync(out, 'utf8')).rows.length, 4);
  // No record file at all: every trade INVALID, none estimated.
  assert.match(cli.main(['--fills', path.join(FX, 'fills.json'), '--home', tmpDir()]), /^0 valid trades, 5 INVALID/);
});

test('report only: no gate, sizing, exit, screen or prompt module imports the ledger (the report CLI and the lesson judge\'s loader do)', () => {
  const importers = [];
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.js') && /require\(\s*['"][^'"]*\br-ledger['"]\s*\)/.test(fs.readFileSync(p, 'utf8'))) importers.push(path.relative(ROOT, p));
  });
  walk(path.join(ROOT, 'scripts'));
  // The lesson judge's run-pair loader (learning/run-pair.js) builds its day nets and rows from the ledger: a report's input
  // (the judge is a report for the loop and a person: nothing that trades reads it).
  assert.deepStrictEqual(importers, ['scripts/lib/learning/run-pair.js', 'scripts/r-ledger.js']);
});

test('a cost missing on the opening fill flags the trade too', () => {
  const recs = records([buy(1, T('13:00'), 1, 40)]);
  const { rows } = L.buildLedger({ fills: [fill(1, T('13:00'), 0, 1, 21000, null, null), fill(9, T('13:10'), 1, 1, 21010, 20, 0.5)], records: recs });
  assert.deepStrictEqual([rows[0].costMissing, rows[0].net], [true, 19.5]);
});

test('a scale-in whose second order has no record is INVALID (every opening order needs one)', () => {
  const recs = records([buy(1, T('13:00'), 1, 10)]);
  const fills = [fill(1, T('13:00'), 0, 1, 21000, null), fill(2, T('13:05'), 0, 1, 21001, null), fill(9, T('13:20'), 1, 2, 21003, 6)];
  const { rows, invalid } = L.buildLedger({ fills, records: recs });
  assert.deepStrictEqual([rows.length, invalid.length, /no initial-risk/.test(invalid[0].reason)], [0, 1, true]);
});

test('an order id reused on another trading day does not match the first day\'s record', () => {
  const recs = records([buy(1, T('13:00'), 1, 40)]);
  const fills = [fill(1, T('13:00', '2026-10-08'), 0, 1, 21000, null), fill(9, T('13:10', '2026-10-08'), 1, 1, 21010, 20)];
  assert.deepStrictEqual([L.buildLedger({ fills, records: recs }).rows.length, L.buildLedger({ fills, records: recs }).invalid.length], [0, 1]);
});

test('the trading day, not the calendar day: a fill after 18:00 ET belongs to the next day for its label', () => {
  const at = '2026-10-07T23:30:00Z'; // 19:30 ET
  const recs = records([buy(1, at, 1, 40)]);
  const fills = [fill(1, at, 0, 1, 21000, null), fill(9, '2026-10-07T23:40:00Z', 1, 1, 21010, 20)];
  const { rows } = L.buildLedger({ fills, records: recs, labels: { '2026-10-08': 'next', '2026-10-07': 'calendar' } });
  assert.deepStrictEqual([rows[0].day, rows[0].condition], ['2026-10-08', 'next']);
});

test('a flipped trade closed later: its opening part carries its share of the flipping fill\'s cost', () => {
  const recs = records([buy(1, T('13:00'), 1, 40), sell(2, T('13:10'), 2, 40), buy(3, T('13:20'), 1, 40)]);
  const fills = [fill(1, T('13:00'), 0, 1, 21000, null, 1), fill(2, T('13:10'), 1, 2, 21010, 20, 2), fill(3, T('13:20'), 0, 1, 21005, 5, 1)];
  const { rows, open } = L.buildLedger({ fills, records: recs });
  assert.deepStrictEqual([open.length, rows.map(r => [r.side, r.costs, r.net])], [0, [['long', 2, 18], ['short', 2, 3]]]);
});

test('drawdown runs in exit order across contracts, not entry order', () => {
  const recs = records([buy(1, T('13:00'), 1, 40), buy(2, T('13:10'), 1, 40), buy(3, T('13:35'), 1, 40)]);
  const mes = { contractId: 'MES' };
  const fills = [
    fill(1, T('13:00'), 0, 1, 21000, null), fill(2, T('13:10'), 0, 1, 5000, null, 0, mes),
    fill(9, T('13:20'), 1, 1, 4990, -20, 0, mes), fill(9, T('13:30'), 1, 1, 21030, 30),
    fill(3, T('13:35'), 0, 1, 21000, null), fill(9, T('13:45'), 1, 1, 20975, -25),
  ];
  const { rows } = L.buildLedger({ fills, records: recs });
  assert.deepStrictEqual(rows.map(r => r.net), [-20, 30, -25]);
  assert.deepStrictEqual([L.metrics(rows).maxDrawdown], [25]);
});

test('a scratch (R 0) is neither a win nor a loss', () => {
  const m = L.metrics([{ R: 0, net: 0, costMissing: false }, { R: 1, net: 20, costMissing: false }]);
  assert.deepStrictEqual([m.wins, m.losses], [1, 0]);
});

test('--run: the default risk file is the run\'s own harness home (<home>/replay/<id> -> <home>)', () => {
  const home = tmpDir();
  const run = path.join(home, 'replay', 'r1');
  fs.mkdirSync(run, { recursive: true });
  fs.writeFileSync(path.join(run, 'manifest.json'), '{}');
  fs.writeFileSync(path.join(run, '2026-10-07.jsonl'), `${JSON.stringify({ t: '13:00', trades: JSON.parse(fs.readFileSync(path.join(FX, 'fills.json'), 'utf8')) })}\n`);
  fs.copyFileSync(path.join(FX, 'initial-risk.jsonl'), path.join(home, 'initial-risk.jsonl'));
  assert.match(cli.main(['--run', run], { FTH_HOME: tmpDir() }), /^4 valid trades, 1 INVALID/);
});
