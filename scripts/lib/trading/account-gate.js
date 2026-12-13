'use strict';

/**
 * Account-aware order checks, run by the MCP gateway, which can ask the broker MCP server
 * for the live account state. These checks don't trust the model's labels
 * or its self-graded reviews:
 *
 * - `[exit]` / `[protect]` orders must actually reduce the open position:
 *   opposite side, size within the position, and resting protective orders
 *   (stops, limits) never stacking beyond it.
 * - Entries are refused while a position in the contract is open (no adds,
 *   no flips disguised as entries), or while orders are working in it.
 * - A protective stop may only be moved closer to the market, never away.
 * - No separate `[protect]` order beside the position's working stops (bracket-rule.js): modify the bracket instead.
 * - Loss streak and daily loss count come from real closing fills
 *   (profitAndLoss), not from journal tags.
 */

const { contractRoot: rootOf } = require('./journal');
const { familyRoot } = require('./contracts');
const { positionSize, signedSize } = require('./positions');

// Micros and minis of one index count as one root here (MNQ and NQ): an MNQ
// entry waits while an NQ position is open, and the other way around.
const contractRoot = id => familyRoot(rootOf(id));
const { isRiskReducing } = require('./order-gate');
const { protectRefusal, restingExitRefusal } = require('./bracket-rule');
const { coveredSize, isStopLeg, isTargetLeg } = require('./bracket-legs');
const { stopHeld, evidenceCover } = require('./fill-evidence');
const { tradingDayStart } = require('./clock');
const { normalizeBars } = require('./indicators');
const { classifyRegime, regimeFits } = require('./regime');
const { PENDING_ORDER_TTL_MS } = require('./gate-timing');

const POSITION_SIGN = { 1: 1, 2: -1 };
// On a call the gateway names (mcp-gateway.js canonicalArgs): () => a naming function from one read of the contract
// cache, taken after the account reads (which may look the front month up). NAMES: that function once applied
// (accountFacts), for the ledger.
const RENAME = Symbol.for('fth.gate.rename');
const NAMES = Symbol.for('fth.gate.names');
// The call's contract by its month (ROOT:YYYY-MM), set with NAMES: what its ledger entry and order record keep.
const MONTH = Symbol.for('fth.gate.month');
// Equity index families (by their micro root): one direction-correlated bet.
const EQUITY_INDEX = new Set(['MNQ', 'MES', 'MYM', 'M2K']);
const STOP_TYPES = new Set([3, 4, 5]); // stop_limit, stop, trailing_stop
const LIMIT_TYPES = new Set([1, 6, 7]); // limit, join_bid, join_ask (all rest in the book)
const ORDER_TYPE_IDS = { limit: 1, market: 2, stop: 4, trailing_stop: 5, join_bid: 6, join_ask: 7 };
const SIDE_SIGN = { buy: 1, sell: -1 };

