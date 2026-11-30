'use strict';

/**
 * The level states: for each of the briefing's nearest levels, what the session's completed bars did there, in one named
 * state. A READ, never a gate, a veto, a size or an exit (nothing decides on it: tests/plugin/level-states-readers.test.js);
 * not a measured filter: a stop run that is taken back, or a level that holds on effort, was not shown to improve
 * entries, and a model reading these states is untested.
 *
 * Price action and bar volume only; no arithmetic on a broker's fields here (the broker server computes them): when the
 * server describes its bar fields, the probe bar's values as the server says to show them follow the line (broker-fields.js
 * describedAt), naming that bar by its time; their meanings are the Broker bar fields line's, said once. One bar only:
 * nothing is summed or compared across bars.
 *
 * A level has a SIDE: `high` is swept by trading above it, `low` by trading below it (the states mirror). Beyond = on that
 * side. A level is read on the completed bars of the current session (18:00 ET) that came after it existed (`since`);
 * the current session's own highs and lows are never levels here (the bars made them). Latest event wins: the latest
 * sweep (a trade at least minBeyondTicks beyond, from a bar that closed at or inside the level) decides, else the latest
 * touch (a bar's extreme within touchAtr x ATR(14) of it, not a sweep), else untouched.
 *
 *   untouched        no bar traded within touchAtr x ATR of it, or beyond it, in the span
 *   held             touched, price stayed on its side, no burst: the level held quietly
 *   held-absorbed    touched with a burst (the bar's volume >= the absorption read's volumeHigh x the mean of the 20 bars
 *                    before it: composed-reads ABSORPTION, one definition) and little progress (net move <= its
 *                    absorptionProgressAtr), the bar closing back inside (below the level, for a high one): effort without result.
 *                    The burst bar is the state's probe bar: its time, index and bars ago (a later, quieter touch is not it)
 *   swept-reclaimed  traded beyond, then a completed bar closed back inside (how many bars it took)
 *                    older than maxAgeBars (config: the briefing's sweep look-back, structure.sweepBars): no state, no line
 *   swept-accepted   traded beyond and closed beyond on acceptBars completed bars in a row, up to the last one (two: the
 *                    breakout-vs-fakeout skill's "two or more"; a close back inside later makes it swept-reclaimed, as sweeps()
 *                    flags a reclaim within 3 bars of the sweep)
 *   swept-open       traded beyond with closes beyond, fewer than acceptBars so far and none back: not yet either
 *
 * One bar per line: every bar measure a line prints (its ticks beyond or short, its vol, its net move, its ago, and the
 * broker's values) is the one probe bar's: a sweep's bar for a swept state, the busiest bar of the touch cluster for a
 * held one. The counts (closes beyond, bars to reclaim) are the sequence's, said as counts.
 * The vol is the bar's volume against the mean of the 20 bars before it (candle-facts.js volRatioAt, the candle lines'
 * `vol`). That is not a same-time-of-day norm: at the 09:30 open the bars before it are thin overnight ones, so the
 * open's bursts read high.
 *
 *   levelStatesOf(bars, levels, { tick, atr })         [state] for the nearest levels (levels: [{ name, price, side, since }]);
 *                                                      atr: ATR(14) as of the last bar (default: the bars' last finite one)
 *   statesFor(named, { price, since, ... })            the config's levels out of the briefing's [name, price] list
 *   stateOf(bars, level, ctx)                          one level's state record, or null (broken before the span, or no span)
 *   levelStateLine(s, { tf, level, et, fieldsText })   the summary's line; fieldsText (the probe bar's values) ends it,
 *                                                      naming that bar by et(s.at)
 */

const { atr: atrOf, sessionKey } = require('./indicators');
const { GLOBEX_OPEN_MIN } = require('./clock');
const { volRatioAt } = require('./candle-facts');
const { ABSORPTION } = require('./composed-reads');

const CFG = require('../tunables').analysis().levelStates; // config/analysis.json levelStates
const finite = x => typeof x === 'number' && Number.isFinite(x);
const r2 = x => (finite(x) ? Math.round(x * 100) / 100 : null);
const dirOf = side => (side === 'high' ? 1 : -1);

