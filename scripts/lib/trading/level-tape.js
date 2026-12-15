'use strict';

/**
 * The tape and the book at a level, as the broker describes them (docs/BROKER-MCP-INTERFACE.md, get_level_flow, an
 * optional tool). The broker computes every value and says what each key means (get_server_config.levelFields); the
 * harness picks the level, asks, passes the values through, prints them with the broker's words, and compares them with
 * an armed plan's thresholds (armed-entry.js flowHolds). It names no key and does no arithmetic on a value.
 *
 *   levelDocsOf(config)                     { docs, dropped }: the broker's valid words for its level keys (the barFields
 *                                           entry rules; a meaning over prompt.brokerFieldChars is left out), docs null
 *                                           when it gives none
 *   describedOf(docs)                       the Set of described keys (what a plan's flow condition may name)
 *   valuesOf(result, price, tick, { since, until, now })   { complete, values, note }: the described-or-not values of the entry for
 *                                           `price` (its levelPrice within half a tick) from a COMPLETE result for the window
 *                                           asked, ending at or before `until` (the decision bar's close) and the clock; values
 *                                           {} otherwise (an incomplete, malformed, other-window or late result: nothing is read)
 *   tapeLevels(marks, { price, tick, maxTicks, max })   the marks (the briefing's Level lines) within maxTicks of price, nearest first,
 *                                           one per price, at most max: [{ name, price, reachTicks }] (reachTicks: how near the
 *                                           window's bars came to it; null unknown). The briefing picks them (m3.tapeWindow.levels);
 *                                           the runner asks for exactly those
 *   tapeOf(result, levels, { tick, since, until, now, words })   one reply read for every level: { since, asOf, bandTicks, words,
 *                                           normal, levels: [{ ...level, complete, values, note, unprintable? }] } (`normal`:
 *                                           the reply's baseline as served, normalOf: { values } or { unknown }; null without values)
 *   tapeFailed(levels, why, { since, words })   a failed read: every level unknown with the reason (one line, capped)
 *   tapeLineFor(tape, { name, price }, { et })   that Level line's Tape line: the described values; "no trades near" when the
 *                                           window's bars never came within the server's band of it (bar highs and lows:
 *                                           price, no value read); "unknown (<why>)" for a failed, incomplete or empty
 *                                           read, and per value for a null or a described key not served; the window's end
 *                                           to the second when it is not on the minute; null when the tape has no entry for
 *                                           it (never silent on an asked level)
 *   tapeWordsLine(tape, { et })             the broker's words for its level keys (what a flow condition may name), once,
 *                                           whenever a Tape line prints, after the baseline the ratios are of (or unknown);
 *                                           null when none does
 *   tapeShown(tape)                         whether any Tape line prints (words and an asked level)
 *   readLevelDocs(home) / writeLevelDocs(home, docs) / clearLevelDocs(home)   the words the runner read, kept for the gateway (its arm reads
 *                                           the described keys from here; none: an arm naming a flow condition is refused)
 */

const fs = require('fs');
const path = require('path');
const { barFieldDocsOf, TEXT_MAX, MAX_BYTES } = require('./broker-fields');

const OWN = new Set(['price', 'levelPrice']);
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const finite = x => typeof x === 'number' && Number.isFinite(x);

function levelDocsOf(config) {
  return barFieldDocsOf(config, { key: 'levelFields', cap: Infinity });
}

const describedOf = docs => new Set(isObj(docs) ? Object.keys(docs) : []);

