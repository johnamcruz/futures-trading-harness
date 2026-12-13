'use strict';

/**
 * The gamma line: the one line the code computes from the user's local gamma source and prints in the cycle prompt, the
 * only thing the `gex-regime` skill reads: gamma as liquidity and range, vanna and charm as the dealers' flow (unmeasured,
 * never the side), the walls, the flip and the same-day strike as places, the IV level, and an optional intraday IV line
 * (intradayFor). Nothing here votes, sizes, gates or exits, and no gate, risk, sizing, entry or exit code reads the source
 * (only the runner's prompt, the briefing's flag and its level states do; the level states are a read).
 *
 * The source is a directory (FTH_GAMMA_DIR, the user's own config, never committed, no default) of per-day files
 * `<YYYY-MM-DD>.json`: { day, asOf, instruments: { <root>: { net, gross, flip, callWall, putWall } } }. The levels are
 * in the instrument's points, net and gross plain numbers, asOf the prior trading day. flip is optional (omitted: the
 * line says `flip none`); every other field is required and finite, the levels above 0, gross above 0, |net| <= gross. The root is the cycle symbol's
 * mini (MNQ -> NQ, MES -> ES: contracts.js familyOf).
 *
 * Optional fields the producer adds (absent or null: not printed; present and off: NO line, as a required one):
 *   netDelta       the dealers' net delta, in contracts of the root (finite, signed)
 *   gammaPer1pct   the dealers' hedging per 1% move, in contracts of the root (finite, the sign of net or 0: else no
 *                  line; > 0 long gamma, they sell rises and buy falls; < 0 short gamma, the reverse; on an unclear day
 *                  only its size prints)
 *   sameDayStrike  the largest same-day-expiry gamma strike, in points (above 0); sameDayShare (0..1) the same-day
 *                  expiries' share of gross, printed only beside the strike
 *   impliedMove    a one-day implied move, in points (above 0)
 *   vannaPer1vol   the dealers' delta change per +1 IV point, in contracts of the root (finite); printed as their hedge:
 *                  > 0, if IV falls they buy, if it rises they sell; < 0 the reverse (vannaSameDayPer1vol: the same-day
 *                  expiry's part, checked, not printed)
 *   charmPerHour   the dealers' delta change per RTH hour at an unchanged price, in contracts (finite); printed as their
 *                  hedge into the close: < 0 they buy, > 0 they sell (charmSameDayPerHour: the same-day part, not printed)
 *   positioning    (top level) 'unsigned-oi': the dealer side assumed from open interest under `convention`, said at the
 *                  line's end; 'signed' with `positioningSource` (an identifier: [\w.:/-], at most 64): said with it;
 *                  absent: nothing said (the skill assumes open interest);
 *                  anything else: no line
 *   atmIv30d, sameDayIv   the ATM implied vol as of the prior close, in vol points (above 0); ivSlope (finite) same-day minus
 *                  30-day. With either IV, the line says the intraday IV change is unknown (no source for it)
 * The walls, the flip and the same-day strike are also returned as named levels on the tick (`levels`), for the briefing's
 * level states (a read: nothing decides on them).
 *
 * The word is the code's: net < 0 and |net| / gross >= the cutoff (config/analysis.json gammaLine.unclearBelow):
 * negative; net > 0 and >= the cutoff: positive; below it: unclear. Anything missing or off prints NO line (never
 * "unknown"): an unset or missing dir, an unreadable or malformed file, a day that is not the cycle's New York date, an
 * asOf that is not before it (a look-ahead guard) or more than gammaLine.maxAsOfGapDays days before it, an invalid
 * field (see above), a root with no contract spec. The line ends with a pointer to the skill (POINTER).
 *
 *   gammaFor({ dir, symbol, now, cutoff })     { word, line, levels } or null (levels: [[name, price on the tick]])
 *   gammaLines({ dir, symbols, now, cutoff })  the prompt's line (one per symbol with a source; prefixed with the symbol
 *                                              when several), or null
 *   wordFor(inst, cutoff)                      { word, ratio } or null
 *   etDate(now)                                the New York calendar date, YYYY-MM-DD
 */