/** The index of the first bar of the last bar's session (18:00 ET), and of the first bar at or after `since` (null: none). */
function spanStart(bars, since = null) {
  const key = sessionKey(bars[bars.length - 1].t, GLOBEX_OPEN_MIN);
  let from = bars.length - 1;
  while (from > 0 && sessionKey(bars[from - 1].t, GLOBEX_OPEN_MIN) === key) from -= 1;
  if (since) {
    const t = Date.parse(since);
    const k = bars.findIndex((b, i) => i >= from && Date.parse(b.t) >= t);
    return k < 0 ? null : k;
  }
  return from;
}

/**
 * One level's state on bars 0..last (completed bars only; a bar after `last` is never read). ctx: { tick, atr } (atr: ATR(14)
 * as of the last bar). null: no bar in the span, or the level was already beaten before the span began (every bar beyond,
 * none to start a sweep from), so nothing can be said without guessing.
 */
function stateOf(bars, level, ctx) {
  const { price: P, side, name } = level;
  const dir = dirOf(side);
  const last = bars.length - 1;
  const from = spanStart(bars, level.since || null);
  if (!finite(P) || from === null || last < 1) return null;
  const tickSize = ctx.tick;
  const minBeyond = CFG.minBeyondTicks;
  const tol = ctx.atr > 0 ? (CFG.touchAtr * ctx.atr) / tickSize + 1e-9 : 0; // in ticks (a hair over: the reach itself counts)
  // In whole ticks (bar prices and the level are on the tick): a float residue (2280.5 - 2280.4 = 0.0999...) never decides.
  const inTicks = x => Math.round(x / tickSize);
  const farOf = b => inTicks(dir * ((dir > 0 ? b.h : b.l) - P)); // ticks beyond (negative: short of it) the bar's extreme went
  const closeOf = b => inTicks(dir * (b.c - P));
  const record = extra => ({ name, price: P, side, away: r2(P - bars[last].c), span: last - from + 1, ...extra });
  const volOf = j => { const v = volRatioAt(bars, j); return finite(v) ? r2(v) : null; };
  // The latest sweep: a bar at least minBeyond beyond, the one before it closed at or inside the level.
  let k = -1;
  for (let j = last; j >= from; j -= 1) {
    if (farOf(bars[j]) >= minBeyond && j >= 1 && closeOf(bars[j - 1]) <= 0) { k = j; break; }
  }
  if (k < 0) {
    // Beyond in the span with no start to read it from: the level was beaten before it: no state, never a guess.
    if (bars.slice(from).some(b => farOf(b) >= minBeyond)) return null;
    let t = -1;
    for (let j = last; j >= from; j -= 1) if (farOf(bars[j]) >= -tol) { t = j; break; }
    if (t < 0) return record({ state: 'untouched' });
    // The touch cluster: the bars in a row ending at the latest touch (the push into the level); its busiest bar is the probe.
    let a = t;
    while (a - 1 >= from && farOf(bars[a - 1]) >= -tol) a -= 1;
    let hot = t;
    for (let j = a; j <= t; j += 1) { const v = volRatioAt(bars, j); const w = volRatioAt(bars, hot); if (finite(v) && (!finite(w) || v > w)) hot = j; }
    const bar = bars[hot];
    const burst = volOf(hot);
    const net = ctx.atr > 0 ? r2(Math.abs(bar.c - bar.o) / ctx.atr) : null;
    const absorbed = burst !== null && burst >= ABSORPTION.volRatio && net !== null && net <= ABSORPTION.progressAtr && closeOf(bar) < 0 && closeOf(bars[last]) <= 0;
    // Every measure is the probe bar's (its short, vol, net move, close and ago), never another touch bar's.
    return record({ state: absorbed ? 'held-absorbed' : 'held', at: bar.t, index: hot, barsAgo: last - hot, short: Math.max(0, -farOf(bar)), burst, net });
  }
  let back = -1;
  for (let j = k; j <= last; j += 1) if (closeOf(bars[j]) <= 0) { back = j; break; }
  let run = 0;
  for (let j = last; j >= k && closeOf(bars[j]) > 0; j -= 1) run += 1;
  // The sweep bar's own reach (one bar per line: a later bar further beyond is not this line's).
  const reach = farOf(bars[k]);
  const state = run >= CFG.acceptBars ? 'swept-accepted' : run > 0 ? 'swept-open' : 'swept-reclaimed';
  // A taken-back sweep is that bar's read only while it is recent: older than maxAgeBars (the look-back the briefing's own sweep
  // flags use) it prints nothing, never "reclaimed in 34 bars" for a sweep from the open. An accepted or still-open break stands.
  if (state === 'swept-reclaimed' && last - k > CFG.maxAgeBars) return null;
  return record({
    state, at: bars[k].t, index: k, barsAgo: last - k, ticks: reach, excursionAtr: ctx.atr > 0 ? r2((reach * tickSize) / ctx.atr) : null,
    burst: volOf(k), ...(state === 'swept-reclaimed' ? { reclaimBars: back - k + 1 } : { closesBeyond: run }),
  });
}

