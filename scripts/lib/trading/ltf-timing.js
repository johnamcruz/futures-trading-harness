'use strict';

/**
 * The base timeframe's timing against the higher-timeframe side (the owner: "Ideally timing is when the 3m starts to
 * align with the trend, by a trend change"): a briefing fact, read by the htf-to-ltf and pullback-vs-reversal skills as
 * evidence in the count, never a veto. Pure: computed from the closed base bars the briefing is built on (causal) and
 * the facts beside them, with the reads' own machinery, never a copy of it: the 4h and 1h trends (the h1 section's,
 * mtf.js), the base regime (regime.js, m3.regime.primary), the base structure breaks (structure-events.js breaksOf) and
 * the base timeframe's compression break (compression.js, m3.compression).
 *
 * The side: the one the shipped entry rule allows (entry-rule.js, bias_agree neutral-15m-declared, BG): a trending 4h
 * or 1h the side's way with none against, or both ranging with the 15m trend and the declared trend (m3.declared)
 * its way; none when it allows neither (then no timing: no side to time). Its state, first that holds:
 *
 *   with      the base regime trends the side's way (trend-up for a long)
 *   turned    the latest base event the side's way (a BOS or CHoCH its way, or the base compression break its way)
 *             closed after the latest base break against it: the turn back, with its kind, direction, time and age
 *   pullback  the base structure points against the side: its latest break against it (`since`), or with none the
 *             base regime trending against it (`since` null)
 *   waiting   otherwise (no break either way, the regime not trending against): no turn yet
 *
 *   sideOf(trends, { t15, declared })       the side the entry rule allows, or null
 *   timingOf({ trends, t15, declared, regime, bars, minutes, breaks, compression })   { side, state, kind?, dir?, at?, barsAgo?, since? }
 *                                              or null (no agreed side, or no bars)
 *   timingLine(timing, et, tf)                 the summary's line, or null
 */

const { entryProblems, entryRuleOf, BIAS_FRAMES, NEUTRAL } = require('./entry-rule');

const WAY = { long: 'up', short: 'down' };
const RULE = entryRuleOf({ bias_frames: [...BIAS_FRAMES], bias_agree: NEUTRAL, regime_against: 'off', leg_turned: 'off' });

/** The side the shipped entry rule allows (BG) on these facts, or null: the entry rule's own check on them. */
function sideOf(trends, { t15 = null, declared = null } = {}) {
  const t = trends || {};
  const b = { sections: { h1: { data: { h4: { trend: t['4h'] }, h1: { trend: t['1h'] } } }, m15: { data: { frame: { trend: t15 } } }, m3: { data: declared ? { declared } : {} } } };
  const ok = ['long', 'short'].filter(side => !entryProblems({ briefing: b, side, reads: [], rule: RULE }).length);
  return ok.length === 1 ? ok[0] : null;
}

function timingOf({ trends, t15 = null, declared = null, regime = null, bars = [], minutes, breaks = [], compression = null } = {}) {
  const side = sideOf(trends, { t15, declared });
  if (!side || !Array.isArray(bars) || !bars.length || !(minutes > 0)) return null;
  const way = WAY[side];
  const step = minutes * 60000;
  const lastI = bars.length - 1;
  if (regime === `trend-${way}`) return { side, state: 'with' };
  const closeOf = b => Date.parse(b.at) + step;
  const against = [...breaks].reverse().find(b => b.direction !== way) || null;
  const withBreak = [...breaks].reverse().find(b => b.direction === way) || null;
  // The base compression break its way (m3.compression[<base>].break): an event too, at its candle's close.
  const cb = compression && compression.break && compression.break.dir === way ? compression.break : null;
  const events = [
    ...(withBreak ? [{ kind: withBreak.kind, dir: way, closeMs: closeOf(withBreak), barsAgo: lastI - withBreak.i }] : []),
    ...(cb && Number.isFinite(Date.parse(cb.closedAt)) ? [{ kind: 'compression break', dir: way, closeMs: Date.parse(cb.closedAt), barsAgo: Number.isInteger(cb.barsAgo) ? cb.barsAgo : null }] : []),
  ].sort((a, b) => b.closeMs - a.closeMs);
  const turn = events[0] || null;
  if (turn && (!against || turn.closeMs > closeOf(against))) {
    return { side, state: 'turned', kind: turn.kind, dir: turn.dir, at: new Date(turn.closeMs - step).toISOString(), barsAgo: turn.barsAgo };
  }
  if (!against && regime !== `trend-${way === 'up' ? 'down' : 'up'}`) return { side, state: 'waiting' };
  return { side, state: 'pullback', since: against ? against.at : null };
}

/** The summary's line: "- 3m timing (long: the entry rule's side): ..." or null. */
function timingLine(t, et, tf) {
  if (!t) return null;
  const head = `- ${tf} timing (${t.side}: the entry rule's side; context, the entry is the earliest price evidence):`;
  if (t.state === 'with') return `${head} ${tf} with the HTF side.`;
  if (t.state === 'waiting') return `${head} ${tf} no turn yet.`;
  if (t.state === 'turned') return `${head} ${tf} turned back: ${t.kind} ${t.dir} at ${et(t.at)} ET${Number.isInteger(t.barsAgo) ? ` (${t.barsAgo} bars ago)` : ''}.`;
  return `${head} ${tf} pullback: trending against the HTF side${t.since ? ` since ${et(t.since)} ET` : ''}.`;
}

module.exports = { timingOf, timingLine, sideOf };
