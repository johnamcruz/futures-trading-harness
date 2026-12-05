'use strict';

/**
 * What a trading run's agents see of the broker server's journal and its own words about it: the gateway's view
 * (scripts/mcp-gateway.js) and the reconcile tool's, in autonomous runs only (FTH_AUTONOMOUS=1, never the runner's own
 * gateway, FTH_RUNNER_GATEWAY, which childEnv removes from every run).
 *
 * Reviewer prose never reaches a head or a role as advice (docs/TRAINING.md, "Reviewer prose and the learning loop"): a
 * review's remark, a lesson's text and a note can say anything, and no text filter holds. The harness's own surfaces show
 * tags and counts from the closed vocabulary (lesson-advice.js); this is the same view for the raw `journal_read` the broker
 * server offers. The view is an ALLOW-LIST by kind (the kind written exactly, nothing else):
 *
 *   - order_placed, order_blocked, order_sent: written by the server (broker/interface.js JOURNAL.serverWritten), raw.
 *   - plan, entry, exit, note: raw only when written in the CURRENT trading day (the trader's own plan of today is its own
 *     text); an earlier day's is rebuilt as tags (the reviewer writes at the end of the day, so its notes are yesterday's to
 *     the next head). Nothing in the journal says who wrote an entry, and the server journals a free `reason` as a note.
 *   - every other kind (review, lesson, a kind in other case or with odd characters, none): rebuilt from its time, contract
 *     and order id (lesson-advice.js entryFacts) and its closed-vocabulary tags: text, data and every other field are gone.
 *     A lesson the vocabulary drops (leftOutReason) is not shown and is counted, as every other surface counts it.
 *   - no clock for the day (not readable): no entry is "today's".
 *   - a reply that cannot be read as entries fails closed: an error saying it shows none, never the raw text.
 *   - the server's own words that tell the agent to start with raw lessons and reviews (its instructions, the journal_read
 *     description, its session prompt, its guide) are rewritten, by pattern: text no pattern knows is left as it is.
 *
 *   viewEntries(entries, vocab, { today })      { entries, leftOut } the view of a list of journal entries
 *   viewJournalReply(result, vocab, { today })  a tools/call result for journal_read, as the view; fail closed
 *   rewriteText(s), rewriteStrings(v)           the server's sentences about reading lessons and reviews, as the harness says them
 *   createServerView({ env, now, ready })       { enabled, noteRequest(line), line(line), forward(line, write) } the gateway's hooks
 */

const TAGGED = new Set(['review', 'lesson', 'plan', 'entry', 'exit', 'note']);
const DAYS = new Set(['plan', 'entry', 'exit', 'note']);
const JOURNAL_READ = /(?:^|__)journal_read$/;
// The methods whose replies carry the server's own words.
const WORDS = new Set(['initialize', 'tools/list', 'prompts/list', 'prompts/get', 'resources/list', 'resources/read']);

const NOTE = 'In a trading run journal_read shows reviews and lessons as tags and counts, never their words; the harness lessons tool shows the lessons that count.';
const FAILED = 'journal_read: the harness could not read this reply as journal entries, so it shows none (in a trading run reviews and lessons show tags and counts only).';

// The server's sentences (both broker servers' instructions, journal_read description, session prompt and guide), by pattern.
const REWRITES = Object.freeze([
  [/Start each session with journal_read\(\{kind:"lesson"\}\) and recent reviews so you do not repeat mistakes\./g, NOTE],
  [/journal_read \(your past lessons\)/g, 'journal_read (orders and plans; reviews and lessons as tags only)'],
  [/journal_read lessons and recent reviews;/g, 'journal_read (reviews and lessons show tags only);'],
  [/journal_read \{kind:"lesson"\} → your standing rules\. Also read the last few "review" entries\./g, `${NOTE}`],
]);

/** A server sentence about reading raw lessons and reviews as the harness says it; any other text is returned as it is. */
function rewriteText(s) {
  return typeof s === 'string' ? REWRITES.reduce((t, [re, to]) => t.replace(re, to), s) : s;
}

