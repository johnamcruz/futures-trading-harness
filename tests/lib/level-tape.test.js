'use strict';

// The tape at a level as the broker describes it (scripts/lib/trading/level-tape.js): only a complete result is read, only
// described keys are printed, every Level line within reach gets its own Tape line over the briefing's window (values, no trades near it, or unknown with the reason), and a missing source prints nothing.

const test = require('node:test');
const assert = require('node:assert');
const LT = require('../../scripts/lib/trading/level-tape');
const { tmpDir } = require('../helpers');

const words = { a: { meaning: 'a count at the price' }, b: { meaning: 'where price came from' } };
const result = (o = {}) => ({ contractId: 'MNQ', since: '2026-10-07T13:57:00.000Z', asOf: '2026-10-07T14:00:00.000Z', complete: true, levels: [{ price: 21530.1, levelPrice: 21530, a: 7, b: 'above', z: 1 }, { price: 21540, levelPrice: 21540, a: 1, b: 'below', z: 2 }], ...o });

test('levelDocsOf: the valid words only (barFields entry rules, no cap on the count); a malformed entry is named', () => {
  assert.deepStrictEqual(LT.levelDocsOf({ levelFields: words }), { docs: words, dropped: [] });
  const r = LT.levelDocsOf({ levelFields: { ...words, c: { meaning: 'a\nb' } } });
  assert.deepStrictEqual(Object.keys(r.docs), ['a', 'b']);
  assert.match(r.dropped.join(), /c: meaning/);
  assert.deepStrictEqual(LT.levelDocsOf({}), { docs: null, dropped: [] });
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, k) => [`k${k}`, { meaning: 'w' }]));
  assert.strictEqual(Object.keys(LT.levelDocsOf({ levelFields: many }).docs).length, 40);
  assert.deepStrictEqual([...LT.describedOf(words)], ['a', 'b']);
  assert.strictEqual(LT.describedOf(null).size, 0);
});

test('valuesOf: the entry at the price (within half a tick) from a complete result; nothing from an incomplete, malformed or missing one', () => {
  assert.deepStrictEqual(LT.valuesOf(result(), 21530, 0.25), { complete: true, values: { a: 7, b: 'above', z: 1 }, note: null });
  assert.deepStrictEqual(LT.valuesOf(result(), 21540, 0.25).values, { a: 1, b: 'below', z: 2 });
  assert.deepStrictEqual(LT.valuesOf(result({ complete: false, note: 'gap' }), 21530, 0.25), { complete: false, values: {}, note: 'gap' });
  assert.deepStrictEqual(LT.valuesOf(result(), 21531, 0.25).values, {}, 'no entry for another price');
  for (const bad of [null, {}, { complete: true, levels: 'x' }, result({ complete: 'true' })]) assert.deepStrictEqual(LT.valuesOf(bad, 21530, 0.25).values, {});
  assert.deepStrictEqual(LT.valuesOf(result(), 21530, 0).values, {}, 'no tick: nothing');
  // A nested or non-finite value is never passed on.
  assert.deepStrictEqual(LT.valuesOf(result({ levels: [{ price: 1, levelPrice: 1, a: { x: 1 }, b: Infinity, c: 2 }] }), 1, 0.25).values, { c: 2 });
});

test('tapeLevels: the marks (the briefing\'s Level lines) within reach of price, nearest first, one per price, at most `max`; each with its bars\' closest approach', () => {
  const st = (name, price, reachTicks = 0) => ({ name, price, reachTicks });
  const states = [st('prior VAH', 21540, 3), st('overnight high', 21535), st('session VAH', 21535, 0), st('prior VAL', 21520, 2), st('far', 21600, 9)];
  assert.deepStrictEqual(LT.tapeLevels(states, { price: 21534, tick: 0.25, maxTicks: 80, max: 6 }), [
    { name: 'overnight high', price: 21535, reachTicks: 0 }, { name: 'prior VAH', price: 21540, reachTicks: 3 }, { name: 'prior VAL', price: 21520, reachTicks: 2 },
  ], 'the far level is out of reach (66 pts > 20 pts); the second name on 21535 is the same price');
  assert.deepStrictEqual(LT.tapeLevels(states, { price: 21534, tick: 0.25, maxTicks: 80, max: 2 }).map(l => l.name), ['overnight high', 'prior VAH'], 'the nearest `max`');
  assert.deepStrictEqual(LT.tapeLevels(states, { price: 21534, tick: 0.25, maxTicks: 10, max: 6 }).map(l => l.name), ['overnight high'], 'within reach only');
  assert.deepStrictEqual(LT.tapeLevels([{ price: 21534 }], { price: 21534, tick: 0.25, maxTicks: 8, max: 6 }), [{ name: 'a level', price: 21534, reachTicks: null }], 'an unnamed level; no reach known');
  for (const [bad, price] of [[null, 1], ['x', 1], [states, NaN]]) assert.deepStrictEqual(LT.tapeLevels(bad, { price, tick: 0.25, maxTicks: 80, max: 6 }), []);
  assert.deepStrictEqual(LT.tapeLevels(states, { price: 21534, tick: 0, maxTicks: 80, max: 6 }), [], 'no tick: none');
});

