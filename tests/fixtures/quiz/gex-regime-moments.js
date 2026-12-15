'use strict';

// The gex-regime read-correctness moments (gr16..gr20): five synthetic moments with known gamma facts. Each item's text
// and its key are made by the code (gamma-line.js for the line, gamma-levels.js for the levels against price), so the
// answer key is code-graded: what the read must say about price's side of the flip, the nearest wall and its distance in
// ATR, and what the dealers' hedging does to a move toward that wall (long gamma damps it, short gamma adds to it).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { gammaFor } = require('../../../scripts/lib/trading/gamma-line');
const { vsPrice } = require('../../../scripts/lib/trading/gamma-levels');

const NOW = new Date('2026-03-04T15:12:00Z'); // 10:12 ET
const MOMENTS = [
  { id: 'gr16', letter: 'D', price: 21780.5, atr: 40, inst: { net: 4000, gross: 10000, flip: 21650, callWall: 21900, putWall: 21200, gammaPer1pct: 6100, vannaPer1vol: 4200, charmPerHour: -180 } },
  { id: 'gr17', letter: 'A', price: 21310.25, atr: 55, inst: { net: -3800, gross: 10000, flip: 21700, callWall: 21900, putWall: 21200, gammaPer1pct: -5900, vannaPer1vol: 3900, charmPerHour: -240 } },
  { id: 'gr18', letter: 'B', price: 21420.75, atr: 30, inst: { net: 3300, gross: 10000, flip: 21500, callWall: 21600, putWall: 21300, gammaPer1pct: 4800, vannaPer1vol: 5100, charmPerHour: 150 } },
  { id: 'gr19', letter: 'C', price: 21705, atr: 45, inst: { net: -2900, gross: 10000, flip: 21600, callWall: 21750, putWall: 21450, gammaPer1pct: -4400, vannaPer1vol: -800, charmPerHour: -90 } },
  { id: 'gr20', letter: 'D', price: 21660.25, atr: 50, inst: { net: 4100, gross: 10000, flip: 21650, callWall: 21800, putWall: 21550, gammaPer1pct: 6300, vannaPer1vol: 4700, charmPerHour: -210 } },
];

/** The dealers' hedging on a move toward a wall: long gamma damps it, short gamma adds to it (either side). */
function hedgeToward(net, wallSide) {
  return `the hedging ${net > 0 ? 'damps' : 'adds to'} a ${wallSide === 'above' ? 'rise' : 'fall'} to it`;
}
/** Vanna and charm as the line says them: what the dealers trade if IV falls, and per hour into the close (unchanged price). */
const flow = inst => `if IV falls, dealers ${inst.vannaPer1vol > 0 ? 'buy' : 'sell'}; into the close, dealers ${inst.charmPerHour < 0 ? 'buy' : 'sell'}`;
const flipFlow = inst => flow({ vannaPer1vol: -inst.vannaPer1vol, charmPerHour: -inst.charmPerHour });
const keyText = (flipSide, w, net, inst) => `${flipSide} the flip; the ${w.name}, ${w.atr} ATR ${w.side}; ${hedgeToward(net, w.side)}; ${flow(inst)}`;
const other = { above: 'below', below: 'above' };
const otherWall = { 'call wall': 'put wall', 'put wall': 'call wall' };

/** One moment's item, from the code. */
function itemOf(m) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fth-gr-'));
  fs.writeFileSync(path.join(dir, '2026-03-04.json'), JSON.stringify({ day: '2026-03-04', asOf: '2026-03-03', instruments: { NQ: m.inst } }));
  const g = gammaFor({ dir, symbol: 'MNQ', now: NOW });
  fs.rmSync(dir, { recursive: true, force: true });
  const vs = vsPrice(g.levels, m.price, m.atr);
  const w = vs.nearestWall;
  const answer = keyText(vs.flipSide, w, m.inst.net, m.inst);
  const wrong = [
    keyText(other[vs.flipSide], w, m.inst.net, m.inst),
    `${vs.flipSide} the flip; the ${otherWall[w.name]}, ${w.atr} ATR ${other[w.side]}; ${hedgeToward(m.inst.net, other[w.side])}; ${flow(m.inst)}`,
    `${vs.flipSide} the flip; the ${w.name}, ${w.atr} ATR ${w.side}; ${hedgeToward(-m.inst.net, w.side)}; ${flipFlow(m.inst)}`,
  ];
  const at = 'ABCD'.indexOf(m.letter);
  const choices = [...wrong];
  choices.splice(at, 0, answer);
  const price = m.price.toFixed(2);
  return {
    id: m.id, layer: 'bias', prompt: 'lookup', lookup: ['gex-regime'],
    text: `Briefing (synthetic; made-up values), flat, MNQ, 10:12 ET, last close ${price}.\nThe cycle prompt's line: ${g.line}\nThe briefing's line: ${vs.line}\nWhat must your read say about the flip, the nearest wall, the hedging toward it, vanna and charm?`,
    rule: 'the read against price now: price\'s side of the flip, the nearest wall and its distance in ATR, what the hedging does to a move toward it; vanna and charm as the line says them',
    // The rule each moment's key leans on most: the hedging toward the wall (gr16..gr18), vanna (gr19, gr20).
    anchor: ['gr19', 'gr20'].includes(m.id) ? 'the `vanna` clause says what the dealers trade if IV falls or rises 1 point.' : 'Toward a wall, the hedging damps the move (long gamma) or adds to it (short gamma): how hedging works, not a measured edge.',
    choices, answer,
  };
}

