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
 *   confirm-stop   the confirming stop-entry (the primary kind): a PLAIN stop order (stop-market, the owner's ruling
 *                  2026-12-13: no broker trailing stop), placed ONCE, when the push into the level has made its extreme
 *                  inside the level's zone, at the extreme plus confirmTicks (a long: above the low), with the plan's stop
 *                  and target as its broker bracket. It fills only once price has turned confirmTicks off the extreme, so a
 *                  level that breaks never fills it. It is never moved, only cancelled: at the expiry, when price crosses
 *                  the invalidation or the plan's stop, when the push leaves the zone (the level broke), on the kill
 *                  switch and outside the sessions. Its stop is the plan's (the existing rules'); the order class only
 *                  checks that it lies beyond the push extreme, else refuses: never widened, no stop tunable of its own.
 *   limit          a plain resting limit at the level, only for a read already confirmed before price arrives: the plan
 *                  says what confirmed it (`confirmed`, required), and it arms only within limitReachTicks of price.
 * No market order is ever sent from this path: a trigger at or through the market is refused (wait or miss, never a
 * chase), and a fill past the plan's stop is left to its bracket stop and counted (fillCheck: filledPastInvalidation).
 * The broker's at-level values confirm (docs/EXPERT-READS.md step 3): a plan may carry flowCondition and flowAgainst, each a list of
 * { field, op, value } over the broker's described at-level values, written by the model. The watcher places only while
 * flowCondition holds and cancels a working order once flowAgainst holds (flowHolds: a plain comparison of the broker's
 * own values, no flow math, no field named here; a field the broker does not describe is refused). The described keys
 * are the broker's get_server_config.levelFields (level-tape.js); a broker that gives none refuses a plan stating either:
 * "at-level flow not available from this broker". The values are get_level_flow's at the plan's level since its arm,
 * read by the runner's watcher (armed-runner.js); an incomplete or failed read gives none, so nothing is placed and
 * flowAgainst never cancels on it (the price rules still do).
 *
 * Distances: K (params.chaseTicks) is measured from the cited level for a limit or market entry (chaseProblem) and from
 * the push extreme for a confirm-stop (placementProblems: triggerFromExtremeTicks), the coordinator's ruling.
 *
 *   PARAMS, KINDS                                          config/runner.json armed; the kinds
 *   armProblems(plan, { price, tick, now, params })        what refuses arming the plan ([] when it stands)
 *   authorize(plan, { at, account, root, record })          the authorization record (single use) for a standing plan
 *   pushExtreme(bars, { side, level, zoneTicks, tick, from })   the push's extreme in the level's zone since `from`:
 *                                                           { extreme, bar } or null (no touch yet, or out of the zone)
 *   confirmOrder(auth, { extreme, tick, params })            the confirm-stop's order: a plain stop { type 'stop',
 *                                                           stopPrice (extreme + confirmTicks), stopTicks, targetTicks }
 *   limitOrder(auth, { tick })                               the plain limit's order { type 'limit', limitPrice (the
 *                                                           level), stopTicks, targetTicks }
 *   placementProblems(auth, order, { now, price, push, tick, account, root, params })   every term matched and every
 *                                                           price rule at the placement ([] when it may go)
 *   chaseProblem({ side, entry, level, tick, params })      a limit or market entry more than K past its cited level
 *   watchStep({ auth, working, bars, price, now, tick, params })   the runner's watcher: { action: 'none' | 'place' |
 *                                                           'cancel', why, order?, push? } (pure; the order is never moved)
 *   fillCheck({ auth, fill, extreme })                      at an armed fill: { pastInvalidation, why }; counted, never a
 *                                                           market order (the bracket stop protects the trade)
 */

const PARAMS = require('../tunables').runner().armed; // config/runner.json armed
const KINDS = Object.freeze(['confirm-stop', 'limit']);
const OPS = Object.freeze({ '>': (a, b) => a > b, '>=': (a, b) => a >= b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '==': (a, b) => a === b, '!=': (a, b) => a !== b });

