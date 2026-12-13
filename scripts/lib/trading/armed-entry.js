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
 *                  defined at tick level: a broker-side trailing stop (trailPrice confirmTicks off price) trails the
 *                  extreme, so it fills once price has turned confirmTicks off it; the runner places it once the push
 *                  is in the zone and cancels it when the plan dies. Its stop is the plan's (the existing rules'); the order class only checks
 *                  that it lies beyond the push extreme, else refuses: never widened. It fills only if price turns.
 *   limit          a plain resting limit at the level, only for a read already confirmed before price arrives: the plan
 *                  says what confirmed it (`confirmed`, required).
 * The broker's at-level values confirm (docs/EXPERT-READS.md step 3): a plan may carry flowCondition and flowAgainst, each a list of
 * { field, op, value } over the broker's described at-level values, written by the model. The watcher places only while
 * flowCondition holds and cancels a working order once flowAgainst holds (flowHolds: a plain comparison of the broker's
 * own values, no flow math, no field named here; a field the broker does not describe is refused). Today no broker
 * describes at-level values (step 4), so a plan stating either is refused: "at-level flow not available from this broker".
 * Every result of this PR is timing only, not flow-confirmed.
 *
 * Distances: K (params.chaseTicks) is measured from the cited level for a limit or market entry (chaseProblem) and from
 * the push extreme for a confirm-stop (placementProblems: triggerFromExtremeTicks), the coordinator's ruling.
 *
 *   PARAMS, KINDS                                          config/runner.json armed; the kinds
 *   armProblems(plan, { price, tick, now, params })        what refuses arming the plan ([] when it stands)
 *   authorize(plan, { at, account, root, record })          the authorization record (single use) for a standing plan
 *   pushExtreme(bars, { side, level, zoneTicks, tick, from })   the push's extreme in the level's zone since `from`:
 *                                                           { extreme, bar } or null (no touch yet, or out of the zone)
 *   confirmOrder(auth, { price, tick, params })              the confirm-stop's order: a trailing stop-entry { type,
 *                                                           trailPrice, trailTicks, stop (the plan's), stopTicks }
 *   placementProblems(auth, order, { now, price, push, tick, account, root, params })   every term matched and every
 *                                                           price rule at the placement ([] when it may go)
 *   chaseProblem({ side, entry, level, tick, params })      a limit or market entry more than K past its cited level
 *   watchStep({ auth, working, bars, price, now, tick, params })   the runner's watcher: { action: 'none' | 'place' |
 *                                                           'cancel', why, order? } (pure; the broker trails the order)
 *   fillCheck({ auth, fill, extreme })                      at a confirm-stop's fill: { flatten, why } (fail closed)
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
    const v = isObj(values) ? values[c.field] : undefined;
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
function armProblems(plan, { price, tick, now, params = PARAMS, described = new Set() }) {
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
  // A flow condition needs the broker's described at-level values (none today: docs/EXPERT-READS.md step 4).
  const flowLists = [p.flowCondition, p.flowAgainst].filter(x => x !== null && x !== undefined);
  for (const list of flowLists) {
    const why = flowListProblem(list, described);
    if (why) out.push(why);
  }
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
  // trade through, the level breaking (the replay broker's queue model shows it; the coordinator's ruling).
  if (p.kind === 'limit' && away > params.limitReachTicks) out.push(`a plain limit arms only within ${params.limitReachTicks} ticks of price (price is ${Math.round(away)} ticks from the level): arm the confirming stop-entry, or wait`);
  return out;
}

