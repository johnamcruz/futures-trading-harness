'use strict';

/**
 * The entry accuracy's one-minute bars (entry-accuracy.js, read by trend-capture.js): fetched from the broker AFTER a run,
 * through the adapter (broker/adapter.js history), outside any charged clock, by the same code for a replay run and a live
 * session (only the client differs): for each contract and session window holding an entry's fill, from that window's
 * start to its end (the room to the stop runs at most to it; an entry reads only the minutes from its base episode's
 * first bar). Kept in the run's folder (FILE, prices only), never in the bars archive: that holds what the model was
 * served. A window the broker answers short is kept as it came: each entry then reads its run's base bars unless the
 * one-minute bars cover the bars it reads (entry-accuracy.js entryAccuracyOn). A window the broker can't answer, or
 * answers with no bars, never replaces that window's bars from an earlier fetch (mergeDocs): they are kept, and the
 * window records the failure and how many were kept.
 *
 *   FILE                                   accuracy-bars.json
 *   windowsOf(fills, bounds)               [{ contractId, from, to }] by contract and start (pure): fills [{ contractId,
 *                                          fillMs }], bounds: entry-accuracy.js sessionBounds(spec)
 *   fetchBars(client, windows, { log })    { windows: [{ contractId, from, to, bars, error }], bars: { contractId: [bar] } }:
 *                                          never rejects
 *   mergeDocs(earlier, fetched)            the file after a fetch (pure): a window that returned bars covering the
 *                                          earlier ones (from no later, to no sooner, as many inside their span, no
 *                                          wider gap there) replaces them; one that failed, returned none, or didn't
 *                                          cover them keeps them ({ error, kept }: the short answer's both ends)
 *   writeAccuracyBars(dir, doc), readAccuracyBars(dir)   the file in the run's folder ({ bars: {} } when none or unreadable)
 *   fetchForRun({ runDir, home, days, client, using, log })   the run's entries' windows fetched, merged into the file
 *                                          (mergeDocs) and written (the doc), or
 *                                          null when there is nothing to fetch (`using(fn)`: fn(client) on a broker opened
 *                                          only then); never rejects
 */

const fs = require('fs');
const path = require('path');

const FILE = 'accuracy-bars.json';
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const num = x => (typeof x === 'number' && Number.isFinite(x) ? x : null);

function windowsOf(fills, bounds) {
  const out = new Map();
  for (const f of Array.isArray(fills) ? fills : []) {
    if (!isObj(f) || typeof f.contractId !== 'string' || !f.contractId || num(f.fillMs) === null) continue;
    const b = bounds(f.fillMs);
    if (num(b.start) === null || num(b.end) === null) continue;
    out.set(`${f.contractId}|${b.start}`, { contractId: f.contractId, from: b.start, to: b.end });
  }
  return [...out.values()].sort((a, b) => (a.contractId < b.contractId ? -1 : a.contractId > b.contractId ? 1 : a.from - b.from));
}

/** Prices only: the measure reads t, o, h, l, c. */
const pricesOf = b => ({ t: b.t, o: num(b.o), h: num(b.h), l: num(b.l), c: num(b.c) });

async function fetchBars(client, windows, { log = () => {} } = {}) {
  const doc = { windows: [], bars: {} };
  for (const w of Array.isArray(windows) ? windows : []) {
    let got = [];
    let error = null;
    try {
      if (!client || typeof client.history !== 'function') throw new Error('no broker');
      const all = await client.history(w.contractId, { from: new Date(w.from), to: new Date(w.to), timeframe: 1 });
      got = (Array.isArray(all) ? all : []).filter(b => isObj(b) && Date.parse(b.t) >= w.from && Date.parse(b.t) < w.to).map(pricesOf);
    } catch (err) {
      error = String((err && err.message) || err).split('\n')[0];
      log(`${w.contractId}: no one-minute bars for entry accuracy (${error}); its entries read the run's own bars`);
    }
    doc.windows.push({ contractId: w.contractId, from: new Date(w.from).toISOString(), to: new Date(w.to).toISOString(), bars: got.length, error });
    if (got.length) {
      const byT = new Map((doc.bars[w.contractId] || []).map(b => [b.t, b]));
      for (const b of got) byT.set(b.t, b);
      doc.bars[w.contractId] = [...byT.values()].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
    }
  }
  return doc;
}

