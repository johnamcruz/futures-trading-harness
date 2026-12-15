'use strict';

/**
 * The runner's side of armed entries (trading/armed-entry.js), once per pass per symbol, behind the runner config's
 * armedEntries ("on", or "shadow": the same steps, the gateway sends nothing), the same code live and in a replay. Its
 * inputs are the closed bars of the pass and the account read. It never sends a market order and never moves an order:
 *
 *   - a live authorization (armed in a cycle, not yet placed): its watcher step (watchStep). Place: the push extreme is
 *     recorded for the gate (armed-store.js push), then the plain stop-entry (or the plain limit) with the plan's stop and
 *     target as its bracket goes through the gateway (the gate checks it against the authorization and every
 *     market-state rule; the gateway spends the authorization). Void (expired, invalidated, the level broke): recorded
 *     cancelled. None: wait.
 *   - a placed one still working (its order's customTag fth-armed:<id>): cancelled when the plan dies (watchStep cancel:
 *     expired, the invalidation or the plan's stop crossed, the push out of the level's zone), and whenever no cycle may
 *     run (the kill switch, outside the sessions: noCycles), never left resting.
 *   - a placed one that filled and closed between passes (no position, its order gone, its own order's opening fills
 *     by the order id the placement's reply gave: fillBetween): counted filled, never a miss.
 *   - a placed one that filled (a position on the family, its order gone): fillCheck once on the fill price; past the
 *     plan's stop it is recorded filledPastInvalidation and left to its bracket stop (never closed at market). The
 *     position's management is then the runner's, as any composed entry's.
 *
 *   TAG                                      the placed order's customTag prefix
 *   armedPass({ home, client, account, item, orders, positions, now, noCycles, tick, barMs, log, emit })   one pass; resolves
 *                                            to the action taken ({ action, id, why } or null). client: { placeArmed(account,
 *                                            args), cancelOrder(account, id), fillsSince(account, since)? }
 */

const AE = require('./armed-entry');
const AS = require('./armed-store');
const { familyRoot } = require('./contracts');
const { contractRoot } = require('./journal');
const { isOpen } = require('./positions');

const TAG = 'fth-armed:';
const LT = require('./level-tape');

/**
 * The broker's at-level values for a plan with a flow condition (flowCondition or flowAgainst): get_level_flow at its
 * level since its arm, read only from a complete result; the described keys are the broker's words the runner read.
 * A plan without one reads nothing; a failed or incomplete read gives no values (nothing placed, no flow cancel).
 */
async function flowFor({ client, item, auth, tick, log, now = null }) {
  const described = LT.describedOf(client && client.levelDocs);
  if (!auth.flowCondition && !auth.flowAgainst) return { values: {}, described };
  if (!client || typeof client.levelFlow !== 'function' || !described.size) return { values: {}, described };
  try {
    // The adapter's default wait, never the briefing Tape read's longer one (runner.levelFlowTimeoutMs): this read runs in the
    // runner's housekeeping before the protection steps, so it never holds them longer than any other call.
    const r = await client.levelFlow(item.contractId, { prices: [auth.level.price], since: auth.at });
    const v = LT.valuesOf(r, auth.level.price, tick, { since: auth.at, now });
    if (!v.complete) log(`${item.symbol}: the armed plan ${auth.id}'s tape is not complete (${v.note}): its flow condition reads no values`);
    return { values: v.values, described };
  } catch (err) {
    log(`${item.symbol}: the armed plan ${auth.id}'s tape could not be read (${err.message}): its flow condition reads no values`, 'error');
    return { values: {}, described };
  }
}
const { MINUTE } = require('../backtest/data'); // ms in a minute
const famOf = id => familyRoot(contractRoot(String(id || '')));

/** The armed plans of this account and family that were placed and are not yet settled (not cancelled, not filled-checked). */
function placed(home, { account, root }) {
  return [...AS.states(home).values()].filter(s => s.used && !s.cancelled && !s.filled && s.auth.account === String(account) && s.auth.root === root);
}

/**
 * The broker's opening fills of a placed plan that is gone with no position (filled and closed between passes): the
 * unvoided, opening (no profit and loss) fills of its own order (the order id the placement's reply gave), their
 * size-weighted price and the first one's time { price, ms } (ms NaN when unstamped), or null (none; a shadow placement, never sent; no order id known; or no fills read:
 * then the plan settles as before, a miss). Never throws.
 */
