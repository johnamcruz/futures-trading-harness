'use strict';

// The candle lines' sweep words checked against the bars (tests/lib/candle-sweep-side.test.js, and a dense run over the
// golden series): the clause a candle line says about its sweep of the previous candle, and whether every word is true
// of the candle `c` and the previous one `prev` ({ h, l, c }).
//
//   sweepCheck(line, tf, c, prev, { exact })  -> { kind, fault }: kind names the clause ('swept', 'swept-both',
//        'beyond', 'on', 'on-other', 'beyond-both', 'on-both', 'legacy', 'none'); fault is null when every word is
//        true, else why not. `exact` false (a sweep recorded without the previous candle's prices, and no relation
//        giving them) allows the one word the renderer can't check: "closed above it" (below) on a close exactly on
//        the level, and today's both-sides words at equality.

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function sweepCheck(line, tf, c, prev, { exact = true } = {}) {
  const P = `previous ${esc(tf)}`;
  const H = prev.h;
  const L = prev.l;
  const high = c.h > H;
  const low = c.l < L;
  const inside = c.c > L && c.c < H;
  const one = side => (side === 'high' ? high && !low : low && !high);
  const fault = (ok, why) => (ok ? null : why);
  let m = new RegExp(`; swept (above|below) the ${P} (high|low), closed back (below|above) it[.;]`).exec(line);
  if (m) {
    const up = m[2] === 'high';
    return { kind: 'swept', fault: fault(m[1] === (up ? 'above' : 'below') && m[3] === (up ? 'below' : 'above') && one(m[2]) && inside, 'swept') };
  }
  m = new RegExp(`; swept the ${P} high and low, closed back inside[.;]`).exec(line);
  if (m) return { kind: 'swept-both', fault: fault(high && low && inside, 'swept both') };
  m = new RegExp(`; traded (above|below) the ${P} (high|low), closed (above it|below it|on it|on the ${P} (high|low))[.;]`).exec(line);
  if (m) {
    const up = m[2] === 'high';
    const level = up ? H : L;
    if (m[1] !== (up ? 'above' : 'below') || !one(m[2])) return { kind: 'beyond', fault: 'traded side' };
    if (m[3] === 'on it') return { kind: 'on', fault: fault(c.c === level, 'closed on it') };
    if (m[4]) return { kind: 'on-other', fault: fault(m[4] !== m[2] && c.c === (m[4] === 'high' ? H : L), 'closed on the other') };
    if (m[3] !== (up ? 'above it' : 'below it')) return { kind: 'beyond', fault: 'closed side' };
    const strict = up ? c.c > level : c.c < level;
    return { kind: 'beyond', fault: fault(strict || (!exact && c.c === level), `closed ${m[3]}: ${c.c} vs ${level}`) };
  }
  m = new RegExp(`; traded beyond the ${P} high and low, closed (above its high|below its low|on its high|on its low)[.;]`).exec(line);
  if (m) {
    if (!(high && low)) return { kind: 'beyond-both', fault: 'traded both' };
    if (m[1] === 'on its high') return { kind: 'on-both', fault: fault(c.c === H, 'on its high') };
    if (m[1] === 'on its low') return { kind: 'on-both', fault: fault(c.c === L, 'on its low') };
    const strict = m[1] === 'above its high' ? c.c > H : c.c < L;
    const eq = m[1] === 'above its high' ? c.c === H : c.c === L;
    return { kind: 'beyond-both', fault: fault(strict || (!exact && eq), `${m[1]}: ${c.c} vs ${H}/${L}`) };
  }
  m = new RegExp(`; (swept the ${P} (?:high|low), closed back inside|traded beyond the ${P} (?:high|low), closed)`).exec(line);
  if (m) return { kind: 'legacy', fault: 'one side in the old words' };
  return { kind: 'none', fault: fault(!high && !low, 'no sweep clause') };
}

module.exports = { sweepCheck };
