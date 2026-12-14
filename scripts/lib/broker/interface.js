'use strict';

/**
 * The broker MCP interface as data: what every broker or prop-firm MCP server
 * implements. docs/BROKER-MCP-INTERFACE.md is the same contract in prose
 * (a test keeps them in step). Read by the adapter (broker/adapter.js), the
 * conformance checker (scripts/check-broker-mcp.js), and tests.
 *
 *   TOOLS      every tool: role (read | order | journal), its inputs (required
 *              ones marked), and the result fields the harness reads
 *   OUTCOMES   the errorCode tables of the order tools
 *   ENUMS, JOURNAL, GUARDRAILS, TRANSPORT
 *   dataGapsOk(v)   whether a replay server's get_server_config.dataGaps has its shape
 *
 * validateTools(tools)            problems with a tools/list answer
 * validateResult(tool, data)      problems with a tool's parsed result
 */

const field = (type, required = false, note = '', check = null) => ({ type, required, note, check });
// A bracket leg's link to its entry: absent means unknown (never "no bracket"); present, it is checked.
const bracketOk = b => b !== null && typeof b === 'object' && (b.role === 'stop' || b.role === 'target') && (b.entry === undefined || (typeof b.entry === 'string' && b.entry !== '') || Number.isInteger(b.entry));
const outcome = { success: field('boolean', true), errorCode: field('number', true), errorName: field('string', true), errorMessage: field('string|null') };
const order = { '[].id': field('number', true), '[].contractId': field('string', true), '[].type': field('number', true, 'order type code'), '[].side': field('number', true, '0 buy, 1 sell'), '[].size': field('number', true), '[].status': field('number', true), '[].stopPrice': field('number|null'), '[].limitPrice': field('number|null'), '[].fillVolume': field('number|null', false, 'contracts filled so far: optional; read when present, never required (absent, a stop the order may protect is kept)'), '[].bracket': field('object', false, '{ role: "stop" | "target", entry?: the entry order\'s customTag or id, when the server knows it }: present exactly for a bracket leg; absent is unknown, never "not a leg"', bracketOk), '[].fillStamp': field('string', false, 'a replay server\'s, on a filled order: "trade" (stamped at the print that filled it) or "bar-close" (at its bar\'s close); live omits it', v => v === 'trade' || v === 'bar-close') };
const contract = { id: field('string', true), name: field('string', true, 'ticker, e.g. MNQZ6'), tickSize: field('number', true, 'above 0; the harness trades with the broker\'s tick specs'), tickValue: field('number', true, 'USD per tick per contract, 0.01 to 10,000'), activeContract: field('boolean', true, 'the front month') };
/**
 * A replay server's dataGaps (get_server_config, optional, replay only): { <root>: [{ day: 'YYYY-MM-DD', bars, flow }] },
 * per contract root the trading days of its replay window its data is missing a part of: `bars: false`, no bars at all
 * (a dead day); `bars: true, flow: false`, bars without flow. Live servers never send it.
 */
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dataGapsOk = v => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.entries(v).every(([root, days]) => /^[A-Z0-9]{1,8}$/.test(root) && Array.isArray(days) && days.every(g => g !== null && typeof g === 'object'
    && typeof g.day === 'string' && DATE.test(g.day) && new Date(`${g.day}T00:00:00Z`).toISOString().startsWith(g.day) && typeof g.bars === 'boolean' && typeof g.flow === 'boolean'));
/**
 * A server's barFields (get_server_config, optional, live and replay): the words and the presentation for the extra fields
 * its bars carry, so the harness can print what a field means without knowing it. { "<dotted path on a bar>": { meaning,
 * per?, digits? } }: `meaning` a non-empty one-line string (no control, format or bidi character, tab or line separator), printed verbatim, never edited or guessed; `per` the dotted path
 * of another value on the same bar (v, or another field) the field is shown divided by; `digits` how many decimals it is shown
 * to (0 to 6; a field with `per` states it). The harness prints a field only when its entry is valid and the bar carries it.
 */