/** Parse a tools/call result whose first text content is JSON. Throws on error results. */
function parseToolJson(result, tool) {
  if (!result || result.isError) {
    const text = result && result.content && result.content[0] ? result.content[0].text : 'no result';
    throw new Error(`${tool} failed: ${String(text).slice(0, 200)}`);
  }
  const text = result.content && result.content[0] && result.content[0].text;
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${tool} returned non-JSON content`, { cause: err });
  }
}

/** Net position across every contract month of the same root (MNQ.Z26 and MNQ.H27 both count). */
function netPosition(positions, contractId) {
  const root = contractRoot(contractId);
  return positions
    .filter(p => contractRoot(p.contractId) === root)
    .reduce((n, p) => n + signedSize(p), 0);
}

/** Net position in exactly this contract month. */
function contractNet(positions, contractId) {
  return positions
    .filter(p => p.contractId === contractId)
    .reduce((n, p) => n + signedSize(p), 0);
}

/** Open positions in any month of the contract's root (a long and a short in two months don't make it flat). */
function openPositions(positions, contractId) {
  const root = contractRoot(contractId);
  return positions.filter(p => contractRoot(p.contractId) === root && positionSize(p) > 0);
}

/**
 * Market orders the gateway let through recently that the account may not
 * show yet. Each ledger entry is { contractId, sign, size, netBefore, at,
 * sentAt? } and lives for ttlMs from `at`. Together, the live entries for a
 * root project the net the account will show once all of them fill: the net
 * before the earliest-sent one plus every entry's change (sentAt orders them:
 * an order settled late from the broker's list was still sent first).
 * Returns { projected, pending }, where pending is true while the observed
 * net hasn't reached the projection.
 */
const hasBracket = b => b !== undefined && b !== null && !(typeof b === 'object' && Object.keys(b).length === 0);

function pendingState(ledger, contractId, observed, now, ttlMs = PENDING_ORDER_TTL_MS, { exact = false, resting = new Set() } = {}) {
  const root = contractRoot(contractId);
  const live = (ledger || [])
    .filter(e => (exact ? e.contractId === contractId : contractRoot(e.contractId) === root) && now.getTime() - e.at < ttlMs)
    // An order still resting hasn't changed the position (working-orders and restingSize count it).
    .filter(e => !(e.orderId && resting.has(String(e.orderId))))
    .sort((a, b) => (a.sentAt ?? a.at) - (b.sentAt ?? b.at));
  if (live.length === 0) return { projected: observed, pending: false };
  const anchor = exact ? live[0].netBefore : (live[0].rootNetBefore ?? live[0].netBefore);
  const projected = anchor + live.reduce((n, e) => n + e.sign * e.size, 0);
  return { projected, pending: projected !== observed };
}

/** Net change still expected from recent market orders (projected minus observed). */
function pendingNet(ledger, contractId, observed, now, ttlMs = PENDING_ORDER_TTL_MS) {
  return pendingState(ledger, contractId, observed, now, ttlMs).projected - observed;
}

/** Closing fills of the trading day in time order: [{ pnl, ts }]. */
function closingFills(trades) {
  return (trades || [])
    .filter(t => t && t.profitAndLoss !== null && t.profitAndLoss !== undefined && !t.voided)
    .map(t => ({ pnl: Number(t.profitAndLoss), ts: Date.parse(t.creationTimestamp) }))
    .filter(f => Number.isFinite(f.pnl))
    .sort((a, b) => a.ts - b.ts);
}

/**
 * The day's losing closes and losing streak from its fills, on top of `carried` (prop-state.js carriedLossState: what a
 * running attempt carried into the day from before its first snapshot; null: none). Carried counts only ever add.
 */
function fillLossState(trades, carried = null) {
  const n = x => (Number.isInteger(x) && x > 0 ? x : 0);
  let streak = carried ? n(carried.streak) : 0;
  let losses = carried ? n(carried.losses) : 0;
  let lastLossTs = carried && Number.isFinite(carried.lastLossMs) ? carried.lastLossMs : null;
  for (const f of closingFills(trades)) {
    if (f.pnl < 0) {
      streak += 1;
      losses += 1;
      lastLossTs = f.ts;
    } else if (f.pnl > 0) {
      streak = 0;
    }
  }
  return { streak, losses, lastLossTs };
}

/**
 * Why the snapshot an entry is sized from misses a closing fill, or null: `snapshotAt` (ms) missing, or a closing fill
 * (profitAndLoss set, not voided) at or after it or with an unreadable time. Fails closed.
 * The clocks: `snapshotAt` is the harness clock's (the runner's snapshot), a fill's creationTimestamp the broker's; they
 * are compared as they are. A broker clock ahead only refuses more (a fill before the snapshot reads as after it); one
 * behind by N s lets a close in the N s after the snapshot read as before it, so its loss is missed until the next
 * snapshot (one position at a time: that position's closing fill). In replay both are the replay clock.
 */
function fillSinceSnapshot(trades, snapshotAt) {
  if (!Number.isFinite(snapshotAt)) return 'its time is unknown';
  const closes = (Array.isArray(trades) ? trades : []).filter(t => t && t.profitAndLoss !== null && t.profitAndLoss !== undefined && !t.voided);
  const late = closes.filter(t => !(Date.parse(t.creationTimestamp) < snapshotAt));
  if (!late.length) return null;
  return `a position closed at or after it (${late.map(t => (Number.isFinite(Date.parse(t.creationTimestamp)) ? t.creationTimestamp : 'an unreadable time')).join(', ')})`;
}

/** Size of resting orders of `types` on this side, in exactly this contract month. */
function restingSize(orders, contractId, sideSign, types) {
  return orders
    .filter(o => o.contractId === contractId && types.has(Number(o.type)))
    .filter(o => (Number(o.side) === 0 ? 1 : -1) === sideSign)
    .reduce((n, o) => n + Number(o.size || 0), 0);
}

/**
 * Returns violations [{check, message}] for a place_order given live facts
 * { positions, orders, trades } from the broker MCP server.
 */
function evaluateAccount({ input = {}, positions, orders, trades, now = new Date(), config, ledger: given = [], propAttempt = null, carried = null, snapshotAt = undefined }) {
  const ledger = ledgerNamed(input, given);
  // Missing or malformed account data must block, never read as "flat". The fills count losses for entries only:
  // an [exit] / [protect] never reads them (accountFacts doesn't fetch them), so a fault there never holds one.
  const reads = isRiskReducing(input.rationale) ? { positions, orders } : { positions, orders, trades };
  for (const [name, v] of Object.entries(reads)) {
    if (!Array.isArray(v)) throw new Error(`${name} from the server is not a list`);
  }
  // A position of unknown size is no flat account: the check refuses (fail closed). An entry reads every
  // position (correlation, prop rules); an [exit] / [protect] only its own root's, so a bad row elsewhere
  // never stops a position from getting its stop.
  const ownRoot = contractRoot(input.contractId);
  for (const p of positions) if (!isRiskReducing(input.rationale) || contractRoot(p.contractId) === ownRoot) signedSize(p);
  const skip = (config && config.skipChecks) || new Set();
  const violations = [];
  const add = (check, message) => {
    if (message && !skip.has(check)) violations.push({ check, message });
  };

  const sideSign = SIDE_SIGN[String(input.side || '').toLowerCase()];
  const size = Number(input.size);
  const root = contractRoot(input.contractId);
  const resting = new Set((orders || []).map(o => String(o.id)));
  // A refused config file (config.configCritical, tunables.js): no new entry, never skippable; exits are judged below.
  if (config && config.configCritical && !isRiskReducing(input.rationale)) {
    violations.push({ check: 'config-critical', message: `${config.configCritical} Exits, protective stops, cancels and close_position still go.` });
  }

  if (isRiskReducing(input.rationale)) {
    // Bracket legs on an exit or a stop would rest on a flat account and
    // could open a position no gate checked.
    if (hasBracket(input.stopLossBracket) || hasBracket(input.takeProfitBracket)) {
      add('exposure', '[exit]/[protect] orders take no stopLossBracket/takeProfitBracket: their legs could open a new position once the trade is flat. Send the exit or stop alone.');
      return violations;
    }
    // An exit reduces the position in its own contract month: the position
    // the account shows and the one it will show once recent orders fill.
    const observed = contractNet(positions, input.contractId);
    const { projected } = pendingState(ledger, input.contractId, observed, now, undefined, { exact: true, resting });
    const elsewhere = observed === 0 ? openPositions(positions, input.contractId).map(p => p.contractId) : [];
    for (const net of observed === projected ? [observed] : [observed, projected]) {
      const before = violations.length;
      if (net === 0) {
        add('exposure', elsewhere.length
          ? `[exit]/[protect] order on ${input.contractId}, but the open ${root} position is in ${elsewhere.join(', ')}; send the exit for that contract.`
          : `[exit]/[protect] order but there is no open ${input.contractId} position${net === observed ? '' : ' once recent orders fill'}; it would open one. Label entries setup:<name>.`);
      } else if (sideSign !== -Math.sign(net)) {
        add('exposure', `[exit]/[protect] order is on the same side as the open ${root} position (net ${net}); it would add exposure.`);
      } else if (!(size > 0) || size > Math.abs(net)) {
        add('exposure', `[exit]/[protect] size ${input.size} exceeds the open ${root} position (${Math.abs(net)}).`);
      } else {
        const typeId = ORDER_TYPE_IDS[String(input.type || '').toLowerCase()];
        const group = STOP_TYPES.has(typeId) ? STOP_TYPES : LIMIT_TYPES.has(typeId) ? LIMIT_TYPES : null;
        // The bracket rule first (bracket-rule.js): no separate [protect] beside the position's working stops, and no
        // resting [exit]; the agent modifies the bracket instead. Hard (never skippable); it says what to do where the
        // stacking check below would only say no.
        const why = protectRefusal({ rationale: input.rationale, type: input.type, covered: coveredSize(orders, input.contractId, -sideSign), size: net })
          || restingExitRefusal({ rationale: input.rationale, type: input.type });
        if (why) violations.push({ check: 'bracket-only', message: why });
        else if (group && restingSize(orders, input.contractId, sideSign, group) + size > Math.abs(net)) {
          add('exposure', `Resting ${group === STOP_TYPES ? 'stop' : 'limit'} orders plus this one would exceed the open ${root} position (${Math.abs(net)}); they could fill into a new position.`);
        }
      }
      if (violations.length > before) break;
    }
    return violations;
  }

  // A prop attempt trades one position at a time across the whole account, as
  // it was sized and trained: each entry's size assumes no other open risk.
  // Hard: not skippable.
  if (propAttempt) {
    const anyOpen = positions.filter(p => positionSize(p) > 0);
    const inFlight = (ledger || []).filter(e => now.getTime() - e.at < PENDING_ORDER_TTL_MS);
    // A working order anywhere on the account (a resting entry on another market) can fill into a
    // second position next to this one: each was sized from the whole cushion.
    const working = (orders || []).map(o => (o && o.contractId) || 'an unnamed contract');
    if (anyOpen.length || inFlight.length || working.length) {
      const why = anyOpen.length ? `${anyOpen.map(p => p.contractId).join(', ')} is open`
        : inFlight.length ? 'an order sent moments ago has not shown up yet'
          : `an order is working on ${[...new Set(working)].join(', ')} and could fill into a second position (cancel it first)`;
      violations.push({
        check: 'prop-one-position',
        message: `A ${propAttempt} attempt trades one position at a time: ${why}. New entries wait until the account is flat.`,
      });
    }
  }

  // Entries: flat means no position in any month of the root, and nothing
  // sent moments ago that hasn't shown up yet.
  const open = openPositions(positions, input.contractId);
  const rootNet = netPosition(positions, input.contractId);
  const { projected } = pendingState(ledger, input.contractId, rootNet, now, undefined, { resting });
  const busy = open.length > 0 || projected !== rootNet || projected !== 0;
  add('position-open', busy
    ? (open.length
      ? `A ${root} position is open (${open.map(p => `${p.contractId} ${POSITION_SIGN[p.type] > 0 ? 'long' : 'short'} ${p.size}`).join(', ')}). Manage it; new entries wait until it is flat. To reduce, use an [exit] order.`
      : `A ${root} position is about to open (a recent order has not shown up yet, net ${projected}). New entries wait until it is flat.`)
    : null);
  // Correlated exposure: the equity index futures (NQ, ES, YM, RTY and their micros) move
  // together, so a second same-direction position on another index is the same bet twice.
  if (EQUITY_INDEX.has(familyRoot(root)) && sideSign) {
    const same = positions.filter(q => positionSize(q) > 0 && POSITION_SIGN[q.type] === sideSign
      && familyRoot(contractRoot(q.contractId)) !== familyRoot(root) && EQUITY_INDEX.has(familyRoot(contractRoot(q.contractId))));
    const cap = (config && config.maxCorrelatedPositions) || 1;
    add('correlated-exposure', same.length >= cap
      ? `${same.map(q => q.contractId).join(', ')} ${same.length === 1 ? 'is' : 'are'} already ${sideSign > 0 ? 'long' : 'short'}; equity index futures move together, so another ${sideSign > 0 ? 'long' : 'short'} index position doubles the same bet (limit ${cap} per direction, FTH_MAX_CORRELATED_POSITIONS). Manage that one, or trade the other side.`
      : null);
  }
  const working = busy ? [] : orders.filter(o => contractRoot(o.contractId) === root);
  add('working-orders', working.length
    ? `${working.length} ${root} order${working.length === 1 ? ' is' : 's are'} working while flat (${working.map(o => o.id).join(', ')}). `
      + 'Cancel leftovers (stops or targets of a closed trade) or let a pending entry work; one entry at a time.'
    : null);

  // A prop attempt's entry is sized from the runner's last snapshot (balance, the day's P&L, the cushion): a closing fill
  // at or after it (a stop that filled during this cycle) isn't in those numbers yet, so the entry waits for the next
  // bar's snapshot. Hard; an unknown snapshot time, or a fill time that can't be read, refuses (fails closed). Entries
  // only: an [exit] / [protect] returned above.
  if (propAttempt && snapshotAt !== undefined) {
    const late = fillSinceSnapshot(trades, snapshotAt);
    if (late) violations.push({ check: 'combine', message: `A ${propAttempt} attempt sizes entries from the account snapshot${Number.isFinite(snapshotAt) ? ` of ${new Date(snapshotAt).toISOString()}` : ''}, but ${late}; this entry waits for the next bar's snapshot (exits still go).` });
  }
  // An armed placement ([armed] <id>, trading/armed-entry.js): void once the broker shows any closing fill after its arm
  // (a trade closed, a loss taken: a stop-out with no cycle or journal entry included). The plan was approved on an account
  // that no longer is; it is armed again after the review. A fill whose time can't be read voids it too (fails closed).
  const armedId = (/\[armed\]\s+([^\s,;]+)/.exec(String(input.rationale || '')) || [])[1];
  if (armedId) {
    const auth = (require('./armed-store').states(config.home).get(armedId) || {}).auth;
    const since = auth ? Date.parse(auth.at) : NaN;
    const closed = (Array.isArray(trades) ? trades : []).filter(f => f && f.profitAndLoss !== null && f.profitAndLoss !== undefined && !f.voided);
    const after = closed.find(f => !Number.isFinite(Date.parse(f.creationTimestamp)) || !Number.isFinite(since) || Date.parse(f.creationTimestamp) > since);
    if (after) violations.push({ check: 'armed', message: `[armed] void: a trade or a loss since the arm (a closing fill at ${after.creationTimestamp}); arm again after the review. Exits, protective stops and stop moves still go.` });
  }
  // `carried`: the losses a running attempt carried into the day (prop-state.js carriedLossState); they only add.
  const { streak, losses, lastLossTs } = fillLossState(trades, carried);
  if (streak >= config.maxConsecutiveLosses && lastLossTs !== null) {
    const remaining = lastLossTs + config.lossCooldownMin * 60000 - now.getTime();
    add('loss-streak', remaining > 0
      ? `${streak} losing closes in a row (from fills). Cooling down for ${Math.ceil(remaining / 60000)} min more.`
      : null);
  }
  add('daily-loss-count', losses >= config.maxDailyLosses
    ? `${losses} losing closes this trading day (from fills; limit ${config.maxDailyLosses}). Done until 17:00 CT.`
    : null);
  return violations;
}

