'use strict';

/**
 * The armed authorizations of a harness home (trading/armed-entry.js authorize): one JSON line per event in
 * <home>/armed-authorizations.jsonl, append-only, so the run keeps every plan armed and what became of it (the entry
 * accuracy report counts the confirmations that never came: expired unused).
 *
 *   FILE
 *   record(home, event)                       append { kind: 'authorized' | 'used' | 'placed' | 'cancelled' | 'push' | 'filled', ... }
 *                                             (at, id required; push: the extreme the runner saw; placed: the order's
 *                                             trigger, its stop or limit price; filled: pastInvalidation, extremeTicks,
 *                                             triggerTicks, the fill past that trigger in the trade's direction, and
 *                                             extensionTicks, the push past its extreme at the placement)
 *   states(home)                              id -> { auth, used: { at, orderId } | null, cancelled: { at, why } | null }
 *   live(home, { account, root, now })       the one authorization of that account and family neither used, cancelled
 *                                             nor expired at `now`, or null (one armed entry at a time: a second is
 *                                             refused by arm, never queued)
 *   arm(home, auth, { now })                  records it, or throws when one is live for its account and family
 *   use(home, id, { at, orderId })            marks it used (single use), or throws when it is not live
 *   pushOf(home, id)                          the push extreme the runner last recorded for it ({ extreme }), or null
 *   summary(home, { now, from, to })          { authorized, used, cancelled, expiredUnused, filled, filledPastInvalidation,
 *                                             placedUnfilled, fillToExtremeTicks and fillToTriggerTicks { stop, limit },
 *                                             extensionTicks (medians), barResolution, unreadable, live } over the plans armed in
 *                                             [from, to) (ms; either absent: unbounded), so a run's report counts its own
 *                                             plans, never another run's in the same home; unreadable: the plans whose
 *                                             arm time can't be read (in no window), counted apart
 */

const fs = require('fs');
const path = require('path');

const FILE = 'armed-authorizations.jsonl';
const median = xs => { if (!xs.length) return null; const v = [...xs].sort((a, b) => a - b); const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const isPrice = x => typeof x === 'number' && Number.isFinite(x) && x > 0;

function record(home, event) {
  if (!isObj(event) || !['authorized', 'used', 'placed', 'cancelled', 'push', 'filled'].includes(event.kind) || !event.id || !Number.isFinite(Date.parse(event.at))) {
    throw new Error(`not an armed-authorization event: ${JSON.stringify(event)}`);
  }
  fs.mkdirSync(home, { recursive: true });
  fs.appendFileSync(path.join(home, FILE), `${JSON.stringify(event)}\n`);
}

function states(home) {
  let text;
  try { text = fs.readFileSync(path.join(home, FILE), 'utf8'); } catch (_err) { return new Map(); }
  const out = new Map();
  for (const line of text.split('\n').filter(Boolean)) {
    let e;
    try { e = JSON.parse(line); } catch (_err) { continue; }
    if (!isObj(e) || !e.id) continue;
    // The authorization rides in its event whole (`auth`): its own `kind` (the plan's) never meets the event's.
    if (e.kind === 'authorized' && isObj(e.auth)) out.set(e.id, { auth: e.auth, used: null, cancelled: null, filled: null });
    const s = out.get(e.id);
    if (!s) continue;
    if (e.kind === 'used' && !s.used) s.used = { at: e.at, orderId: e.orderId ?? null };
    // The runner's placement as the broker answered it: its order id (a fill between passes is matched to it), or shadow.
    if (e.kind === 'placed' && (!s.placed || s.placed.orderId === null)) {
      const trigger = isPrice(e.trigger) ? e.trigger : s.placed && isPrice(s.placed.trigger) ? s.placed.trigger : null;
      s.placed = { at: e.at, orderId: Number.isFinite(Number(e.orderId)) && e.orderId !== null ? Number(e.orderId) : null, shadow: e.shadow === true, trigger: trigger ?? null };
    }
    if (e.kind === 'cancelled' && !s.cancelled) s.cancelled = { at: e.at, why: e.why || null };
    if (e.kind === 'push' && Number.isFinite(e.extreme)) s.push = { extreme: e.extreme, at: e.at };
    if (e.kind === 'filled' && !s.filled) s.filled = { at: e.at, pastInvalidation: e.pastInvalidation === true, fill: Number.isFinite(e.fill) ? e.fill : null, extremeTicks: Number.isFinite(e.extremeTicks) ? e.extremeTicks : null, triggerTicks: Number.isFinite(e.triggerTicks) ? e.triggerTicks : null, extensionTicks: Number.isFinite(e.extensionTicks) ? e.extensionTicks : null, resolution: e.resolution === 'bar' ? 'bar' : null };
  }
  return out;
}

const alive = (s, now) => !s.used && !s.cancelled && Date.parse(s.auth.expiresAt) > now.getTime();

function live(home, { account, root, now }) {
  const hits = [...states(home).values()].filter(s => alive(s, now) && s.auth.account === String(account) && s.auth.root === root);
  return hits.length ? hits[hits.length - 1].auth : null;
}

function arm(home, auth, { now }) {
  const held = live(home, { account: auth.account, root: auth.root, now });
  if (held) throw new Error(`an armed entry is already live for ${auth.root} (armed ${held.at}, expires ${held.expiresAt}): one at a time; cancel it first`);
  record(home, { kind: 'authorized', id: auth.id, at: auth.at, auth });
}

function use(home, id, { at, orderId = null }) {
  const s = states(home).get(id);
  if (!s || !alive(s, new Date(at))) throw new Error(`armed authorization ${id} is not live (used, cancelled, expired or unknown)`);
  // Single use across processes (the runner's gateway and any other): an exclusive create per id, so two placements read
  // live at once can't both spend it; the second throws.
  const dir = path.join(home, 'armed-used');
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.writeFileSync(path.join(dir, encodeURIComponent(id)), at, { flag: 'wx' });
  } catch (err) {
    if (err.code === 'EEXIST') throw new Error(`armed authorization ${id} is not live (used, cancelled, expired or unknown)`, { cause: err });
    throw err;
  }
  record(home, { kind: 'used', id, at, orderId });
}

