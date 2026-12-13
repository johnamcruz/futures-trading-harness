'use strict';

/**
 * The runner's side of armed entries (trading/armed-entry.js), once per pass per symbol, behind the runner config's
 * armedEntries ("on", or "shadow": the same steps, the gateway sends nothing), the same code live and in a replay. Its
 * inputs are the closed bars of the pass and the account read:
 *
 *   - a live authorization (armed in a cycle, not yet placed): its watcher step (watchStep). Place: the push extreme is
 *     recorded for the gate (armed-store.js push), then the trailing stop-entry goes through the gateway (the gate checks
 *     it against the authorization and every market-state rule; the gateway spends the authorization). None: wait.
 *   - a placed one still working (its order's customTag fth-armed:<id>): cancelled when the plan dies (watchStep cancel:
 *     expired, the invalidation or the plan's stop crossed, the push out of the level's zone), and whenever no cycle may
 *     run (the kill switch, outside the sessions: noCycles), never left resting.
 *   - a placed one that filled (a position on the family, its order gone): fillCheck once (fail closed): the push's
 *     extreme reached the plan's stop, or the fill beyond it, closes the position at once, recorded "filled past
 *     invalidation"; else recorded filled. The position's management is then the runner's, as any composed entry's.
 *
 *   TAG                                      the placed order's customTag prefix
 *   armedPass({ home, client, account, item, orders, positions, now, noCycles, tick, log, emit })   one pass; resolves
 *                                            to the action taken ({ action, id, why } or null). client: { placeArmed(account,
 *                                            args), cancelOrder(account, id), closePosition(account, contractId) }
 */

const AE = require('./armed-entry');
const AS = require('./armed-store');
const { familyRoot } = require('./contracts');
const { contractRoot } = require('./journal');
const { isOpen } = require('./positions');

const TAG = 'fth-armed:';
const famOf = id => familyRoot(contractRoot(String(id || '')));

/** The armed plans of this account and family that were placed and are not yet settled (not cancelled, not filled-checked). */
function placed(home, { account, root }) {
  return [...AS.states(home).values()].filter(s => s.used && !s.cancelled && !s.filled && s.auth.account === String(account) && s.auth.root === root);
}

async function armedPass({ home, client, account, item, orders = [], positions = [], now, noCycles = false, tick, log = () => {}, emit = () => {} }) {
  const root = famOf(item.contractId);
  const bars = Array.isArray(item.bars) ? item.bars : [];
  const price = bars.length ? Number(bars[bars.length - 1].c) : null;
  const working = id => (orders || []).find(o => o && String(o.customTag || '') === `${TAG}${id}`) || null;
  const open = (positions || []).some(p => p && famOf(p.contractId) === root && isOpen(p));
  // A placed plan: its order working, filled, or gone.
  for (const s of placed(home, { account, root })) {
    const w = working(s.auth.id);
    if (w) {
      const step = noCycles ? { action: 'cancel', why: 'no cycle may run (the kill switch, or outside the sessions)' } : AE.watchStep({ auth: s.auth, working: w, bars, price, now, tick });
      if (step.action !== 'cancel') continue;
      await client.cancelOrder(account, w.id);
      AS.record(home, { kind: 'cancelled', id: s.auth.id, at: now.toISOString(), why: step.why });
      log(`${item.symbol}: cancelled the armed entry ${w.id}: ${step.why}`);
      emit('armed_cancelled', { symbol: item.symbol, id: s.auth.id, orderId: w.id, why: step.why });
      return { action: 'cancel', id: s.auth.id, why: step.why };
    }
    if (!open) continue;
    // Filled: the push's final extreme from the bars since the arm, against the plan's stop (fail closed).
    const push = AE.pushExtreme(bars, { side: s.auth.side, level: s.auth.level.price, zoneTicks: Infinity, tick, from: Date.parse(s.auth.at) });
    const check = AE.fillCheck({ auth: s.auth, fill: null, extreme: push ? push.extreme : null });
    AS.record(home, { kind: 'filled', id: s.auth.id, at: now.toISOString(), pastInvalidation: check.flatten });
    if (!check.flatten) return { action: 'filled', id: s.auth.id, why: null };
    await client.closePosition(account, item.contractId);
    log(`${item.symbol}: closed the armed entry's position at once: ${check.why}`, 'error');
    emit('armed_filled_past_invalidation', { symbol: item.symbol, id: s.auth.id, why: check.why });
    return { action: 'flatten', id: s.auth.id, why: check.why };
  }
  // A live (unplaced) plan: place it at the push, or wait. No placement while no cycle may run, or with a position open.
  const auth = AS.live(home, { account, root, now });
  if (!auth || auth.kind !== 'confirm-stop' || noCycles || open) return null;
  const step = AE.watchStep({ auth, working: null, bars, price, now, tick });
  if (step.action !== 'place') return null;
  const push = AE.pushExtreme(bars, { side: auth.side, level: auth.level.price, zoneTicks: AE.PARAMS.zoneTicks, tick, from: Date.parse(auth.at) });
  AS.record(home, { kind: 'push', id: auth.id, at: now.toISOString(), extreme: push.extreme });
  const o = step.order;
  const args = {
    accountId: Number(account), contractId: item.contractId, side: auth.side === 'long' ? 'buy' : 'sell', type: 'trailing_stop', trailPrice: o.trailPrice, size: o.size,
    stopLossBracket: { ticks: o.stopTicks, type: 'stop' }, customTag: `${TAG}${auth.id}`,
    rationale: `setup:trade_lifecycle ${auth.side} [armed] ${auth.id}, the confirming entry at ${auth.level.price}, stop ${auth.stop}`,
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
    log(`${item.symbol}: the armed entry ${auth.id} was not placed (${err.message}); the next pass tries again while the plan lives`, 'error');
    return { action: 'refused', id: auth.id, why: err.message };
  }
  const shadow = Boolean(res && res.shadow);
  log(`${item.symbol}: ${shadow ? 'would place (shadow, not sent)' : 'placed'} the armed entry ${auth.id}: ${step.why}; trailPrice ${o.trailPrice}, stop bracket ${o.stopTicks} ticks`);
  emit(shadow ? 'armed_shadow' : 'armed_placed', { symbol: item.symbol, id: auth.id, trailPrice: o.trailPrice, size: o.size, stopTicks: o.stopTicks });
  return { action: shadow ? 'shadow' : 'place', id: auth.id, why: step.why, order: args };
}

module.exports = { TAG, armedPass };