/** A model's cancel of a working leg (a stop or target on the opposite side) of an open position: refused. */
function bracketLegRefusal(order, positions, ledger, now, orders) {
  if (!isStopLeg(order) && !isTargetLeg(order)) return null;
  // As the account will be once the closes the gateway sent fill (as cancel-protection counts it): a closed position's
  // legs may go. A resting exit on the leg's side hasn't reduced it.
  const resting = new Set(orders.filter(o => Number(o.side) === Number(order.side)).map(o => String(o.id)));
  const observed = contractNet(positions, order.contractId);
  const net = observed === 0 ? 0 : pendingState(ledger, order.contractId, observed, now, undefined, { exact: true, resting }).projected;
  const sign = Number(order.side) === 0 ? 1 : -1;
  if (net === 0 || sign !== -Math.sign(net)) return null;
  return { check: 'bracket-leg', message: `Order ${order.id} is a bracket leg (${isStopLeg(order) ? 'stop' : 'target'}) of the open ${contractRoot(order.contractId)} position (net ${net}): the runner manages the bracket, and it stays while the position is open. Adjust it with modify_order (a stop toward the market only); to get out, send an [exit] or close_position, and the runner cancels the legs once flat.` };
}

/**
 * cancel_order may not remove the last protective stop of an open position
 * (move it with modify_order instead, or close the position first).
 */
