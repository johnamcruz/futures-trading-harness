#!/usr/bin/env node
/**
 * The R ledger: every round trip's R on its initial risk, and the metrics by side, setup and market condition.
 *
 *   node scripts/r-ledger.js (--fills <fills.json> | --run <replay run dir>) [--risk <initial-risk.jsonl> | --home <harness home>]
 *   (with --run the home defaults to the run's own: <home>/replay/<run id>)
 *                            [--labels <day -> condition .json>] [--rows] [--json <out>]
 *       --fills   the broker's search_trades fills (a JSON list); --run a replay run's recorded fills
 *       --risk    the initial-risk records (default <home>/initial-risk.jsonl); --home the run's harness home
 *       --labels  a market-condition label per trading day (reporting only: nothing decides on it)
 *       --rows    print each trade; --json write { rows, invalid, open } too
 *
 * A trade with no initial-risk record is INVALID: listed with its net, never estimated, in no metric. The logic is in
 * scripts/lib/trading/r-ledger.js and initial-risk.js (docs/TRAINING.md, "The R ledger").
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { harnessHome } = require('./lib/paths');
const { readInitialRisk } = require('./lib/trading/initial-risk');
const { buildLedger, fillsOfRun, ledgerText } = require('./lib/trading/r-ledger');

const USAGE = 'usage: r-ledger.js (--fills <fills.json> | --run <replay run dir>) [--risk <initial-risk.jsonl> | --home <harness home>] [--labels <file.json>] [--rows] [--json <out>]';
const VALUE_FLAGS = ['--fills', '--run', '--risk', '--home', '--labels', '--json'];

function parse(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--rows') opts.rows = true;
    else if (VALUE_FLAGS.includes(a)) {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new Error(`${a}: give its value (${USAGE})`);
      opts[a.replace(/^--/, '')] = argv[i + 1];
      i += 1;
    } else throw new Error(`unknown argument ${a} (${USAGE})`);
  }
  return opts;
}

function main(argv, env = process.env) {
  const opts = parse(argv);
  if (Boolean(opts.fills) === Boolean(opts.run)) throw new Error(`give exactly one of --fills and --run (${USAGE})`);
  const fills = opts.fills ? JSON.parse(fs.readFileSync(opts.fills, 'utf8')) : fillsOfRun(require('./lib/replay/store').readRun(path.resolve(opts.run)).days);
  const riskFile = opts.risk || path.join(opts.home || (opts.run ? path.resolve(opts.run, '..', '..') : harnessHome(env)), 'initial-risk.jsonl');
  const labels = opts.labels ? JSON.parse(fs.readFileSync(opts.labels, 'utf8')) : {};
  const ledger = buildLedger({ fills, records: readInitialRisk(riskFile), labels });
  const lines = [ledgerText(ledger)];
  if (opts.rows) for (const r of ledger.rows) lines.push(`${r.entryAt} ${r.side} ${r.size} ${r.setup} [${r.condition}] stop ${r.stopTicks}t risk ${r.risk} USD planned ${r.plannedR === null ? 'n/a' : `${r.plannedR}R`} net ${r.net} USD, ${r.R}R${r.costMissing ? ' (cost missing)' : ''}`);
  if (opts.json) fs.writeFileSync(opts.json, `${JSON.stringify(ledger, null, 1)}\n`);
  return lines.join('\n');
}

if (require.main === module) {
  const [, , ...args] = process.argv;
  try {
    process.stdout.write(`${main(args)}\n`);
  } catch (err) {
    process.stderr.write(`r-ledger: ${err.message}\n`);
    process.exit(1);
  }
}

module.exports = { main };
