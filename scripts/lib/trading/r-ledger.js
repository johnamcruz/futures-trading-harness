'use strict';

/**
 * The R ledger: one row per round trip, its R on the INITIAL risk recorded when the entry was placed
 * (initial-risk.js), never on a stop as it was moved. Pure: fills and records in, rows and metrics out. Report only:
 * no gate, sizing, exit, screen or prompt reads it (a test keeps the decision modules from importing it).
 *
 *   fillsOfRun(days)                   a replay run's fills (readRun(runDir).days: each line's `trades`), once each, in time order
 *   buildLedger({ fills, records, labels })
 *       { rows, invalid, open }
 *       fills: the broker's search_trades fills (voided ones are ignored); records: readInitialRisk's; labels: a map from
 *       trading day to a market-condition label (a hindsight label is fine: the ledger decides nothing).
 *       rows (valid, closed): { entryAt, exitAt, day, contractId, side, size, setup, condition, orders, stopTicks,
 *         riskPerContract, risk (initial $, summed over the opening fills), plannedR (target ticks over stop ticks, when
 *         a target bracket was sent), pnl, costs (fees + commissions), net, costMissing, R (net / risk), grossR,
 *         entrySlipTicks (fill vs the order's own planned price, adverse positive; null for a market order) }
 *       invalid: closed round trips with no usable initial risk: { entryAt, exitAt, side, size, net, reason }; never
 *         estimated, never in a metric. open: round trips still open.
 *       Net is the broker's P&L less its fees and commissions; slippage is already in the fills' prices (and so in the
 *       P&L), reported apart only as entrySlipTicks. A cost the broker reports as null is not guessed: the row says
 *       costMissing and its net is without it. A scale-in adds its own order's risk; a partial exit leaves the trip
 *       open until flat, the R on the whole initial risk; a fill through flat closes the trip and opens the next.
 *   metrics(rows)                      { n, wins, losses, winRate, avgWinR, avgLossR, expectancyR, netR, net, profitFactor,
 *                                      maxDrawdownR, maxDrawdown, costMissing }, or null with no rows. profitFactor is on
 *                                      net dollars (null with no loss, never Infinity); drawdowns are the largest fall of
 *                                      the running total from its peak, in exit order, in R and in dollars.
 *   groupMetrics(rows, key)            metrics by row[key] (side, setup, condition)
 *   ledgerText(ledger)                 the report lines
 */

const { riskKey } = require('./initial-risk');
const { tradingDayKey } = require('./clock');
const { riskStats } = require('../train/risk-stats');
const { round4 } = require('../prop/stats');

const sum = xs => xs.reduce((a, b) => a + b, 0);
const costOf = v => (v === null || v === undefined ? null : Number(v));
const UNLABELED = 'unlabeled';

function fillsOfRun(days) {
  const seen = new Set();
  const out = [];
  for (const lines of Object.values(days || {})) {
    for (const line of lines) {
      for (const f of Array.isArray(line && line.trades) ? line.trades : []) {
        const key = f && f.id !== undefined ? String(f.id) : null;
        if (key !== null && seen.has(key)) continue;
        if (key !== null) seen.add(key);
        out.push(f);
      }
    }
  }
  return out.sort((a, b) => Date.parse(a.creationTimestamp) - Date.parse(b.creationTimestamp));
}

function readFill(f) {
  const ms = Date.parse(f && f.creationTimestamp);
  const size = Number(f && f.size);
  if (!Number.isFinite(ms) || !(f.side === 0 || f.side === 1) || !(Number.isInteger(size) && size > 0) || !Number.isFinite(Number(f.price))) {
    throw new Error(`a fill the ledger can't read (${JSON.stringify(f)})`);
  }
  const pnl = f.profitAndLoss === null || f.profitAndLoss === undefined ? 0 : Number(f.profitAndLoss);
  if (!Number.isFinite(pnl)) throw new Error(`a fill with an unreadable P&L (${JSON.stringify(f)})`);
  const fees = costOf(f.fees);
  const commissions = costOf(f.commissions); // absent: the broker has none apart; null: unknown
  const missing = fees === null || (f.commissions !== undefined && commissions === null) || !Number.isFinite(fees ?? 0) || !Number.isFinite(commissions ?? 0);
  return { closing: f.profitAndLoss !== null && f.profitAndLoss !== undefined, ms, id: f.id, orderId: f.orderId, contractId: f.contractId, sign: f.side === 0 ? 1 : -1, size, price: Number(f.price), pnl, cost: (fees || 0) + (commissions || 0), missing };
}