const fs = require('fs');
const path = require('path');
const { familyOf, tickOf, levelOnTick } = require('./contracts');
const { MARKET_TZ } = require('./clock');

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const WORDS = { negative: 'negative (soft)', positive: 'positive (soft)', unclear: 'unclear' };
// The pointer the line carries itself, as the gate requires it (a gex-regime lookup before any entry while the flag is set);
// for a harness the gate cannot enforce it on, this sentence is the instruction.
const POINTER = 'Read gex-regime before an entry.';
const num = x => typeof x === 'number' && Number.isFinite(x);
const level = x => num(x) && x > 0;
const isDate = s => typeof s === 'string' && DATE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const gapDays = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const tunables = () => require('../tunables').analysis().gammaLine;

const given = x => x !== undefined && x !== null;
const share = x => num(x) && x >= 0 && x <= 1;
// The producer's optional fields and each one's check (absent or null: fine; present and off: the whole line is off).
const OPTIONAL = { netDelta: num, gammaPer1pct: num, sameDayStrike: level, sameDayShare: share, impliedMove: level,
  vannaPer1vol: num, vannaSameDayPer1vol: num, charmPerHour: num, charmSameDayPerHour: num, atmIv30d: level, sameDayIv: level, ivSlope: num };
const optionalOk = inst => Object.entries(OPTIONAL).every(([k, ok]) => !given(inst[k]) || ok(inst[k]));
const signed = x => (x > 0 ? `+${x}` : String(x));

/** What the dealers' hedging does as price moves, in plain words: long gamma sells rises and buys falls, short gamma the reverse. */
function hedgeText(n, root, word) {
  // Gamma is liquidity (damped or amplified), never a direction. On an unclear day the code names no sign: the size only.
  if (n === 0 || word === 'unclear') return `gamma liquidity: dealer hedging per 1% move ${Math.abs(n)} ${root} contracts`;
  const [up, down] = n > 0 ? ['sell', 'buy'] : ['buy', 'sell'];
  return `gamma liquidity ${n > 0 ? 'damped' : 'amplified'}: dealers ${n > 0 ? 'long' : 'short'} gamma, they ${up} ${Math.abs(n)} ${root} contracts per 1% rise and ${down} as many per 1% fall`;
}

/** Vanna: the dealers' delta change per +1 IV point (contracts); their hedge is the opposite trade, said for an IV fall and rise. */
function vannaText(n, root) {
  if (n === 0) return `vanna (no direction shown, never the side): 0 ${root} contracts per IV point`;
  const [onFall, onRise] = n > 0 ? ['buy', 'sell'] : ['sell', 'buy'];
  return `vanna (no direction shown, never the side): if IV falls 1 point, dealers ${onFall} about ${Math.abs(n)} ${root} contracts; if it rises, they ${onRise} as many`;
}

/** Charm: the dealers' delta change per RTH hour at an unchanged price (contracts); their hedge is the opposite trade. */
function charmText(n, root) {
  if (n === 0) return `charm: 0 ${root} contracts per hour`;
  return `charm (no direction shown, never the side; its size depends on the time model): at an unchanged price dealers ${n < 0 ? 'buy' : 'sell'} about ${Math.abs(n)} ${root} contracts per hour into the close`;
}

/** The IV level as of the prior close (vol points), and the intraday change the harness has no source for. */
function ivText(inst, ivKnown = false) {
  const parts = [...(given(inst.atmIv30d) ? [`30-day ATM ${inst.atmIv30d.toFixed(1)}`] : []), ...(given(inst.sameDayIv) ? [`same-day ATM ${inst.sameDayIv.toFixed(1)}`] : [])];
  const slope = given(inst.ivSlope) ? ` (slope ${inst.ivSlope > 0 ? '+' : ''}${inst.ivSlope.toFixed(1)} points)` : '';
  return `IV ${parts.join(', ')}${slope}; intraday IV change ${ivKnown ? 'on the intraday line' : 'unknown'}`;
}

