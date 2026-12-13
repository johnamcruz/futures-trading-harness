'use strict';

/**
 * Entry accuracy (docs/EXPERT-READS.md step 1, "Measure lateness first"; the owner: "it needs to enter accurately, not
 * late"): for every filled entry of a run, how far its fill was from the level its plan cited and from the reaction's
 * extreme, how long after the level's touch it filled, how much R was left after it, and whether it was LATE.
 * Analysis after the run only (the fills, the compose records, the served bars), written into the run's trend-capture
 * document beside the ride (trend-capture.js `entries[].accuracy`, `totals.accuracy`); never shown to the model.
 *
 * Every distance is side-aware and signed the same way: positive is the fill PAST the reference in the trade's direction
 * (a long filled above, a short below: paid up, chased), negative is better than it. In ticks (the plan's tick) and in R
 * (the stop the trade held: trade-basis.js, else the plan's).
 *
 *   level            the level the plan cited (citedLevel), from structured fields only, of the reads whose check is
 *                    true (a failed read is skipped, never cited): the compose record's location
 *                    `at` read's accepted price first (its check's `matched`: never `value`, the first price listed; no
 *                    single accepted price cites none), else a setup (then location) read's level whose name ends in its
 *                    price ("15m swing low 21480"), else a candle relation's gap edge priced in its check's fact. Never a
 *                    number in free text (a why, "200 ema"), the stop or a level in the way; a level name with two prices
 *                    cites none. An entry whose plan cites no priced level (a momentum or market setup) has none: counted
 *                    apart, never guessed (late null).
 *   seen             the bars the fill had seen: those that closed at or before the fill, and the bar holding it when the
 *                    fill is strictly inside it, counted only as far as is knowable by the fill (its open and the fill's
 *                    own price: its high and low may have come after). The replay's stamps: a resting fill on the bar rule
 *                    at its one-minute bar's close; on the trade tape (the queue fill model) at the print that filled it;
 *                    a market fill (marketFill "now") at the replay moment it arrived, inside its minute or on a bar's
 *                    open; on "next-bar" at the next bar's open. On a boundary the bar that opens at the fill is after it,
 *                    never read for the touch or the extreme.
 *   touch            a seen bar of the fill's session (the run's session window holding the fill) whose range holds the
 *                    level (within touchTicks). The touch EPISODE the fill belongs to starts at a touch after
 *                    price was away from the level (a bar wholly more than late.awayTicks from it), or at the session's
 *                    first touch: repeated touches of a level price keeps returning to (VWAP, a POC) are one episode only
 *                    while price stays near it. secondsFromEpisode is the fill time minus that episode's first bar's CLOSE
 *                    (0 when the fill is inside that bar): the level was touched by then, so it is a LOWER bound, short of
 *                    the true lag by at most one base bar, and LATE on time is never a bar's width early; null (and
 *                    touchAt null) when no seen bar touched the level (a resting order filled first, or a gap). The
 *                    touch, the episode, these lags and LATE are read on the run's BASE bars only, for every entry
 *                    (entryAccuracyOn): an episode's boundaries depend on the bars' resolution (a one-minute excursion
 *                    away is inside a 3m bar near the level), so one yardstick per run. Diagnostics beside it:
 *                    secondsFromTouch from the session's first touch, secondsFromLastTouch from the latest seen bar
 *                    holding it, timed from those bars' closes the same way; secondsFromEpisodeFine, where the
 *                    one-minute bars serve the entry, from the close of their first minute holding the level from the
 *                    base episode's first bar (its start refined; null on the base bars alone).
 *   extreme          the reaction's extreme by the fill: the most adverse price (a long's lowest low, a short's highest
 *                    high) on the seen bars from the base episode's first bar (no touch or no level: the plan's bar), so
 *                    extremeTicks/extremeR say how much of the turn was gone when the entry filled. extremeWhen: 'before'
 *                    the fill, or in the bar holding it ('fill bar': the order inside the bar is unknown). What price did
 *                    against the trade after the fill is adverseR (the round trip's maeR on the stop it held), never the
 *                    extreme.
 *   leftR            the R left after entry: the favourable excursion before the stop or the exit (the round trip's mfeR on
 *                    the stop it held: what the trade could have banked as managed).
 *   leftToStopR      the same with no exit: the best excursion on the bars from the first that opens at or after the fill
 *                    (the bar holding a mid-bar fill is never read for it: its high may have come first) until a bar touches
 *                    the held stop (that bar's excursion not counted) or the session window ends (a bar opening at its end
 *                    never counted): the design's L3 measure, the room the reaction gave, whoever exited. Pessimistic like
 *                    the replay's same-bar rule (a bar reaching both is a loss): 0 when the fill's own bar reaches the stop
 *                    (the bar holding a mid-bar fill; for a boundary stamp the bar ending at it, the minute a resting fill
 *                    stamped at its close filled in; a market fill at a bar's open is judged on both bars beside it).
 *   roomR            the room known AT entry: the plan's first opposing level in the way (the compose record's inTheWay)
 *                    from the fill, in R, and that level's name (roomLevel); null when the plan named none in the way.
 *   late             the entry is LATE when its fill is more than late.ticks past the cited level ('past-level') or more
 *                    than late.seconds after its touch episode's start ('after-touch') (config/replay.json
 *                    entryAccuracy.late, pinned exactly). `lateWhy` lists which ([] when on time); `late` is null when
 *                    neither could be measured (no level cited).
 *   crowded          its own flag, never part of LATE: the room known at entry is under crowded.roomR (pinned exactly);
 *                    null when the plan named no level in the way. The summary counts it by the level in the way.
 *
 *   PARAMS                                    config/replay.json entryAccuracy (frozen)
 *   sessionBounds(spec)                       ms => { start, end } of the session window holding ms (the runner's sessions
 *                                             spec; outside every window: the last one that ended within a day before it)
 *   citedLevel(record)                        { price, source } or null (pure)
 *   firstTouch(bars, { level, fromMs, toMs, tolerance })   { at, ms } of the first bar holding the level, or null
 *   episodeStart(bars, { level, fromMs, toMs, tolerance, away })   { at, ms } of the touch episode's first bar, or null
 *   entryAccuracy({ side, fill, fillMs, riskPts, tick, record, bars, stepMs, sessionStartMs, sessionEndMs, mfeR, maeR, params })
 *                                             the entry's measures (see the header) (pure)
 *   covers(bars, stepMs, fromMs, toMs)        every bar opening in [fromMs, toMs) is there (pure)
 *   entryAccuracyOn(series, args)             the measures on the last series (the run's base bars: the touch, the episode,
 *                                             LATE), with the diagnostics (REFINED: the extreme, the room to the stop,
 *                                             secondsFromEpisodeFine; resolutionSeconds says which bars) from the finest
 *                                             series ({ bars, stepMs }, finest first) that covers the bars it reads (from
 *                                             the base episode's first bar, else the plan's bar, or the bar ending at the
 *                                             fill, through the fill and the room to the stop's walk) and, over that
 *                                             window, agrees with the base bars within agreeTicks (pinned) (pure)
 *   summarize(list, params)                   the run's aggregates: the entries per resolution, medians, the share within
 *                                             withinTicks of the level, the share with leftR (and leftToStopR) at least the
 *                                             leftR mark, the LATE share by why, the CROWDED share by the level in the way
 *   reportLines(summary)                      the report's "Entry accuracy" lines
 */

