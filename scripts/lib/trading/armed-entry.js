'use strict';

/**
 * Armed entries (docs/EXPERT-READS.md step 3, "Accurate and confirmed"): the model decides before price arrives, code
 * executes at the reaction. The rules here are pure; the gate and the runner call them.
 *
 * The pre-authorized plan. In a normal cycle, before price reaches the level, the head trader arms a plan: the level it
 * cited, the side, the kind, the size and the stop (both from the existing rules: position sizing, and the compose stop
 * rules with their tick floor, unchanged: the owner locked stop placement on 2026-10-28), the invalidation and the expiry. Every cycle-only check runs then
 * (compose_check, the skills loaded, phase 2, the executor's checks), and the gate records an AUTHORIZATION for exactly
 * that plan (authorize): single use, bound to the account, the contract's family, the side, the size, the level and the
 * kind, dead at its expiry. At the touch the runner's code places the order the plan describes, and the gate checks the
 * placement against the authorization (every term must match) PLUS every price- and time-dependent rule (placementProblems,
 * and the gate's own market-state checks: position, daily loss, the kill switch, the window, news). No authorization, a
 * used or expired one, or any mismatch: refused. Nothing is loosened: the reasoning checks run earlier, at the arm, and
 * every market-state check still runs at the placement.
 *
 * Kinds:
 *   confirm-stop   the confirming stop-entry (the primary kind): after the push into the level makes its extreme inside
 *                  the level's zone, a stop-entry confirmTicks off the extreme (a long: above the low), the confirmation
 *                  defined at tick level: the watcher trails it as the extreme extends (its input the prints, or the
 *                  quotes, as the broker streams them), so it fills once price has turned confirmTicks off the extreme. Its stop is the plan's (the existing rules'); the order class only checks
 *                  that it lies beyond the push extreme, else refuses: never widened. It fills only if price turns.
 *   limit          a plain resting limit at the level, only for a read already confirmed before price arrives: the plan
 *                  says what confirmed it (`confirmed`, required).
 * `condition` is the slot for the tape-conditioned trigger (docs/EXPERT-READS.md step 4): always null until that is built;
 * a plan stating one is refused.
 *
 * Distances: K (params.chaseTicks) is measured from the cited level for a limit or market entry (chaseProblem) and from
 * the push extreme for a confirm-stop (placementProblems: triggerFromExtremeTicks), the coordinator's ruling.
 *
 *   PARAMS, KINDS                                          config/runner.json armed; the kinds
 *   armProblems(plan, { price, tick, now, params })        what refuses arming the plan ([] when it stands)
 *   authorize(plan, { at, account, root, record })          the authorization record (single use) for a standing plan
 *   pushExtreme(bars, { side, level, zoneTicks, tick, from })   the push's extreme in the level's zone since `from`:
 *                                                           { extreme, bar } or null (no touch yet, or out of the zone)
 *   confirmOrder(auth, push, { tick, params })              the confirm-stop's order: { trigger, stop (the plan's), stopTicks }
 *   placementProblems(auth, order, { now, price, push, tick, account, root, params })   every term matched and every
 *                                                           price rule at the placement ([] when it may go)
 *   chaseProblem({ side, entry, level, tick, params })      a limit or market entry more than K past its cited level
 *   lateStopEntry({ side, trigger, price, tick })           a stop-entry whose trigger price has already reached: it
 *                                                           would fill at once (a chase), or null
 *   watchStep({ auth, working, bars, price, now, tick, params })   the runner's code watcher on each closed 1m bar, for
 *                                                           a live confirm-stop authorization: { action: 'none' | 'place' |
 *                                                           'move' | 'cancel', why, order? } (place: the rule's order on
 *                                                           the push; move: a working trigger to the rule's new one as the
 *                                                           push makes a new extreme; cancel: expired, invalidated, or the
 *                                                           push left the zone with an order working). Pure.
 */

const PARAMS = require('../tunables').runner().armed; // config/runner.json armed
const KINDS = Object.freeze(['confirm-stop', 'limit']);
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const num = x => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const sign = side => (side === 'short' ? -1 : 1);
const onTick = (x, tick) => Math.round(x / tick) * tick;

