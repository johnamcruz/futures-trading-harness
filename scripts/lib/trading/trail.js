'use strict';

/**
 * Trailing exit for trend-following setups, the same rule live and in the
 * backtest (the original bot's exit_manager.manage_trail, without the PPO
 * policy): hold the initial stop until the trade's best price reaches
 * `trailActivateR`, then keep the stop `trailGivebackR` behind that best
 * price. 1R is the initial stop distance.
 *
 * Called once per closed bar while a trade is open:
 *   - the peak follows the bar's favorable extreme (high for longs, low for
 *     shorts), so intra-bar spikes count;
 *   - the stop only ratchets toward the market, snapped to the tick on the
 *     safe side (down for a long's stop, up for a short's);
 *   - if the same bar's unfavorable extreme already crossed the tightened
 *     stop, the step says so (`close`, the bar's close): the new stop wasn't
 *     resting yet when price went through it. Only with no working stop is
 *     that a close at market (the live runner); with a stop resting, every
 *     caller rests the new level only where it can (restAfter: beyond the
 *     close) and otherwise keeps the resting stop and retries on the next bar
 *     (the owner's rule: trailing only modifies the existing stop).
 */

/** Round a stop to the tick on the safe side: below for a long, above for a short. */
function snapStop(price, sign, tick) {
  const n = price / tick;
  const eps = 1e-9;
  return Math.round((sign > 0 ? Math.floor(n + eps) : Math.ceil(n - eps)) * tick * 1e9) / 1e9;
}

/**
 * @param trade { sign: 1|-1, entry, risk (price), stop, peakR }
 * @param bar { h, l, c }
 * @param plan { trailActivateR, trailGivebackR }
 * @returns { stop, peakR, active, close: null | { price, reason: 'trail' } }
 */
function trailStep(trade, bar, plan, tickSize) {
  const { sign, entry, risk } = trade;
  const fav = sign > 0 ? bar.h : bar.l;
  const peakR = Math.max(trade.peakR || 0, (sign * (fav - entry)) / risk);
  let stop = trade.stop;
  const active = plan.trailActivateR !== null && plan.trailActivateR !== undefined && peakR >= plan.trailActivateR;
  if (active) {
    const cap = entry + sign * (peakR - plan.trailGivebackR) * risk;
    const tightest = sign > 0 ? Math.max(stop, cap) : Math.min(stop, cap);
    const snapped = snapStop(tightest, sign, tickSize);
    stop = sign > 0 ? Math.max(trade.stop, snapped) : Math.min(trade.stop, snapped);
    const unfav = sign > 0 ? bar.l : bar.h;
    if (stop !== trade.stop && (sign > 0 ? unfav <= stop : unfav >= stop)) {
      return { stop, peakR, active, close: { price: bar.c, reason: 'trail' } };
    }
  }
  return { stop, peakR, active, close: null };
}

/**
 * Whether a protective stop at `stop` can rest with the market at `price` (a long's sell stop below it, a short's buy stop
 * above it), tick-snapped on the safe side first. One at or through the market would fill at once: a market order in
 * effect, which the live runner never sends to trail (the owner's rule: trailing only modifies the existing stop). The
 * runner keeps the resting stop and retries the move on the next bar (algoTraderAI's _update_broker_trailing_stop: snap,
 * keep the last confirmed level on a failed move, retry).
 */
function canRest(stop, price, sign, tickSize) {
  if (![stop, price, tickSize].every(x => typeof x === 'number' && Number.isFinite(x)) || !(tickSize > 0) || (sign !== 1 && sign !== -1)) return false;
  const eps = 1e-9;
  return sign * (price - snapStop(stop, sign, tickSize)) > eps;
}

/**
 * The stop resting after a bar's step, the same rule live and in every simulator: the `wanted` level (the step's stop)
 * when it tightens the `resting` one and can rest with the market at `price` (the bar's close: canRest); otherwise the
 * resting stop stays and the move waits for the next bar, which steps again from the kept peak. Never a market order.
 */
function restAfter(resting, wanted, price, sign, tickSize) {
  if (typeof wanted !== 'number' || !Number.isFinite(wanted) || !(sign * (wanted - resting) > 0)) return resting;
  return canRest(wanted, price, sign, tickSize) ? wanted : resting;
}

/**
 * The exit stop: one tick beyond `price` on the losing side (a long's under it, a short's over it), snapped on the safe
 * side, so it always rests at that price. The time stop and the previous-high close tighten the resting stop to it with
 * a modify (never a market order); null when the inputs are not a price, a tick and a side.
 */
function exitStop(price, sign, tickSize) {
  if (![price, tickSize].every(x => typeof x === 'number' && Number.isFinite(x)) || !(tickSize > 0) || (sign !== 1 && sign !== -1)) return null;
  return snapStop(price - sign * tickSize, sign, tickSize);
}

module.exports = { trailStep, snapStop, canRest, restAfter, exitStop };
