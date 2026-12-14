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
 *     caller moves it to the nearest level that can rest, one tick beyond the
 *     close (restAfter; the owner's rule: trailing only modifies the existing
 *     stop, never a market order).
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
 * when it tightens the `resting` one and can rest with the market at `price` (the bar's close: canRest). When the bar
 * already traded through the wanted level (`through`: the step's `close`, the trail saying to be out) or the market is at
 * or through it, the nearest level that can rest instead: one tick beyond `price` on the protective side (exitStop), when
 * that tightens the resting stop; otherwise the resting stop stays. Never looser, never at or through the market: never a
 * market order in effect, and never the stop left at a level the bar already went through.
 */
function restAfter(resting, wanted, price, sign, tickSize, through = false) {
  if (typeof wanted !== 'number' || !Number.isFinite(wanted) || !(sign * (wanted - resting) > 0)) return resting;
  if (!through && canRest(wanted, price, sign, tickSize)) return wanted;
  const near = exitStop(price, sign, tickSize);
  return near !== null && sign * (near - resting) > 0 ? near : resting;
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

/**
 * The protective stops' plan for one move to `target` (the live runner's; algoTraderAI's per-tranche brackets: every
 * stop is a live broker stop and each is modified, never a market order). `stops`: [{ id, price, size }], in the order
 * the account lists them. Returns:
 *   loosest  the loosest stop's price (the resting floor the trail reads), null with none
 *   move     every stop looser than `target` by a tick or more, [{ id, from }]
 *   over     the stops' sizes exceed the position's `size` in total (they could reverse it when they fire)
 *   cuts     anti-flip, when over: each stop cut, in list order, to what the stops before it leave of the position
 *            [{ id, from, to }] (modify_order on its size, never a new order)
 *   idle     the ids with nothing left of the position (never cancelled here: the bracket invariant trims them)
 */
function stopPlan(stops, { target, size, sign, tickSize }) {
  const list = (stops || []).filter(o => o && Number.isFinite(o.price));
  const loosest = list.length ? list.reduce((m, o) => (sign * (o.price - m) < 0 ? o.price : m), list[0].price) : null;
  const move = Number.isFinite(target) ? list.filter(o => sign * (target - o.price) >= tickSize - 1e-9).map(o => ({ id: o.id, from: o.price })) : [];
  const total = list.reduce((n, o) => n + (Number(o.size) || 0), 0);
  const over = Number.isFinite(size) && total > size;
  const cuts = [];
  const idle = [];
  if (over) {
    let left = size;
    for (const o of list) {
      const share = Math.max(0, Math.min(Number(o.size) || 0, left));
      left -= share;
      if (share === 0) idle.push(o.id);
      else if (share < Number(o.size)) cuts.push({ id: o.id, from: Number(o.size), to: share });
    }
  }
  return { loosest, move, cuts, idle, over };
}

/**
 * The price a protective stop is set against at send time, from a fresh quote ({ bid, ask, last }): a long's bid (its
 * sell stop rests under it), a short's ask, else the last trade; null when none is a price (the caller falls back to
 * the last close). Bounded by `close` (the last bar's, when a price) on the protective side: a long's the lower of the
 * two, a short's the higher, so a stale quote beyond the close (a frozen feed) never sets the stop through the market.
 */
function quotePrice(quote, sign, close) {
  if (!quote || typeof quote !== 'object' || (sign !== 1 && sign !== -1)) return null;
  const ok = x => typeof x === 'number' && Number.isFinite(x) && x > 0;
  const side = sign > 0 ? quote.bid : quote.ask;
  const q = ok(side) ? side : ok(quote.last) ? quote.last : null;
  if (q === null || !ok(close)) return q;
  return sign > 0 ? Math.min(q, close) : Math.max(q, close);
}

module.exports = { trailStep, snapStop, canRest, restAfter, exitStop, stopPlan, quotePrice };
