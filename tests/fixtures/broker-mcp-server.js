'use strict';

/**
 * A fake broker MCP server that implements the broker MCP interface
 * (scripts/lib/brokers/interface.js) over an in-memory account, for tests of
 * the conformance checker and the runner's broker client. MCP over stdio,
 * newline-delimited JSON-RPC. Env: FAKE_DROP (comma-separated tools to leave
 * out), FAKE_JOURNAL (the journal file it writes), FAKE_NEWEST_FIRST (bars newest
 * first, as a non-conforming server would), FAKE_LIVE_BARS (three 1-minute bars,
 * the newest closed seconds ago), FAKE_FLAT (no position or order),
 * FAKE_CALLS (a file it appends each tool call's name to), FAKE_ARGS (a file it
 * appends each call's name and arguments to, as JSON lines), FAKE_TRADING_OFF
 * (get_server_config reports trading disabled), FAKE_BAR_FIELDS (JSON: its barFields), FAKE_TICK (JSON merged into the
 * MNQ contracts: another tickSize or tickValue), FAKE_BARS (a JSON file of bars that
 * get_bars serves as they are, the server's own extra fields included, as a server whose
 * settings add fields to its bars; with FAKE_BARS_FROM_START, only those from startTime on), FAKE_BALANCE (the
 * account's balance, default 50000), FAKE_REPLAY_NOW (an ISO time: a replay server at that time:
 * get_server_config reports replay: true and it as serverTime, and get_bars serves only the bars closed by
 * it), FAKE_REPLAY_LEAK (get_bars serves bars after the clock too, as a non-conforming replay server
 * would: with FAKE_REPLAY_NOW, every bar; with FAKE_BARS, those of the hour after endTime). FAKE_MAX_ORDER, FAKE_MAX_POSITION and FAKE_MAX_DAILY: the limits
 * get_server_config reports (else 1, 2 and 500). FAKE_LEVEL (JSON: { fields, values, complete?, late? }): it serves
 * get_level_flow (listed only then): each asked price gets `values`, `fields` are its levelFields, `complete` (default
 * true) its flag, `late` an asOf an hour after its clock (a non-conforming replay server), `early` one an hour before (before since), `ignoreUntil` a window that ignores `until`; without FAKE_LEVEL the tool is
 * not listed, as a server without the data.
 */

const fs = require('fs');
const { TOOLS } = require('../../scripts/lib/broker/interface');
const { tradingDayStart } = require('../../scripts/lib/trading/clock');

const MNQ = 'fake:MNQ:Z26';
// The server's clock: its replayed time (FAKE_REPLAY_NOW), else (unset or not a time) the wall clock.
const clock = () => (Number.isFinite(Date.parse(process.env.FAKE_REPLAY_NOW || '')) ? new Date(process.env.FAKE_REPLAY_NOW) : new Date());
// Its one fill is in the trading day the server starts in (at its start time), never a fixed calendar date:
// a dated fill ages out of the windows the harness reads (the trading day, a week back) as the calendar moves on.
const FILL_AT = clock().toISOString();
const drop = new Set(String(process.env.FAKE_DROP || '').split(',').filter(Boolean));
const state = {
  accounts: [{ id: 7, name: 'FAKE-50K', balance: Number(process.env.FAKE_BALANCE || 50000), canTrade: true, mcpTradingAllowed: true }],
  contracts: [
    { id: MNQ, name: 'MNQZ6', description: 'Micro E-mini Nasdaq-100', tickSize: 0.25, tickValue: 0.5, activeContract: true },
    { id: 'fake:MNQ:H27', name: 'MNQH7', tickSize: 0.25, tickValue: 0.5, activeContract: false },
  ].map(c => ({ ...c, ...JSON.parse(process.env.FAKE_TICK || '{}') })),
  positions: process.env.FAKE_FLAT ? [] : [{ id: 1, accountId: 7, contractId: MNQ, creationTimestamp: '2026-10-07T14:01:00Z', type: 1, size: 1, averagePrice: 21500 }],
  orders: process.env.FAKE_FLAT ? [] : [{ id: 9, accountId: 7, contractId: MNQ, creationTimestamp: FILL_AT, status: 1, type: 4, side: 1, size: 1, stopPrice: 21480, limitPrice: null }],
  fills: [{ id: 3, orderId: 8, accountId: 7, contractId: MNQ, creationTimestamp: FILL_AT, price: 21500, profitAndLoss: null, fees: 0.37, side: 0, size: 1, voided: false }],
  calls: [],
};
// n bars of the requested size (default one minute), the newest opening at 13:00 + n - 1 minutes on 2026-10-07:
// one-minute bars run 13:00, 13:01, ...; longer ones end at the same bar, one bar size apart.
let liveBase = null;
const bars = (n, step = 60000) => Array.from({ length: n }, (_, k) => {
  const c = 21500 + k;
  return { t: new Date(Date.parse('2026-10-07T13:00:00Z') + (n - 1) * 60000 - (n - 1 - k) * step).toISOString(), o: c, h: c + 1, l: c - 1, c, v: 10 };
});
const journal = entry => {
  if (process.env.FAKE_JOURNAL) fs.appendFileSync(process.env.FAKE_JOURNAL, `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`);
};
const ok = { success: true, errorCode: 0, errorName: 'Success', errorMessage: null };