/** What refuses arming `plan` now (fail closed: every term must be there and stand). */
function armProblems(plan, { price, tick, now, params = PARAMS }) {
  const p = isObj(plan) ? plan : {};
  const out = [];
  if (!['long', 'short'].includes(p.side)) out.push('the side (long or short) is required');
  if (!KINDS.includes(p.kind)) out.push(`the kind is one of ${KINDS.join(', ')}`);
  const level = isObj(p.level) ? num(p.level.price) : null;
  if (level === null) out.push('a cited level with its price is required (an armed entry is at a named level)');
  if (!(Number.isInteger(p.size) && p.size >= 1)) out.push('the size (whole contracts, 1 or more) is required');
  const expires = Date.parse(p.expiresAt);
  if (!Number.isFinite(expires)) out.push('an expiry is required');
  else if (expires <= now.getTime()) out.push('the expiry has passed');
  else if (expires - now.getTime() > params.maxExpiryMin * 60000) out.push(`the expiry is more than ${params.maxExpiryMin} minutes away`);
  const inv = num(p.invalidation);
  if (inv === null) out.push('the invalidation price is required');
  if (num(p.stop) === null) out.push('the stop (the existing stop rules\' price for the plan) is required');
  if (p.condition !== null && p.condition !== undefined) out.push('a tape condition is not built yet (docs/EXPERT-READS.md step 4): arm without one');
  if (!(tick > 0) || num(price) === null) out.push('the price now and the tick are needed to arm');
  if (out.length) return out;
  const s = sign(p.side);
  // The invalidation and the stop lie beyond the level on the losing side (a long at support: below it).
  if (!(s * (level - inv) > 0)) out.push(`the invalidation ${inv} is not beyond the level ${level} on the ${p.side}'s losing side`);
  if (!(s * (level - p.stop) > 0)) out.push(`the stop ${p.stop} is not beyond the level ${level} on the ${p.side}'s losing side`);
  // Price approaches the level from the trade's side and is within reach: not past it, not far away.
  const away = s * (price - level) / tick;
  if (away < -params.zoneTicks) out.push(`price ${price} is already ${Math.round(-away)} ticks through the level ${level}: the reaction is not at the level`);
  if (away > params.maxDistanceTicks) out.push(`price ${price} is ${Math.round(away)} ticks from the level ${level}, over ${params.maxDistanceTicks}: arm while price approaches`);
  if (p.kind === 'limit' && !(typeof p.confirmed === 'string' && p.confirmed.trim().length > 0)) out.push('a plain limit at the level needs the read that confirmed it before price arrives (confirmed); else arm the confirming stop-entry');
  // A plain limit only within the book's visible reach of price: deeper, its queue is unknown and it would fill only on a
  // trade through, the level breaking (the replay's queue model; the coordinator's ruling).
  if (p.kind === 'limit' && away > params.limitReachTicks) out.push(`a plain limit arms only within ${params.limitReachTicks} ticks of price (price is ${Math.round(away)} ticks from the level): arm the confirming stop-entry, or wait`);
  return out;
}

/** The authorization the gate records for a standing plan: single use, bound to its terms, dead at its expiry. */
function authorize(plan, { at, account, root, record = null }) {
  return {
    id: `${root}:${account}:${Date.parse(at)}`, at, account: String(account), root, record,
    side: plan.side, kind: plan.kind, size: plan.size, level: { name: plan.level.name || null, price: plan.level.price }, stop: plan.stop,
    invalidation: plan.invalidation, expiresAt: plan.expiresAt, confirmed: plan.confirmed || null, condition: null, used: false,
  };
}

/**
 * The push into the level since `from`: the extreme (a long's lowest low, a short's highest high) of the bars opened at
 * or after the first bar that reached the level's zone, and the bar that made it (the first such, on a tie). Null before
 * any bar reached the zone, or when the extreme has left the zone (the level broke: no reaction at it).
 */
