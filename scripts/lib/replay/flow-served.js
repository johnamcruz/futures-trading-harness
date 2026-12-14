'use strict';

/**
 * Whether a replay's broker serves flow on its bars (the owner, 2026-12-13: an old server build against a rebuilt store
 * serves every bar's flow null, and a run would read it as "no flow" in silence). At a fresh start the driver
 * (replay/driver.js) reads, on a server started as the driver starts it but on a scratch state folder (as data-gaps.js
 * scratchServerConfig), the window's trading days in order, once (a day the server's `dataGaps` lists without bars,
 * or with bars but no flow, is never read), every run symbol on each day before the next, so the scratch clock only
 * moves forward; a symbol is done on its first day with bars. It refuses the run when a symbol's bars carry a `flow`
 * field (the server serves flow: its default for get_bars) and every one is null or incomplete (`complete: false`):
 * fail closed, whatever the symbol (a root the server serves from a series without flow, a CSV, is refused too). A
 * deliberate run without flow sets `flowCheck: "off"` in its replay config (replay/config.js: in its config hash,
 * shown by the training preflight), and the driver skips the check with a log line. Interface fields only
 * (docs/BROKER-MCP-INTERFACE.md get_bars `flow`, get_server_config `dataGaps`). Bars with no `flow` field (flow off)
 * are never judged; a symbol with no bars in the window is logged, never refused. A read that fails or times out
 * refuses with its reason.
 *
 *   MESSAGE                                the refusal's words
 *   flowProblem(bars)                      MESSAGE, or null (served, or flow off, or no bars) (pure)
 *   candidateDays(run, { dataGaps, flowOnly })   the window's trading days that can be read, in order (pure)
 *   readSpan(d, run)                       { from, to, clock } ISO: the trading day (its start to a day on), inside the
 *                                          run's window; the clock at its end (pure)
 *   scanFlow({ symbols, days, readBars, setClock })   [{ symbol, day, bars }]: the days in order once, setClock(d) then
 *                                          readBars(symbol, d) for each symbol not done yet (day null: no bars)
 *   readFlowDay(run, root, env, { timeoutMs, tmpRoot })   { results } from a scratch server, each call timed out at
 *                                          TIMEOUT_MS (config/replay.json flowCheck.timeoutMs, pinned); its scratch folder
 *                                          removed after, best effort (a server still writing may leave it)
 *   sweepStale(tmpRoot, nowMs)             removes scratch folders older than a day (each check runs it first); never throws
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
const OPT_OUT = 'set flowCheck: "off" in the replay config for a run without flow';
const TIMEOUT_MS = require('../tunables').replay().flowCheck.timeoutMs; // config/replay.json flowCheck.timeoutMs (pinned)
const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

function flowProblem(bars) {
  const carrying = (Array.isArray(bars) ? bars : []).filter(b => isObj(b) && Object.prototype.hasOwnProperty.call(b, 'flow'));
  if (!carrying.length) return null;
  return carrying.some(b => isObj(b.flow) && b.flow.complete !== false) ? null : MESSAGE;
}


function candidateDays(run, { dataGaps = [], flowOnly = [] } = {}) {
  const skip = new Set([...(dataGaps || []), ...(flowOnly || [])]);
  return tradingDays(run.cfg, { start: run.start, end: run.end, dataGaps }).filter(d => !d.skipped && !skip.has(d.day));
}


function readSpan(d, run) {
  // From the trading day's start (the evening before) to a day on, inside the window.
  const from = Math.max(d.start.getTime(), run.start.getTime());
  const to = Math.min(d.start.getTime() + DAY, run.end.getTime());
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), clock: new Date(to).toISOString() };
}

async function scanFlow({ symbols, days, readBars, setClock }) {
  const found = new Map();
  for (const d of days) {
    const left = symbols.filter(sym => !found.has(sym));
    if (!left.length) break;
    await setClock(d);
    for (const sym of left) {
      const bars = await readBars(sym, d);
      if (Array.isArray(bars) && bars.length) found.set(sym, { symbol: sym, day: d.day, bars });
    }
  }
  return symbols.map(sym => found.get(sym) || { symbol: sym, day: null, bars: [] });
}

const SCRATCH = 'fth-flow-served-';

/** Best effort: remove the scratch folders under tmpRoot older than a day (a server that wrote after its check). */
function sweepStale(tmpRoot, nowMs) {
  let names;
  try { names = fs.readdirSync(tmpRoot); } catch (_err) { return; }
  for (const name of names.filter(n => n.startsWith(SCRATCH))) {
    const dir = path.join(tmpRoot, name);
    try { if (nowMs - fs.statSync(dir).mtimeMs > DAY) fs.rmSync(dir, { recursive: true, force: true }); } catch (_err) { /* best effort */ }
  }
}

