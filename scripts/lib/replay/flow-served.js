'use strict';

/**
 * Whether a replay's broker serves flow on its bars (the owner, 2026-12-13: an old server build against a rebuilt store
 * serves every bar's flow null, and a run would read it as "no flow" in silence). At a fresh start the driver
 * (replay/driver.js) reads, on a server started as the driver starts it but on a scratch state folder (as data-gaps.js
 * scratchServerConfig), the bars of each run symbol whose root the server stores (a root its get_server_config
 * `dataGaps` names: "per contract root it serves"; a root it keeps no store for, a CSV series, is never judged), on
 * the window's first trading day with bars (a day the server lists without bars, or with bars but no flow, is never
 * read; a day that answers no bars moves to the next, each trading day of the window at most once). It refuses the run
 * when a symbol's bars carry a `flow` field (the server serves flow: its default for get_bars) and every one is null or
 * incomplete (`complete: false`). Interface fields only (docs/BROKER-MCP-INTERFACE.md get_bars `flow`,
 * get_server_config `dataGaps`). Bars with no `flow` field (flow off) are never judged; a symbol with no bars in the
 * window is logged, never refused. A read that fails or times out refuses with its reason.
 *
 *   MESSAGE                                the refusal's words
 *   flowProblem(bars)                      MESSAGE, or null (served, or flow off, or no bars) (pure)
 *   storedSymbols(config, run)             the run's symbols whose root the server's dataGaps names (pure)
 *   candidateDays(run, { dataGaps, flowOnly })   the window's trading days that can be read, in order (pure)
 *   checkDay(run, gaps)                    the first of them, or null (pure)
 *   readSpan(d, run)                       { from, to, clock } ISO: the trading day (its start to a day on), inside the
 *                                          run's window; the clock at its end (pure)
 *   firstDayWithBars(days, readBars)       { day, bars } of the first day whose readBars(d) has bars, or null
 *   readFlowDay(run, root, env)            { results: [{ symbol, day, bars }] } from a scratch server (day null: no bars)
 *   flowServedForRun({ read, log })        ['<symbol> <day>'] checked; throws "replay refused: ..." on a symbol
 *                                          without flow, or a read that fails
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { tradingDays } = require('./schedule');
const { MINUTE } = require('../backtest/data'); // ms in a minute
const { DAY } = require('../learning/splits'); // and in a day

const MESSAGE = 'the broker serves no flow on its bars: check the server build matches its data';
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const rootOf = symbol => String(symbol).split(':')[0].toUpperCase();

function flowProblem(bars) {
  const carrying = (Array.isArray(bars) ? bars : []).filter(b => isObj(b) && Object.prototype.hasOwnProperty.call(b, 'flow'));
  if (!carrying.length) return null;
  return carrying.some(b => isObj(b.flow) && b.flow.complete !== false) ? null : MESSAGE;
}

function storedSymbols(config, run) {
  const stored = isObj(config) && isObj(config.dataGaps) ? new Set(Object.keys(config.dataGaps).map(r => r.toUpperCase())) : new Set();
  return (run.cfg.symbols || []).filter(s => stored.has(rootOf(s)));
}

function candidateDays(run, { dataGaps = [], flowOnly = [] } = {}) {
  const skip = new Set([...(dataGaps || []), ...(flowOnly || [])]);
  return tradingDays(run.cfg, { start: run.start, end: run.end, dataGaps }).filter(d => !d.skipped && !skip.has(d.day));
}

const checkDay = (run, gaps) => candidateDays(run, gaps)[0] || null;

function readSpan(d, run) {
  // From the trading day's start (the evening before) to a day on, inside the window.
  const from = Math.max(d.start.getTime(), run.start.getTime());
  const to = Math.min(d.start.getTime() + DAY, run.end.getTime());
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), clock: new Date(to).toISOString() };
}

async function firstDayWithBars(days, readBars) {
  for (const d of days) {
    const bars = await readBars(d);
    if (Array.isArray(bars) && bars.length) return { day: d.day, bars };
  }
  return null;
}

async function readFlowDay(run, root, env) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fth-flow-served-'));
  try {
    fs.mkdirSync(path.join(scratch, 'broker'));
    const paths = { clockFile: path.join(scratch, 'clock.json'), brokerDir: path.join(scratch, 'broker'), journal: path.join(scratch, 'broker', 'journal.jsonl') };
    const { broker, brokers } = require('../broker/config').loadBrokers(env);
    const brokersFile = path.join(scratch, 'brokers.json');
    fs.writeFileSync(brokersFile, JSON.stringify({ broker, brokers }));
    const at = clock => fs.writeFileSync(paths.clockFile, JSON.stringify({ now: clock }));
    at(run.start.toISOString());
    const driven = require('./config').serverEnv({ ...env, FTH_HOME: scratch, FTH_BROKERS_FILE: brokersFile }, run, paths);
    const { withAdapter } = require('../broker/adapter');
    return await withAdapter({ root, env: driven }, async a => {
      const config = await a.serverConfig();
      const g = require('./data-gaps').gapsOf(config, run);
      const days = candidateDays(run, { dataGaps: [...(run.dataGaps || []), ...(g.days || [])], flowOnly: g.flowOnly || [] });
      const minutes = run.cfg.timeframe || 1;
      const results = [];
      for (const symbol of storedSymbols(config, run)) {
        const c = await a.activeContract(symbol);
        // The closed bars of the day, as the runner reads them each cycle (adapter closedBars), from the day's start.
        const got = await firstDayWithBars(days, async d => {
          const span = readSpan(d, run);
          at(span.clock);
          const limit = Math.max(1, Math.ceil((Date.parse(span.to) - Date.parse(span.from)) / (minutes * MINUTE)));
          const bars = await a.closedBars(c.id, { minutes, limit, now: new Date(span.to) });
          return (Array.isArray(bars) ? bars : []).filter(b => Date.parse(b && b.t) >= Date.parse(span.from));
        });
        results.push({ symbol, day: got ? got.day : null, bars: got ? got.bars : [] });
      }
      return { results };
    });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

async function flowServedForRun({ read, log = () => {} }) {
  let got;
  try {
    got = await read();
  } catch (err) {
    const why = String((err && err.message) || err).split('\n')[0];
    if (/no answer in|timed? ?out/i.test(why)) throw new Error(`replay refused: the flow check got no answer from the broker in time (${why}): check the server is running and serves its data`, { cause: err });
    throw new Error(`replay refused: the flow check could not read the broker (${why})`, { cause: err });
  }
  const results = got && Array.isArray(got.results) ? got.results : [];
  if (!results.length) { log('flow not checked: the server stores no flow for this run\'s symbols'); return []; }
  const checked = [];
  for (const r of results) {
    if (!r.day) { log(`${r.symbol}: flow not checked: no bars in the window`); continue; }
    if (flowProblem(r.bars)) throw new Error(`replay refused: ${MESSAGE} (${r.symbol} ${r.day}: ${(r.bars || []).length} bars, none with flow)`);
    checked.push(`${r.symbol} ${r.day}`);
  }
  return checked;
}

module.exports = { MESSAGE, flowProblem, storedSymbols, candidateDays, checkDay, readSpan, firstDayWithBars, readFlowDay, flowServedForRun };
