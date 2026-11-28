'use strict';

/**
 * Synthetic 3-minute bars for the level states (tests): NQ prices on the
 * 0.25 tick, every bar of one session (18:00 ET), 09:30 ET on 2026-04-27 onward. `base()` is 30 quiet bars (range 4,
 * volume 1000) around 21400; a scenario appends bars made by `bar(o, h, l, c, v)`. `mirror(bars, axis)` reflects every
 * price about `axis` (a high level becomes a low one), which a symmetric read must not tell apart.
 */

const START = Date.parse('2026-04-27T13:30:00Z');
const STEP = 180000;
const at = i => new Date(START + i * STEP).toISOString();

const bar = (o, h, l, c, v = 1000) => ({ o, h, l, c, v });
const stamp = list => list.map((b, i) => ({ t: at(i), ...b }));
const base = () => Array.from({ length: 30 }, () => bar(21400, 21402, 21398, 21400, 1000));
const series = extra => stamp([...base(), ...extra]);
const mirror = (bars, axis) => bars.map(b => ({ ...b, o: 2 * axis - b.o, h: 2 * axis - b.l, l: 2 * axis - b.h, c: 2 * axis - b.c }));

module.exports = { at, bar, base, series, stamp, mirror, START, STEP };