const LEVEL = process.env.FAKE_LEVEL ? JSON.parse(process.env.FAKE_LEVEL) : null;
const HANDLERS = {
  get_level_flow: a => {
    // `until` ends the window (never after the clock), unless `ignoreUntil` (a non-conforming server).
    const end = a.until && !LEVEL.ignoreUntil ? Math.min(Date.parse(a.until), clock().getTime()) : clock().getTime();
    const asOf = new Date(end + (LEVEL.late ? 3600000 : 0) - (LEVEL.early ? 3600000 : 0)).toISOString();
    return { contractId: a.contractId, since: a.since, asOf, tickSize: 0.25, bandTicks: a.bandTicks ?? 2, complete: LEVEL.complete !== false, normal: null, levels: (a.prices || []).map(p => ({ price: p, levelPrice: Math.round(p * 4) / 4, ...LEVEL.values })) };
  },
  get_server_config: () => ({ apiUrl: process.env.FAKE_BROKER_API_URL || 'https://api.fake-broker.test', tradingEnabled: !process.env.FAKE_TRADING_OFF, maxOrderSize: Number(process.env.FAKE_MAX_ORDER) || 1, maxPositionSize: Number(process.env.FAKE_MAX_POSITION) || 2, maxDailyLoss: process.env.FAKE_MAX_DAILY ? Number(process.env.FAKE_MAX_DAILY) : 500, allowedAccountIds: process.env.FAKE_SERVER_ACCOUNTS ? process.env.FAKE_SERVER_ACCOUNTS.split(',').map(Number) : [7], allowedSymbols: ['MNQ'], journalPath: '/tmp/j.jsonl', tradingDayStartedAt: '2026-10-06T22:00:00Z', serverTime: new Date().toISOString(), ...(process.env.FAKE_BAR_FIELDS ? { barFields: JSON.parse(process.env.FAKE_BAR_FIELDS) } : {}), ...(LEVEL && LEVEL.fields !== undefined ? { levelFields: LEVEL.fields } : {}), ...(process.env.FAKE_REPLAY_NOW ? { replay: true, serverTime: process.env.FAKE_REPLAY_NOW } : {}) }),
  list_accounts: () => state.accounts,
  get_account_snapshot: a => ({ account: state.accounts.find(x => x.id === a.accountId) || null, positions: state.positions, openOrders: state.orders, today: { realizedNetPnL: 0 } }),
  search_contracts: a => state.contracts.filter(c => c.name.startsWith(String(a.searchText).toUpperCase())),
  list_available_contracts: () => state.contracts,
  get_contract: a => state.contracts.find(c => c.id === a.contractId) || null,
  get_bars: a => {
    if (process.env.FAKE_BARS) {
      // FAKE_REPLAY_LEAK: the bars of the hour after endTime too (a replay server leaking the future).
      const end = a.endTime ? Date.parse(a.endTime) + (process.env.FAKE_REPLAY_LEAK ? 3600000 : 0) : Infinity;
      // FAKE_BARS_FROM_START: startTime bounds the bars too, as a server paging through history does.
      const start = process.env.FAKE_BARS_FROM_START && a.startTime ? Date.parse(a.startTime) : -Infinity;
      const list = JSON.parse(fs.readFileSync(process.env.FAKE_BARS, 'utf8')).filter(b => Date.parse(b.t) <= end && Date.parse(b.t) >= start).slice(-(a.limit || 100));
      return { contractId: a.contractId, barSize: `${a.unitNumber || 5} ${a.unit || 'minute'}`, count: list.length, bars: list };
    }
    if (process.env.FAKE_LIVE_BARS) {
      // The newest 1-minute bar closed 5 seconds ago.
      // (kept for 2 s: the pages of one read, a few ms apart, see the same bars)
      if (!liveBase || Date.now() - liveBase.at > 2000) liveBase = { at: Date.now(), lastOpen: Date.now() - 65000 };
      const { lastOpen } = liveBase;
      // Only those inside the call's window, as the interface says (a call paging back through history gets none of them).
      const end = a.endTime ? Date.parse(a.endTime) : Infinity;
      const start = a.startTime ? Date.parse(a.startTime) : -Infinity;
      const live = [2, 1, 0].map(k => ({ t: new Date(lastOpen - k * 60000).toISOString(), o: 1, h: 2, l: 0, c: 1 + k, v: 10 })).filter(b => Date.parse(b.t) <= end && Date.parse(b.t) >= start);
      return { contractId: a.contractId, barSize: '1 minute', count: live.length, bars: live };
    }
    const step = (a.unit === 'day' ? 1440 : Number(a.unitNumber) || 1) * 60000;
    const all = bars(Math.min(a.limit || 100, 300), step);
    const end = a.endTime ? Date.parse(a.endTime) : Infinity;
    // A replay server: only the bars closed by its clock (unless it leaks later ones).
    const clock = process.env.FAKE_REPLAY_NOW && !process.env.FAKE_REPLAY_LEAK ? Date.parse(process.env.FAKE_REPLAY_NOW) : Infinity;
    const list = all.filter(b => Date.parse(b.t) <= end && Date.parse(b.t) + step <= clock);
    return { contractId: a.contractId, barSize: `${a.unitNumber || 5} ${a.unit || 'minute'}`, count: list.length, bars: process.env.FAKE_NEWEST_FIRST ? list.reverse() : list };
  },
  get_quote: a => ({ contractId: a.contractId, quote: null, note: 'market closed' }),
  list_open_positions: () => state.positions,
  list_open_orders: () => state.orders,
  // As the interface says: startTimestamp required (refused without it), the orders created from it on. A replay server's
  // rows may carry fillStamp (FAKE_FILL_STAMP: what it writes on each row).
  search_orders: a => {
    if (!Number.isFinite(Date.parse(a.startTimestamp))) throw new Error('search_orders: startTimestamp is required');
    return state.orders.filter(o => Date.parse(o.creationTimestamp) >= Date.parse(a.startTimestamp))
      .map(o => (process.env.FAKE_FILL_STAMP ? { ...o, fillStamp: process.env.FAKE_FILL_STAMP } : o));
  },
  // As the interface says: the fills from startTimestamp (default: the trading day start, by its clock) to endTimestamp.
  search_trades: a => {
    const from = a.startTimestamp ? Date.parse(a.startTimestamp) : tradingDayStart(clock()).getTime();
    const to = a.endTimestamp ? Date.parse(a.endTimestamp) : Infinity;
    return state.fills.filter(f => Date.parse(f.creationTimestamp) >= from && Date.parse(f.creationTimestamp) <= to);
  },
  get_performance: () => ({ window: { start: '2026-10-06T22:00:00Z', end: 'now' }, overall: { fills: 0 }, byContract: {} }),
  place_order: a => {
    journal({ kind: 'order_placed', text: a.rationale, accountId: a.accountId, contractId: a.contractId, data: { result: { ...ok, orderId: 101 } } });
    return { orderId: 101, ...ok };
  },
  modify_order: a => {
    const o = state.orders.find(x => x.id === a.orderId);
    if (!o) return { ...ok, success: false, errorCode: 2, errorName: 'OrderNotFound' };
    if (a.stopPrice !== undefined) o.stopPrice = a.stopPrice;
    return ok;
  },
  cancel_order: a => {
    state.orders = state.orders.filter(o => o.id !== a.orderId);
    return ok;
  },
  close_position: a => {
    state.positions = state.positions.filter(p => p.contractId !== a.contractId);
    return ok;
  },
  partial_close_position: () => ok,
  journal_add: a => ({ ts: new Date().toISOString(), ...a }),
  journal_read: () => [],
};

