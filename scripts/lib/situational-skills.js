'use strict';

/**
 * The skills a cycle's situation needs, in that cycle's prompt (the owner: "All our skills should be used as context,
 * like CISD or compression"; every skill loaded when needed, so no setup is skipped, and the exit playbook while a trade
 * is open). One table (TABLE) maps each fact the account or the cycle's bar briefing shows to the skills that own it;
 * the skills come from the crosswalk (learning/curated-moments.js READ_SKILL: the skill of each read kind), so the
 * read a fact supports and the skill embedded for it can't disagree. Each entry has its decision stage; the budget fills
 * in STAGES order, a trade open first, then the context:
 *
 *   management  a position or a working entry is open: manage-position, pullback-vs-reversal, take-profit; an entry
 *               working: entry-outcome; flat with working orders: leftover-orders
 *   bias        the trend rule's filter (mtf-bias-filter, the standard plan's bias skill), the day's bias (daily-bias), a window
 *               refusing entries (session-timing: the opening print, lunch), and the "Trend declared?" line (trend-vs-range's
 *               "Declared yet?" part only, SECTIONS: read from the skill file at run time, never a load, so never credited)
 *   location    price at a key level (a reaction, a compression box at one): levels-and-reactions; a liquidity sweep
 *               (breakout-vs-fakeout); VWAP and value (vwap-volume-profile)
 *   flow        the briefing's described broker bar fields, or its Tape line at a level: flow-reading's Reading order (a section)
 *   structure   price against the prevailing side (the Pullback line: pullback-vs-reversal, flat only), the last
 *               structure break (bos-vs-choch)
 *   account     a prop attempt with a setup listed: prop-challenge-pacing (the head's own judgement near the floor)
 *   setup       flat, the window allowing entries, each setup the Setups-to-check line lists (setup-moments.js checkLine,
 *               setupChecks): a tradeable 15m or 1h CISD (cisd, fib-retracement: its OTE is a fib zone), a compression
 *               break (compression), first: the owner's stronger setups; a level rejected (rejection), broken
 *               (breakout, breakout-vs-fakeout), an FVG retested (fair-value-gaps)
 *   entry       a setup listed: candle-reading, momentum-and-volume (the entry read), top-down-entry; a 3m or 5m CISD
 *               touched or bounced (cisd: it times the entry); any candle's level rejected, broken or swept (or a
 *               key-level sweep), setup listed or not: candle-reading, the reaction read (the owner: "Warn early + embed")
 *   risk        a setup listed: invalidation, take-profit, position-sizing
 *
 * The order is a trader's reading order: the day's bias, where price is, who is in control (the flow), the structure,
 * the account's room, then the setup, its entry and its risk. A budget (or the prompt's limit) that cannot hold all drops the tail, named
 * on the "Also relevant now" line, the context kept before them. The order gate's required skills (MUST) are reserved first,
 * above the soft budget, wherever they sit. The prompt text follows the same order (choose's `order`, each section inside its stage).
 *
 * The skills already in the prompt (the load list, the head prompt CORE: `loaded`) are never embedded twice. Each body
 * is read from its SKILL.md at run time. A byte budget (config/runner.json prompt.situationalSkillBytes) caps the
 * embedded text, filled in stage order; a skill past it is never dropped silently: the prompt names it on an "Also
 * relevant now" line (read it with your skill tool) and the cycle record lists it (`over`). A cycle in no situation gets
 * nothing: its prompt is as before, byte for byte.
 *
 * The order gate counts the embedded skills as loaded only on the runner's attestation (FTH_CYCLE_SKILLS,
 * cycle-skills-attest.js), as it counts the head trader's embedded skills (head-prompt.js): the run's environment
 * (autotrader.js childEnv, from context.cycleSkills, the chosen skills) writes the section to the harness home and
 * attests it for its cycle; anything off, the transcript decides.
 *
 *   TABLE, STAGES, SECTIONS, SKILLS (every skill the table can embed), ATTEST_ENV ('FTH_CYCLE_SKILLS')
 *   openOf(state)                      an open position or a working entry in the account state
 *   factsOf({ state, briefings })      the table's entries that apply: [{ id, stage, facts, skills | section, why }]
 *   choose(root, facts, { budget, loaded })   { skills, sections, over, why, stages, bytes, order }: in stage order, in budget (`order`: the skills and `section:<id>`s in the order filled, which the prompt text follows)
 *   budgetFor({ base, max, reserve })  the room a prompt of max bytes leaves the section (never below 0)
 *   fit(root, facts, { budget, base, max, reserve, loaded })   choose's choice whose whole prompt fits max
 *   situationText(root, chosen)        the prompt's section ('' for none; starts with a space)
 *   sectionOf(root, section)           a skill part's text, read from the skill (null when it has no such part)
 *   writeSituation(home, root, chosen) { file, text } or null (written atomically when missing or different)
 *   attestation, parseAttestation, attested   cycle-skills-attest.js's
 */