/** The push extreme the runner last recorded for an authorization ({ extreme }), or null. */
function pushOf(home, id) {
  const s = states(home).get(id);
  return s && s.push ? { extreme: s.push.extreme } : null;
}

function summary(home, { now, from = -Infinity, to = Infinity }) {
  const every = [...states(home).values()];
  const all = every.filter(s => { const t = Date.parse(s.auth.at); return t >= from && t < to; });
  // The targets' fills: tick resolution only (a bar-resolution fill's measures are lower bounds, reported apart).
  const tickRes = s => s.filled && s.filled.resolution !== 'bar';
  const fills = key => all.filter(s => tickRes(s) && Number.isFinite(s.filled[key]));
  const barRes = all.filter(s => s.filled && s.filled.resolution === 'bar');
  const isLimit = s => s.auth.kind === 'limit';
  return {
    authorized: all.length,
    used: all.filter(s => s.used).length,
    cancelled: all.filter(s => !s.used && s.cancelled).length,
    expiredUnused: all.filter(s => !s.used && !s.cancelled && Date.parse(s.auth.expiresAt) <= now.getTime()).length,
    filled: all.filter(s => s.filled).length,
    // At tick resolution; a bar-resolution fill's is a lower bound, counted in barResolution.
    filledPastInvalidation: all.filter(s => tickRes(s) && s.filled.pastInvalidation).length,
    // Placed and never filled (settled by the runner: its order cancelled or gone): a miss, as an expired unused plan.
    placedUnfilled: all.filter(s => s.used && s.cancelled && !s.filled).length,
    // The median fill-to-extreme in ticks (the fill from the push's extreme as known by the fill, in the trade's
    // direction), null with none. By kind: the confirm-stop yardstick (confirmTicks plus its margin) is the stop-entries'; the limits' apart.
    fillToExtremeTicks: {
      stop: median(fills('extremeTicks').filter(s => !isLimit(s)).map(s => s.filled.extremeTicks)),
      limit: median(fills('extremeTicks').filter(isLimit).map(s => s.filled.extremeTicks)),
    },
    // The slippage: the median fill past the order's own trigger in ticks (a stop-entry's stop, a limit's price; positive
    // is worse, in the trade's direction); a fill recorded without it (an older store) is left out; null with none.
    // By kind: a stop-entry's (its stop) and a limit's (its price) apart, the slippage target being the stop-entries'.
    fillToTriggerTicks: {
      stop: median(fills('triggerTicks').filter(s => !isLimit(s)).map(s => s.filled.triggerTicks)),
      limit: median(fills('triggerTicks').filter(isLimit).map(s => s.filled.triggerTicks)),
    },
    // How far the push extended past the extreme it had made at the placement, by the fill (ticks, in the trade's
    // direction: further against it is positive): reported, never a target; null with none.
    extensionTicks: median(fills('extensionTicks').map(s => s.filled.extensionTicks)),
    // Fills stamped at their bar's close (bar resolution: that bar read from its open to the fill price), never in the
    // medians above: how many, and their fill-to-extreme median, a lower bound.
    barResolution: { n: barRes.length, fillToExtremeTicks: median(barRes.filter(s => Number.isFinite(s.filled.extremeTicks)).map(s => s.filled.extremeTicks)), filledPastInvalidation: barRes.filter(s => s.filled.pastInvalidation).length },
    // Plans whose arm time can't be read: in no window, so counted here, never dropped silently.
    unreadable: every.filter(s => !Number.isFinite(Date.parse(s.auth.at))).length,
    live: all.filter(s => alive(s, now)).length,
  };
}

module.exports = { FILE, record, states, live, arm, use, pushOf, summary };
