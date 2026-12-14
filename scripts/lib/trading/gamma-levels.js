'use strict';

/**
 * The gamma line's levels against price now (gamma-line.js returns them; the runner's briefing prints this line beside its
 * level states). Display only: a fact computed at its source so the model copies it, never a decision input (the room,
 * the standard plan and the candidates never read it). Reads no gamma source: only the levels the briefing was given.
 *
 *   vsPrice(levels, price, atr, fmt)   { flipSide, nearestWall, line } or null
 *     levels   [[name, price]]: 'call wall', 'put wall', 'gamma flip', 'same-day gamma strike'
 *     flipSide price's side of the flip: 'above' | 'below' | 'at' (null: no flip)
 *     nearestWall { name, price, side (the wall's side of price), atr (distance in ATR, 1 decimal) } or null
 */

const num = x => typeof x === 'number' && Number.isFinite(x);

/**
 * The gamma levels against price now (the briefing's summary line; display only, never a decision input): the side of
 * the flip, each level's distance in ATR, and the nearest wall. levels: [[name, price]] (gammaFor's); price and atr finite
 * (atr above 0), else null. fmt: the price as shown (the contract's tick).
 *   { flipSide: 'above' | 'below' | 'at' | null, nearestWall: { name, price, side, atr } | null, line }
 */
function vsPrice(levels, price, atr, fmt = String) {
  if (!Array.isArray(levels) || !levels.length || !num(price) || !(num(atr) && atr > 0)) return null;
  const r1 = x => Math.round(x * 10) / 10;
  const at = levels.map(([name, p]) => ({ name, price: p, side: p > price ? 'above' : p < price ? 'below' : 'at', atr: r1(Math.abs(p - price) / atr) }));
  const flip = at.find(x => x.name === 'gamma flip') || null;
  const walls = at.filter(x => /wall$/.test(x.name));
  const nearestWall = walls.length ? walls.reduce((a, b) => (Math.abs(b.price - price) < Math.abs(a.price - price) ? b : a)) : null;
  const where = x => (x.side === 'at' ? 'at price' : `${x.atr} ATR ${x.side}`);
  // Price's side of the flip: price above the flip when the flip is below it.
  const flipSide = flip ? { below: 'above', above: 'below', at: 'at' }[flip.side] : null;
  const parts = [
    flip ? `price ${flipSide === 'at' ? 'at' : `${flipSide} the`} gamma flip ${fmt(flip.price)}${flipSide === 'at' ? '' : ` by ${flip.atr} ATR`}` : 'no gamma flip',
    ...at.filter(x => x.name !== 'gamma flip').map(x => `${x.name} ${fmt(x.price)} ${where(x)}`),
    ...(nearestWall ? [`nearest wall: the ${nearestWall.name}`] : []),
  ];
  return { flipSide, nearestWall, line: `- Gamma levels vs price (code, ATR(14) of these bars): ${parts.join('; ')}.` };
}

module.exports = { vsPrice };