const path = require('path');
const HP = require('./head-prompt');
const { READ_SKILL } = require('./learning/curated-moments');
// The standard plan's step skills (setup-library.js SKILL): its bias read's skill.
const setupSkill = require('./learning/setup-library').SKILL;

const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const nonEmpty = x => Array.isArray(x) && Boolean(x.length);
const m3Of = b => (isObj(b) && isObj(b.sections) && isObj(b.sections.m3) && isObj(b.sections.m3.data) ? b.sections.m3.data : null);
const entriesAllowed = m3 => isObj(m3) && m3.windowEntries === 'allowed';
const S = READ_SKILL;

/** The setup moment's reactions on the briefing's setup candle (setup-moments.js setupMoment), or []. */
function reactionsOf(b) {
  const m3 = m3Of(b);
  if (!m3 || !isObj(m3.bar) || !Number.isFinite(Date.parse(m3.bar.t))) return [];
  const { setupMoment } = require('./learning/setup-moments');
  const m = setupMoment(m3.candles, { barClose: Date.parse(m3.bar.t) + (Number(b.minutes) || 0) * 60000 });
  return m.moment ? m.reactions.filter(r => r.dir === 'up' || r.dir === 'down') : [];
}
const checksOf = b => require('./learning/setup-moments').setupChecks(m3Of(b));
// Any completed candle that rejected or broke a level, or swept its previous candle, or a key-level sweep (m3.sweeps).
const anyReaction = m3 => isObj(m3) && (nonEmpty(m3.sweeps) || Object.values(isObj(m3.candles) ? m3.candles : {}).some(c => isObj(c)
  && ((Array.isArray(c.relations) && c.relations.some(r => isObj(r) && (r.rel === 'rejected' || r.rel === 'broke'))) || isObj(c.sweep))));
const anyFvgRetest = m3 => Object.values(isObj(m3.fvgs) ? m3.fvgs : {}).some(list => Array.isArray(list) && list.some(g => isObj(g) && g.retest));

// The decision stages in the budget's priority order, the order a trader reads the market:
// management first while a trade is open (flat, only its working orders), then the context (the day's bias, location, the flow
// lines, the structure), then what a setup needs (the setup, its entry, its risk and target). A budget that cannot hold all
// drops the tail, so a setup cycle never loses its context to its own detail.
const STAGES = Object.freeze(['management', 'bias', 'location', 'flow', 'structure', 'account', 'setup', 'entry', 'risk']);
// The briefing carries described broker bar fields (the server's own words: brokerFields.shown, broker-fields.js): generic, no field named.
const flowDescribed = b => { const f = (m3Of(b) || {}).brokerFields; return isObj(f) && nonEmpty(f.shown); };
// The briefing prints a Tape line (at a marked level: the broker's values, no trades near it, or unknown; level-tape.js tapeShown, the rule that prints it).
const tapeShown = b => isObj(b) && require('./trading/level-tape').tapeShown(b.tape);
const listed = b => nonEmpty(reactionsOf(b)) || nonEmpty(checksOf(b)) || nonEmpty(m3Of(b).candidates);
/**
 * The table: each fact (`when`, on { open, state, briefings, flat }), the briefing fields it reads (`facts`: m3 keys, or
 * 'account'), its stage, and the skills that own it (from the crosswalk where it names one).
 */
