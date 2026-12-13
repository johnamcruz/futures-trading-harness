'use strict';

/**
 * The entry accuracy's one-minute bars (entry-accuracy.js, read by trend-capture.js): fetched from the broker AFTER a run,
 * through the adapter (broker/adapter.js history), outside any charged clock, by the same code for a replay run and a live
 * session (only the client differs): for each contract and session window holding an entry's fill, from that window's
 * start (the day's session start: the touch episode is searched from there) to its end (the room to the stop runs at most
 * to it). Kept in the run's folder (FILE, prices only), never in the bars archive: that holds what the model was served.
 * A window the broker can't answer, or answers short, is kept as it came: each entry then reads its run's base bars unless
 * the one-minute bars cover its own span (entry-accuracy.js entryAccuracyOn).
 *
 *   FILE                                   accuracy-bars.json
 *   windowsOf(fills, bounds)               [{ contractId, from, to }] by contract and start (pure): fills [{ contractId,
 *                                          fillMs }], bounds: entry-accuracy.js sessionBounds(spec)
 *   fetchBars(client, windows, { log })    { windows: [{ contractId, from, to, bars, error }], bars: { contractId: [bar] } }:
 *                                          never rejects
 *   writeAccuracyBars(dir, doc), readAccuracyBars(dir)   the file in the run's folder ({ bars: {} } when none or unreadable)
 *   fetchForRun({ runDir, home, days, client, using, log })   the run's entries' windows fetched and written (the doc), or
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
    const doc = typeof using === 'function' ? await using(c => fetchBars(c, windows, { log })) : await fetchBars(client, windows, { log });
    writeAccuracyBars(runDir, doc);
    return doc;
  } catch (err) {
    log(`entry accuracy's one-minute bars not fetched (${(err && err.message) || err})`);
    return null;
  }
}

module.exports = { FILE, windowsOf, fetchBars, writeAccuracyBars, readAccuracyBars, fetchForRun };
