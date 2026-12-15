'use strict';

/**
 * The server's described bar values at the last swings, so a role can set price against the server's values across swings
 * itself. Display only: the harness reads no value, compares none, and says no meaning (the words line says them once;
 * broker-fields.js). Swings are the briefing's own (structure-events.js pivots, confirmed only), on the same bars the summary
 * reads. Price first, then one entry per described field across the swings; the latest closed bar is `now`, so the live push is
 * comparable (it is not a swing and stands apart from the chains). A swing before the current session's start is marked and never joined to the session's swings.
 *
 *   swingValuesOf(bars, docs, { sessionFrom, swings })   { highs, lows, now, paths } or null (no docs, no swing with any described field):
 *                                           (`sessionFrom`: the bar the session began at); highs, lows: [{ price, t, index, prior, values: { label: value } }] oldest first, the last
 *                                           `swings` of each side; `prior`: before the session's start; now: { t, high, low, values }
 *                                           (the last bar's high, low and values); paths: the labels, the server's order. A field that
 *                                           is the same on every swing (or null on all) is left out of `paths`.
 *   swingValuesLine(data, { level, et, maxBytes })
 *                                           the summary's line (the latest bar apart from the chains), whole fields within maxBytes, the rest counted; null for none
 */
const { pivots } = require('./structure-events');
const { describedPairsAt, shownValue, isUnknown, unknownOf } = require('./broker-fields');

const CFG = require('../tunables').analysis().swingValues; // config/analysis.json swingValues

function swingValuesOf(bars, docs, { sessionFrom, swings = CFG.swings }) {
  if (!docs || !Array.isArray(bars) || !bars.length) return null;
  const start = sessionFrom;
  const sides = { high: [], low: [] };
  const ps = pivots(bars);
  for (const type of ['high', 'low']) {
    for (const p of ps.filter(x => x.type === type).slice(-swings)) {
      const pairs = describedPairsAt(bars, p.i, docs);
      if (pairs) sides[type].push({ price: p.price, t: p.t, index: p.i, prior: p.i < start, values: Object.fromEntries(pairs.map(x => [x.label, x.value])), order: pairs.map(x => x.label) });
    }
  }
  const all = [...sides.high, ...sides.low];
  if (!all.length) return null;
  const last = bars.length - 1;
  const nowPairs = describedPairsAt(bars, last, docs) || [];
  const labels = [...new Set([...all.flatMap(x => x.order), ...nowPairs.map(x => x.label)])];
  const same = label => new Set(all.map(x => shownValue(x.values[label]))).size <= 1;
  const strip = x => ({ price: x.price, t: x.t, index: x.index, prior: x.prior, values: x.values });
  return {
    highs: sides.high.map(strip), lows: sides.low.map(strip), paths: labels.filter(l => !same(l)),
    now: { t: bars[last].t, high: bars[last].h, low: bars[last].l, values: Object.fromEntries(nowPairs.map(x => [x.label, x.value])) },
  };
}

// One side's chain: the prior session's swings, then `|`, then this session's joined by `->`. The latest bar is never in it.
function chain(list, one) {
  const prior = list.filter(x => x.prior).map(one);
  const cur = list.filter(x => !x.prior).map(one);
  return [prior.join(' -> '), cur.join(' -> ')].filter(Boolean).join(' | ') || 'none';
}

function swingValuesLine(data, { level = x => x, et = x => x, maxBytes = CFG.lineBytes } = {}) {
  if (!data || (!data.highs.length && !data.lows.length)) return null;
  const head = `- Swings and the broker's values on their own bars (oldest first; -> joins this session's swings, | marks the session start: nothing before it is comparable; the latest closed bar (${et(data.now.t)} ET) is not a swing and stands apart): `;
  const price = `price highs ${chain(data.highs, x => level(x.price))}, lows ${chain(data.lows, x => level(x.price))}, latest bar (not a swing) high ${level(data.now.high)}, low ${level(data.now.low)}`;
  // Never a bare unknown, never a reason right after a real value: one reason over the field's points is said once before
  // them (`[unknown = null]: highs 1 -> unknown, ...`); several, each unknown point carries its own (broker-fields.js).
  const field = label => {
    const all = [...data.highs, ...data.lows].map(x => x.values[label]).concat([data.now.values[label]]).map(v => (v === undefined || v === null ? unknownOf('not served') : v));
    const whys = [...new Set(all.filter(isUnknown).map(v => v.unknown))];
    const one = whys.length === 1;
    const fix = v => (v === undefined || v === null ? unknownOf('not served') : v);
    const text = noted => {
      const val = v0 => { const v = fix(v0); return isUnknown(v) ? (noted ? 'unknown' : `unknown (${v.unknown})`) : shownValue(v); };
      return `${label}${noted ? ` [unknown = ${whys[0]}]:` : ''} highs ${chain(data.highs, x => val(x.values[label]))}, lows ${chain(data.lows, x => val(x.values[label]))}, latest bar ${val(data.now.values[label])}`;
    };
    // One reason: the shorter of it on each unknown point or said once before them (never a bare unknown either way).
    const inline = text(false);
    return one && Buffer.byteLength(text(true)) < Buffer.byteLength(inline) ? text(true) : inline;
  };
  const parts = data.paths.map(field);
  let k = 0;
  while (k < parts.length && Buffer.byteLength([price, ...parts.slice(0, k + 1)].join('; ')) <= maxBytes) k += 1;
  const rest = parts.length - k;
  return `${head}${[price, ...parts.slice(0, k)].join('; ')}${rest ? `; +${rest} more fields not shown` : ''}.`;
}

module.exports = { swingValuesOf, swingValuesLine };