/** The optional fields' text after the walls (each only when given), in contracts of the root and points as the producer states them. */
function extraText(inst, lv, root, word, ivKnown = false) {
  const out = [];
  if (given(inst.sameDayStrike)) out.push(`same-day strike ${lv(inst.sameDayStrike)}${given(inst.sameDayShare) ? ` (same-day share ${inst.sameDayShare.toFixed(2)} of gross gamma)` : ''}`);
  if (given(inst.netDelta)) out.push(`dealer net delta ${signed(Math.round(inst.netDelta))} ${root} contracts (held hedged; its sign is the convention's, not a direction)`);
  if (given(inst.gammaPer1pct)) out.push(hedgeText(Math.round(inst.gammaPer1pct), root, word));
  if (given(inst.vannaPer1vol)) out.push(vannaText(Math.round(inst.vannaPer1vol), root));
  if (given(inst.charmPerHour)) out.push(charmText(Math.round(inst.charmPerHour), root));
  if (given(inst.impliedMove)) out.push(`implied move ${Math.round(inst.impliedMove)} points`);
  if (given(inst.atmIv30d) || given(inst.sameDayIv)) out.push(ivText(inst, ivKnown));
  return out.map(x => `; ${x}`).join('');
}

/**
 * Where the dealer side comes from (the file's `positioning`): 'unsigned-oi' (assumed from open interest under its
 * `convention`), or 'signed' with a `positioningSource` (its provenance). Absent: '' (an older file, nothing said); anything
 * else, or 'signed' without a provenance: false (no line).
 */
function positioningText(doc) {
  if (doc.positioning === undefined || doc.positioning === null) return '';
  const conv = typeof doc.convention === 'string' && /^[\w-]{1,32}$/.test(doc.convention) ? ` (convention ${doc.convention})` : '';
  if (doc.positioning === 'unsigned-oi') return `dealer side assumed from open interest${conv}, not measured`;
  const src = typeof doc.positioningSource === 'string' ? doc.positioningSource.trim() : '';
  // An identifier, never prose (no spaces or sentences reach the prompt): letters, digits and . : / - _ only.
  if (doc.positioning === 'signed' && /^[\w.:/-]{1,64}$/.test(src)) return `dealer side from signed positioning (source ${src})`;
  return false;
}

const etDate = now => new Intl.DateTimeFormat('en-CA', { timeZone: MARKET_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** { word, ratio } for a valid instrument entry, else null. flip is optional (absent: null); every other field is required. */
function wordFor(inst, cutoff = tunables().unclearBelow) {
  if (!inst || typeof inst !== 'object') return null;
  if (!num(inst.net) || !num(inst.gross) || !(inst.gross > 0) || Math.abs(inst.net) > inst.gross) return null;
  if (!level(inst.callWall) || !level(inst.putWall)) return null;
  if (inst.flip !== undefined && inst.flip !== null && !level(inst.flip)) return null;
  if (!optionalOk(inst)) return null;
  // The hedging is the net gamma in contracts: a sign that disagrees with net's is a broken file (no line).
  if (given(inst.gammaPer1pct) && inst.gammaPer1pct !== 0 && Math.sign(inst.gammaPer1pct) !== Math.sign(inst.net)) return null;
  const ratio = Math.abs(inst.net) / inst.gross;
  const word = inst.net === 0 || ratio < cutoff ? 'unclear' : inst.net < 0 ? 'negative' : 'positive';
  return { word, ratio };
}

function readDay(dir, date) {
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(dir, `${date}.json`), 'utf8'));
    return doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : null;
  } catch (_err) { return null; }
}