/** Every string in a reply, rewritten (a copy; the reply's shape is kept). */
function rewriteStrings(v) {
  if (typeof v === 'string') return rewriteText(v);
  if (Array.isArray(v)) return v.map(rewriteStrings);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, rewriteStrings(x)]));
  return v;
}

/** The kinds the server writes itself and no agent can (the interface's server-written kinds an agent does not write too), raw. */
const serverKinds = () => {
  const j = require('../broker/interface').JOURNAL;
  return new Set([...Object.keys(j.serverWritten).filter(k => !j.agentWritten.includes(k)), 'order_sent']);
};
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const dayOf = ts => {
  const t = typeof ts === 'string' ? Date.parse(ts) : NaN;
  return Number.isFinite(t) ? require('./clock').tradingDayKey(new Date(t)) : null;
};
// A kind with its case, spaces and zero-width marks removed: only to find a lesson that is written oddly (it is still not raw).
const looseKind = k => String(k).toLowerCase().replace(/[^a-z_]/g, '');

/**
 * The view of a list of journal entries: { entries, leftOut } (leftOut: the lessons the vocabulary drops, counted).
 * `today`: the current trading day's key (clock.js tradingDayKey), or null when it is not known.
 */
function viewEntries(entries, vocab = require('./lesson-advice'), { today = null } = {}) {
  const server = serverKinds();
  let leftOut = 0;
  const out = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!isObj(e)) continue; // not an entry: not shown
    const kind = typeof e.kind === 'string' ? e.kind : null;
    if (kind !== null && server.has(kind)) { out.push(e); continue; }
    if (kind !== null && DAYS.has(kind) && today !== null && dayOf(e.ts) === today) { out.push(e); continue; }
    if (looseKind(e.kind) === 'lesson' && vocab.leftOutReason(e) !== null) { leftOut += 1; continue; }
    const tags = (Array.isArray(e.tags) ? e.tags : []).map(String).filter(t => /^paper$/i.test(t) || vocab.isAllowedLessonTag(t));
    out.push({ kind: kind !== null && TAGGED.has(kind) ? kind : 'other', ...vocab.entryFacts(e), tags });
  }
  return { entries: out, leftOut };
}

const failure = () => ({ content: [{ type: 'text', text: FAILED }], isError: true });

/**
 * A tools/call result for journal_read as the view: only { content, isError? }, every text block read as entries and
 * rebuilt; unreadable: an error. A server's own error keeps its text blocks only, cut short.
 */
function viewJournalReply(result, vocab = null, opts = {}) {
  try {
    if (!isObj(result) || !Array.isArray(result.content)) return failure();
    if (result.isError === true) {
      return { content: result.content.filter(b => isObj(b) && b.type === 'text' && typeof b.text === 'string').map(b => ({ type: 'text', text: b.text.replace(/^([\s\S]{0,500})[\s\S]*$/, '$1') })), isError: true };
    }
    const v = vocab || require('./lesson-advice');
    const content = result.content.map(block => {
      if (!isObj(block) || block.type !== 'text') throw new Error('a block that is not text');
      const parsed = JSON.parse(block.text);
      const list = Array.isArray(parsed) ? parsed : isObj(parsed) && Array.isArray(parsed.entries) ? parsed.entries : null;
      if (!list) throw new Error('not a list of entries');
      const w = viewEntries(list, v, opts);
      const shown = w.leftOut ? [...w.entries, { kind: 'lessons-left-out', count: w.leftOut, why: 'their tags are outside the closed vocabulary or name no read, decision or mistake' }] : w.entries;
      return { type: 'text', text: JSON.stringify(Array.isArray(parsed) ? shown : { entries: shown }, null, 2) };
    });
    return { content };
  } catch (_err) {
    return failure();
  }
}

/** Whether this process filters: a trading run (FTH_AUTONOMOUS=1), never the runner's own gateway (FTH_RUNNER_GATEWAY). */
const filters = env => Boolean(env) && String(env.FTH_AUTONOMOUS || '') === '1' && String(env.FTH_RUNNER_GATEWAY || '').trim() !== '1';

