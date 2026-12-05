'use strict';

/**
 * What the journal has taught so far (scripts/lessons.js; trading/instincts.js):
 *
 *   lessons { top, kind, json, human }   (human: the CLI only, scripts/lessons.js: a person at a terminal reads the reviewers' full text; the tool never does;
 *                                 kind: the tool only, not a flag) top: a positive whole number (default 10); kind 'lesson': only the run's lessons, as
 *                                 advice with their record, newest last, up to the session-start lesson count (top
 *                                 is not used): never crowded out by the reviews' instincts
 */

const { instincts, lessonLines, leftOut, leftOutText } = require('../trading/instincts');
const { resolveJournalPath, readJournal } = require('../trading/journal');
const { context } = require('./cli');
const { harnessHome } = require('../paths');
const { readShadow } = require('../trading/lesson-shadow');
const MAX_LESSONS = require('../tunables').runner().prompt.sessionStartLessons; // config/runner.json

const USAGE = 'usage: lessons.js [--top 10] [--json]';

/** The note on what the closed-vocabulary guard left out (trading/lesson-advice.js), or nothing: counted, never silent. */
const leftOutNote = (entries, at) => leftOutText(leftOut(entries, { now: at }));
/** The label of the human view: the full text is for a person at a terminal, never for the trader or a role (trading/lesson-advice.js). */
const HUMAN_LABEL = "(for a person at a terminal: the reviewers' full text; the trader and the roles see tags and counts only)\n";

function lessons(args = {}, ctx) {
  // The tool call's own environment decides which strategies' names a setup: tag may carry (trading/lesson-advice.js).
  return require('../trading/lesson-advice').withEnv(context(ctx).env, () => lessonsIn(args, ctx));
}

function lessonsIn({ top = 10, kind = null, json = false, human = false } = {}, ctx) {
  const { env, now } = context(ctx);
  if (kind !== null && kind !== 'lesson') throw new Error('kind: lesson, or none'); // tool-only: the schema's enum refuses this first
  if (!(Number.isInteger(top) && top > 0)) throw new Error('--top: a positive whole number'); // cli-only: the tool's schema refuses this first
  // The run's own lessons (by the harness clock, across a continuous combine's attempts), each as advice with its date and its
  // record since: the trades taken and the composed plans walked forward (trading/lesson-advice.js, lesson-shadow.js).
  const at = now();
  const home = harnessHome(env);
  const entries = readJournal(resolveJournalPath(env));
  const shadow = readShadow(home, at);
  if (kind === 'lesson') {
    const lines = lessonLines(entries, { n: MAX_LESSONS, now: at, shadow, human });
    const note = leftOutNote(entries, at);
    return { text: json ? `${JSON.stringify(note ? [...lines, note] : lines, null, 2)}\n` : `${human ? HUMAN_LABEL : ''}${lines.length ? `${lines.join('\n')}\n` : 'No lessons yet.\n'}${note ? `${note}\n` : ''}` };
  }
  const list = instincts(entries, { now: at, shadow, human }).slice(0, top);
  const note = leftOutNote(entries, at);
  if (json) return { text: `${JSON.stringify(note ? [...list, { kind: 'left-out', text: note }] : list, null, 2)}\n` };
  return { text: `${human ? HUMAN_LABEL : ''}${list.length ? `${list.map(x => `(${x.confidence.toFixed(1)}) [${x.kind}] ${x.text}`).join('\n')}\n` : 'No instincts yet: they come from reviewed trades (result:, setup:, regime:, mistake: and r: tags) and lessons.\n'}${note ? `${note}\n` : ''}` };
}

/** argv to { top, json }. */
function parseArgv(argv) {
  const o = { top: 10, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const [flag, inline] = argv[i].split(/=(.*)/s);
    if (flag === '--top') o.top = Number(inline !== undefined ? inline : argv[++i]);
    else if (flag === '--json') o.json = true;
    else throw new Error(`unknown argument: ${argv[i]} (${USAGE})`);
  }
  return o;
}

const OPS = { lessons };

module.exports = { OPS, USAGE, lessons, parseArgv };