function evaluateCancel({ input = {}, positions, orders, config, ledger = [], now = new Date(), fills, history }) {
  for (const [name, v] of Object.entries({ positions, orders })) {
    if (!Array.isArray(v)) throw new Error(`${name} from the server is not a list`);
  }
  const skip = (config && config.skipChecks) || new Set();
  const order = orders.find(o => Number(o.id) === Number(input.orderId));
  // The bracket stays (the owner, 2026-10-26: "don't remove bracket and have orphan"): the model never cancels a leg of
  // an open position (its stop or its target, bracket-legs.js); it adjusts them with modify_order. The runner's own
  // gateway (config.runnerGateway) does: its cleanups and its exit plans' cancels. Hard: never skippable.
  const leg = order && !(config && config.runnerGateway) ? bracketLegRefusal(order, positions, ledger, now, orders) : null;
  if (leg) return [leg];
  if (skip.has('cancel-protection')) return [];
  if (!order || !(STOP_TYPES.has(Number(order.type)) || isStopLeg(order))) return [];
  // A close the gateway sent moments ago (the ledger) counts though the account may not show it yet;
  // an exit still resting on the stop's side (a target) hasn't reduced the position. An entry still
  // working may have filled in part, so it stays counted: its bracket stop keeps protecting it.
  const resting = new Set(orders.filter(o => Number(o.side) === Number(order.side)).map(o => String(o.id)));
  const net = pendingState(ledger, order.contractId, contractNet(positions, order.contractId), now, undefined, { exact: true, resting }).projected;
  const orderSign = Number(order.side) === 0 ? 1 : -1;
  if (net === 0 || orderSign !== -Math.sign(net)) return lateFillRefusal(order, { orders, fills, history });
  const otherStops = restingSize(orders.filter(o => o !== order), order.contractId, orderSign, STOP_TYPES);
  // A part the position read doesn't show yet (a fill reported late beside the listed position) needs its stop too.
  const need = Math.max(Math.abs(net), evidenceCover(order, { fills, history }));
  if (otherStops >= need) return [];
  const shown = need > Math.abs(net) ? `; the fills and order statuses show ${need}` : '';
  return [{ check: 'cancel-protection', message: `Order ${order.id} is the protective stop for the open ${contractRoot(order.contractId)} position (net ${net}${shown}). Move it with modify_order, or close the position first ([exit]).` }];
}

/**
 * The position read shows nothing this stop protects: the fills and the order statuses since the trading day's start
 * (the gateway reads them for every cancel; fill-evidence.js) still may. A fill reported late (an entry that reads
 * filled with its fill not listed, fills that don't net to zero) or an entry still working keeps the stop; it goes once
 * the fills net to zero and no entry works. Exits and close_position are never judged here.
 */
