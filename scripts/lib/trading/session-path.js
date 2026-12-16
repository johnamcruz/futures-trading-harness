'use strict';

/**
 * The session's path of the server's described bar values: how the running values have moved since the session began, not
 * only on the last 3 bars. Display only: the harness reads no value, compares none and says no meaning (the words line says
 * them once; broker-fields.js). Generic: the server orders its described fields most important first, so the first K of them
 * are the ones shown, with no field named here.
 *
 *   sessionPathOf(bars, docs, { sessionFrom, minutes, points, fields, every })
 *       { sessionFrom, minutes, paths, points: [{ t, index, values: { label: value } }], now: { t, values } } or null.
 *       `points`: the last N bars of the current session (from bar `sessionFrom`) that close on each `every` minutes (a bar
 *       of `minutes` minutes closes at its open + minutes), oldest first, never the latest bar, which stands apart as `now`
 *       (closed bars only: the bars given are the closed ones, so nothing after the cycle's bar is read). `paths`: the labels of
 *       the first K described fields (docs order) the bars carry; a bar without one has null for it. Null with no docs or when
 *       no shown bar carries a described field.
 *   sessionPathLine(data, { et, maxBytes })
 *       the summary's line: one entry per field across the quarter hours (each point by its bar's open time), then the latest bar; whole fields within maxBytes,
 *       the rest counted; null for none.
 */
const { describedPairsAt, seriesText, unknownOf } = require('./broker-fields');

const CFG = require('../tunables').analysis().sessionPath; // config/analysis.json sessionPath

function sessionPathOf(bars, docs, { sessionFrom, minutes, points = CFG.points, fields = CFG.fields, every = CFG.every } = {}) {
  // A bar whose minutes do not divide the interval rarely closes on the mark: the line says nothing then.
  if (!docs || !Array.isArray(bars) || !bars.length || !(minutes > 0) || every % minutes !== 0 || !Number.isInteger(sessionFrom)) return null;
  const last = bars.length - 1;
  const idx = [];
  for (let j = Math.max(0, sessionFrom); j < last; j += 1) if ((Date.parse(bars[j].t) + minutes * 60000) % (every * 60000) === 0) idx.push(j);
  const chosen = idx.slice(-points);
  const truncated = idx.length > chosen.length;
  const pairsOf = j => describedPairsAt(bars, j, docs) || [];
  const rows = [...chosen, last].map(j => ({ j, pairs: pairsOf(j) }));
  if (!rows.some(r => r.pairs.length)) return null;
  // The first K fields in the server's order that any shown bar carries.
  const order = Object.keys(docs);
  const labelOf = new Map();
  for (const r of rows) for (const x of r.pairs) if (!labelOf.has(x.path)) labelOf.set(x.path, x.label);
  const shownPaths = [...labelOf.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b)).slice(0, fields);
  const labels = shownPaths.map(p => labelOf.get(p));
  // A bar without fields has no pairs: its values are unknown with why, never a neighbour's (broker-fields.js shownValue).
  const valuesOf = r => Object.fromEntries(shownPaths.map(p => [labelOf.get(p), (r.pairs.find(x => x.path === p) || {}).value ?? unknownOf('no fields on this bar')]));
  const mk = r => ({ t: bars[r.j].t, index: r.j, values: valuesOf(r) });
  const body = rows.slice(0, rows.length - 1).map(mk);
  const tail = rows[rows.length - 1];
  return { truncated, sessionFrom, sessionStart: bars[Math.max(0, sessionFrom)].t, minutes, every, paths: labels, points: body, now: { t: bars[tail.j].t, values: valuesOf(tail) } };
}

function sessionPathLine(data, { et = x => x, maxBytes = CFG.lineBytes } = {}) {
  if (!data || !Array.isArray(data.paths) || !data.paths.length) return null;
  // Each point is labelled by its bar's OPEN time, as the Level and Swings lines name bars; the latest bar too.
  // Compact (broker-fields.js seriesText): a field unknown at every point for one reason says so once; a point's unknown is short.
  const times = [...data.points.map(p => `${et(p.t)} `), `latest bar (${et(data.now.t)}) `];
  const field = label => `${label} ${seriesText([...data.points.map(p => p.values[label]), data.now.values[label]], { join: ' -> ', label: k => times[k] })}`;
  const parts = data.paths.map(field);
  const headOf = n => `- Session path (the bar closing on each ${data.every} minutes, ${data.truncated ? `the last ${data.points.length} quarter hours of this session` : `since the session start (${et(data.sessionStart)} ET)`}, oldest first, each labelled by its open time in ET; the first ${n} described field${n === 1 ? '' : 's'} in the server's order; the latest closed bar apart; the words are on the words line): `;
  let k = 1;
  while (k < parts.length && Buffer.byteLength(`${headOf(k + 1)}${parts.slice(0, k + 1).join('; ')}`) <= maxBytes) k += 1;
  const rest = parts.length - k;
  return `${headOf(k)}${parts.slice(0, k).join('; ')}${rest ? `; +${rest} more field${rest === 1 ? '' : 's'} not shown` : ''}.`;
}

module.exports = { sessionPathOf, sessionPathLine };
