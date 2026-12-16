'use strict';

/**
 * The broker's own bar fields as a briefing fact. A broker may add fields to its bars beyond t, o, h, l, c and v
 * (docs/BROKER-MCP-INTERFACE.md, get_bars); the harness passes them through untouched and gives them no meaning: what
 * a field means is the broker's, stated by the document that reads it. The briefing keeps the last few completed
 * bars' fields as they were served, so a role can read them across bars without the bars file.
 *
 *   brokerFieldsAt(bars, i, { last, maxBytes })   { paths, bars: [{ t, fields }] } for the `last` bars ending at bar i
 *                                                  (oldest first; reads bars 0..i only), or null when none of them
 *                                                  carries a field of its own. `paths`: every dotted path to a value
 *                                                  (not an object) on those bars, sorted. A bar whose fields take more
 *                                                  than `maxBytes` of JSON keeps only their size (`omitted`), so a
 *                                                  broker's large field never floods the briefing.
 *   fieldPathsOf(obj)                              the dotted paths to the values in an object, sorted
 *   barFieldDocsOf(config, { key })                { docs, dropped }: the server's own words for its bar fields (get_server_config
 *                                                  barFields, docs/BROKER-MCP-INTERFACE.md), the valid entries, at most
 *                                                  brokerFieldsShown, each meaning at most brokerFieldChars; `dropped` says why
 *                                                  any was left out; docs null when the server gives none. Never invented.
 *   describedAt(bars, i, docs, { maxBytes })       the server's described fields' VALUES on one bar (a level state's probe
 *                                                  bar), as the server says to show them, no meaning (the main line says
 *                                                  those once): "a.b 0.5; c.d per e.f 0.012", whole fields within
 *                                                  maxBytes, the rest counted; null when the bar has none of them
 *   brokerFieldWordsText(f)                        the words legend (described fields only), the line after the values line
 *   brokerFieldsText(f, max, { et, minutes })      the summary's line: each path with its value on each bar, oldest
 *                                                  first ("a.b 0.5/unknown (null)/0.3"), the bars named by their times
 *                                                  (as of the last one's close), at most `max` bytes (the rest counted);
 *                                                  null without fields
 *
 * Never silent: a described value that is null, not served on its bar, or has no divisor is `unknown (<why>)` (an
 * `{ unknown }` value, shownValue), never left out; a described field the cap or the character limit left out
 * (barFieldDocsOf's `dropped`) and the served fields without the server's words are named or counted on the line.
 */

// A bar's own keys (and their long names, indicators.js BAR_KEYS), and `ms`, the time stamp the harness's bar loaders
// add (backtest/data.js): never the broker's.
const OWN = new Set(['t', 'o', 'h', 'l', 'c', 'v', 'time', 'open', 'high', 'low', 'close', 'volume', 'ms']);
const BF = require('../tunables').runner().prompt; // config/runner.json prompt
const TEXT_MAX = BF.brokerFieldChars;
const valueAt = (obj, p) => p.split('.').reduce((o, k) => (o && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined), obj);
const LAST = BF.brokerFieldsKept;
const MAX_BYTES = BF.brokerFieldsBytes;

const SHOWN = BF.brokerFieldsShown;
const { barFieldProblems } = require('../broker/interface');

const isObject = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

function fieldPathsOf(obj, prefix = '') {
  const out = [];
  for (const [k, v] of Object.entries(isObject(obj) ? obj : {})) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (isObject(v)) out.push(...fieldPathsOf(v, p)); else out.push(p);
  }
  return out.sort();
}

/** A bar's own fields (the broker's), as served: a copy, or null when it has none. */
function fieldsOf(bar) {
  const own = Object.entries(bar || {}).filter(([k]) => !OWN.has(k));
  const copy = own.length ? JSON.parse(JSON.stringify(Object.fromEntries(own))) : null;
  return copy && Object.keys(copy).length ? copy : null; // a key whose value JSON drops (undefined) is no field
}

