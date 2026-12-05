'use strict';

/** What prompt-budget.js measures: the names and the lists (data only; prompt-measure.js reads them, in any tree). */
const LISTS = Object.freeze({
  HEAD: 'head-prompt',
  ROLE: Object.freeze({ full: 'role-full/', index: 'role-index/' }),
  /** The cycle's own skill, read on every path. */
  CYCLE_CORE: Object.freeze(['trade-session']),
  /** The skills the head trader loads every cycle besides it (the gate's REQUIRED_FOR_ENTRY with the three below). */
  EVERY_CYCLE: Object.freeze(['multi-timeframe-analysis', 'strategy-library', 'strategy-scan', 'strategy-gate-checks', 'trader-process', 'htf-to-ltf', 'autonomous-trading']),
  /** The head trader's reading by path: the pieces each path reads besides the every-cycle load (the trade-session split). */
  PATHS: Object.freeze({
    'full cycle, no candidate': Object.freeze(['role-round', 'setup-judgment', 'day-context']),
    'lean cycle': Object.freeze(['lean-cycle']),
    'managing a position': Object.freeze(['manage-position']),
    'worst entry': Object.freeze(['leftover-orders', 'role-round', 'setup-judgment', 'day-context', 'trade-plan', 'entry-outcome']),
  }),
  /** What the head trader loads every cycle (trade-session step 0, the strategy skills apart). */
  CYCLE_LOAD: Object.freeze(['confluence-counting', 'htf-to-ltf', 'multi-timeframe-analysis', 'trade-lifecycle', 'trade-session', 'trader-process']),
  /** Watched skills: how each is measured (the whole file, or the body after the frontmatter). */
  SKILLS: Object.freeze({ 'trader-process': 'file', 'flow-reading': 'body', 'take-profit': 'body', 'gex-regime': 'body', 'broker-bar-fields': 'body', displacement: 'body' }),
  /** The skills whose text blocks are measured: the PLAN template and the READ template. */
  BLOCKS: Object.freeze({ plan: 'trader-process', read: 'trade-session' }),
  /** Skill sections a cycle's prompt quotes: item name -> situational-skills.js SECTIONS key. */
  SECTIONS: Object.freeze({ 'flow-reading': 'flow' }),
});

module.exports = { LISTS };
