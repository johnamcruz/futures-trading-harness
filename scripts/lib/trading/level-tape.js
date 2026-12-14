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
 *   valuesOf(result, price, tick, { since, now })   { complete, values, note }: the described-or-not values of the entry for
 *                                           `price` (its levelPrice within half a tick) from a COMPLETE result; values {}
 *                                           otherwise (an incomplete, malformed or missing result: nothing is read)
 *   tapeLevel(briefing, { tick, maxTicks }) the level price is at or approaching: the nearest of the briefing's levels at
 *                                           price and the nearest above and below, within maxTicks; { name, price } or null
 *   tapeLines(tape, { et })                 the briefing's lines: the values of the described keys (tape.words, the docs
 *                                           kept with it), then their words;
 *                                           [] for no tape, an incomplete one, or no words (a missing source prints nothing)
 *   readLevelDocs(home) / writeLevelDocs(home, docs) / clearLevelDocs(home)   the words the runner read, kept for the gateway (its arm reads
 *                                           the described keys from here; none: an arm naming a flow condition is refused)
 */

const fs = require('fs');
const path = require('path');
const { barFieldDocsOf, TEXT_MAX } = require('./broker-fields');

const OWN = new Set(['price', 'levelPrice']);
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const finite = x => typeof x === 'number' && Number.isFinite(x);

function levelDocsOf(config) {
  return barFieldDocsOf(config, { key: 'levelFields', cap: Infinity });
}

const describedOf = docs => new Set(isObj(docs) ? Object.keys(docs) : []);

function valuesOf(result, price, tick, { since = null, now = null } = {}) {
  const none = note => ({ complete: false, values: {}, note });
  if (!isObj(result) || !Array.isArray(result.levels)) return none('no result');
  if (result.complete !== true) return none(typeof result.note === 'string' ? result.note : 'incomplete');
  // The window asked for: a reply for another start, or one ending before it starts, is not this answer.
  const from = Date.parse(result.since);
  if (!(Date.parse(result.asOf) >= from) || (since !== null && from !== Date.parse(since))) return none(`a reply for another window (${result.since} to ${result.asOf})`);
  // A window ending after the harness's clock (a replay leaking past its clock, a server's clock ahead) is never read.
  if (now !== null && !(Date.parse(result.asOf) <= now.getTime())) return none(`a reply ending after the clock (${result.asOf})`);
  if (!finite(price) || !(tick > 0)) return none('no price or tick');
  const entry = result.levels.find(e => isObj(e) && finite(e.levelPrice) && Math.abs(e.levelPrice - price) < tick / 2);
  if (!entry) return none(`no entry for ${price}`);
  const values = {};
  // A string longer than a word's limit (prompt.brokerFieldChars) is never passed on: it could flood the prompt.
  for (const [k, v] of Object.entries(entry)) if (!OWN.has(k) && (v === null || (typeof v === 'string' && v.length <= TEXT_MAX) || finite(v))) values[k] = v;
  return { complete: true, values, note: null };
}

function tapeLevel(briefing, { tick, maxTicks }) {
  const m3 = briefing && briefing.sections && briefing.sections.m3 && briefing.sections.m3.data;
  const price = briefing && briefing.price;
  if (!m3 || !finite(price) || !(tick > 0)) return null;
  const room = m3.nearestLiquidity || {};
  const pool = [...(room.at || []), ...(room.above || []).slice(0, 1), ...(room.below || []).slice(0, 1)].filter(l => isObj(l) && finite(Number(l.price)));
  let best = null;
  for (const l of pool) {
    const d = Math.abs(Number(l.price) - price) / tick;
    if (d <= maxTicks && (!best || d < best.d)) best = { d, name: typeof l.name === 'string' && l.name ? l.name : 'a level', price: Number(l.price) };
  }
  return best ? { name: best.name, price: best.price } : null;
}

const shown = v => (v === null ? 'null' : String(v));

function tapeLines(tape, { et = x => x } = {}) {
  const docs = isObj(tape) ? tape.words : null;
  if (!isObj(tape) || tape.complete !== true || !isObj(tape.values) || !isObj(docs) || !isObj(tape.level)) return [];
  const keys = Object.keys(docs).filter(k => Object.hasOwn(tape.values, k));
  if (!keys.length) return [];
  const where = `${tape.level.name} ${tape.level.price}`;
  return [
    `- Tape at ${where} (the broker's values, ${et(tape.since)}-${et(tape.asOf)} ET): ${keys.map(k => `${k} ${shown(tape.values[k])}`).join('; ')}.`,
    `- Tape words (the broker's): ${keys.map(k => `${k}: ${docs[k].meaning}`).join(' | ')}`,
  ];
}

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

module.exports = { levelDocsOf, describedOf, valuesOf, tapeLevel, tapeLines, readLevelDocs, writeLevelDocs, clearLevelDocs, keepLevelDocs };
