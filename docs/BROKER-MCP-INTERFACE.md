# Broker MCP Interface

One MCP interface that every prop firm and broker follows: the tools, inputs,
results, errors, journal, and guardrails below. A firm is supported when its
MCP server (its own repo: the firm's adapter) implements them. The harness has
no code for any firm.

The harness codes against this interface only: the agents, skills, order gate,
and gateway call these tools, whoever is behind them.

## Architecture

```text
harness (agents, skills, order gate, runner, CLIs)
        |  interface tools only (mcp__broker__<tool>)
   gateway + broker adapter   (scripts/mcp-gateway.js, scripts/lib/broker/)
        |  MCP stdio, the server named in the broker config
   <firm>-mcp                 (its own repo, one per broker or prop firm)
```

- **One repo per broker.** Each MCP server lives in its own GitHub repo and
  implements this interface. The harness holds no broker code.
- **Chosen in config.** `mcp-configs/brokers.json` holds the defaults;
  `~/.futures-trading-harness/brokers.json` adds brokers or overrides fields
  (`FTH_BROKERS_FILE` names another file); `FTH_BROKER` picks one:

  ```json
  {
    "broker": "<name>",
    "brokers": {
      "<name>": {
        "repo": "https://github.com/<owner>/<name>-mcp",
        "entryEnv": "<NAME>_MCP_ENTRY",
        "journal": "~/.<name>-mcp/journal.jsonl", "journalEnv": "<NAME>_JOURNAL_PATH",
        "env": ["<NAME>_USERNAME", "<NAME>_API_KEY", "..."],
        "paperEnv": { "<NAME>_TRADING_ENABLED": "false" },
        "allowedAccountsEnv": "<NAME>_ALLOWED_ACCOUNT_IDS",
        "fingerprintEnv": ["<NAME>_BARS_..."]
      }
    }
  }
  ```

  | Field | Meaning |
  |---|---|
  | `repo` | Where the server lives |
  | `command` / `entry` / `entryEnv` | How to start it: an argv, a `.js` entry run with node, or the variable holding that entry |
  | `journal` / `journalEnv` | The journal file it writes (the variable wins) |
  | `env` | The variables it reads (credentials, guardrails), forwarded by harnesses |
  | `paperEnv` | What a paper run sets so the server refuses every order |
  | `allowedAccountsEnv` | The variable (one of `env`) holding the server's allowed account ids, comma separated. A live run needs it to list the run's account: the runner won't start and the order gate refuses live entries (never exits or closes) while it is empty, `any`, or lacks the account. Paper runs and confirmed replays don't need it. The gateway also asks the server (`get_server_config`, once per process): a run is paper only when the server says `tradingEnabled: false`, and a live entry needs the server's own `allowedAccountIds` to list the account; an unreadable answer refuses entries, never exits or closes. An override can't change a shipped broker's `paperEnv` or `allowedAccountsEnv` |
  | `fingerprintEnv` | The settings (of `env`) that shape the bars it serves, and only those: each session's fingerprint records them by name with an HMAC of each value keyed on the home's random salt (`<FTH_HOME>/fingerprint.salt`; never the value), and its hash covers them, live and replay, so two sessions of a home can be checked for the same bar settings. Never a credential: a name that isn't one of `env`, or looks like a credential (key, secret, pass, pwd, pin, token, jwt, dsn, url, uri, session, bearer, login, user, auth, cookie, cert, ...), is refused and never read. An override can't change a shipped broker's list |
  | `apiUrlEnv` | Required for a live broker: the variable (one of `env`, never a credential's) holding the API URL the server trades, as its `get_server_config` reports it (`apiUrl`). The runner's one-runner-per-account lock is keyed on that API's origin (scheme, host, a non-default port; a path never tells accounts apart) and checked against it before the server is started (another install of the server on the same API is refused without logging in); a live run refuses when it is missing or empty, and also needs the server's own `apiUrl`. An override can't change a shipped broker's |
  | `propAccounts` | Yours only (your `brokers.json`, never the shipped one): the broker's prop accounts, each id mapped to the account profile it trades under (`{ "12345": "<profile>" }`). The order gate refuses every entry on a marked account unless that profile's attempt runs (`node scripts/combine.js start`), never exits or closes; a malformed marker refuses every entry. None marked: nothing changes |
  | `replay` | `true` only for a simulated broker that replays history: the harness may then take its clock from `FTH_REPLAY_NOW`, if the broker shares no server or variables with a live one and its server's `get_server_config` confirms `replay: true` (see [HARNESS-DESIGN.md](HARNESS-DESIGN.md), Replay clock). A broker the defaults ship without it stays live whatever an override says |

  Switching brokers is a config change. Its settings go in
  `~/.futures-trading-harness/.env`, which the gateway loads.
- **Registered as `broker`.** Every harness registers the gateway
  (`node scripts/mcp-gateway.js`) as the MCP server named `broker`; the gateway
  starts the configured server and checks every order call.
- **One adapter.** Harness code reaches the broker only through
  `scripts/lib/broker/adapter.js`: reads straight to the server, order calls
  through the gateway. A live runner checks at startup that the server lists
  every interface tool, has trading enabled, and allows its account; a live
  run also that the server lists its accounts (never "any") and that the
  `allowedAccountsEnv` list holds its account. `scripts/preflight.js` runs
  these checks, and more, read-only before a session.

## Transport

- MCP over stdio (newline-delimited JSON-RPC). Log to stderr only.
- Every tool returns its payload as pretty-printed JSON text in `content[0].text`.
- A failure returns `isError: true` with the reason as plain text:
  - a guardrail refusal: `Blocked by risk guardrail: <reason>`;
  - a broker API error: the broker's message.
- A broker that answers but refuses (order not found, rejected) is not an error:
  the result carries `success: false` and its `errorCode` (see Outcomes).
  `place_order` is the exception: a refused order also sets `isError: true`.
- Request ids starting `fth-gw-` belong to the harness gateway.

## Common types

| Name | Type |
|---|---|
| `accountId` | integer, from `list_accounts` |
| `contractId` | the server's own id for a contract, any format. The harness never sees it: see Contract names |
| ISO time | ISO 8601 string with an offset, e.g. `2026-10-09T13:30:00Z` |
| trading day | starts 17:00 America/Chicago (the CME Globex day); daily figures and defaults use it |

## Contract names

The harness names contracts by standard names: the root for the front month
(`MNQ`, `NQ`, `ES`), or root and month for another (`NQ:2026-03`). Agents,
strategies, the journal, the gate, and the runner use only these. The contract
translator (`scripts/contract-translator.js`), which the harness always starts
in front of the selected server, maps them to the server's own ids and back,
by asking that same server:

- a name to an id: `search_contracts` with the root; the front month is the
  contract the server marks `activeContract`, fixed for the trading day (the
  first one recorded that day stays, in every process: the contract marked
  `activeContract` in that day's first `search_contracts` answer, the
  agent's or the translator's own search, replaces a front month recorded
  on an earlier day; `get_contract` and `list_available_contracts` answers
  record contracts but never set a front month); a name with a month always
  means that month;
- an id to a name: from those answers, else `get_contract`. Only the trading
  day's own front month is named by its root: when that day's lookup fails, a
  contract is named by its month, never by an earlier day's front month.

A contract's root and month come from its `name`, the exchange ticker: root +
month code + year (`NQZ5`, `MNQH26`). Its ids can be anything. Lookups are
cached per broker (`~/.futures-trading-harness/contracts-<broker>.json`). Under a
replay clock each replayed trading day has its own file
(`contracts-<broker>.<YYYY-MM-DD>.json`), so a replayed day has its own front
month, tick specs and server limits, as a fresh home would; a broker id's root
and month, which never change, are read from the live file and the day files
within 30 days (except a contract whose month is already over that day). Live
and under a replay clock, the gateway names a call and the account it checks it
against from one read of the file taken after the account reads (which may look
the day's front month up: the first call of a day, the first after a roll), so
the gate and the translator name a contract alike; a check whose trading day
changes before that read fails closed. On a replayed day an entry waits until
the day's front month is recorded. Day
files more than 30 days before the replayed day are removed when a translator
starts under a replay clock (never live), one prune at a time; their broker ids
are kept first in `contracts-<broker>.ids.json`, never removed (a replay's labels
fall back to the latest day's tick specs). An index that can't be read stops
pruning; a day file that can't be read is never removed. A prune holds
`contracts-<broker>.ids.json.lock` while it runs; one that stopped midway leaves
it, and pruning then stops (said once on the translator's stderr): with no replay
running in that home, remove the file to prune again.

## Tick specs

The harness takes every contract's tick size and tick value from the server:
`tickSize` and `tickValue` are required in every `search_contracts` and
`get_contract` reply. The translator records them per root in the same file
(`specs`) whenever the server describes a contract, and live and replay
trading use only those: the order gate checks prices on the tick and sizes
prop entries in dollars with them, and refuses an entry on a contract whose
specs it has none of (fetch the contract with `get_contract` or
`search_contracts` first). Exits and protective orders never need them. A
reply whose `tickSize` is not a number above 0, or whose `tickValue` is not a
number from 0.01 to 10,000 (USD per tick per contract), records nothing. A
server's spec that differs from the harness's static table (which backtests
and training use offline) is reported, since training would then not equal
live, and for a contract the table has, entries on it are refused until the
two agree (a units mix-up must not size a trade ten times too large).

## Tools

21 tools, one of them optional (`get_level_flow`: a server without the data
omits it). **Bold** inputs are required; defaults in parentheses. Results list
every field a server returns; a server may add fields.

### Session and accounts

#### `get_server_config` (read)

Input: none.

Result: `{ apiUrl, username, tradingEnabled, allowedAccountIds (integer[] | "any"),
allowedSymbols (string[] | "any"), maxOrderSize, maxPositionSize,
maxDailyLoss (number | "off"), journalPath, tradingDayStartedAt, serverTime, replay?, dataGaps?, barFields?, levelFields? }`.
Never returns credentials. `replay` (optional boolean) is `true` only for a
replay server, which simulates history; its `serverTime` is then the replayed
time. Live servers omit it. The gateway honors `FTH_REPLAY_NOW` only when the
server reports `replay: true` and a `serverTime` within 5 minutes of it.
`dataGaps` (optional, replay only) is `{ <root>: [{ day: "YYYY-MM-DD", bars,
flow }] }`: per contract root it serves, the trading days of its replay window
whose data misses a part. `bars: false` is a day with no bars at all (a replay
server may still show a front contract and answer `get_bars` with the last bar
before the day); `bars: true, flow: false` is a day with bars but no order
flow (its bars' `flow` is incomplete, every value null, as live shows a minute
without flow). It is a fact of the replayed data's calendar, like a holiday,
not of prices, so it may list the whole window. A live server never sends it,
and a server without it skips nothing. The replay driver reads it once when a
run starts (pinned for the run) and skips a day without bars for every root
the run trades: no decision time, not a session of a combine attempt
(`scripts/lib/replay/data-gaps.js`); a day with bars but no flow is traded
normally (the flow facts absent). The training preflight warns listing the
days without bars and notes the days without flow. The conformance check
refuses a malformed list.
`barFields` (optional, live and replay) is the server's own words for the
extra fields its bars carry (`get_bars`): `{ "<dotted path on a bar>": {
meaning, per?, digits? } }`. `meaning` is a non-empty one-line string in the
server's words (what the value measures, its sign and its range or unit),
with no control, format (zero-width, bidi, byte-order mark), tab or
line-separator character (U+2028, U+2029): the conformance check refuses an
entry that has one; the
harness prints it verbatim beside the field in the briefing and never edits,
shortens or writes one. `per` (optional) is the dotted path of another value
on the same bar (`v`, or another field) the field is shown divided by, so a
raw size reads as a share of the bar's volume; `digits` (0 to 6; required with
`per`) is how many decimals it is shown to. The harness divides and rounds and
nothing more (a missing, null, non-numeric, zero, negative or non-finite divisor, or a non-finite ratio, shows no value): the meaning of
the ratio is the server's to say. The harness prints a field only when its
entry is valid and its bar carries the field; a field without an entry, or a
server without `barFields`, is printed as the values it was served with no
meaning, and the agent treats it as unknown. A meaning is at most
`prompt.brokerFieldChars` characters (`config/runner.json`, 250 as shipped)
and at most `prompt.brokerFieldsShown` entries are printed (23 as shipped), so a server
lists the fields a reader needs, not all of them. Nothing vanishes silently:
a described value that is null, not served on its bar, or has no divisor
prints as `unknown (<why>)` (once for a field unknown on every bar; else
on each unknown point, or, for one reason over many points, once before
them: `[unknown = null]: unknown/unknown/3`); bars without any field print
every described field unknown, never no line. An entry left out (over the
count, the character limit, or the line's `prompt.brokerFieldsBytes`) is
counted and named on the line (names within `prompt.brokerFieldChars`), and
the served fields without an entry are counted there. The line names the
bars it reads by their open times and the last one's close (the decision
bar's). The conformance check refuses a malformed entry and warns about
one the harness would leave out. What the live and replay servers add:
[ORDER-FLOW-BAR-FIELDS-HANDOFF.md](ORDER-FLOW-BAR-FIELDS-HANDOFF.md).
`levelFields` (optional, with `get_level_flow`) is the same for the keys of a
`get_level_flow` level entry: `{ "<key>": { meaning } }`, each entry under the
`barFields` rules; the conformance check refuses a malformed one.
`maxOrderSize` is a whole number of contracts, 1 or more: the contract
translator records it from each successful answer (`server` in the same local file as
the tick specs), and the order gate refuses an entry larger than it, and
every entry until an answer with a valid one has been recorded. Exits and
protective orders are never held to it by the harness (the server applies
its own check to every order).

#### `list_accounts` (read)

Input: `onlyActiveAccounts` (true).

Result: list of `{ id, name, balance, canTrade, ..., mcpTradingAllowed }`;
`mcpTradingAllowed` = trading is enabled and the account is allowed.

#### `get_account_snapshot` (read)

Input: **`accountId`**.

Result:

```text
{ account: <list_accounts entry> | null,
  positions: <list_open_positions>,
  openOrders: <list_open_orders>,
  today: { tradingDayStartedAt, realizedNetPnL, dailyLossLimit | null,
           remainingBeforeLimit | null, ...<performance stats> } }
```

### Market data

#### `search_contracts` (read)

Input: **`searchText`** (non-empty, e.g. `MNQ`), `live` (false).

Result: up to 20 of `{ id, name (e.g. MNQZ6), description, tickSize
(required, above 0), tickValue (required, USD per tick per contract, 0.01 to
10,000), activeContract (the front month) }`. See Tick specs.

#### `get_contract` (read)

Input: **`contractId`**. Result: one contract, same fields.

#### `list_available_contracts` (read)

Input: `live` (false). Result: every tradable contract.

#### `get_bars` (read)

Input: **`contractId`**, `unit` (`second` | `minute` | `hour` | `day` | `week` |
`month`; minute), `unitNumber` (positive integer; 5), `limit` (1-20,000; 100),
`startTime`, `endTime` (ISO; default now), `includePartialBar` (false),
`live` (false). With no `startTime`, the window covers `limit` bars across
weekends and breaks.

Result: `{ contractId, barSize ("5 minute"), count, bars }`, bars oldest first,
each `{ t (bar open, UTC ISO), o, h, l, c, v }`.

A contract month's bars are its own history, including its trading before it
became the front month (every listed expiry trades at once), so the front
month's bars reach back across a roll: the harness asks for the front month
only, and its multi-timeframe read needs weeks of it the day after a roll. A
replay server built from a continuous front-month series cannot hold the new
month's own earlier bars: it may serve the previous contract's bars shifted by
the roll spread (price-adjusted, the old front's volume, no order flow) as the
closest reproduction of live, and may serve no history between the front
switch and the first closed bar after its data switch (roll night).

A bar may carry extra fields of the server's own (and the result extra
keys). The harness passes them through untouched: it gives them no meaning,
and only a strategy document that names a field (the rules' `field("path")`)
reads it. A field that is missing or null reads as no value, so the
condition using it is false. Whether a server adds such fields, and which,
is the server's own setting (its environment, passed through by its
`mcp-configs/brokers.json` entry), never a `get_bars` argument the harness
sends.

#### `get_quote` (read)

Input: **`contractId`**, `timeoutMs` (500-15,000; 5,000).

Result: `{ contractId, ageMs, quote: { lastPrice, bestBid, bestAsk, change,
changePercent, open, high, low, volume, lastUpdated, timestamp } }`, or
`{ contractId, quote: null, note }` when none arrives (market closed).

#### `get_level_flow` (read, optional)

The tape and the book at given prices since a given time: what traded at and
around each price, how far price got past it, what rests there now, and how
that size changed, each value also against the session's normal. The server
computes every value and describes it in words (`levelFields` in
`get_server_config`); the harness compares the values a plan names with the
plan's thresholds and does no arithmetic on them (docs/EXPERT-READS.md, step 4).
A server without tick-level trades and a per-price book omits the tool: the
harness then has no at-level values, prints no `Tape` line, and an armed plan
that names a flow condition is refused.

Input: **`contractId`**, **`prices`** (1 to 8 prices), **`since`** (ISO),
`until` (ISO; default the server's now, and never later than it), `bandTicks`
(whole ticks 0 to 8; 2).

Result:

```text
{ contractId, since, asOf, tickSize, bandTicks, complete, note?,
  normal: { basis, from, minutes, ... } | null,
  levels: [{ price, levelPrice, <field>: number | string | null, ... }] }
```

- `asOf` is the end of the window: `until`, but never later than 2 seconds
  before the server's now (a print stamped before `asOf` has had that long to
  arrive). It is exact, never rounded: a window asked to end at `until`
  answers `asOf` = `until` to the millisecond when `until` is at least 2
  seconds before the server's now. A replay server's now is its clock: nothing after it is read.
- `since` later than `asOf`, or a window longer than 240 minutes, is an error.
- `levels` has one entry per asked price, in the order asked. `price` is the
  price as asked; `levelPrice` is it on the tick grid (the nearest tick).
- Every other key of a level entry is a value the server describes in
  `levelFields`: `{ "<key>": { meaning } }`, the same entry rules as
  `barFields` (a one-line meaning in the server's words, printed verbatim).
  A key without an entry is unknown to the harness: never printed, never read
  by a plan.
- The harness asks, in one call, for every marked level of the briefing (its
  `Level` lines) within `armed.maxDistanceTicks` of price, at most
  `levelStates.maxLevels` of them, over the last `levelStates.maxAgeBars` bars
  (`since` the first one's open, `until` this bar's close), and prints a `Tape`
  line under each `Level` line with the server's words once. When no bar of
  the window came within the result's `bandTicks` of a level (bar highs and
  lows, no value read), its line says `no trades near` it instead of the
  values. Each line names its window, `since` to the result's `asOf` (to the
  second when `asOf` is not on the minute); the words line prints the
  reply's `normal` as served: every key it serves, in its order, with its
  value (`from` as a time when it is an ISO time with its zone, `Z` or an
  offset, else `unknown (unreadable time)`), whole entries within
  `prompt.brokerFieldsBytes` and the rest counted (a key too long to print
  among them), or `unknown (<why>)` for the whole (not served, null, empty, or
  starting after the window's start); each ratio's words say which baseline
  it is over. A served string (a value, or a key that is not a plain word)
  prints quoted, so it never reads as the harness's own text. A null value, a described key the
  entry lacks, or a value too long to print, prints as `unknown (<why>)`. A reply whose `asOf` is after `until` (the bar's
  close) is never read, nor one whose `since` or `asOf` has no zone. An armed plan's flow condition reads the values at its level since
  its arm. A failed or incomplete read gives no values: each level's line says
  `unknown` with the reason, no order is placed on it, and a flow condition
  against the plan never cancels on it (the price rules still do).
- `complete` is true only when the server saw everything the window needs: the
  feed up through the window, every print with its side, the book valid and
  never reset in the window, and nothing dropped from its bounded history.
  `note` says what was missing. The harness reads values only from a complete
  result.

**What the reference servers serve** (the live server computes it; the replay
server reproduces it, proven by the live server's golden vectors). `P` is
`levelPrice`; the window is `since` to `asOf`, both included; the band is the
prices within `bandTicks` ticks of `P`; a print's side is its aggressor (`buy`
lifted the offer, `sell` hit the bid). Prints are timed by the exchange, book
changes by when the server applied them.

| Key | Value |
|---|---|
| `approach` | `"above"`, `"below"` or `"at"`: where the last print at or before `since` traded against `P`; null when none is kept |
| `atBuy`, `atSell` | Volume traded at `P` in the window, by side |
| `nearBuy`, `nearSell` | Volume traded in the band in the window, by side |
| `highTicks`, `lowTicks` | The window's highest and lowest print, in ticks from `P` (signed); null with no print |
| `progressTicks` | Ticks traded past `P` in the window in the direction of the approach (from above: below `P`; from below: above it; at: the larger of the two), 0 or more; null without an approach or a print |
| `restingBid`, `restingAsk` | Visible size at `P` on each side of the book at `asOf`; 0 when none; null when the book is not valid |
| `bidAdded`, `askAdded` | The sum of every increase of the visible size at `P` on that side in the window |
| `bidPulled`, `askPulled` | Size that left `P` other than by trading: the sum of the decreases at `P` on that side, less the volume traded against it at `P` (sell volume for the bid, buy volume for the ask), not below 0 |
| `bidRefilled`, `askRefilled` | Size that came back at `P` after size left it: walking the changes at `P` on that side in order, a decrease adds to what is owed, an increase refills what it can of it; the total refilled, at most the volume traded against that side at `P` |
| `largestPrint`, `largestPrintPrice`, `largestPrintSide` | The largest single print in the band in the window (the first of equal ones); null with none |
| `delta30s`, `delta60s` | Buy minus sell volume of the prints in the band in the last 30 and 60 seconds before `asOf` (not limited to the window) |
| `nearVolumeVsNormal` | The band's volume per minute of the window over the session's normal volume per minute |
| `delta30sVsNormal`, `delta60sVsNormal` | `delta30s` over half, `delta60s` over the whole, of the normal absolute delta per minute |
| `largestPrintVsNormal` | `largestPrint` over the session's mean print size |
| `restingBidVsNormal`, `restingAskVsNormal`, `bidRefilledVsNormal`, `askRefilledVsNormal`, `bidPulledVsNormal`, `askPulledVsNormal` | The value over the normal resting size per level |

`normal` holds the baselines: `basis` (`"session"`: the session so far; no
server serves a same-time-of-day basis yet), `from` (its first minute),
`minutes` (how many), `volumePerMin` and `absDeltaPerMin` (the medians, over the
session's complete minutes with trading before `since`'s minute, of each
minute's volume and of its absolute buy minus sell volume), `meanPrint` (their
volume over their prints) and `restingPerLevel` (the median visible size of the
10 best levels of each side at `asOf`; null when the server can't rebuild the
whole book at an `asOf` before its newest book change). With fewer than 5 such minutes the session baselines are
null, and so is every ratio on them. `meanPrint` and every ratio are rounded
to 2 decimals (half up, toward positive infinity, as JavaScript's `Math.round`
of the value times 100); a ratio is null when its baseline is null or 0, and
`nearVolumeVsNormal` is null for a window of zero length. The 30 and 60 second
windows are `(asOf - 30 s, asOf]` and `(asOf - 60 s, asOf]`. `approach` reads
the last print received at or before `since`, and only one received inside
the live stretch of the feed that covers the window (none across a gap).

The book is the visible book: a level that comes into view as price nears it
counts as added, and one dropped from view as removed (a deep book's churn at
its edge shows in the added and pulled values). A depth reset, a disconnect, a
feed silent for over 10 seconds, or a data gap in the window makes the result
incomplete.

### Positions, orders, fills (read)

#### `list_open_positions`

Input: **`accountId`**.

Result: list of `{ id, accountId, contractId, creationTimestamp, type (1 long,
2 short), size, averagePrice (entry), direction ("long" | "short") }`.
`size` is a whole number of contracts (0 or more); the harness never reads a
missing or malformed size as flat: its order gate refuses orders on that
account, and its runner treats the position as open.

#### `list_open_orders`

Input: **`accountId`**. Working orders, bracket legs included.

Result: list of `{ id, accountId, contractId, creationTimestamp, updateTimestamp,
status, type, side, size, limitPrice, stopPrice, fillVolume, filledPrice,
customTag, statusName, typeName, sideName }`.

`fillVolume` (the contracts filled so far) is optional: the harness reads it
when present and never requires it. Absent, it never reads the order as
unfilled: the stop that order may protect is kept (an entry cancelled with no
filled size reported may have filled in part).

A replay server may also put `fillStamp` on a filled order's row (in
`search_orders`): `"trade"` when the fill is stamped at the print that filled
it, `"bar-close"` when it is stamped at its bar's close (the bar rule). It is
optional and replay-only; a live server omits it. Any other value is malformed,
and the conformance check flags it. The harness reads it for an armed fill's
measures: absent, it takes a fill stamped on a bar boundary or on any whole
minute as `"bar-close"`.

A bracket leg may also carry `bracket: { role: "stop" | "target", entry }`,
in `list_open_orders`, `search_orders` and the snapshot's `openOrders` alike.
`role` (required in `bracket`) is `stop` for the leg a `stopLossBracket`
attached (whatever its order type) and `target` for a `takeProfitBracket`'s.
`entry`, when the server knows it, is the entry order's `customTag`, or that
order's numeric `id` when it has none; absent, the entry is unknown. A server
sets `bracket` exactly on the legs it can tell are legs and omits it on every
other order; a server that can tell only some legs (only stop legs, say) sets
it on those alone. Absent is unknown, never "not a bracket leg": the harness
never reads a missing `bracket` as a position with no stop, or a missing
target leg as no target. Any other `role`, or an `entry` that is neither a
non-empty string nor an integer, is malformed; the conformance check flags it
on the orders it reads.

#### `search_orders`

Input: **`accountId`**, **`startTimestamp`**, `endTimestamp`. Result: orders of
any status in the window, same fields. For a trailing stop, `trailPrice` here
is the trail distance, not a level.

#### `search_trades`

Input: **`accountId`**, `startTimestamp` (default: the trading day start),
`endTimestamp`. A `startTimestamp` in a past trading day must be honoured (the
fills since then, not only today's): after a day the runner missed, it
records that day's close from the fills since it ended.

Result: list of fills `{ id, contractId, creationTimestamp, price,
profitAndLoss (null on the opening half of a round turn), fees (number | null),
side, size, voided, orderId, sideName, halfTurn }`. A server whose broker
reports commissions apart from fees adds `commissions` (number | null): a cost
on top of `fees`, never a part of them. The harness checks the prop attempt's
balance against the fills' P&L less both.

#### `get_performance`

Input: **`accountId`**, `startTimestamp` (default: the trading day start),
`endTimestamp`.

Result: `{ window: { start, end }, overall, byContract: { <contractId>: stats } }`,
where stats = `{ fills, closingFills, wins, losses, scratches, winRate, grossPnL,
fees, netPnL, avgWin, avgLoss, largestWin, largestLoss, profitFactor,
expectancyPerClose }` (net of fees; voided fills ignored; null when undefined).

### Orders (write)

#### `place_order`

Input: **`accountId`**, **`contractId`**, **`side`** (`buy` | `sell`),
**`type`** (`market` | `limit` | `stop` | `trailing_stop` | `join_bid` |
`join_ask`), **`size`** (positive integer), `limitPrice` (required for limit),
`stopPrice` (required for stop), `trailPrice` (required for trailing_stop; an
absolute price level, not a distance), `stopLossBracket` / `takeProfitBracket`
(`{ ticks, type }`: `ticks` a whole number above 0 from the fill, `type`
`stop` for the stop leg and `limit` for the target; the harness sends every
entry with its `stopLossBracket`), `customTag` (≤ 100 chars, unique per account), **`rationale`**
(≥ 20 chars: setup, stop and why, target, $ risk).

Result: `{ orderId (number | null), success, errorCode, errorName, errorMessage }`.
`isError` is set when `success` is false.

Brackets: given a `stopLossBracket`, the server either attaches the stop leg
to the entry as its broker requires; or refuses the entry (`success: false`
with an `errorCode`: nothing opened); or, if it opened a position whose stop
it can't confirm, flattens it and says so in its reply. If it can't confirm
that flatten either, it returns an error reply saying a position may be
open: that reply is not a refusal, and the harness treats its outcome as
unknown. A server never leaves an entry open without the stop leg it was
given.

The harness's gateway sends every `place_order` with a `customTag` (the
client's, or one it adds) and, when a reply never comes, looks the order up by
that tag in `search_orders`. A server must pass `customTag` to the broker and
return it on each order in `search_orders`; without it, an order whose reply
was lost blocks new entries until the 2-minute grace period passes.

The harness's order gate reads the `rationale`: the `setup:<strategy>` tag
first, the side, `stop <price>`, `target <price>`; `[exit]` and `[protect]` mark
orders that reduce risk.

#### `modify_order`

Input: **`accountId`**, **`orderId`**, `size`, `limitPrice`, `stopPrice`,
`trailPrice` (absolute level), `reason` (journaled as a `note`).

Result: outcome (edit codes).

#### `cancel_order`

Input: **`accountId`**, **`orderId`**. Result: outcome (edit codes). The
harness's gateway checks a cancel against the open positions and working
orders, and against the fills and the orders of any status since the trading
day's start (`search_trades`, `search_orders`): a stop stays while an order
reads filled beyond the fills listed for it, or the fills don't net to zero
(a fill the position read doesn't show yet), while an earlier entry it may be
the leg of still works, or while a fill or order can't be read. A read that
fails refuses a stop's cancel; an entry's or a target's still goes. A stop's
size cut is judged the same way: never below what the fills and order
statuses show.

Two edges of that count, for a server to know:

- The window starts at the trading day's start (18:00 ET). A position opened
  before it and closed after it shows only its closing fill: the count reads
  the other side, which holds no stop of the open side; it never lets a stop
  protecting a listed position go.
- A fill with `orderId` null is counted from the fill, and its order (when
  `search_orders` lists one filled) from its filled volume too: counted twice,
  on the same side. Give every fill its `orderId`; until then the stop stays
  until the fills net to zero.

#### `close_position`

Flattens the whole position at market. It does not cancel resting stop or
target orders.

Input: **`accountId`**, **`contractId`**, `reason`. Result: outcome (close codes).

#### `partial_close_position`

Input: **`accountId`**, **`contractId`**, **`size`** (positive integer),
`reason`. Result: outcome (close codes). The harness's gateway checks it
against the account (an open position, a size no larger than it); the
server should refuse a size larger than the position too.

### Outcomes

Order tools return `{ success, errorCode, errorName, errorMessage }`:

| Codes | Values |
|---|---|
| place | 0 Success, 1 AccountNotFound, 2 OrderRejected, 3 InsufficientFunds, 4 AccountViolation, 5 OutsideTradingHours, 6 OrderPending, 7 UnknownError, 8 ContractNotFound, 9 ContractNotActive, 10 AccountRejected |
| edit (modify, cancel) | 0 Success, 1 AccountNotFound, 2 OrderNotFound, 3 Rejected, 4 Pending, 5 UnknownError, 6 AccountRejected |
| close | 0 Success, 1 AccountNotFound, 2 PositionNotFound, 3 ContractNotFound, 4 ContractNotActive, 5 InvalidCloseSize, 6 OrderRejected, 7 OrderPending, 8 UnknownError, 9 AccountRejected |

### Journal

#### `journal_add`

Input: **`kind`** (`plan` | `entry` | `exit` | `review` | `lesson` | `note`),
**`text`** (non-empty), `accountId`, `contractId`, `orderId`, `tags` (string[]).

Result: the entry written, `{ ts, kind, text, ... }`.

#### `journal_read`

Input: `kind` (any journal kind), `tag`, `contractId`, `since` (ISO),
`limit` (1-500; 50). Result: matching entries, newest last.

## Journal file

The order gate reads the journal from disk, so the server keeps it as a file:
JSONL, append-only, one entry per line,
`{ ts, kind, text, accountId?, contractId?, orderId?, tags?, data? }`.
The server writes these kinds itself:

| Kind | Written by | `text` / `data` |
|---|---|---|
| `order_placed` | every `place_order` the broker answered | the rationale / `{ request, result }` |
| `order_blocked` | a `place_order` a guardrail refused | the reason and the rationale |
| `exit` | `close_position`, `partial_close_position` | the reason / the outcome |
| `note` | `modify_order` with a `reason` | the reason |

## Guardrails

Every server applies these to its order tools:

| Check | Applies to |
|---|---|
| Trading enabled (off by default) | every order tool |
| Account allowed (empty list = any) | every order tool |
| Symbol allowed (empty list = any) | `place_order` |
| Size ≤ max order size (default 1) | `place_order`, `modify_order` with a size |
| Net position ≤ max position (default 2), counting resting same-side entry orders | `place_order` that adds exposure |
| Today's realized net loss < max daily loss (default 500; 0 = off) | `place_order` that adds exposure |

Orders that reduce exposure pass the position and daily loss checks.

## Enums

- Order type codes: 1 limit, 2 market, 3 stop limit, 4 stop, 5 trailing stop,
  6 join bid, 7 join ask.
- Side: 0 buy, 1 sell. Position type: 1 long, 2 short.
- Order status: 0 none, 1 open, 2 filled, 3 cancelled, 4 expired, 5 rejected,
  6 pending.
- Bar units: second, minute, hour, day, week, month.

## Server settings

Each server has its own credentials and settings (its `env` in the broker
config): at least the trading switch, allowed accounts and symbols, the size
and position limits, the daily loss limit, and the journal path.

## Checking a server

```bash
node scripts/check-broker-mcp.js [--account <id>] [--symbol MNQ] -- <server command> [args...]
```

Lists the tools and makes read-only calls, checking each result against the
interface. It never places, changes, or cancels an order, or writes the journal.
Against a replay server (`get_server_config` reports `replay: true`), or with
a replay clock set (`FTH_REPLAY_NOW` with a replay broker), every date it sends
is at the replay clock rather than the wall clock, and a `get_bars` reply with
a bar that closes after that clock fails the check (look-ahead).

## Not in the interface

- Market data beyond OHLCV bars, quotes and the at-level values of
  `get_level_flow`. A server may add fields to its bars (`get_bars`, above);
  the harness computes nothing of the kind itself.

## In the harness

| File | Role |
|---|---|
| `scripts/lib/broker/interface.js` | This document as data |
| `scripts/lib/broker/config.js` | The broker config: which server, its journal and variables |
| `scripts/lib/broker/mcp-client.js` | A minimal MCP stdio client |
| `scripts/lib/broker/adapter.js` | The adapter the runner and CLIs use |
| `scripts/lib/broker/conformance.js`, `scripts/check-broker-mcp.js` | The conformance checker |