const TUN = require('../tunables').replay().entryAccuracy; // config/replay.json
const { parseRead } = require('../trading/composed-reads');
const { parseWindows, inWindow } = require('../trading/clock');

const PARAMS = TUN;
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const num = x => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const round2 = x => (num(x) === null ? null : Math.round(x * 100) / 100 || 0); // never -0
const sign = side => (side === 'short' ? -1 : 1);
const LEVEL_KINDS = new Set(['at', 'relation', 'boxAt', 'swept', 'absorption']);
const NUMBER = /^-?\d+(\.\d+)?$/;

/**
 * A read's level and the prices its name holds, from the read's parsed form (composed-reads.js parseRead: the level a
 * relation, absorption, box, sweep or `at` read names, never its why or any other text). A level name holds its price
 * as its last word ("15m swing low 21480", "1h swing high 21598"); a number elsewhere in it is part of the name
 * ("200 ema"), never a price.
 */
function levelOf(r) {
  const p = parseRead(typeof r.form === 'string' && r.form ? r.form : r.read);
  const level = LEVEL_KINDS.has(p.kind) && typeof p.level === 'string' ? p.level : null;
  const words = level ? level.split(' ') : [];
  const numbers = words.filter(w => NUMBER.test(w));
  const last = words.length && NUMBER.test(words[words.length - 1]) ? Number(words[words.length - 1]) : null;
  return { level, numbers: numbers.length, price: numbers.length === 1 ? last : null };
}
const FVG_EDGE = /^(1m|3m|5m|15m|1h|4h) fvg (low|high)$/;