function valuesOf(result, price, tick, { since = null, until = null, now = null } = {}) {
  const none = note => ({ complete: false, values: {}, note });
  if (!isObj(result) || !Array.isArray(result.levels)) return none('no result');
  if (result.complete !== true) return none(typeof result.note === 'string' ? result.note : 'incomplete');
  // The window's times as served, read only with a zone (a zone-less time would be read as local time): else unreadable.
  if (!isoTime(result.since) || !isoTime(result.asOf)) return none(`a reply with an unreadable time (${oneLine(String(result.since))} to ${oneLine(String(result.asOf))})`);
  // The window asked for: a reply for another start, or one ending before it starts, is not this answer.
  const from = Date.parse(result.since);
  if (!(Date.parse(result.asOf) >= from) || (since !== null && from !== Date.parse(since))) return none(`a reply for another window (${result.since} to ${result.asOf})`);
  // A window ending after the harness's clock (a replay leaking past its clock, a server's clock ahead) is never read.
  if (now !== null && !(Date.parse(result.asOf) <= now.getTime())) return none(`a reply ending after the clock (${result.asOf})`);
  // Nor one ending after the decision bar's close (the window asked): its values would hold prints the bar never saw.
  if (until !== null && !(Date.parse(result.asOf) <= Date.parse(until))) return none(`a reply ending after the bar's close (${result.asOf})`);
  if (!finite(price) || !(tick > 0)) return none('no price or tick');
  const entry = result.levels.find(e => isObj(e) && finite(e.levelPrice) && Math.abs(e.levelPrice - price) < tick / 2);
  if (!entry) return none(`no entry for ${price}`);
  const values = {};
  const unprintable = [];
  // A string longer than a word's limit (prompt.brokerFieldChars) is never passed on: it could flood the prompt. It (or a
  // value of another shape) is named, so its line says unknown (not printable), never "not served".
  for (const [k, v] of Object.entries(entry)) {
    if (OWN.has(k)) continue;
    if (v === null || (typeof v === 'string' && v.length <= TEXT_MAX) || finite(v)) values[k] = v; else unprintable.push(k);
  }
  return { complete: true, values, note: null, ...(unprintable.length ? { unprintable } : {}) };
}

/** The marks (the briefing's Level lines: { name, price, reachTicks }) within `maxTicks` of price, nearest first, one per price, at most `max`. */
function tapeLevels(marks, { price, tick, maxTicks, max }) {
  if (!Array.isArray(marks) || !finite(price) || !(tick > 0)) return [];
  const near = marks.filter(s => isObj(s) && finite(s.price))
    .map(s => ({ d: Math.abs(s.price - price) / tick, name: typeof s.name === 'string' && s.name ? s.name : 'a level', price: s.price, reachTicks: finite(s.reachTicks) ? s.reachTicks : null }))
    .filter(l => l.d <= maxTicks).sort((a, b) => a.d - b.d);
  const out = [];
  for (const l of near) if (!out.some(o => Math.abs(o.price - l.price) < tick / 2)) out.push({ name: l.name, price: l.price, reachTicks: l.reachTicks });
  return out.slice(0, max);
}

/** The server's text, one line and capped (prompt.brokerFieldChars), never a flood into the prompt. */
const oneLine = why => String(why || 'unknown').replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX);

/**
 * The reply's baseline as served: { values: [[key, value], ...] } in the server's order, every key it serves (a number or a
 * one-line string as served; null unknown (null); another shape unknown (not printable)); `from`, the one key the harness
 * reads, kept only as a readable time (else unknown (unreadable time)). Or { unknown: why } for the whole: null, not an object,
 * or starting after the window's start. No key is named but `from`; none it does not serve is printed.
 */
function normalOf(result, since = null) {
  if (!isObj(result) || !Object.hasOwn(result, 'normal')) return { unknown: 'not served' };
  const n = result.normal;
  if (n === null) return { unknown: 'null' };
  if (!isObj(n)) return { unknown: 'not printable' };
  if (!Object.keys(n).length) return { unknown: 'empty' };
  // A key over the word limit is never printed: counted with the rest left out, never dropped silently.
  const tooLong = Object.keys(n).filter(k => k.length > TEXT_MAX).length;
  const from = isoTime(n.from) ? Date.parse(n.from) : NaN;
  if (since !== null && Number.isFinite(from) && from > Date.parse(since)) return { unknown: { startsAt: n.from } };
  const values = Object.entries(n).filter(([k]) => k.length <= TEXT_MAX).map(([k, v]) => [k, k === 'from'
    ? (isoTime(v) ? v : { unknown: v === null ? 'null' : 'unreadable time' })
    : v === null ? { unknown: 'null' } : finite(v) || (typeof v === 'string' && v.length <= TEXT_MAX) ? (typeof v === 'string' ? oneLine(v) : v) : { unknown: 'not printable' }]);
  return { values, ...(tooLong ? { tooLong } : {}) };
}

