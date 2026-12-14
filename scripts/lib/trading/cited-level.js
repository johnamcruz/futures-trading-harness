'use strict';

/**
 * The level a composed plan cited (docs/EXPERT-READS.md), from structured fields only, of the reads whose check is true:
 * the location `at` read's accepted price (`matched`), else a level read's priced name, else a candle relation's gap edge
 * as its check states it. Never the stop or a level in the way. A plan citing no priced level (a momentum or market
 * setup) has none. Read by the entry-accuracy report (replay/entry-accuracy.js) and the order gate's chase refusal
 * (trading/armed-entry.js), so both measure from the same level.
 *
 *   citedLevel(record)   { price, source } or null (pure); source names the read: "<step>:<kind>:<matched|form|fact>"
 */

const { parseRead } = require('./composed-reads');

const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const num = x => (typeof x === 'number' && Number.isFinite(x) ? x : null);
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

module.exports = { citedLevel };