const TABLE = Object.freeze([
  { id: 'open', stage: 'management', facts: ['account'], skills: ['manage-position', 'pullback-vs-reversal', S.target.target], why: 'a position or a working entry is open', when: c => c.open },
  { id: 'working', stage: 'management', facts: ['account'], skills: ['entry-outcome'], why: 'an entry is working', when: c => isObj(c.state) && nonEmpty(c.state.entryLines) },
  { id: 'leftover', stage: 'management', facts: ['account'], skills: ['leftover-orders'], why: 'flat with working orders', when: c => !c.open && isObj(c.state) && Array.isArray(c.state.positions) && Boolean(Number(c.state.workingOrders)) },
  { id: 'cisd', stage: 'setup', facts: ['cisd'], skills: [S.setup.cisd, 'fib-retracement'], why: 'a live CISD on the Setups to check', when: c => c.flat.some(b => checksOf(b).some(x => x.kind === 'cisd')) },
  { id: 'compression', stage: 'setup', facts: ['compression'], skills: [S.setup.compression], why: 'a compression break on the Setups to check', when: c => c.flat.some(b => checksOf(b).some(x => x.kind === 'compression')) },
  { id: 'rejected', stage: 'setup', facts: ['candles'], skills: [S.setup.rejected], why: 'a level rejected on the Setups to check', when: c => c.flat.some(b => reactionsOf(b).some(r => r.rel === 'rejected')) },
  { id: 'broke', stage: 'setup', facts: ['candles'], skills: [S.setup.broke, S.setup.swept], why: 'a level broken on the Setups to check', when: c => c.flat.some(b => reactionsOf(b).some(r => r.rel === 'broke')) },
  { id: 'fvg', stage: 'setup', facts: ['fvgs'], skills: [S.setup.fvg], why: 'an FVG retested', when: c => c.flat.some(b => anyFvgRetest(m3Of(b))) },
  { id: 'cisd-timing', stage: 'entry', facts: ['cisd'], skills: [S.setup.cisd], why: 'a 3m or 5m CISD to time an entry', when: c => c.flat.some(listed) && c.flat.some(b => Object.entries(isObj(m3Of(b).cisd) ? m3Of(b).cisd : {}).some(([tf, x]) => ['3m', '5m'].includes(tf) && isObj(x) && ['touched', 'bounced'].includes(x.status))) },
  { id: 'entry', stage: 'entry', facts: ['candles', 'candidates'], skills: [S.entry.close, S.entry.momentum, 'top-down-entry'], why: 'a setup listed: its entry read', when: c => c.flat.some(listed) },
  { id: 'reaction', stage: 'entry', facts: ['candles', 'sweeps'], skills: ['candle-reading'], why: 'a candle rejected, broke or swept a level: its reaction read', when: c => c.flat.some(b => anyReaction(m3Of(b))) },
  { id: 'risk', stage: 'risk', facts: ['candles', 'candidates'], skills: [S.stop.stop, S.target.target, 'position-sizing'], why: 'a setup listed: its stop, target and size', when: c => c.flat.some(listed) },
  { id: 'attempt', stage: 'account', facts: ['account'], skills: ['prop-challenge-pacing'], why: 'a prop attempt sizes it', when: c => c.flat.some(listed) && isObj(c.state) && nonEmpty(c.state.attempts) },
  { id: 'level', stage: 'location', facts: ['candles', 'compression'], skills: [S.location.at], why: 'price at a key level', when: c => c.flat.some(b => nonEmpty(reactionsOf(b)) || checksOf(b).some(x => x.level)) },
  { id: 'sweep', stage: 'location', facts: ['sweeps'], skills: [S.setup.swept], why: 'a liquidity sweep', when: c => c.flat.some(b => nonEmpty(m3Of(b).sweeps)) },
  { id: 'vwap', stage: 'location', facts: ['vwap'], skills: [S.location.vwap], why: 'VWAP and value', when: c => c.flat.some(b => isObj(m3Of(b).vwap)) },
  { id: 'declared', stage: 'bias', facts: ['declared'], section: 'declared', why: 'the Trend declared? line', when: c => c.briefings.some(b => require('./trading/trend-declared').declaredLine(m3Of(b).declared)) },
  { id: 'trend', stage: 'bias', facts: ['trendRule'], skills: [setupSkill.bias], why: 'the trend rule', when: c => nonEmpty(c.flat) },
  { id: 'day', stage: 'bias', facts: ['today', 'overnight'], skills: [S.bias.priorRth], why: 'the day\'s bias', when: c => nonEmpty(c.briefings) },
  // Price against the prevailing side on the 15m (the Pullback line, trading/pullback-read.js): the skill that weighs its
  // pieces, in the structure stage, after the day's bias, location and flow (on a full budget they stay, it is named). Flat
  // with entries allowed only (the entry decision); embedded, never required.
  { id: 'pullback', stage: 'structure', facts: ['pullback'], skills: ['pullback-vs-reversal'], why: 'price against the prevailing side (the Pullback line)', when: c => c.flat.some(b => isObj(m3Of(b).pullback)) },
  { id: 'structure', stage: 'structure', facts: ['lastBreak'], skills: [S.bias.break], why: 'the last structure break', when: c => c.briefings.some(b => isObj(m3Of(b).lastBreak) && isObj(m3Of(b).lastBreak.last)) },
  { id: 'window', stage: 'bias', facts: ['windowEntries'], skills: ['session-timing'], why: 'the window refuses entries', when: c => c.briefings.some(b => m3Of(b).windowEntries && m3Of(b).windowEntries !== 'allowed') },
  // P1: an MTF entry arm (replay only): the briefing's MTF record carries the arm; today's never does.
  { id: 'mtf', stage: 'setup', facts: ['mtfStructure'], skills: ['mtf-entry'], why: 'an MTF entry arm is on (the MTF candidate lines)', when: c => c.briefings.some(b => { const r = m3Of(b).mtfStructure; return isObj(r) && isObj(r.mode) && typeof r.mode.entryMode === 'string' && r.mode.entryMode !== 'today'; }) },
  // The flow lines (values, words, swings, session path, the Level lines' values) are in the briefing: the skill's reading order, in the flow
  // stage (after the day's bias and location, before the structure skills: it is small, and who is in control is read before the structure; it can
  // cost a structure skill its room, never the reverse). A section, not the whole skill; the full skill is read with a lookup. In a managed cycle and,
  // flat with entries allowed, an entry cycle. Embedded, never required.
  // The Tape lines at the marked levels (the flow at the level: the read itself), keyed on the flow facts (a Tape line prints:
  // values, no trades near, or unknown), never on a setup listed: the flow section (its Reading order) always, upgraded to the
  // whole flow-reading skill only when that fits (choose: `upgrade`; a failed upgrade never costs the section nor closes the
  // budget). Listed before the bar fields' entries: once the whole skill is embedded, its section is not embedded again.
  { id: 'tape-open', stage: 'flow', facts: ['tape'], section: 'flow', upgrade: 'flow-reading', why: 'the briefing prints a Tape line at a level (a position is open)', when: c => c.open && c.briefings.some(tapeShown) },
  { id: 'tape', stage: 'flow', facts: ['tape'], section: 'flow', upgrade: 'flow-reading', why: 'the briefing prints a Tape line at a level', when: c => c.flat.some(tapeShown) },
  { id: 'flow-open', stage: 'flow', facts: ['brokerFields'], section: 'flow', why: 'the briefing carries described broker bar fields (a position is open)', when: c => c.open && c.briefings.some(flowDescribed) },
  { id: 'flow', stage: 'flow', facts: ['brokerFields'], section: 'flow', why: 'the briefing carries described broker bar fields', when: c => c.flat.some(flowDescribed) },
].map(e => Object.freeze({ ...e, facts: Object.freeze(e.facts), ...(e.skills ? { skills: Object.freeze(e.skills) } : {}) })));
const SECTIONS = Object.freeze({
  declared: Object.freeze({ skill: S.bias.regime, heading: '**Declared yet?**', intro: 'For the Trend declared? line, from your `trend-vs-range` skill' }),
  flow: Object.freeze({ skill: 'flow-reading', heading: '**Reading order**', intro: 'For the broker bar field lines and the Tape line of the briefing, the reading order from your `flow-reading` skill' }),
});
const SKILLS = Object.freeze([...new Set(TABLE.flatMap(e => [...(e.skills || []), ...(e.upgrade ? [e.upgrade] : [])]))]);
const CA = require('./cycle-skills-attest');
const BUDGET = () => require('./tunables').runner().prompt.situationalSkillBytes; // config/runner.json