function barFieldDocsOf(config, { cap = SHOWN, chars = TEXT_MAX, key = 'barFields' } = {}) {
  const given = config && typeof config === 'object' ? config[key] : undefined;
  if (given === undefined || given === null) return { docs: null, dropped: [] };
  if (!isObject(given)) return { docs: null, dropped: barFieldProblems(given) };
  const dropped = [];
  const docs = {};
  for (const [path, e] of Object.entries(given)) {
    const bad = barFieldProblems({ [path]: e })[0];
    if (bad) dropped.push(bad);
    else if (e.meaning.length > chars) dropped.push(`${path}: meaning is over ${chars} characters`);
    else if (Object.keys(docs).length >= cap) dropped.push(`${path}: over the ${cap} fields printed`);
    else docs[path] = { meaning: e.meaning, ...(e.per !== undefined ? { per: e.per } : {}), ...(e.digits !== undefined ? { digits: Number(e.digits) } : {}) };
  }
  return { docs: Object.keys(docs).length ? docs : null, dropped };
}

/** A value the harness cannot show, with why: shown as `unknown (<why>)` (shownValue), never left out. */
/**
 * The harness's own unknown: a class instance, made only here. Written to the briefing file it is tagged (`by: 'harness'`,
 * toJSON) and read back by that tag. It can't be forged by a server: every SERVED object is neutralised at intake (presented,
 * the no-words line's raw values) into unknown (not printable), so no served value ever stands where a marker does, and a
 * plain served `{ unknown }` is never one.
 */
class Unknown {
  constructor(why) { this.unknown = why; }
  toJSON() { return { unknown: this.unknown, by: 'harness' }; }
}
const unknown = why => new Unknown(why);
const isUnknown = v => v instanceof Unknown || (isObject(v) && v.by === 'harness' && typeof v.unknown === 'string' && Object.keys(v).every(k => k === 'unknown' || k === 'by'));

/**
 * One value as the server's entry says to show it: divided by its `per` on the same bar (a ratio of two values the server
 * gave; unknown when either is missing, the divisor is not above 0, or the ratio is not finite) and rounded to its `digits`.
 * Presentation only: the harness knows neither field's meaning. A value that is not a number is shown as served; a null
 * one is unknown (the server's words say when it is null), a missing one unknown (not served).
 */
function presented(raw, entry, bar) {
  if (raw === undefined) return unknown('not served');
  if (raw === null) return unknown('null');
  if (raw && typeof raw === 'object') return unknown('not printable'); // a served object: never shown, never a marker
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return raw;
  let x = raw;
  if (entry.per !== undefined) {
    const d = valueAt(bar, entry.per);
    if (typeof d !== 'number' || !(d > 0) || !Number.isFinite(d)) return unknown(`no ${entry.per} to divide by`);
    x = raw / d;
    if (!Number.isFinite(x)) return unknown('not finite');
  }
  return entry.digits === undefined ? x : Number(x.toFixed(entry.digits));
}