const tools = Object.keys(TOOLS).filter(n => !drop.has(n) && (n !== 'get_level_flow' || LEVEL)).map(name => ({
  name,
  inputSchema: { type: 'object', properties: Object.fromEntries(Object.keys(TOOLS[name].input).map(k => [k, {}])) },
}));

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buffer += chunk;
  let i = buffer.indexOf('\n');
  while (i !== -1) {
    const line = buffer.slice(0, i);
    buffer = buffer.slice(i + 1);
    i = buffer.indexOf('\n');
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.id === undefined) continue;
    let result;
    if (msg.method === 'initialize') result = { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake-broker', version: '1' } };
    else if (msg.method === 'tools/list') result = { tools };
    else if (msg.method === 'tools/call') {
      const { name, arguments: args = {} } = msg.params;
      state.calls.push(name);
      if (process.env.FAKE_CALLS) fs.appendFileSync(process.env.FAKE_CALLS, `${name}\n`);
      if (process.env.FAKE_ARGS) fs.appendFileSync(process.env.FAKE_ARGS, `${JSON.stringify({ name, args })}\n`);
      try {
        result = HANDLERS[name] && !drop.has(name)
          ? { content: [{ type: 'text', text: JSON.stringify(HANDLERS[name](args)) }] }
          : { content: [{ type: 'text', text: `unknown tool ${name}` }], isError: true };
      } catch (err) {
        result = { content: [{ type: 'text', text: err.message }], isError: true };
      }
    } else result = {};
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })}\n`);
  }
});