function pushExtreme(bars, { side, level, zoneTicks, tick, from }) {
  const s = sign(side);
  const zone = zoneTicks * tick;
  const list = (Array.isArray(bars) ? bars : []).filter(b => isObj(b) && Date.parse(b.t) >= from && num(b.h) !== null && num(b.l) !== null)
    .sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  // The zone is reached when the bar's near end comes within `zone` of the level (a long's low down to level + zone).
  const first = list.findIndex(b => (s > 0 ? b.l <= level + zone : b.h >= level - zone));
  if (first < 0) return null;
  let bar = null;
  for (const b of list.slice(first)) if (!bar || (s > 0 ? b.l < bar.l : b.h > bar.h)) bar = b;
  const extreme = s > 0 ? bar.l : bar.h;
  if (Math.abs(extreme - level) > zone + 1e-9) return null;
  return { extreme, bar };
}

/** The confirm-stop's order from the push: the trigger confirmTicks off the extreme; the plan's own stop. */
function confirmOrder(auth, push, { tick, params = PARAMS }) {
  const s = sign(auth.side);
  const trigger = onTick(push.extreme + s * params.confirmTicks * tick, tick);
  return { trigger, stop: auth.stop, stopTicks: Math.round(Math.abs(trigger - auth.stop) / tick) };
}

/** A stop-entry whose trigger price has already reached (it would fill at once: a chase), else null. */
function lateStopEntry({ side, trigger, price, tick }) {
  const s = sign(side);
  if (s * (trigger - price) >= tick - 1e-9) return null;
  return `the stop-entry's trigger ${trigger} is not beyond price ${price} by a tick: it would fill at once, a chase, not a confirmation; let it wait for the turn or stand aside`;
}

/** A limit or market entry more than K ticks past its cited level in the trade's direction (the chase refusal), else null. */
function chaseProblem({ side, entry, level, tick, params = PARAMS }) {
  if (num(level) === null) return null;
  const past = sign(side) * (entry - level) / tick;
  if (past <= params.chaseTicks + 1e-9) return null;
  return `chase: the entry ${entry} is ${Math.round(past)} ticks past the level it cites (${level}), over ${params.chaseTicks}: the move has started. Arm at the level before price arrives, or stand aside.`;
}

/**
 * What refuses placing an armed order now (fail closed). The authorization: there, unused, alive, and every term the
 * order carries equal to it (account, contract family, side, size, kind; a limit at the level's price; a confirm-stop's
 * trigger and stop exactly the rule's on the push). The prices now: a confirm-stop's push extreme inside the level's
 * zone, its trigger beyond price, within triggerFromExtremeTicks of the extreme, the plan's stop beyond the extreme; the
 * invalidation not crossed. The gate's market-state checks (position, daily loss, kill switch, window, news) run beside.
 */