function brokerFieldsAt(bars, i, { last = LAST, maxBytes = MAX_BYTES, docs = null, leftOut = [] } = {}) {
  if (!(i >= 0 && i < bars.length)) return null;
  const window = bars.slice(Math.max(0, i - last + 1), i + 1);
  const fields = window.map(fieldsOf);
  const dropped = (Array.isArray(leftOut) ? leftOut : []).filter(x => typeof x === 'string');
  // No fields on these bars: nothing to say, unless the server described fields (each is then unknown, never a vanished line)
  // or left some out (named).
  if (!fields.some(Boolean) && !docs && !dropped.length) return null;
  const paths = new Set();
  const out = window.map((b, k) => {
    const f = fields[k];
    if (!f) return { t: b.t, fields: null };
    const bytes = Buffer.byteLength(JSON.stringify(f));
    if (bytes > maxBytes) return { t: b.t, omitted: `${bytes} bytes of fields, over ${maxBytes}` };
    for (const p of fieldPathsOf(f)) paths.add(p);
    return { t: b.t, fields: f };
  });
  const result = { paths: [...paths].sort(), bars: out, ...(dropped.length ? { leftOut: dropped } : {}) };
  // The server's own words for the fields it described, each with its values as it says to show them (barFieldDocsOf); a
  // described field these bars do not carry is shown unknown (not served), never left out.
  const described = docs ? Object.entries(docs) : [];
  const valueOn = (k, path, e, b) => (!fields[k] ? unknown('no fields on this bar') : out[k].omitted ? unknown(out[k].omitted) : presented(valueAt(fields[k], path), e, b));
  if (described.length) {
    result.shown = described.map(([path, e]) => ({ path, ...(e.per !== undefined ? { per: e.per } : {}), meaning: e.meaning, values: window.map((b, k) => valueOn(k, path, e, b)) }));
    // What the line leaves out, said on it: the served fields without words, and the described ones the cap or the limit dropped.
    result.undescribed = result.paths.filter(p => !Object.hasOwn(docs, p)).length;
  }
  return result;
}
const shown = v => (v === undefined || v === null ? 'unknown' : isUnknown(v) ? `unknown (${v.unknown})` : typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v));
const whyOf = v => (isUnknown(v) ? v.unknown : v === undefined || v === null ? 'none' : null);
/**
 * A field's values across points, compact, and a reason never right after a real value: unknown on every point for one
 * reason, said once (`unknown (null)`); one reason over several points, said once BEFORE the points
 * (`[unknown = null]: unknown/unknown/3392`) unless the reason on each unknown point is shorter (`5/unknown (null)/8`);
 * several reasons, each unknown point its own. `label(k)` prefixes point k (a time on the session path).
 */
function seriesText(values, { join = '/', label = () => '' } = {}) {
  const whys = values.map(whyOf);
  const reasons = [...new Set(whys.filter(w => w !== null))];
  if (values.length && whys.every(w => w !== null) && reasons.length === 1) return `unknown (${reasons[0]})`;
  const inline = values.map((v, k) => `${label(k)}${whys[k] !== null ? `unknown (${whys[k]})` : shown(v)}`).join(join);
  if (reasons.length !== 1) return inline;
  const noted = `[unknown = ${reasons[0]}]: ${values.map((v, k) => `${label(k)}${whys[k] !== null ? 'unknown' : shown(v)}`).join(join)}`;
  return Buffer.byteLength(inline) <= Buffer.byteLength(noted) ? inline : noted;
}
/** Named leftovers: their count, then names within `max` bytes, the rest counted. */
function namedList(items, max = TEXT_MAX) {
  const names = [];
  for (const x of items) { if (Buffer.byteLength([...names, x].join('; ')) > max) break; names.push(x); }
  if (!names.length) return `not shown (${items.length})`; // no name fits: the count alone, never an empty list
  return `not shown (${items.length}): ${names.join('; ')}${items.length > names.length ? `; +${items.length - names.length} more` : ''}`;
}
// A described field's label as both lines print it: its path, and the divisor the server named.
const labelOf = s => `${s.path}${s.per !== undefined ? ` per ${s.per}` : ''}`;

/**
 * The server's described fields on ONE bar, values only, for the line that names that bar (a level's state: its probe bar).
 * The same presentation as the main line's (brokerFieldsAt on that bar alone); the meanings stay on the main line, said once.
 * Whole fields in the server's order within `maxBytes`, the rest counted; null when the bar carries none of them. Reads bar
 * `i` only; nothing is computed from a field or named here.
 */
