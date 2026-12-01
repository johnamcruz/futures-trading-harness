'use strict';

/**
 * The developing session profile's levels (POC, VAH, VAL) as each bar saw them, for the level states (level-states.js): the
 * value as of every bar of the window, so a bar is judged against the value that stood when it opened and never a later one.
 *
 *   MOVING_KEYS                       { level name: its value in the profile }
 *   isMoving(name)                    a developing level's name
 *   movingSeriesOf(bars, name, { sessionFrom, window, minBars, level })
 *                                     the series for `name` over the last `window` bars of the session (it began at bar
 *                                     `sessionFrom`), or null while the session is under `minBars` bars old (a profile of a few
 *                                     bars has no value area to read); a bar of the window that young has no value (null).
 *                                     `level` puts a price on the contract's tick (the briefing's own formatter). The window and
 *                                     the minimum are the briefing's config; this module reads none.
 */
const { sessionProfileAt } = require('./market-snapshot');

const MOVING_KEYS = Object.freeze({ 'session VAH': 'vah', 'session VAL': 'val', 'session POC': 'poc' });
const isMoving = name => Object.hasOwn(MOVING_KEYS, name);

function movingSeriesOf(bars, name, { sessionFrom, window, minBars, level = x => x }) {
  const key = MOVING_KEYS[name];
  const last = bars.length - 1;
  if (!key || last < 0) return null;
  const young = j => j - sessionFrom < minBars;
  if (young(last)) return null;
  const series = new Array(bars.length);
  for (let j = Math.max(sessionFrom, bars.length - window); j < bars.length; j += 1) {
    const x = young(j) ? null : sessionProfileAt(bars.slice(0, j + 1), j);
    series[j] = x ? level(x[key]) : null;
  }
  return series;
}

module.exports = { MOVING_KEYS, isMoving, movingSeriesOf };
