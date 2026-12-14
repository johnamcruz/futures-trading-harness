'use strict';

/**
 * The gamma source's coverage, checked before a run starts (the live preflight, scripts/lib/preflight.js, and every replay,
 * replay/driver.js): for each session day of the run, does the user's gamma dir (FTH_GAMMA_DIR) hold a file the gamma line
 * prints (gamma-line.js gammaFor, the same read the cycle prompt uses), as of the prior session's close, with every field the
 * producer always writes? A readiness check only: it decides no trade, and no gate, size or exit reads it.
 *
 * A day is
 *   complete   the line prints, asOf is the prior session (no weekday between that the closed dates or the rule-based
 *              exchange holidays leave open), it says where the dealer side comes from (positioning), and netDelta, gammaPer1pct, impliedMove, vannaPer1vol, charmPerHour and atmIv30d are present
 *              (flip and the same-day strike may be absent by the data: an unstable flip, no same-day expiry; counted)
 *   missing    with its reason: no file or no line (gammaFor refuses it), asOf not the prior session, a field absent
 *
 * The verdict (one preflight result, `gamma source`):
 *   no dir set            fail, unless FTH_GAMMA_OPTIONAL=1 (run without gamma): warn, said loudly; a replay passes
 *                         requireSource false (its tests and the goal regression run without one): warn, said loudly
 *   any day missing       fail (its days and reasons listed), unless FTH_GAMMA_OPTIONAL=1: warn
 *   every day complete    ok, with the counts
 *
 *   sessionDays(from, to, closed)              the weekdays from..to (YYYY-MM-DD, inclusive) not in `closed`
 *   priorSession(day, closed)                  the session day before `day`
 *   dayStatus({ dir, day, symbol, closed })    { day, complete: true, flip, sameDay } or { day, complete: false, reason }
 *   gammaCheck({ env, days, symbols, closed, requireSource })  { check: 'gamma source', status, detail, missing }: every
 *                                              symbol's root on every day; a dir that is not a directory fails; no day warns
 *   intradayCheck({ env, day })               the optional intraday file: one quiet ok row, present or not available
 *   sourceDigest({ env, days })               the day files' digest (null: no source), for a replay's identity
 *   dayToCheck(now, closed)                    the file the cycle reads at `now` (its New York date) if a session day, else the next
 *   runDays(start, end, closed)                the session days (New York dates) a run from `start` to `end` (Dates) covers
 */

const fs = require('fs');
const path = require('path');
const { gammaFor } = require('./gamma-line');
const { familyOf } = require('./contracts');
const { MARKET_TZ } = require('./clock');
const { cmeHolidays } = require('./exchange-calendar');

const ALWAYS = ['netDelta', 'gammaPer1pct', 'impliedMove', 'vannaPer1vol', 'charmPerHour', 'atmIv30d'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const weekday = day => !['Sat', 'Sun'].includes(new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }));

function sessionDays(from, to, closed = []) {
  if (!DATE.test(from) || !DATE.test(to)) return [];
  const shut = new Set(closed);
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (weekday(d) && !shut.has(d)) out.push(d);
  return out;
}

function priorSession(day, closed = []) {
  const shut = new Set(closed);
  let d = addDays(day, -1);
  while (!weekday(d) || shut.has(d)) d = addDays(d, -1);
  return d;
}

const nyDate = at => new Intl.DateTimeFormat('en-CA', { timeZone: MARKET_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
function runDays(start, end, closed = []) {
  if (!(start instanceof Date) || !(end instanceof Date) || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];
  return sessionDays(nyDate(start), nyDate(end), closed);
}

const isDir = d => { try { return fs.statSync(d).isDirectory(); } catch (_err) { return false; } };
/** The day whose file the cycle reads at `now` (gamma-line.js: the New York calendar date) when it is a session day; else the next session day. */
function dayToCheck(now, closed = []) {
  const today = nyDate(now);
  if (sessionDays(today, today, closed).length) return today;
  let d = addDays(today, 1);
  while (!sessionDays(d, d, closed).length) d = addDays(d, 1);
  return d;
}

/** A digest of the run's day files (each day's bytes, or none): a replay's identity carries it when a source is set, so a run
 * started on one set of files never resumes on another. null when no source is set (the hash is the one it had before). */
function sourceDigest({ env = process.env, days = [] } = {}) {
  const dir = String(env.FTH_GAMMA_DIR || '').trim();
  if (!dir) return null;
  const h = require('crypto').createHash('sha256');
  for (const day of days) {
    let body = 'none';
    try { body = fs.readFileSync(path.join(dir, `${day}.json`), 'utf8'); } catch (_err) { /* a missing day hashes as none */ }
    let intra = 'none';
    try { intra = fs.readFileSync(path.join(dir, 'intraday', `${day}.json`), 'utf8'); } catch (_err) { /* optional */ }
    h.update(`${day}\n${body}\n${intra}\n`);
  }
  return h.digest('hex');
}

/** The optional intraday file (gamma-line.js intradayFor writes none; the producer's intraday mode does): one quiet row, never a
 * failure or a warning (the mock, the replay and every run without the feed have none; the read then says the IV change is unknown). */
function intradayCheck({ env = process.env, day } = {}) {
  const dir = String(env.FTH_GAMMA_DIR || '').trim();
  const there = Boolean(dir) && fs.existsSync(path.join(dir, 'intraday', `${day}.json`));
  return { check: 'gamma intraday', status: 'ok', detail: there ? `a file for ${day} (shown while fresh)` : 'not available (optional: the read says the intraday IV change is unknown)' };
}

function readDoc(dir, day) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, `${day}.json`), 'utf8')); } catch (_err) { return null; }
}