/** Why a flow list can't stand (not a list of { field, op, value }, or a field the broker doesn't describe), else null. */
function flowListProblem(list, described = new Set()) {
  if (!Array.isArray(list) || !list.length) return 'a flow condition is a non-empty list of { field, op, value }';
  if (!described.size) return 'at-level flow not available from this broker: arm without a flow condition';
  for (const c of list) {
    if (!isObj(c) || typeof c.field !== 'string' || !Object.prototype.hasOwnProperty.call(OPS, c.op) || !(typeof c.value === 'number' || typeof c.value === 'string')) return `a flow condition entry is { field, op (${Object.keys(OPS).join(' ')}), value }: ${JSON.stringify(c)}`;
    if (!described.has(c.field)) return `the broker does not describe the field "${c.field}": a flow condition reads only the broker's described values`;
  }
  return null;
}

/**
 * Whether every entry of a flow list holds on the broker's values now (`values`: field -> value, as the broker gives
 * them; `described`: the fields it describes). A plain comparison, no flow math. An undescribed field, or a value the
 * broker didn't give, is false (fails closed). An empty or absent list: true (no condition).
 */
function flowHolds(list, values = {}, described = new Set()) {
  if (list === null || list === undefined) return true;
  if (flowListProblem(list, described)) return false;
  return list.every(c => {
    const v = isObj(values) && Object.hasOwn(values, c.field) ? values[c.field] : undefined;
    if (v === undefined || v === null) return false;
    return OPS[c.op](v, c.value);
  });
}
// The arm: the composed order sent in its cycle with this customTag prefix and its kind ("fth-arm:confirm-stop"); the gate
// runs every entry check on it, and the gateway records the authorization instead of sending it (armFromOrder).
const ARM_TAG = 'fth-arm:';
// The placement: the order the runner places, its rationale naming the authorization ("setup:<name> <side> [armed] <id>").
const ARMED_RE = /\[armed\]\s+([^\s,;]+)/;
// The checks an armed placement meets at its ARM (in the cycle, on the composed order, every one run then) and that the
// placement's authorization stands for: the reasoning and the cycle's own state. Every other check runs at the placement.
// Each is fixed by the cycle that armed it and cannot change before the placement without voiding the plan:
//   skills-loaded, skills-at-entry, roles-ran   what the cycle's head trader and desk read and reported (that cycle's
//                                               transcript); no later transcript exists for a code placement
//   phase2-facts, phase2-size                   phase 2's approval of this record and its size; the authorization binds
//                                               that size, and the placement's size must equal it
//   composed-reads, plan-required               the compose record and the bar's plan the order was judged on; the
//                                               authorization binds its level, side, stop and size
//   briefing-age                                the bar the cycle read; the placement's prices are re-read now instead
//                                               (placementProblems: the push, the price, the invalidation and stop)
//   policy                                      the prop verdict sized on this record (the size bound)
//   late-entry, chase                           the drift and chase rules of a limit or market entry at its plan price;
//                                               a confirm-stop's own: its trigger within K of the push extreme and the
//                                               extreme inside the level's zone (so the trigger within zone + K of the
//                                               level), placementProblems; a plain limit rests at the level exactly
// review-before-next-entry is NOT stood for: it runs at the placement, and any trade or loss after the arm voids it.
const SATISFIED_AT_ARM = Object.freeze(['skills-loaded', 'skills-at-entry', 'roles-ran', 'phase2-facts', 'phase2-size', 'composed-reads', 'plan-required', 'briefing-age', 'policy', 'late-entry', 'chase']);
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const num = x => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const sign = side => (side === 'short' ? -1 : 1);
const onTick = (x, tick) => Math.round(x / tick) * tick;

