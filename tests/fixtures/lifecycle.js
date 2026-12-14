'use strict';

/**
 * The trade_lifecycle tests' scenario-1 world (the composed-entry design, "the two acceptance trades"): a bar briefing
 * for MNQ on the 13:57 UTC bar of tests/helpers.js NOW's day (it closes at NOW, 14:00) whose facts make the owner's
 * scenario-1 long true: bias 1h up, price above the VWAP, the 15m candle (13:30-13:45) rejected the prior VAH up, the 3m candle closing at NOW (after it) closed at its top, the
 * 15m low 21512.75 under the entry reference 21540.25, the next 1h swing 21598.00 above it. Tick-checked (MNQ, 0.25,
 * $0.50 a tick): the stop one tick beyond the level is 21512.50, 111 ticks ($55.50 a contract); the target 231 ticks,
 * 2.08R; the minimum stop the larger of 8 ticks and 0.25 x ATR(20) (oneR 12 points: ATR(20) 24, 6 points, 24 ticks).
 *
 *   BAR, CLOSE, NEXT_CLOSE     the cycle bar's open, its close (NOW) and the next bar's close (m3.validUntil)
 *   EXPIRES                    the record's expiry: the shipped valid_bars (2) base bars after the bar's close
 *   briefing(over)             the briefing (deep-merged over m3 data with `over.m3`)
 *   READS                      the six reads, one per step, each true on it for a long
 *   writeScenario(home, o)     writes the briefing and the compose record compose_check would ({ reads, side, size, at, b,
 *                              validBars: the strategy's valid_bars, 2 as shipped; mtfMode: the MTF entry arm, P1 }) to home;
 *                              returns the record
 *   order(over)                the place_order the record gives: a limit buy 1 at 21540.25, 111 / 231 ticks
 *   s2Briefing(), S2_READS, s2Order(over), writeS2(home, o)   the cited setup's (momentum_continuation) scenario on
 *                              the same bar: a market buy 1, 46 / 92 ticks
 *   config(home, over)         an order-gate config on that home, in a cycle on BAR (FTH_CYCLE_BARS)
 */

const { writeBriefing } = require('../../scripts/lib/trading/briefing');
const { buildRecord, appendRecord, planOf } = require('../../scripts/lib/trading/trade-lifecycle');
const { checkReads } = require('../../scripts/lib/trading/composed-reads');
const { lifecycleStopRule } = require('../helpers');

const BAR = '2026-10-07T13:57:00.000Z';
const CLOSE = '2026-10-07T14:00:00.000Z';
const NEXT_CLOSE = '2026-10-07T14:03:00.000Z';
const EXPIRES = '2026-10-07T14:06:00.000Z';

function briefing(over = {}) {
  return {
    // The bar's close and its time, as buildBriefing writes them (the late-entry check's local price: late-entry.js).
    symbol: 'MNQ', minutes: 3, asOf: BAR, closedAt: CLOSE, price: 21540.25,
    sections: {
      m3: {
        version: 'v-scenario-1', validUntil: NEXT_CLOSE,
        data: {
          price: 21540.25, bar: { t: BAR, o: 21530, h: 21541, l: 21529, c: 21540.25, v: 500 }, oneR: { points: 12, basis: '0.5 x 3m ATR(20) 24' }, referenceStop: { distance: 12, long: 21528.25, short: 21552.25 },
          trendRule: 'Trend rule: prevailing trend 1h up; trend strategies may not go short.',
          vwap: { applies: 'rth', side: 'above' }, location: { priorValue: 'above' }, news: { inBlackout: false },
          candles: { '3m': { t: BAR, closedAt: CLOSE, o: 21530, h: 21541, l: 21529, c: 21540.25, closeLocation: 'top' }, '15m': { t: '2026-10-07T13:30:00.000Z', closedAt: '2026-10-07T13:45:00.000Z', o: 21520, h: 21545, l: 21512.75, c: 21540.25, closeLocation: 'top', relations: [{ name: 'prior VAH', price: 21530.13, rel: 'rejected', dir: 'up' }] } },
          swingTargets: { above: [{ frame: '1h', price: 21598, points: 57.75, ticks: 231, R: 4.81 }], below: [] },
          nearestLiquidity: { above: [{ name: 'prior VAH', price: 21570, points: 29.75, R: 2.48 }], below: [] },
          candidates: [],
          ...(over.m3 || {}),
        },
      },
      m15: { validUntil: NEXT_CLOSE, data: { frame: { trend: 'up' }, alignment: { long: 'aligned', short: 'counter' } } },
      h1: { validUntil: NEXT_CLOSE, data: { h1: { trend: 'up' }, h4: { trend: 'up' } } },
    },
  };
}