const PATH = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*$/;
const DIGITS = /^[0-6]$/;
const barFieldProblems = v => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return ['barFields is not an object'];
  const out = [];
  for (const [path, e] of Object.entries(v)) {
    if (!PATH.test(path)) out.push(`${JSON.stringify(path)} is not a dotted path`);
    else if (e === null || typeof e !== 'object' || Array.isArray(e)) out.push(`${path}: not an object`);
    else if (typeof e.meaning !== 'string' || !e.meaning.trim() || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(e.meaning)) out.push(`${path}: meaning is not a non-empty one-line string`);
    else if (e.per !== undefined && (typeof e.per !== 'string' || !PATH.test(e.per))) out.push(`${path}: per is not a dotted path`);
    else if (e.digits !== undefined && !DIGITS.test(String(e.digits))) out.push(`${path}: digits is not a whole number 0 to 6`);
    else if (e.per !== undefined && e.digits === undefined) out.push(`${path}: a field with per states its digits`);
  }
  return out;
};
const barFieldsOk = v => barFieldProblems(v).length === 0;
/**
 * A level entry of get_level_flow (optional tool): { price, levelPrice, <key>: number | string | null, ... }, the keys
 * the server describes in get_server_config.levelFields (the barFields entry rules). The harness reads a value only by a
 * described key, and only from a complete result.
 */
const levelValueOk = v => v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));
const levelEntryOk = e => e !== null && typeof e === 'object' && !Array.isArray(e) && typeof e.price === 'number' && Number.isFinite(e.price)
  && typeof e.levelPrice === 'number' && Number.isFinite(e.levelPrice) && Object.values(e).every(levelValueOk);
const levelsOk = v => Array.isArray(v) && v.every(levelEntryOk);
const listOf = fields => Object.fromEntries([['[]', field('array', true)], ...Object.entries(fields).map(([k, f]) => [`[].${k}`, f])]);

