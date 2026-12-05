'use strict';

// Synthetic replay run directories in the real file shapes (manifest, setup record, learning decision, day records with
// fills, initial-risk records, the account's combine record), for the run-pair loader's tests. Tiny, no real data.

const fs = require('fs');
const path = require('path');

// 2023-03-06..10 are five session days inside the schedule's first judge range (not held back).
const DAYS = ['2023-03-06', '2023-03-07', '2023-03-08', '2023-03-09', '2023-03-10'];
const WINDOW = { from: '2023-03-06', to: '2023-03-11' };
const ACCOUNT = { name: 'acct', starting_balance: 100000, max_loss: 3000, max_loss_mode: 'trailing_eod', daily_loss_limit: 2000, daily_loss_soft: 1000, sessions: 3, profit_target: 6000 };
const RUNNER = { harness: 'custom', command: ['true', '{prompt}'], symbols: ['MNQ'], account: '7', timeframe: 3, sessions: ['09:30-15:50@America/New_York'], eodAt: '15:50@America/New_York' };
const PINNED = { stage: null, list: 'window w', seed: null, market: '{}', data: 'd', index: 'without' };

/** Gross P&L of the day's one round trip; the trade costs $1.00 in all (0.50 on each fill). */
const GROSS = [40, -30, 25, 0, 55];

/**
 * A finished run in the real layout. `gross` per day (null: no trade that day). Options: skills (its digest), gate (learning-run.json),
 * record (the account's combine record, default consistent with the fills), finished, startDay, fees (a fill's fee: null is missing).
 */
function makeRun(dir, runId, o = {}) {
  const {
    gross = GROSS, skills = 'v1', gate = { learning: false, role: null, look: null, hideOutcomes: false }, finished = true, days = DAYS, fees = 0.5,
    record = undefined, risk = true, openTrip = false, ended = null, snapshotStatus = 'active', accountName = 'acct', prop = accountName, recordAccount = accountName, split = null, endedStatus = 'passed', runner = RUNNER, end = '2023-03-11T00:00:00.000Z', daysDone = days,
  } = o;
  const home = path.join(dir, runId);
  const runDir = path.join(home, 'replay', runId);
  fs.mkdirSync(path.join(home, 'combine'), { recursive: true });
  fs.mkdirSync(runDir, { recursive: true });
  const w = (f, x) => fs.writeFileSync(f, typeof x === 'string' ? x : JSON.stringify(x));
  w(path.join(runDir, 'manifest.json'), { v: 1, runId, hash: `h-${runId}`, start: '2023-03-06T00:00:00.000Z', end, finished, daysDone });
  w(path.join(runDir, 'setup.json'), { v: 1, runId, configHash: `h-${runId}`, setup: `s-${skills}`, base: `s-${skills}`, fixed: 'f', arm: 'without', pinned: PINNED, documents: { harness: 'H', skills }, code: 'C', config: prop === null ? {} : { prop: JSON.stringify(prop) }, resumes: [] });
  w(path.join(runDir, 'autotrader.json'), runner);
  if (gate) w(path.join(runDir, 'learning-run.json'), gate);
  const risks = [];
  const closes = [];
  let balance = 100000;
  days.forEach((day, i) => {
    const g = gross[i];
    const lines = [];
    if (g !== null && g !== undefined) {
      const order = 100 + i;
      const entry = { id: 10 * i + 1, orderId: order, contractId: 'MNQ', creationTimestamp: `${day}T14:35:00.000Z`, price: 15000, profitAndLoss: null, fees, side: 0, size: 2, voided: false };
      const exit = { id: 10 * i + 2, orderId: order + 1000, contractId: 'MNQ', creationTimestamp: `${day}T15:10:00.000Z`, price: 15010, profitAndLoss: g, fees, side: 1, size: 2, voided: false };
      lines.push({ v: 1, t: `${day}T14:35:00.000Z`, day, kind: 'trade', trades: [entry, ...(openTrip && i === days.length - 1 ? [] : [exit])] });
      if (risk) risks.push({ orderId: order, at: `${day}T14:34:30.000Z`, contractId: 'MNQ', root: 'MNQ', side: 'buy', setup: 's', size: 2, entryType: 'market', plannedEntry: null, stopTicks: 40, targetTicks: null, tickSize: 0.25, tickValue: 0.5, riskPerContract: 20, risk: 40, invalid: null });
    } else lines.push({ v: 1, t: `${day}T14:35:00.000Z`, day, kind: 'trade', trades: [] });
    w(path.join(runDir, `${day}.jsonl`), lines.map(l => `${JSON.stringify(l)}\n`).join(''));
    const pnl = g === null || g === undefined ? 0 : Math.round((g - 2 * (fees || 0)) * 100) / 100;
    balance += pnl;
    closes.push({ day, balance: Math.round(balance * 100) / 100, pnl });
  });
  w(path.join(home, 'initial-risk.jsonl'), risks.map(r => `${JSON.stringify(r)}\n`).join(''));
  const attempt = (list, status) => ({ account: recordAccount, startedAt: `${list[0].day}T00:00:00.000Z`, startDay: list[0].day, days: list, snapshot: { day: list[list.length - 1].day, summary: { status } } });
  if (record !== null && split) {
    w(path.join(home, 'combine', `${accountName}.ended-2023-03-08T00-00-00-000Z.json`), attempt(closes.slice(0, split), endedStatus));
    w(path.join(home, 'combine', `${accountName}.json`), attempt(closes.slice(split), snapshotStatus));
  } else if (record !== null) w(path.join(home, 'combine', `${accountName}.json`), record || attempt(closes, snapshotStatus));
  if (ended) w(path.join(runDir, 'combine.jsonl'), ended.map(l => `${JSON.stringify(l)}\n`).join(''));
  return home;
}

