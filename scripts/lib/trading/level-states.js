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
 *   closestTicks(bars, price, tick, from)             how near the bars from index `from` came to price, in ticks (0: reached)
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
const SIDES = [dirOf('high'), dirOf('low')]; // up, then down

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
 * A level's value as each bar saw it. A fixed level has one value. A developing one (the session profile's POC, VAH, VAL: they
 * move bar by bar) carries `series`, the value as of each bar index (undefined outside its window): bar j is judged against
 * the value standing when it opened, as of bar j-1, never a later one (no look-ahead). Its window is the last
 * levelStates.movingBars bars of the session; the first bar of the window only sets the value the next is judged by.
 */
const valueAt = (level, j) => (level.series ? level.series[j - 1] : level.price);
/** The value a bar was judged against, when the level has moved since (a developing level) by a tick or more: `{ then }`, else nothing. */
function thenValue(level, j, P, tickSize) {
  if (!level.series || j === undefined) return {};
  const v = valueAt(level, j);
  return finite(v) && Math.abs(v - P) >= tickSize / 2 ? { then: v } : {};
}
/** A count of closes (or bars to close back) is each bar's own against the level's value then: when that value moved off the printed one over the counted bars, say so. */
function asStood(level, extra, last, P, tickSize) {
  if (!level.series || extra.index === undefined || (extra.closesBeyond === undefined && extra.reclaimBars === undefined)) return {};
  for (let j = extra.index; j <= last; j += 1) { const v = valueAt(level, j); if (finite(v) && Math.abs(v - P) >= tickSize / 2) return { closesAsStood: true }; }
  return {};
}
/** The latest closed bar is at or through the level now: its time (the entry candle's values are printed beside the state's own). */
/** The value the latest bar was judged against, when a developing level has moved off the printed one by a tick or more. */
const nowThen = (level, last, P, tickSize) => { const t = thenValue(level, last, P, tickSize).then; return t === undefined ? {} : { nowThen: t }; };
const nowOf = (last, R, extra = {}) => {
  const high = R.far(last, 1);
  const low = R.far(last, -1);
  // How the bar met the level, from the same ticks that set the flag: its range includes the level, or the side that faced it fell short.
  const nowMeet = high >= 0 && low >= 0 ? { reached: true } : high < 0 ? { side: 'high', ticks: -high } : { side: 'low', ticks: -low };
  return { atNow: true, nowIndex: last, nowMeet, ...extra };
};
const windowStart = (bars, level) => {
  const from = spanStart(bars, level.since || null);
  return level.series && from !== null ? Math.max(from, bars.length - CFG.movingBars) + 1 : from;
};

/** The tick arithmetic every state reads: ticks beyond (on side `dir`) and the close's ticks beyond, as of bar j's own level value. */
function readerOf(bars, level, ctx) {
  const tickSize = ctx.tick;
  const inTicks = x => Math.round(x / tickSize);
  const far = (j, dir) => { const P = valueAt(level, j); return finite(P) ? inTicks(dir * ((dir > 0 ? bars[j].h : bars[j].l) - P)) : -Infinity; };
  const close = (j, dir) => { const P = valueAt(level, j); return finite(P) ? inTicks(dir * (bars[j].c - P)) : 0; };
  // The bar before j's close against bar j's level value (the level that stood when bar j opened).
  const prevClose = (j, dir) => { const P = valueAt(level, j); return finite(P) ? inTicks(dir * (bars[j - 1].c - P)) : 0; };
  return { far, close, prevClose };
}

/**
 * One level's state on bars 0..last (completed bars only; a bar after `last` is never read). ctx: { tick, atr } (atr: ATR(14)
 * as of the last bar). null: no bar in the span, or the level was already beaten before the span began (every bar beyond,
 * none to start a sweep from), so nothing can be said without guessing.
 */