/** The authorization the gate records for a standing plan: single use, bound to its terms, dead at its expiry. */
function authorize(plan, { at, account, root, record = null }) {
  return {
    id: `${root}:${account}:${Date.parse(at)}`, at, account: String(account), root, record,
    side: plan.side, kind: plan.kind, size: plan.size, level: { name: plan.level.name || null, price: plan.level.price }, stop: plan.stop,
    invalidation: plan.invalidation, expiresAt: plan.expiresAt, confirmed: plan.confirmed || null,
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
 * The confirm-stop's order at placement: a broker-side TRAILING stop-entry (the coordinator's ruling), its trailPrice
 * confirmTicks beyond price now (the interface's trailPrice: an absolute level), so the broker trails the push's extreme
 * at tick level and fills once price has turned confirmTicks off it; its stop bracket from that trigger to the plan's
 * own stop (the runner moves the bracket to the plan's stop price after the fill, as for any composed entry).
 */
function confirmOrder(auth, { price, tick, params = PARAMS }) {
  const s = sign(auth.side);
  const trigger = onTick(price + s * params.confirmTicks * tick, tick);
  return { type: 'trailing_stop', trailPrice: trigger, trailTicks: params.confirmTicks, stop: auth.stop, stopTicks: Math.round(Math.abs(trigger - auth.stop) / tick) };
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
  // Price beyond the plan's stop voids the plan (its invalidation includes the stop's price).
  if (s * (price - auth.stop) <= 0) out.push(`price ${price} is beyond the plan's stop ${auth.stop}: the plan is void`);
  // The plan's stop (the existing rules', never moved here) must lie beyond the push extreme, or the plan can't be placed.
  if (!(s * (push.extreme - auth.stop) > 0)) out.push(`the plan's stop ${auth.stop} is not beyond the push extreme ${push.extreme}: the reaction went past the stop's level; refused, never widened`);
  if (o.type !== 'trailing_stop') out.push(`the confirming entry is a trailing stop, not ${JSON.stringify(o.type)}`);
  const trail = num(o.trailPrice) === null ? null : Math.round(s * (o.trailPrice - price) / tick);
  if (trail !== params.confirmTicks) out.push(`its trail ${trail === null ? 'is missing' : `is ${trail} ticks`}, not the authorized confirmTicks ${params.confirmTicks}`);
  else {
    const want = confirmOrder(auth, { price, tick, params });
    if (!(Number.isInteger(o.stopTicks) && o.stopTicks === want.stopTicks)) out.push(`the stop bracket ${o.stopTicks} ticks is not the plan's ${want.stopTicks} (its stop ${auth.stop} from the trigger ${want.trailPrice})`);
    const fromExtreme = s * (want.trailPrice - push.extreme) / tick;
    if (fromExtreme > params.triggerFromExtremeTicks + 1e-9) out.push(`the trigger is ${Math.round(fromExtreme)} ticks from the push extreme, over ${params.triggerFromExtremeTicks}: price has already left the reaction; too late to be accurate`);
    // The chase rule's own bound for this class: the trigger past the level by no more than its zone plus K.
    const pastLevel = s * (want.trailPrice - auth.level.price) / tick;
    if (pastLevel > params.zoneTicks + params.chaseTicks + 1e-9) out.push(`chase: the trigger is ${Math.round(pastLevel)} ticks past the level ${auth.level.price}, over its zone plus K (${params.zoneTicks + params.chaseTicks})`);
  }
  return out;
}

/**
 * The watcher's step on each closed 1m bar (live: each quote) for a live confirm-stop authorization: place the trailing
 * stop-entry once the push is in the level's zone and every placement rule stands; cancel the working one when the plan
 * expired, price crossed its invalidation or its stop, or the push left the zone. The broker trails it; code never moves it.
 */
function watchStep({ auth, working = null, bars = [], price, now, tick, params = PARAMS, flow = { values: {}, described: new Set() } }) {
  const none = why => ({ action: 'none', why });
  if (!isObj(auth) || auth.kind !== 'confirm-stop') return none('no confirm-stop plan armed');
  if (!(Date.parse(auth.expiresAt) > now.getTime())) return working ? { action: 'cancel', why: `expired at ${auth.expiresAt}` } : none(`expired at ${auth.expiresAt}`);
  const s = sign(auth.side);
  const voidBy = num(price) === null ? null : s * (price - auth.invalidation) <= 0 ? `price ${price} crossed the invalidation ${auth.invalidation}` : s * (price - auth.stop) <= 0 ? `price ${price} crossed the plan's stop ${auth.stop}` : null;
  if (voidBy) return working ? { action: 'cancel', why: voidBy } : none(voidBy);
  const push = pushExtreme(bars, { side: auth.side, level: auth.level.price, zoneTicks: params.zoneTicks, tick, from: Date.parse(auth.at) });
  if (!push) return working ? { action: 'cancel', why: 'the push left the level\'s zone (the level broke): no reaction to confirm' } : none('no push extreme in the zone yet');
  // The plan's conditions on the broker's values: cancel a working order once flowAgainst holds; place only while flowCondition holds.
  if (working && auth.flowAgainst && flowHolds(auth.flowAgainst, flow.values, flow.described)) return { action: 'cancel', why: 'the plan\'s flowAgainst holds' };
  if (working) return none('the trailing stop-entry is working (the broker trails it)');
  if (!flowHolds(auth.flowCondition, flow.values, flow.described)) return none('the plan\'s flowCondition does not hold');
  const want = confirmOrder(auth, { price, tick, params });
  const order = { side: auth.side, size: auth.size, kind: 'confirm-stop', type: want.type, trailPrice: want.trailPrice, stopTicks: want.stopTicks };
  const problems = placementProblems({ ...auth, used: false }, order, { now, price, push, tick, account: auth.account, root: auth.root, params });
  if (problems.length) return none(problems[0]);
  return { action: 'place', why: `the push made ${push.extreme} in the zone: a trailing stop-entry ${params.confirmTicks} ticks off price`, order };
}

/**
 * At the fill of a confirm-stop (fail closed): when the push's final extreme reached the plan's stop or beyond (the trail
 * outran the watcher's resolution), or the fill itself is beyond the stop, the runner closes the position at once; the
 * entry-accuracy report counts it "filled past invalidation". { flatten, why }.
 */
function fillCheck({ auth, fill, extreme }) {
  const s = sign(auth.side);
  if (num(fill) !== null && s * (fill - auth.stop) <= 0) return { flatten: true, why: `filled at ${fill}, beyond the plan's stop ${auth.stop}` };
  if (num(extreme) !== null && s * (extreme - auth.stop) <= 0) return { flatten: true, why: `the push's extreme ${extreme} reached the plan's stop ${auth.stop} before the turn: filled past invalidation` };
  return { flatten: false, why: null };
}

/**
 * The authorization a composed arm order stands for (the gateway calls it once the gate let the order through): its kind
 * from the customTag, the level its record cites, the record's stop and size, the invalidation (the record's stop: price
 * beyond it voids the plan), an expiry maxExpiryMin away, and the confirmation it states ("confirmed: ..." in the
 * rationale, for a plain limit). { auth } or { problems } (armProblems). Pure but for the record it is given.
 */
function armFromOrder({ args, record, now, price, tick, account, root, params = PARAMS }) {
  const kind = String(args.customTag || '').startsWith(ARM_TAG) ? String(args.customTag).slice(ARM_TAG.length) : null;
  const level = record ? require('./cited-level').citedLevel(record) : null;
  const stop = record && isObj(record.plan) && isObj(record.plan.stop) ? num(record.plan.stop.price) : null;
  const confirmed = /\bconfirmed:\s*(.+)$/i.exec(String(args.rationale || ''));
  const plan = {
    side: { buy: 'long', sell: 'short' }[String(args.side || '').toLowerCase()] || null, kind, level: level ? { name: level.source, price: level.price } : null,
    size: Number(args.size), stop, invalidation: stop, expiresAt: new Date(now.getTime() + params.maxExpiryMin * 60000).toISOString(),
    confirmed: confirmed ? confirmed[1].trim() : null, flowCondition: args.flowCondition ?? null, flowAgainst: args.flowAgainst ?? null,
  };
  const problems = armProblems(plan, { price, tick, now, params });
  if (problems.length) return { problems };
  return { auth: authorize(plan, { at: now.toISOString(), account, root, record: record ? record.id : null }) };
}

module.exports = { PARAMS, KINDS, OPS, flowHolds, flowListProblem, ARM_TAG, ARMED_RE, SATISFIED_AT_ARM, armFromOrder, watchStep, fillCheck, armProblems, authorize, pushExtreme, confirmOrder, placementProblems, chaseProblem };
