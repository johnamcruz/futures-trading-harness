'use strict';

// The runner's factual reviews (scripts/lib/trading/runner-reviews.js): an entry seen to end unfilled or flat gets its
// review from the broker's own orders and fills, counted as the order gate counts, never twice, retried on a failure.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const RR = require('../../scripts/lib/trading/runner-reviews');
const { evaluateOrder } = require('../../scripts/lib/trading/order-gate');
const { tmpDir, FAKE_BROKERS, brokerId } = require('../helpers');

const NOW = new Date('2026-10-07T15:00:00Z');
const at = min => new Date(NOW.getTime() - min * 60000).toISOString();
const placed = (id, min, o = {}) => ({ ts: at(min), kind: 'order_placed', contractId: o.contractId || 'MNQ', orderId: id, text: o.text || 'setup:orb long, stop 21495', data: { request: { side: o.side || 'buy', type: 'market', size: 1, stopLossBracket: { ticks: 20, type: 'stop' } }, result: { success: true, orderId: id } } });
const fill = (orderId, min, price, side, pnl = null) => ({ id: Math.random(), orderId, contractId: 'MNQ', creationTimestamp: at(min), price, side, size: 1, profitAndLoss: pnl, fees: 0.37, voided: false });
const ctx = (o = {}) => ({ orders: [], positions: [], fills: [], record: null, cancelled: new Set(), nowMs: NOW.getTime(), tick: 0.25, tickValue: 0.5, ...o });
const one = (entries, o) => RR.reviewFor(RR.coverage(entries)[0], ctx(o));
// The review's facts other than its trip tags (the trade feedback's: their own test below).
const notTrip = t => !String(t).startsWith('trip-');