/**
 * The level the plan cited (see the header): from structured fields only, the location `at` read's accepted price (`matched`), else a
 * level read's priced name, else a candle relation's gap edge as its check states it ("... 15m fvg high 21485.25", the one
 * price after the edge's name). The first read in that order naming any price decides: a name with two prices cites none.
 */
function citedLevel(record) {
  // Only a read whose check held (check true): a failed read's level is no level the plan stood on, never cited.
  const reads = isObj(record) && Array.isArray(record.reads) ? record.reads.filter(r => isObj(r) && r.check === true) : [];
  const AMBIGUOUS = 'ambiguous';
  const pick = r => {
    const l = levelOf(r);
    if (l.numbers > 1) return AMBIGUOUS;
    // An at read: the one price its check accepted (composed-reads.js `matched`; never `value`, the first price listed),
    // else its name's one price; neither (two accepted, or none recorded): the plan's level is unknown, none cited.
    if (r.kind === 'at') return num(r.matched) !== null ? { price: r.matched, source: `${r.step}:${r.kind}:matched` } : l.price !== null ? { price: l.price, source: `${r.step}:${r.kind}:form` } : AMBIGUOUS;
    if (l.price !== null) return { price: l.price, source: `${r.step}:${r.kind}:form` };
    if (r.kind === 'relation' && l.level && FVG_EDGE.test(l.level) && typeof r.fact === 'string') {
      const m = r.fact.match(/ (\S+)$/);
      const edgeAt = r.fact.lastIndexOf(` ${l.level} `);
      if (m && NUMBER.test(m[1]) && edgeAt >= 0 && edgeAt + l.level.length + 2 + m[1].length === r.fact.length) return { price: Number(m[1]), source: `${r.step}:${r.kind}:fact` };
    }
    return null;
  };
  const order = [
    r => r.step === 'location' && r.kind === 'at',
    r => r.step === 'setup' && LEVEL_KINDS.has(r.kind),
    r => r.step === 'location' && LEVEL_KINDS.has(r.kind),
  ];
  for (const want of order) {
    for (const r of reads.filter(want)) {
      const got = pick(r);
      if (got === AMBIGUOUS) return null;
      if (got) return got;
    }
  }
  return null;
}

const { MINUTE } = require('../backtest/data'); // units: ms in a minute
const { DAY } = require('../learning/splits'); // and in a day

/** The session window holding ms (minute resolution, as the windows are), else the last one before it within a day. */
function sessionBounds(spec) {
  const { windows } = parseWindows(spec);
  const holds = t => windows.some(w => inWindow(new Date(t), w));
  return ms => {
    let t = ms - (ms % MINUTE);
    while (t > ms - DAY && !holds(t)) t -= MINUTE;
    if (!holds(t)) return { start: null, end: null };
    let start = t;
    while (start > t - DAY && holds(start - MINUTE)) start -= MINUTE;
    let end = t;
    while (end < t + DAY && holds(end)) end += MINUTE;
    return { start, end };
  };
}

const barMs = b => Date.parse(b.t);
const sorted = bars => (Array.isArray(bars) ? bars : []).filter(b => isObj(b) && Number.isFinite(barMs(b)) && [b.h, b.l].every(x => num(x) !== null)).sort((a, b) => barMs(a) - barMs(b));

/** The first bar opened in [fromMs, toMs] whose range holds the level (within tolerance points), or null. */
function firstTouch(bars, { level, fromMs, toMs, tolerance = 0 }) {
  if (num(level) === null) return null;
  const b = sorted(bars).find(x => barMs(x) >= fromMs && barMs(x) <= toMs && x.l - tolerance <= level && x.h + tolerance >= level);
  return b ? { at: b.t, ms: barMs(b) } : null;
}

/**
 * The start of the touch episode the fill belongs to: walking the bars by the fill's, an episode starts at a bar holding the
 * level after price was away from it (a bar wholly more than `away` points from the level), or at the session's first touch.
 * The last episode started by the fill's bar (price may have left it since). Null without a touch. Pure.
 */