/** An ISO time string with its zone (`Z` or an explicit offset) that parses: the one form a served time is read in. */
function isoTime(v) { return typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)$/.test(v) && Number.isFinite(Date.parse(v)); }
// A served string or key as printed: quoted (JSON), so it can't read as the harness's own text (unknown (null)) or restructure
// the line; a plain word key prints bare.
const served = v => (typeof v === 'string' ? JSON.stringify(v) : String(v));
const keyText = k => (/^[A-Za-z0-9_.]+$/.test(k) ? k : JSON.stringify(k));

/** The tape of one get_level_flow reply for `levels`: each level's values (valuesOf) or its reason; `bandTicks` as the server echoes it. */
function tapeOf(result, levels, { tick, since = null, until = null, now = null, words = null } = {}) {
  const band = isObj(result) && finite(result.bandTicks) ? result.bandTicks : null;
  const read = levels.map(l => { const v = valuesOf(result, l.price, tick, { since, until, now }); return { ...l, complete: v.complete, values: v.values, note: v.note, ...(v.unprintable ? { unprintable: v.unprintable } : {}) }; });
  return {
    since: isObj(result) ? result.since : since, asOf: isObj(result) ? result.asOf : null, bandTicks: band, words,
    normal: read.some(e => e.complete) ? normalOf(result, since) : null,
    levels: read,
  };
}

/** A read that failed (lost, late, refused): every level asked is unknown, with the reason. */
function tapeFailed(levels, why, { since = null, words = null } = {}) {
  return { since, asOf: null, bandTicks: null, words, normal: null, levels: levels.map(l => ({ ...l, complete: false, values: {}, note: oneLine(why) })) };
}

// Never silent: a null value, or a described key the entry does not carry, is unknown with why.
const shown = (e, k) => ((e.unprintable || []).includes(k) ? 'unknown (not printable)' : !Object.hasOwn(e.values || {}, k) ? 'unknown (not served)' : e.values[k] === null ? 'unknown (null)' : served(e.values[k]));
const keysOf = tape => Object.keys(tape.words).filter(k => isObj(tape.words[k]) && typeof tape.words[k].meaning === 'string');
// The window's end as of which the values are: to the minute, or to the second when the server ended it off the minute
// (asOf is never later than 2 s before the server's now), so an earlier end never reads as the bar's close.
const asOfText = (asOf, et) => { const ms = Date.parse(asOf); const s = Number.isFinite(ms) ? new Date(ms).getUTCSeconds() : 0; return `${et(asOf)}${s ? `:${String(s).padStart(2, '0')}` : ''}`; };
const usable = tape => isObj(tape) && isObj(tape.words) && Array.isArray(tape.levels) && tape.levels.length > 0;
/** No trade near the level: the window's bars (their highs and lows are its trades) never came within the server's band. */
const untraded = (tape, e) => finite(tape.bandTicks) && finite(e.reachTicks) && e.reachTicks > tape.bandTicks;

/** The Tape line of the Level line `s` ({ name, price }): its values, no trades near it, or unknown with the reason; null when it has none. */
function tapeLineFor(tape, s, { et = x => x } = {}) {
  if (!usable(tape) || !isObj(s)) return null;
  const e = tape.levels.find(x => isObj(x) && x.name === s.name && x.price === s.price);
  if (!e) return null;
  const where = `${e.name} ${e.price}`;
  const keys = e.complete === true && Object.keys(e.values || {}).some(k => keysOf(tape).includes(k)) ? keysOf(tape) : [];
  if (e.complete !== true || !keys.length) return `- Tape at ${where}: unknown (${oneLine(e.complete === true ? 'no described value' : e.note)}).`;
  const span = `${et(tape.since)}-${asOfText(tape.asOf, et)} ET`;
  if (untraded(tape, e)) return `- Tape at ${where} (${span}): no trades near ${where} (no bar of the window came within the broker's band of ${tape.bandTicks} ticks of it; the closest was ${e.reachTicks} ticks away).`;
  return `- Tape at ${where} (the broker's values, ${span}): ${keys.map(k => `${k} ${shown(e, k)}`).join('; ')}.`;
}