/** What refuses arming `plan` now (fail closed: every term must be there and stand). */
function armProblems(plan, { price, tick, now, params = PARAMS, described = new Set(), flowConfirm = false }) {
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
  if (num(p.target) === null) out.push('the target (the plan\'s, for the bracket) is required');
  // The flow switch (armedEntries.flowConfirm): off (arm B), a plan confirms on price alone and states no flow condition;
  // on (arm C), it must name one, read from the broker's described at-level values (none today: step 4), so refused.
  const flowLists = [p.flowCondition, p.flowAgainst].filter(x => x !== null && x !== undefined);
  if (!flowConfirm && flowLists.length) out.push('flowConfirm is off: an armed plan confirms on price alone (no flow condition)');
  if (flowConfirm && (p.flowCondition === null || p.flowCondition === undefined)) out.push('flowConfirm is on: the plan names the flow condition that must hold (flowCondition)');
  if (flowConfirm) {
    for (const list of flowLists) {
      const why = flowListProblem(list, described);
      if (why) out.push(why);
    }
    if (!described.size && !flowLists.length) out.push('at-level flow not available from this broker: flowConfirm on arms nothing until it is');
  }
  if (!(tick > 0) || num(price) === null) out.push('the price now and the tick are needed to arm');
  if (out.length) return out;
  const s = sign(p.side);
  // The invalidation and the stop lie beyond the level on the losing side (a long at support: below it).
  if (!(s * (level - inv) > 0)) out.push(`the invalidation ${inv} is not beyond the level ${level} on the ${p.side}'s losing side`);
  if (!(s * (level - p.stop) > 0)) out.push(`the stop ${p.stop} is not beyond the level ${level} on the ${p.side}'s losing side`);
  if (!(s * (p.target - level) > 0)) out.push(`the target ${p.target} is not beyond the level ${level} on the ${p.side}'s winning side`);
  // Price approaches the level from the trade's side and is within reach: not past it, not far away.
  const away = s * (price - level) / tick;
  if (away < -params.zoneTicks) out.push(`price ${price} is already ${Math.round(-away)} ticks through the level ${level}: the reaction is not at the level`);
  if (away > params.maxDistanceTicks) out.push(`price ${price} is ${Math.round(away)} ticks from the level ${level}, over ${params.maxDistanceTicks}: arm while price approaches`);
  if (p.kind === 'limit' && !(typeof p.confirmed === 'string' && p.confirmed.trim().length > 0)) out.push('a plain limit at the level needs the read that confirmed it before price arrives (confirmed); else arm the confirming stop-entry');
  // A plain limit only within the book's visible reach of price: deeper, its queue is unknown and it would fill only on a
  // trade through, the level breaking (the replay broker's queue model shows it; the coordinator's ruling).
  if (p.kind === 'limit' && away > params.limitReachTicks) out.push(`a plain limit arms only within ${params.limitReachTicks} ticks of price (price is ${Math.round(away)} ticks from the level): arm the confirming stop-entry, or wait`);
  return out;
}

