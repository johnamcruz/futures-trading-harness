'use strict';

/**
 * Where the harness keeps its local state (kill switch, gate log, blackouts,
 * runner state, bar files, backtest results). FTH_HOME moves all of it.
 * Default ~/.futures-trading-harness.
 */

const os = require('os');
const path = require('path');

function expandHome(p, home = os.homedir()) {
  if (p === '~') return home;
  return p.startsWith('~/') ? path.join(home, p.slice(2)) : p;
}

function harnessHome(env = process.env, home = os.homedir()) {
  const configured = String(env.FTH_HOME || '').trim();
  return configured ? path.resolve(expandHome(configured, home)) : path.join(home, '.futures-trading-harness');
}

/**
 * The runner's logs a trading run may read (under <home>/logs/), and no other: why a bar did or didn't fire, the gate's
 * decisions, the runner's own log, the cycle index and the trade and manage cycles' records. Never an end-of-day or
 * premarket record (the reviewers' output and the raw journal reads live there). The head's Read grant, a role's, Qwen's and
 * opencode's external directories take these, so what they may read is one list.
 */
const LOG_READS = Object.freeze(['scans-*.jsonl', 'gate-log.jsonl', 'autotrader-*.log', 'cycles-*.jsonl', 'cycles/*/*-trade.json', 'cycles/*/*-manage.json']);

module.exports = { expandHome, harnessHome, LOG_READS };