function episodeStart(bars, { level, fromMs, toMs, tolerance = 0, away }) {
  if (num(level) === null) return null;
  let ep = null;
  let gone = true;
  for (const b of sorted(bars)) {
    if (barMs(b) < fromMs || barMs(b) > toMs) continue;
    if (b.l - tolerance <= level && b.h + tolerance >= level) {
      if (gone) ep = b;
      gone = false;
    } else if (b.l - level > away || level - b.h > away) gone = true;
  }
  return ep ? { at: ep.t, ms: barMs(ep) } : null;
}

/** The measures of one filled entry on one series of bars, and the span they read ({ from, to }, ms). Pure. */
function measure({ side, fill, fillMs, riskPts, tick, record = null, bars = [], stepMs, sessionStartMs = null, sessionEndMs = null, mfeR = null, maeR = null, params = PARAMS, anchor = undefined }) {
  const s = sign(side);
  const risk = num(riskPts) > 0 ? riskPts : null;
  const tk = num(tick) > 0 ? tick : null;
  const ticks = d => (tk === null || num(d) === null ? null : round2(d / tk));
  const inR = d => (risk === null || num(d) === null ? null : round2(d / risk));
  const secs = ms => (fillMs > ms ? Math.round((fillMs - ms) / 1000) : 0);
  const all = sorted(bars);
  // What the fill had seen: the bars that closed at or before it, and the bar holding it only when it is strictly inside
  // (its range then counted whole: the order inside the bar is unknown). The replay stamps a resting fill at its one-minute
  // bar's close and a market fill at a bar's open: on that boundary, the bar opening at the fill is after it.
  const closesBy = b => barMs(b) + stepMs <= fillMs;
  const holdsFill = b => barMs(b) < fillMs && fillMs < barMs(b) + stepMs;
  // The bar holding a mid-bar fill counts only as far as is knowable by the fill: its open and the fill's own price (price
  // passed between them); its high and low may have come after the fill.
  const knowable = b => {
    const px = [num(b.o), num(fill)].filter(x => x !== null);
    return px.length ? { ...b, h: Math.max(...px), l: Math.min(...px) } : b;
  };
  const seen = all.filter(b => closesBy(b) || holdsFill(b)).map(b => (holdsFill(b) ? knowable(b) : b));
  // A bar touched the level by its close: the lag from there is a lower bound, so a bar's width never makes an entry LATE.
  const closeOf = ms => ms + stepMs;
  const level = citedLevel(record);
  const from = num(sessionStartMs) !== null ? sessionStartMs : -Infinity;
  const tol = (params.touchTicks || 0) * (tk || 0);
  const holds = b => b.l - tol <= level.price && b.h + tol >= level.price;
  const touch = level ? firstTouch(seen, { level: level.price, fromMs: from, toMs: Infinity, tolerance: tol }) : null;
  // The latest bar the fill had seen that held the level, and the start of the touch episode the fill belongs to.
  const lastTouch = touch ? [...seen].reverse().find(b => barMs(b) >= touch.ms && holds(b)) : null;
  const episode = touch ? episodeStart(seen, { level: level.price, fromMs: from, toMs: Infinity, tolerance: tol, away: params.late.awayTicks * (tk || 0) }) : null;
  const past = level && num(fill) !== null ? s * (fill - level.price) : null;
  // The reaction's extreme: the most adverse price the fill had seen from the episode's start (else the plan's bar): how
  // much of the turn was gone when the entry filled. Never past the fill (that is the trade's adverse excursion, adverseR).
  const planBarMs = isObj(record) && Number.isFinite(Date.parse(record.bar)) ? Date.parse(record.bar) : fillMs;
  // A finer series (anchor: the base bars' episode start, or null) reads from the base episode, never its own.
  const fromEpisode = anchor !== undefined ? anchor : episode ? episode.ms : null;
  const xFrom = fromEpisode !== null ? fromEpisode : Math.min(planBarMs, fillMs);
  // On a finer series: the first of its bars from the base episode's start holding the level (the episode's start refined).
  const fineTouch = anchor !== undefined && anchor !== null && level ? seen.find(b => barMs(b) >= anchor && holds(b)) : null;
  let extreme = null;
  for (const b of seen.filter(x => barMs(x) >= xFrom)) {
    const p = s > 0 ? b.l : b.h;
    if (!extreme || s * (extreme.price - p) > 0) extreme = { price: p, bar: b };
  }
  const extremeWhen = extreme ? (holdsFill(extreme.bar) ? 'fill bar' : 'before') : null;
  // The room the reaction gave: the bars from the first that opens at or after the fill, until one touches the held stop or
  // the session ends.
  // Pessimistic, as the replay's same-bar rule (a bar reaching both is a loss): the fill's own bar (the bar holding a
  // mid-bar fill; for a boundary stamp, the bar ending at it, the minute a resting fill stamped at its close filled in)
  // reaching the stop leaves no room, whatever came after.
  let leftToStopR = null;
  let spanTo = fillMs; // the span read: to the fill, and through the room to the stop's walk
  if (risk !== null && num(fill) !== null) {
    const stop = fill - s * risk;
    const reaches = b => (s > 0 ? b.l <= stop : b.h >= stop);
    const end = num(sessionEndMs) !== null ? sessionEndMs : Infinity;
    const own = all.filter(b => holdsFill(b) || barMs(b) + stepMs === fillMs);
    let best = null;
    if (own.some(reaches)) best = 0;
    else {
      spanTo = end;
      for (const b of all.filter(x => barMs(x) >= fillMs && barMs(x) < end)) {
        if (reaches(b)) { best = best === null ? 0 : best; spanTo = barMs(b) + stepMs; break; }
        best = Math.max(best === null ? 0 : best, s > 0 ? b.h - fill : fill - b.l);
      }
    }
    leftToStopR = best === null ? null : round2(best / risk);
  }
  const inWay = isObj(record) && isObj(record.plan) && isObj(record.plan.inTheWay) ? record.plan.inTheWay : null;
  const way = inWay ? num(inWay.price) : null;
  const roomR = way !== null && num(fill) !== null ? inR(s * (way - fill)) : null;
  const secondsFromEpisode = episode ? secs(closeOf(episode.ms)) : null;
  const L = params.late;
  const why = [];
  if (past !== null && tk !== null && past / tk > L.ticks) why.push('past-level');
  if (secondsFromEpisode !== null && secondsFromEpisode > L.seconds) why.push('after-touch');
  const measured = (past !== null && tk !== null) || secondsFromEpisode !== null;
  const out = {
    level: level ? { price: level.price, source: level.source } : null,
    secondsFromEpisodeFine: fineTouch ? secs(closeOf(barMs(fineTouch))) : null,
    levelTicks: ticks(past), levelR: inR(past),
    touchAt: touch ? touch.at : null, episodeAt: episode ? episode.at : null,
    secondsFromEpisode, secondsFromTouch: touch ? secs(closeOf(touch.ms)) : null, secondsFromLastTouch: lastTouch ? secs(closeOf(barMs(lastTouch))) : null,
    resolutionSeconds: Math.round(stepMs / 1000),
    extreme: extreme ? extreme.price : null, extremeWhen,
    extremeTicks: extreme ? ticks(s * (fill - extreme.price)) : null, extremeR: extreme ? inR(s * (fill - extreme.price)) : null,
    leftR: round2(num(mfeR)), leftToStopR, adverseR: round2(num(maeR)),
    roomR, roomLevel: way !== null && typeof inWay.name === 'string' ? inWay.name : null,
    late: measured ? why.length > 0 : null, lateWhy: why,
    crowded: roomR === null ? null : roomR < params.crowded.roomR,
  };
  // The span a finer series is read on: from the extreme's first bar (the base episode's start, else the plan's bar) or
  // the bar ending at the fill (the room to the stop's own bar), whichever is earlier, to the fill and through the walk.
  const span = { from: Math.min(xFrom, fillMs - stepMs), to: Number.isFinite(spanTo) ? Math.max(spanTo, fillMs) : fillMs };
  return { out, span, episodeMs: episode ? episode.ms : null };
}

