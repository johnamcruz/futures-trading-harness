#!/usr/bin/env node
/**
 * The acceptance function of a candidate change on paired held-out days (scripts/lib/learning/lesson-acceptance.js):
 * blows and risk first, then the combine attempts, net $ and drawdown, the leading read measures, the four outcomes last.
 *
 *   node scripts/lesson-accept.js --input <pairs.json> --account <name> [--json]
 *   node scripts/lesson-accept.js --base <run dir|home> --cand <run dir|home> --window <from>..<to> --account <name> [--field <name>] [--oos <oos.json>] [--json]
 *       --input    { pairs: [{ label, window: { from, to }, base, cand, mc? }], oos?, candidate? } (the shapes the
 *                  module's head states). Only these are read from the file. A pairs[].window is the file's and is
 *                  guarded by the schedule adapter (lesson-days.js judgeWindowsOk); the
 *                  touched days (strong touches) and each day's use are the schedule's, never the file's, and the prior-judgment count is
 *                  the ledger's (PR 5). An `oos` result (with `candidate`) is verified against the look ledger by its
 *                  lookId. In this mode the regime labels, day nets, ledger rows and mc outcomes are the file's: a caller's digest
 *       --base, --cand, --window   the loader's mode (learning/run-pair.js loadPair): the baseline run and the candidate run, two
 *                  replay run directories, read whole; every figure the judge reads (day nets and ledger rows from one ledger, blown
 *                  flags from the run's own record, regimes, trend totals, the combine attempts from the runs) is built from the runs'
 *                  files, and the session calendar is the runs' own (replaySessions), not the exchange's. A run that cannot be read
 *                  whole is refused with a typed reason (exit 1). Only `oos` and `candidate` stay caller-supplied (--oos <file>)
 *       --field    the one config field the runs differ in, when it is one (train/ab-compare.js)
 *       --account  the account profile (accounts/<name>/ACCOUNT.md): its max loss and sessions are read from it
 *       --json     print the verdict as JSON
 *   The schedule adapter is wired (lesson-days.js: judgeWindowsOk, lessonDay, touchedDays at strength 'strong'). Exit 0 when the candidate
 *   is accepted (a screen or better), 1 when not (no claim, a veto, a harm or a refusal) or on a usage error: a report
 *   for the loop and for a person, never a gate on anything that trades.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { accept, verdictText } = require('./lib/learning/lesson-acceptance');
const { accountNamed } = require('./lib/trading/accounts');
const { readLedger } = require('./lib/prop/ledger-file');
const { ledgerPath } = require('./lib/learning/looks');
const lessonDays = require('./lib/learning/lesson-days');
const { loadPair, replaySessions, PairRefusal } = require('./lib/learning/run-pair');

// The schedule adapter (PR 3): the judge's window and each day's use are lesson-days.js's; its touched days are the strong
// touches (the untouched subset is then cleanDays' set: the judge days with no strong touch).
const LESSONS = Object.freeze({ judgeWindowsOk: lessonDays.judgeWindowsOk, lessonDay: lessonDays.lessonDay, touchedDays: w => lessonDays.touchedDays(w, { strength: 'strong' }) });

const ROOT = path.resolve(__dirname, '..');
const USAGE = 'usage: lesson-accept.js (--input <pairs.json> | --base <run> --cand <run> --window <from>..<to> [--field <name>] [--oos <oos.json>]) --account <name> [--json]';
const VALUE_FLAGS = ['--input', '--account', '--base', '--cand', '--window', '--field', '--oos'];

function parse(argv) {
  const opts = { json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (VALUE_FLAGS.includes(a)) {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new Error(`${a}: give its value (${USAGE})`);
      opts[a.replace(/^--/, '')] = argv[i + 1];
      i += 1;
    } else throw new Error(`unknown argument ${a} (${USAGE})`);
  }
  const mode = [opts.base, opts.cand, opts.window];
  const runs = mode.filter(x => x !== undefined).length;
  if (!opts.account || (opts.input !== undefined) === (runs > 0) || (runs > 0 && runs < mode.length)) throw new Error(USAGE);
  if (opts.input === undefined && !/^\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}$/.test(opts.window)) throw new Error(`--window: <from>..<to> session dates (${USAGE})`);
  if (opts.input !== undefined && (opts.oos !== undefined || opts.field !== undefined)) throw new Error(`--oos and --field go with --base/--cand (${USAGE})`);
  return opts;
}

const readJson = file => JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));

/** The --oos file: only `oos` and `candidate`; the pairs are the loader's, so any other key (a `pairs` among them) is refused. */
function oosFile(file) {
  const x = readJson(file);
  const extra = x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).filter(k => k !== 'oos' && k !== 'candidate') : ['(not an object)'];
  if (extra.length) throw new Error(`--oos: only "oos" and "candidate" are read from it, not ${extra.join(', ')}: the pairs come from the runs`);
  return x;
}

function main(argv, env = process.env, deps = {}) {
  const opts = parse(argv);
  const account = accountNamed(ROOT, opts.account, env);
  let input;
  let calendar;
  let note = '';
  if (opts.input !== undefined) input = readJson(opts.input);
  else {
    const [from, to] = opts.window.split('..');
    const caller = opts.oos ? oosFile(opts.oos) : {};
    try {
      input = { pairs: [loadPair({ baseRunDir: opts.base, candRunDir: opts.cand, window: { from, to }, account, field: opts.field || null, env, root: ROOT, deps })], ...caller };
    } catch (err) {
      if (!(err instanceof PairRefusal)) throw err;
      const verdict = { accepted: false, tier: 'none', reasons: [`refused: ${err.message}`], refusal: { code: err.code, why: err.message, details: err.details }, measures: { refused: true, reconciled: null } };
      return { verdict, text: opts.json ? JSON.stringify(verdict) : verdictText(verdict) };
    }
    calendar = (a, b) => replaySessions(opts.base, { from: a, to: b });
    if (input.pairs[0].source.reconciled === false) note = 'NOTE: a run has no attempt record of its own: its day nets are the fills\' alone, not reconciled (the claim is capped at the no-harm screen)\n';
  }
  // The look ledger verifies an out-of-sample result's lookId; nothing else of the file is read but the pairs.
  const looks = input.oos === undefined ? undefined : readLedger(ledgerPath(env));
  const verdict = accept({ pairs: input.pairs, account, lessons: LESSONS, ...(calendar ? { calendar } : {}), ...(input.oos === undefined ? {} : { oos: input.oos, looks, candidate: input.candidate }) });
  return { verdict, text: opts.json ? JSON.stringify(verdict) : `${note}${verdictText(verdict)}` };
}

if (require.main === module) {
  try {
    const [, , ...args] = process.argv;
    const { verdict, text } = main(args);
    process.stdout.write(`${text}\n`);
    process.exitCode = verdict.accepted ? 0 : 1;
  } catch (err) {
    process.stderr.write(`lesson-accept: ${err.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { main };