async function fillBetween({ client, account, placed, usedMs, log, symbol }) {
  if (!placed || placed.shadow || placed.orderId === null) return null;
  if (!client || typeof client.fillsSince !== 'function' || !Number.isFinite(usedMs)) return null;
  let fills;
  try { fills = await client.fillsSince(account, new Date(usedMs - 1000)); } catch (err) {
    log(`${symbol}: armed entry: the fills could not be read (${err.message}); a fill between passes is not counted this pass`, 'error');
    return null;
  }
  const own = (Array.isArray(fills) ? fills : []).filter(x => x && !x.voided && Number(x.orderId) === placed.orderId
    && (x.profitAndLoss === null || x.profitAndLoss === undefined) && Number.isFinite(Number(x.price)) && Number(x.size) > 0);
  if (!own.length) return null;
  const size = own.reduce((a, x) => a + Number(x.size), 0);
  return { price: own.reduce((a, x) => a + Number(x.price) * Number(x.size), 0) / size, ms: Math.min(...own.map(x => Date.parse(x.creationTimestamp))) };
}

const { ENUMS } = require('../broker/interface');

/**
 * An order's trigger, by its type (the placement's 'stop' or 'limit', or a working order's interface code): a stop's
 * stopPrice, a limit's limitPrice, never another price it carries; a price at or below 0 or not finite, or another type
 * (a market order): null.
 */
