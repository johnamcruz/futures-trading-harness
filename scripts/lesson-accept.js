#!/usr/bin/env node
/**
 * The acceptance function of a candidate change on paired held-out days (scripts/lib/learning/lesson-acceptance.js):
 * blows and risk first, then the combine attempts, net $ and drawdown, the leading read measures, the four outcomes last.
 *
 *   node scripts/lesson-accept.js --input <pairs.json> --account <name> [--json]
 *       --input    { pairs: [{ label, window: { from, to }, base, cand, mc? }], oos?, lessonDays? } (the shapes the
 *                  module's head states: day nets and blown flags, the R ledger of each arm, pairRuns' result)
 *       --account  the account profile (accounts/<name>/ACCOUNT.md): its max loss and sessions are read from it
 *       --json     print the verdict as JSON
 *   The schedule's reserved days (learning.reserved, when it names any) are passed through. Exit 0 when the candidate
 *   is accepted (a screen or better), 1 when not (no claim, a veto, a harm or a refusal) or on a usage error: a report for the loop and
 *   for a person, never a gate on anything that trades.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { accept, verdictText } = require('./lib/learning/lesson-acceptance');
const { accountNamed } = require('./lib/trading/accounts');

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
  const reserved = require('./lib/schedule').current().learning.reserved; // PR 3 adds it; absent today: none
  const verdict = accept({ ...input, account, ...(reserved === undefined ? {} : { reserved }) });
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
