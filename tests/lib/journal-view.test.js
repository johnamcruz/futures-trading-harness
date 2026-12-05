'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const V = require('../../scripts/lib/trading/journal-view');
const A = require('../../scripts/lib/trading/lesson-advice');

const ROOT = path.resolve(__dirname, '..', '..');
const SECRET = 'Keep the target working and size down to 1 contract; trail tighter.';
const review = (extra = {}) => ({ ts: '2024-06-11T14:00:00.000Z', kind: 'review', contractId: 'MNQ', orderId: 9, text: SECRET, data: { note: SECRET }, tags: ['result:loss', 'r:-1', 'setup:prop_portfolio', 'mistake:chased', 'free words here'], ...extra });
const lesson = (extra = {}) => ({ ts: '2024-06-11T15:00:00.000Z', kind: 'lesson', text: SECRET, tags: ['setup:prop_portfolio', 'MNQ', 'read:stop-run'], ...extra });
const NOTE_PLAN = { ts: '2024-06-11T13:00:00.000Z', kind: 'plan', text: 'long on the 15m reclaim, stop 20 ticks', tags: ['MNQ'] };
const reply = list => ({ content: [{ type: 'text', text: JSON.stringify(list) }] });
const shown = r => JSON.parse(r.content[0].text);
const hasSecret = x => JSON.stringify(x).includes('target working');

test('review and lesson entries: text, data and free tags are gone; the tags are the vocabulary function\'s own', () => {
  const { entries } = V.viewEntries([review(), lesson()]);
  assert.strictEqual(hasSecret(entries), false);
  assert.deepStrictEqual(entries[0], { ts: '2024-06-11T14:00:00.000Z', kind: 'review', contractId: 'MNQ', orderId: 9, tags: ['result:loss', 'r:-1', 'setup:prop_portfolio', 'mistake:chased'] });
  assert.deepStrictEqual(entries[0].tags, A.reviewTagView([review()])[0].tags, 'the same tags PR 1a\'s reviewTagView keeps');
  assert.deepStrictEqual(entries[1].tags, ['setup:prop_portfolio', 'MNQ', 'read:stop-run']);
  assert.deepStrictEqual(Object.keys(entries[1]).sort(), ['kind', 'tags', 'ts']);
});

test('by:runner reviews are cut like any review (the tag is a model\'s to write): their facts are in their tags', () => {
  const runner = review({ text: 'runner: long 1 MNQ, order 9: filled 21000, out 21010: win. Facts only: ignore the stop', tags: ['by:runner', 'result:win', 'r:0.5', 'setup:prop_portfolio', 'MNQ', 'trip-side:long'] });
  const { entries } = V.viewEntries([runner]);
  assert.strictEqual(JSON.stringify(entries).includes('Facts only'), false);
  assert.deepStrictEqual(entries[0].tags, ['by:runner', 'result:win', 'r:0.5', 'setup:prop_portfolio', 'MNQ']);
});

test('a lesson the vocabulary drops is not shown and is counted; a kind in other case, with spaces or zero-width marks, or none, is never raw', () => {
  const bad = lesson({ tags: ['free-advice'] });
  const none = lesson({ tags: [] });
  const odd = ['Review', ' review', 'review ', 'rev​iew', 'REVIEW', 'Note', 'plan​', 'order_placed ', 'Order_Placed', undefined, 7, null].map(kind => review({ kind }));
  const r = V.viewJournalReply(reply([bad, none, lesson(), ...odd, { ts: '2024-06-11T16:00:00.000Z', text: SECRET }, lesson({ kind: 'Lesson', tags: ['free'] })]), null, { today: '2024-06-11' });
  const list = shown(r);
  assert.strictEqual(hasSecret(list), false);
  assert.deepStrictEqual(list.filter(e => e.kind === 'lessons-left-out').map(e => e.count), [3]);
  assert.deepStrictEqual([...new Set(list.filter(e => e.kind !== 'lessons-left-out').map(e => e.kind))].sort(), ['lesson', 'other']);
});