/** An open position, or a working entry with its bracket, in the account state the prompt is built from. */
function openOf(state) {
  if (!isObj(state) || state.error) return false;
  return nonEmpty(state.positions) || nonEmpty(state.entryLines);
}

/** The table's entries that apply this cycle (briefings: the cycle's symbols' bar briefings). */
function factsOf({ state = null, briefings = [] } = {}) {
  const list = (briefings || []).filter(b => m3Of(b));
  const open = openOf(state);
  const c = { open, state, briefings: list, flat: open ? [] : list.filter(b => entriesAllowed(m3Of(b))) };
  return TABLE.filter(e => { try { return e.when(c); } catch (_err) { return false; } });
}

const blockOf = (root, name) => HP.block(name, HP.skillBody(root, name));

/**
 * The skills the gate requires of the head trader that a cycle may embed (skills-loaded.js SITUATIONAL: marked `head`,
 * not taught in its prompt, e.g. candle-reading): never cut for the soft budget (the owner, 2026-10-31: "a needed skill
 * is never cut for budget"); only the prompt's hard limit can leave one out, named on the Also-relevant-now line then,
 * and compose_check warns (reaction-lookup.js).
 */
const MUST = () => require('./trading/skills-loaded').headSituationalSkills().filter(s => SKILLS.includes(s));