/** The measures of one filled entry (see the header) on one series of bars. Pure. */
function entryAccuracy(args) {
  return measure(args).out;
}

/** Whether `bars` hold every bar of `stepMs` opening in [fromMs, toMs) (fromMs on the grid's own bar): no gap. Pure. */
function covers(bars, stepMs, fromMs, toMs) {
  if (!(stepMs > 0) || !Number.isFinite(fromMs) || !Number.isFinite(toMs)) return false;
  const have = new Set(sorted(bars).map(barMs));
  for (let t = fromMs - (((fromMs % stepMs) + stepMs) % stepMs); t < toMs; t += stepMs) if (!have.has(t)) return false;
  return true;
}

/**
 * Whether the finer bars are on the run's own prices over [fromMs, toMs) (the entry's own window: another day's minutes,
 * another month's after a roll, never decide it): every base bar there whose minutes the finer bars all hold has their
 * highest high and lowest low within `tol` points (a later contract month's back history, shifted by the spread, never
 * is). At least one such bar, else unknown: false. Pure.
 */
function agrees(fine, fineStep, base, baseStep, tol, fromMs = -Infinity, toMs = Infinity) {
  const byT = new Map(sorted(fine).map(b => [barMs(b), b]));
  let compared = 0;
  for (const b of sorted(base)) {
    if (barMs(b) + baseStep <= fromMs || barMs(b) >= toMs) continue; // outside the window: another entry's minutes
    const mins = [];
    for (let t = barMs(b); t < barMs(b) + baseStep; t += fineStep) { if (!byT.has(t)) break; mins.push(byT.get(t)); }
    if (mins.length * fineStep < baseStep) continue;
    if (Math.abs(Math.max(...mins.map(x => x.h)) - b.h) > tol || Math.abs(Math.min(...mins.map(x => x.l)) - b.l) > tol) return false;
    compared += 1;
  }
  return compared > 0;
}