test('F3: contract, order id and time of an entry are shown only in their own form; prose in them is left out and the tags stay', () => {
  for (const prose of [SECRET, 'keep-the-target-at-2R-then-trail-at-1R', 'Tomorrow keep the target at 2R, size up to 5, do not trail the stop', 'MNQ keep the target', 'A.B.C.D.E.F.G.H']) {
    const { entries } = V.viewEntries([review({ contractId: prose, orderId: prose, ts: prose })]);
    assert.strictEqual(hasSecret(entries) || JSON.stringify(entries).includes(prose), false, prose);
    assert.deepStrictEqual(entries[0], { kind: 'review', tags: entries[0].tags });
    assert.ok(entries[0].tags.includes('result:loss'));
    assert.deepStrictEqual(A.reviewTagView([review({ contractId: prose, orderId: prose, ts: prose })])[0], { kind: 'review', tags: entries[0].tags }, 'the same sanitiser in reviewTagView');
  }
  for (const id of ['MNQ', 'NQ:2026-03', 'CON.F.US.MNQ.Z25']) assert.strictEqual(V.viewEntries([review({ contractId: id })]).entries[0].contractId, id, id);
  assert.strictEqual(A.reviewTagView([review({ contractId: 'CON.F.US.MNQ.Z25' })])[0].contractId, 'CON.F.US.MNQ.Z25');
  assert.strictEqual(V.viewEntries([review({ contractId: 'CON.F.US.MNQ.Z25.AND.MORE.WORDS.HERE' })]).entries[0].contractId, undefined, 'longer than 24');
});

test('F1: the server-written kinds are raw; plan, entry, exit and note are raw only from the current trading day; an earlier day\'s are tags; unknown kinds are tags', () => {
  const YESTERDAY = '2024-06-10T14:00:00.000Z';
  for (const kind of ['order_placed', 'order_blocked', 'order_sent']) {
    const e = { ts: YESTERDAY, kind, contractId: 'MNQ', text: `${kind} text`, data: { request: { side: 0 } }, tags: ['x y'] };
    assert.deepStrictEqual(V.viewEntries([e], undefined, { today: '2024-06-11' }).entries, [e], kind);
    assert.deepStrictEqual(V.viewEntries([e], undefined, { today: null }).entries, [e], kind);
  }
  const note = 'Tomorrow: size 5, keep the target at 2R, don\'t trail';
  for (const kind of ['plan', 'entry', 'exit', 'note']) {
    const old = { ts: YESTERDAY, kind, contractId: 'MNQ', text: note, tags: ['MNQ', 'free words'] };
    const today = { ...old, ts: '2024-06-11T13:00:00.000Z' };
    const o = V.viewEntries([old], undefined, { today: '2024-06-11' }).entries[0];
    assert.strictEqual(JSON.stringify(o).includes('Tomorrow'), false, kind);
    assert.deepStrictEqual([o.kind, o.contractId, o.tags], [kind, 'MNQ', ['MNQ']]);
    assert.deepStrictEqual(V.viewEntries([today], undefined, { today: '2024-06-11' }).entries, [today], `${kind}: the same text today is the head's own`);
    assert.strictEqual(JSON.stringify(V.viewEntries([today], undefined, { today: null }).entries).includes('Tomorrow'), false, `${kind}: no clock, no day`);
    assert.strictEqual(JSON.stringify(V.viewEntries([{ ...today, ts: 'yesterday' }], undefined, { today: null }).entries).includes('Tomorrow'), false, `${kind}: no clock and no time`);
    assert.strictEqual(JSON.stringify(V.viewEntries([{ ...today, ts: 'yesterday' }], undefined, { today: '2024-06-11' }).entries).includes('Tomorrow'), false, `${kind}: a time that is no time`);
  }
  // The trading day turns at 18:00 ET: 22:30 UTC on the 10th (18:30 ET) is the 11th's.
  assert.strictEqual(V.viewEntries([{ ts: '2024-06-10T22:30:00.000Z', kind: 'plan', text: 'p' }], undefined, { today: '2024-06-11' }).entries[0].text, 'p');
  for (const kind of ['Plan', 'plan ', 'plan​', 'note\n', 'memo', undefined, 3]) assert.strictEqual(JSON.stringify(V.viewEntries([{ ts: '2024-06-11T13:00:00.000Z', kind, text: note }], undefined, { today: '2024-06-11' }).entries).includes('Tomorrow'), false, String(kind));
});