function gammaFor({ dir, symbol, now, cutoff, maxGap, ivKnown = false } = {}) {
  const d = String(dir || '').trim();
  if (!d || !(now instanceof Date) || Number.isNaN(now.getTime())) return null;
  const date = etDate(now);
  const doc = readDay(d, date);
  if (!doc || doc.day !== date || !isDate(doc.asOf) || !(doc.asOf < date)) return null;
  // Not older than the tunable's days (a stale file is no line); the look-ahead guard above is the other side.
  if (gapDays(doc.asOf, date) > (maxGap === undefined ? tunables().maxAsOfGapDays : maxGap)) return null;
  const root = String(symbol || '').split(':')[0].toUpperCase();
  const fam = familyOf(root);
  const key = fam ? fam.mini : root;
  // The contract's own tick (contracts.js): a root with no spec prints no line (a level can't be put on its tick).
  const tick = tickOf(symbol);
  if (!(tick > 0)) return null;
  const instruments = doc.instruments && typeof doc.instruments === 'object' ? doc.instruments : null;
  const inst = instruments && Object.prototype.hasOwnProperty.call(instruments, key) ? instruments[key] : null;
  const w = wordFor(inst, cutoff);
  if (!w) return null;
  const side = positioningText(doc);
  if (side === false) return null;
  const lv = x => String(levelOnTick(x, tick));
  const flip = inst.flip === undefined || inst.flip === null ? 'none' : lv(inst.flip);
  const line = `Gamma (code, as of prior close ${doc.asOf}; levels in ${key} points): ${WORDS[w.word]}; net/gross ${w.ratio.toFixed(2)}; flip ${flip}; call wall ${lv(inst.callWall)}; put wall ${lv(inst.putWall)}${extraText(inst, lv, key, w.word, ivKnown)}${side ? `; ${side}` : ''}. ${POINTER}`;
  const on = x => levelOnTick(x, tick);
  const levels = [['call wall', on(inst.callWall)], ['put wall', on(inst.putWall)],
    ...(given(inst.flip) ? [['gamma flip', on(inst.flip)]] : []), ...(given(inst.sameDayStrike) ? [['same-day gamma strike', on(inst.sameDayStrike)]] : [])];
  return { word: w.word, line, levels };
}

/**
 * The intraday line (optional: no file, a stale one or anything off prints nothing, and the day line says the intraday IV
 * change is unknown). The producer's intraday mode writes `<dir>/intraday/<YYYY-MM-DD>.json` during the session, in a
 * vendor-neutral schema: { day, at (ISO, its last sample), instruments: { <root>: { atmIv30d (vol points, above 0),
 * sameDayIv?, ivChange: { sinceClose (finite), last5m?, last15m? } (vol points, of the 30-day ATM IV), vannaHedge (finite:
 * the contracts the dealers trade for the change since the close, > 0 buy), charmToClose (finite: what they trade from `at`
 * to the close at an unchanged price, > 0 buy) } } }. `at` must not be after now (no look-ahead) nor older than
 * gammaLine.intradayMaxAgeMin minutes.
 */
// Sanity bounds on the intraday file (a broken producer prints nothing): config/analysis.json gammaLine.intradayIvMax (vol
// points) and intradayFlowMax (contracts).
const ZONED = /(?:Z|[+-]\d{2}:\d{2})$/;
const sameSign = (a, b) => a === 0 || b === 0 || Math.sign(a) === Math.sign(b);