/** The diagnostics a finer series refines (entryAccuracyOn); everything else is the base bars'. */
const REFINED = ['secondsFromEpisodeFine', 'resolutionSeconds', 'extreme', 'extremeWhen', 'extremeTicks', 'extremeR', 'leftToStopR'];

/**
 * The measures of one filled entry: the touch, the episode and LATE on the last series (the run's base bars), the
 * diagnostics (REFINED) on the finest series that covers the bars it reads (covers: the measure's span) and agrees with
 * the base bars over that window; none: the base bars' own. The entry's resolutionSeconds says which served. Pure.
 */
function entryAccuracyOn(series, args) {
  const list = (Array.isArray(series) ? series : []).filter(x => isObj(x) && x.stepMs > 0);
  if (!list.length) return null;
  const last = list[list.length - 1];
  const params = args.params || PARAMS;
  const tol = num(args.tick) > 0 ? params.agreeTicks * args.tick : 0;
  // The yardstick: the touch episode, its lag and LATE, always on the base bars.
  const base = measure({ ...args, bars: last.bars, stepMs: last.stepMs });
  for (const x of list.slice(0, -1)) {
    const m = measure({ ...args, bars: x.bars, stepMs: x.stepMs, anchor: base.episodeMs });
    if (!covers(x.bars, x.stepMs, m.span.from, m.span.to) || !agrees(x.bars, x.stepMs, last.bars, last.stepMs, tol, m.span.from, m.span.to)) continue;
    const fine = {};
    for (const k of REFINED) fine[k] = m.out[k];
    return { ...base.out, ...fine };
  }
  return base.out;
}

const median = xs => {
  const v = xs.filter(x => num(x) !== null).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return round2(v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2);
};
const share = (n, of) => (of ? round2(n / of) : null);
const tally = xs => { const o = {}; for (const x of xs) o[x] = (o[x] || 0) + 1; return Object.fromEntries(Object.entries(o).sort((p, q) => q[1] - p[1] || (p[0] < q[0] ? -1 : 1))); };

