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
 * effect, which the live runner never sends to trail (the owner's rule: trailing only modifies the existing stop). A
 * level that can't rest (or that a bar already went through) is replaced by the nearest one that can, a tick beyond the
 * market (restAfter); with nothing tighter than the resting stop there, the resting stop stays. A modify that fails
 * keeps the last confirmed level, and the move is retried on the next bar.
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
 * The protective stops' plan for one move to `target` (the live runner's; per-tranche brackets: every stop is a live
 * broker stop and each is modified, never a market order). `stops`: [{ id, price, size, fixed }], in the order the
 * account lists them; `price` NaN when unknown, `fixed` for a stop the trail never modifies (a trailing stop). A stop
 * listed twice (one id, the same price, size and kind) is one stop. Returns:
 *   loosest     the loosest known, movable stop's price (the resting floor the trail reads), null with none
 *   move        every known, movable stop looser than `target` by a tick or more, [{ id, from }]
 *   over        every stop's size (known price or not, fixed or not) exceeds the position's listed `size` in total:
 *               sizes are the bracket invariant's (runner.js ensureProtected); the trail never resizes
 *   held        over or unreadable: every known, movable stop looser than `target` the trail leaves at its level,
 *               [{ id, from }]
 *   covered     the stops' total size, null when unreadable
 *   unreadable  null, or { stops, listed }: the ids of the stops whose size is not a number above 0 (or that are listed
 *               twice with different prices, sizes or kinds), and whether the listed size is not a number above 0.
 *               Then the coverage can't be read: nothing moves (a size read as 0 would let an oversized set of stops
 *               move to the market, a flip when they fire), every looser stop is held.
 * Over, the trail moves only the tightest stops whose sizes sum to at most the listed size, less what the fixed and
 * unknown-priced stops cover (they may be anywhere; a trailing stop tightens at the broker): an oversized stop moved to
 * the market flips the position when it fires, and the late-fill evidence that may explain the excess over-counts (a
 * fill with no order id counted twice, an exit fill listed after the position read), so it never moves a stop. Tightest
 * first (the larger first at one level, then the account's order) keeps the same stops bar after bar (the ones moved
 * are the tightest); a tighter stop that doesn't fit blocks every looser one (it fires first). The floor is then the
 * loosest of those moved; with none (or unreadable), the loosest of all.
 */
function stopPlan(stops, { target, size, sign, tickSize }) {
  // A size: a number above 0 (a numeric string is one); missing, null, blank, NaN, 0 or under 0 is not.
  const sizeOf = v => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  // One stop per id (a row listed twice); rows of one id that disagree can't be read. A row with no id is its own.
  const byId = new Map();
  const all = [];
  const bad = new Set();
  for (const o of (stops || []).filter(Boolean)) {
    const key = o.id === undefined || o.id === null ? null : String(o.id);
    const seen = key === null ? null : byId.get(key);
    if (!seen) { if (key !== null) byId.set(key, o); all.push(o); continue; }
    if (!(Object.is(Number(seen.price), Number(o.price)) && Object.is(sizeOf(seen.size), sizeOf(o.size)) && Boolean(seen.fixed) === Boolean(o.fixed))) bad.add(seen);
  }
  for (const o of all) if (sizeOf(o.size) === null) bad.add(o);
  // Floor and moves: the stops with a known price the trail may modify; coverage: every stop (one whose price is
  // unknown, or a fixed one such as a trailing stop, still protects its size).
  const list = all.filter(o => !o.fixed && Number.isFinite(o.price));
  const loosestOf = l => (l.length ? l.reduce((m, o) => (sign * (o.price - m) < 0 ? o.price : m), l[0].price) : null);
  const looser = o => Number.isFinite(target) && sign * (target - o.price) >= tickSize - 1e-9;
  const listed = sizeOf(size);
  if (bad.size || listed === null) {
    const held = list.filter(looser).map(o => ({ id: o.id, from: o.price }));
    return { loosest: loosestOf(list), move: [], over: false, held, covered: null, unreadable: { stops: all.filter(o => bad.has(o)).map(o => o.id), listed: listed === null } };
  }
  const covered = all.reduce((n, o) => n + sizeOf(o.size), 0);
  const over = covered > listed;
  let trailed = list;
  if (over) {
    let room = listed - all.filter(o => !list.includes(o)).reduce((n, o) => n + sizeOf(o.size), 0);
    const order = list.map((o, i) => ({ o, i })).sort((a, b) => sign * (b.o.price - a.o.price) || sizeOf(b.o.size) - sizeOf(a.o.size) || a.i - b.i).map(x => x.o);
    trailed = [];
    let blockedAt = null;
    for (const o of order) {
      if (blockedAt !== null && o.price !== blockedAt) break;
      const n = sizeOf(o.size);
      if (n <= room) { trailed.push(o); room -= n; } else if (blockedAt === null) blockedAt = o.price;
    }
  }
  const loosest = loosestOf(trailed.length ? trailed : list);
  const move = list.filter(o => trailed.includes(o) && looser(o)).map(o => ({ id: o.id, from: o.price }));
  const held = over ? list.filter(o => !trailed.includes(o) && looser(o)).map(o => ({ id: o.id, from: o.price })) : [];
  return { loosest, move, over, held, covered, unreadable: null };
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