/** The current trading day's key from `now` (a function returning a Date), or null when it cannot be told. */
function todayOf(now) {
  try {
    const d = typeof now === 'function' ? now() : null;
    return d instanceof Date && Number.isFinite(d.getTime()) ? require('./clock').tradingDayKey(d) : null;
  } catch (_err) {
    return null;
  }
}

// What replaces a line the view could not build (never the raw reply): a bare error with no id to answer.
const FAILED_LINE = `{"jsonrpc":"2.0","id":null,"error":{"code":-32603,"message":${JSON.stringify(FAILED)}}}`;

/**
 * The gateway's hooks, on the messages that come FROM the server only. noteRequest(line): a client line on its way to the
 * server (remembers the requests whose replies are changed). line(line): a server line as the view makes it (the same line
 * when nothing changes; a promise of it for a journal_read reply while the clock is being read). forward(line, write):
 * line() written in order. A message with a `method` (the server's own request) is never a reply. Never throws.
 */
function createServerView({ env = process.env, vocab = null, now = null, ready = null } = {}) {
  const enabled = filters(env);
  const pending = new Map(); // request id -> 'journal_read' | 'words'
  let tail = null; // the write of the last line still waiting for the clock: later lines wait behind it
  const note = m => {
    if (!isObj(m) || m.id === undefined || m.id === null || m.method === undefined || (typeof m.id === 'string' && m.id.startsWith('fth-gw-'))) return;
    if (m.method === 'tools/call' && JOURNAL_READ.test(String((m.params && m.params.name) || ''))) pending.set(m.id, 'journal_read');
    else if (WORDS.has(m.method)) pending.set(m.id, 'words');
  };
  const reply = m => (isObj(m) && m.method === undefined && m.id !== undefined && m.id !== null && (m.result !== undefined || m.error !== undefined) && pending.has(m.id) ? pending.get(m.id) : null);
  const finish = (m, what, today) => {
    if (m.error !== undefined) return m;
    if (what === 'journal_read') return { ...m, result: viewJournalReply(m.result, vocab, { today }) };
    try { return { ...m, result: rewriteStrings(m.result) }; } catch (_err) { return m; }
  };
  const view = {
    enabled,
    noteRequest(line) {
      if (!enabled || typeof line !== 'string') return;
      try { for (const m of [].concat(JSON.parse(line))) note(m); } catch (_err) { /* not ours: the server judges it */ }
    },
    line(line) {
      if (!enabled || pending.size === 0 || typeof line !== 'string') return line;
      let msg;
      try { msg = JSON.parse(line); } catch (_err) { return line; }
      const items = [].concat(msg);
      const whats = items.map(reply);
      if (whats.every(w => w === null)) return line;
      for (const [i, m] of items.entries()) if (whats[i]) pending.delete(m.id); // answered by the server: the id is free
      const build = today => {
        const out = items.map((m, i) => (whats[i] ? finish(m, whats[i], today) : m));
        return JSON.stringify(Array.isArray(msg) ? out : out[0]);
      };
      if (!items.some((m, i) => whats[i] === 'journal_read' && m.error === undefined)) return build(null);
      // The day is the clock's (a replay's own, read from the server once): the reply waits for it, never guesses it.
      const wait = typeof ready === 'function' ? Promise.resolve().then(ready).then(() => todayOf(now), () => null) : Promise.resolve(todayOf(now));
      return wait.then(build);
    },
    forward(line, write) {
      const r = view.line(line);
      if (typeof r === 'string' && !tail) { write(r); return; }
      const mine = (tail || Promise.resolve()).then(() => r).then(write, () => write(FAILED_LINE)).then(() => { if (tail === mine) tail = null; });
      tail = mine;
    },
  };
  return view;
}

module.exports = { viewEntries, viewJournalReply, rewriteText, rewriteStrings, createServerView, filters, todayOf, NOTE, FAILED };