async function readFlowDay(run, root, env, { timeoutMs = TIMEOUT_MS, tmpRoot = os.tmpdir() } = {}) {
  sweepStale(tmpRoot, Date.now());
  const scratch = fs.mkdtempSync(path.join(tmpRoot, SCRATCH));
  let adapter = null;
  try {
    fs.mkdirSync(path.join(scratch, 'broker'));
    const paths = { clockFile: path.join(scratch, 'clock.json'), brokerDir: path.join(scratch, 'broker'), journal: path.join(scratch, 'broker', 'journal.jsonl') };
    const { broker, brokers } = require('../broker/config').loadBrokers(env);
    const brokersFile = path.join(scratch, 'brokers.json');
    fs.writeFileSync(brokersFile, JSON.stringify({ broker, brokers }));
    const at = clock => fs.writeFileSync(paths.clockFile, JSON.stringify({ now: clock }));
    at(run.start.toISOString());
    const driven = require('./config').serverEnv({ ...env, FTH_HOME: scratch, FTH_BROKERS_FILE: brokersFile }, run, paths);
    // Its own call timeout (a cold get_bars can be slow): it bounds every call, so a refusal never waits on the server.
    adapter = require('../broker/adapter').openAdapter({ root, env: driven, timeoutMs });
    const a = adapter;
    return await (async () => {
      const g = require('./data-gaps').gapsOf(await a.serverConfig(), run);
      const days = candidateDays(run, { dataGaps: [...(run.dataGaps || []), ...(g.days || [])], flowOnly: g.flowOnly || [] });
      const minutes = run.cfg.timeframe || 1;
      const symbols = run.cfg.symbols || [];
      const ids = new Map();
      for (const sym of symbols) ids.set(sym, (await a.activeContract(sym)).id);
      // The closed bars of each day, as the runner reads them each cycle (adapter closedBars), from the day's start.
      const results = await scanFlow({
        symbols, days,
        setClock: d => at(readSpan(d, run).clock),
        readBars: async (sym, d) => {
          const span = readSpan(d, run);
          const limit = Math.max(1, Math.ceil((Date.parse(span.to) - Date.parse(span.from)) / (minutes * MINUTE)));
          const bars = await a.closedBars(ids.get(sym), { minutes, limit, now: new Date(span.to) });
          return (Array.isArray(bars) ? bars : []).filter(x => Date.parse(x && x.t) >= Date.parse(span.from));
        },
      });
      return { results };
    })();
  } finally {
    // Best effort: the server is stopped, never waited for; a folder it writes to after this is swept by a later check.
    if (adapter) adapter.close();
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (_err) { /* swept later */ }
  }
}

async function flowServedForRun({ read, log = () => {} }) {
  let got;
  try {
    got = await read();
  } catch (err) {
    const why = String((err && err.message) || err).split('\n')[0];
    if (/no answer in|timed? ?out/i.test(why)) throw new Error(`replay refused: the flow check got no answer from the broker in time (${why}): check the server is running and serves its data; ${OPT_OUT}`, { cause: err });
    throw new Error(`replay refused: the flow check could not read the broker (${why}); ${OPT_OUT}`, { cause: err });
  }
  const results = got && Array.isArray(got.results) ? got.results : [];
  const checked = [];
  for (const r of results) {
    if (!r.day) { log(`${r.symbol}: flow not checked: no bars in the window`); continue; }
    if (flowProblem(r.bars)) throw new Error(`replay refused: ${MESSAGE} (${r.symbol} ${r.day}: ${(r.bars || []).length} bars, none with flow); ${OPT_OUT}`);
    checked.push(`${r.symbol} ${r.day}`);
  }
  return checked;
}

module.exports = { MESSAGE, TIMEOUT_MS, flowProblem, sweepStale, candidateDays, readSpan, scanFlow, readFlowDay, flowServedForRun };