function placementProblems(auth, order, { now, price, push = null, tick, account, root, params = PARAMS }) {
  if (!isObj(auth)) return ['no armed authorization for this order: arm it in a cycle first'];
  const out = [];
  if (auth.used) out.push('its authorization was already used (single use): arm again in a cycle');
  if (!(Date.parse(auth.expiresAt) > now.getTime())) out.push(`its authorization expired at ${auth.expiresAt}`);
  const o = isObj(order) ? order : {};
  const mismatch = (what, a, b) => { if (a !== b) out.push(`${what} ${JSON.stringify(b)} is not the authorization's ${JSON.stringify(a)}`); };
  mismatch('the account', auth.account, String(account));
  mismatch('the contract family', auth.root, root);
  mismatch('the side', auth.side, o.side);
  mismatch('the size', auth.size, o.size);
  mismatch('the kind', auth.kind, o.kind);
  if (!(tick > 0) || num(price) === null) out.push('the price now and the tick are needed to place it');
  if (out.length) return out;
  const s = sign(auth.side);
  const inv = num(auth.invalidation);
  if (inv !== null && s * (price - inv) <= 0) out.push(`price ${price} has crossed the invalidation ${inv}: the plan is void`);
  if (auth.kind === 'limit') {
    if (num(o.limitPrice) === null || Math.abs(o.limitPrice - auth.level.price) > tick / 2) out.push(`a limit rests at the level ${auth.level.price}, not ${o.limitPrice}`);
    return out;
  }
  if (!push) return [...out, 'no push extreme inside the level\'s zone yet: nothing to confirm'];
  if (Math.abs(push.extreme - auth.level.price) > params.zoneTicks * tick + 1e-9) out.push(`the push extreme ${push.extreme} is outside the level's zone (${params.zoneTicks} ticks of ${auth.level.price}): the reaction is not at the level`);
  const want = confirmOrder(auth, push, { tick, params });
  if (num(o.stopPrice) === null || Math.abs(o.stopPrice - want.trigger) > tick / 2) out.push(`the trigger ${o.stopPrice} is not the rule's ${want.trigger} (${params.confirmTicks} ticks off the extreme)`);
  if (!(Number.isInteger(o.stopTicks) && o.stopTicks === want.stopTicks)) out.push(`the stop bracket ${o.stopTicks} ticks is not the plan's ${want.stopTicks} (its stop ${auth.stop} from the trigger)`);
  // The plan's stop (the existing rules', never moved here) must lie beyond the push extreme, or the plan can't be placed.
  if (!(s * (push.extreme - auth.stop) > 0)) out.push(`the plan's stop ${auth.stop} is not beyond the push extreme ${push.extreme}: the reaction went past the stop's level; refused, never widened`);
  const fromExtreme = s * (want.trigger - push.extreme) / tick;
  if (fromExtreme > params.triggerFromExtremeTicks + 1e-9) out.push(`the trigger is ${Math.round(fromExtreme)} ticks from the push extreme, over ${params.triggerFromExtremeTicks}: too far from the reaction to be accurate`);
  const late = lateStopEntry({ side: auth.side, trigger: want.trigger, price, tick });
  if (late) out.push(late);
  return out;
}

/** The watcher's step (see the header). `working`: the confirm-stop order working now ({ stopPrice, id }) or null. */
function watchStep({ auth, working = null, bars = [], price, now, tick, params = PARAMS }) {
  const none = why => ({ action: 'none', why });
  if (!isObj(auth) || auth.kind !== 'confirm-stop') return none('no confirm-stop plan armed');
  if (!(Date.parse(auth.expiresAt) > now.getTime())) return { action: 'cancel', why: `expired at ${auth.expiresAt}` };
  const s = sign(auth.side);
  if (num(price) !== null && s * (price - auth.invalidation) <= 0) return { action: 'cancel', why: `price ${price} crossed the invalidation ${auth.invalidation}` };
  const push = pushExtreme(bars, { side: auth.side, level: auth.level.price, zoneTicks: params.zoneTicks, tick, from: Date.parse(auth.at) });
  if (!push) return working ? { action: 'cancel', why: 'the push left the level\'s zone (the level broke): no reaction to confirm' } : none('no push extreme in the zone yet');
  const want = confirmOrder(auth, push, { tick, params });
  const order = { side: auth.side, size: auth.size, kind: 'confirm-stop', stopPrice: want.trigger, stopTicks: want.stopTicks };
  const problems = placementProblems({ ...auth, used: false }, order, { now, price, push, tick, account: auth.account, root: auth.root, params });
  if (problems.length) return working ? { action: 'cancel', why: problems[0] } : none(problems[0]);
  if (!working) return { action: 'place', why: `the push made ${push.extreme} in the zone: the stop-entry at ${want.trigger}`, order };
  if (Math.abs(Number(working.stopPrice) - want.trigger) < tick / 2) return none('the working trigger is the rule\'s');
  return { action: 'move', why: `a new extreme ${push.extreme}: the trigger to ${want.trigger}`, order: { ...order, id: working.id } };
}

module.exports = { PARAMS, KINDS, watchStep, armProblems, authorize, pushExtreme, confirmOrder, placementProblems, chaseProblem, lateStopEntry };