function lateFillRefusal(order, { orders, fills, history }) {
  if (fills === undefined && history === undefined) return []; // a caller with no fill reads (the gateway always has them)
  for (const [name, v] of Object.entries({ fills, history })) {
    if (!Array.isArray(v)) throw new Error(`${name} from the server is not a list`);
  }
  const held = stopHeld(order, { orders, fills, history });
  if (!held) return [];
  return [{ check: 'cancel-protection', message: `Order ${order.id} may be the protective stop of a ${contractRoot(order.contractId)} position the account's position read doesn't show yet: ${held.text}. It stays while any source shows the position or its entry; it may go once the fills net to zero and no entry works. Move it with modify_order, or close the position first ([exit]).` }];
}

/** A size as a number: a number or its text; anything else (a boolean, an object, a list) NaN (refused). */
const sizeOf = v => (typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN);

/**
 * Does this modify change the order's size? A size given equal to the order's own (a whole number, 1 or more: a stop
 * moved with its size restated) is no change; any other size given is (and is then checked: only a decrease, so a
 * larger, fractional, zero or unreadable size is refused, as is any size against an order of unreadable size).
 */
function resizes(input, order) {
  if (input.size === undefined || input.size === null) return false;
  const size = sizeOf(input.size);
  return !(Number.isInteger(size) && size >= 1 && size === Number(order.size));
}

/**
 * Under a refused config file: is this change to an order that works no position only a risk cut on the bracket leg of a
 * still-working entry? The entry is an earlier working order (a lower id: a leg is placed with or after its entry) on the other side of the
 * same contract with a price; the leg sits on
 * its protective side (a stop beyond it, a target past it). Allowed: a smaller size (a stop's cut must leave the stops
 * covering the entry's size), and a stop's price moved toward the entry price, no further. Anything else (a larger
 * size, a target's price, the order not being a leg) is refused: `{ ok: false, why }`.
 */
function bracketLegChange({ input, order, orders, isStop }) {
  const sign = Number(order.side) === 0 ? 1 : -1; // the leg's side; the entry is on the other
  const priceOf = o => { const v = STOP_TYPES.has(Number(o.type)) ? o.stopPrice : o.limitPrice; return v === null || v === undefined ? NaN : Number(v); };
  const entries = orders.filter(o => o !== order && Number(o.id) < Number(order.id) && o.contractId === order.contractId && (Number(o.side) === 0 ? 1 : -1) === -sign && Number.isFinite(priceOf(o)));
  const legPrice = priceOf(order);
  // A stop leg sits beyond the entry (a long's sell stop below it), a target leg past it (a sell limit above).
  const beyond = e => (isStop ? sign : -sign) * (legPrice - priceOf(e)) > 0;
  const mine = Number.isFinite(legPrice) ? entries.filter(beyond) : [];
  if (!mine.length) return { ok: false, why: 'it is no bracket leg of a working entry' };
  const given = ['limitPrice', 'stopPrice', 'trailPrice'].filter(f => input[f] !== undefined && input[f] !== null);
  const sized = resizes(input, order);
  if (!sized && !given.length) return { ok: false, why: 'nothing to cut or move' };
  if (sized) {
    const size = sizeOf(input.size);
    if (!(Number.isInteger(size) && size >= 1 && size < Number(order.size))) return { ok: false, why: 'only a smaller size' };
    if (isStop) {
      const others = restingSize(orders.filter(o => o !== order), order.contractId, sign, STOP_TYPES);
      const entrySize = Math.max(...mine.map(e => Number(e.size || 0)));
      if (size + others < entrySize) return { ok: false, why: `the cut would leave the entry's ${entrySize} without a full stop` };
    }
  }
  if (given.length) {
    if (!isStop || given.some(f => f !== 'stopPrice') || !Number.isFinite(Number(order.stopPrice))) return { ok: false, why: 'only a stop moves, by its stopPrice' };
    const level = Number(input.stopPrice);
    const entry = sign === 1 ? Math.max(...mine.map(priceOf)) : Math.min(...mine.map(priceOf)); // the entry nearest the stop
    const towardsEntry = Number.isFinite(level) && -sign * (level - Number(order.stopPrice)) > 0 && -sign * (level - entry) <= 0;
    if (!towardsEntry) return { ok: false, why: 'a stop moves toward the entry price only, not past it' };
  }
  return { ok: true };
}

/**
 * modify_order checks that need the account. An order "works" an open
 * position when it sits on the opposite side of a position in its own
 * contract month (a protective stop or a target).
 * - size: only a decrease (a size equal to the order's is no change: resizes); a protective stop's cut must leave the stops
 *   covering the position (cut it after a partial exit, not before);
 * - a refused config file (CRITICAL): an entry order is not modified at all (a bracket leg of a working entry may be
 *   cut, its stop moved toward the entry: bracketLegChange);
 * - price: only orders that work an open position may be repriced (moving
 *   an entry or a leftover order would open a trade past the entry checks:
 *   cancel it and place a new order through the gate), and a protective
 *   stop only toward the market, checking every price field given.
 */