/**
 * The skills and sections to embed: the facts in stage order, each skill once, none the cycle loads anyway (`loaded`),
 * within `budget` bytes of embedded text; a skill or section past it goes to `over` (named in the prompt, recorded). A
 * required one (MUST) is held only to `hard` (the prompt's own limit: fit), never to the soft budget nor cut by an
 * earlier one that didn't fit.
 */
function choose(root, facts, { budget = BUDGET(), loaded = [], hard = Infinity } = {}) {
  const must = new Set(MUST());
  let mustBytes = 0;
  const out = { skills: [], sections: [], over: [], why: [], stages: [], bytes: 0, order: [] };
  const seen = new Set(loaded);
  // Strictly in order: once one doesn't fit, every later one is named, never a smaller later one in its place.
  let full = false;
  const ordered = [...facts].sort((a, b) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage));
  for (const f of ordered) {
    let used = false;
    // Its whole skill embedded this cycle (the Tape lines' flow-reading): the section is in it, never twice.
    const sectionText = f.section && !out.sections.includes(f.section) && !out.skills.includes(SECTIONS[f.section].skill) ? sectionOf(root, SECTIONS[f.section]) : null;
    if (sectionText) {
      const n = Buffer.byteLength(sectionText);
      if (!full && out.bytes - mustBytes + n <= budget) { out.sections.push(f.section); out.order.push(`section:${f.section}`); out.bytes += n; used = true; } else { full = true; out.over.push(SECTIONS[f.section].skill); }
    }
    for (const name of f.skills || []) {
      if (seen.has(name)) continue;
      seen.add(name);
      let n;
      try { n = Buffer.byteLength(blockOf(root, name)); } catch (_err) { continue; }
      // The rest is held to `budget` without the required ones' bytes (fit reserves those apart, within `hard`).
      const ok = must.has(name) ? out.bytes + n <= hard : (!full && out.bytes - mustBytes + n <= budget);
      if (ok) { out.skills.push(name); out.order.push(name); out.bytes += n; if (must.has(name)) mustBytes += n; used = true; } else { if (!must.has(name)) full = true; out.over.push(name); }
    }
    if (used) { out.why.push(f.why); if (!out.stages.includes(f.stage)) out.stages.push(f.stage); }
  }
  // An upgrade (the Tape lines' whole flow-reading), decided last: its section, chosen in its stage, becomes the whole skill
  // only when nothing was left out (not `full`) and the room left holds the difference, so it never costs another fact its
  // place; otherwise the section stays (never lost to the upgrade). In the section's place in the order.
  for (const f of ordered.filter(x => x.upgrade && x.section)) {
    const at = out.order.indexOf(`section:${f.section}`);
    if (full || at < 0 || seen.has(f.upgrade) || out.skills.includes(f.upgrade)) continue;
    let extra = Infinity;
    try { extra = Buffer.byteLength(blockOf(root, f.upgrade)) - Buffer.byteLength(sectionOf(root, SECTIONS[f.section])); } catch (_err) { /* no skill: the section */ }
    if (out.bytes - mustBytes + extra > budget) continue;
    out.order[at] = f.upgrade;
    out.sections = out.sections.filter(x => x !== f.section);
    out.skills.push(f.upgrade);
    out.bytes += extra;
  }
  out.over = [...new Set(out.over)].filter(s => !out.skills.includes(s));
  return out;
}

/** The embedded text's room in a prompt of at most `max` bytes: what the rest (`base`, `reserve`) leaves, never below 0. */
const budgetFor = ({ base = 0, max, reserve = 0 } = {}) => Math.max(0, Number(max) - Number(base) - Number(reserve));

/**
 * The choice that fits a whole prompt: within `budget` (the config's) and within what a prompt of `max` bytes leaves
 * beside `base` (the prompt without the section) and `reserve` (the cycle data still to come), the section's own words
 * counted; the budget shrinks one skill at a time from the end (the reading order kept: the risk skills go first, management last), the rest named.
 * A required skill (MUST) is above the soft budget and goes last, only when the hard limit leaves it no room.
 */