const TOOLS = {
  // Session and accounts.
  get_server_config: {
    role: 'read', input: {},
    result: { tradingEnabled: field('boolean', true), allowedAccountIds: field('array|string', true, 'integer[] or "any"'), allowedSymbols: field('array|string', true, 'string[] or "any"'), maxOrderSize: field('number', true), maxPositionSize: field('number', true), maxDailyLoss: field('number|string', true, 'number or "off"'), journalPath: field('string', true), tradingDayStartedAt: field('string', true), serverTime: field('string', true), barFields: field('object', false, '{ <dotted path on a bar>: { meaning, per?, digits? } }: the words and presentation of the bars\' extra fields; the harness prints a meaning only when the server gives it', barFieldsOk), levelFields: field('object', false, '{ <key of a get_level_flow level>: { meaning } }: the words for the at-level values (the barFields entry rules); a key without one is never read', barFieldsOk), replay: field('boolean', false, 'true only for a replay server (serverTime is then the replayed time); live servers omit it'), dataGaps: field('object', false, 'replay only: { <root>: [{ day, bars, flow }] }, the trading days of the replay window missing bars (the replay driver skips them) or only flow; live servers omit it', dataGapsOk) },
  },
  list_accounts: {
    role: 'read', input: { onlyActiveAccounts: field('boolean', false, 'default true') },
    result: listOf({ id: field('number', true), name: field('string', true), balance: field('number', true), canTrade: field('boolean', true), mcpTradingAllowed: field('boolean', true) }),
  },
  get_account_snapshot: {
    role: 'read', input: { accountId: field('number', true) },
    result: { account: field('object|null', true), positions: field('array', true), openOrders: field('array', true), today: field('object', true, 'tradingDayStartedAt, realizedNetPnL, dailyLossLimit, remainingBeforeLimit, performance stats') },
  },
  // Market data.
  search_contracts: { role: 'read', input: { searchText: field('string', true), live: field('boolean', false, 'default false') }, result: listOf(contract) },
  get_contract: { role: 'read', input: { contractId: field('string', true) }, result: contract },
  list_available_contracts: { role: 'read', input: { live: field('boolean', false, 'default false') }, result: { '[]': field('array', true) } },
  get_bars: {
    role: 'read',
    input: {
      contractId: field('string', true), unit: field('string', false, 'second | minute | hour | day | week | month; default minute'), unitNumber: field('number', false, 'default 5'),
      limit: field('number', false, '1 to 20,000; default 100'), startTime: field('string', false, 'ISO'), endTime: field('string', false, 'ISO; default now'),
      includePartialBar: field('boolean', false, 'default false'), live: field('boolean', false, 'default false'),
    },
    result: { contractId: field('string', true), barSize: field('string', true), count: field('number', true), bars: field('array', true, 'oldest first'), 'bars[].t': field('string', true, 'bar open, UTC ISO'), 'bars[].o': field('number', true), 'bars[].h': field('number', true), 'bars[].l': field('number', true), 'bars[].c': field('number', true), 'bars[].v': field('number', true) },
  },
  get_quote: {
    role: 'read', input: { contractId: field('string', true), timeoutMs: field('number', false, '500 to 15,000; default 5,000') },
    result: { contractId: field('string', true), quote: field('object|null', true, 'lastPrice, bestBid, bestAsk, ...; null when the market is closed') },
  },
  // The tape and the book at given prices (optional: a server without the data omits it; docs/BROKER-MCP-INTERFACE.md).
  get_level_flow: {
    role: 'read', optional: true,
    input: { contractId: field('string', true), prices: field('array', true, '1 to 8 prices'), since: field('string', true, 'ISO'), until: field('string', false, 'ISO; default the server\'s now, never later'), bandTicks: field('number', false, 'whole ticks 0 to 8; default 2') },
    result: { contractId: field('string', true), since: field('string', true), asOf: field('string', true, 'the window\'s end: until, or the server\'s now'), complete: field('boolean', true, 'values are read only from a complete result'), levels: field('array', true, 'one entry per asked price, in order', levelsOk), 'levels[].price': field('number', true), 'levels[].levelPrice': field('number', true, 'the price on the tick grid') },
  },
  // Positions, orders, fills (read).
  list_open_positions: {
    role: 'read', input: { accountId: field('number', true) },
    result: listOf({ id: field('number', true), contractId: field('string', true), creationTimestamp: field('string', true), type: field('number', true, '1 long, 2 short'), size: field('number', true), averagePrice: field('number', true) }),
  },
  list_open_orders: { role: 'read', input: { accountId: field('number', true) }, result: { '[]': field('array', true), ...order } },
  search_orders: { role: 'read', input: { accountId: field('number', true), startTimestamp: field('string', true), endTimestamp: field('string') }, result: { '[]': field('array', true), ...order } },
  search_trades: {
    role: 'read', input: { accountId: field('number', true), startTimestamp: field('string', false, 'default: the trading day start'), endTimestamp: field('string') },
    result: listOf({ id: field('number', true), contractId: field('string', true), creationTimestamp: field('string', true), price: field('number', true), profitAndLoss: field('number|null', true, 'null on an opening fill'), fees: field('number|null', true), commissions: field('number|null', false, 'a cost on top of fees, where the broker reports one apart'), side: field('number', true), size: field('number', true), voided: field('boolean', true), orderId: field('number', true) }),
  },
  get_performance: {
    role: 'read', input: { accountId: field('number', true), startTimestamp: field('string', false, 'default: the trading day start'), endTimestamp: field('string') },
    result: { window: field('object', true), overall: field('object', true), byContract: field('object', true) },
  },
  // Orders (write). The order gate reads every input named here.
  place_order: {
    role: 'order',
    input: {
      accountId: field('number', true), contractId: field('string', true), side: field('string', true, 'buy | sell'), type: field('string', true, 'market | limit | stop | trailing_stop | join_bid | join_ask'),
      size: field('number', true), limitPrice: field('number'), stopPrice: field('number'), trailPrice: field('number', false, 'an absolute price level'),
      stopLossBracket: field('object', false, '{ ticks, type: "stop" }: whole ticks above 0 from the fill; the server attaches the stop leg, or refuses the entry (success: false), or flattens a position whose stop it can\'t confirm and says so (an error that a position may be open is no refusal); every harness entry carries one'), takeProfitBracket: field('object', false, '{ ticks, type: "limit" }: whole ticks above 0 from the fill'), customTag: field('string'),
      rationale: field('string', true, 'at least 20 characters'),
    },
    result: { orderId: field('number|null', true), ...outcome },
  },
  modify_order: {
    role: 'order',
    input: { accountId: field('number', true), orderId: field('number', true), size: field('number'), limitPrice: field('number'), stopPrice: field('number'), trailPrice: field('number'), reason: field('string', false, 'journaled as a note') },
    result: outcome,
  },
  cancel_order: { role: 'order', input: { accountId: field('number', true), orderId: field('number', true) }, result: outcome },
  close_position: { role: 'order', input: { accountId: field('number', true), contractId: field('string', true), reason: field('string') }, result: outcome },
  partial_close_position: { role: 'order', input: { accountId: field('number', true), contractId: field('string', true), size: field('number', true), reason: field('string') }, result: outcome },
  // Journal.
  journal_add: {
    role: 'journal',
    input: { kind: field('string', true, 'plan | entry | exit | review | lesson | note'), text: field('string', true), accountId: field('number'), contractId: field('string'), orderId: field('number'), tags: field('array') },
    result: { ts: field('string', true), kind: field('string', true), text: field('string', true) },
  },
  journal_read: { role: 'journal', input: { kind: field('string'), tag: field('string'), contractId: field('string'), since: field('string'), limit: field('number', false, '1 to 500; default 50') }, result: { '[]': field('array', true) } },
};