function dayStatus({ dir, day, symbol = 'MNQ', closed = [] }) {
  if (!fs.existsSync(path.join(dir, `${day}.json`))) return { day, complete: false, reason: 'no file' };
  // Noon ET on the day (16:00 UTC is 11:00 or 12:00 ET): inside the session, the cycle's own date.
  const g = gammaFor({ dir, symbol, now: new Date(`${day}T16:00:00Z`) });
  if (!g) return { day, complete: false, reason: 'no line (unreadable, stale, look-ahead or an invalid field)' };
  const doc = readDoc(dir, day);
  // As of the prior close: no session between asOf and the day, by the calendar's closed dates and the source's own days (a
  // weekday the source holds a file for was a session; the calendar may not list an older holiday, the source's days do).
  // A weekday between them is a session unless the calendar closes it: the closed dates given plus the rule-based exchange
  // holidays of those years (exchange-calendar.js cmeHolidays). A closure outside the rules (a day of mourning) goes in the
  // user's closedDates.
  const years = [...new Set([doc.asOf, day].map(d => d.split('-')[0]))].map(Number);
  const shut = [...closed, ...years.flatMap(y => cmeHolidays(y).closed)];
  const skipped = sessionDays(addDays(doc.asOf, 1), addDays(day, -1), shut);
  if (skipped.length) return { day, complete: false, reason: `asOf ${doc.asOf}, not the prior close (${skipped[0]} was a session)` };
  const fam = familyOf(String(symbol).split(':')[0].toUpperCase());
  const inst = (doc.instruments || {})[fam ? fam.mini : symbol] || {};
  const absent = [...(doc.positioning ? [] : ['positioning']), ...ALWAYS.filter(k => inst[k] === undefined || inst[k] === null)];
  if (absent.length) return { day, complete: false, reason: `no ${absent.join(', ')}` };
  return { day, complete: true, flip: inst.flip !== undefined && inst.flip !== null, sameDay: inst.sameDayStrike !== undefined && inst.sameDayStrike !== null };
}

function gammaCheck({ env = process.env, days = [], symbols = [], closed = [], requireSource = true } = {}) {
  const optional = env.FTH_GAMMA_OPTIONAL === '1';
  const dir = String(env.FTH_GAMMA_DIR || '').trim();
  const soft = optional ? 'warn' : 'fail';
  const off = optional ? ' (FTH_GAMMA_OPTIONAL=1: running without it)' : ' (set FTH_GAMMA_OPTIONAL=1 to run without gamma)';
  if (!dir) return { check: 'gamma source', status: requireSource ? soft : 'warn', detail: `no gamma source (FTH_GAMMA_DIR unset): the model reads no GEX or net delta${off}`, missing: days.map(day => ({ day, reason: 'no source' })) };
  if (!isDir(dir)) return { check: 'gamma source', status: soft, detail: `GAMMA SOURCE MISSING: FTH_GAMMA_DIR ${dir} is not a directory${off}`, missing: days.map(day => ({ day, reason: 'no directory' })) };
  if (!days.length) return { check: 'gamma source', status: 'warn', detail: 'no session day to check', missing: [] };
  // Every symbol's root on every day: a day is complete only when each root's file entry is.
  const roots = symbols.length ? [...new Set(symbols.map(String))] : [undefined];
  const all = days.map(day => {
    const bad = roots.map(symbol => ({ symbol, st: dayStatus({ dir, day, symbol, closed }) })).filter(x => !x.st.complete);
    if (bad.length) return { day, complete: false, reason: bad.map(x => (roots.length > 1 ? `${x.symbol} ${x.st.reason}` : x.st.reason)).join(', ') };
    return dayStatus({ dir, day, symbol: roots[0], closed });
  });
  const missing = all.filter(x => !x.complete);
  const ok = all.filter(x => x.complete);
  const counts = `${ok.length}/${all.length} session days complete (${ok.filter(x => !x.flip).length} without a stable flip, ${ok.filter(x => !x.sameDay).length} without a same-day expiry)`;
  if (!missing.length) return { check: 'gamma source', status: 'ok', detail: counts, missing };
  const listed = missing.map(x => `${x.day}: ${x.reason}`).join('; ');
  return { check: 'gamma source', status: soft, detail: `GAMMA MISSING on ${missing.length} session day(s): ${listed}. ${counts}${off}`, missing };
}

module.exports = { sessionDays, priorSession, runDays, dayToCheck, dayStatus, gammaCheck, intradayCheck, sourceDigest };
