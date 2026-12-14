'use strict';

/**
 * Whether a replay's broker serves flow (the owner, 2026-12-13: an old server build against a rebuilt store
 * serves every bar's flow null, and a run would read it as "no flow" in silence). At a fresh start the driver
 * (replay/driver.js) reads the bars of one trading day inside the run's window, on a server started as the driver starts
 * it but on a scratch state folder (as data-gaps.js scratchServerConfig), and refuses the run when its bars carry a
 * `flow` field (the server serves flow: its default for get_bars, set by the broker's own settings) and every one
 * is null or incomplete (`complete: false`). Interface fields only (docs/BROKER-MCP-INTERFACE.md get_bars `flow`,
 * get_server_config `dataGaps`). Bars with no `flow` field (flow off) are never judged. The day is the window's
 * first trading day with bars and flow: a day the server lists without bars, or with bars but no flow, is never read.
 *
 *   MESSAGE                                the refusal's words
 *   flowProblem(bars)                      MESSAGE, or null (served, or flow off, or no bars) (pure)
 *   checkDay(run, { dataGaps, flowOnly })  the trading day read ({ day, start }), or null (pure)
 *   readSpan(d, run)                       { from, to, clock } ISO: the trading day (its start to a day on), inside the
 *                                          run's window (a window shorter than the day: its part of it); the clock at its
 *                                          end (pure)
 *   readFlowDay(run, root, env)            { day, bars } from a scratch server, or null (no such day)
 *   flowServedForRun({ read, log })        the day read, or null; throws "replay refused: MESSAGE (...)"
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { tradingDays } = require('./schedule');
const { MINUTE } = require('../backtest/data'); // ms in a minute
const { DAY } = require('../learning/splits'); // and in a day

const MESSAGE = 'the broker serves no flow on its bars: check the server build matches its data';
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

function flowProblem(bars) {
  const carrying = (Array.isArray(bars) ? bars : []).filter(b => isObj(b) && Object.prototype.hasOwnProperty.call(b, 'flow'));
  if (!carrying.length) return null;
  return carrying.some(b => isObj(b.flow) && b.flow.complete !== false) ? null : MESSAGE;
}

function checkDay(run, { dataGaps = [], flowOnly = [] } = {}) {
  const skip = new Set([...(dataGaps || []), ...(flowOnly || [])]);
  return tradingDays(run.cfg, { start: run.start, end: run.end, dataGaps }).find(d => !d.skipped && !skip.has(d.day)) || null;
}

function readSpan(d, run) {
  // From the trading day's start (the evening before) to a day on, inside the window.
  const from = Math.max(d.start.getTime(), run.start.getTime());
  const to = Math.min(d.start.getTime() + DAY, run.end.getTime());
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), clock: new Date(to).toISOString() };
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
      const g = require('./data-gaps').gapsOf(await a.serverConfig(), run);
      const d = checkDay(run, { dataGaps: [...(run.dataGaps || []), ...(g.days || [])], flowOnly: g.flowOnly || [] });
      if (!d) return null;
      const span = readSpan(d, run);
      at(span.clock);
      const c = await a.activeContract(run.cfg.symbols[0]);
      // The closed bars up to the span's end, as the runner reads them each cycle (adapter closedBars), from its start.
      const minutes = run.cfg.timeframe || 1;
      const limit = Math.max(1, Math.ceil((Date.parse(span.to) - Date.parse(span.from)) / (minutes * MINUTE)));
      const bars = await a.closedBars(c.id, { minutes, limit, now: new Date(span.to) });
      return { day: d.day, bars: (Array.isArray(bars) ? bars : []).filter(b => Date.parse(b && b.t) >= Date.parse(span.from)) };
    });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

async function flowServedForRun({ read, log = () => {} }) {
  const got = await read();
  if (!got || !got.day) { log('flow not checked: no trading day with bars and flow in the window'); return null; }
  const problem = flowProblem(got.bars);
  if (problem) throw new Error(`replay refused: ${problem} (${got.day}: ${(got.bars || []).length} bars, none with flow)`);
  return got.day;
}

module.exports = { MESSAGE, flowProblem, checkDay, readSpan, readFlowDay, flowServedForRun };