/**
 * The config's levels out of the briefing's [name, price] list, each with its side (levelStates.levels), the nearest
 * `maxLevels` to `price` (one per side and price: two names on the same price are one level, the first named).
 * `sinceOf(name, price)`: when the level began to exist (an ISO time), or null (fixed before the session).
 */
function statesFor(named, { price, sinceOf = () => null, skip = () => false }) {
  const seen = new Set();
  const out = [];
  for (const [name, p] of named) {
    const side = CFG.levels[name];
    if (!side || !finite(p) || skip(name) || seen.has(`${side}:${p}`)) continue;
    seen.add(`${side}:${p}`);
    out.push({ name, price: p, side, since: sinceOf(name, p) });
  }
  return out.sort((a, b) => Math.abs(a.price - price) - Math.abs(b.price - price)).slice(0, CFG.maxLevels);
}

function levelStatesOf(bars, levels, { tick, atr = atrOf(bars).filter(finite).pop() } = {}) {
  const ctx = { tick, atr };
  return levels.map(l => stateOf(bars, l, ctx)).filter(Boolean);
}

const ago = n => (n === 0 ? 'this bar' : `${n} bar${n === 1 ? '' : 's'} ago`);
const ticks = n => `${n} tick${n === 1 ? '' : 's'}`;
const vol = b => (b === null ? '' : `, vol ${b}x`);

/**
 * The summary's line for one state (level: the briefing's price formatter; tf: the bars' timeframe; et: the briefing's time
 * formatter; fieldsText: the probe bar's values, broker-fields.js describedAt, or null). The values name their bar by its
 * own time, so they are never read as another bar's.
 */
function levelStateLine(s, { tf = '3m', level = x => x, et = x => x, fieldsText = null } = {}) {
  const where = s.away > 0 ? `${r2(s.away)} above` : s.away < 0 ? `${r2(-s.away)} below` : 'at price';
  const head = `- Level ${s.name} ${level(s.price)} (${where}): `;
  // The side, named: a high is swept by trading above it and taken back by a close below it; a low the mirror (read check:
  // the model read "beyond" from where price sits now and inverted the side).
  const out = s.side === 'high' ? 'above' : 'below';
  const back = s.side === 'high' ? 'below' : 'above';
  const beyond = `the sweep bar (${ago(s.barsAgo)}) traded ${ticks(s.ticks)} (${s.excursionAtr ?? '?'} x ${tf} ATR(14)) ${out} it${vol(s.burst)}`;
  const touch = `the busiest touch bar (${ago(s.barsAgo)}) ${ticks(s.short)} short${vol(s.burst)}`;
  const tail = fieldsText ? `; broker values on the ${et(s.at)} ET bar: ${fieldsText}` : '';
  switch (s.state) {
    case 'untouched': return `${head}untouched (no bar within reach in ${s.span} bars of the session).`;
    case 'held': return `${head}held: ${touch}.`;
    case 'held-absorbed': return `${head}held-absorbed (effort without result): ${touch}, net move ${s.net} ${tf} ATR, closed back${tail}.`;
    case 'swept-reclaimed': return `${head}swept-reclaimed: ${beyond}; closed back ${back} it in ${s.reclaimBars} bar${s.reclaimBars === 1 ? '' : 's'}${tail}.`;
    case 'swept-accepted': return `${head}swept-accepted: ${beyond}; ${s.closesBeyond} closes ${out} it${tail}.`;
    default: return `${head}swept-open: ${beyond}; ${s.closesBeyond} close${s.closesBeyond === 1 ? '' : 's'} ${out} it of ${CFG.acceptBars} needed, none back${tail}.`;
  }
}

module.exports = { stateOf, statesFor, levelStatesOf, levelStateLine, spanStart, STATES: ['untouched', 'held', 'held-absorbed', 'swept-reclaimed', 'swept-accepted', 'swept-open'] };