test('tapeOf and the lines: each level\'s own line (values, no trades near it, or unknown with the reason), the words once', () => {
  const levels = [{ name: 'opening range low', price: 21530, reachTicks: 0 }, { name: 'prior VAH', price: 21540, reachTicks: 9 }, { name: 'gone', price: 21550, reachTicks: 0 }];
  const r = result({ bandTicks: 2 });
  const tape = LT.tapeOf(r, levels, { tick: 0.25, since: '2026-10-07T13:57:00.000Z', now: new Date('2026-10-07T14:00:01Z'), words });
  const line = (name, price) => LT.tapeLineFor(tape, { name, price });
  assert.strictEqual(line('opening range low', 21530), '- Tape at opening range low 21530 (the broker\'s values, 2026-10-07T13:57:00.000Z-2026-10-07T14:00:00.000Z ET): a 7; b "above".');
  assert.strictEqual(line('prior VAH', 21540), '- Tape at prior VAH 21540 (2026-10-07T13:57:00.000Z-2026-10-07T14:00:00.000Z ET): no trades near prior VAH 21540 (no bar of the window came within the broker\'s band of 2 ticks of it; the closest was 9 ticks away).');
  // At the band's edge (the closest bar exactly bandTicks away) a trade was within the band: the values print.
  const edge = LT.tapeOf(r, [{ name: 'prior VAH', price: 21540, reachTicks: 2 }], { tick: 0.25, since: '2026-10-07T13:57:00.000Z', now: new Date('2026-10-07T14:00:01Z'), words });
  assert.match(LT.tapeLineFor(edge, { name: 'prior VAH', price: 21540 }), /broker's values.*: a 1; b "below"\.$/);
  assert.match(LT.tapeLineFor(LT.tapeOf(r, [{ name: 'prior VAH', price: 21540, reachTicks: 3 }], { tick: 0.25, since: '2026-10-07T13:57:00.000Z', words }), { name: 'prior VAH', price: 21540 }), /no trades near/, 'one tick past it: none');
  assert.strictEqual(line('gone', 21550), '- Tape at gone 21550: unknown (no entry for 21550).');
  assert.strictEqual(line('prior VAH', 21541), null, 'another price: not this level\'s');
  assert.strictEqual(line('other name', 21540), null, 'a second name on the price: the line is the first one\'s');
  assert.strictEqual(LT.tapeWordsLine(tape), '- Tape words (the broker\'s; its normal: unknown (not served)): a: a count at the price | b: where price came from');
  assert.strictEqual(LT.tapeShown(tape), true);
  // The band unknown (a server that echoes none): the values print as they are, never "no trades".
  const noBand = LT.tapeOf(result(), levels, { tick: 0.25, words });
  assert.match(LT.tapeLineFor(noBand, { name: 'prior VAH', price: 21540 }), /broker's values.*: a 1; b "below"\.$/);
  // A described key the entry lacks entirely: unknown, never a blank line.
  const bare = LT.tapeOf(result({ levels: [{ price: 21530, levelPrice: 21530, z: 1 }] }), levels.slice(0, 1), { tick: 0.25, words });
  assert.strictEqual(LT.tapeLineFor(bare, { name: 'opening range low', price: 21530 }), '- Tape at opening range low 21530: unknown (no described value).');
  // The words print whenever a Tape line prints: they are the keys a plan's flow condition may name.
  assert.strictEqual(LT.tapeWordsLine(bare), '- Tape words (the broker\'s; its normal: unknown (not served)): a: a count at the price | b: where price came from', 'no values printed: the words still print');
  // An incomplete result: every level unknown, with the server's note.
  const part = LT.tapeOf(result({ complete: false, note: 'book reset' }), levels, { tick: 0.25, words });
  assert.deepStrictEqual(levels.map(l => LT.tapeLineFor(part, l)), levels.map(l => `- Tape at ${l.name} ${l.price}: unknown (book reset).`));
  assert.strictEqual(LT.tapeShown(part), true, 'an unknown line prints too');
});

test('tapeFailed: a failed read is every level\'s unknown line with the reason, one line, capped; no words, no levels: nothing', () => {
  const levels = [{ name: 'prior VAL', price: 18180.5, reachTicks: 0 }];
  const t = LT.tapeFailed(levels, 'tools/call get_level_flow: no answer in 30 s\nmore', { since: 'x', words });
  assert.strictEqual(LT.tapeLineFor(t, levels[0]), '- Tape at prior VAL 18180.5: unknown (tools/call get_level_flow: no answer in 30 s more).');
  assert.ok(LT.tapeLineFor(LT.tapeFailed(levels, 'y'.repeat(5000), { words }), levels[0]).length < 400, 'the server\'s text is capped');
  assert.strictEqual(LT.tapeWordsLine(t), '- Tape words (the broker\'s): a: a count at the price | b: where price came from', 'a failed read: the words still print');
  const noTrades = LT.tapeOf(result({ bandTicks: 2 }), [{ name: 'far', price: 21540, reachTicks: 9 }], { tick: 0.25, words });
  assert.match(LT.tapeLineFor(noTrades, { name: 'far', price: 21540 }), /no trades near/);
  assert.strictEqual(LT.tapeWordsLine(noTrades), '- Tape words (the broker\'s; its normal: unknown (not served)): a: a count at the price | b: where price came from', 'only no-trades lines: the words still print');
  for (const none of [null, {}, { ...t, words: null }, { ...t, levels: [] }]) {
    assert.strictEqual(LT.tapeShown(none), false);
    assert.strictEqual(LT.tapeWordsLine(none), null, 'no Tape line: no words');
    assert.strictEqual(LT.tapeLineFor(none, levels[0]), null);
  }
});

test('the words kept for the gateway: written by the runner, read back validated; none or unreadable: no described key', () => {
  const home = tmpDir();
  assert.strictEqual(LT.readLevelDocs(home), null);
  LT.writeLevelDocs(home, words);
  assert.deepStrictEqual(LT.readLevelDocs(home), words);
  LT.writeLevelDocs(home, null);
  assert.strictEqual(LT.readLevelDocs(home), null);
  require('fs').writeFileSync(require('path').join(home, 'broker-level-fields.json'), '{"docs":{"a":{"meaning":"x\\ny"}}}\n');
  assert.strictEqual(LT.readLevelDocs(home), null);
});

test('the runner\'s tape step: one read for every level in reach over the briefing\'s window, each line under its own Level line; a failed read prints unknown', async () => {
  const { tapeRecorder } = require('../../scripts/lib/runner-wiring');
  const { readBriefing, writeBriefing, renderBriefing } = require('../../scripts/lib/trading/briefing');
  const home = tmpDir();
  const state = (name, price, away, reachTicks) => ({ name, price, side: 'high', away, span: 10, state: 'untouched', reachTicks });
  const states = [state('opening range low', 21530, -1, 0), state('prior VAH', 21540, 9, 12), state('far', 21600, 69, 200)];
  const brief = (price, extra = {}) => writeBriefing(home, { symbol: 'MNQ', contractId: 'MNQ', minutes: 3, price, asOf: '2026-10-07T13:57:00.000Z', closedAt: '2026-10-07T14:00:00.000Z', sections: { m3: { version: 1, validUntil: '2026-10-07T14:03:00.000Z', data: { levelStates: states, tapeWindow: { since: '2026-10-07T13:30:00.000Z', until: '2026-10-07T14:00:00.000Z', levels: LT.tapeLevels(states, { price, tick: 0.25, maxTicks: 80, max: 6 }) }, ...extra } } } });
  const asks = [];
  const client = reply => ({ levelDocs: words, levelFlow: async (id, args, opts) => { asks.push([id, args, opts]); if (reply instanceof Error) throw reply; return reply; } });
  const item = { symbol: 'MNQ', contractId: 'MNQ', tickSize: 0.25, lane: 0, bar: { t: '2026-10-07T13:57:00.000Z' } };
  brief(21531);
  const clock = () => new Date('2026-10-07T14:00:01Z');
  const reply = result({ since: '2026-10-07T13:30:00.000Z', bandTicks: 2 });
  await tapeRecorder({ home, client: client(reply), now: clock, timeoutMs: 1234 })(item);
  assert.deepStrictEqual(asks[0], ['MNQ', { prices: [21530, 21540], since: '2026-10-07T13:30:00.000Z', until: '2026-10-07T14:00:00.000Z' }, { timeoutMs: 1234 }], 'one read, every level in reach, the window, its own timeout');
  const lines = renderBriefing(readBriefing(home, 'MNQ'), { now: new Date('2026-10-07T14:00:00Z') }).split('\n').filter(l => /^- (Tape|Level)/.test(l));
  assert.deepStrictEqual(lines, [
    '- Level opening range low 21530 (1 below): untouched (no bar within reach in 10 bars of the session).',
    '- Tape at opening range low 21530 (the broker\'s values, 09:30-10:00 ET): a 7; b "above".',
    '- Level prior VAH 21540 (9 above): untouched (no bar within reach in 10 bars of the session).',
    '- Tape at prior VAH 21540 (09:30-10:00 ET): no trades near prior VAH 21540 (no bar of the window came within the broker\'s band of 2 ticks of it; the closest was 12 ticks away).',
    '- Level far 21600 (69 above): untouched (no bar within reach in 10 bars of the session).',
    '- Tape words (the broker\'s; its normal: unknown (not served)): a: a count at the price | b: where price came from',
  ]);
  // Without a test's timeoutMs (as wireRunner builds it): the config's runner.levelFlowTimeoutMs, never the adapter default.
  brief(21531);
  asks.length = 0;
  await tapeRecorder({ home, client: client(reply), now: clock })(item);
  assert.deepStrictEqual(asks[0][2], { timeoutMs: require('../../scripts/lib/tunables').runner().runner.levelFlowTimeoutMs });
  // A lost read, a reply for another window, one ending after the clock, an incomplete one: every level in reach prints unknown.
  for (const [c, why] of [[client(new Error('tools/call get_level_flow: no answer in 30 s')), /no answer in 30 s/], [client(result({ since: '2026-10-07T13:57:00.000Z' })), /another window/], [client(result({ since: '2026-10-07T13:30:00.000Z', asOf: '2026-10-07T14:00:02.000Z' })), /after the clock/], [client(result({ since: '2026-10-07T13:30:00.000Z', complete: false, note: 'gap' })), /gap/]]) {
    brief(21531);
    await tapeRecorder({ home, client: c, now: clock })(item);
    const all = renderBriefing(readBriefing(home, 'MNQ')).split('\n');
    assert.strictEqual(all.filter(l => l.startsWith('- Tape words')).length, 1, 'the words print with unknown lines too');
    const tapeLines = all.filter(l => l.startsWith('- Tape at'));
    assert.strictEqual(tapeLines.length, 2, tapeLines.join('\n'));
    for (const l of tapeLines) { assert.match(l, /^- Tape at .*: unknown \(/); assert.match(l, why); }
  }
  // The runner passes the window's end (the decision bar's close): a reply past it is unknown even when the clock is later (live).
  brief(21531);
  const logged = [];
  await tapeRecorder({ home, client: client(result({ since: '2026-10-07T13:30:00.000Z', asOf: '2026-10-07T14:00:30.000Z' })), now: () => new Date('2026-10-07T14:05:00Z'), log: (m, lvl) => logged.push([lvl, m]) })(item);
  assert.ok(logged.length && logged.every(([lvl, m]) => lvl === 'error' && /after the bar's close/.test(m)), `a reply past the close is a server fault, logged as an error: ${JSON.stringify(logged)}`);
  for (const l of renderBriefing(readBriefing(home, 'MNQ')).split('\n').filter(x => x.startsWith('- Tape at'))) assert.match(l, /unknown \(a reply ending after the bar's close/);
  // No words (a server without the tool), no level in reach, no window: no tape, nothing printed, nothing asked.
  asks.length = 0;
  for (const [c, price, extra] of [[{ levelDocs: null, levelFlow: async () => reply }, 21531, {}], [client(reply), 21700, {}], [client(reply), 21531, { tapeWindow: null }]]) {
    brief(price, extra);
    await tapeRecorder({ home, client: c, now: clock })(item);
    const b = readBriefing(home, 'MNQ');
    assert.ok(!b.tape, JSON.stringify(b.tape));
    assert.ok(!renderBriefing(b).includes('Tape'));
  }
  assert.strictEqual(asks.length, 0);
});

test('review round 1: a reply for another window, an over-long string, the kept words cleared, a prototype-named key, an unnamed level', () => {
  assert.deepStrictEqual(LT.valuesOf(result({ since: '2020-01-01T00:00:00.000Z' }), 21530, 0.25, { since: '2026-10-07T13:57:00.000Z' }).values, {});
  assert.deepStrictEqual(LT.valuesOf(result({ asOf: '2026-10-07T13:00:00.000Z' }), 21530, 0.25).values, {}, 'asOf before since');
  assert.deepStrictEqual(LT.valuesOf(result(), 21530, 0.25, { since: '2026-10-07T13:57:00Z' }).values.a, 7, 'the same instant in another spelling');
  assert.deepStrictEqual(LT.valuesOf(result({ levels: [{ price: 1, levelPrice: 1, a: 'x'.repeat(251), b: 'ok' }] }), 1, 0.25).values, { b: 'ok' });
  const home = tmpDir();
  LT.keepLevelDocs(home, words);
  assert.deepStrictEqual(LT.readLevelDocs(home), words);
  LT.keepLevelDocs(home, null);
  assert.strictEqual(LT.readLevelDocs(home), null, 'a server without words removes the earlier copy');
  const { flowHolds } = require('../../scripts/lib/trading/armed-entry');
  assert.strictEqual(flowHolds([{ field: 'constructor', op: '!=', value: 'z' }], {}, new Set(['constructor'])), false);
});

test('never silent: a null value is unknown (null), a described key the entry lacks is unknown (not served), a filtered one unknown (not printable); the reply\'s normal printed as served', () => {
  const levels = [{ name: 'prior VAL', price: 21530, reachTicks: 0 }];
  const normal = { basis: 'session', from: '2026-10-06T22:00:00.000Z', minutes: 958, volumePerMin: 300, absDeltaPerMin: 40, meanPrint: 1.21, restingPerLevel: null };
  const r = result({ normal, levels: [{ price: 21530, levelPrice: 21530, a: null, b: 'x'.repeat(300) }] });
  const tape = LT.tapeOf(r, levels, { tick: 0.25, since: '2026-10-07T13:57:00.000Z', words });
  assert.strictEqual(LT.tapeLineFor(tape, levels[0]), '- Tape at prior VAL 21530 (the broker\'s values, 2026-10-07T13:57:00.000Z-2026-10-07T14:00:00.000Z ET): a unknown (null); b unknown (not printable).');
  const bare = LT.tapeOf(result({ normal, levels: [{ price: 21530, levelPrice: 21530, a: 1 }] }), levels, { tick: 0.25, since: '2026-10-07T13:57:00.000Z', words });
  assert.match(LT.tapeLineFor(bare, levels[0]), /a 1; b unknown \(not served\)\.$/);
  // The baseline as the server served it: the interface's keys and values, no meaning of the harness's.
  assert.strictEqual(LT.tapeWordsLine(tape, { et: x => `et(${x})` }), "- Tape words (the broker's; its normal: basis \"session\", from et(2026-10-06T22:00:00.000Z) ET, minutes 958, volumePerMin 300, absDeltaPerMin 40, meanPrint 1.21, restingPerLevel unknown (null)): a: a count at the price | b: where price came from");
  const nul = LT.tapeOf(result({ normal: null }), levels, { tick: 0.25, words });
  assert.match(LT.tapeWordsLine(nul), /\(the broker's; its normal: unknown \(null\)\)/);
  // A baseline whose first minute is after the window's start is not a baseline before it: unknown, with why.
  const late = LT.tapeOf(result({ normal: { ...normal, from: '2026-10-07T13:58:00.000Z' } }), levels, { tick: 0.25, since: '2026-10-07T13:57:00.000Z', words });
  assert.match(LT.tapeWordsLine(late, { et: x => x.slice(11, 16) }), /its normal: unknown \(it starts 13:58 ET, after the window's start\)/);
  // A failed or incomplete read says no normal: its lines are unknown already.
  assert.strictEqual(LT.tapeOf(result({ complete: false, normal }), levels, { tick: 0.25, words }).normal, null);
  assert.strictEqual(LT.tapeFailed(levels, 'x', { words }).normal, null);
  assert.ok(!LT.tapeWordsLine(LT.tapeFailed(levels, 'x', { words })).includes('normal'));
});

test('as of the decision bar\'s close: a reply ending after the window asked (the bar\'s close) is never read; an end off the minute prints to the second', () => {
  const levels = [{ name: 'prior VAL', price: 21530, reachTicks: 0 }];
  const since = '2026-10-07T13:57:00.000Z';
  const until = '2026-10-07T14:00:00.000Z';
  const late = LT.tapeOf(result({ asOf: '2026-10-07T14:00:01.000Z' }), levels, { tick: 0.25, since, until, now: new Date('2026-10-07T14:05:00Z'), words });
  assert.strictEqual(LT.tapeLineFor(late, levels[0]), '- Tape at prior VAL 21530: unknown (a reply ending after the bar\'s close (2026-10-07T14:00:01.000Z)).');
  const onClose = LT.tapeOf(result(), levels, { tick: 0.25, since, until, now: new Date('2026-10-07T14:05:00Z'), words });
  assert.match(LT.tapeLineFor(onClose, levels[0], { et: x => x.slice(11, 16) }), /\(the broker's values, 13:57-14:00 ET\): a 7/);
  // The server ended it 2 s before its now (read within 2 s of the close): the line says so, never the close.
  const early = LT.tapeOf(result({ asOf: '2026-10-07T13:59:58.000Z' }), levels, { tick: 0.25, since, until, now: new Date('2026-10-07T14:00:00Z'), words });
  assert.match(LT.tapeLineFor(early, levels[0], { et: x => x.slice(11, 16) }), /\(the broker's values, 13:57-13:59:58 ET\): a 7/);
});

test('round 2 D: the reply\'s normal prints every key it serves, as served, in its order; only `from` is formatted, after validation; no key it does not serve', () => {
  const levels = [{ name: 'prior VAL', price: 21530, reachTicks: 0 }];
  const normal = { minutes: 958, basis: 'session', extraKey: 4.5, from: '2026-10-06T22:00:00.000Z', blob: { a: 1 } };
  const tape = LT.tapeOf(result({ normal }), levels, { tick: 0.25, since: '2026-10-07T13:57:00.000Z', words });
  assert.strictEqual(LT.tapeWordsLine(tape, { et: x => `et(${x})` }).split('): ')[0], "- Tape words (the broker's; its normal: minutes 958, basis \"session\", extraKey 4.5, from et(2026-10-06T22:00:00.000Z) ET, blob unknown (not printable)");
  const bad = LT.tapeOf(result({ normal: { from: 'yesterday', minutes: 3 } }), levels, { tick: 0.25, since: '2026-10-07T13:57:00.000Z', words });
  assert.match(LT.tapeWordsLine(bad), /its normal: from unknown \(unreadable time\), minutes 3\)/);
  assert.doesNotMatch(LT.tapeWordsLine(bad), /not served/, 'no key the server did not serve');
});

test('round 3: the served normal is capped at prompt.brokerFieldsBytes (the rest counted), served strings and odd keys are quoted, an empty normal is unknown (empty), a non-ISO from is unreadable', () => {
  const levels = [{ name: 'prior VAL', price: 21530, reachTicks: 0 }];
  const since = '2026-10-07T13:57:00.000Z';
  const cap = require('../../scripts/lib/tunables').runner().prompt.brokerFieldsBytes;
  const big = Object.fromEntries(Array.from({ length: 1000 }, (_x, k) => [`k${k}`, k]));
  const line = LT.tapeWordsLine(LT.tapeOf(result({ normal: big }), levels, { tick: 0.25, since, words }));
  const clause = /its normal: (.*?)\): a: /.exec(line)[1];
  assert.ok(Buffer.byteLength(clause) <= cap, `${Buffer.byteLength(clause)} bytes`);
  assert.match(clause, /; \+\d+ more not shown$|, \+\d+ more not shown$/);
  const n = Number(/\+(\d+) more not shown$/.exec(clause)[1]);
  assert.strictEqual(n + clause.split(', ').length - 1, 1000, 'every key printed or counted');
  // A served string that looks like the harness's unknown, and a key that would restructure the line, are quoted.
  const odd = LT.tapeWordsLine(LT.tapeOf(result({ normal: { basis: 'unknown (null)', 'a, b': 1 }, levels: [{ price: 21530, levelPrice: 21530, a: 'unknown (null)' }] }), levels, { tick: 0.25, since, words }));
  assert.ok(odd.includes('its normal: basis "unknown (null)", "a, b" 1)'), odd);
  const tl = LT.tapeLineFor(LT.tapeOf(result({ levels: [{ price: 21530, levelPrice: 21530, a: 'unknown (null)' }] }), levels, { tick: 0.25, since, words }), levels[0]);
  assert.ok(tl.includes('a "unknown (null)"'), tl);
  assert.match(LT.tapeWordsLine(LT.tapeOf(result({ normal: {} }), levels, { tick: 0.25, since, words })), /its normal: unknown \(empty\)\)/);
  const num = LT.tapeWordsLine(LT.tapeOf(result({ normal: { from: 99999, minutes: 3 } }), levels, { tick: 0.25, since, words }));
  assert.match(num, /its normal: from unknown \(unreadable time\), minutes 3\)/);
  assert.doesNotMatch(num, /after the window/);
});

test('round 4: a normal key over the word limit is counted, never dropped silently; only long keys print the count; a zone-less time is unreadable', () => {
  const levels = [{ name: 'prior VAL', price: 21530, reachTicks: 0 }];
  const since = '2026-10-07T13:57:00.000Z';
  const long = 'k'.repeat(300);
  const one = LT.tapeWordsLine(LT.tapeOf(result({ normal: { minutes: 5, [long]: 1 } }), levels, { tick: 0.25, since, words }));
  assert.ok(one.includes('its normal: minutes 5, +1 more not shown)'), one);
  const only = LT.tapeWordsLine(LT.tapeOf(result({ normal: { [long]: 1, [`${long}x`]: 2 } }), levels, { tick: 0.25, since, words }));
  assert.ok(only.includes('its normal: +2 more not shown)'), only);
  assert.doesNotMatch(only, /its normal: \)/);
  // A served time with no zone (read as local time otherwise) or a zone-less window is unreadable, never guessed.
  const local = LT.tapeWordsLine(LT.tapeOf(result({ normal: { from: '2026-10-06T22:00:00', minutes: 3 } }), levels, { tick: 0.25, since, words }));
  assert.match(local, /its normal: from unknown \(unreadable time\), minutes 3\)/);
  const offset = LT.tapeWordsLine(LT.tapeOf(result({ normal: { from: '2026-10-06T18:00:00-04:00', minutes: 3 } }), levels, { tick: 0.25, since, words }), { et: x => `et(${x})` });
  assert.ok(offset.includes('from et(2026-10-06T18:00:00-04:00) ET'), offset);
  const zoneless = LT.valuesOf(result({ since: '2026-10-07T13:57:00', asOf: '2026-10-07T14:00:00' }), 21530, 0.25);
  assert.strictEqual(zoneless.complete, false);
  assert.match(zoneless.note, /unreadable time/);
  // Each of the two alone: a zone-less since with a zoned asOf, and the reverse, is unreadable too.
  for (const [s, a] of [['2026-10-07T13:57:00', '2026-10-07T14:00:00.000Z'], ['2026-10-07T13:57:00.000Z', '2026-10-07T14:00:00']]) {
    const one = LT.valuesOf(result({ since: s, asOf: a }), 21530, 0.25);
    assert.strictEqual(one.complete, false, `${s} to ${a}`);
    assert.match(one.note, /unreadable time/, `${s} to ${a}`);
  }
});
