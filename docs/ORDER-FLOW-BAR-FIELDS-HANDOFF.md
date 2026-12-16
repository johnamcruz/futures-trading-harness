# Bar-field words: what the broker servers add

A hand-off note for the live and the replay broker servers (their own
repositories; the harness does not edit them). The harness has no meaning
for any extra bar field and writes none (`docs/ORDER-FLOW.md`). Until a
server says what a field means, the briefing prints the field's values bare
(the `Broker bar fields` line) and the agents treat it as unknown
(`skills/broker-bar-fields`). Nothing here changes any bar, any tool or any
order.

## What to add

In `get_server_config`, one optional key, `barFields`
(`docs/BROKER-MCP-INTERFACE.md`): for each field the server wants a reader
to see, an entry `{ meaning, per?, digits? }` keyed by the field's dotted
path on a bar.

- `meaning`: one line, the server's own words, at most 250 characters, with no
  control, zero-width, bidi, byte-order-mark, tab or line-separator character
  (the conformance check refuses it):
  what the value measures, which sign is which side, and its range or unit.
  The live server writes it from its design document; the replay server
  carries the same text (the replay reproduces the live server's output, so
  the words are the same too, and a golden file can pin them).
- `per`: set it on a size that only reads against the bar's volume
  (a count of large prints): the harness shows the value divided by that
  bar value. Name the server's own flow volume (`flow.volume`, the volume
  its sided values are counted in), never the bar's `v`: on a micro, `v`
  is the micro's own volume while the flow values may be its full-size
  contract's, so the ratio would mix two contracts. Leave it off a value
  that is already a ratio or a bounded score.
  A window value (the last 3 or 5 bars) is a sum over several bars: divide
  it by a bar value of the same span if the server serves one (`per` may name
  any value on the bar, such as a window volume), and otherwise say in
  the meaning which volume the share is of, so a reader does not read a share
  above 1 as an error.
  The harness shows no value for a missing, null, non-numeric, zero, negative or
  non-finite divisor, or a non-finite ratio.
- `digits`: decimals to show (0 to 6). Required with `per`; give it on a
  bounded score too (two is enough for a value in -1 to 1) so the line is
  not 17 decimals wide.
- At most `prompt.brokerFieldsShown` entries are printed (23 as shipped;
  one left out is named on the line). Choose the few that matter for a decision
  once per completed bar, and describe only values whose meaning the server
  can state truly on both servers. The approved set is the four below: the
  trade-based share (already a bounded ratio, no `per`), whether the bar is
  complete, and the large buy and large sell prints as shares of the flow
  volume. A net signed volume per bar volume is left out (with the right
  divisor it equals the trade-based share), and so is the quote-based score
  (an unbounded sum of contracts, not a -1 to 1 score, and not yet validated
  against live). A server may order its entries as it likes; the harness
  keeps its order.

The approved entries (the words are the server's to own; `<largePrint>` is
the server's configured large-print size, filled in when the text is built):

```json
"barFields": {
  "flow.ofiTrade": { "digits": 2, "meaning": "Buyer-initiated minus seller-initiated traded volume over their sum for this bar, -1 to 1: positive = buyers traded more, near 0 = about even. Null when the bar is not complete or had no trades. A micro's bar shows its full-size contract's trades." },
  "flow.complete": { "meaning": "True when every minute of the bar is complete in this server's data; when false, the bar's other flow values are null and say nothing." },
  "flow.largeBuy": { "per": "flow.volume", "digits": 3, "meaning": "Share (0 to 1) of the bar's traded volume in buyer-initiated prints of at least <largePrint> contracts each. Null when the bar is not complete or had no trades." },
  "flow.largeSell": { "per": "flow.volume", "digits": 3, "meaning": "Share (0 to 1) of the bar's traded volume in seller-initiated prints of at least <largePrint> contracts each. Null when the bar is not complete or had no trades." }
}
```

## What the reference servers describe

Sixteen entries today; twenty-three once the servers' stack-zone change
merges. All are printed (`prompt.brokerFieldsShown` 23; the owner asked
that the model get every value served):

- the bar's net, its running sums since the session start and since the
  regular-session open, the two stacked runs' lengths, the bar's most
  traded price, the trade-based and quote-based scores, the large buy and
  sell prints (per `flow.volume`), and completeness;
- each run's traded volume and that volume per minute against the
  session's normal, and the minutes the normal is of;
- the run's price zone, `flow.stackedBuyLow` / `flow.stackedBuyHigh` and
  `flow.stackedSellLow` / `flow.stackedSellHigh` (null with no run);
- each run's weakest level ratio, `flow.stackedBuyMinRatio` /
  `flow.stackedSellMinRatio`, rounded down (4 = every level at least 4:1;
  null with no run);
- `flow.volumeVsRecent`: the bar's volume over the mean of the 10 same-size
  spans before it, rounded down (1.5 = 150%); null until 10 complete spans
  of the bar's session (from the session start, not the regular-session
  open).

The last seven are added by the servers' stack-zone change; until a server
describes one, the line does not show it and the agents read it as
unknown. Their meaning is the servers' words, as with every entry.

## Parity

Live is the truth. The replay server returns the same `barFields` text for
the same field, and the replay's golden files add the key. Where history
infers a side that live reads from the exchange flag, or a score is not yet
validated against live, the meaning says so in the same words on both
servers; the harness will print it as written.

## What the harness does with it

It reads `barFields` once when the runner starts (never again in a run),
prints each described field's last three values beside the server's words,
and leaves every other field to the JSON. A level's state line (a sweep, or
a level held on a burst) ends with the values of the one bar it names, by
that bar's time, as the server says to show them, without the words again
(they are on the main line, once); a field the main line does not describe
gets no value there. Nothing is summed or compared across bars. It draws
no conclusion from any field: the gate, sizing, exits and entry checks do
not read them
(`skills/broker-bar-fields`, `skills/vwap-volume-profile`). The check:
`node scripts/check-broker-mcp.js -- <server command>`.
