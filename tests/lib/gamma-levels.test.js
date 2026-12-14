'use strict';

// The gamma levels against price now (trading/gamma-levels.js): price's side of the flip, each level's distance in ATR,
// the nearest wall; null on anything it cannot compute. Display only (the briefing's summary line).
const test = require('node:test');
const assert = require('node:assert');
const { vsPrice } = require('../../scripts/lib/trading/gamma-levels');

const LV = [['call wall', 21900], ['put wall', 21200], ['gamma flip', 21650], ['same-day gamma strike', 21500]];

test('gamma levels: the side of the flip, the distances in ATR, the nearest wall, the exact line', () => {
  const r = vsPrice(LV, 21700, 50);
  assert.strictEqual(r.flipSide, 'above');
  assert.deepStrictEqual(r.nearestWall, { name: 'call wall', price: 21900, side: 'above', atr: 4 });
  assert.strictEqual(r.line, '- Gamma levels vs price (code, ATR(14) of these bars): price above the gamma flip 21650 by 1 ATR; call wall 21900 4 ATR above; put wall 21200 10 ATR below; same-day gamma strike 21500 4 ATR below; nearest wall: the call wall.');
  const low = vsPrice(LV, 21300, 40);
  assert.strictEqual(low.flipSide, 'below');
  assert.deepStrictEqual(low.nearestWall, { name: 'put wall', price: 21200, side: 'below', atr: 2.5 });
  assert.match(vsPrice(LV, 21650, 50).line, /price at gamma flip 21650; /);
  assert.strictEqual(vsPrice(LV, 21650, 50).flipSide, 'at');
});

test('gamma levels: no flip says so; the formatter shows prices; anything off is null', () => {
  const r = vsPrice([['call wall', 21900], ['put wall', 21200]], 21700, 50, x => x.toFixed(2));
  assert.strictEqual(r.flipSide, null);
  assert.match(r.line, /: no gamma flip; call wall 21900\.00 4 ATR above; put wall 21200\.00 10 ATR below; nearest wall: the call wall\.$/);
  for (const [l, p, a] of [[[], 1, 1], [null, 1, 1], [LV, NaN, 1], [LV, 1, 0], [LV, 1, -1], [LV, 1, undefined]]) assert.strictEqual(vsPrice(l, p, a), null);
});
