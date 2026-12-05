'use strict';

/**
 * What a trading run's agents see of the broker server's journal and its own words about it: the gateway's view
 * (scripts/mcp-gateway.js), in autonomous runs only (FTH_AUTONOMOUS=1, never the runner's own gateway, FTH_RUNNER_GATEWAY).
 *
 * Reviewer prose never reaches a head or a role as advice (docs/TRAINING.md, "Reviewer prose and the learning loop"): a
 * review's remark and a lesson's text can say anything, and no text filter holds. The harness's own surfaces show tags and
 * counts from the closed vocabulary (lesson-advice.js); this is the same view for the raw `journal_read` the broker server
 * offers, whose reply the gateway passes on:
 *
 *   - an entry of kind review or lesson (or of no kind a string: unknown is treated as prose) is rebuilt from its
 *     fields the view names (ts, kind, contractId, orderId) and its closed-vocabulary tags: its text, data and every
 *     other field are gone. A lesson the vocabulary drops (leftOutReason) is not shown and is counted, as every
 *     other surface counts it. The runner's own reviews (by:runner) are cut the same way: the tag is a model's to
 *     write too, so nothing marks a text as the runner's; their facts are in their tags (result:, r:, setup:) and in the
 *     harness's own surfaces.
 *   - every other kind (order_placed, order_blocked, plan, entry, exit, note) passes unchanged: the runner, the gate and
 *     the trader's own plan read them.
 *   - a reply that cannot be read as entries fails closed: an error saying it shows none, never the raw text.
 *   - the server's own words that tell the agent to start with raw lessons and reviews (its instructions, the
 *     journal_read description, its session prompt, its guide) are rewritten, by pattern: text no pattern knows is
 *     left as it is.
 *
 *   viewEntries(entries, vocab)        { entries, leftOut } the view of a list of journal entries
 *   viewJournalReply(result, vocab)    a tools/call result for journal_read, as the view; fail closed
 *   rewriteText(s)                     a server sentence about reading lessons and reviews, as the harness says it
 *   rewriteStrings(value)              every string in a reply, rewritten
 *   createServerView({ env, vocab })   { enabled, noteRequest(line), line(line) } the gateway's two hooks
 */

const FILTERED = new Set(['review', 'lesson']);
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

const defaultVocab = () => require('./lesson-advice');
const kindOf = e => (e && typeof e.kind === 'string' ? e.kind.trim().toLowerCase() : null);
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

/** A review or lesson as the view shows it: its facts and its allowed tags (the vocabulary's), nothing it said. */
function tagEntry(e, kind, vocab) {
  const tags = (Array.isArray(e.tags) ? e.tags : []).map(String).filter(t => /^paper$/i.test(t) || vocab.isAllowedLessonTag(t));
  // The fields are a model's to write too (journal_add takes a contractId): each shown only in the form of its own kind of value.
  const ts = typeof e.ts === 'string' && /^[0-9T:.+\-Z ]{1,40}$/.test(e.ts) ? e.ts : null;
  const contractId = typeof e.contractId === 'string' && /^[A-Za-z0-9._:-]{1,40}$/.test(e.contractId) ? e.contractId : null;
  const orderId = Number.isInteger(e.orderId) ? e.orderId : null;
  return { ts, kind, ...(contractId ? { contractId } : {}), ...(orderId !== null ? { orderId } : {}), tags };
}

/** The view of a list of journal entries: { entries, leftOut } (leftOut: the lessons the vocabulary drops, counted). */
function viewEntries(entries, vocab = defaultVocab()) {
  let leftOut = 0;
  const out = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!isObj(e)) continue; // not an entry: not shown
    const kind = kindOf(e);
    if (kind !== null && !FILTERED.has(kind)) { out.push(e); continue; }
    if (kind === 'lesson' && vocab.leftOutReason(e) !== null) { leftOut += 1; continue; }
    out.push(tagEntry(e, kind === null ? 'review' : kind, vocab));
  }
  return { entries: out, leftOut };
}