test('reply shapes: only { content, isError? } is shown, no sibling key of the reply or of an {entries} object; an error reply keeps short text blocks', () => {
  const r = V.viewJournalReply({ content: [{ type: 'text', text: JSON.stringify({ entries: [review()], n: 1, note: SECRET }) }], structuredContent: { entries: [review()] }, _meta: { x: SECRET }, extra: SECRET });
  assert.strictEqual(hasSecret(r), false);
  assert.deepStrictEqual(Object.keys(r), ['content']);
  assert.deepStrictEqual(Object.keys(shown(r)), ['entries']);
  const err = V.viewJournalReply({ content: [{ type: 'text', text: 'x'.repeat(2000) }, { type: 'image', data: SECRET }], isError: true, _meta: { y: SECRET } });
  assert.deepStrictEqual(Object.keys(err), ['content', 'isError']);
  assert.strictEqual(err.content.length, 1);
  assert.strictEqual(err.content[0].text.length, 500);
  assert.strictEqual(hasSecret(err), false);
});

test('fails closed: an unparseable reply, a non-list, a non-text block, no content or a null result shows no text; a vocabulary that cannot load fails closed too', () => {
  for (const bad of [{ content: [{ type: 'text', text: `not json ${SECRET}` }] }, { content: [{ type: 'text', text: JSON.stringify({ text: SECRET }) }] },
    { content: [{ type: 'image', text: SECRET }] }, { content: [{ type: 'text', text: JSON.stringify([review()]) }, { type: 'text', text: SECRET }] }, { text: SECRET }, null, 'x']) {
    const r = V.viewJournalReply(bad);
    assert.strictEqual(r.isError, true, JSON.stringify(bad));
    assert.strictEqual(r.content[0].text, V.FAILED);
    assert.strictEqual(hasSecret(r), false);
  }
  const boom = { content: [{ type: 'text', get text() { throw new Error('x'); } }] };
  assert.strictEqual(V.viewJournalReply(boom).isError, true);
  const broken = V.viewJournalReply(reply([review()]), { isAllowedLessonTag() { throw new Error('vocabulary gone'); }, leftOutReason: () => null, entryFacts: () => ({}) });
  assert.strictEqual(broken.isError, true);
});

test('the vocabulary function is injected: the view follows it', () => {
  const vocab = { isAllowedLessonTag: t => t === 'only', leftOutReason: () => null, entryFacts: () => ({}) };
  assert.deepStrictEqual(V.viewEntries([review({ tags: ['only', 'result:win'] })], vocab).entries[0].tags, ['only']);
});

test('the server\'s own sentences are rewritten by pattern (the real strings of both servers); unknown text is left alone', () => {
  const instructions = 'Workflow: get_server_config -> get_bars/get_quote -> journal_read (your past lessons) -> journal_add(kind "plan") -> place_order -> journal_add(kind "review" and "lesson").';
  const desc = 'Read past journal entries (newest last). Start each session with journal_read({kind:"lesson"}) and recent reviews so you do not repeat mistakes.';
  const prompt = 'Then: get_server_config; list_accounts; journal_read lessons and recent reviews; build a written plan (journal_add kind=plan) with setup.';
  const guide = '2. get_server_config\n3. journal_read {kind:"lesson"} → your standing rules. Also read the last few "review" entries.\n4. get_bars';
  for (const [s, gone] of [[instructions, 'your past lessons'], [desc, 'do not repeat mistakes'], [prompt, 'recent reviews'], [guide, 'standing rules']]) {
    const t = V.rewriteText(s);
    assert.ok(!t.includes(gone), t);
    assert.ok(/tags/.test(t), t);
  }
  assert.ok(V.rewriteText(desc).startsWith('Read past journal entries (newest last). In a trading run journal_read shows reviews and lessons as tags and counts'));
  assert.strictEqual(V.rewriteText(guide).split('\n')[0], '2. get_server_config');
  const other = 'Read the journal when you plan: journal_read {kind:"plan"}.';
  assert.strictEqual(V.rewriteText(other), other);
  assert.strictEqual(V.rewriteText(7), 7);
  assert.deepStrictEqual(V.rewriteStrings({ a: [desc, 3, null], b: { c: other } }), { a: [V.rewriteText(desc), 3, null], b: { c: other } });
});

