#!/usr/bin/env node
/**
 * The acceptance function of a candidate change on paired held-out days (scripts/lib/learning/lesson-acceptance.js):
 * blows and risk first, then the combine attempts, net $ and drawdown, the leading read measures, the four outcomes last.
 *
 *   node scripts/lesson-accept.js --input <pairs.json> --account <name> [--json]
 *       --input    { pairs: [{ label, window: { from, to }, base, cand, mc? }], oos?, candidate? } (the shapes the
 *                  module's head states). Only these are read from the file. A pairs[].window is the file's and is
 *                  guarded by the schedule adapter (lesson-days.js judgeWindowsOk); the
 *                  touched days (strong touches) and each day's use are the schedule's, never the file's, and the prior-judgment count is
 *                  the ledger's (PR 5). An `oos` result (with `candidate`) is verified against the look ledger by its
 *                  lookId. The regime labels, day nets, ledger rows and mc outcomes are the file's until PR 4's loader builds them from the run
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

// The schedule adapter (PR 3): the judge's window and each day's use are lesson-days.js's; its touched days are the strong
// touches (the untouched subset is then cleanDays' set: the judge days with no strong touch).
const LESSONS = Object.freeze({ judgeWindowsOk: lessonDays.judgeWindowsOk, lessonDay: lessonDays.lessonDay, touchedDays: w => lessonDays.touchedDays(w, { strength: 'strong' }) });

const ROOT = path.resolve(__dirname, '..');
const USAGE = 'usage: lesson-accept.js --input <pairs.json> --account <name> [--json]';

function parse(argv) {
  const opts = { input: null, account: null, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--input' || a === '--account') {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new Error(`${a}: give its value (${USAGE})`);
      opts[a.replace(/^--/, '')] = argv[i + 1];
      i += 1;
    } else throw new Error(`unknown argument ${a} (${USAGE})`);
  }
  if (!opts.input || !opts.account) throw new Error(USAGE);
  return opts;
}

function main(argv, env = process.env) {
  const opts = parse(argv);
  const input = JSON.parse(fs.readFileSync(path.resolve(opts.input), 'utf8'));
  const account = accountNamed(ROOT, opts.account, env);
  // The look ledger verifies an out-of-sample result's lookId; nothing else of the file is read but the pairs.
  const looks = input.oos === undefined ? undefined : readLedger(ledgerPath(env));
  const verdict = accept({ pairs: input.pairs, account, lessons: LESSONS, ...(input.oos === undefined ? {} : { oos: input.oos, looks, candidate: input.candidate }) });
  return { verdict, text: opts.json ? JSON.stringify(verdict) : verdictText(verdict) };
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