test('nofill: an entry the runner cancelled, or one gone from the working orders past the grace, with no fill', () => {
  const e = [placed(101, 1)];
  assert.deepStrictEqual(one(e, { orders: [{ id: 101 }] }), { wait: 'still working' });
  assert.deepStrictEqual(one(e, {}), { wait: 'too new to tell from the broker\'s orders' }, 'a minute old: the broker may not list it yet');
  const r = one(e, { cancelled: new Set(['101']) }).review;
  assert.deepStrictEqual([r.kind, r.contractId, r.orderId, r.tags], ['review', 'MNQ', 101, ['by:runner', 'result:nofill', 'setup:orb', 'MNQ']]);
  assert.match(r.text, /^runner: orb long entry order 101 on MNQ ended unfilled \(cancelled by the runner/);
  assert.deepStrictEqual(one([placed(101, 3)], {}).review.tags, ['by:runner', 'result:nofill', 'setup:orb', 'MNQ'], 'three minutes on, not working, no fill');
  // The broker's own orders say how it ended, at once: cancelled, expired or rejected with nothing filled.
  for (const [status, word] of [[3, 'cancelled'], [4, 'expired'], [5, 'rejected']]) {
    const x = one(e, { history: [{ id: 101, status, fillVolume: 0 }] }).review;
    assert.match(x.text, new RegExp(`ended unfilled \\(${word} at the broker; no fill\\)`));
    assert.strictEqual(x.tags[1], 'result:nofill');
  }
  assert.deepStrictEqual(one(e, { history: [{ id: 101, status: 2, fillVolume: 1 }] }), { wait: 'filled (in part) at the broker, its fills not listed yet' });
  // Part filled, then cancelled (the runner's expiry cancel of a part-filled limit), its fills not listed yet: never a
  // nofill, whatever the cancel or the grace says.
  const part = { wait: 'filled (in part) at the broker, its fills not listed yet' };
  assert.deepStrictEqual(one(e, { history: [{ id: 101, status: 3, fillVolume: 1 }], cancelled: new Set(['101']) }), part);
  assert.deepStrictEqual(one([placed(101, 30)], { history: [{ id: 101, status: 3, fillVolume: 1 }] }), part, 'past the grace too');
  // A position open on its family: its fills may lag, so no nofill either.
  const open = [{ contractId: 'MNQ', type: 1, size: 1 }];
  assert.deepStrictEqual(one(e, { cancelled: new Set(['101']), positions: open }), { wait: 'a position is open on its family: its fills may not be listed yet' });
  assert.deepStrictEqual(one([placed(101, 30)], { positions: open }).wait, 'a position is open on its family: its fills may not be listed yet', 'past the grace too');
  // The broker's own word comes first: cancelled with nothing filled is a nofill whatever else is open on the family.
  assert.strictEqual(one(e, { history: [{ id: 101, status: 3, fillVolume: 0 }], positions: open }).review.tags[1], 'result:nofill');
  // The broker's orders unread (history null): the runner's own cancel, or the grace (a broker-side expiry, the
  // model's cancel), with no fill listed and nothing open on the family; under the grace it waits.
  assert.deepStrictEqual(one(e, { history: null }), { wait: 'the broker\'s orders could not be read' });
  assert.match(one([placed(101, 30)], { history: null }).review.text, /ended unfilled \(no longer working; no fill\)/);
  assert.strictEqual(one(e, { history: null, cancelled: new Set(['101']) }).review.tags[1], 'result:nofill');
  assert.deepStrictEqual(one([placed(101, 30)], { history: null, positions: open }).wait, 'a position is open on its family: its fills may not be listed yet');
  assert.deepStrictEqual(one(e, { history: null, cancelled: new Set(['101']), positions: open }).wait, 'a position is open on its family: its fills may not be listed yet');
});

test('win, loss, scratch: the broker\'s fills of its own order, R over the planned stop (20 ticks x 0.25 = 5 points, $10 a contract) net of its fees', () => {
  const e = [placed(101, 30)];
  const closed = exit => [fill(101, 29, 21500, 0), fill(null, 10, exit, 1, 1)];
  // Two fills at $0.37: $0.74 of $10 risk = 0.074R off the price R.
  const win = one(e, { fills: closed(21510) }).review;
  assert.deepStrictEqual(win.tags.filter(notTrip), ['by:runner', 'result:win', 'setup:orb', 'MNQ', 'r:1.93']);
  assert.match(win.text, /filled 21500, out 21510 .*: win, \+1\.93R net of fees on the planned 20-tick stop/);
  assert.deepStrictEqual(one(e, { fills: closed(21495) }).review.tags.filter(notTrip), ['by:runner', 'result:loss', 'setup:orb', 'MNQ', 'r:-1.07']);
  assert.deepStrictEqual(one(e, { fills: closed(21501) }).review.tags.filter(notTrip), ['by:runner', 'result:scratch', 'setup:orb', 'MNQ', 'r:0.13'], '+0.2R before fees is +0.13R net: inside 0.2R');
  assert.deepStrictEqual(one(e, { fills: closed(21501.5) }).review.tags.slice(1, 2), ['result:win'], '+0.23R net is not');
  // A short: down is the win.
  const s = [placed(102, 30, { side: 'sell', text: 'setup:orb short' })];
  assert.deepStrictEqual(one(s, { fills: [fill(102, 29, 21500, 1), fill(null, 10, 21490, 0, 1)] }).review.tags.filter(notTrip), ['by:runner', 'result:win', 'setup:orb', 'MNQ', 'r:1.93']);
  // The gateway's recorded stop wins over the bracket ($20 of risk); no stop known at all: the price move's sign, no r:.
  assert.deepStrictEqual(one(e, { fills: closed(21510), record: { stopTicks: 40 } }).review.tags.filter(notTrip).at(-1), 'r:0.96');
  // A fill's fees or the tick value unknown: no r: (never a different measure under the tag), the price R in the text.
  const unknownFees = one(e, { fills: [fill(101, 29, 21500, 0), { ...fill(null, 10, 21510, 1, 1), fees: null }] }).review;
  assert.deepStrictEqual(unknownFees.tags.filter(notTrip), ['by:runner', 'result:win', 'setup:orb', 'MNQ']);
  assert.match(unknownFees.text, /\+2R before fees on the planned 20-tick stop \(its fees unknown\)/);
  assert.deepStrictEqual(one(e, { fills: closed(21510), tickValue: null }).review.tags.filter(notTrip), ['by:runner', 'result:win', 'setup:orb', 'MNQ']);
  const bare = [{ ...placed(103, 30), data: { request: { side: 'buy' }, result: { success: true, orderId: 103 } } }];
  const noStop = one(bare, { fills: [fill(103, 29, 21500, 0), fill(null, 10, 21490, 1, -5)] }).review;
  assert.deepStrictEqual(noStop.tags.filter(notTrip), ['by:runner', 'result:loss', 'setup:orb', 'MNQ']);
  assert.match(noStop.text, /R unknown \(no planned stop recorded\)/);
});

test('no review while it may be open or its fills can\'t tell it', () => {
  const e = [placed(101, 30)];
  assert.deepStrictEqual(one(e, { fills: [fill(101, 29, 21500, 0)], positions: [{ contractId: 'MNQ', type: 1, size: 1 }] }), { wait: 'its position may be open' });
  assert.deepStrictEqual(one(e, { fills: [fill(101, 29, 21500, 0)] }), { wait: 'its outcome can\'t be told from the fills' }, 'flat but no closing fill yet');
  // Its own closing fills add up to it: closed, whatever is open on the family now (another entry's position).
  assert.strictEqual(one(e, { fills: [fill(101, 29, 21500, 0), fill(null, 10, 21510, 1, 20)], positions: [{ contractId: 'MNQ', type: 1, size: 1 }] }).review.tags[1], 'result:win');
  assert.deepStrictEqual(one(e, { fills: [fill(101, 29, 21500, 0), fill(999, 28, 21500, 0), fill(null, 10, 21510, 1, 1)] }), { wait: 'its outcome can\'t be told from the fills' }, 'another order\'s fill in it');
  assert.deepStrictEqual(one([{ ...placed(101, 30), orderId: undefined, data: { result: { success: true } } }], {}), { wait: 'no order id to name' });
});

test('coverage, as the gate counts: a review naming the order covers it; one naming none covers the oldest left; nothing is reviewed twice', () => {
  const runnerReview = id => ({ ts: at(5), kind: 'review', contractId: 'MNQ', orderId: id, tags: ['by:runner', 'result:loss'] });
  const modelReview = { ts: at(5), kind: 'review', contractId: 'MNQ', tags: ['result:win', 'setup:orb'] };
  const ids = es => RR.coverage(es).map(c => c.orderId);
  assert.deepStrictEqual(ids([placed(101, 30), placed(102, 20)]), ['101', '102']);
  assert.deepStrictEqual(ids([placed(101, 30), placed(102, 20), runnerReview(102)]), ['101']);
  assert.deepStrictEqual(ids([placed(101, 30), placed(102, 20), modelReview]), ['102'], 'the model reviewed the older one');
  assert.deepStrictEqual(ids([placed(101, 30), placed(102, 20), runnerReview(101), runnerReview(101)]), ['102'], 'a second result review of one order covers no other entry (the gate counts it once)');
  assert.deepStrictEqual(ids([placed(101, 30), placed(102, 20), runnerReview(101), { ...modelReview, orderId: 101, tags: ['result:loss'] }]), ['102'], 'the model\'s second result: of 101 neither');
  assert.deepStrictEqual(ids([placed(101, 30), placed(102, 20), runnerReview(101), { ...modelReview, orderId: 101, tags: ['result:win'] }]), ['102'], 'whichever counts, one of them');
  assert.deepStrictEqual(ids([placed(101, 30), { ...modelReview, tags: ['setup:orb', 'grade:B'], orderId: 101 }]), ['101'], 'a grade review (no result) covers nothing');
  assert.deepStrictEqual(ids([placed(101, 30), { ...modelReview, tags: ['result:win', 'paper'] }]), ['101'], 'a paper review counts for nothing');
  // An NQ entry and an MNQ review: each root counts its own.
  assert.deepStrictEqual(ids([placed(101, 30, { contractId: 'NQ' }), modelReview]), ['101']);
  // The count is the gate's.
  const day = [placed(101, 30), placed(102, 20), runnerReview(101)];
  assert.strictEqual(RR.unreviewedOn(day, 'MNQ'), 1);
  assert.strictEqual(RR.unreviewedOn(day, 'MES'), 0);
  assert.strictEqual(RR.unreviewedOn([...day, runnerReview(102)], 'MNQ'), 0);
  const gate = es => evaluateOrder({ input: { contractId: 'MNQ', side: 'buy', type: 'market', size: 1, rationale: 'setup:orb long' }, entries: es, now: NOW, config: { skipChecks: new Set(), maxEntriesPerDay: 0, maxConsecutiveLosses: 9, maxDailyLosses: 9, planMaxAgeMin: 60, home: tmpDir(), contractsFile: null } }).violations.some(v => v.check === 'review-before-next-entry');
  assert.deepStrictEqual([gate(day), gate([...day, runnerReview(102)])], [true, false], 'the runner\'s review clears the gate\'s check');
});

/** A client over a journal in memory: journal_add appends (or fails while `fail` > 0). */
function fakeClient(journal, { orders = [], positions = [], fills = [], fail = 0, bad = 0 } = {}) {
  const calls = [];
  return {
    calls,
    accountState: async () => { calls.push('accountState'); return { orders, positions }; },
    fillsSince: async () => { calls.push('fillsSince'); return fills; },
    journalAdd: async e => {
      calls.push('journalAdd');
      if (fail > 0) { fail -= 1; throw new Error('HTTP 503'); }
      if (bad > 0) { bad -= 1; return null; }
      const out = { ts: NOW.toISOString(), ...e };
      journal.push(out);
      return out;
    },
  };
}

test('writeReviews: each due review once; a failed or empty journal_add is logged and written on the next pass; nothing read when nothing is uncovered', async () => {
  const journal = [placed(101, 30), placed(102, 20)];
  const fills = [fill(102, 19, 21500, 0), fill(null, 10, 21495, 1, -2.5)];
  const logs = [];
  const events = [];
  const c = fakeClient(journal, { fills, fail: 1, bad: 1 });
  const args = { client: c, accountId: 7, entries: () => journal, now: NOW, cancelled: new Set(['101']), tickOf: () => 0.25, log: (m, l) => logs.push(`${l || 'info'} ${m}`), emit: (k, d) => events.push({ k, ...d }) };
  let ids = await RR.writeReviews({ ...args, written: [] });
  assert.deepStrictEqual(ids, [], 'both writes failed');
  assert.ok(logs.filter(l => /^error MNQ: could not write the review of entry 10[12] \(.*\); the next bar tries again$/.test(l)).length === 2, logs.join('\n'));
  assert.deepStrictEqual(events.map(e => e.k), ['review_failed', 'review_failed']);
  ids = await RR.writeReviews({ ...args, written: ids });
  assert.deepStrictEqual(ids, ['101', '102']);
  assert.deepStrictEqual(journal.filter(e => e.kind === 'review').map(e => [e.orderId, e.tags[1]]), [[101, 'result:nofill'], [102, 'result:loss']]);
  // Again: the journal covers both (and so do the ids): no account read, no write.
  const before = c.calls.length;
  assert.deepStrictEqual(await RR.writeReviews({ ...args, written: [] }), [], 'covered by the journal alone (a restart that lost its state)');
  assert.deepStrictEqual(await RR.writeReviews({ ...args, written: ids }), ids);
  assert.strictEqual(c.calls.length, before, 'nothing read or written');
  // A client without journal_add (a paper or older client): nothing.
  assert.deepStrictEqual(await RR.writeReviews({ ...args, client: { accountState: async () => ({}) }, written: [] }), []);
});

test('writeReviews: no fills read while every uncovered entry still works; an id already written is never written again', async () => {
  const journal = [placed(101, 30)];
  const c = fakeClient(journal, { orders: [{ id: 101 }] });
  await RR.writeReviews({ client: c, accountId: 7, entries: journal, now: NOW, written: [] });
  assert.deepStrictEqual(c.calls, ['accountState']);
  const d = fakeClient(journal, {});
  assert.deepStrictEqual(await RR.writeReviews({ client: d, accountId: 7, entries: journal, now: NOW, cancelled: new Set(['101']), written: ['101'] }), ['101']);
  assert.deepStrictEqual(d.calls, []);
  // The broker's orders tell a cancel at once; unreadable, the fallbacks (here too new: no review yet), logged.
  const fresh = [placed(101, 1)];
  const listed = fakeClient(fresh, {});
  listed.ordersSince = async () => [{ id: 101, status: 3, fillVolume: 0 }];
  assert.deepStrictEqual(await RR.writeReviews({ client: listed, accountId: 7, entries: fresh, now: NOW, written: [] }), ['101']);
  assert.match(fresh.at(-1).text, /cancelled at the broker/);
  const logs = [];
  const broken = fakeClient([placed(101, 1)], {});
  broken.ordersSince = async () => { throw new Error('HTTP 500'); };
  assert.deepStrictEqual(await RR.writeReviews({ client: broken, accountId: 7, entries: [placed(101, 1)], now: NOW, written: [], log: (m, l) => logs.push(l ? `${l} ${m}` : m) }), []);
  assert.deepStrictEqual(logs, ['error the broker\'s orders could not be read for the reviews (HTTP 500)', 'MNQ: no review of entry 101 yet: the broker\'s orders could not be read']);
});

test('tickValueFor: the root\'s own contract, never its family\'s (a mini on a micro\'s run is $5 a tick, not $0.50)', () => {
  const syms = [{ contractId: 'MNQ', tickSize: 0.25, tickValue: 0.5 }];
  assert.strictEqual(RR.tickValueFor('MNQ', syms), 0.5);
  assert.strictEqual(RR.tickValueFor('NQ', syms), 5);
  assert.strictEqual(RR.tickValueFor('ES', []), 12.5);
  assert.strictEqual(RR.tickValueFor('ZZZ', [{ contractId: 'ZZZ', tickValue: 7 }]), 7, 'a root the table lacks: the broker\'s contract of that root');
  assert.strictEqual(RR.tickValueFor('ZZZ', syms), null);
  // The lane's contract under the broker's own id, named by the translator's lookups (contractRoot).
  const home = tmpDir();
  fs.writeFileSync(path.join(home, 'contracts-fake.json'), JSON.stringify({ ids: { [brokerId('ZZZ')]: { root: 'ZZZ', month: '2026-12' } }, front: {} }));
  const prev = { home: process.env.FTH_HOME, brokers: process.env.FTH_BROKERS_FILE };
  process.env.FTH_HOME = home;
  process.env.FTH_BROKERS_FILE = FAKE_BROKERS;
  try {
    assert.strictEqual(RR.tickValueFor('ZZZ', [...syms, { contractId: brokerId('ZZZ'), tickSize: 1, tickValue: 7 }]), 7);
    assert.strictEqual(RR.tickValueFor('ZZY', [{ contractId: brokerId('ZZZ'), tickValue: 7 }]), null, 'another root\'s contract is not this one\'s');
  } finally {
    for (const [k, v] of [['FTH_HOME', prev.home], ['FTH_BROKERS_FILE', prev.brokers]]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  // An NQ trade's net R: 20 ticks x $5 = $100 of risk; +2R less $0.74 of fees is +1.99R (a micro's $10 would be +1.93R).
  const nq = [placed(101, 30, { contractId: 'NQ' })];
  const nqFill = (orderId, min, price, side, pnl = null) => ({ ...fill(orderId, min, price, side, pnl), contractId: 'NQ' });
  const r = RR.reviewFor(RR.coverage(nq)[0], ctx({ fills: [nqFill(101, 29, 21500, 0), nqFill(null, 10, 21510, 1, 200)], tickValue: RR.tickValueFor('NQ', syms) })).review;
  assert.deepStrictEqual(r.tags.filter(notTrip), ['by:runner', 'result:win', 'setup:orb', 'NQ', 'r:1.99']);
});

test('writeReviews: why a review waits is logged once per entry, and again only when the reason changes', async () => {
  const journal = [placed(101, 1)];
  const waits = new Map();
  const logs = [];
  const args = { accountId: 7, entries: journal, now: NOW, written: [], waits, log: m => logs.push(m) };
  await RR.writeReviews({ ...args, client: fakeClient(journal, { orders: [{ id: 101 }] }) });
  await RR.writeReviews({ ...args, client: fakeClient(journal, { orders: [{ id: 101 }] }) });
  await RR.writeReviews({ ...args, client: fakeClient(journal, {}) });
  assert.deepStrictEqual(logs, ['MNQ: no review of entry 101 yet: still working', 'MNQ: no review of entry 101 yet: the broker\'s orders could not be read']);
});

test('unreviewedFor: the gate\'s count from the local journal at the harness clock', () => {
  const home = tmpDir();
  const file = path.join(home, 'journal.jsonl');
  const now = new Date();
  const ts = new Date(now.getTime() - 60000).toISOString();
  fs.writeFileSync(file, `${JSON.stringify({ ...placed(101, 0), ts })}\n`);
  const env = { FTH_HOME: home, FTH_BROKERS_FILE: FAKE_BROKERS, FAKE_BROKER_JOURNAL: file };
  assert.strictEqual(RR.unreviewedFor(env, 'MNQ'), 1);
  assert.strictEqual(RR.unreviewedFor(env, 'MES'), 0);
  fs.appendFileSync(file, `${JSON.stringify({ ts, kind: 'review', contractId: 'MNQ', orderId: 101, tags: ['by:runner', 'result:nofill'] })}\n`);
  assert.strictEqual(RR.unreviewedFor(env, 'MNQ'), 0);
  assert.strictEqual(RR.unreviewedFor({ ...env, FAKE_BROKER_JOURNAL: path.join(home, 'none.jsonl') }, 'MNQ'), 0, 'no journal yet');
});

test('the trip tags: a closed trade\'s review carries its facts for the trade feedback (trade-feedback.js); a nofill none', () => {
  const e = [placed(101, 30)];
  const closing = (orderId, price) => ({ ...fill(orderId, 10, price, 1, 1), orderId });
  const fills = price => [fill(101, 29, 21500, 0), closing(77, price)];
  const trip = r => r.tags.filter(t => !notTrip(t));
  // The planned stop 20 ticks under the 21500 fill (21495): a bracket stop leg there is the stop.
  const stop = one(e, { fills: fills(21495), history: [{ id: 77, type: 4, bracket: { role: 'stop' }, stopPrice: 21495 }] }).review;
  assert.deepStrictEqual(trip(stop), ['trip-side:long', 'trip-size:1', 'trip-fill:21500', 'trip-out:21495', `trip-open:${at(29)}`, `trip-close:${at(10)}`, 'trip-risk:5', 'trip-exit:stop']);
  // Moved up: a trail; the target leg: a target; the orders unread: no exit reason written, the rest kept.
  assert.ok(trip(one(e, { fills: fills(21502), history: [{ id: 77, type: 4, bracket: { role: 'stop' }, stopPrice: 21502 }] }).review).includes('trip-exit:trail'));
  assert.ok(trip(one(e, { fills: fills(21510), history: [{ id: 77, type: 1, bracket: { role: 'target' } }] }).review).includes('trip-exit:target'));
  const unread = trip(one(e, { fills: fills(21510), history: null }).review);
  assert.ok(!unread.some(t => t.startsWith('trip-exit:')) && unread.includes('trip-risk:5'));
  // No planned stop: no risk written (its MAE and MFE stay unknown), never a guess.
  const bare = [{ ...placed(103, 30), data: { request: { side: 'buy' }, result: { success: true, orderId: 103 } } }];
  assert.ok(!trip(one(bare, { fills: [fill(103, 29, 21500, 0), closing(78, 21490)] }).review).some(t => /^trip-(risk|exit):/.test(t)));
  // A nofill has no trip.
  assert.deepStrictEqual(trip(one(e, { cancelled: new Set(['101']) }).review), []);
  // The trip tags change nothing the gate counts: the review still covers its entry.
  const review = { ts: at(5), kind: 'review', contractId: 'MNQ', orderId: 101, tags: stop.tags };
  assert.deepStrictEqual(RR.coverage([...e, review]), []);
  assert.strictEqual(RR.unreviewedOn([...e, review], 'MNQ'), 0);
});

// The reviewer is told the runner's exit (the audit's defect 1: the runner cancels the target by design, and a reviewer
// not told wrote `mistake:plan-drift` and target lessons about it). One sentence, from the run's exit record.
test('exitSentence: the runner\'s exit as one sentence from the exit record; none for a record it does not know', () => {
  const s = RR.exitSentence({ mode: 'target_then_trail', plan: { afterTarget: {} } });
  assert.match(s, /^The runner's exit this run \(mode target_then_trail\): right after the fill the runner cancels the resting target order, by design, and keeps its price; from that price it trails the stop instead of closing \(an entry with no usable target price is not trailed\)\.$/);
  assert.match(RR.exitSentence({ mode: 'trail' }), /trails the stop from its own activation and places no target order/);
  assert.match(RR.exitSentence({ mode: 'brackets' }), /bracket legs, which the runner leaves/);
  assert.match(RR.exitSentence({ mode: 'target' }), /bracket legs/);
  for (const bad of [null, undefined, {}, { mode: 7 }, { mode: 'toString' }, { mode: 'invented' }]) assert.strictEqual(RR.exitSentence(bad), null);
});

test('the end-of-day prompt carries the exit sentence, between the instruction and the result line; none without one', () => {
  const { prompts, validateConfig } = require('../../scripts/lib/autotrader');
  const p = prompts(validateConfig({ harness: 'qwen', eodAt: '15:50@America/New_York' }), new Date('2026-10-08T19:00:00Z'), '/r');
  const sentence = RR.exitSentence({ mode: 'target_then_trail' });
  assert.match(p.eod({ exit: sentence }), /then review and summarize\. The runner's exit this run \(mode target_then_trail\): .*trails the stop instead of closing \(an entry with no usable target price is not trailed\)\.\s/);
  assert.doesNotMatch(p.eod(), /The runner's exit/);
  assert.doesNotMatch(p.eod({ exit: null }), /The runner's exit/);
});

// From the PLAN as well as the mode (audit review): a plan with a piece the sentence would leave out says nothing.
test('exitSentence: a plan the plain sentence would misdescribe says nothing; every rulebook exit mode has a sentence', () => {
  const { EXIT_MODES } = require('../../scripts/lib/trading/rulebook');
  assert.deepStrictEqual(Object.keys(RR.EXIT_SENTENCES).sort(), [...EXIT_MODES, 'brackets'].sort(), 'a new mode needs its sentence (or an explicit decision)');
  for (const mode of EXIT_MODES) assert.match(RR.exitSentence({ mode, plan: {} }), new RegExp(`mode ${mode}\\)`));
  const plain = { afterTarget: { trailBy: 'structure' } };
  assert.ok(RR.exitSentence({ mode: 'target_then_trail', plan: plain }));
  const cases = {
    'trail activation on a target_then_trail': { mode: 'target_then_trail', plan: { ...plain, trailActivateR: 1 } },
    'a bar limit': { mode: 'trail', plan: { maxBars: 20 } },
    'an early lock (R)': { mode: 'target_then_trail', plan: { afterTarget: { lockAtR: 1, lockToTicks: 2 } } },
    'an early lock (ticks only)': { mode: 'target_then_trail', plan: { afterTarget: { lockToTicks: 2 } } },
    'a ratchet': { mode: 'target_then_trail', plan: { afterTarget: { ratchet: true } } },
    'brackets with a trail activation': { mode: 'brackets', plan: { trailActivateR: 2 } },
    'target with a trail on top': { mode: 'target', plan: { trailActivateR: 2 } },
  };
  for (const [what, exit] of Object.entries(cases)) assert.strictEqual(RR.exitSentence(exit), null, what);
  assert.ok(RR.exitSentence({ mode: 'trail', plan: { trailActivateR: 2, trailGivebackR: 0.5 } }), 'a trail mode is its activation');
});

test('exitOf: the one composed strategy\'s exit; null with none or several; the real strategies give target_then_trail', () => {
  const { loadStrategies } = require('../../scripts/lib/trading/strategies');
  const all = loadStrategies(path.resolve(__dirname, '..', '..'), process.env).strategies;
  const composed = all.filter(s => s.valid && s.signal === 'composed');
  assert.strictEqual(composed.length, 1, 'the harness has one composed strategy');
  assert.strictEqual(RR.exitOf(all).mode, 'target_then_trail');
  assert.match(RR.exitSentence(RR.exitOf(all)), /right after the fill the runner cancels the resting target order.*trails the stop instead of closing/);
  assert.strictEqual(RR.exitOf(all.filter(s => s.signal !== 'composed')), null, 'none');
  assert.strictEqual(RR.exitOf([...all, { ...composed[0], name: 'another' }]), null, 'several');
  assert.strictEqual(RR.exitOf(null), null);
  assert.strictEqual(RR.exitOf(all.filter(s => s.signal !== 'policy')).mode, 'brackets', 'no policy lists it: its brackets');
});

// The claim's source is the runner's behaviour, asserted by running it (tests/lib/runner.test.js: 'the target order is
// cancelled right after the fill, before the target is reached'); here the sentence says what that test shows.
test('the target_then_trail sentence states what the runner does: the cancel right after the fill, the trail from the target price', () => {
  const s = RR.exitSentence({ mode: 'target_then_trail', plan: { afterTarget: {} } });
  assert.match(s, /right after the fill the runner cancels the resting target order/);
  assert.match(s, /from that price it trails the stop instead of closing/);
  assert.doesNotMatch(s, /the stop holds until/);
});

test('exitSentence says nothing when the MTF entry closes at its previous high', () => {
  assert.ok(RR.exitSentence({ mode: 'target_then_trail', plan: { afterTarget: {} } }, { mtfExitMode: 'trail' }));
  assert.strictEqual(RR.exitSentence({ mode: 'target_then_trail', plan: { afterTarget: {} } }, { mtfExitMode: 'prev_high_or_trail' }), null);
  const W = require('../../scripts/lib/runner-wiring');
  const { loadStrategies } = require('../../scripts/lib/trading/strategies');
  const list = loadStrategies(path.resolve(__dirname, '..', '..'), process.env).strategies;
  assert.strictEqual(W.exitTextOf(list, 'prev_high_or_trail'), null);
  assert.ok(W.exitTextOf(list, 'trail'));
});

// The wiring, behaviourally: the runner wireRunner builds puts its exit sentence in the end-of-day prompt it hands runCycle.
async function eodPromptThroughWiring({ strategiesDirs = null } = {}) {
  const W = require('../../scripts/lib/runner-wiring');
  const { validateConfig } = require('../../scripts/lib/autotrader');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fth-eodwire-'));
  const now = new Date('2026-03-04T20:55:00Z'); // 15:55 ET, past eodAt
  const client = { async activeContract(symbol) { return { id: symbol, tickSize: 0.25 }; }, async closedBars() { return []; } };
  const cfg = validateConfig({ harness: 'custom', command: ['x', '{prompt}'], symbols: ['MNQ'], timeframe: 3, premarketAt: '', eodAt: '15:50@America/New_York', trigger: 'bar' });
  const seen = [];
  const runner = W.wireRunner({ cfg, root: path.resolve(__dirname, '..', '..'), home, env: { FTH_HOME: home, ...(strategiesDirs ? { FTH_STRATEGIES_DIRS: strategiesDirs } : {}) }, client, dataDir: path.join(home, 'bars'), now: () => now,
    runCycle: async (action, prompt) => { seen.push({ action, prompt }); return { ok: true }; }, loadState: () => null, saveState: () => {}, killSwitchFile: path.join(home, 'STOP'), log: () => {}, event: () => {} });
  await runner.step();
  return (seen.find(x => x.action === 'eod') || {}).prompt || null;
}
test('runner-wiring, end to end: the end-of-day prompt wireRunner builds carries the run\'s exit sentence', async () => {
  const W = require('../../scripts/lib/runner-wiring');
  const { loadStrategies } = require('../../scripts/lib/trading/strategies');
  const list = loadStrategies(path.resolve(__dirname, '..', '..'), process.env).strategies;
  assert.match(W.exitTextOf(list), /^The runner's exit this run \(mode target_then_trail\): .*trails the stop instead of closing \(an entry with no usable target price is not trailed\)\.$/);
  assert.strictEqual(W.exitTextOf([]), null);
  const prompt = await eodPromptThroughWiring();
  assert.match(prompt, /then review and summarize\. The runner's exit this run \(mode target_then_trail\): right after the fill the runner cancels the resting target order/);
});

test('runner-wiring, end to end: with the MTF entry closing at its previous high (config/runner.json mtfEntry.exitMode) the end-of-day prompt carries no exit sentence', async () => {
  const T = require('../../scripts/lib/tunables');
  const real = T.runner;
  T.runner = (...a) => { const c = real(...a); return { ...c, mtfEntry: { ...c.mtfEntry, exitMode: 'prev_high_or_trail' } }; };
  try {
    const prompt = await eodPromptThroughWiring();
    assert.ok(prompt && /then review and summarize\./.test(prompt));
    assert.doesNotMatch(prompt, /The runner's exit this run/);
  } finally { T.runner = real; }
  assert.match(await eodPromptThroughWiring(), /The runner's exit this run \(mode target_then_trail\)/, 'restored: the sentence is back');
});