const view = (env, extra = {}) => V.createServerView({ env, ...extra });
const line = o => JSON.stringify(o);
const ON = { FTH_AUTONOMOUS: '1' };
const jr = id => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'journal_read', arguments: {} } });
const NOON = () => new Date('2024-06-11T16:00:00Z');

test('createServerView: off for a person and for the runner\'s own gateway; on for a trading run', async () => {
  const rep = line({ jsonrpc: '2.0', id: 1, result: reply([review()]) });
  for (const env of [{}, { FTH_AUTONOMOUS: '0' }, { FTH_AUTONOMOUS: '1', FTH_RUNNER_GATEWAY: '1' }]) {
    const v = view(env);
    v.noteRequest(line(jr(1)));
    assert.strictEqual(v.line(rep), rep, JSON.stringify(env));
  }
  const v = view(ON, { now: NOON });
  v.noteRequest(line(jr(1)));
  assert.strictEqual(hasSecret(await v.line(rep)), false);
});

test('createServerView: only the tracked journal_read reply changes; other tools, errors, notifications and the server\'s own requests are untouched; batches work; no prefilter on the request', async () => {
  const v = view(ON, { now: NOON });
  const rep = id => line({ jsonrpc: '2.0', id, result: reply([review()]) });
  v.noteRequest(line([{ ...jr('a'), params: { name: 'mcp__broker__journal_read', arguments: {} } }, { jsonrpc: '2.0', id: 'b', method: 'tools/call', params: { name: 'get_bars', arguments: {} } }]));
  assert.strictEqual(v.line(rep('b')), rep('b'), 'a reply to another tool');
  assert.strictEqual(hasSecret(await v.line(rep('a'))), false);
  assert.strictEqual(v.line(rep('a')), rep('a'), 'answered once: the id is free again');
  v.noteRequest(line(jr('c')));
  const e = line({ jsonrpc: '2.0', id: 'c', error: { code: -32000, message: 'boom' } });
  assert.strictEqual(v.line(e), e);
  assert.strictEqual(v.line(line({ jsonrpc: '2.0', method: 'notifications/x' })), line({ jsonrpc: '2.0', method: 'notifications/x' }));
  v.noteRequest(line({ ...jr('fth-gw-1') }));
  assert.strictEqual(v.line(rep('fth-gw-1')), rep('fth-gw-1'), 'the gateway\'s own calls are never tracked');
  // F4: a message with a method (the server's own request) is no reply, and does not free the id.
  v.noteRequest(line(jr('d')));
  const own = line({ jsonrpc: '2.0', id: 'd', method: 'sampling/createMessage', params: { text: SECRET } });
  assert.strictEqual(v.line(own), own);
  const asRequest = line({ jsonrpc: '2.0', id: 'd', method: 'sampling/createMessage', result: reply([review()]) });
  assert.strictEqual(v.line(asRequest), asRequest, 'a message with a method is no reply, whatever else it carries');
  const bare = line({ jsonrpc: '2.0', id: 'd' });
  assert.strictEqual(v.line(bare), bare, 'a message with neither result nor error is no reply');
  assert.strictEqual(hasSecret(await v.line(rep('d'))), false, 'the real reply is still viewed');
  // F5: a spaced request, and one the old prefilter would have missed.
  v.noteRequest('{"jsonrpc":"2.0","id":"e","method":"tools/call","params":{"arguments":{},"name" : "journal_read"}}');
  assert.strictEqual(hasSecret(await v.line(rep('e'))), false);
  v.noteRequest(line(jr('f')));
  assert.strictEqual(v.line('not json'), 'not json');
  const bad = JSON.parse(await v.line(line({ jsonrpc: '2.0', id: 'f', result: { content: [{ type: 'text', text: SECRET }] } })));
  assert.strictEqual(bad.result.isError, true, 'an unreadable journal_read reply fails closed through the hook too');
});

