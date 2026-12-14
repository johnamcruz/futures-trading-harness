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
 *   armedPass({ home, client, account, item, orders, positions, now, noCycles, tick, log, emit })   one pass; resolves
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
 * size-weighted price { price }, or null (none; a shadow placement, never sent; no order id known; or no fills read:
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
  return { price: own.reduce((a, x) => a + Number(x.price) * Number(x.size), 0) / size };
}

async function armedPass({ home, client, account, item, orders = [], positions = [], now, noCycles = false, noPlace = false, tick, log = () => {}, emit = () => {} }) {
  const root = famOf(item.contractId);
  const bars = Array.isArray(item.bars) ? item.bars : [];
  const price = bars.length ? Number(bars[bars.length - 1].c) : null;
  const working = id => (orders || []).find(o => o && String(o.customTag || '') === `${TAG}${id}`) || null;
  const open = (positions || []).some(p => p && famOf(p.contractId) === root && isOpen(p));
  // A placed plan: its order working, filled, or gone.
  for (const s of placed(home, { account, root })) {
    const w = working(s.auth.id);
    // Its order id learned from the working order (its tag) when the placement's reply never said it (a lost or errored
    // reply after the send, or a store from before 'placed'): a fill between passes is then still matched to it.
    if (w && w.id !== undefined && w.id !== null && !(s.placed && (s.placed.orderId !== null || s.placed.shadow))) {
      AS.record(home, { kind: 'placed', id: s.auth.id, at: now.toISOString(), orderId: w.id, shadow: false });
      s.placed = { at: now.toISOString(), orderId: Number(w.id), shadow: false };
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
        const push = AE.pushExtreme(bars, { side: s.auth.side, level: s.auth.level.price, zoneTicks: Infinity, tick, from: Date.parse(s.auth.at) });
        const check = AE.fillCheck({ auth: s.auth, fill: between.price, extreme: push ? push.extreme : null });
        const extremeTicks = push && tick > 0 ? Math.round((s.auth.side === 'short' ? push.extreme - between.price : between.price - push.extreme) / tick) : null;
        AS.record(home, { kind: 'filled', id: s.auth.id, at: now.toISOString(), fill: between.price, extremeTicks, pastInvalidation: check.pastInvalidation, closedBetweenPasses: true });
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
    // Filled: the fill price and the push's final extreme since the arm, against the plan's stop. Counted, never closed.
    const fill = pos && Number.isFinite(Number(pos.averagePrice)) ? Number(pos.averagePrice) : null;
    const push = AE.pushExtreme(bars, { side: s.auth.side, level: s.auth.level.price, zoneTicks: Infinity, tick, from: Date.parse(s.auth.at) });
    const check = AE.fillCheck({ auth: s.auth, fill, extreme: push ? push.extreme : null });
    const extremeTicks = fill !== null && push && tick > 0 ? Math.round((s.auth.side === 'short' ? push.extreme - fill : fill - push.extreme) / tick) : null;
    AS.record(home, { kind: 'filled', id: s.auth.id, at: now.toISOString(), fill, extremeTicks, pastInvalidation: check.pastInvalidation });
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
  AS.record(home, { kind: 'placed', id: auth.id, at: now.toISOString(), orderId: res && res.orderId !== undefined ? res.orderId : null, shadow });
  log(`${item.symbol}: ${shadow ? 'would place (shadow, not sent)' : 'placed'} the armed entry ${auth.id}: ${step.why}; ${o.type} ${o.stopPrice ?? o.limitPrice}, brackets ${o.stopTicks}/${o.targetTicks} ticks`);
  emit(shadow ? 'armed_shadow' : 'armed_placed', { symbol: item.symbol, id: auth.id, type: o.type, price: o.stopPrice ?? o.limitPrice, size: o.size, stopTicks: o.stopTicks, targetTicks: o.targetTicks });
  return { action: shadow ? 'shadow' : 'place', id: auth.id, why: step.why, order: args };
}

module.exports = { TAG, armedPass, flowFor };