const times = list => list.map(b => Date.parse(b.t)).sort((a, b) => a - b);
/** The widest gap between consecutive bars, in ms (0 for fewer than two). */
const widest = ts => ts.reduce((m, t, i) => (i ? Math.max(m, t - ts[i - 1]) : m), 0);
const iso = ms => new Date(ms).toISOString();

/** Why the new answer doesn't cover the earlier bars of a window (see mergeDocs), or null when it does. Pure. */
function shortOf(got, before) {
  const g = times(got);
  const b = times(before);
  const inside = g.filter(t => t >= b[0] && t <= b[b.length - 1]);
  const covers = g[0] <= b[0] && g[g.length - 1] >= b[b.length - 1] && inside.length >= b.length && widest(inside) <= widest(b);
  return covers ? null : `short answer: ${g.length} bars from ${iso(g[0])} to ${iso(g[g.length - 1])} (${inside.length} inside the earlier span, widest gap ${Math.round(widest(inside) / 1000)} s); the earlier ${b.length} bars span ${iso(b[0])} to ${iso(b[b.length - 1])} (widest gap ${Math.round(widest(b) / 1000)} s)`;
}

function mergeDocs(earlier, fetched) {
  const bars = {};
  for (const [c, list] of Object.entries(isObj(earlier) && isObj(earlier.bars) ? earlier.bars : {})) if (Array.isArray(list)) bars[c] = list.slice();
  const windows = [];
  for (const w of isObj(fetched) && Array.isArray(fetched.windows) ? fetched.windows : []) {
    const from = Date.parse(w.from);
    const to = Date.parse(w.to);
    const inSpan = b => isObj(b) && Date.parse(b.t) >= from && Date.parse(b.t) < to;
    const got = ((fetched.bars || {})[w.contractId] || []).filter(inSpan);
    // An answer that doesn't cover the bars an earlier fetch got never replaces them: it covers them when it starts no
    // later, ends no sooner, holds at least as many bars inside their span, and leaves no wider gap there.
    const before = (bars[w.contractId] || []).filter(inSpan);
    const short = got.length && before.length ? shortOf(got, before) : null;
    if (!w.error && short) {
      windows.push({ ...w, error: short, kept: before.length });
    } else if (!w.error && got.length) {
      bars[w.contractId] = [...(bars[w.contractId] || []).filter(b => !inSpan(b)), ...got];
      windows.push(w);
    } else {
      windows.push({ ...w, error: w.error || 'no bars returned', kept: (bars[w.contractId] || []).filter(inSpan).length });
    }
  }
  // An earlier window not asked for now: its record stays with its bars.
  const asked = new Set(windows.map(w => `${w.contractId}|${w.from}`));
  for (const w of isObj(earlier) && Array.isArray(earlier.windows) ? earlier.windows : []) if (isObj(w) && !asked.has(`${w.contractId}|${w.from}`)) windows.push(w);
  for (const c of Object.keys(bars)) bars[c].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  return { windows, bars };
}

function writeAccuracyBars(dir, doc) {
  const file = path.join(dir, FILE);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(doc));
  fs.renameSync(`${file}.tmp`, file);
}

function readAccuracyBars(dir) {
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8'));
    return isObj(doc) && isObj(doc.bars) ? doc : { bars: {} };
  } catch (_err) {
    return { bars: {} };
  }
}

async function fetchForRun({ runDir, home = path.resolve(runDir, '..', '..'), days = null, client = null, using = null, log = () => {} }) {
  try {
    let d = days;
    if (!isObj(d)) { try { d = require('./store').readRun(runDir).days; } catch (_err) { d = {}; } }
    const tc = require('./trend-capture');
    const { session, fills } = tc.entryFills({ runDir, home, days: d });
    const windows = windowsOf(fills, require('./entry-accuracy').sessionBounds(session));
    if (!windows.length) return null;
    // `using(fn)`: opens the broker only when there is something to fetch (broker/adapter.js withAdapter), else `client`.
    const fetched = typeof using === 'function' ? await using(c => fetchBars(c, windows, { log })) : await fetchBars(client, windows, { log });
    // Merged into the earlier file: a failed or empty window never drops the bars an earlier fetch got.
    const doc = mergeDocs(readAccuracyBars(runDir), fetched);
    writeAccuracyBars(runDir, doc);
    return doc;
  } catch (err) {
    log(`entry accuracy's one-minute bars not fetched (${(err && err.message) || err})`);
    return null;
  }
}

module.exports = { FILE, windowsOf, fetchBars, mergeDocs, writeAccuracyBars, readAccuracyBars, fetchForRun };