function describedAt(bars, i, docs, { maxBytes = MAX_BYTES } = {}) {
  const pairs = describedPairsAt(bars, i, docs);
  // A bar without fields of its own while the server describes some: said, never nothing.
  if (!pairs) return docs && Object.keys(docs).length && i >= 0 && i < bars.length && !fieldsOf(bars[i]) ? 'unknown (no fields on this bar)' : null;
  // Every field unknown for one reason (a bar without fields): said once.
  const whys = new Set(pairs.map(x => whyOf(x.value)));
  if (pairs.length > 1 && whys.size === 1 && !whys.has(null)) return `unknown (${[...whys][0]})`;
  // The paths' shared first segment said once (`a.{b 1; c 2}` for a.b and a.c): the same labels in fewer bytes, so more of
  // the bar's values fit the line's budget. Presentation only: no path is named here.
  const heads = new Set(pairs.map(x => x.path.split('.')[0]));
  const head = pairs.length > 1 && heads.size === 1 && pairs.every(x => x.path.includes('.')) ? `${[...heads][0]}.` : '';
  // The fields unknown for one reason are grouped once at the end (`unknown (null): a, b`), so an incomplete bar keeps every
  // field on the line instead of the reason pushing fields off.
  const known = pairs.filter(x => whyOf(x.value) === null);
  const byWhy = new Map();
  for (const x of pairs.filter(y => whyOf(y.value) !== null)) byWhy.set(whyOf(x.value), [...(byWhy.get(whyOf(x.value)) || []), x.label.slice(head.length)]);
  // Each part with the fields it holds (a reason group holds several), so a cut counts and names fields, never groups.
  const parts = pairs.length === 1 ? [{ text: `${pairs[0].label} ${shown(pairs[0].value)}`, fields: [pairs[0].label] }]
    : [...known.map(x => ({ text: `${x.label.slice(head.length)} ${shown(x.value)}`, fields: [x.label.slice(head.length)] })), ...[...byWhy].map(([why, labels]) => ({ text: `unknown (${why}): ${labels.join(', ')}`, fields: labels }))];
  const wrap = body => (head ? `${head}{${body}}` : body);
  const fit = t => Buffer.byteLength(wrap(t)) <= maxBytes;
  let k = 0;
  while (k < parts.length && fit(parts.slice(0, k + 1).map(p => p.text).join('; '))) k += 1;
  if (!k) return null;
  if (k === parts.length) return wrap(parts.map(p => p.text).join('; '));
  // The values that fit come first; the hidden fields are named when the names fit too, else counted.
  const hidden = parts.slice(k).flatMap(p => p.fields);
  const kept = parts.slice(0, k).map(p => p.text).join('; ');
  const named = `${kept}; not shown (${hidden.length}): ${hidden.join(', ')}`;
  return wrap(fit(named) ? named : `${kept}; +${hidden.length} more not shown`);
}

/** The described fields on ONE bar as [{ path, label, value }] in the server's order (value as the server says to show it), or null when the bar has none. */
function describedPairsAt(bars, i, docs) {
  if (!(i >= 0 && i < bars.length) || !fieldsOf(bars[i])) return null; // a bar without fields of its own: none (the swings skip it)
  const f = docs ? brokerFieldsAt(bars, i, { last: 1, docs }) : null;
  if (!f || !Array.isArray(f.shown) || !f.shown.length) return null;
  return f.shown.map(s => ({ path: s.path, label: labelOf(s), value: s.values[0] }));
}

/** The words legend that goes with the values line: each described field's label and the server's own words, said once. Null without described fields. */
function brokerFieldWordsText(f) {
  if (!f || !Array.isArray(f.shown) || !f.shown.length) return null;
  return `- The broker's words for those fields: ${f.shown.map(s => `${labelOf(s)} (${s.meaning})`).join('; ')}.`;
}

/** The bars the line reads, by their open times, and the last one's close: what its values are as of. */
function barsOf(f, { et = null, minutes = null } = {}) {
  if (typeof et !== 'function' || !f.bars.every(b => Number.isFinite(Date.parse(b.t)))) return `last ${f.bars.length} bars, oldest first`;
  const close = minutes > 0 ? `, the last closing ${et(new Date(Date.parse(f.bars[f.bars.length - 1].t) + minutes * 60000).toISOString())} ET` : '';
  return `the bars opening ${f.bars.map(b => et(b.t)).join('/')} ET, oldest first${close}`;
}