function evaluateModifyAccount({ input = {}, positions, orders, config, ledger = [], now = new Date(), fills, history }) {
  for (const [name, v] of Object.entries({ positions, orders })) {
    if (!Array.isArray(v)) throw new Error(`${name} from the server is not a list`);
  }
  const skip = (config && config.skipChecks) || new Set();
  const violations = [];
  const add = (check, message) => { if (!skip.has(check)) violations.push({ check, message }); };
  const order = orders.find(o => Number(o.id) === Number(input.orderId));
  if (!order) {
    add('modify-protection', `Order ${input.orderId} is not working, so the change can't be checked. Check list_open_orders; cancel and re-place through the gate if needed.`);
    return violations;
  }
  // The position as the account shows it and as it will be once recent orders (the ledger: a close
  // sent moments ago, an order of unknown outcome) fill; an order still resting on this order's side
  // hasn't changed it. The change must hold against both: a stop moved after a close it no longer
  // protects would open a new position when it fills.
  const observed = contractNet(positions, order.contractId);
  const resting = new Set(orders.filter(o => Number(o.side) === Number(order.side)).map(o => String(o.id)));
  const { projected } = pendingState(ledger, order.contractId, observed, now, undefined, { exact: true, resting });
  const nets = observed === projected ? [observed] : [observed, projected];
  const orderSign = Number(order.side) === 0 ? 1 : -1;
  const works = nets.every(n => n !== 0 && orderSign === -Math.sign(n));
  const net = observed === projected || !works ? observed : (Math.abs(projected) < Math.abs(observed) ? projected : observed);
  const pendingNote = observed === projected ? '' : ` once recent orders fill (net ${projected})`;
  const isStop = STOP_TYPES.has(Number(order.type));
  const root = contractRoot(order.contractId);

  // A refused config file (config.configCritical, tunables.js): an entry order (one that works no open position) is not
  // changed at all, in size or price; a protective stop or a target is, as usual (those reduce risk). Never skippable.
  if (config && config.configCritical && !works) {
    // The one exception: a bracket leg of a still-working entry (a stop or target on the other side of the entry, on the
    // protective side of its price) may be cut, and its stop moved toward the entry: both only reduce the entry's risk.
    const leg = bracketLegChange({ input, order, orders, isStop });
    if (leg.ok) return violations;
    violations.push({ check: 'config-critical', message: `${config.configCritical} Order ${order.id} is an entry (it works no open ${root} position): it can't be resized or repriced${leg.why ? ` (${leg.why})` : ''}. Cancel it, or leave it. Protective stops and targets can still be modified, and a bracket stop or target of a working entry can be cut, its stop moved toward the entry.` });
    return violations;
  }

  if (resizes(input, order)) {
    const size = sizeOf(input.size);
    if (!(Number.isInteger(size) && size >= 1 && size < Number(order.size))) {
      add('modify-size', `modify_order may only reduce an order's size (order ${order.id} is ${order.size}, asked ${input.size}). To add, place a new order through the gate.`);
    } else if (isStop) {
      const others = restingSize(orders.filter(o => o !== order), order.contractId, orderSign, STOP_TYPES);
      // The fills and order statuses count too (fill-evidence.js): a stop is never cut below a position they show that
      // the position read doesn't yet (a fill reported late). Unreadable: refused (evidenceCover throws).
      const covered = Math.max(...nets.map(n => (n !== 0 && orderSign === -Math.sign(n) ? Math.abs(n) : 0)), evidenceCover(order, { fills, history }));
      if (size + others < covered) {
        add('modify-size', `Cutting stop ${order.id} to ${size} would leave ${covered - size - others} of the open ${root} position (${covered}) without a stop. Reduce the position first ([exit] or partial_close_position), then cut the stop.`);
      }
    }
  }

  const fields = ['limitPrice', 'stopPrice', 'trailPrice'].filter(f => input[f] !== undefined && input[f] !== null);
  if (!fields.length) return violations;
  if (!works) {
    add('modify-entry', `Order ${order.id} doesn't work an open ${order.contractId} position${pendingNote} (it is an entry or a leftover), so repricing it could open a trade without the entry checks. Cancel it and place a new order through the gate.`);
    return violations;
  }
  // An order bigger (with its same-side siblings) than the position it works
  // would, once moved to the market, close it and open the other way: cut the
  // sizes to the position first, then move it.
  const group = isStop ? STOP_TYPES : LIMIT_TYPES.has(Number(order.type)) ? LIMIT_TYPES : new Set([Number(order.type)]);
  const sameSide = restingSize(orders, order.contractId, orderSign, group);
  if (sameSide > Math.abs(net)) {
    add('modify-protection', `Resting ${isStop ? 'stops' : 'limits'} on this side (${sameSide}) exceed the open ${root} position (${Math.abs(net)}); moving order ${order.id} could flip it. Cut the sizes to the position first (modify_order {size, reason: "[protect] ..."}), then move it.`);
    return violations;
  }
  if (!isStop) return violations;
  const old = order.stopPrice === null || order.stopPrice === undefined ? NaN : Number(order.stopPrice);
  for (const field of fields.filter(f => f !== 'limitPrice')) {
    const level = Number(input[field]);
    if (!Number.isFinite(level) || !Number.isFinite(old)) {
      add('modify-protection', `Can't tell where the protective stop ${order.id} for the open ${root} position is; it can't be moved. Close the position ([exit]) instead.`);
      break;
    }
    if (net > 0 ? level < old : level > old) {
      add('modify-protection', `Order ${order.id} protects the open ${root} position (net ${net}); move it toward the market only (now ${old}, asked ${field} ${level}). To take more risk, don't; to get out, use an [exit] order.`);
      break;
    }
  }
  return violations;
}

/**
 * partial_close_position reduces a position by `size` at market: there must
 * be a position in that contract month, and the size must fit it, as the
 * account shows it and once recent orders fill (a close or exit sent moments
 * ago). A bigger "partial" close would reverse the position. A full
 * close_position is never gated: flattening always works.
 */
