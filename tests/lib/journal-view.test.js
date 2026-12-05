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

test('a lesson the vocabulary drops is not shown and is counted; a kind in other case, or none, is a review or a lesson all the same', () => {
  const bad = lesson({ tags: ['free-advice'] });
  const none = lesson({ tags: [] });
  const r = V.viewJournalReply(reply([bad, none, lesson(), review({ kind: ' Review ' }), { ts: '2024-06-11T16:00:00.000Z', text: SECRET }]));
  const list = shown(r);
  assert.strictEqual(hasSecret(list), false);
  assert.deepStrictEqual(list.filter(e => e.kind === 'lessons-left-out').map(e => e.count), [2]);
  assert.deepStrictEqual(list.map(e => e.kind), ['lesson', 'review', 'review', 'lessons-left-out']);
});

test('fields a model writes are shown only in their own form (a contract id, a number, a time), never as prose', () => {
  const { entries } = V.viewEntries([review({ contractId: SECRET, orderId: SECRET, ts: SECRET })]);
  assert.strictEqual(hasSecret(entries), false);
  assert.deepStrictEqual(entries[0], { ts: null, kind: 'review', tags: entries[0].tags });
});

test('every other kind passes unchanged, one test per kind', () => {
  const kinds = ['order_placed', 'order_blocked', 'plan', 'entry', 'exit', 'note'];
  for (const kind of kinds) {
    const e = { ts: '2024-06-11T13:00:00.000Z', kind, contractId: 'MNQ', text: `${kind} text`, data: { request: { side: 0 } }, tags: ['x y'] };
    assert.deepStrictEqual(V.viewEntries([e]).entries, [e], kind);
    assert.deepStrictEqual(shown(V.viewJournalReply(reply([e]))), [e], kind);
  }
  assert.deepStrictEqual(shown(V.viewJournalReply(reply([NOTE_PLAN, review()])))[0], NOTE_PLAN);
});

test('reply shapes: an {entries} object keeps its shape, structuredContent is not passed, an error reply is the server\'s own', () => {
  const r = V.viewJournalReply({ content: [{ type: 'text', text: JSON.stringify({ entries: [review()], n: 1 }) }], structuredContent: { entries: [review()] } });
  assert.strictEqual(hasSecret(r), false);
  assert.strictEqual(shown(r).n, 1);
  assert.strictEqual('structuredContent' in r, false);
  const err = { content: [{ type: 'text', text: 'bad args' }], isError: true };
  assert.deepStrictEqual(V.viewJournalReply(err), err);
});

test('fails closed: an unparseable reply, a non-list, a non-text block, no content or a null result shows no text', () => {
  for (const bad of [{ content: [{ type: 'text', text: `not json ${SECRET}` }] }, { content: [{ type: 'text', text: JSON.stringify({ text: SECRET }) }] },
    { content: [{ type: 'image', text: SECRET }] }, { content: [{ type: 'text', text: JSON.stringify([review()]) }, { type: 'text', text: SECRET }] }, { text: SECRET }, null, 'x']) {
    const r = V.viewJournalReply(bad);
    assert.strictEqual(r.isError, true, JSON.stringify(bad));
    assert.strictEqual(r.content[0].text, V.FAILED);
    assert.strictEqual(hasSecret(r), false);
  }
  const boom = { content: [{ type: 'text', get text() { throw new Error('x'); } }] };
  assert.strictEqual(V.viewJournalReply(boom).isError, true);
});

