'use strict';

// The tape at a level as the broker describes it (scripts/lib/trading/level-tape.js): only a complete result is read, only
// described keys are printed, the level is the nearest within reach, and a missing source prints nothing.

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

test('tapeLevel: the nearest of the levels at price and the nearest above and below, within reach', () => {
  const b = (room, price = 21534) => ({ price, sections: { m3: { data: { nearestLiquidity: room } } } });
  const room = { above: [{ name: 'prior VAH', price: 21540 }, { name: 'far', price: 21535 }], below: [{ name: 'opening range low', price: 21530 }] };
  assert.deepStrictEqual(LT.tapeLevel(b(room), { tick: 0.25, maxTicks: 80 }), { name: 'opening range low', price: 21530 });
  assert.deepStrictEqual(LT.tapeLevel(b({ ...room, at: [{ name: 'round number', price: 21534 }] }), { tick: 0.25, maxTicks: 80 }), { name: 'round number', price: 21534 });
  assert.strictEqual(LT.tapeLevel(b(room), { tick: 0.25, maxTicks: 10 }), null, 'out of reach');
  assert.strictEqual(LT.tapeLevel({ price: 1 }, { tick: 0.25, maxTicks: 80 }), null);
});

test('tapeLines: the described values with the broker\'s words; nothing for no tape, an incomplete one, or no words', () => {
  const tape = { level: { name: 'opening range low', price: 21530 }, since: '13:57', asOf: '14:00', complete: true, values: { a: 7, b: null, z: 1 }, words };
  assert.deepStrictEqual(LT.tapeLines(tape), [
    '- Tape at opening range low 21530 (the broker\'s values, 13:57-14:00 ET): a 7; b null.',
    '- Tape words (the broker\'s): a: a count at the price | b: where price came from',
  ]);
  for (const t of [null, { ...tape, complete: false }, { ...tape, words: null }, { ...tape, values: { z: 1 } }]) assert.deepStrictEqual(LT.tapeLines(t), []);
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

test('the runner\'s tape step: the exact Tape lines for a fixture moment; no words, no level in reach, a failed or incomplete read: no tape', async () => {
  const { tapeRecorder } = require('../../scripts/lib/runner-wiring');
  const { readBriefing, writeBriefing, renderBriefing } = require('../../scripts/lib/trading/briefing');
  const home = tmpDir();
  const brief = price => writeBriefing(home, { symbol: 'MNQ', contractId: 'MNQ', minutes: 3, price, asOf: '2026-10-07T13:57:00.000Z', closedAt: '2026-10-07T14:00:00.000Z', sections: { m3: { version: 1, validUntil: '2026-10-07T14:03:00.000Z', data: { nearestLiquidity: { above: [{ name: 'prior VAH', price: 21540 }], below: [{ name: 'opening range low', price: 21530 }] } } } } });
  const asks = [];
  const client = reply => ({ levelDocs: words, levelFlow: async (id, args) => { asks.push([id, args]); if (reply instanceof Error) throw reply; return reply; } });
  const item = { symbol: 'MNQ', contractId: 'MNQ', tickSize: 0.25, lane: 0, bar: { t: '2026-10-07T13:57:00.000Z' } };
  brief(21531);
  const clock = () => new Date('2026-10-07T14:00:01Z');
  const tape = await tapeRecorder({ home, client: client(result()), now: clock })(item);
  assert.deepStrictEqual(asks[0], ['MNQ', { prices: [21530], since: '2026-10-07T13:57:00.000Z' }]);
  assert.deepStrictEqual(tape.values, { a: 7, b: 'above', z: 1 });
  const lines = renderBriefing(readBriefing(home, 'MNQ'), { now: new Date('2026-10-07T14:00:00Z') }).split('\n').filter(l => l.startsWith('- Tape'));
  assert.deepStrictEqual(lines, [
    '- Tape at opening range low 21530 (the broker\'s values, 09:57-10:00 ET): a 7; b above.',
    '- Tape words (the broker\'s): a: a count at the price | b: where price came from',
  ]);
  // A reply for another window (a server ignoring since), or one ending after the clock: no tape.
  for (const [c, price] of [[client(result({ since: '2026-10-07T13:30:00.000Z' })), 21531], [client(result({ asOf: '2026-10-07T14:00:02.000Z' })), 21531], [client(result({ complete: false })), 21531], [client(new Error('lost')), 21531], [client(result()), 21600], [{ levelDocs: null, levelFlow: async () => result() }, 21531]]) {
    brief(price);
    await tapeRecorder({ home, client: c, now: clock })(item);
    const b = readBriefing(home, 'MNQ');
    assert.ok(!b.tape, JSON.stringify(b.tape));
    assert.ok(!renderBriefing(b).includes('Tape at'));
  }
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
  const b = { price: 100, sections: { m3: { data: { nearestLiquidity: { at: [{ price: 100 }] } } } } };
  assert.deepStrictEqual(LT.tapeLevel(b, { tick: 0.25, maxTicks: 8 }), { name: 'a level', price: 100 });
});