/** The round trips of the fills, per contract, with the fills they opened and closed on. */
function roundTrips(fills) {
  const list = fills.filter(f => !(f && f.voided)).map(readFill).sort((a, b) => a.ms - b.ms || Number(a.id) - Number(b.id));
  const book = new Map();
  const trips = [];
  for (const f of list) {
    let left = f.size;
    while (left > 0) {
      let t = book.get(f.contractId);
      const part = left / f.size; // a fill's cost is split by size when it runs through flat; its P&L is the closing part's
      if (!t && f.closing && left === f.size) {
        // A closing fill with nothing open: a position from before the fills; its opening is unknown.
        trips.push({ contractId: f.contractId, sign: -f.sign, opens: [], closes: [f], pnl: f.pnl, cost: f.cost, missing: f.missing, entryMs: f.ms, exitMs: f.ms });
        left = 0;
        continue;
      }
      if (!t) {
        t = { contractId: f.contractId, sign: f.sign, net: 0, opens: [], closes: [], pnl: 0, cost: 0, missing: false, entryMs: f.ms, exitMs: null };
        book.set(f.contractId, t);
      }
      if (t.sign === f.sign) {
        t.opens.push({ ...f, size: left });
        t.net += left;
        t.cost += f.cost * part;
        t.missing = t.missing || f.missing;
        left = 0;
        continue;
      }
      const closed = Math.min(t.net, left);
      t.closes.push({ ...f, size: closed });
      t.net -= closed;
      t.pnl += f.pnl;
      t.cost += f.cost * (closed / f.size);
      t.missing = t.missing || f.missing;
      left -= closed;
      if (t.net === 0) {
        t.exitMs = f.ms;
        trips.push(t);
        book.delete(f.contractId);
      }
    }
  }
  return { trips: trips.sort((a, b) => a.exitMs - b.exitMs || a.entryMs - b.entryMs), open: [...book.values()] };
}

const when = ms => new Date(ms).toISOString();

function rowOf(t, records, labels) {
  const base = { entryAt: when(t.entryMs), exitAt: when(t.exitMs), side: t.sign > 0 ? 'long' : 'short', size: sum((t.opens.length ? t.opens : t.closes).map(o => o.size)) };
  const net = t.pnl - t.cost;
  const bad = reason => ({ valid: false, invalid: { ...base, net, reason } });
  if (!t.opens.length) return bad('opening fill unknown (a position from before)');
  const recs = t.opens.map(o => records[riskKey(o.orderId, o.ms)] || null);
  if (recs.some(r => !r)) return bad('no initial-risk record for the entry order');
  const why = recs.find(r => r.invalid);
  if (why) return bad(why.invalid);
  const risk = sum(t.opens.map((o, i) => o.size * recs[i].riskPerContract));
  const first = recs[0];
  const slip = first.plannedEntry !== null && first.plannedEntry !== undefined && first.tickSize ? (t.sign * (t.opens[0].price - first.plannedEntry)) / first.tickSize : null;
  const day = tradingDayKey(new Date(t.entryMs));
  return {
    valid: true,
    row: {
      ...base, day, contractId: t.contractId, setup: first.setup || 'unknown', condition: (labels && labels[day]) || UNLABELED, orders: new Set(t.opens.map(o => o.orderId)).size,
      stopTicks: first.stopTicks, riskPerContract: first.riskPerContract, risk, plannedR: first.targetTicks ? round4(first.targetTicks / first.stopTicks) : null,
      pnl: round4(t.pnl), costs: round4(t.cost), net: round4(net), costMissing: t.missing, R: round4(net / risk), grossR: round4(t.pnl / risk), entrySlipTicks: slip === null ? null : round4(slip),
    },
  };
}

