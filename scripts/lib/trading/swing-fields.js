'use strict';

/**
 * The server's described bar values at the last swings, so a role can set price against the server's values across swings
 * itself. Display only: the harness reads no value, compares none, and says no meaning (the Broker bar fields line says the
 * words once; broker-fields.js). Swings are the briefing's own (structure-events.js pivots, confirmed only), on the same
 * bars the summary reads.
 *
 *   swingValuesOf(bars, docs, { swings, maxBytes })   [{ type, price, t, index, fields }]: the last `swings` swing highs, then
 *                                                      the last `swings` swing lows, each side oldest first; `fields` is
 *                                                      describedAt on the swing's own bar within `maxBytes`. A swing whose
 *                                                      bar has none of the described fields is left out. Null without docs
 *                                                      or when no swing has any.
 *   swingValuesLine(items, { level, et })             the summary's line, or null for none
 */
const { pivots } = require('./structure-events');
const { describedAt } = require('./broker-fields');

const CFG = require('../tunables').analysis().swingValues; // config/analysis.json swingValues

function swingValuesOf(bars, docs, { swings = CFG.swings, maxBytes = CFG.swingBytes } = {}) {
  if (!docs || !Array.isArray(bars) || !bars.length) return null;
  const ps = pivots(bars);
  const out = [];
  for (const type of ['high', 'low']) {
    for (const p of ps.filter(x => x.type === type).slice(-swings)) {
      const fields = describedAt(bars, p.i, docs, { maxBytes });
      if (fields) out.push({ type, price: p.price, t: p.t, index: p.i, fields });
    }
  }
  return out.length ? out : null;
}

function swingValuesLine(items, { level = x => x, et = x => x, swings = CFG.swings } = {}) {
  if (!Array.isArray(items) || !items.length) return null;
  const side = (type, label) => {
    const xs = items.filter(x => x.type === type);
    return xs.length ? `${label}: ${xs.map(x => `${level(x.price)} at ${et(x.t)} ET [${x.fields}]`).join(' | ')}` : null;
  };
  const parts = [side('high', 'highs'), side('low', 'lows')].filter(Boolean);
  return `- Broker values at the last ${swings} swing highs and lows (each swing's own bar, oldest first; the words are on the Broker bar fields line): ${parts.join('; ')}.`;
}

module.exports = { swingValuesOf, swingValuesLine };