const failure = () => ({ content: [{ type: 'text', text: FAILED }], isError: true });

/** A tools/call result for journal_read as the view: every text block read as entries and rebuilt; unreadable: an error. */
function viewJournalReply(result, vocab = defaultVocab()) {
  try {
    if (!isObj(result) || !Array.isArray(result.content)) return failure();
    if (result.isError === true) return result; // a server's error says what it says (no entries in it)
    const content = result.content.map(block => {
      if (!isObj(block) || block.type !== 'text') throw new Error('a block that is not text');
      const parsed = JSON.parse(block.text);
      const list = Array.isArray(parsed) ? parsed : isObj(parsed) && Array.isArray(parsed.entries) ? parsed.entries : null;
      if (!list) throw new Error('not a list of entries');
      const v = viewEntries(list, vocab);
      const shown = v.leftOut ? [...v.entries, { kind: 'lessons-left-out', count: v.leftOut, why: 'their tags are outside the closed vocabulary or name no read, decision or mistake' }] : v.entries;
      return { type: 'text', text: JSON.stringify(Array.isArray(parsed) ? shown : { ...parsed, entries: shown }, null, 2) };
    });
    const out = { ...result, content };
    delete out.structuredContent; // a copy of the entries in another field: never passed
    return out;
  } catch (_err) {
    return failure();
  }
}

/** Whether this process's gateway filters: a trading run's (FTH_AUTONOMOUS=1), never the runner's own (FTH_RUNNER_GATEWAY). */
const filters = env => Boolean(env) && String(env.FTH_AUTONOMOUS || '') === '1' && String(env.FTH_RUNNER_GATEWAY || '').trim() !== '1';

/**
 * The gateway's two hooks. noteRequest(line): a client line on its way to the server (remembers the requests whose replies
 * are changed). line(line): a line on its way to the client, as the view makes it (the same line when nothing changes).
 * Never throws: a reply it cannot rewrite is shown as it was, except journal_read's, which fails closed.
 */
function createServerView({ env = process.env, vocab = null } = {}) {
  const enabled = filters(env);
  const pending = new Map(); // request id -> 'journal_read' | 'words'
  const note = m => {
    if (!isObj(m) || m.id === undefined || m.id === null || m.method === undefined || (typeof m.id === 'string' && m.id.startsWith('fth-gw-'))) return;
    if (m.method === 'tools/call' && JOURNAL_READ.test(String((m.params && m.params.name) || ''))) pending.set(m.id, 'journal_read');
    else if (WORDS.has(m.method)) pending.set(m.id, 'words');
  };
  const change = m => {
    if (!isObj(m) || m.id === undefined || !pending.has(m.id)) return m;
    const what = pending.get(m.id);
    pending.delete(m.id);
    if (m.error !== undefined || !('result' in m)) return m;
    if (what === 'journal_read') return { ...m, result: viewJournalReply(m.result, vocab || defaultVocab()) };
    try { return { ...m, result: rewriteStrings(m.result) }; } catch (_err) { return m; }
  };
  return {
    enabled,
    noteRequest(line) {
      if (!enabled || typeof line !== 'string' || !/journal_read|initialize|tools\/list|prompts\/|resources\//.test(line)) return;
      try { for (const m of [].concat(JSON.parse(line))) note(m); } catch (_err) { /* not ours: the server judges it */ }
    },
    line(line) {
      if (!enabled || pending.size === 0 || typeof line !== 'string') return line;
      let msg;
      try { msg = JSON.parse(line); } catch (_err) { return line; }
      const before = JSON.stringify(msg);
      const after = Array.isArray(msg) ? msg.map(change) : change(msg);
      const text = JSON.stringify(after);
      return text === before ? line : text;
    },
  };
}

module.exports = { viewEntries, viewJournalReply, rewriteText, rewriteStrings, createServerView, filters, NOTE, FAILED, FILTERED };