test('the vocabulary function is injected: the view follows it', () => {
  const vocab = { isAllowedLessonTag: t => t === 'only', leftOutReason: () => null };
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

const view = env => V.createServerView({ env });
const line = o => JSON.stringify(o);
const ON = { FTH_AUTONOMOUS: '1' };

test('createServerView: off for a person and for the runner\'s own gateway; on for a trading run', () => {
  const rep = line({ jsonrpc: '2.0', id: 1, result: reply([review()]) });
  for (const env of [{}, { FTH_AUTONOMOUS: '0' }, { FTH_AUTONOMOUS: '1', FTH_RUNNER_GATEWAY: '1' }]) {
    const v = view(env);
    v.noteRequest(line({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'journal_read', arguments: {} } }));
    assert.strictEqual(v.line(rep), rep, JSON.stringify(env));
  }
  const v = view(ON);
  v.noteRequest(line({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'journal_read', arguments: {} } }));
  assert.strictEqual(hasSecret(v.line(rep)), false);
});

test('createServerView: only the tracked journal_read reply changes; other tools, errors, notifications and an id reused later are untouched; batches work', () => {
  const v = view(ON);
  const rep = id => line({ jsonrpc: '2.0', id, result: reply([review()]) });
  v.noteRequest(line([{ jsonrpc: '2.0', id: 'a', method: 'tools/call', params: { name: 'mcp__broker__journal_read', arguments: {} } }, { jsonrpc: '2.0', id: 'b', method: 'tools/call', params: { name: 'get_bars', arguments: {} } }]));
  assert.strictEqual(v.line(rep('b')), rep('b'), 'a reply to another tool');
  assert.strictEqual(hasSecret(v.line(rep('a'))), false);
  assert.strictEqual(v.line(rep('a')), rep('a'), 'answered once: the id is free again');
  v.noteRequest(line({ jsonrpc: '2.0', id: 'c', method: 'tools/call', params: { name: 'journal_read', arguments: {} } }));
  const e = line({ jsonrpc: '2.0', id: 'c', error: { code: -32000, message: 'boom' } });
  assert.strictEqual(v.line(e), e);
  assert.strictEqual(v.line(line({ jsonrpc: '2.0', method: 'notifications/x' })), line({ jsonrpc: '2.0', method: 'notifications/x' }));
  v.noteRequest(line({ jsonrpc: '2.0', id: 'fth-gw-1', method: 'tools/call', params: { name: 'journal_read', arguments: {} } }));
  assert.strictEqual(v.line(rep('fth-gw-1')), rep('fth-gw-1'), 'the gateway\'s own calls are never tracked');
  v.noteRequest(line({ jsonrpc: '2.0', id: 'd', method: 'tools/call', params: { name: 'journal_read', arguments: {} } }));
  assert.strictEqual(v.line('not json'), 'not json');
  const bad = JSON.parse(v.line(line({ jsonrpc: '2.0', id: 'd', result: { content: [{ type: 'text', text: SECRET }] } })));
  assert.strictEqual(bad.result.isError, true, 'an unreadable journal_read reply fails closed through the hook too');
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
const SERVER = { FAKE_JOURNAL: JSON.stringify([review(), lesson(), NOTE_PLAN]), FAKE_INSTRUCTIONS: 'Workflow: journal_read (your past lessons) -> journal_add(kind "plan")', FAKE_TOOLS: JSON.stringify([{ name: 'journal_read', description: DESC }]), FAKE_STRUCTURED: JSON.stringify({ entries: [review()] }) };
const asks = [{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'journal_read', arguments: { kind: 'review' } } }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, { jsonrpc: '2.0', id: 3, method: 'initialize', params: {} },
  { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_quote', arguments: {} } }];

test('through the gateway: a trading run gets tags only, the harness\'s sentence and untouched other tools; a person gets the server\'s reply as it is', async () => {
  const auto = await viaGateway({ ...SERVER, FTH_AUTONOMOUS: '1' }, asks);
  assert.strictEqual(hasSecret(auto[1]), false);
  assert.strictEqual('structuredContent' in auto[1].result, false);
  assert.deepStrictEqual(shown(auto[1].result).map(e => e.kind), ['review', 'lesson', 'plan']);
  assert.deepStrictEqual(shown(auto[1].result)[2], NOTE_PLAN);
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
