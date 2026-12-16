'use strict';

/**
 * Conformance of an MCP server to the broker MCP interface (interface.js):
 * the tool list, then read-only calls whose results are checked against the
 * fields the harness reads (a failed get_quote is a warning: agents read it, and the runner's trail sets its stop
 * against it with the last close as the fallback, so none is required).
 * The contract's tickSize and tickValue must be sane (the harness trades with
 * the broker's tick specs: trading/broker-specs.js); one that differs from the
 * static table backtests and training use is a warning (training would not
 * equal live). Never calls an order tool or writes the journal.
 *
 * The dates it sends (search_trades' startTimestamp) are at the wall clock (`now`), or at the replay
 * clock when there is one: `replayAt` (the configured replay clock, harness-now.js replayAt), else a
 * server that reports replay mode (get_server_config.replay) and its replayed serverTime. Against a
 * replay server (or with a replay clock configured), get_bars must return no bar that closes after that
 * clock (no look-ahead).
 *
 * get_level_flow is optional: a server that lists it must describe its level keys (get_server_config.levelFields, the
 * barFields entry rules) and answer one window ending at its clock (no asOf after a replay clock); a level key it
 * doesn't describe is a warning (the harness never reads it).
 *
 *   checkConformance(mcp, { accountId, symbol, now, replayAt }) -> { ok, results: [{ check, ok, problems }] }
 */

const { TOOLS, validateTools, validateResult, barFieldProblems } = require('./interface');
const { barFieldDocsOf } = require('../trading/broker-fields');
const { tradingDayStart } = require('../trading/clock');
const { validSpec, specMismatch } = require('../trading/broker-specs');
const { parseTicker } = require('./translator');
const { closesAfter } = require('../trading/look-ahead');

async function checkConformance(mcp, { accountId = null, symbol = 'MNQ', now: wall = new Date(), replayAt = null } = {}) {
  const results = [];
  const record = (check, problems) => results.push({ check, ok: problems.length === 0, problems });
  const probe = async (check, name, args, { optional = false } = {}) => {
    try {
      const data = await mcp.call(name, args);
      record(check, validateResult(name, data));
      return data;
    } catch (err) {
      // An optional call may fail for reasons outside the server (no market data feed on the account): a warning.
      if (optional) results.push({ check: `${check} (warning: the harness doesn't need it)`, ok: true, problems: [err.message] });
      else record(check, [err.message]);
      return null;
    }
  };

  let tools;
  try {
    tools = await mcp.listTools();
    record('tools/list: every interface tool, with the input fields the harness sends', validateTools(tools));
  } catch (err) {
    record('tools/list', [err.message]);
    return { ok: false, results };
  }
  const extra = tools.map(t => t.name).filter(n => !TOOLS[n]);
  if (extra.length) results.push({ check: `extra tools (allowed; agents won't use them): ${extra.join(', ')}`, ok: true, problems: [] });

  const config = await probe('get_server_config', 'get_server_config', {});
  // A server's own words for its bar fields (optional): each entry valid, so the harness can print it; a problem names the entry.
  // One the harness would leave out (a meaning too long, more entries than it prints) is a warning: that field prints no meaning.
  if (config && config.barFields !== undefined) {
    record('get_server_config.barFields: each entry a meaning (one line), with per and digits where it divides', barFieldProblems(config.barFields));
    const { dropped } = barFieldDocsOf(config);
    if (dropped.length) results.push({ check: 'get_server_config.barFields (warning: the harness would not print these)', ok: true, problems: dropped });
  }
  const { now, replay } = clockOf(config, { wall, replayAt, record, results });
  const accounts = await probe('list_accounts', 'list_accounts', { onlyActiveAccounts: false });
  const acct = accountId !== null ? Number(accountId) : (Array.isArray(accounts) && accounts[0] ? Number(accounts[0].id) : null);
  const contracts = await probe(`search_contracts ${symbol}`, 'search_contracts', { searchText: symbol, live: false });
  const active = Array.isArray(contracts) ? contracts.find(c => c.activeContract) : null;
  if (Array.isArray(contracts)) record(`search_contracts ${symbol}: an active contract`, active ? [] : [`no activeContract for ${symbol}`]);
  if (active) {
    const one = await probe('get_contract', 'get_contract', { contractId: active.id });
    if (one) {
      const v = validSpec(one);
      record('get_contract: tickSize above 0 and tickValue (USD) from 0.01 to 10,000 (the harness trades with these)', v ? [] : [`tickSize ${one.tickSize}, tickValue ${one.tickValue}`]);
      const t = parseTicker(one.name, now);
      const why = v && t ? specMismatch(t.root, v) : null;
      if (why) results.push({ check: 'get_contract: tick specs match the static table (warning: training would not equal live)', ok: true, problems: [why] });
    }
    const bars = await probe('get_bars (5 one-minute bars)', 'get_bars', { contractId: active.id, unit: 'minute', unitNumber: 1, limit: 5, includePartialBar: false });
    const list = bars && Array.isArray(bars.bars) ? bars.bars : [];
    const ordered = list.every((b, i) => i === 0 || Date.parse(list[i - 1].t) < Date.parse(b.t));
    if (bars) record('get_bars: oldest first', ordered ? [] : ['bars are not oldest first']);
    // A replay server serves only what had closed by its clock: a later bar is look-ahead.
    if (bars && replay) {
      const after = closesAfter(list, now, { stepMs: 60000 });
      record(`get_bars: no bar closes after the replay clock (${now.toISOString()})`, after.length ? [`${after.length} of ${list.length} bar(s) close after it (the first opened ${after[0].t}): look-ahead`] : []);
    }
    await probe('get_quote', 'get_quote', { contractId: active.id }, { optional: true });
    if (tools.some(t => t.name === 'get_level_flow')) await checkLevelTool({ probe, record, results, config, contractId: active.id, price: list.length ? list[list.length - 1].c : null, now, replay });
  }
  if (acct === null) record('an account to read', ['no account: pass --account <id>']);
  else {
    await probe('get_account_snapshot', 'get_account_snapshot', { accountId: acct });
    await probe('list_open_positions', 'list_open_positions', { accountId: acct });
    await probe('list_open_orders', 'list_open_orders', { accountId: acct });
    // Read-only: the trading day's orders, each row's optional fillStamp (a replay server's) checked where present.
    await probe('search_orders (the trading day)', 'search_orders', { accountId: acct, startTimestamp: tradingDayStart(now).toISOString() });
    const day = await probe('search_trades (the trading day)', 'search_trades', { accountId: acct });
    // A catch-up end of day reads the fills since a past day ended: startTimestamp must reach back, not be cut to today.
    const since = tradingDayStart(new Date(now.getTime() - 7 * 86400000)).toISOString();
    const week = await probe(`search_trades since ${since} (startTimestamp)`, 'search_trades', { accountId: acct, startTimestamp: since });
    if (Array.isArray(day) && Array.isArray(week)) {
      record('search_trades: a past startTimestamp is honoured (at least the trading day\'s fills, none before it)', [
        ...(week.length < day.length ? [`${week.length} fill(s) since ${since}, fewer than the trading day's ${day.length}: startTimestamp is narrowed or ignored`] : []),
        ...(week.some(f => Date.parse(f.creationTimestamp) < Date.parse(since)) ? [`fills before ${since}: startTimestamp is ignored`] : []),
      ]);
    }
  }
  await probe('journal_read', 'journal_read', { limit: 1 });
  return { ok: results.every(r => r.ok), results };
}

