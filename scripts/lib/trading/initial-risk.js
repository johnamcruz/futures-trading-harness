'use strict';

/**
 * The initial risk of every entry, recorded once at order placement: the one place the R ledger (r-ledger.js) reads
 * its denominator from. The gateway writes it right after the broker accepts an entry (order-tracker.js
 * recordEntryOrder), live and replay alike (both trade through the gateway), as one line of
 * <FTH_HOME>/initial-risk.jsonl, append-only and never rewritten: the first line for an order id is the record, a
 * second is ignored. An order id a replay broker reuses on another day is another order, so a record is keyed by its
 * trading day and id (riskKey), as the journal's reviews are (journal.js orderKey). Nothing here reads a stop order, so moving a stop (a trail, a move to break-even, a plan stop)
 * can't change it. The file is not capped (the runner's entry-orders.json is, for its own use).
 *
 *   initialRiskRecord(args, { orderId, at, spec, root })  the record for one entry order:
 *       { orderId, at, contractId, root, side, setup, size, entryType, plannedEntry, stopTicks, targetTicks,
 *         tickSize, tickValue, riskPerContract, risk, invalid }
 *       stopTicks: the stop bracket's ticks from the fill; riskPerContract = stopTicks x tickValue (USD); risk =
 *       riskPerContract x size (the order's size; the ledger uses the filled size). plannedEntry: the order's own
 *       limit or stop price, else null (a market order has none). `invalid`: why the risk is not known (no stop
 *       bracket, no size, no tick value), else null; then riskPerContract and risk are null. Never estimated.
 *   recordInitialRisk(file, rec)       append the record unless that order id is already in the file; true when written
 *   riskKey(orderId, ms)               "<trading day>|<order id>", the key of a record (ms: when it was sent) and of a fill (its time)
 *   readInitialRisk(file)              the file's records by riskKey (the first of each); a missing file is {}
 */

const fs = require('fs');
const path = require('path');
const { tradingDayKey } = require('./clock');

const posNum = x => (Number(x) > 0 && Number.isFinite(Number(x)) ? Number(x) : null);
const MARKET = 'market';

const riskKey = (orderId, ms) => `${Number.isFinite(ms) ? tradingDayKey(new Date(ms)) : '?'}|${orderId}`;

function initialRiskRecord(args, { orderId, at, spec = null, root = null }) {
  const a = args || {};
  const stopTicks = a.stopLossBracket ? posNum(a.stopLossBracket.ticks) : null;
  const targetTicks = a.takeProfitBracket ? posNum(a.takeProfitBracket.ticks) : null;
  const size = posNum(a.size);
  const tickValue = spec ? posNum(spec.tickValue) : null;
  const entryType = a.type === undefined || a.type === null ? null : String(a.type).toLowerCase();
  const planned = entryType === MARKET ? null : posNum(a.limitPrice) ?? posNum(a.stopPrice);
  const invalid = stopTicks === null ? 'no stop bracket (initial stop unknown)' : size === null ? 'no order size' : tickValue === null ? 'no tick value for the contract' : null;
  const riskPerContract = invalid ? null : stopTicks * tickValue;
  return {
    orderId, at: new Date(at).toISOString(), contractId: a.contractId ?? null, root, side: String(a.side || '').toLowerCase() || null,
    setup: (/^\s*setup:([a-z0-9][a-z0-9_-]*)/i.exec(String(a.rationale || '')) || [])[1] || null,
    size, entryType, plannedEntry: planned, stopTicks, targetTicks,
    tickSize: spec ? posNum(spec.tickSize) : null, tickValue, riskPerContract, risk: invalid ? null : riskPerContract * size, invalid,
  };
}

function readInitialRisk(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (err) { if (err.code === 'ENOENT') return {}; throw err; }
  const out = {};
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let rec;
    try { rec = JSON.parse(line); } catch (_err) { continue; } // a torn last line
    if (!rec || rec.orderId === undefined || rec.orderId === null) continue;
    const key = riskKey(rec.orderId, Date.parse(rec.at));
    if (!(key in out)) out[key] = rec;
  }
  return out;
}

function recordInitialRisk(file, rec) {
  if (riskKey(rec.orderId, Date.parse(rec.at)) in readInitialRisk(file)) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // A torn last line (no newline) would swallow this record: end it first.
  let torn = false;
  try {
    const text = fs.readFileSync(file, 'utf8');
    torn = text.length > 0 && !text.endsWith('\n');
  } catch (_err) { /* no file yet */ }
  fs.appendFileSync(file, `${torn ? '\n' : ''}${JSON.stringify(rec)}\n`);
  return true;
}

module.exports = { riskKey, initialRiskRecord, recordInitialRisk, readInitialRisk };