const OUTCOMES = {
  place: { 0: 'Success', 1: 'AccountNotFound', 2: 'OrderRejected', 3: 'InsufficientFunds', 4: 'AccountViolation', 5: 'OutsideTradingHours', 6: 'OrderPending', 7: 'UnknownError', 8: 'ContractNotFound', 9: 'ContractNotActive', 10: 'AccountRejected' },
  edit: { 0: 'Success', 1: 'AccountNotFound', 2: 'OrderNotFound', 3: 'Rejected', 4: 'Pending', 5: 'UnknownError', 6: 'AccountRejected' },
  close: { 0: 'Success', 1: 'AccountNotFound', 2: 'PositionNotFound', 3: 'ContractNotFound', 4: 'ContractNotActive', 5: 'InvalidCloseSize', 6: 'OrderRejected', 7: 'OrderPending', 8: 'UnknownError', 9: 'AccountRejected' },
};

const TRANSPORT = {
  result: 'a tool returns its payload as JSON text in content[0].text',
  error: 'a failure returns isError: true with the reason as text; a guardrail refusal starts "Blocked by risk guardrail:"',
  refusal: 'a broker refusal is a result with success: false and its errorCode; place_order also sets isError',
  idPrefix: 'request ids starting "fth-gw-" are the gateway\'s own',
};

const ENUMS = {
  side: { buy: 0, sell: 1 },
  orderType: { limit: 1, market: 2, stop_limit: 3, stop: 4, trailing_stop: 5, join_bid: 6, join_ask: 7 },
  positionType: { long: 1, short: 2 },
  orderStatus: { none: 0, open: 1, filled: 2, cancelled: 3, expired: 4, rejected: 5, pending: 6 },
  barUnit: ['second', 'minute', 'hour', 'day', 'week', 'month'],
  contractId: 'the server\'s own id; the harness never reads it (the contract translator maps it to a standard name: MNQ, NQ:2026-03)',
};