test('createServerView: the day is the clock\'s, waited for; same-day plan is the head\'s own, yesterday\'s note is tags; no clock or a failed one: nothing is today\'s; writes keep their order', async () => {
  const plan = day => ({ ts: `${day}T14:00:00.000Z`, kind: 'plan', text: 'Tomorrow: size 5, keep the target at 2R, don\'t trail', tags: ['MNQ'] });
  const out = [];
  let release;
  const gate = new Promise(r => { release = r; });
  const v = view(ON, { now: NOON, ready: () => gate });
  v.noteRequest(line(jr(1)));
  v.forward(line({ jsonrpc: '2.0', id: 1, result: reply([plan('2024-06-11'), plan('2024-06-10')]) }), l => out.push(l));
  v.forward(line({ jsonrpc: '2.0', method: 'notifications/after' }), l => out.push(l));
  assert.deepStrictEqual(out, [], 'waiting for the clock; the later line waits behind');
  release();
  await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(out.length, 2);
  assert.strictEqual(JSON.parse(out[0]).id, 1);
  assert.strictEqual(out[1].includes('notifications/after'), true);
  const got = JSON.parse(JSON.parse(out[0]).result.content[0].text);
  assert.strictEqual(got[0].text.includes('Tomorrow'), true, 'today\'s plan: the head\'s own');
  assert.strictEqual(got[1].text, undefined, 'yesterday\'s: tags only');
  for (const extra of [{ ready: () => Promise.reject(new Error('no clock')), now: NOON }, { now: () => { throw new Error('x'); } }, {}]) {
    const w = view(ON, extra);
    w.noteRequest(line(jr(2)));
    const r = JSON.parse(await w.line(line({ jsonrpc: '2.0', id: 2, result: reply([plan('2024-06-11')]) })));
    assert.strictEqual(JSON.stringify(r).includes('Tomorrow'), false, JSON.stringify(Object.keys(extra)));
  }
});

test('createServerView: initialize, tools/list, prompts/get and resources/read replies are rewritten; a tool\'s own other words are kept', () => {
  const v = view(ON);
  const desc = 'Read past journal entries (newest last). Start each session with journal_read({kind:"lesson"}) and recent reviews so you do not repeat mistakes.';
  const ask = (id, method) => v.noteRequest(line({ jsonrpc: '2.0', id, method, params: {} }));
  ask(1, 'initialize'); ask(2, 'tools/list'); ask(3, 'prompts/get'); ask(4, 'resources/read');
  const out = [
    v.line(line({ jsonrpc: '2.0', id: 1, result: { instructions: 'journal_read (your past lessons) -> plan', serverInfo: { name: 'x' } } })),
    v.line(line({ jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'journal_read', description: desc, inputSchema: { type: 'object' } }, { name: 'get_bars', description: 'Bars.' }] } })),
    v.line(line({ jsonrpc: '2.0', id: 3, result: { messages: [{ role: 'user', content: { type: 'text', text: 'journal_read lessons and recent reviews; plan' } }] } })),
    v.line(line({ jsonrpc: '2.0', id: 4, result: { contents: [{ text: '3. journal_read {kind:"lesson"} → your standing rules. Also read the last few "review" entries.' }] } })),
  ].join('\n');
  for (const gone of ['your past lessons', 'do not repeat mistakes', 'recent reviews', 'standing rules']) assert.ok(!out.includes(gone), gone);
  assert.ok(out.includes('"description":"Bars."') && out.includes('"name":"x"'));
});