/** The run's aggregates of the entries' accuracy objects (see the header). Pure. */
function summarize(list, params = PARAMS) {
  const a = (Array.isArray(list) ? list : []).filter(isObj);
  const cited = a.filter(x => num(x.levelTicks) !== null);
  const touched = a.filter(x => num(x.secondsFromEpisode) !== null);
  const within = cited.filter(x => Math.abs(x.levelTicks) <= params.withinTicks).length;
  const at = (key, mark) => { const has = a.filter(x => num(x[key]) !== null); const n = has.filter(x => x[key] >= mark).length; return { median: median(has.map(x => x[key])), n: has.length, atLeast: n, share: share(n, has.length) }; };
  const judged = a.filter(x => typeof x.late === 'boolean');
  const roomed = a.filter(x => typeof x.crowded === 'boolean');
  const crowded = roomed.filter(x => x.crowded);
  return {
    entries: a.length, cited: cited.length, touched: touched.length,
    // The entries per resolution of their diagnostics (entryAccuracyOn: the one-minute bars where they cover the bars those
    // read and agree, else the base bars); the touch and LATE are the base bars' for every entry.
    resolutionSeconds: Object.fromEntries(Object.entries(tally(a.map(x => x.resolutionSeconds).filter(x => num(x) !== null))).sort((p, q) => Number(p[0]) - Number(q[0]))),
    levelTicks: median(cited.map(x => x.levelTicks)), levelTicksAbs: median(cited.map(x => Math.abs(x.levelTicks))), levelR: median(cited.map(x => x.levelR)),
    withinTicks: { ticks: params.withinTicks, n: within, of: cited.length, share: share(within, cited.length) },
    extremeTicks: median(a.map(x => x.extremeTicks)), extremeR: median(a.map(x => x.extremeR)),
    extremeBefore: a.filter(x => x.extremeWhen === 'before').length,
    adverseR: median(a.map(x => x.adverseR)),
    secondsFromEpisode: median(touched.map(x => x.secondsFromEpisode)),
    secondsFromTouch: median(touched.map(x => x.secondsFromTouch)),
    secondsFromLastTouch: median(touched.map(x => x.secondsFromLastTouch)),
    leftR: { mark: params.leftR, ...at('leftR', params.leftR) },
    leftToStopR: { mark: params.leftR, ...at('leftToStopR', params.leftR) },
    late: { ticks: params.late.ticks, seconds: params.late.seconds, awayTicks: params.late.awayTicks, n: judged.filter(x => x.late).length, of: judged.length, share: share(judged.filter(x => x.late).length, judged.length), why: tally(judged.flatMap(x => x.lateWhy || [])) },
    crowded: { roomR: params.crowded.roomR, median: median(roomed.map(x => x.roomR)), n: crowded.length, of: roomed.length, share: share(crowded.length, roomed.length), byLevel: tally(crowded.map(x => x.roomLevel || 'unnamed')) },
  };
}

const fmt = (x, u = '') => (num(x) === null ? '-' : `${x}${u}`);
const pct = x => (num(x) === null ? '-' : `${Math.round(x * 100)}%`);
const list = o => Object.entries(o).map(([k, n]) => `${k} ${n}`).join(', ');

/** The report's lines (summarize's). */
function reportLines(t) {
  if (!isObj(t) || !t.entries) return [];
  const L = t.late;
  const C = t.crowded;
  return [
    `Entry accuracy: ${t.entries} filled entr${t.entries === 1 ? 'y' : 'ies'}, ${t.cited} citing a priced level, ${t.touched} after a touch (touch and LATE on the base bars; diagnostics on bars of ${Object.entries(t.resolutionSeconds || {}).map(([k, n]) => `${k} s ${n}`).join(', ') || '-'})`,
    `  from the level: median ${fmt(t.levelTicks)} ticks (|${fmt(t.levelTicksAbs)}|), ${fmt(t.levelR, 'R')}; within ${t.withinTicks.ticks} ticks ${t.withinTicks.n} of ${t.withinTicks.of} (${pct(t.withinTicks.share)})`,
    `  from the reaction's extreme by the fill: median ${fmt(t.extremeTicks)} ticks, ${fmt(t.extremeR, 'R')} (${t.extremeBefore} printed before the fill's bar); against it after the fill ${fmt(t.adverseR, 'R')}; from the touch episode's start: median ${fmt(t.secondsFromEpisode)} s (the session's first touch ${fmt(t.secondsFromTouch)} s, the latest ${fmt(t.secondsFromLastTouch)} s)`,
    `  R left: median ${fmt(t.leftR.median, 'R')} as managed, ${t.leftR.atLeast} of ${t.leftR.n} (${pct(t.leftR.share)}) >= ${t.leftR.mark}R; to the stop ${fmt(t.leftToStopR.median, 'R')}, ${t.leftToStopR.atLeast} of ${t.leftToStopR.n} (${pct(t.leftToStopR.share)}) >= ${t.leftToStopR.mark}R`,
    `  LATE (> ${L.ticks} ticks past the level, or > ${L.seconds} s after the touch episode's start): ${L.n} of ${L.of} (${pct(L.share)})${Object.keys(L.why).length ? `: ${list(L.why)}` : ''}`,
    `  CROWDED (< ${C.roomR}R to the plan's first level in the way, at entry): ${C.n} of ${C.of} (${pct(C.share)}), median room ${fmt(C.median, 'R')}${Object.keys(C.byLevel).length ? `: ${list(C.byLevel)}` : ''}`,
  ];
}

module.exports = { PARAMS, sessionBounds, citedLevel, firstTouch, episodeStart, entryAccuracy, covers, entryAccuracyOn, summarize, reportLines };