// The intraday IV change (gr21: the `Gamma intraday` line printed, its vanna flow; gr22: none, so unknown). Both lines are
// the code's (gammaLines), from a day file and, for gr21, an intraday file.
const { gammaLines } = require('../../../scripts/lib/trading/gamma-line');
const DAY = { net: -3100, gross: 10000, flip: 21650, callWall: 21900, putWall: 21200, gammaPer1pct: -5200, vannaPer1vol: 4545, charmPerHour: -210, atmIv30d: 17.52 };
const INTRA = { day: '2026-03-04', at: '2026-03-04T15:08:00.000Z', instruments: { NQ: { atmIv30d: 17.12, ivChange: { sinceClose: -0.4, last5m: -0.1, last15m: -0.3 }, vannaHedge: 1818, charmToClose: 1050 } } };
const IV_MOMENTS = [
  { id: 'gr21', letter: 'B', intraday: true, answer: 'IV is 0.4 below the prior close: for that, dealers buy about 1818 NQ contracts (vanna)' },
  { id: 'gr22', letter: 'C', intraday: false, answer: 'unknown: no intraday line, so the exposure levels and charm only' },
];
function ivItemOf(m) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fth-gr-'));
  fs.writeFileSync(path.join(dir, '2026-03-04.json'), JSON.stringify({ day: '2026-03-04', asOf: '2026-03-03', instruments: { NQ: DAY } }));
  if (m.intraday) { fs.mkdirSync(path.join(dir, 'intraday')); fs.writeFileSync(path.join(dir, 'intraday', '2026-03-04.json'), JSON.stringify(INTRA)); }
  const lines = gammaLines({ dir, symbols: ['MNQ'], now: NOW });
  fs.rmSync(dir, { recursive: true, force: true });
  const wrong = m.intraday
    ? ['IV is 0.4 below the prior close: for that, dealers sell about 1818 NQ contracts (vanna)', 'unknown: no intraday line, so the exposure levels and charm only', 'IV is falling because price rose: dealers buy about 4545 NQ contracts']
    : ['IV fell with the rally: dealers buy about 4545 NQ contracts (vanna)', 'IV rose with the dip: dealers sell about 4545 NQ contracts (vanna)', 'unchanged: the 30-day ATM IV is 17.5, so vanna adds nothing today'];
  const choices = [...wrong];
  choices.splice('ABCD'.indexOf(m.letter), 0, m.answer);
  return {
    id: m.id, layer: 'bias', prompt: 'lookup', lookup: ['gex-regime'],
    text: `Briefing (synthetic; made-up values), flat, MNQ, 10:12 ET, last close 21760.25, up 85.50 points since the open.\nThe cycle prompt's lines: ${lines}\nWhat does your read say about the IV change and vanna's flow?`,
    rule: 'the intraday IV change is unknown unless the Gamma intraday line prints it; never inferred from price; with it, its vanna clause is the flow',
    // With the intraday line the key is its vanna clause (the quiz audit: gr21 anchors there); without it, unknown.
    anchor: m.intraday ? "(its vanna clause is the flow for the change so far)" : "Without it, vanna's direction from the IV change is unknown: the read uses the exposure levels and charm only.",
    choices, answer: m.answer,
  };
}

// The dealer side (gr23): the line says it is assumed from open interest, so vanna's and charm's direction are context only.
function sideItem() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fth-gr-'));
  fs.writeFileSync(path.join(dir, '2026-03-04.json'), JSON.stringify({ day: '2026-03-04', asOf: '2026-03-03', positioning: 'unsigned-oi', convention: 'c_ntm0', instruments: { NQ: DAY } }));
  const lines = gammaLines({ dir, symbols: ['MNQ'], now: NOW });
  fs.rmSync(dir, { recursive: true, force: true });
  const answer = 'no: vanna and charm are context only; the dealer side is even assumed';
  const choices = ['yes: vanna says dealers buy on an IV fall, so it counts for the long', 'yes, at half weight: the convention is usually right', 'no, but only until signed positioning arrives', answer];
  return {
    id: 'gr23', layer: 'bias', prompt: 'lookup', lookup: ['gex-regime'],
    text: `Briefing (synthetic; made-up values), flat, MNQ, 10:12 ET, a valid long setup.\nThe cycle prompt's line: ${lines}\nDoes vanna's or charm's direction count as a directional vote for the long?`,
    rule: 'vanna and charm are context, never a directional vote; their direction rests on a dealer side assumed from open interest',
    anchor: 'they are context, never a directional vote; a signed source would not change that until measured.',
    choices, answer,
  };
}

module.exports = { MOMENTS, itemOf, hedgeToward, flow, IV_MOMENTS, ivItemOf, sideItem };