function stateOf(bars, level, ctx) {
  const { price: P, side, name } = level;
  if (side === 'mid') return midStateOf(bars, level, ctx);
  const dir = dirOf(side);
  const last = bars.length - 1;
  const from = windowStart(bars, level);
  if (!finite(P) || from === null || last < 1) return null;
  const tickSize = ctx.tick;
  const minBeyond = CFG.minBeyondTicks;
  const tol = ctx.atr > 0 ? (CFG.touchAtr * ctx.atr) / tickSize + 1e-9 : 0; // in ticks (a hair over: the reach itself counts)
  // In whole ticks (bar prices and the level are on the tick): a float residue (2280.5 - 2280.4 = 0.0999...) never decides.
  const R = readerOf(bars, level, ctx);
  const farAt = j => R.far(j, dir); // ticks beyond (negative: short of it) the bar's extreme went
  const closeAt = j => R.close(j, dir);
  const window = level.series ? { window: last - from + 1 } : {};
  const record = extra => ({ name, price: P, side, away: r2(P - bars[last].c), span: last - from + 1, ...window, ...thenOf(extra.index), ...(SIDES.every(d => R.far(last, d) >= -tol) ? nowOf(last, R, nowThen(level, last, P, tickSize)) : {}), ...asStood(level, extra, last, P, tickSize), ...extra });
  const thenOf = j => thenValue(level, j, P, tickSize);
  const volOf = j => { const v = volRatioAt(bars, j); return finite(v) ? r2(v) : null; };
  // The latest sweep: a bar at least minBeyond beyond, the one before it closed at or inside the level.
  let k = -1;
  for (let j = last; j >= from; j -= 1) {
    if (farAt(j) >= minBeyond && j >= 1 && R.prevClose(j, dir) <= 0) { k = j; break; }
  }
  if (k < 0) {
    // Beyond in the span with no start to read it from: the level was beaten before it: no state, never a guess.
    for (let j = from; j <= last; j += 1) if (farAt(j) >= minBeyond) return null;
    let t = -1;
    for (let j = last; j >= from; j -= 1) if (farAt(j) >= -tol) { t = j; break; }
    if (t < 0) return record({ state: 'untouched' });
    // The touch cluster: the bars in a row ending at the latest touch (the push into the level); its busiest bar is the probe.
    let a = t;
    while (a - 1 >= from && farAt(a - 1) >= -tol) a -= 1;
    let hot = t;
    for (let j = a; j <= t; j += 1) { const v = volRatioAt(bars, j); const w = volRatioAt(bars, hot); if (finite(v) && (!finite(w) || v > w)) hot = j; }
    const bar = bars[hot];
    const burst = volOf(hot);
    const net = ctx.atr > 0 ? r2(Math.abs(bar.c - bar.o) / ctx.atr) : null;
    const absorbed = burst !== null && burst >= ABSORPTION.volRatio && net !== null && net <= ABSORPTION.progressAtr && closeAt(hot) < 0 && closeAt(last) <= 0;
    // Every measure is the probe bar's (its short, vol, net move, close and ago), never another touch bar's.
    return record({ state: absorbed ? 'held-absorbed' : 'held', at: bar.t, index: hot, barsAgo: last - hot, short: Math.max(0, -farAt(hot)), burst, net });
  }
  let back = -1;
  for (let j = k; j <= last; j += 1) if (closeAt(j) <= 0) { back = j; break; }
  let run = 0;
  for (let j = last; j >= k && closeAt(j) > 0; j -= 1) run += 1;
  // The sweep bar's own reach (one bar per line: a later bar further beyond is not this line's).
  const reach = farAt(k);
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
 * A two-sided level (the developing POC): price sits above or below it, so each side is read as a high-side and a low-side
 * level at once. Latest crossing wins (a bar at least minBeyondTicks through it, the bar before closing on the other side
 * of it): then `accepted-above|below` (acceptBars closes on the far side in a row up to the last), `crossed-above|below`
 * (closes there, fewer than acceptBars), `crossed-back` (it traded through and closed back where it came from: the bar's
 * side is `crossedTo`, the close's `side`; stale after maxAgeBars). With no crossing: `tested-above|below` (a bar within
 * touchAtr x ATR of it, the side price holds on; the probe is the busiest bar of the touch cluster), else `untouched`.
 * The probe bar is the crossing bar or the busiest touch bar, as for a one-sided level.
 */
function midStateOf(bars, level, ctx) {
  const { price: P, name } = level;
  const last = bars.length - 1;
  const from = windowStart(bars, level);
  if (!finite(P) || from === null || last < 1) return null;
  const tickSize = ctx.tick;
  const tol = ctx.atr > 0 ? (CFG.touchAtr * ctx.atr) / tickSize + 1e-9 : 0;
  const R = readerOf(bars, level, ctx);
  const window = level.series ? { window: last - from + 1 } : {};
  const touchesNow = SIDES.every(d => R.far(last, d) >= -tol);
  const record = extra => ({ name, price: P, side: 'mid', away: r2(P - bars[last].c), span: last - from + 1, ...window, ...thenValue(level, extra.index, P, tickSize), ...(touchesNow ? nowOf(last, R, nowThen(level, last, P, tickSize)) : {}), ...asStood(level, extra, last, P, tickSize), ...extra });
  const volOf = j => { const v = volRatioAt(bars, j); return finite(v) ? r2(v) : null; };
  const word = d => (d > 0 ? 'above' : 'below');
  // The latest crossing: bar j through the level toward `dir` by minBeyond ticks, the bar before closing on the other side or on it.
  let k = -1;
  let dir = 0;
  for (let j = last; j >= from && k < 0; j -= 1) {
    // The bar before closed on the far side of it (or on it) and this one traded through; if both ways qualify (the bar before
    // closed on it), the longer reach is the crossing.
    const ds = SIDES.filter(d => j >= 1 && R.far(j, d) >= CFG.minBeyondTicks && R.prevClose(j, d) <= 0).sort((a, b) => R.far(j, b) - R.far(j, a));
    if (ds.length) { k = j; dir = ds[0]; }
  }
  if (k >= 0) {
    let run = 0;
    for (let j = last; j >= k && R.close(j, dir) > 0; j -= 1) run += 1;
    const base = { at: bars[k].t, index: k, barsAgo: last - k, ticks: R.far(k, dir), excursionAtr: ctx.atr > 0 ? r2((R.far(k, dir) * tickSize) / ctx.atr) : null, burst: volOf(k), crossed: word(dir) };
    if (run >= CFG.acceptBars) return record({ state: `accepted-${word(dir)}`, ...base, closesBeyond: run });
    if (run > 0) return record({ state: `crossed-${word(dir)}`, ...base, closesBeyond: run });
    if (last - k > CFG.maxAgeBars) return null;
    let back = k;
    while (back <= last && R.close(back, dir) > 0) back += 1;
    return record({ state: 'crossed-back', ...base, reclaimBars: back - k + 1 });
  }
  const touches = j => SIDES.every(d => R.far(j, d) >= -tol); // the bar's range reaches the level within the touch reach
  let t = -1;
  for (let j = last; j >= from; j -= 1) if (touches(j)) { t = j; break; }
  if (t < 0) return record({ state: 'untouched' });
  let a = t;
  while (a - 1 >= from && touches(a - 1)) a -= 1;
  let hot = t;
  for (let j = a; j <= t; j += 1) { const v = volRatioAt(bars, j); const w = volRatioAt(bars, hot); if (finite(v) && (!finite(w) || v > w)) hot = j; }
  const held = SIDES.find(d => R.close(last, d) > 0) || 0;
  // The busiest touch bar's meeting with the level: its range includes it (reached), or the side facing it fell short by N ticks.
  const short = Math.max(0, -Math.min(R.far(hot, 1), R.far(hot, -1)));
  return record({ state: held ? `tested-${word(held)}` : 'tested-on', at: bars[hot].t, index: hot, barsAgo: last - hot, burst: volOf(hot), ...(short ? { touchShort: short } : {}) });
}

/**
 * The config's levels out of the briefing's [name, price] list, each with its side (levelStates.levels), the nearest
 * `maxLevels` to `price` (one per side and price: two names on the same price are one level, the first named).
 * `sinceOf(name, price)`: when the level began to exist (an ISO time), or null (fixed before the session).
 */
function statesFor(named, { price, sinceOf = () => null, skip = () => false, moving = () => false, all = false }) {
  const seen = new Set();
  const out = [];
  // A fixed level is named before a developing one: on one price the fixed one stands (a swing is not replaced by a profile level).
  const ordered = [...named.filter(([n]) => !moving(n)), ...named.filter(([n]) => moving(n))];
  for (const [name, p] of ordered) {
    const side = CFG.levels[name];
    if (!side || !finite(p) || skip(name) || seen.has(`${side}:${p}`)) continue;
    seen.add(`${side}:${p}`);
    out.push({ name, price: p, side, since: sinceOf(name, p) });
  }
  const sorted = out.sort((a, b) => Math.abs(a.price - price) - Math.abs(b.price - price));
  return all ? sorted : sorted.slice(0, CFG.maxLevels);
}

/**
 * The states of the nearest `maxLevels` of `levels` (statesFor with `all`, nearest first). A developing level (`isMoving`) that
 * is untouched and more than levelStates.movingNearAtr x ATR(14) from the last close takes no slot: a far session level says
 * nothing, and the next nearest level stands in its place. Nor does a level with no state (stateOf null: beaten before its span).
 */
function nearestStatesOf(bars, levels, { tick, atr = atrOf(bars).filter(finite).pop(), isMoving = () => false } = {}) {
  const ctx = { tick, atr };
  const last = bars[bars.length - 1].c;
  const kept = [];
  const states = new Map();
  for (const l of levels) {
    const st = stateOf(bars, l, ctx);
    states.set(l, st);
    const far = isMoving(l.name) && st && st.state === 'untouched' && atr > 0 && Math.abs(l.price - last) > CFG.movingNearAtr * atr;
    // A level with no state (beaten before its span: nothing to say) prints no line, so it takes no slot either.
    if (!far && st) kept.push(l);
    if (kept.length >= CFG.maxLevels) break;
  }
  return kept.map(l => states.get(l)).filter(Boolean);
}

function levelStatesOf(bars, levels, { tick, atr = atrOf(bars).filter(finite).pop() } = {}) {
  const ctx = { tick, atr };
  return levels.map(l => stateOf(bars, l, ctx)).filter(Boolean);
}

/**
 * How near the bars from index `from` on came to `price`, in whole ticks: 0 when a bar traded at or through it, else the
 * nearest bar extreme's distance (a bar's high and low are its trades' extremes); null without a bar, a price or a tick.
 * The Tape line reads it against the broker's band: no bar within the band, no trade near the level (level-tape.js).
 */
function closestTicks(bars, price, tick, from) {
  if (!Array.isArray(bars) || !finite(price) || !(tick > 0) || !(from >= 0) || from >= bars.length) return null;
  let best = Infinity;
  for (let j = from; j < bars.length; j += 1) {
    const b = bars[j];
    const d = price > b.h ? price - b.h : price < b.l ? b.l - price : 0;
    if (d < best) best = d;
  }
  return Math.round(best / tick);
}

const ago = n => (n === 0 ? 'this bar' : `${n} bar${n === 1 ? '' : 's'} ago`);
const ticks = n => `${n} tick${n === 1 ? '' : 's'}`;
const vol = b => (b === null ? '' : `, vol ${b}x`);

/**
 * The summary's line for one state (level: the briefing's price formatter; tf: the bars' timeframe; et: the briefing's time
 * formatter; fieldsText: the probe bar's values, broker-fields.js describedAt, or null). The values name their bar by its
 * own time, so they are never read as another bar's.
 */
function levelStateLine(s, { tf = '3m', level = x => x, et = x => x, fieldsText = null, nowText = null, nowAt = null } = {}) {
  const span = s.window ? `the last ${s.window} bars` : `${s.span} bars of the session`;
  const where = s.away > 0 ? `${r2(s.away)} above` : s.away < 0 ? `${r2(-s.away)} below` : 'at price';
  const head = `- Level ${s.name} ${level(s.price)} (${where}): `;
  const tail = tailOf(s, fieldsText, nowText, nowAt, et, level);
  const then = s.then !== undefined ? ` as it stood then (${level(s.then)})` : '';
  const stood = s.closesAsStood ? ' as it stood at each bar' : '';
  if (s.side === 'mid' && s.state !== 'untouched') return midLine(s, { head, tf, tail, ago, then, stood });
  // The side, named: a high is swept by trading above it and taken back by a close below it; a low the mirror (read check:
  // the model read "beyond" from where price sits now and inverted the side).
  const out = s.side === 'high' ? 'above' : 'below';
  const back = s.side === 'high' ? 'below' : 'above';
  const beyond = `the sweep bar (${ago(s.barsAgo)}) traded ${ticks(s.ticks)} (${s.excursionAtr ?? '?'} x ${tf} ATR(14)) ${out} it${then}${vol(s.burst)}`;
  const touch = `the busiest touch bar (${ago(s.barsAgo)}) ${ticks(s.short)} short${then}${vol(s.burst)}`;
  switch (s.state) {
    case 'untouched': return `${head}untouched (no bar within reach in ${span}).`;
    case 'held': return `${head}held: ${touch}${tail}.`;
    case 'held-absorbed': return `${head}held-absorbed (effort without result): ${touch}, net move ${s.net} ${tf} ATR, closed back${tail}.`;
    case 'swept-reclaimed': return `${head}swept-reclaimed: ${beyond}; closed back ${back} it${stood} in ${s.reclaimBars} bar${s.reclaimBars === 1 ? '' : 's'}${tail}.`;
    case 'swept-accepted': return `${head}swept-accepted: ${beyond}; ${s.closesBeyond} closes ${out} it${stood}${tail}.`;
    default: return `${head}swept-open: ${beyond}; ${s.closesBeyond} close${s.closesBeyond === 1 ? '' : 's'} ${out} it${stood} of ${CFG.acceptBars} needed, none back${tail}.`;
  }
}

/** The values that end a state's line: the state's own bar (its time), and, when the latest closed bar is at or through the level, that bar's (the entry candle). */
function tailOf(s, fieldsText, nowText, nowAt, et, level = x => x) {
  // How the latest bar met the level (a bar inside the touch reach but short of the level is not a touch).
  const m = s.nowMeet;
  const judged = s.nowThen !== undefined ? ` as it stood then (${level(s.nowThen)})` : '';
  const meet = !m ? null : `${m.reached ? 'it reached it' : `its ${m.side} ${ticks(m.ticks)} short of it`}${judged}`;
  const own = fieldsText && s.at ? `broker values on the ${et(s.at)} ET bar${meet && s.index === s.nowIndex ? ` (${meet})` : ''}: ${fieldsText}` : null;
  const now = nowText && nowAt ? `${own ? 'on' : 'broker values on'} this bar (${et(nowAt)} ET${meet ? `; ${meet}` : ''}): ${nowText}` : null;
  const parts = [own, now].filter(Boolean);
  return parts.length ? `; ${parts.join('; ')}` : '';
}

/** The summary's line for a two-sided level's state: the side named (above it / below it), never "beyond". */
function midLine(s, { head, tf, tail, ago, then, stood }) {
  const to = s.crossed;
  const from = to === 'above' ? 'below' : 'above';
  const touched = s.touchShort ? `came within ${ticks(s.touchShort)} of it` : 'reached it';
  const bar = `the crossing bar (${ago(s.barsAgo)}) traded ${ticks(s.ticks)} (${s.excursionAtr ?? '?'} x ${tf} ATR(14)) ${to} it${then}${vol(s.burst)}`;
  switch (s.state) {
    case 'tested-above': case 'tested-below': return `${head}${s.state}: the busiest touch bar (${ago(s.barsAgo)}) ${touched}${then}${vol(s.burst)}; price holds ${s.state.replace('tested-', '')} it${tail}.`;
    case 'tested-on': return `${head}tested-on: the busiest touch bar (${ago(s.barsAgo)}) ${touched}${then}${vol(s.burst)}; the last close is on it${tail}.`;
    case 'crossed-back': return `${head}crossed-back: ${bar}; closed back ${from} it${stood} in ${s.reclaimBars} bar${s.reclaimBars === 1 ? '' : 's'}${tail}.`;
    case 'crossed-above': case 'crossed-below': return `${head}${s.state}: ${bar}; ${s.closesBeyond} close${s.closesBeyond === 1 ? '' : 's'} ${to} it${stood} of ${CFG.acceptBars} needed, none back${tail}.`;
    default: return `${head}${s.state}: ${bar}; ${s.closesBeyond} closes ${to} it${stood}${tail}.`;
  }
}

module.exports = { stateOf, statesFor, levelStatesOf, nearestStatesOf, levelStateLine, spanStart, closestTicks, STATES: ['untouched', 'held', 'held-absorbed', 'swept-reclaimed', 'swept-accepted', 'swept-open'], MID_STATES: ['untouched', 'tested-above', 'tested-below', 'tested-on', 'crossed-above', 'crossed-below', 'crossed-back', 'accepted-above', 'accepted-below'] };