function buildLedger({ fills, records = {}, labels = {} }) {
  const { trips, open } = roundTrips(Array.isArray(fills) ? fills : []);
  const rows = [];
  const invalid = [];
  for (const t of trips) {
    const r = rowOf(t, records, labels);
    if (r.valid) rows.push(r.row); else invalid.push(r.invalid);
  }
  return { rows, invalid, open: open.map(t => ({ entryAt: when(t.entryMs), side: t.sign > 0 ? 'long' : 'short', size: t.net, contractId: t.contractId })) };
}

function metrics(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const s = riskStats(rows.map(r => r.R));
  const grossWin = sum(rows.filter(r => r.net > 0).map(r => r.net));
  const grossLoss = -sum(rows.filter(r => r.net < 0).map(r => r.net));
  let cum = 0;
  let peak = 0;
  let dd = 0;
  for (const r of rows) {
    cum += r.net;
    peak = Math.max(peak, cum);
    dd = Math.max(dd, peak - cum);
  }
  return {
    n: rows.length, wins: rows.filter(r => r.R > 0).length, losses: rows.filter(r => r.R < 0).length, winRate: s.winRate,
    avgWinR: s.avgWin, avgLossR: s.avgLoss, expectancyR: s.expectancy, netR: round4(sum(rows.map(r => r.R))), net: round4(sum(rows.map(r => r.net))),
    profitFactor: grossLoss > 0 ? round4(grossWin / grossLoss) : null, maxDrawdownR: s.maxDrawdownR, maxDrawdown: round4(dd),
    costMissing: rows.filter(r => r.costMissing).length,
  };
}

function groupMetrics(rows, key) {
  const groups = new Map();
  for (const r of rows) groups.set(r[key], [...(groups.get(r[key]) || []), r]);
  return Object.fromEntries([...groups].sort((a, b) => b[1].length - a[1].length || String(a[0]).localeCompare(String(b[0]))).map(([k, v]) => [k, metrics(v)]));
}

const na = x => (x === null || x === undefined ? 'n/a' : String(x));
const nR = x => (x === null || x === undefined ? 'n/a' : `${x}R`);
const usd = x => `${x < 0 ? '-' : ''}$${Math.abs(x)}`;
const metricsLine = m => `n ${m.n}, win rate ${na(m.winRate)}, avg win ${nR(m.avgWinR)}, avg loss ${nR(m.avgLossR)}, expectancy ${nR(m.expectancyR)}, net ${nR(m.netR)} ${usd(m.net)}, `
  + `profit factor ${na(m.profitFactor)}, max drawdown ${nR(m.maxDrawdownR)} ${usd(m.maxDrawdown)}${m.costMissing ? `, ${m.costMissing} with a cost missing (net without it)` : ''}`;

function ledgerText({ rows, invalid, open }) {
  const lines = [`${rows.length} valid trades, ${invalid.length} INVALID (no initial risk recorded: listed, never estimated, in no metric), ${open.length} still open`];
  const all = metrics(rows);
  lines.push(all ? `ALL ${metricsLine(all)}` : 'ALL n/a (no valid trade)');
  for (const [key, label] of [['side', 'SIDE'], ['setup', 'SETUP'], ['condition', 'CONDITION']]) {
    for (const [k, m] of Object.entries(groupMetrics(rows, key))) lines.push(`${label} ${k}: ${metricsLine(m)}`);
  }
  for (const i of invalid) lines.push(`INVALID ${i.entryAt} ${i.side} ${i.size}: ${i.reason} (net ${usd(round4(i.net))})`);
  return lines.join('\n');
}

module.exports = { fillsOfRun, buildLedger, metrics, groupMetrics, ledgerText };