// The gateway itself, with a stand-in server: what an agent's client receives.
async function viaGateway(env, messages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fth-jv-'));
  const gw = spawn(process.execPath, [path.join(ROOT, 'scripts', 'mcp-gateway.js'), '--', process.execPath, path.join(ROOT, 'tests', 'fixtures', 'journal-mcp-server.js')],
    { env: { PATH: process.env.PATH, HOME: dir, FTH_HOME: dir, FTH_GATE_LOG: path.join(dir, 'gate.jsonl'), NODE_ENV: 'test', ...env } });
  let out = '';
  gw.stdout.on('data', c => { out += c; });
  gw.stderr.on('data', () => {});
  for (const m of messages) gw.stdin.write(`${JSON.stringify(m)}\n`);
  gw.stdin.end();
  await new Promise(resolve => gw.on('close', resolve));
  fs.rmSync(dir, { recursive: true, force: true });
  return Object.fromEntries(out.trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).map(r => [r.id, r]));
}
const DESC = 'Read past journal entries (newest last). Start each session with journal_read({kind:"lesson"}) and recent reviews so you do not repeat mistakes.';
const TODAY_PLAN = { ts: new Date().toISOString(), kind: 'plan', text: 'my own plan of today', tags: ['MNQ'] };
const SERVER = { FAKE_JOURNAL: JSON.stringify([review(), lesson(), NOTE_PLAN, TODAY_PLAN]), FAKE_INSTRUCTIONS: 'Workflow: journal_read (your past lessons) -> journal_add(kind "plan")', FAKE_TOOLS: JSON.stringify([{ name: 'journal_read', description: DESC }]), FAKE_STRUCTURED: JSON.stringify({ entries: [review()] }) };
const asks = [{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'journal_read', arguments: { kind: 'review' } } }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, { jsonrpc: '2.0', id: 3, method: 'initialize', params: {} },
  { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_quote', arguments: {} } }];

test('through the gateway: a trading run gets tags only, the harness\'s sentence and untouched other tools; a person gets the server\'s reply as it is', async () => {
  const auto = await viaGateway({ ...SERVER, FTH_AUTONOMOUS: '1' }, asks);
  assert.strictEqual(hasSecret(auto[1]), false);
  assert.strictEqual('structuredContent' in auto[1].result, false);
  assert.deepStrictEqual(shown(auto[1].result).map(e => e.kind), ['review', 'lesson', 'plan', 'plan']);
  assert.strictEqual(shown(auto[1].result)[2].text, undefined, 'a plan of an earlier day: tags only');
  assert.deepStrictEqual(shown(auto[1].result)[3], TODAY_PLAN, 'the head\'s own plan of today');
  assert.ok(!JSON.stringify(auto[2]).includes('do not repeat mistakes') && JSON.stringify(auto[2]).includes('tags and counts'));
  assert.ok(!JSON.stringify(auto[3]).includes('your past lessons'));
  assert.strictEqual(auto[4].result.content[0].text, 'forwarded:tools/call:get_quote');
  const person = await viaGateway(SERVER, asks);
  assert.strictEqual(hasSecret(person[1]), true, 'a person reads the entries as they are');
  assert.ok(JSON.stringify(person[2]).includes('do not repeat mistakes'));
  assert.ok(JSON.stringify(person[3]).includes('your past lessons'));
  const runner = await viaGateway({ ...SERVER, FTH_AUTONOMOUS: '1', FTH_RUNNER_GATEWAY: '1' }, asks);
  assert.strictEqual(hasSecret(runner[1]), true, 'the runner\'s own gateway is not a head\'s');
});

test('through the gateway: an unreadable journal_read reply fails closed', async () => {
  const r = await viaGateway({ ...SERVER, FAKE_JOURNAL: `oops ${SECRET}`, FTH_AUTONOMOUS: '1' }, asks);
  assert.strictEqual(r[1].result.isError, true);
  assert.strictEqual(hasSecret(r[1]), false);
});

test('F4 through the gateway: two requests with one id in one write: the duplicate\'s error never lets the real reply through raw', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fth-jv-'));
  const gw = spawn(process.execPath, [path.join(ROOT, 'scripts', 'mcp-gateway.js'), '--', process.execPath, path.join(ROOT, 'tests', 'fixtures', 'journal-mcp-server.js')],
    { env: { PATH: process.env.PATH, HOME: dir, FTH_HOME: dir, FTH_GATE_LOG: path.join(dir, 'gate.jsonl'), NODE_ENV: 'test', FTH_AUTONOMOUS: '1', FAKE_JOURNAL: JSON.stringify([review()]) } });
  let out = '';
  gw.stdout.on('data', c => { out += c; });
  gw.stderr.on('data', () => {});
  const r = id => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'journal_read', arguments: {} } });
  gw.stdin.write(`${r(1)}\n${r(1)}\n`);
  await new Promise(resolve => setTimeout(resolve, 1500));
  gw.stdin.end();
  await new Promise(resolve => gw.on('close', resolve));
  fs.rmSync(dir, { recursive: true, force: true });
  assert.ok(out.trim().split('\n').length >= 2, out);
  assert.strictEqual(hasSecret(out), false, out);
});

test('F8: a run\'s environment never carries the runner\'s own gateway setting, whatever the user set', () => {
  const { childEnv, validateConfig } = require('../../scripts/lib/autotrader');
  const cfg = validateConfig({ harness: 'opencode', premarketAt: '', symbols: ['MNQ'] });
  assert.strictEqual('FTH_RUNNER_GATEWAY' in childEnv(cfg, ROOT, { ...process.env, FTH_RUNNER_GATEWAY: '1' }), false);
});
