'use strict';

/**
 * The facts a STATE read may cite (the names of the record's own fields: the STATE read reads them, scores nothing by them),
 * the one home of the list. Pure data, no requires: the lesson vocabulary takes the read:<name> tags a lesson may carry from it,
 * and a module that decides may reach it (the STATE read's own module, a diagnostic, may not be reached by one).
 *
 *   READ_CITES   { name: the record's field }
 */
const READ_CITES = Object.freeze({
  '4h-trend': 'frames.4h', '1h-trend': 'frames.1h', '15m-trend': 'frames.15m', 'trend-rule': 'trendRule', regime: 'regime',
  'day-type': 'dayType', 'day-so-far': 'daySoFar', pullback: 'pullback', '1h-break': 'breaks.1h', '15m-break': 'breaks.15m', '3m-break': 'breaks.3m',
});

module.exports = { READ_CITES };