function brokerFieldsText(f, max = TEXT_MAX, at = {}) {
  if (!f || (!f.paths.length && !(Array.isArray(f.shown) && f.shown.length) && !(f.leftOut || []).length)) return null;
  // The server described fields: those, each with its own words, as the server's text, never ours (BROKER-MCP-INTERFACE.md).
  if (Array.isArray(f.shown) && f.shown.length) {
    const head = `- Broker bar fields as the broker describes them (${barsOf(f, at)}; the words are on the next line): `;
    const parts = f.shown.map(s => ({ path: s.path, text: `${labelOf(s)} ${seriesText(s.values)}` }));
    // Every field unknown for one reason (no fields on these bars): said once for the line.
    const one = parts.every(p => /^\S+(?: per \S+)? unknown \(([^)]*)\)$/.test(p.text)) ? new Set(f.shown.map(s => seriesText(s.values))) : null;
    if (one && one.size === 1) return `${head}all ${parts.length} described fields ${[...one][0]}${(f.leftOut || []).length ? `; ${namedList(f.leftOut)}` : ''}.`;
    // Whole fields within prompt.brokerFieldsBytes of values; a field past it is named with the left-out entries.
    let k = 0;
    while (k < parts.length && Buffer.byteLength(parts.slice(0, k + 1).map(p => p.text).join('; ')) <= MAX_BYTES) k += 1;
    const cut = parts.slice(k).map(p => `${p.path}: over the line's ${MAX_BYTES} bytes`);
    const rest = [
      ...(f.undescribed ? [`+${f.undescribed} served field${f.undescribed === 1 ? '' : 's'} without the broker's words, not shown`] : []),
      ...(cut.length || (f.leftOut || []).length ? [namedList([...cut, ...(f.leftOut || [])])] : []),
    ];
    return `${head}${[...parts.slice(0, k).map(p => p.text), ...rest].join('; ')}.`;
  }
  const head = `- Broker bar fields (${barsOf(f, at)}): `;
  const left = f.leftOut || [];
  if (!f.paths.length) return `${head}none on these bars; ${namedList(left)}.`;
  // A served value as the line shows it: never a served object (unknown (not printable)), never a marker it did not make.
  const raw = (b, p) => { if (!b.fields) return unknown(b.omitted || 'no fields on this bar'); const v = valueAt(b.fields, p); return v === undefined ? unknown('not served') : v === null ? unknown('null') : v && typeof v === 'object' ? unknown('not printable') : v; };
  const parts = f.paths.map(p => `${p} ${seriesText(f.bars.map(b => raw(b, p)))}`);
  // The values first, within `max` less the left-out count; the left-out names take only what is left, then a count.
  const count = left.length ? `; not shown (${left.length})` : '';
  let k = parts.length;
  const valuesText = j => `${head}${parts.slice(0, j).join('; ')}${j < parts.length ? `; +${parts.length - j} more` : ''}`;
  while (k > 0 && Buffer.byteLength(`${valuesText(k)}${count}.`) > max) k -= 1;
  if (!k) return `${head}${f.paths.length} field${f.paths.length === 1 ? '' : 's'}, too long for this line; not shown${left.length ? `; ${namedList(left, max - Buffer.byteLength(head))}` : ''}.`;
  if (!left.length) return `${valuesText(k)}.`;
  const room = Math.max(0, max - Buffer.byteLength(`${valuesText(k)}; `) - 1);
  return `${valuesText(k)}; ${namedList(left, room)}.`;
}

module.exports = { brokerFieldWordsText, describedAt, describedPairsAt, shownValue: shown, seriesText, unknownOf: unknown, isUnknown, Unknown, barFieldDocsOf, LAST, MAX_BYTES, TEXT_MAX, fieldPathsOf, brokerFieldsAt, brokerFieldsText };