function evaluatePartialClose({ input = {}, positions, orders, config, ledger = [], now = new Date() }) {
  for (const [name, v] of Object.entries({ positions, orders })) {
    if (!Array.isArray(v)) throw new Error(`${name} from the server is not a list`);
  }
  const skip = (config && config.skipChecks) || new Set();
  if (skip.has('partial-close')) return [];
  const size = Number(input.size);
  if (!(Number.isInteger(size) && size >= 1)) return [{ check: 'partial-close', message: `partial_close_position size must be a whole number of contracts, 1 or more (got ${JSON.stringify(input.size)}).` }];
  const observed = contractNet(positions, input.contractId);
  const resting = new Set(orders.map(o => String(o.id)));
  const { projected } = pendingState(ledger, input.contractId, observed, now, undefined, { exact: true, resting });
  for (const net of observed === projected ? [observed] : [observed, projected]) {
    const later = net === observed ? '' : ' once recent orders fill';
    if (net === 0) return [{ check: 'partial-close', message: `No open ${input.contractId} position${later} to reduce; a partial close would open one.` }];
    if (size > Math.abs(net)) {
      return [{ check: 'partial-close', message: `partial_close_position size ${size} is over the open ${input.contractId} position (${Math.abs(net)})${later}; it would reverse it. Close it with close_position, or reduce by at most ${Math.abs(net)}.` }];
    }
  }
  return [];
}

/**
 * The account checks for an order change the gateway sees (cancel_order,
 * modify_order, partial_close_position). `ledger` holds recent orders and
 * unknown market orders as they'd fill; `cancelLedger` also counts unknown
 * entries of any type as filled (their bracket stop may protect them).
 */
function evaluateAccountChange(tool, { input, positions, orders, config, now, ledger: given = [], cancelLedger: givenCancel = given, fills, history }) {
  const ledger = ledgerNamed(input, given);
  const cancelLedger = ledgerNamed(input, givenCancel);
  if (tool === 'cancel_order') return evaluateCancel({ input, positions, orders, config, ledger: cancelLedger, now, fills, history });
  if (tool === 'modify_order') return evaluateModifyAccount({ input, positions, orders, config, ledger, now, fills, history });
  if (tool === 'partial_close_position') return evaluatePartialClose({ input, positions, orders, config, ledger, now });
  throw new Error(`no account check for ${tool}`);
}

const SETUP = /^\s*setup:([a-z0-9][a-z0-9_-]*)\b/i;

/** get_bars arguments for a strategy timeframe such as 3m, 1h, 1d. */
function barsRequest(contractId, timeframe) {
  const m = /^(\d+)(m|h|d)$/.exec(String(timeframe || ''));
  if (!m) return null;
  const unit = { m: 'minute', h: 'hour', d: 'day' }[m[2]];
  // The scan classifies the regime on its trailing 500 bars (evaluator DEFAULT_WINDOW): the same window here.
  return { contractId, unit, unitNumber: Number(m[1]), limit: 500, includePartialBar: false };
}

/**
 * The strategy an entry names, when that strategy asks for its regime to be
 * enforced (regime_gate: true). Returns null when no regime check applies.
 */
function regimeGatedStrategy(input, strategies) {
  if (isRiskReducing(input.rationale)) return null;
  const m = SETUP.exec(String(input.rationale || ''));
  const s = m && (strategies || []).find(x => x.name === m[1].toLowerCase());
  return s && s.valid && s.regime_gate === true && Array.isArray(s.regimes) ? s : null;
}

/** Violation when the live regime (from get_bars) doesn't fit the strategy's regimes. */
function regimeViolation(strategy, bars, config) {
  const skip = (config && config.skipChecks) || new Set();
  if (skip.has('regime')) return [];
  const regime = classifyRegime(normalizeBars(bars));
  if (regimeFits(strategy.regimes, regime)) return [];
  const now = regime ? `${regime.primary}, ${regime.volatility} volatility` : 'unknown (not enough bars)';
  return [{ check: 'regime', message: `setup:${strategy.name} trades only in ${strategy.regimes.join(', ')}; the ${strategy.timeframe} regime is ${now}.` }];
}

/**
 * The account's positions, working orders and, for an entry, today's fills, read from the server through `caller`.
 * `entry`: whether the call is an entry (by default, a place_order whose rationale is not [exit] / [protect]). Only an
 * entry counts losses, so only an entry asks for the fills: a rejected, late or lost search_trades never holds an exit
 * or a protective stop. Without them `trades` is null, which evaluateAccount refuses for an entry (fail closed).
 */
async function accountFacts(args, caller, entry = !isRiskReducing(args.rationale), { evidence = false, now = new Date() } = {}) {
  const accountId = args.accountId;
  // `evidence` (a cancel): the fills and the orders of any status since the trading day's start, so a stop a fill
  // reported late still needs is kept (lateFillRefusal). A read that fails is null: a stop's cancel is refused (fail
  // closed), an entry's or a target's still goes (risk-reducing).
  const since = evidence ? tradingDayStart(now).toISOString() : null;
  const read = (tool, a) => caller.call(tool, a).then(r => parseToolJson(r, tool));
  const [positions, orders, trades, fills, history] = await Promise.all([
    read('list_open_positions', { accountId }),
    read('list_open_orders', { accountId }),
    entry === true ? read('search_trades', { accountId }) : null,
    evidence ? read('search_trades', { accountId, startTimestamp: since }).catch(() => null) : undefined, // null: refused for a stop only
    evidence ? read('search_orders', { accountId, startTimestamp: since }).catch(() => null) : undefined,
  ]);
  // The call itself (in place: the gateway judges and records this object) and the account, named from one read
  // of the contract cache taken now, after the reads that may have looked the front month up (a new day, a roll).
  const r = renamed(args, positions, orders);
  if (r.names) {
    const month = typeof args.contractId === 'string' && typeof r.names.month === 'function' ? { [MONTH]: r.names.month(args.contractId) } : {};
    Object.assign(args, { ...(typeof args.contractId === 'string' ? { contractId: r.args.contractId } : {}), [NAMES]: r.names, ...month });
  }
  const each = list => (r.names && Array.isArray(list) ? list.map(x => (x && typeof x.contractId === 'string' ? { ...x, contractId: r.names(x.contractId) } : x)) : list);
  return { positions: r.positions, orders: r.orders, trades, fills: each(fills), history: each(history) };
}

/**
 * { args, positions, orders, names } named again from one read of the contract cache when the call carries RENAME
 * (mcp-gateway.js canonicalArgs), else as given (names null). Throws when the names can't be trusted (the trading
 * day changed during the check): the check fails closed.
 */