/** A pairRuns-shaped result for the two runs, its starts the days a 3-session attempt can start on. */
const mcFor = (starts = null) => (a, b) => ({
  runs: { a: a.runId, b: b.runId }, account: 'acct', blows: { a: 0, b: 0 }, diff: { real: {}, resampled: {} },
  starts: (starts || DAYS.filter((_, i) => i < DAYS.length - ACCOUNT.sessions)).map(start => ({ start, a: 'timeout', b: 'timeout' })), inputs: { sessions: 3, days: DAYS.length, every: 1 },
});

const zlib = require('zlib');

/**
 * A run's bars archive (session/bars-archive.js's file shape: one gzip member per day, a line per bar): `history` weekdays of
 * `perDay` 3-minute bars before the run's days and on them, a day's range `ranges[day]` (default 10), `partial` days holding one bar, `late` a bar closing at the session start.
 */
function writeBars(runDir, { from, to, ranges = {}, late = {}, partial = [], perDay = 6, symbol = 'MNQ' }) {
  for (let t = Date.parse(`${from}T00:00:00Z`); t < Date.parse(`${to}T00:00:00Z`); t += Date.parse('1970-01-02T00:00:00Z')) {
    const day = new Date(t).toISOString().slice(0, 10);
    if ([0, 6].includes(new Date(t).getUTCDay())) continue;
    const n = partial.includes(day) ? 1 : perDay;
    const lines = Array.from({ length: n }, (_, i) => {
      const at = new Date(t + (14 * 60 + 30 + 3 * i) * 60000).toISOString();
      return JSON.stringify({ symbol, contractId: 'C', minutes: 3, bar: { t: at, o: 100, h: 100 + (i === 0 ? ranges[day] || 10 : 1), l: 100, c: 100 } });
    });
    // a bar closing at the 18:00 New York session start belongs to the NEXT trading day (its range `late[day]`)
    if (late[day]) lines.push(JSON.stringify({ symbol, contractId: 'C', minutes: 3, bar: { t: `${day}T22:57:00.000Z`, o: 100, h: 100 + late[day], l: 100, c: 100 } }));
    fs.writeFileSync(path.join(runDir, `bars-${day}.jsonl.gz`), zlib.gzipSync(`${lines.join('\n')}\n`));
  }
}

module.exports = { writeBars, DAYS, WINDOW, ACCOUNT, RUNNER, GROSS, makeRun, mcFor };