/** The authorization the gate records for a standing plan: single use, bound to its terms, dead at its expiry. */
function authorize(plan, { at, account, root, contract = root, record = null }) {
  return {
    // root: the contract family (one live per family); contract: the exact contract root armed (MNQ, never its NQ
    // sibling at 10x the risk); setup: the arm's setup tag, the placement's must equal it (a policy's in an attempt).
    id: `${root}:${account}:${Date.parse(at)}`, at, account: String(account), root, contract, setup: plan.setup || null, record,
    side: plan.side, kind: plan.kind, size: plan.size, level: { name: plan.level.name || null, price: plan.level.price }, stop: plan.stop,
    target: plan.target, invalidation: plan.invalidation, expiresAt: plan.expiresAt, confirmed: plan.confirmed || null,
    flowCondition: Array.isArray(plan.flowCondition) ? plan.flowCondition : null, flowAgainst: Array.isArray(plan.flowAgainst) ? plan.flowAgainst : null, used: false,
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

/**
 * The confirm-stop's order at placement: a PLAIN stop order confirmTicks beyond the push extreme (a long: above the
 * low), on the tick, with the plan's stop and target as its bracket in whole ticks from that trigger (the interface's
 * brackets count from the fill; the runner re-anchors the stop to the plan's price after the fill, fillGuard). Never moved.
 */
function confirmOrder(auth, { extreme, tick, params = PARAMS }) {
  const s = sign(auth.side);
  const stopPrice = onTick(extreme + s * params.confirmTicks * tick, tick);
  return { type: 'stop', stopPrice, stop: auth.stop, stopTicks: Math.round(Math.abs(stopPrice - auth.stop) / tick), targetTicks: Math.round(Math.abs(auth.target - stopPrice) / tick) };
}

/** The plain limit's order: at the level, the plan's stop and target as its bracket in ticks from the level. */
function limitOrder(auth, { tick }) {
  const at = auth.level.price;
  return { type: 'limit', limitPrice: at, stopTicks: Math.round(Math.abs(at - auth.stop) / tick), targetTicks: Math.round(Math.abs(auth.target - at) / tick) };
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
 * order carries equal to it (account, contract family, side, size, kind; the bracket's stop and target ticks; a limit at
 * the level's price; a confirm-stop's stop price exactly the rule's on the push). The prices now: the invalidation and
 * the plan's stop not crossed; a limit not through the level (it would fill as a market order); a confirm-stop's push
 * extreme inside the level's zone, its trigger beyond price (never a stop through the market), within
 * triggerFromExtremeTicks of the extreme and within the zone plus K of the level (the chase rule for this class), the
 * plan's stop beyond the extreme. The gate's market-state checks (position, daily loss, kill switch, window, news) run beside.
 */
function placementProblems(auth, order, { now, price, push = null, tick, account, root, contract = auth && auth.contract, params = PARAMS }) {
  if (!isObj(auth)) return ['no armed authorization for this order: arm it in a cycle first'];
  const out = [];
  if (auth.used) out.push('its authorization was already used (single use): arm again in a cycle');
  if (!(Date.parse(auth.expiresAt) > now.getTime())) out.push(`its authorization expired at ${auth.expiresAt}`);
  const o = isObj(order) ? order : {};
  const mismatch = (what, a, b) => { if (a !== b) out.push(`${what} ${JSON.stringify(b)} is not the authorization's ${JSON.stringify(a)}`); };
  mismatch('the account', auth.account, String(account));
  mismatch('the contract family', auth.root, root);
  mismatch('the contract', auth.contract, contract);
  mismatch('the setup', auth.setup, o.setup === undefined ? auth.setup : o.setup);
  mismatch('the side', auth.side, o.side);
  mismatch('the size', auth.size, o.size);
  mismatch('the kind', auth.kind, o.kind);
  if (!(tick > 0) || num(price) === null) out.push('the price now and the tick are needed to place it');
  if (out.length) return out;
  const s = sign(auth.side);
  const inv = num(auth.invalidation);
  if (inv !== null && s * (price - inv) <= 0) out.push(`price ${price} has crossed the invalidation ${inv}: the plan is void`);
  // Price beyond the plan's stop voids the plan.
  if (s * (price - auth.stop) <= 0) out.push(`price ${price} is beyond the plan's stop ${auth.stop}: the plan is void`);
  const bracket = want => {
    if (o.stopTicks !== want.stopTicks) out.push(`the stop bracket ${o.stopTicks} ticks is not the plan's ${want.stopTicks} (its stop ${auth.stop})`);
    if (o.targetTicks !== want.targetTicks) out.push(`the target bracket ${o.targetTicks} ticks is not the plan's ${want.targetTicks} (its target ${auth.target})`);
  };
  if (auth.kind === 'limit') {
    if (o.type !== 'limit') out.push(`a plain armed limit is a limit order, not ${JSON.stringify(o.type)}`);
    if (num(o.limitPrice) === null || Math.abs(o.limitPrice - auth.level.price) > tick / 2) out.push(`a limit rests at the level ${auth.level.price}, not ${o.limitPrice}`);
    // Price through the level: the limit would fill at once, a market order in effect (never from this path).
    if (s * (price - auth.level.price) < 0) out.push(`price ${price} is through the level ${auth.level.price}: a limit there would fill as a market order`);
    bracket(limitOrder(auth, { tick }));
    return out;
  }
  if (!push) return [...out, 'no push extreme inside the level\'s zone yet: nothing to confirm'];
  if (Math.abs(push.extreme - auth.level.price) > params.zoneTicks * tick + 1e-9) out.push(`the push extreme ${push.extreme} is outside the level's zone (${params.zoneTicks} ticks of ${auth.level.price}): the reaction is not at the level`);
  // The plan's stop (the existing rules', never moved here) must lie beyond the push extreme, or the plan can't be placed.
  if (!(s * (push.extreme - auth.stop) > 0)) out.push(`the plan's stop ${auth.stop} is not beyond the push extreme ${push.extreme}: the reaction went past the stop's level; refused, never widened`);
  if (o.type !== 'stop') out.push(`the confirming entry is a plain stop order, not ${JSON.stringify(o.type)}`);
  const want = confirmOrder(auth, { extreme: push.extreme, tick, params });
  if (num(o.stopPrice) === null || Math.abs(o.stopPrice - want.stopPrice) > tick / 2) out.push(`its trigger ${o.stopPrice} is not the push extreme ${push.extreme} plus confirmTicks ${params.confirmTicks} (${want.stopPrice})`);
  else {
    // Never a stop at or through the market: it would fill at once (a market order); wait, or miss.
    if (!(s * (o.stopPrice - price) > 0)) out.push(`its trigger ${o.stopPrice} is not beyond price ${price}: price already turned past it; a stop there would fill as a market order`);
    const fromExtreme = s * (o.stopPrice - push.extreme) / tick;
    if (fromExtreme > params.triggerFromExtremeTicks + 1e-9) out.push(`the trigger is ${Math.round(fromExtreme)} ticks from the push extreme, over ${params.triggerFromExtremeTicks}: too late to be accurate`);
    // The chase rule's own bound for this class: the trigger past the level by no more than its zone plus K.
    const pastLevel = s * (o.stopPrice - auth.level.price) / tick;
    if (pastLevel > params.zoneTicks + params.chaseTicks + 1e-9) out.push(`chase: the trigger is ${Math.round(pastLevel)} ticks past the level ${auth.level.price}, over its zone plus K (${params.zoneTicks + params.chaseTicks})`);
  }
  bracket(want);
  return out;
}

/**
 * The watcher's step on each pass (closed 1m bars) for a live or working armed plan. Not placed: a limit goes at once
 * while every placement rule stands; a confirm-stop goes once the push is in the level's zone and every placement rule
 * stands (its trigger beyond price; price already past it: wait). Working: cancelled when the plan expired, price
 * crossed its invalidation or its stop, the push left the zone (a confirm-stop: the level broke), or flowAgainst holds;
 * otherwise left alone: the order is never moved.
 */
function watchStep({ auth, working = null, bars = [], price, now, tick, params = PARAMS, flow = { values: {}, described: new Set() } }) {
  const none = why => ({ action: 'none', why });
  const end = why => (working ? { action: 'cancel', why } : { action: 'void', why });
  if (!isObj(auth) || !KINDS.includes(auth.kind)) return none('no armed plan');
  if (!(Date.parse(auth.expiresAt) > now.getTime())) return end(`expired at ${auth.expiresAt}`);
  const s = sign(auth.side);
  const voidBy = num(price) === null ? null : s * (price - auth.invalidation) <= 0 ? `price ${price} crossed the invalidation ${auth.invalidation}` : s * (price - auth.stop) <= 0 ? `price ${price} crossed the plan's stop ${auth.stop}` : null;
  if (voidBy) return end(voidBy);
  if (working && auth.flowAgainst && flowHolds(auth.flowAgainst, flow.values, flow.described)) return { action: 'cancel', why: 'the plan\'s flowAgainst holds' };
  if (auth.kind === 'limit') {
    if (working) return none('the limit rests at the level (never moved)');
    if (!flowHolds(auth.flowCondition, flow.values, flow.described)) return none('the plan\'s flowCondition does not hold');
    const want = limitOrder(auth, { tick });
    const order = { side: auth.side, size: auth.size, kind: 'limit', setup: auth.setup, ...want };
    const problems = placementProblems({ ...auth, used: false }, order, { now, price, tick, account: auth.account, root: auth.root, contract: auth.contract, params });
    return problems.length ? none(problems[0]) : { action: 'place', why: `a limit at the level ${auth.level.price}`, order };
  }
  // The level broke: a bar since the arm traded beyond the zone on the losing side.
  const zone = params.zoneTicks * tick;
  const broke = (Array.isArray(bars) ? bars : []).some(b => isObj(b) && Date.parse(b.t) >= Date.parse(auth.at) && (s > 0 ? num(b.l) !== null && b.l < auth.level.price - zone - 1e-9 : num(b.h) !== null && b.h > auth.level.price + zone + 1e-9));
  const push = pushExtreme(bars, { side: auth.side, level: auth.level.price, zoneTicks: params.zoneTicks, tick, from: Date.parse(auth.at) });
  if (broke) return end('the push left the level\'s zone (the level broke): no reaction to confirm');
  if (!push) return none('no push extreme in the zone yet');
  if (working) return none('the stop-entry is working (never moved)');
  if (!flowHolds(auth.flowCondition, flow.values, flow.described)) return none('the plan\'s flowCondition does not hold');
  const want = confirmOrder(auth, { extreme: push.extreme, tick, params });
  const order = { side: auth.side, size: auth.size, kind: 'confirm-stop', setup: auth.setup, type: want.type, stopPrice: want.stopPrice, stopTicks: want.stopTicks, targetTicks: want.targetTicks };
  const problems = placementProblems({ ...auth, used: false }, order, { now, price, push, tick, account: auth.account, root: auth.root, contract: auth.contract, params });
  if (problems.length) return none(problems[0]);
  return { action: 'place', why: `the push made ${push.extreme} in the zone: a stop-entry ${params.confirmTicks} ticks off it at ${want.stopPrice}`, order, push };
}

/**
 * At an armed fill: filled past invalidation when the fill is at or beyond the plan's stop, or the push's final extreme
 * reached it before the turn. Counted (the scorecard's filledPastInvalidation), never closed at market: the bracket stop
 * protects the trade (the owner's ruling: no market order from this path). { pastInvalidation, why }.
 */
function fillCheck({ auth, fill, extreme }) {
  const s = sign(auth.side);
  if (num(fill) !== null && s * (fill - auth.stop) <= 0) return { pastInvalidation: true, why: `filled at ${fill}, beyond the plan's stop ${auth.stop}` };
  if (num(extreme) !== null && s * (extreme - auth.stop) <= 0) return { pastInvalidation: true, why: `the push's extreme ${extreme} reached the plan's stop ${auth.stop} before the turn` };
  return { pastInvalidation: false, why: null };
}

// The arm's terms the model states on its compose record (compose_check's `arm`; trade-lifecycle.js record.arm), so a
// runner `planned` entry carries them: the kind, the read that confirmed a plain limit, the invalidation, the expiry in
// minutes, and (flowConfirm on) the flow lists. Only the shape is checked here; the plan itself at the arm (armProblems).
const ARM_KEYS = Object.freeze(['kind', 'confirmed', 'invalidation', 'expiresInMin', 'flowCondition', 'flowAgainst']);
// A confirmation is one plain line ending the rationale: no rationale words the gate reads (a setup tag, a record id, an
// armed placement's id) and nothing past the line.
const CONFIRMED_RE = /^[A-Za-z0-9 .,:;'%<>=+\-/()]{1,160}$/;

/**
 * What refuses the arm's terms on a compose record ([] when they stand; `arm` absent: none). armedEntries off: an arm is
 * refused (the gate would refuse its order); flowConfirm off: a flow list is refused; on: flowCondition is required.
 */
function armTermsProblems(arm, { armedEntries = false, flowConfirm = false, params = PARAMS } = {}) {
  if (arm === null || arm === undefined) return [];
  if (!isObj(arm)) return ['arm is an object { kind, confirmed?, invalidation?, expiresInMin?, flowCondition?, flowAgainst? }'];
  const out = [];
  const extra = Object.keys(arm).filter(k => !ARM_KEYS.includes(k));
  if (extra.length) out.push(`arm has no ${extra.map(k => JSON.stringify(k)).join(', ')} (its keys: ${ARM_KEYS.join(', ')})`);
  if (!armedEntries) out.push('armed entries are off (the runner config armedEntries): no arm; compose without it');
  if (!KINDS.includes(arm.kind)) out.push(`arm.kind is one of ${KINDS.join(', ')}`);
  if (arm.confirmed !== undefined && arm.confirmed !== null) {
    const c = String(arm.confirmed);
    if (typeof arm.confirmed !== 'string' || !CONFIRMED_RE.test(c) || /setup:|\b(record|stop|target)\b|\[armed\]/i.test(c)) out.push('arm.confirmed is one plain line (up to 160 letters, digits and . , : ; \' % < > = + - / ( )), naming no setup tag, record, stop or target');
  }
  if (arm.kind === 'limit' && !(typeof arm.confirmed === 'string' && arm.confirmed.trim())) out.push('a plain limit at the level needs arm.confirmed: the read that confirmed it before price arrives; else arm the confirming stop-entry');
  if (arm.invalidation !== undefined && arm.invalidation !== null && num(arm.invalidation) === null) out.push('arm.invalidation is a price');
  if (arm.expiresInMin !== undefined && arm.expiresInMin !== null && !(Number.isInteger(arm.expiresInMin) && arm.expiresInMin >= 1 && arm.expiresInMin <= params.maxExpiryMin)) out.push(`arm.expiresInMin is whole minutes from 1 to ${params.maxExpiryMin}`);
  const lists = ['flowCondition', 'flowAgainst'].filter(k => arm[k] !== undefined && arm[k] !== null);
  if (!flowConfirm && lists.length) out.push('flowConfirm is off: an armed plan confirms on price alone (no flow condition)');
  if (flowConfirm && (arm.flowCondition === undefined || arm.flowCondition === null)) out.push('flowConfirm is on: the plan names the flow condition that must hold (arm.flowCondition)');
  for (const k of lists) if (!Array.isArray(arm[k]) || !arm[k].length) out.push(`arm.${k} is a non-empty list of { field, op, value }`);
  return out;
}

/** The arm's terms as a record keeps them (absent keys dropped, in ARM_KEYS order), or null. */
function armTerms(arm) {
  if (!isObj(arm)) return null;
  return Object.fromEntries(ARM_KEYS.filter(k => arm[k] !== undefined && arm[k] !== null).map(k => [k, arm[k]]));
}

/**
 * The authorization a composed arm order stands for (the gateway calls it once the gate let the order through): its kind
 * from the customTag, the level its record cites, the record's stop, target and size, the invalidation (the record's stop: price
 * beyond it voids the plan), an expiry maxExpiryMin away, and the confirmation it states ("confirmed: ..." in the
 * rationale, for a plain limit). { auth } or { problems } (armProblems). Pure but for the record it is given.
 */
function armFromOrder({ args, record, now, price, tick, account, root, contract = root, params = PARAMS, flowConfirm = false, described = new Set() }) {
  const kind = String(args.customTag || '').startsWith(ARM_TAG) ? String(args.customTag).slice(ARM_TAG.length) : null;
  const level = record ? require('./cited-level').citedLevel(record) : null;
  const stop = record && isObj(record.plan) && isObj(record.plan.stop) ? num(record.plan.stop.price) : null;
  const target = record && isObj(record.plan) && isObj(record.plan.target) ? num(record.plan.target.price) : null;
  const confirmed = /\bconfirmed:\s*(.+)$/i.exec(String(args.rationale || ''));
  const setup = (/^\s*setup:([a-z0-9][a-z0-9_-]*)/i.exec(String(args.rationale || '')) || [])[1];
  // The model's terms on the compose record the gate judged (record.arm: the runner's `planned` entry carries them), else
  // the order's own (an order sent by hand): the record's bind the order (its kind and flow lists must be the record's).
  const terms = record && isObj(record.arm) ? record.arm : null;
  const bound = [];
  if (terms) {
    if (terms.kind !== kind) bound.push(`the order's kind ${JSON.stringify(kind)} is not its compose record's arm ${JSON.stringify(terms.kind)}`);
    for (const k of ['flowCondition', 'flowAgainst']) {
      if (args[k] !== undefined && args[k] !== null && JSON.stringify(args[k]) !== JSON.stringify(terms[k] ?? null)) bound.push(`the order's ${k} is not its compose record's arm`);
    }
  }
  const from = (k, fallback) => (terms && terms[k] !== undefined && terms[k] !== null ? terms[k] : fallback);
  const minutes = from('expiresInMin', params.maxExpiryMin);
  const plan = {
    side: { buy: 'long', sell: 'short' }[String(args.side || '').toLowerCase()] || null, kind, level: level ? { name: level.source, price: level.price } : null,
    size: Number(args.size), stop, target, invalidation: from('invalidation', stop), expiresAt: new Date(now.getTime() + minutes * 60000).toISOString(),
    setup: setup ? setup.toLowerCase() : null, confirmed: from('confirmed', confirmed ? confirmed[1].trim() : null),
    flowCondition: from('flowCondition', terms ? null : args.flowCondition ?? null), flowAgainst: from('flowAgainst', terms ? null : args.flowAgainst ?? null),
  };
  const problems = [...bound, ...armProblems(plan, { price, tick, now, params, flowConfirm, described })];
  if (problems.length) return { problems };
  return { auth: authorize(plan, { at: now.toISOString(), account, root, contract, record: record ? record.id : null }) };
}

module.exports = { PARAMS, KINDS, OPS, ARM_KEYS, armTermsProblems, armTerms, flowHolds, flowListProblem, ARM_TAG, ARMED_RE, SATISFIED_AT_ARM, armFromOrder, watchStep, fillCheck, armProblems, authorize, pushExtreme, confirmOrder, limitOrder, placementProblems, chaseProblem };