function renamed(args, positions, orders = []) {
  const make = args && args[RENAME];
  if (typeof make !== 'function') return { args, positions, orders, names: null };
  const names = make();
  const each = list => (Array.isArray(list) ? list.map(x => (x && typeof x.contractId === 'string' ? { ...x, contractId: names(x.contractId) } : x)) : list);
  return { args: { ...args, contractId: names(args.contractId) }, positions: each(positions), orders: each(orders), names };
}

/**
 * The name a ledger entry or an order record keeps for a call's contract: its month (ROOT:YYYY-MM), as the account
 * check resolved it (MONTH), else resolved now from the call's naming (RENAME), else the name as given. Never a root
 * when its month is known: a root may mean another month from the next trading day, and an entry kept under it would
 * then be counted against that month's position (the last stop of a position the ledger shows closed could go).
 */
function ledgerName(args) {
  if (!args || typeof args.contractId !== 'string') return args ? args.contractId : undefined;
  const { parseStandardName } = require('../broker/translator');
  const bare = n => { const s = parseStandardName(n); return Boolean(s) && !s.month; };
  const checked = typeof args[MONTH] === 'string' ? args[MONTH] : args.contractId;
  if (!bare(checked) || typeof args[RENAME] !== 'function') return checked;
  // A root the check couldn't resolve (the day's first call on a flat account: no front month recorded yet) is
  // resolved again now, from the front month the translator has looked up since; kept bare only if that can't be.
  try {
    const names = args[RENAME]();
    if (typeof names.month === 'function') return names.month(args.contractId);
  } catch (_err) { /* the trading day changed: the name as checked */ }
  return checked;
}

/**
 * The price at order time, for the gate's late-entry check (late-entry.js): before a composed entry is judged (its setup
 * tag names a composed strategy, or a policy listing one: the late-entry rule is theirs), the gateway reads the broker's
 * newest closed 1-minute bar for the order's contract, through the server it wraps, and records its close as the latest
 * price (late-entry.js recordPrice). A runner's price read before its trade-executor ran is minutes old by the time the
 * order goes; the market can have moved most of the risk toward the stop since (two composed longs in the live smoke
 * filled a few ticks over their stops). Exits and protective orders read nothing. The read waits at most
 * gate.freshPriceTimeoutMs (config/runner.json); one that fails, times out, can't be parsed or holds no closed bar
 * refuses the entry (fails closed): never the runner's older price.
 *   null                       not a composed entry: nothing read
 *   { ok: true, price }        recorded
 *   { ok: false, why }         no price at order time (freshRefusal: the [late-entry] refusal, said on `log`)
 * `home`: the harness home; `now`: the gateway's clock (a replay's replayed time); `strategies`: the registry. Never throws.
 */
async function freshEntryPrice(args, caller, { home, now, strategies = [], log = () => {} }) {
  if (!args || isRiskReducing(args.rationale) || typeof args.contractId !== 'string' || !home) return null;
  const m = SETUP.exec(String(args.rationale || ''));
  const named = m ? (strategies || []).find(x => x && x.name === m[1].toLowerCase()) : null;
  const composed = n => (strategies || []).some(x => x && x.name === n && x.signal === 'composed');
  if (!named || !(named.signal === 'composed' || (named.signal === 'policy' && (named.strategies || []).some(composed)))) return null;
  const fail = why => { log(`the price at order time for ${args.contractId} could not be read (${why}): the composed entry is refused`); return { ok: false, why }; };
  try {
    const { MINUTE } = require('../backtest/data');
    const G = require('../tunables').runner().gate;
    const got = parseToolJson(await caller.call('get_bars', { contractId: args.contractId, unit: 'minute', unitNumber: 1, limit: G.signalMaxAgeBars, includePartialBar: false }, { timeoutMs: G.freshPriceTimeoutMs }), 'get_bars');
    const bars = normalizeBars(Array.isArray(got) ? got : (got && got.bars) || []);
    const at = now.getTime();
    // Closed bars only: a bar still forming (a partial one a server sends anyway) is no price yet.
    const last = bars.filter(b => Date.parse(b.t) + MINUTE <= at).at(-1);
    if (!last || !Number.isFinite(Number(last.c))) return fail('no closed 1-minute bar in the reply');
    const { recordPrice } = require('./late-entry');
    recordPrice(home, rootOf(args.contractId), { price: Number(last.c), closedAt: new Date(Date.parse(last.t) + MINUTE).toISOString(), minutes: 1, source: 'gateway' }, { now });
    return { ok: true, price: Number(last.c) };
  } catch (err) {
    return fail((err && err.message) || String(err));
  }
}

/** The [late-entry] refusal of a composed entry whose price at order time couldn't be read (freshEntryPrice), else none. */
const freshRefusal = fresh => (fresh && fresh.ok === false
  ? [{ check: 'late-entry', message: `the price at order time could not be read (${fresh.why}): no entry (fails closed). Exits, protective stops and stop moves still go.` }] : []);

/** The gate's ledger named as the call was (NAMES, set by accountFacts), else as given. */
const ledgerNamed = (input, ledger) => (input && typeof input[NAMES] === 'function' && Array.isArray(ledger)
  ? ledger.map(e => (e && typeof e.contractId === 'string' ? { ...e, contractId: input[NAMES](e.contractId) } : e)) : ledger);

module.exports = {
  fillSinceSnapshot,
  RENAME, renamed, ledgerName, accountFacts, parseToolJson, netPosition, contractNet, openPositions, pendingState, pendingNet, closingFills, fillLossState, evaluateAccount, evaluateCancel,
  evaluateModifyAccount, evaluatePartialClose, evaluateAccountChange, barsRequest, regimeGatedStrategy, regimeViolation, STOP_TYPES, freshEntryPrice, freshRefusal,
};