function intradayFor({ dir, symbol, now, maxAgeMin, day = null } = {}) {
  const d = String(dir || '').trim();
  if (!d || !(now instanceof Date) || Number.isNaN(now.getTime())) return null;
  const date = etDate(now);
  let doc;
  try { doc = JSON.parse(fs.readFileSync(path.join(d, 'intraday', `${date}.json`), 'utf8')); } catch (_err) { return null; }
  // `at` must carry its zone (a zone-less time would be read in the machine's own zone).
  if (!doc || doc.day !== date || typeof doc.at !== 'string' || !ZONED.test(doc.at)) return null;
  const at = Date.parse(doc.at);
  const max = maxAgeMin === undefined ? tunables().intradayMaxAgeMin : maxAgeMin;
  if (!Number.isFinite(at) || at > now.getTime() || now.getTime() - at > max * 60000) return null;
  const fam = familyOf(String(symbol || '').split(':')[0].toUpperCase());
  const key = fam ? fam.mini : String(symbol || '').split(':')[0].toUpperCase();
  const inst = doc.instruments && typeof doc.instruments === 'object' ? doc.instruments[key] : null;
  const ch = inst && inst.ivChange;
  if (!inst || !level(inst.atmIv30d) || !ch || !num(ch.sinceClose) || !num(inst.vannaHedge) || !num(inst.charmToClose)) return null;
  if ((given(inst.sameDayIv) && !level(inst.sameDayIv)) || (given(ch.last5m) && !num(ch.last5m)) || (given(ch.last15m) && !num(ch.last15m))) return null;
  const { intradayIvMax: ivMax, intradayFlowMax: flowMax } = tunables();
  if (inst.atmIv30d > ivMax || (given(inst.sameDayIv) && inst.sameDayIv > ivMax) || Math.abs(inst.vannaHedge) > flowMax || Math.abs(inst.charmToClose) > flowMax) return null;
  // Tied to the day line (its prior-close exposures): the dealers trade the opposite of their delta change, so the vanna hedge
  // has the sign of -vannaPer1vol x the change and the charm hedge the sign of -charmPerHour; a day line without them, or a
  // file that disagrees, prints nothing.
  if (!day || !num(day.vannaPer1vol) || !num(day.charmPerHour)) return null;
  if (!sameSign(inst.vannaHedge, -day.vannaPer1vol * ch.sinceClose) || !sameSign(inst.charmToClose, -day.charmPerHour)) return null;
  const pts = x => `${x > 0 ? '+' : ''}${x.toFixed(1)}`;
  const trade = (n, what) => (Math.round(n) === 0 ? `${what} 0 ${key} contracts` : `${what} dealers ${n > 0 ? 'buy' : 'sell'} about ${Math.abs(Math.round(n))} ${key} contracts`);
  const hhmm = new Intl.DateTimeFormat('en-US', { timeZone: MARKET_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
  const changes = [`${pts(ch.sinceClose)} since the prior close`, ...(given(ch.last5m) ? [`${pts(ch.last5m)} in 5 min`] : []), ...(given(ch.last15m) ? [`${pts(ch.last15m)} in 15 min`] : [])];
  const line = `Gamma intraday (code, at ${hhmm} ET): 30-day ATM IV ${inst.atmIv30d.toFixed(1)} (${changes.join('; ')})${given(inst.sameDayIv) ? `; same-day ATM IV ${inst.sameDayIv.toFixed(1)}` : ''}; `
    + `${trade(inst.vannaHedge, 'vanna (no direction shown, never the side): for that change')}; ${trade(inst.charmToClose, 'charm (no direction shown, never the side): by the close at an unchanged price')}.`;
  return { line };
}

/** The day file's instrument entry for the symbol at `now` (its exposures tie the intraday line), or null. */
function dayInst({ dir, symbol, now }) {
  const d = String(dir || '').trim();
  if (!d || !(now instanceof Date) || Number.isNaN(now.getTime())) return null;
  const doc = readDay(d, etDate(now));
  const fam = familyOf(String(symbol || '').split(':')[0].toUpperCase());
  const key = fam ? fam.mini : String(symbol || '').split(':')[0].toUpperCase();
  return doc && doc.instruments && typeof doc.instruments === 'object' ? doc.instruments[key] || null : null;
}

function gammaLines({ dir, symbols, now, cutoff, maxGap, maxAgeMin } = {}) {
  const list = [...new Set((symbols || []).map(String))];
  const got = list.map(symbol => {
    const intra = intradayFor({ dir, symbol, now, maxAgeMin, day: dayInst({ dir, symbol, now }) });
    const g = gammaFor({ dir, symbol, now, cutoff, maxGap, ivKnown: Boolean(intra) });
    // The intraday line only beside its day line (its vanna hedge is read against the day's exposure).
    return { symbol, g, text: g ? `${g.line}${intra ? ` ${intra.line}` : ''}` : null };
  }).filter(x => x.g);
  if (!got.length) return null;
  return got.map(x => (list.length > 1 ? `${x.symbol}: ${x.text}` : x.text)).join(' ');
}

module.exports = { gammaFor, gammaLines, intradayFor, wordFor, etDate, POINTER };