function triggerOf(order) {
  if (!order || typeof order !== 'object') return null;
  const t = order.type;
  if (typeof t !== 'string' && typeof t !== 'number') return null;
  const key = t === 'stop' || Number(t) === ENUMS.orderType.stop ? 'stopPrice' : t === 'limit' || Number(t) === ENUMS.orderType.limit ? 'limitPrice' : null;
  const v = key && typeof order[key] === 'number' ? order[key] : key && typeof order[key] === 'string' && order[key].trim() ? Number(order[key]) : NaN;
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** A price: a finite number above 0. */
const isPrice = x => typeof x === 'number' && Number.isFinite(x) && x > 0;

/** Ticks in the trade's direction: how far price `a` is past price `b` (a long: above; a short: below), or null when unknown. */
const pastTicks = (side, a, b, tick) => (isPrice(a) && isPrice(b) && tick > 0 ? Math.round((side === 'short' ? b - a : a - b) / tick) : null);

/**
 * The bars as known by a fill at fillMs: { bars, boundary }. A bar that closed before it, whole; the bar holding it only
 * from its open to the fill price (its high and low may have come after). A fill stamped exactly on a boundary belongs
 * to the bar that ENDS there (the replay's bar rule stamps a resting fill at its bar's close: what that bar did after
 * the trigger is unknown), so that bar too is read from its open to the fill price, never whole (boundary: true);
 * unless it was printed (the server's stamp "trade": a genuine print on the boundary, after that bar closed). A bar
 * opening at or after it, never. The bars' length: barMs (the bars the pass was given: the 1m read's, or the lane's on
 * its fallback), else their spacing, else a minute. No fill time: null (nothing is known).
 */
function barsByFill(bars, fillMs, fill, barMs, { printed = false } = {}) {
  if (!Number.isFinite(fillMs)) return null;
  const list = bars.filter(b => b && Number.isFinite(Date.parse(b.t))).sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const gaps = list.slice(1).map((b, i) => Date.parse(b.t) - Date.parse(list[i].t)).filter(g => g > 0);
  const step = barMs > 0 ? barMs : gaps.length ? Math.min(...gaps) : MINUTE;
  const out = [];
  let boundary = false;
  for (const b of list) {
    const t = Date.parse(b.t);
    // A print on the boundary (printed): the bar ending there closed before it, whole.
    if (t + step < fillMs || (printed && t + step === fillMs)) out.push(b);
    else if (t < fillMs) {
      if (t + step === fillMs) boundary = true;
      const known = [Number(b.o), fill].filter(isPrice);
      if (known.length) out.push({ ...b, h: Math.max(...known), l: Math.min(...known), c: fill });
    }
  }
  return { bars: out, boundary };
}

/**
 * A fill's measures: past the order's own trigger (positive: slippage), and the push's extension past its extreme at the
 * placement by the fill (further against the trade is positive), each in ticks, null when unknown.
 */
const fillMeasures = (s, fill, final, tick) => ({
  triggerTicks: pastTicks(s.auth.side, fill, s.placed ? s.placed.trigger : null, tick),
  extensionTicks: s.push && final ? pastTicks(s.auth.side, s.push.extreme, final.extreme, tick) : null,
});

async function armedPass({ home, client, account, item, orders = [], positions = [], now, noCycles = false, noPlace = false, tick, barMs = null, log = () => {}, emit = () => {} }) {
  const root = famOf(item.contractId);
  const bars = Array.isArray(item.bars) ? item.bars : [];
  const price = bars.length ? Number(bars[bars.length - 1].c) : null;
  const working = id => (orders || []).find(o => o && String(o.customTag || '') === `${TAG}${id}`) || null;
  const open = (positions || []).some(p => p && famOf(p.contractId) === root && isOpen(p));
  // A fill's stamp kind from its own order's row (search_orders: its order id, else its tag): "trade", "bar-close", or
  // undefined (none given, live; the read failed or no row). Read once, at the fill.
  const stampOf = async s => {
    if (!client || typeof client.ordersSince !== 'function') return undefined;
    try {
      const rows = await client.ordersSince(account, new Date(Date.parse(s.used.at) - MINUTE));
      const id = s.placed ? s.placed.orderId : null;
      const row = (Array.isArray(rows) ? rows : []).find(o => o && ((id !== null && Number(o.id) === id) || String(o.customTag || '') === `${TAG}${s.auth.id}`));
      return row && (row.fillStamp === 'trade' || row.fillStamp === 'bar-close') ? row.fillStamp : undefined;
    } catch (err) {
      log(`${item.symbol}: armed entry: its order's row could not be read (${err.message}); its fill's stamp is inferred`, 'error');
      return undefined;
    }
  };
  // A fill's check and measures on the push's extreme since the arm, as known by the fill (barsByFill: never a bar
  // after it): past the plan's stop, from the extreme, past its trigger, and the push's extension. No fill time: the
  // extreme unknown (its measures null; the check on the fill price alone).
  // Its stamp is its order row's (search_orders fillStamp, a replay server's): "bar-close" (or, with none, a stamp on a
  // bar boundary or any whole minute) puts its measures at bar resolution (resolution "bar"), the fill's bar read from its open to the fill
  // price; "trade" at tick resolution.
  const settled = (s, fill, fillMs, stamp) => {
    const known = barsByFill(bars, fillMs, fill, barMs, { printed: stamp === 'trade' });
    const push = known ? AE.pushExtreme(known.bars, { side: s.auth.side, level: s.auth.level.price, zoneTicks: Infinity, tick, from: Date.parse(s.auth.at) }) : null;
    const check = AE.fillCheck({ auth: s.auth, fill, extreme: push ? push.extreme : null });
    // No stamp (a touch-model replay writes none, a live server none, or the row read failed): a fill on any whole
    // minute is taken as a bar close (the bar rule stamps at its 1m bar's close, whatever bars the pass reads).
    const bar = stamp === 'bar-close' || (stamp === undefined && known !== null && (known.boundary || fillMs % MINUTE === 0));
    return { check, measures: { extremeTicks: push ? pastTicks(s.auth.side, fill, push.extreme, tick) : null, ...fillMeasures(s, fill, push, tick), ...(bar ? { resolution: 'bar' } : {}) } };
  };
  // A placed plan: its order working, filled, or gone.
  for (const s of placed(home, { account, root })) {
    const w = working(s.auth.id);
    // Its order id learned from the working order (its tag) when the placement's reply never said it (a lost or errored
    // reply after the send, or a store from before 'placed'): a fill between passes is then still matched to it.
    if (w && w.id !== undefined && w.id !== null && !(s.placed && (s.placed.orderId !== null || s.placed.shadow))) {
      // The trigger it placed, when the store has it; else the working order's own, by its type.
      const trigger = s.placed && isPrice(s.placed.trigger) ? s.placed.trigger : triggerOf(w);
      AS.record(home, { kind: 'placed', id: s.auth.id, at: now.toISOString(), orderId: w.id, shadow: false, trigger });
      s.placed = { at: now.toISOString(), orderId: Number(w.id), shadow: false, trigger };
    }
    if (w) {
      // The price, expiry and no-cycle cancels first, with no broker read; the tape is read only for a flowAgainst.
      let step = noCycles ? { action: 'cancel', why: 'no cycle may run (the kill switch, or outside the sessions)' } : AE.watchStep({ auth: s.auth, working: w, bars, price, now, tick });
      if (step.action !== 'cancel' && s.auth.flowAgainst) step = AE.watchStep({ auth: s.auth, working: w, bars, price, now, tick, flow: await flowFor({ client, item, auth: s.auth, tick, log, now }) });
      if (step.action !== 'cancel') continue;
      await client.cancelOrder(account, w.id);
      AS.record(home, { kind: 'cancelled', id: s.auth.id, at: now.toISOString(), why: step.why });
      log(`${item.symbol}: cancelled the armed entry ${w.id}: ${step.why}`);
      emit('armed_cancelled', { symbol: item.symbol, id: s.auth.id, orderId: w.id, why: step.why });
      return { action: 'cancel', id: s.auth.id, why: step.why };
    }
    // Its fill: a position on the family on the plan's side that opened at or after the placement (never an earlier or an
    // unrelated one). None, and no working order a pass after the placement: the order went another way (cancelled at the
    // plan's expiry, as a leftover, in shadow never sent, or filled and closed between passes): settled as cancelled, so
    // a later position is never counted as its fill.
    const usedMs = Date.parse(s.used.at);
    const pos = (positions || []).find(p => p && famOf(p.contractId) === root && isOpen(p) && Number(p.type) === (s.auth.side === 'short' ? 2 : 1)
      && !(Date.parse(p.creationTimestamp) < usedMs - 1000));
    if (!pos) {
      // Filled and closed between passes (its bracket hit before this pass saw a position): the broker's opening fill on
      // the plan's side since the placement is its fill, counted filled, never a miss (owner 2026-12-13).
      const between = await fillBetween({ client, account, placed: s.placed, usedMs, log, symbol: item.symbol });
      if (between) {
        const { check, measures } = settled(s, between.price, between.ms, await stampOf(s));
        AS.record(home, { kind: 'filled', id: s.auth.id, at: now.toISOString(), fill: between.price, ...measures, pastInvalidation: check.pastInvalidation, closedBetweenPasses: true });
        log(`${item.symbol}: the armed entry ${s.auth.id} filled at ${between.price} and closed between passes (its bracket): counted filled`);
        emit('armed_filled', { symbol: item.symbol, id: s.auth.id, fill: between.price, closedBetweenPasses: true });
        return { action: 'filled', id: s.auth.id, why: check.pastInvalidation ? check.why : null, closedBetweenPasses: true, ...(check.pastInvalidation ? { pastInvalidation: true } : {}) };
      }
      // Only after the plan's expiry plus a minute: its order is cancelled by then, so a fill would show as a position
      // (a lagging position read is never taken for a cancel).
      if (now.getTime() >= Date.parse(s.auth.expiresAt) + MINUTE) {
        const why = 'its order is no longer working and no fill is matched to it (cancelled elsewhere, never sent in shadow, or filled and closed between passes)';
        AS.record(home, { kind: 'cancelled', id: s.auth.id, at: now.toISOString(), why });
        log(`${item.symbol}: the armed plan ${s.auth.id} is settled: ${why}`);
      }
      continue;
    }
    // Filled: the fill price and the push's extreme by the fill (the position's opening time), against the plan's stop.
    // Counted, never closed.
    const fill = pos && Number.isFinite(Number(pos.averagePrice)) ? Number(pos.averagePrice) : null;
    const { check, measures } = settled(s, fill, Date.parse(pos.creationTimestamp), await stampOf(s));
    AS.record(home, { kind: 'filled', id: s.auth.id, at: now.toISOString(), fill, ...measures, pastInvalidation: check.pastInvalidation });
    if (!check.pastInvalidation) { emit('armed_filled', { symbol: item.symbol, id: s.auth.id, fill }); return { action: 'filled', id: s.auth.id, why: null }; }
    log(`${item.symbol}: the armed entry ${s.auth.id} filled past invalidation (${check.why}); its bracket stop protects it, no market order`, 'error');
    emit('armed_filled_past_invalidation', { symbol: item.symbol, id: s.auth.id, fill, why: check.why });
    return { action: 'filled', id: s.auth.id, why: check.why, pastInvalidation: true };
  }
  // A live (unplaced) plan: place it at the push, or wait. No placement while no cycle may run, or with a position open.
  const auth = AS.live(home, { account, root, now });
  if (!auth || noCycles || open || noPlace) return null;
  // Every price rule first, with no broker read; the tape is read only when the flowCondition is all that is left.
  let step = AE.watchStep({ auth, working: null, bars, price, now, tick });
  if (step.action === 'none' && auth.flowCondition && step.why === 'the plan\'s flowCondition does not hold') step = AE.watchStep({ auth, working: null, bars, price, now, tick, flow: await flowFor({ client, item, auth, tick, log, now }) });
  if (step.action === 'void') {
    AS.record(home, { kind: 'cancelled', id: auth.id, at: now.toISOString(), why: step.why });
    log(`${item.symbol}: the armed plan ${auth.id} is void before placement: ${step.why}`);
    emit('armed_void', { symbol: item.symbol, id: auth.id, why: step.why });
    return { action: 'void', id: auth.id, why: step.why };
  }
  if (step.action !== 'place') return null;
  if (step.push) AS.record(home, { kind: 'push', id: auth.id, at: now.toISOString(), extreme: step.push.extreme });
  const o = step.order;
  const price0 = o.type === 'stop' ? { stopPrice: o.stopPrice } : { limitPrice: o.limitPrice };
  const args = {
    accountId: Number(account), contractId: item.contractId, side: auth.side === 'long' ? 'buy' : 'sell', type: o.type, ...price0, size: o.size,
    stopLossBracket: { ticks: o.stopTicks, type: 'stop' }, takeProfitBracket: { ticks: o.targetTicks, type: 'limit' }, customTag: `${TAG}${auth.id}`,
    rationale: `setup:${auth.setup || 'trade_lifecycle'} ${auth.side} [armed] ${auth.id}, the ${auth.kind === 'limit' ? 'limit' : 'confirming entry'} at ${auth.level.price}, stop ${auth.stop}`,
  };
  let res;
  try {
    res = await client.placeArmed(account, args);
  } catch (err) {
    // Void (a trade or a loss since the arm): the plan is cancelled, never retried; a new arm is needed after the review.
    if (/void: a trade or a loss since the arm/.test(err.message)) {
      AS.record(home, { kind: 'cancelled', id: auth.id, at: now.toISOString(), why: 'void: a trade or a loss since the arm' });
      log(`${item.symbol}: the armed entry ${auth.id} is void (a trade or a loss since the arm): cancelled`);
      return { action: 'void', id: auth.id, why: err.message };
    }
    // Spent (the gateway marks it used before the send: a reply lost, late or refused after that): never sent again, so
    // never two orders on one plan; a working order it did place is still found by its tag and managed above.
    const spent = (AS.states(home).get(auth.id) || {}).used;
    log(`${item.symbol}: the armed entry ${auth.id} was not placed (${err.message}); ${spent ? 'its authorization is spent (single use): never sent again' : 'the next pass tries again while the plan lives'}`, 'error');
    return { action: 'refused', id: auth.id, why: err.message, spent: Boolean(spent) };
  }
  const shadow = Boolean(res && res.shadow);
  // The broker's order id (a fill between passes is matched to it, never to another order's fill), or shadow (never sent).
  AS.record(home, { kind: 'placed', id: auth.id, at: now.toISOString(), orderId: res && res.orderId !== undefined ? res.orderId : null, shadow, trigger: triggerOf(o) });
  log(`${item.symbol}: ${shadow ? 'would place (shadow, not sent)' : 'placed'} the armed entry ${auth.id}: ${step.why}; ${o.type} ${o.stopPrice ?? o.limitPrice}, brackets ${o.stopTicks}/${o.targetTicks} ticks`);
  emit(shadow ? 'armed_shadow' : 'armed_placed', { symbol: item.symbol, id: auth.id, type: o.type, price: o.stopPrice ?? o.limitPrice, size: o.size, stopTicks: o.stopTicks, targetTicks: o.targetTicks });
  return { action: shadow ? 'shadow' : 'place', id: auth.id, why: step.why, order: args };
}

module.exports = { TAG, armedPass, flowFor, triggerOf };