/**
 * The broker's words for its level keys, once, whenever a Tape line prints (values, no trades near, or unknown): they are
 * the keys an armed plan's flow condition may name, so a cycle whose lines carry no values still has them. null: no line.
 */
function tapeWordsLine(tape, { et = x => x } = {}) {
  if (!usable(tape)) return null;
  const keys = keysOf(tape);
  if (!keys.length) return null;
  // The reply's baseline as served (the interface's keys, its values; the level keys' words say which one each ratio is over), or
  // unknown with why. Only with a read that gave values.
  const n = isObj(tape.normal) ? tape.normal : null;
  const val = (k, v) => (isObj(v) && v.unknown ? 'unknown (' + v.unknown + ')' : k === 'from' ? `${et(v)} ET` : served(v));
  // Whole entries within prompt.brokerFieldsBytes, the rest counted (a server's thousand keys never flood the line).
  const normalText = (values, tooLong = 0) => {
    const parts = values.map(([k, v]) => `${keyText(k)} ${val(k, v)}`);
    const more = j => parts.length - j + tooLong;
    let j = 0;
    while (j < parts.length && Buffer.byteLength(`${parts.slice(0, j + 1).join(', ')}${more(j + 1) ? `, +${more(j + 1)} more not shown` : ''}`) <= MAX_BYTES) j += 1;
    return `${parts.slice(0, j).join(', ')}${more(j) ? `${j ? ', ' : ''}+${more(j)} more not shown` : ''}`;
  };
  const normal = !n || !tape.levels.some(e => e.complete === true) ? ''
    : n.values ? `; its normal: ${normalText(n.values, n.tooLong || 0)}`
      : isObj(n.unknown) ? `; its normal: unknown (it starts ${et(n.unknown.startsAt)} ET, after the window's start)`
        : `; its normal: unknown (${n.unknown})`;
  return `- Tape words (the broker's${normal}): ${keys.map(k => `${k}: ${tape.words[k].meaning}`).join(' | ')}`;
}

/** Whether the briefing prints a Tape line (values, no trades near, or unknown). */
const tapeShown = tape => usable(tape);

const docsFile = home => path.join(home, 'broker-level-fields.json');

function writeLevelDocs(home, docs) {
  const file = docsFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ docs: docs || null })}\n`);
  fs.renameSync(tmp, file);
}

/** Keep the words the runner read for the gateway, or remove any earlier copy when the server gives none. */
function keepLevelDocs(home, docs, log = () => {}) {
  if (!docs) return clearLevelDocs(home);
  try { writeLevelDocs(home, docs); } catch (err) { log(`broker level words not kept for the gateway (${err.message}): an arm naming a flow condition is refused`, 'error'); }
  return undefined;
}

/** Remove the kept words (a server that gives none); never throws. */
function clearLevelDocs(home) {
  try { fs.unlinkSync(docsFile(home)); } catch (_err) { /* none kept */ }
}

function readLevelDocs(home) {
  try {
    const d = JSON.parse(fs.readFileSync(docsFile(home), 'utf8')).docs;
    return isObj(d) ? levelDocsOf({ levelFields: d }).docs : null;
  } catch (_err) {
    return null;
  }
}

module.exports = { levelDocsOf, describedOf, valuesOf, tapeLevels, tapeOf, tapeFailed, tapeLineFor, tapeWordsLine, tapeShown, readLevelDocs, writeLevelDocs, clearLevelDocs, keepLevelDocs };