function fit(root, facts, { budget = BUDGET(), base = 0, max = Infinity, reserve = 0, loaded = [] } = {}) {
  // A required skill (MUST) is held to the hard room only, and is the last to go: its bytes are reserved first, the rest
  // gets what is left (and shrinks first).
  let h = budgetFor({ base, max, reserve });
  const must = new Set(MUST());
  // Reserved only for what fits the hard room: a required skill too large for it is left out (named), and reserves nothing.
  let reserved = 0;
  for (const s of [...new Set(facts.flatMap(f => f.skills || []))].filter(x => must.has(x) && !loaded.includes(x))) {
    let n;
    try { n = Buffer.byteLength(blockOf(root, s)); } catch (_err) { continue; }
    if (reserved + n <= h) reserved += n;
  }
  let b = Math.max(0, Math.min(budget, h - reserved));
  for (;;) {
    const chosen = choose(root, facts, { budget: b, loaded, hard: h });
    if (base + Buffer.byteLength(situationText(root, chosen)) + reserve <= max || !chosen.bytes) return chosen;
    if (chosen.sections.length || chosen.skills.some(s => !must.has(s))) b = Math.min(b, chosen.bytes) - 1; else h = chosen.bytes - 1;
  }
}

/** A skill part's text: from its heading line to the next heading (or bold heading, or the file's end), or null. */
function sectionOf(root, section) {
  if (!section) return null;
  let body;
  try { body = HP.skillBody(root, section.skill).split('\n'); } catch (_err) { return null; }
  const at = body.findIndex(l => l.startsWith(section.heading));
  if (at < 0) return null;
  const end = body.findIndex((l, i) => i > at && (/^#{1,6} /.test(l) || /^\*\*[^*]+\*\*/.test(l)));
  return body.slice(at, end < 0 ? body.length : end).join('\n').trim();
}

function situationText(root, chosen) {
  const c = isObj(chosen) ? chosen : {};
  const skills = (Array.isArray(c.skills) ? c.skills : []).filter(s => SKILLS.includes(s));
  const sections = (Array.isArray(c.sections) ? c.sections : []).filter(s => SECTIONS[s]);
  const over = (Array.isArray(c.over) ? c.over : []).filter(s => typeof s === 'string' && /^[a-z0-9-]+$/.test(s));
  const why = (Array.isArray(c.why) ? c.why : []).filter(s => typeof s === 'string');
  // The parts in the order the budget filled them (choose's `order`: the reading order, each section inside its stage), so the
  // model reads the context before the setup; a choice without a matching order (any skill or section missing or repeated):
  // the skills, then the sections. The declared section sits in the bias stage, so it may render before the intro line that
  // names the skills (the intro leads the first run of skills, wherever that falls).
  const want = [...skills, ...sections.map(x => `section:${x}`)];
  const given = Array.isArray(c.order) ? c.order.filter(x => want.includes(x)) : [];
  const order = given.length === want.length && new Set(given).size === want.length ? given : want;
  const parts = [];
  let lead = true;
  for (let i = 0; i < order.length;) {
    if (order[i].startsWith('section:')) {
      const id = order[i++].slice('section:'.length);
      const text = sectionOf(root, SECTIONS[id]);
      if (text) parts.push(` ${SECTIONS[id].intro}:\n\n${text}\n`);
      continue;
    }
    const run = [];
    while (i < order.length && !order[i].startsWith('section:')) run.push(order[i++]);
    const blocks = run.map(x => blockOf(root, x)).join('\n\n');
    // The first run names every skill (their list and the situation); a later run, after a section, only continues.
    parts.push(lead ? ` This cycle's situation (${why.join('; ')}) needs your skills ${HP.andList(skills)}: they are below, already loaded (don't load them again).\n\n${blocks}\n` : `\n${blocks}\n`);
    lead = false;
  }
  if (over.length) parts.push(` Also relevant now, read with your skill tool (or skill_lookup, without one): ${HP.andList(over)}.`);
  return parts.join('');
}

function writeSituation(home, root, chosen) {
  const text = situationText(root, chosen);
  if (!text) return null;
  const file = CA.fileOf(home, text);
  if (HP.writeAtomic(file, text)) HP.pruneOlder(path.dirname(file), file, CA.FILE);
  return { file, text };
}

// The attestation, as the gate checks it (cycle-skills-attest.js: light, so the gate loads whatever the config holds).
module.exports = { TABLE, STAGES, SECTIONS, SKILLS, ATTEST_ENV: CA.ATTEST_ENV, openOf, factsOf, choose, budgetFor, fit, sectionOf, situationText, writeSituation, attestation: CA.attestation, parseAttestation: CA.parseAttestation, attested: CA.attested };