const JOURNAL = {
  format: 'JSONL, append-only, one entry per line: { ts, kind, text, accountId?, contractId?, orderId?, tags?, data? }',
  serverWritten: {
    order_placed: 'every place_order the broker answered: text = the rationale, data = { request, result }',
    order_blocked: 'a place_order a guardrail refused: the reason and the rationale',
    exit: 'close_position, partial_close_position: text = the reason, data = the outcome',
    note: 'modify_order with a reason',
  },
  agentWritten: ['plan', 'entry', 'exit', 'review', 'lesson', 'note'],
};

const GUARDRAILS = [
  'Trading enabled (off by default): every order tool.',
  'Account allowed (empty list = any): every order tool.',
  'Symbol allowed (empty list = any): place_order.',
  'Size within the max order size: place_order, modify_order with a size.',
  'Net position within the max, counting resting same-side entries: place_order that adds exposure.',
  'Today\'s realized net loss below the max daily loss: place_order that adds exposure.',
];

const typeOk = (spec, v) => spec.split('|').some(t => (t === 'null' ? v === null : t === 'array' ? Array.isArray(v) : t === 'object' ? v !== null && typeof v === 'object' && !Array.isArray(v) : typeof v === t));

/** Problems with a tools/list answer: a required tool missing, or one without an input field the harness sends. */
function validateTools(tools) {
  const problems = [];
  const byName = new Map((tools || []).map(t => [t.name, t]));
  for (const [name, spec] of Object.entries(TOOLS)) {
    const t = byName.get(name);
    if (!t && spec.optional) continue;
    if (!t) {
      problems.push(`missing tool ${name}`);
      continue;
    }
    const props = (t.inputSchema && t.inputSchema.properties) || {};
    for (const [k, f] of Object.entries(spec.input)) if (f.required && !(k in props)) problems.push(`${name}: no input field ${k}`);
  }
  return problems;
}

/** Problems with a tool's parsed result against the fields the harness reads ([] = each element of a list). */
function validateResult(name, data) {
  const spec = TOOLS[name];
  if (!spec) return [`unknown tool ${name}`];
  const problems = [];
  for (const [path, f] of Object.entries(spec.result)) {
    const m = /^(\w*)\[\](?:\.(\w+))?$/.exec(path);
    if (!f.required) {
      // An optional field with a shape: checked only where present.
      if (f.check && m && m[2]) {
        const list = m[1] ? data && data[m[1]] : data;
        if (Array.isArray(list)) list.forEach((el, i) => { if (el && el[m[2]] !== undefined && !f.check(el[m[2]])) problems.push(`${name}: ${m[1] || ''}[${i}].${m[2]} is malformed`); });
      }
      // An optional field of the result itself with a shape: checked where present.
      if (f.check && !m && data && typeof data === 'object' && data[path] !== undefined && !f.check(data[path])) problems.push(`${name}: ${path} is malformed`);
      continue;
    }
    if (m) {
      const list = m[1] ? data && data[m[1]] : data;
      if (!Array.isArray(list)) {
        problems.push(`${name}: ${m[1] || 'the result'} is not a list`);
        continue;
      }
      if (m[2]) list.forEach((el, i) => { if (!typeOk(f.type, el && el[m[2]])) problems.push(`${name}: ${m[1] || ''}[${i}].${m[2]} is not ${f.type}`); });
    } else if (!typeOk(f.type, data && data[path])) problems.push(`${name}: ${path} is not ${f.type === 'array' ? 'a list' : f.type}`);
    else if (f.check && !f.check(data[path])) problems.push(`${name}: ${path} is malformed`);
  }
  return [...new Set(problems)];
}

module.exports = { TRANSPORT, TOOLS, OUTCOMES, ENUMS, JOURNAL, GUARDRAILS, validateTools, validateResult, dataGapsOk, barFieldsOk, barFieldProblems, levelsOk };