/** The optional at-level tool: its words, one window ending at the clock, and its shape. */
async function checkLevelTool({ probe, record, results, config, contractId, price, now, replay }) {
  const words = config && config.levelFields;
  record('get_server_config.levelFields: a server with get_level_flow describes its level keys (each a one-line meaning)', words === undefined ? ['no levelFields: its values would be unknown to the harness'] : barFieldProblems(words));
  if (!(typeof price === 'number' && Number.isFinite(price))) return record('get_level_flow: a price to ask about', ['no closed bar gave a price']);
  const since = new Date(now.getTime() - 5 * 60000).toISOString();
  const r = await probe('get_level_flow (the last close, the last 5 minutes)', 'get_level_flow', { contractId, prices: [price], since });
  if (!r) return undefined;
  const problems = [];
  const asOf = Date.parse(r.asOf);
  if (!Array.isArray(r.levels) || r.levels.length !== 1) problems.push(`${Array.isArray(r.levels) ? r.levels.length : 'no'} level entries for 1 price`);
  if (!(asOf >= Date.parse(since))) problems.push(`asOf ${r.asOf} is before since ${since}`);
  if (replay && asOf > now.getTime()) problems.push(`asOf ${r.asOf} is after the replay clock (${now.toISOString()}): look-ahead`);
  record('get_level_flow: one entry per price, a window from since to asOf (never after the clock)', problems);
  // A window asked to end before the clock (`until`: the harness asks up to the decision bar's close) ends there.
  const until = new Date(now.getTime() - 2 * 60000).toISOString();
  const u = await probe('get_level_flow (until 2 minutes before the clock)', 'get_level_flow', { contractId, prices: [price], since, until });
  if (u) record('get_level_flow: a window asked with until ends at or before it', Date.parse(u.asOf) <= Date.parse(until) ? [] : [`asOf ${u.asOf} is after until ${until}: the reply holds prints the bar never saw`]);
  const described = new Set(words && typeof words === 'object' ? Object.keys(words) : []);
  const unknown = Array.isArray(r.levels) ? [...new Set(r.levels.flatMap(e => Object.keys(e || {})).filter(k => k !== 'price' && k !== 'levelPrice' && !described.has(k)))] : [];
  if (unknown.length) results.push({ check: 'get_level_flow (warning: level keys without words are never read)', ok: true, problems: unknown });
  return undefined;
}

/**
 * The time the check dates its requests at: the configured replay clock, else a replay server's
 * serverTime (a replay server without a readable one fails), else the wall clock. { now, replay }.
 */
function clockOf(config, { wall, replayAt, record, results }) {
  const serverReplay = Boolean(config && config.replay === true);
  if (replayAt) {
    const why = serverReplay ? null : 'the server does not report replay mode (get_server_config.replay), yet a replay clock is set';
    results.push({ check: `replay clock: every date sent is at the configured replay clock (${replayAt.toISOString()})`, ok: true, problems: why ? [why] : [] });
    return { now: replayAt, replay: true }; // its bars are judged at the configured clock, whatever the server says
  }
  if (!serverReplay) return { now: wall, replay: false };
  const t = Date.parse(String(config.serverTime || ''));
  if (!Number.isFinite(t)) {
    record('replay clock: a replay server reports its replayed serverTime (get_server_config)', [`serverTime ${JSON.stringify(config.serverTime)} is not a time: the dates sent fall back to the wall clock`]);
    return { now: wall, replay: true };
  }
  const at = new Date(t);
  results.push({ check: `replay clock: every date sent is at the replay server's time (${at.toISOString()})`, ok: true, problems: [] });
  return { now: at, replay: true };
}

module.exports = { checkConformance };