const READS = [
  { step: 'bias', skill: 'multi-timeframe-analysis', read: '1h up', why: '60m trend up: buyers in control' },
  { step: 'location', skill: 'vwap-volume-profile', read: 'vwap above', why: 'holding above the VWAP' },
  { step: 'setup', skill: 'rejection', read: '15m rejected prior VAH up', why: 'the 15m dipped under it and closed back above' },
  { step: 'entry', skill: 'candle-reading', read: '3m close top', why: 'the 3m bar closed at its high' },
  { step: 'stop', skill: 'invalidation', read: 'stop 15m low 21512.75', why: 'below the 15m low the idea is wrong' },
  { step: 'target', skill: 'top-down-entry', read: 'target 1h swing 21598.00', why: 'the next 60m swing high' },
];

/**
 * The cited setup (momentum_continuation) on the same bar: the 3m candle (21530, 21541, 21529, 21540.25) with momentum
 * (1.2 ATR, 1.3x volume, close top) and the scan's candidate long: its stop 21540.25 - 21529 + 0.25 = 11.50 points = 46
 * ticks (21528.75, one tick under the low; $23.00 an MNQ), its target 2R = 92 ticks (21563.25). S2_READS cite it.
 */
const S2_CANDIDATE = Object.freeze({ name: 'momentum_continuation', direction: 'long', status: 'active', entryRef: 21540.25, stopPoints: 11.5, minRR: 2, exit: { trailActivateR: null, trailGivebackR: null, targetR: 2, maxBars: null }, target: { level: null, points: 23, R: 2 }, trendRule: 'allows', facts: [] });
const s2Briefing = () => {
  const b = briefing({ m3: { candidates: [S2_CANDIDATE] } });
  Object.assign(b.sections.m3.data.candles['3m'], { rangeAtr: 1.2, volRatio: 1.3 });
  return b;
};
const S2_READS = [
  { step: 'bias', skill: 'multi-timeframe-analysis', read: '1h up', why: 'the prevailing trend up' },
  { step: 'location', skill: 'vwap-volume-profile', read: 'vwap above', why: 'above the VWAP' },
  { step: 'setup', skill: 'momentum-and-volume', read: 'momentum_continuation fired up', why: 'the momentum candle with the trend' },
  { step: 'entry', skill: 'momentum-and-volume', read: '3m momentum up', why: 'range, volume, close at the top' },
  { step: 'stop', skill: 'invalidation', read: 'stop 3m low 21529', why: 'under the momentum candle' },
  { step: 'target', skill: 'take-profit', read: 'target 2r', why: 'its own 2R' },
];
const s2Order = (over = {}) => ({
  accountId: 1, contractId: 'MNQ', side: 'buy', type: 'market', size: 1,
  stopLossBracket: { ticks: 46, type: 'stop' }, takeProfitBracket: { ticks: 92, type: 'limit' },
  rationale: 'setup:trade_lifecycle long momentum_continuation at market from 21540.25, stop 21528.75, target 21563.25', ...over,
});

/** The record compose_check writes for these reads on this briefing (harness-tools/compose.js, its steps); `cited`: the setups it may cite. */
function composeRecord({ reads = READS, side = 'long', size = 1, at = '2026-10-07T13:59:50.000Z', b = briefing(), minRR = 2, maxRiskUsd = 300, validBars = 2, cited = null, mtfMode = null, arm = null } = {}) {
  const checked = checkReads({ reads, side, briefing: b, tick: 0.25, cited, mtfMode });
  const planned = checked.stop && checked.target ? planOf({ checked, briefing: b, side, size, tick: 0.25, tickValue: 0.5, minRR, maxRiskUsd, stopRule: lifecycleStopRule() }) : null;
  return buildRecord({ at, root: 'MNQ', symbol: 'MNQ', side, briefing: b, checked, planned, validBars, arm });
}

function writeScenario(home, o = {}) {
  if (o.write !== false) writeBriefing(home, o.b || briefing());
  const rec = composeRecord(o);
  appendRecord(home, rec);
  return rec;
}

const order = (over = {}) => ({
  accountId: 1, contractId: 'MNQ', side: 'buy', type: 'limit', limitPrice: 21540.25, size: 1,
  stopLossBracket: { ticks: 111, type: 'stop' }, takeProfitBracket: { ticks: 231, type: 'limit' },
  rationale: 'setup:trade_lifecycle long, the 15m rejection with the 1h trend, stop 21512.50, target 21598.00', ...over,
});

/** The cited setup's scenario: its briefing and the record citing it (writeScenario with S2's reads, cited). */
const writeS2 = (home, o = {}) => writeScenario(home, { b: s2Briefing(), reads: S2_READS, cited: ['momentum_continuation'], ...o });

module.exports = { BAR, CLOSE, NEXT_CLOSE, EXPIRES, briefing, READS, composeRecord, writeScenario, order, S2_CANDIDATE, s2Briefing, S2_READS, s2Order, writeS2 };
