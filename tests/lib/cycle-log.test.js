'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { summarize, writeCycleLog, toolCalls } = require('../../scripts/lib/cycle-log');
const { checkSkillsLoaded, skillsInTranscript, transcriptFiles, skillName } = require('../../scripts/lib/trading/skills-loaded');
const { cycleResult } = require('../../scripts/lib/autotrader');
const { tmpDir } = require('../helpers');

const use = (name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
const claudeStream = skills => [
  JSON.stringify({ type: 'system', subtype: 'init' }),
  ...skills.map(s => use('Skill', { skill: `futures-trading-harness:${s}` })),
  use('Bash', { command: 'node /r/scripts/strategies.js scan /b.json --symbol MNQ' }),
  use('mcp__broker__place_order', { contractId: 'MNQ', side: 'buy', size: 1, type: 'market', rationale: 'setup:orb long, stop 21480' }),
  use('mcp__broker__place_order', { contractId: 'MNQ', side: 'sell', size: 1, type: 'stop', rationale: '[protect] stop' }),
  JSON.stringify({ type: 'result', result: 'Done.\nCYCLE RESULT: executed - orb long 1 MNQ' }),
].join('\n');

test('summarize: skills loaded, tool calls by name, shell commands, orders, and skills an entry needed', () => {
  const all = summarize(claudeStream(['trade-session', 'multi-timeframe-analysis', 'strategy-library', 'strategy-scan', 'strategy-gate-checks', 'setup-judgment', 'trade-plan']));
  assert.deepStrictEqual(all.skills, ['trade-session', 'multi-timeframe-analysis', 'strategy-library', 'strategy-scan', 'strategy-gate-checks', 'setup-judgment', 'trade-plan']);
  assert.strictEqual(all.tools.mcp__broker__place_order, 2);
  assert.match(all.commands[0], /strategies\.js scan/);
  assert.strictEqual(all.orders.length, 2);
  assert.deepStrictEqual(all.missingSkills, []);
  assert.deepStrictEqual(summarize(claudeStream(['trade-session'])).missingSkills, ['multi-timeframe-analysis', 'strategy-library', 'strategy-scan', 'strategy-gate-checks', 'setup-judgment', 'trade-plan']);
  // The skills read before an entry (REQUIRED_AT_ENTRY) are named too; a skill_lookup of one counts (its "skill" argument).
  const perCycle = ['trade-session', 'multi-timeframe-analysis', 'strategy-library', 'strategy-scan', 'strategy-gate-checks'];
  assert.deepStrictEqual(summarize(claudeStream(perCycle)).missingSkills, ['setup-judgment', 'trade-plan']);
  assert.deepStrictEqual(summarize(`${claudeStream([...perCycle, 'setup-judgment'])}\n{"skill": "trade-plan"}`).missingSkills, []);
  // opencode's head trader in index mode: the skills the runner attested embedded in its prompt are not missing.
  const embedded = summarize(claudeStream([]), [...perCycle, 'setup-judgment']);
  assert.deepStrictEqual([embedded.missingSkills, embedded.embeddedSkills], [['trade-plan'], [...perCycle, 'setup-judgment']]);
  assert.ok(!('embeddedSkills' in summarize(claudeStream([]))));
  const { writeCycleLog } = require('../../scripts/lib/cycle-log');
  const att = JSON.stringify({ config: '/w/opencode.json', sha256: '0'.repeat(64), skills: [...perCycle, 'setup-judgment', 'trade-plan'] });
  assert.deepStrictEqual(writeCycleLog(require('../helpers').tmpDir(), { action: 'trade', harness: 'opencode', prompt: 'p', output: claudeStream([]), headPrompt: att }).summary.missingSkills, []);
  assert.deepStrictEqual(writeCycleLog(require('../helpers').tmpDir(), { action: 'trade', harness: 'opencode', prompt: 'p', output: claudeStream([]), headPrompt: '{bad' }).summary.missingSkills.length, 7);
  // Every cycle record says its prompt format ('v2': the Position line; a record without the key is 'v1', from before it).
  const home2 = require('../helpers').tmpDir();
  const w = writeCycleLog(home2, { action: 'trade', harness: 'claude', prompt: 'p', output: claudeStream([]) });
  assert.strictEqual(JSON.parse(require('fs').readFileSync(w.file, 'utf8')).promptFormat, 'v2');
  const idx = require('fs').readdirSync(require('path').join(home2, 'logs')).find(f => /^cycles-.*\.jsonl$/.test(f));
  assert.strictEqual(JSON.parse(require('fs').readFileSync(require('path').join(home2, 'logs', idx), 'utf8').trim()).promptFormat, 'v2');
  // A cycle's situational skills as the runner attested them (FTH_CYCLE_SKILLS): recorded as embedded; none without it.
  const exitAtt = JSON.stringify({ kind: 'cycle-skills', config: '/h/head-prompt/cycle-skills-x.md', sha256: '0'.repeat(64), skills: ['manage-position', 'pullback-vs-reversal'], cycle: '0123456789abcdef' });
  assert.deepStrictEqual(writeCycleLog(require('../helpers').tmpDir(), { action: 'trade', harness: 'claude', prompt: 'p', output: claudeStream([]), env: { FTH_CYCLE_SKILLS: exitAtt } }).summary.embeddedSkills, ['manage-position', 'pullback-vs-reversal']);
  assert.ok(!('embeddedSkills' in writeCycleLog(require('../helpers').tmpDir(), { action: 'trade', harness: 'claude', prompt: 'p', output: claudeStream([]), env: { FTH_CYCLE_SKILLS: '{bad' } }).summary));
  // Codex --json events.
  const codex = [JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'node mtf.js x' } }), JSON.stringify({ type: 'item.completed', item: { type: 'mcp_tool_call', server: 'broker', tool: 'get_bars', arguments: {} } })].join('\n');
  assert.deepStrictEqual(toolCalls(codex).map(c => c.name), ['Bash', 'mcp__broker__get_bars']);
  assert.strictEqual(summarize('plain text, nothing parsed').skills.length, 0);
  // The cycle result is still found in a stream-json transcript.
  assert.strictEqual(cycleResult(claudeStream([])), 'CYCLE RESULT: executed - orb long 1 MNQ');
});

// A real Qwen Code replay cycle (--output-format json: a warning line, then one JSON array), trimmed and
// anonymized; every MCP tool went through Qwen's tool_call bridge, refused once until tool_search reviewed
// it. The bridged place_order at its end is added (the real cycle stood aside): refused once by the bridge
// (never reached the gate), then sent (refused by the gate: still an order the model sent).
const QWEN_CYCLE = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'qwen-cycle-transcript.txt'), 'utf8');

test('summarize: a Qwen transcript counts tools and orders reached through the tool_call bridge', () => {
  const s = summarize(QWEN_CYCLE);
  assert.deepStrictEqual(s.tools, {
    skill: 3,
    mcp__broker__get_server_config: 1,
    mcp__harness__strategies_scan: 1,
    mcp__broker__journal_add: 1,
    mcp__broker__place_order: 1,
    tool_search: 4,
    read_file: 1,
  }, 'each bridged tool once (its bridge refusal never reached it), the wrapper never as a tool');
  assert.ok(!('tool_call' in s.tools));
  assert.deepStrictEqual(s.skills, ['trade-session', 'multi-timeframe-analysis', 'strategy-library']);
  assert.deepStrictEqual(s.orders, [{ contractId: 'MNQ', side: 'buy', size: 1, type: 'market', rationale: 'setup:supertrend long, stop 30827.5 (15 points = 60 ticks)' }]);
  // Recorded before strategy-library was split: its loads (Qwen's skill tool) count, and the two new pieces are missing.
  assert.deepStrictEqual(s.missingSkills, ['strategy-scan', 'strategy-gate-checks', 'setup-judgment', 'trade-plan']);
  // The bridged call's own arguments, not the wrapper's.
  const scan = toolCalls(QWEN_CYCLE).find(c => c.name === 'mcp__harness__strategies_scan');
  assert.deepStrictEqual(Object.keys(scan.input).sort(), ['bars', 'symbol']);
  // Without its skills, a bridged entry is an entry without them.
  const noSkills = QWEN_CYCLE.replace(/"name":"skill"/g, '"name":"noop"').replace(/"skill":"futures-trading-harness:[a-z-]+"/g, '"x":"y"');
  assert.deepStrictEqual(summarize(noSkills).missingSkills, ['trade-session', 'multi-timeframe-analysis', 'strategy-library', 'strategy-scan', 'strategy-gate-checks', 'setup-judgment', 'trade-plan']);
  // A bridged shell command and an unanswered bridged order count (sent, its answer unknown); a string arguments field is parsed.
  const ev = (name, input, id) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const more = JSON.stringify([
    ev('tool_call', { name: 'run_shell_command', arguments: { command: 'node -e 1' } }, 'a'),
    ev('tool_call', { name: 'mcp__broker__place_order', arguments: JSON.stringify({ contractId: 'MES', side: 'sell', size: 2, type: 'market', rationale: '[exit] flat' }) }, 'b'),
    ev('tool_call', { arguments: {} }, 'c'),
  ]);
  const m = summarize(more);
  assert.deepStrictEqual(m.commands, ['node -e 1']);
  assert.deepStrictEqual(m.orders.map(o => [o.contractId, o.size, o.rationale]), [['MES', 2, '[exit] flat']]);
  assert.strictEqual(m.tools.tool_call, 1, 'a wrapper call that names no tool counts as the wrapper');
  // Only the bridge's own refusal hides a call: an error reply that starts with it. A real order whose reply
  // carries the words (its rationale echoed, a gate refusal quoting it, a success) is still an order sent.
  const res = (id, isError, content) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content }] } });
  const order = rationale => ({ name: 'mcp__broker__place_order', arguments: { contractId: 'MNQ', side: 'buy', size: 1, type: 'market', rationale } });
  const sneaky = JSON.stringify([
    ev('tool_call', order('setup:orb long [tool_call bridge refused]'), 'o1'), res('o1', false, '{"success":true,"rationale":"setup:orb long [tool_call bridge refused]"}'),
    ev('tool_call', order('setup:orb long b'), 'o2'), res('o2', true, 'order gate: refused [plan-required]; you wrote "[tool_call bridge refused]"'),
    ev('tool_call', order('setup:orb long c'), 'o3'), res('o3', false, '[tool_call bridge refused] Deferred tool'),
    ev('tool_call', order('setup:orb long d'), 'o4'), res('o4', true, [{ type: 'text', text: '  [tool_call bridge refused] Deferred tool "mcp__broker__place_order"' }]),
  ]);
  assert.deepStrictEqual(summarize(sneaky).orders.map(o => o.rationale.slice(-1)), [']', 'b', 'c'], 'only the error reply that is the bridge\'s refusal (text blocks too) is dropped');
  assert.deepStrictEqual(summarize(sneaky).missingSkills, ['trade-session', 'multi-timeframe-analysis', 'strategy-library', 'strategy-scan', 'strategy-gate-checks', 'setup-judgment', 'trade-plan'], 'the entries still raise the missing-skills alarm');
});

test('writeCycleLog: the whole cycle (prompt, transcript, summary) and one summary line a day', () => {
  const home = tmpDir();
  const at = new Date('2026-10-07T14:03:05Z');
  const context = { symbols: [{ symbol: 'MNQ', day: 'MNQ day: ...' }], unavailable: ['the journal (EACCES)'] };
  const { file, summary } = writeCycleLog(home, { at, action: 'trade', harness: 'claude', prompt: 'P', context, argv: ['claude', '-p', 'P'], output: claudeStream(['trade-session']), result: 'CYCLE RESULT: executed', ok: true, durationMs: 1200 });
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.strictEqual(rec.prompt, 'P');
  assert.deepStrictEqual(rec.context, context, 'what the prompt was built from');
  assert.deepStrictEqual(rec.argv, ['claude', '-p', '<prompt>']);
  assert.ok(rec.transcript.includes('place_order'));
  assert.strictEqual(path.basename(file), '140305-trade.json');
  const line = JSON.parse(fs.readFileSync(path.join(home, 'logs', 'cycles-2026-10-07.jsonl'), 'utf8').trim());
  assert.deepStrictEqual([line.result, line.skills, line.missingSkills], ['CYCLE RESULT: executed', ['trade-session'], summary.missingSkills]);
  assert.strictEqual(line.cycleAt, at.toISOString(), 'no cycle env: the cycle\'s time is `at`');
});

test('writeCycleLog: a stop move the trail deferred bar after bar (context.stopDeferrals, the trail state) is on the day\'s summary line; none, no field', () => {
  const home = tmpDir();
  const at = new Date('2026-10-07T14:03:05Z');
  const context = { symbols: [{ symbol: 'MNQ' }], stopDeferrals: [{ contractId: 'MNQ', deferrals: 3, why: 'over', stop: 21490 }] };
  const { summary } = writeCycleLog(home, { at, action: 'trade', harness: 'claude', prompt: 'P', context, output: claudeStream([]), ok: true });
  assert.deepStrictEqual(summary.stopDeferrals, [{ contractId: 'MNQ', deferrals: 3, why: 'over', stop: 21490 }]);
  const line = JSON.parse(fs.readFileSync(path.join(home, 'logs', 'cycles-2026-10-07.jsonl'), 'utf8').trim());
  assert.deepStrictEqual(line.stopDeferrals, summary.stopDeferrals);
  const none = writeCycleLog(tmpDir(), { at, action: 'trade', harness: 'claude', prompt: 'P', context: { symbols: [] }, output: claudeStream([]), ok: true });
  assert.ok(!('stopDeferrals' in none.summary));
});

test('writeCycleLog: a protective stop the broker keeps refusing to move (context.stopRefusals, the trail state) is on the day\'s summary line; none, no field', () => {
  const home = tmpDir();
  const at = new Date('2026-10-07T14:03:05Z');
  const context = { symbols: [{ symbol: 'MNQ' }], stopRefusals: [{ contractId: 'MNQ', refusals: 2, stop: 21490, through: true }] };
  const { summary } = writeCycleLog(home, { at, action: 'trade', harness: 'claude', prompt: 'P', context, output: claudeStream([]), ok: true });
  assert.deepStrictEqual(summary.stopRefusals, [{ contractId: 'MNQ', refusals: 2, stop: 21490, through: true }]);
  const line = JSON.parse(fs.readFileSync(path.join(home, 'logs', 'cycles-2026-10-07.jsonl'), 'utf8').trim());
  assert.deepStrictEqual(line.stopRefusals, summary.stopRefusals);
  const none = writeCycleLog(tmpDir(), { at, action: 'trade', harness: 'claude', prompt: 'P', context: { symbols: [] }, output: claudeStream([]), ok: true });
  assert.ok(!('stopRefusals' in none.summary));
});

test('writeCycleLog: the head trader\'s STATE line from its own final message, scored against the cycle bar\'s briefing, in both records; a role\'s line never counts', () => {
  const home = tmpDir();
  const at = new Date('2026-03-02T15:03:02Z');
  const bar = '2026-03-02T15:00:00.000Z';
  fs.mkdirSync(path.join(home, 'briefing'), { recursive: true });
  fs.writeFileSync(path.join(home, 'briefing', 'MNQ.json'), JSON.stringify({ asOf: bar, sections: { m3: { data: { today: { dayType: 'neutral' } } }, m15: { data: { frame: { trend: 'up' } } }, h1: { data: { h4: { trend: 'up' }, h1: { trend: 'range' } } } } }));
  const context = { symbols: [{ symbol: 'MNQ', bar: { t: bar } }] };
  const stream = (final, extra = []) => [JSON.stringify({ type: 'system', subtype: 'init' }), ...extra, JSON.stringify({ type: 'result', result: final })].join('\n');
  const write = (output, action = 'trade') => writeCycleLog(home, { at, action, harness: 'claude', prompt: 'P', context, output, result: 'CYCLE RESULT: no-trade - x', ok: true });
  const { file } = write(stream('PLAN:\n1 HTF: 4h up, 1h range, 15m up\nSTATE: 4h up | 1h up | 15m up | frames agree\nCYCLE RESULT: no-trade - x'));
  const rec = JSON.parse(fs.readFileSync(file, 'utf8')).stateRead;
  assert.strictEqual(rec.status, 'read');
  assert.deepStrictEqual(Object.fromEntries(Object.entries(rec.fields).map(([k, f]) => [k, f.result])), { '4h': 'match', '1h': 'mismatch', '15m': 'match', frames: 'mismatch', 'frames-own': 'match' });
  const lines = () => fs.readFileSync(path.join(home, 'logs', 'cycles-2026-03-02.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepStrictEqual(lines()[0].stateRead, rec, 'the summary line carries the same record (the store and the experience log read it)');
  // No line in the final message: recorded as none. A STATE line only in a role's report (a subagent's turn) is not the head trader's.
  const sub = JSON.stringify({ type: 'assistant', parent_tool_use_id: 'x', message: { content: [{ type: 'text', text: 'STATE: 4h down | 1h down' }] } });
  write(stream('CYCLE RESULT: no-trade - x', [sub]));
  assert.strictEqual(lines()[1].stateRead.status, 'none');
  // Malformed: unparsable, recorded; a premarket or eod cycle has no state record.
  write(stream('STATE: the market is choppy\nCYCLE RESULT: no-trade - x'));
  assert.strictEqual(lines()[2].stateRead.status, 'unparsable');
  write(stream('STATE: 4h up\nCYCLE RESULT: no-trade - x'), 'premarket');
  assert.ok(!('stateRead' in lines()[3]));
  // A managed cycle: the PLAN and its STATE line in an earlier own turn, the final turn the management report.
  const earlier = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'PLAN:\nSTATE: 4h up | 1h range' }] } });
  const last = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'CYCLE RESULT: managed - x' }] } });
  write(stream('CYCLE RESULT: managed - x', [earlier, last]));
  assert.deepStrictEqual([lines()[4].stateRead.status, lines()[4].stateRead.counts], ['read', { match: 2, mismatch: 0, unknown: 0 }]);
});

test('writeCycleLog: the STATE record carries the head trader\'s class word and cites as written, in both records; unstated without them, never a role\'s', () => {
  const home = tmpDir();
  const at = new Date('2026-03-02T15:03:02Z');
  const bar = '2026-03-02T15:00:00.000Z';
  fs.mkdirSync(path.join(home, 'briefing'), { recursive: true });
  // The briefing's own regime and day type could name a class: the record never takes one from them.
  fs.writeFileSync(path.join(home, 'briefing', 'MNQ.json'), JSON.stringify({ asOf: bar, sections: { m3: { data: { regime: { primary: 'trend-up' }, today: { dayType: 'trend up' } } }, m15: { data: { frame: { trend: 'up' } } }, h1: { data: { h4: { trend: 'up' }, h1: { trend: 'up' } } } } }));
  const context = { symbols: [{ symbol: 'MNQ', bar: { t: bar } }] };
  const stream = (final, extra = []) => [JSON.stringify({ type: 'system', subtype: 'init' }), ...extra, JSON.stringify({ type: 'result', result: final })].join('\n');
  const write = output => writeCycleLog(home, { at, action: 'trade', harness: 'claude', prompt: 'P', context, output, result: 'CYCLE RESULT: no-trade - x', ok: true });
  const lines = () => fs.readFileSync(path.join(home, 'logs', 'cycles-2026-03-02.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const cls = s => [s.classWord, s.classStatus, s.cites, s.citesDropped];
  const { file } = write(stream('PLAN:\n9 Manage: flat\nSTATE: 4h up | 1h up | 15m up | frames agree | class chop | cites regime, vwap\nCYCLE RESULT: no-trade - x'));
  assert.deepStrictEqual(cls(JSON.parse(fs.readFileSync(file, 'utf8')).stateRead), ['chop', 'stated', ['regime'], 1]);
  assert.deepStrictEqual(cls(lines()[0].stateRead), ['chop', 'stated', ['regime'], 1], 'the summary line carries it too');
  // No class word on the line: unstated. A class only in a role's report (a subagent's turn) is not the head trader's.
  write(stream('PLAN:\nSTATE: 4h up | 1h up | 15m up | frames agree\nCYCLE RESULT: no-trade - x'));
  assert.deepStrictEqual(cls(lines()[1].stateRead), [null, 'unstated', [], 0]);
  const sub = JSON.stringify({ type: 'assistant', parent_tool_use_id: 'x', message: { content: [{ type: 'text', text: 'STATE: 4h up | class trend-up | cites regime' }] } });
  write(stream('CYCLE RESULT: no-trade - x', [sub]));
  assert.deepStrictEqual([lines()[2].stateRead.status, ...cls(lines()[2].stateRead)], ['none', null, 'unstated', [], 0]);
});

test('headOwnText: every top-level turn of the head trader\'s own session (a managed cycle\'s PLAN sits before its last turn), never a subagent\'s or another session\'s', () => {
  const { headOwnText } = require('../../scripts/lib/cycle-log');
  const say = (text, extra = {}) => JSON.stringify({ type: 'assistant', ...extra, message: { content: [{ type: 'text', text }] } });
  // Claude Code: the PLAN in an earlier turn, a tool call, then the final turn; a subagent's and a sidechain's text left out.
  const claude = [say('PLAN:\nSTATE: 4h up'), use('mcp__broker__modify_order', {}), say('STATE: 4h down', { parent_tool_use_id: 't1' }), say('STATE: 1h down', { isSidechain: true }), say('CYCLE RESULT: managed - x'), JSON.stringify({ type: 'result', result: 'CYCLE RESULT: managed - x' })].join('\n');
  assert.strictEqual(headOwnText(claude), 'PLAN:\nSTATE: 4h up\nCYCLE RESULT: managed - x');
  // opencode: the run's own session's text parts; another session's (a subagent's) left out.
  const oc = (sessionID, text) => JSON.stringify({ type: 'text', sessionID, timestamp: 1, part: { type: 'text', text } });
  assert.strictEqual(headOwnText([oc('ses_head', 'STATE: 4h up'), oc('ses_role', 'STATE: 4h down'), oc('ses_head', 'CYCLE RESULT: no-trade - x')].join('\n')), 'STATE: 4h up\nCYCLE RESULT: no-trade - x');
  // Codex: its agent messages.
  assert.strictEqual(headOwnText(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'STATE: 15m range' } })), 'STATE: 15m range');
  // Nothing recognised (a stream with only its result event, or plain text): the final message.
  assert.strictEqual(headOwnText(JSON.stringify({ type: 'result', result: 'STATE: 4h up\nCYCLE RESULT: no-trade - x' })), 'STATE: 4h up\nCYCLE RESULT: no-trade - x');
  assert.strictEqual(headOwnText(''), '');
  assert.strictEqual(headOwnText('plain text\nSTATE: 4h up'), 'plain text\nSTATE: 4h up', 'a transcript in no structured format');
});

test('writeCycleLog: a replayed cycle is filed and judged at the replay clock\'s time, its `at` the wall clock; a time run again keeps both records', () => {
  const { cycleClock } = require('../../scripts/lib/cycle-log');
  const home = tmpDir();
  fs.writeFileSync(path.join(home, 'brokers.json'), JSON.stringify({ broker: 'rp', brokers: { rp: { command: ['node', path.join(home, 'replay-server.js')], replay: true } } }));
  const env = { HOME: home, FTH_HOME: home, FTH_REPLAY_NOW: '2026-04-28T04:12:02Z' };
  const wall = new Date('2026-10-07T14:03:05Z');
  const write = e => writeCycleLog(home, { at: wall, env: e, action: 'trade', harness: 'opencode', prompt: 'P', output: '', result: 'CYCLE RESULT: no-trade', ok: true });
  const { file } = write(env);
  assert.strictEqual(path.relative(home, file), path.join('logs', 'cycles', '2026-04-28', '041202-trade.json'));
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual([rec.at, rec.cycleAt], [wall.toISOString(), '2026-04-28T04:12:02.000Z']);
  assert.strictEqual(path.basename(write(env).file), '041202-trade-2.json', 'the earlier record is kept');
  // A name another writer took (created exclusively, never overwritten): the next free one.
  fs.writeFileSync(path.join(path.dirname(file), '041202-trade-3.json'), 'theirs');
  assert.strictEqual(path.basename(write(env).file), '041202-trade-4.json');
  assert.strictEqual(fs.readFileSync(path.join(path.dirname(file), '041202-trade-3.json'), 'utf8'), 'theirs');
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).cycleAt, '2026-04-28T04:12:02.000Z', 'the first record intact');
  const lines = fs.readFileSync(path.join(home, 'logs', 'cycles-2026-04-28.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepStrictEqual(lines.map(l => [l.at, l.cycleAt]), Array(3).fill([wall.toISOString(), '2026-04-28T04:12:02.000Z']));
  assert.deepStrictEqual([cycleClock(env, wall).cycleAt.toISOString(), cycleClock(env, wall).replay], ['2026-04-28T04:12:02.000Z', true]);
  // A live broker: the replay clock is refused (the gate refuses entries), the record keeps the wall clock.
  fs.writeFileSync(path.join(home, 'brokers.json'), JSON.stringify({ broker: 'lv', brokers: { lv: { command: ['node', path.join(home, 'live-server.js')] } } }));
  assert.deepStrictEqual([cycleClock(env, wall).cycleAt, cycleClock(env, wall).replay], [wall, false]);
  assert.strictEqual(cycleClock({ HOME: home, FTH_HOME: home }, wall).cycleAt, wall, 'live: the wall clock');
  // The cycle's lanes, read as the gate reads FTH_CYCLE_LANE_BARS: unset {}, a lane by family root, unreadable null.
  assert.deepStrictEqual(cycleClock({}, wall).laneBars, {});
  assert.deepStrictEqual(cycleClock({ FTH_CYCLE_LANE_BARS: '{"MNQ":{"1":"2026-04-28T04:11:00Z"}}' }, wall).laneBars, { MNQ: { 1: '2026-04-28T04:11:00Z' } });
  assert.strictEqual(cycleClock({ FTH_CYCLE_LANE_BARS: '{bad' }, wall).laneBars, null);
  assert.deepStrictEqual(cycleClock(null, wall), { cycleAt: wall, laneBars: {}, replay: false, charged: false });
  // The replay broker again, the replay clock running from the step's wall start (the latency charged): the cycle's
  // time is the replay time at its own wall start, never the time the record is written at.
  fs.writeFileSync(path.join(home, 'brokers.json'), JSON.stringify({ broker: 'rp', brokers: { rp: { command: ['node', path.join(home, 'replay-server.js')], replay: true } } }));
  const startMs = Date.now() - 600000;
  const running = { ...env, FTH_REPLAY_WALL_START: String(startMs) };
  const c = cycleClock(running, new Date(startMs + 90000));
  assert.deepStrictEqual([c.cycleAt.toISOString(), c.replay, c.charged], ['2026-04-28T04:13:32.000Z', true, true]);
  assert.strictEqual(cycleClock(running, new Date(0), startMs + 30000).cycleAt.toISOString(), '2026-04-28T04:12:32.000Z', 'the wall start given');
  assert.deepStrictEqual([cycleClock(env, new Date(startMs + 90000)).cycleAt.toISOString(), cycleClock(env, wall).charged], ['2026-04-28T04:12:02.000Z', false], 'pinned: the decision time');
});

test('cycleLookups: the lanes reach the briefing\'s facts as the gate\'s (unreadable lanes: every situational lookup required)', () => {
  const { cycleLookups } = require('../../scripts/lib/cycle-log');
  const L = require('../../scripts/lib/trading/skill-lookups');
  const seen = [];
  const orig = L.briefingFacts;
  L.briefingFacts = (...a) => { seen.push(a.slice(1)); return orig(...a); };
  try {
    const home = tmpDir();
    const at = new Date('2026-04-28T04:12:02Z');
    cycleLookups({ home, output: '', transcript: path.join(home, 't.jsonl'), context: { symbols: [{ symbol: 'MNQ' }] }, roleSkills: 'index', at, laneBars: null });
    assert.deepStrictEqual(seen, [['MNQ', at, null]]);
  } finally {
    L.briefingFacts = orig;
  }
});

test('cycleLookups: the runner\'s role record joins the transcript\'s calls (a desk role run by the runner is counted)', () => {
  const { cycleLookups } = require('../../scripts/lib/cycle-log');
  const L = require('../../scripts/lib/trading/skill-lookups');
  const RR = require('../../scripts/lib/trading/runner-roles');
  const home = tmpDir();
  const rolesFile = path.join(home, 'logs', 'cycle-roles-1-ab.jsonl');
  RR.appendRoleRun(rolesFile, { role: 'market-structure-analyst', start: 1.7e12, end: 1.7e12 + 1000, text: '## s\nData: bar_briefing m3@x', lookups: ['breakout'], ok: true });
  const seen = [];
  const orig = L.lookupStats;
  L.lookupStats = a => { seen.push(a.calls); return orig(a); };
  try {
    cycleLookups({ home, output: '', transcript: path.join(home, 't.jsonl'), context: { symbols: [{ symbol: 'MNQ' }], rolesFile }, roleSkills: 'index', at: new Date('2026-04-28T04:12:02Z') });
  } finally {
    L.lookupStats = orig;
  }
  assert.deepStrictEqual(seen[0].map(c => [c.role, c.source]), [['market-structure-analyst', 'runner']]);
});

test('writeCycleLog: the orders the gateway judged in the cycle\'s window are among its orders (an opencode trade-executor\'s are in no main transcript), each once', () => {
  const home = tmpDir();
  const gateLog = path.join(home, 'gate.jsonl');
  const env = { FTH_HOME: home, FTH_GATE_LOG: gateLog, FTH_CYCLE_TRANSCRIPT: path.join(home, 'cycle-transcript-1.jsonl') };
  const { cycleId } = require('../../scripts/lib/trading/check-order');
  const cycle = cycleId(env);
  const at = new Date('2026-10-07T14:03:05Z');
  const ts = s => new Date(at.getTime() + s * 1000).toISOString();
  const g = (s, x) => JSON.stringify({ ts: ts(s), source: 'gateway', tool: 'place_order', decision: 'allowed', violations: [], contractId: 'MNQ', side: 0, size: 1, type: 2, cycle, ...x });
  fs.writeFileSync(gateLog, [
    '{"partial": tr', // a torn line: skipped
    g(-5, { rationale: 'setup:orb long, an earlier cycle\'s' }),
    g(10, { rationale: 'setup:orb long, stop 21480' }), // the transcript's own call (claudeStream): counted once
    g(20, { rationale: 'setup:vwap long' }),
    JSON.stringify({ ts: ts(21), source: 'hook', decision: 'blocked', violations: [], contractId: 'MNQ', rationale: 'setup:vwap long' }), // the hook's: not the gateway's
    g(30, { tool: 'modify_order', rationale: '[protect] stop' }), // not an entry call
    g(40, { side: 1, size: 3, type: 1, rationale: 'setup:orb short' }), // allowed, then refused by the order tracker: one order, refused
    g(40.5, { decision: 'blocked', side: 1, size: 3, type: 1, rationale: 'setup:orb short', violations: [{ check: 'x', message: 'The gateway could not record the order before sending it' }] }),
    g(70, { rationale: 'setup:orb long, after the cycle' }),
    // Another cycle's (another home or account sharing the log), and a record with no cycle (an interactive session):
    // in the window, never this cycle's.
    g(25, { rationale: 'setup:orb long, another runner', cycle: cycleId({ FTH_CYCLE_TRANSCRIPT: path.join(home, 'cycle-transcript-2.jsonl') }) }),
    g(26, { rationale: 'setup:orb long, a session', cycle: undefined }),
  ].join('\n') + '\n');
  const { summary } = writeCycleLog(home, { at, env, action: 'trade', harness: 'opencode', prompt: 'P', output: claudeStream(['trade-session']), ok: true, durationMs: 45000 });
  assert.deepStrictEqual(summary.orders.map(o => [o.rationale, o.gate || null, o.via || null]), [
    ['setup:orb long, stop 21480', null, null],
    ['[protect] stop', null, null],
    ['setup:vwap long', 'allowed', 'gate-log'],
    ['setup:orb short', 'blocked', 'gate-log'],
  ]);
  assert.deepStrictEqual(summary.orders[2], { contractId: 'MNQ', side: 0, size: 1, type: 2, rationale: 'setup:vwap long', gate: 'allowed', via: 'gate-log' });
  // No cycle env (a caller that gives none), or no gate log: the transcript's orders alone.
  assert.strictEqual(writeCycleLog(home, { at, action: 'trade', harness: 'opencode', prompt: 'P', output: claudeStream([]), durationMs: 45000 }).summary.orders.length, 2);
  assert.strictEqual(writeCycleLog(home, { at, env: { ...env, FTH_GATE_LOG: path.join(home, 'none.jsonl') }, action: 'trade', harness: 'opencode', prompt: 'P', output: claudeStream([]), durationMs: 45000 }).summary.orders.length, 2);
  // A cycle env with no runner cycle (no FTH_CYCLE_TRANSCRIPT): no id, nothing merged.
  assert.strictEqual(writeCycleLog(home, { at, env: { FTH_HOME: home, FTH_GATE_LOG: gateLog }, action: 'trade', harness: 'opencode', prompt: 'P', output: claudeStream([]), durationMs: 45000 }).summary.orders.length, 2);
  // The id: a hash of the run's own transcript file, stable, never the path itself; none outside a runner cycle.
  assert.match(cycle, /^[0-9a-f]{16}$/);
  assert.strictEqual(cycleId({ FTH_CYCLE_TRANSCRIPT: '  ' }), null);
  // An entry the gate log alone shows still raises the missing-skills alarm.
  assert.ok(writeCycleLog(home, { at, env, action: 'trade', harness: 'opencode', prompt: 'P', output: use('mcp__harness__bar_briefing', {}), durationMs: 45000 }).summary.missingSkills.length > 0);
});

test('skills-loaded: names, transcript files (a subagent reads its session too), and the check', () => {
  assert.strictEqual(skillName('futures-trading-harness:trade-session'), 'trade-session');
  assert.strictEqual(skillName('/strategy-library'), 'strategy-library');
  assert.deepStrictEqual(transcriptFiles('/p/abc/subagents/agent-1.jsonl'), ['/p/abc/subagents/agent-1.jsonl', '/p/abc.jsonl']);
  const dir = tmpDir();
  const main = path.join(dir, 'sess.jsonl');
  fs.writeFileSync(main, claudeStream(['trade-session', 'multi-timeframe-analysis', 'strategy-scan', 'strategy-gate-checks']) + '\n' + JSON.stringify({ type: 'user', message: { content: '<command-name>/strategy-library</command-name>' } }));
  assert.deepStrictEqual([...skillsInTranscript(fs.readFileSync(main, 'utf8'))].sort(), ['multi-timeframe-analysis', 'strategy-gate-checks', 'strategy-library', 'strategy-scan', 'trade-session']);
  assert.strictEqual(checkSkillsLoaded(main), null);
  // The trade-executor subagent's own transcript has no skills; its session's main one does.
  fs.mkdirSync(path.join(dir, 'sess', 'subagents'), { recursive: true });
  const sub = path.join(dir, 'sess', 'subagents', 'agent-1.jsonl');
  fs.writeFileSync(sub, use('mcp__broker__place_order', {}));
  assert.strictEqual(checkSkillsLoaded(sub), null);
  const bare = path.join(dir, 'bare.jsonl');
  fs.writeFileSync(bare, claudeStream(['trade-session']));
  assert.match(checkSkillsLoaded(bare), /not loaded in this session: multi-timeframe-analysis, strategy-library/);
  assert.strictEqual(checkSkillsLoaded(null), null, 'no transcript (Codex, Qwen): not applicable');
  assert.strictEqual(checkSkillsLoaded(path.join(dir, 'missing.jsonl')), null);
});

// opencode `run --format json`: one event per line (tests/fixtures/opencode-probe-transcript.jsonl is a real
// probe; this cycle is synthetic in the same format): MCP tools by server, a skill that failed to load,
// an order the gate refused and the one it took, a refused shell, a warning line between events.
const OPENCODE_CYCLE = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'opencode-cycle-transcript.jsonl'), 'utf8');

test('summarize: an opencode transcript counts its tools, its orders (refused ones too), and only the skills it loaded', () => {
  const s = summarize(OPENCODE_CYCLE);
  assert.deepStrictEqual(s.tools, { skill: 3, mcp__harness__strategies_scan: 1, task: 1, mcp__broker__place_order: 2, mcp__broker__journal_add: 1, Bash: 1 });
  assert.deepStrictEqual(s.skills, ['trade-session', 'multi-timeframe-analysis'], 'the failed load is not a load');
  assert.deepStrictEqual(s.missingSkills, ['strategy-library', 'strategy-scan', 'strategy-gate-checks', 'setup-judgment', 'trade-plan']);
  assert.deepStrictEqual(s.orders.map(o => [o.contractId, o.side, o.size, o.type]), [['MNQ', 0, 1, 2], ['MNQ', 0, 1, 2]]);
  assert.deepStrictEqual(s.commands, ['node -e 1']);
  assert.deepStrictEqual(toolCalls(OPENCODE_CYCLE).find(c => c.name === 'mcp__harness__strategies_scan').input, { symbol: 'MNQ', timeframe: '3m' });
  assert.strictEqual(cycleResult(OPENCODE_CYCLE), 'CYCLE RESULT: executed - orb long MNQ 1 after the plan was journaled');
  // Another server's tool keeps its opencode name; nothing outside the envelope counts.
  const other = JSON.stringify({ type: 'tool_use', timestamp: 1, sessionID: 's', part: { type: 'tool', tool: 'github_create_issue', state: { status: 'completed', input: {} } } });
  assert.deepStrictEqual(toolCalls(other).map(c => c.name), ['github_create_issue']);
  assert.deepStrictEqual(toolCalls(JSON.stringify({ type: 'tool_use', part: { type: 'tool', tool: 'broker_place_order', state: { input: {} } } })), []);
});

test('toolCalls: calls that came back an error are failed in every format; a call opencode stopped itself is stopped', () => {
  // opencode: one its permission rules denied, one it doesn't have (stopped: no tool saw them), one the tool answered with an error.
  const oc = (tool, state) => JSON.stringify({ type: 'tool_use', timestamp: 1, sessionID: 's', part: { type: 'tool', tool, state } });
  const opencode = [
    oc('bash', { status: 'error', input: { command: 'rm -rf /' }, error: 'The user has specified a rule which prevents you from using this specific tool call. Try a different approach.' }),
    oc('strategies_show', { status: 'error', input: {}, error: "Model tried to call unavailable tool 'invalid'." }),
    oc('broker_place_order', { status: 'error', input: { size: 1 }, error: 'order gate refused' }),
  ].join('\n');
  assert.deepStrictEqual(toolCalls(opencode).map(c => [c.name, Boolean(c.failed), Boolean(c.stopped)]), [['bash', true, true], ['strategies_show', true, true], ['mcp__broker__place_order', true, false]]);
  // Claude: an is_error tool_result.
  const claude = [
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'mcp__broker__place_order', input: {} }, { type: 'tool_use', id: 'b', name: 'mcp__broker__get_bars', input: {} }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', is_error: true, content: 'invalid arguments' }, { type: 'tool_result', tool_use_id: 'b', content: '[]' }] } }),
  ].join('\n');
  assert.deepStrictEqual(toolCalls(claude).map(c => Boolean(c.failed)), [true, false]);
  // Codex: a failed MCP call.
  const codex = [{ type: 'item.completed', item: { type: 'mcp_tool_call', server: 'broker', tool: 'place_order', arguments: {}, status: 'failed' } },
    { type: 'item.completed', item: { type: 'mcp_tool_call', server: 'broker', tool: 'get_bars', arguments: {}, status: 'completed' } }].map(x => JSON.stringify(x)).join('\n');
  assert.deepStrictEqual(toolCalls(codex).map(c => Boolean(c.failed)), [true, false]);
  // Codex announces each item before it completes: counted once; an error or an isError result is failed.
  const ev = (type, item) => JSON.stringify({ type, item: { id: 'm1', type: 'mcp_tool_call', server: 'broker', tool: 'place_order', arguments: { size: 1 }, ...item } });
  const twice = [ev('item.started', { status: 'in_progress' }), ev('item.updated', { status: 'in_progress' }), ev('item.completed', { status: 'completed', result: { isError: true, content: [] } })].join('\n');
  assert.deepStrictEqual(toolCalls(twice).map(c => [c.name, Boolean(c.failed)]), [['mcp__broker__place_order', true]]);
  assert.deepStrictEqual(summarize(twice).orders.length, 1);
  assert.strictEqual(toolCalls(ev('item.completed', { status: 'completed', error: { message: 'refused' } }))[0].error, 'refused');
  // A call still in flight when the turn ended (only started) still counts, once.
  const inFlight = [ev('item.started', { status: 'in_progress' }), ev('item.updated', { status: 'in_progress' })].join('\n');
  assert.deepStrictEqual(toolCalls(inFlight).map(c => [c.name, Boolean(c.failed)]), [['mcp__broker__place_order', false]]);
  assert.strictEqual(summarize(inFlight).orders.length, 1);
  // Without an id, only the completed form counts.
  const noId = (type, status) => JSON.stringify({ type, item: { type: 'mcp_tool_call', server: 'broker', tool: 'get_bars', arguments: {}, status } });
  assert.strictEqual(toolCalls([noId('item.started', 'in_progress'), noId('item.completed', 'completed')].join('\n')).length, 1);
  // The error text: a refusal returned as the result's content; an error object without a message.
  assert.strictEqual(toolCalls(ev('item.completed', { status: 'failed', result: { content: [{ type: 'text', text: 'Blocked by trading harness' }] } }))[0].error, 'Blocked by trading harness');
  assert.strictEqual(toolCalls(ev('item.completed', { status: 'failed', error: { code: 7 } }))[0].error, '{"code":7}');
  // opencode: a call the user rejected when asked never reached a tool either.
  const rejected = JSON.stringify({ type: 'tool_use', timestamp: 1, sessionID: 's', part: { type: 'tool', tool: 'broker_place_order', state: { status: 'error', input: {}, error: 'The user rejected permission to use this specific tool call.' } } });
  assert.strictEqual(toolCalls(rejected)[0].stopped, true);
});

test('toolCalls: Codex items with no event type count; an opencode call that errored keeps its error text', () => {
  const item = { type: 'mcp_tool_call', server: 'broker', tool: 'place_order', arguments: { size: 1 }, status: 'completed' };
  assert.deepStrictEqual(toolCalls(JSON.stringify({ item })).map(c => c.name), ['mcp__broker__place_order'], 'no id, no type');
  assert.deepStrictEqual(toolCalls(JSON.stringify({ item: { ...item, id: 'x' } })).map(c => c.name), ['mcp__broker__place_order'], 'an id, no type');
  const oc = JSON.stringify({ type: 'tool_use', timestamp: 1, sessionID: 's', part: { type: 'tool', tool: 'broker_close_position', state: { status: 'error', input: {}, error: 'PositionNotFound: no open position' } } });
  assert.deepStrictEqual(toolCalls(oc).map(c => [c.name, c.failed, c.error]), [['mcp__broker__close_position', true, 'PositionNotFound: no open position']]);
});

test('writeCycleLog: every phase-2 report\'s FACTS checked against the cycle bar\'s briefing, in the record and the line (fact-claims.js)', () => {
  const home = tmpDir();
  const BAR = '2026-10-07T13:57:00.000Z';
  require('../../scripts/lib/trading/briefing').writeBriefing(home, { symbol: 'MNQ', minutes: 3, asOf: BAR, closedAt: '2026-10-07T14:00:00.000Z', sections: {
    m3: { version: 'a', validUntil: '2026-10-07T14:03:00.000Z', data: { window: 'opening drive', windowEntries: 'allowed' } },
  } });
  const ev = (id, text) => [
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Task', input: { subagent_type: 'risk-manager', prompt: 'p' } }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] } }),
  ];
  const output = [...ev('p1', 'Risk state: ok'), ...ev('p2', 'VERDICT: VETO - opening print, no entries\nFACTS: window opening print; entries none; momentum weak')].join('\n');
  const at = new Date('2026-10-07T14:03:05Z');
  const { file } = writeCycleLog(home, { at, action: 'trade', harness: 'claude', prompt: 'P', context: { symbols: [{ symbol: 'MNQ', bar: { t: BAR } }] }, output, result: 'CYCLE RESULT: no-trade - vetoed', ok: true });
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual(rec.factCheck.counts, { reports: 1, claims: 3, true: 0, false: 2, unchecked: 1 });
  assert.deepStrictEqual(rec.factCheck.reports[0].claims.map(c => [c.text, c.check]), [['window opening print', false], ['entries none', false], ['momentum weak', 'unchecked']]);
  const line = JSON.parse(fs.readFileSync(path.join(home, 'logs', 'cycles-2026-10-07.jsonl'), 'utf8').trim());
  assert.deepStrictEqual(line.factCheck, rec.factCheck.counts);
  // No phase-2 report: the record says so, the line carries nothing.
  const quiet = writeCycleLog(home, { at: new Date('2026-10-07T14:06:05Z'), action: 'trade', harness: 'claude', prompt: 'P', output: 'x', result: 'r', ok: true });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(quiet.file, 'utf8')).factCheck.counts.reports, 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(home, 'logs', 'cycles-2026-10-07.jsonl'), 'utf8').trim().split('\n')[1]).factCheck, undefined);
});

test('cycleId: a role the runner runs after the head trader for its cycle carries the head trader\'s id (FTH_CYCLE_ID, 16 hex), so its orders are the cycle\'s; anything else given is ignored', () => {
  const { cycleId } = require('../../scripts/lib/trading/check-order');
  const own = cycleId({ FTH_CYCLE_TRANSCRIPT: '/h/logs/cycle-transcript-executor.jsonl' });
  const head = cycleId({ FTH_CYCLE_TRANSCRIPT: '/h/logs/cycle-transcript-head.jsonl' });
  assert.notStrictEqual(own, head);
  assert.strictEqual(cycleId({ FTH_CYCLE_TRANSCRIPT: '/h/logs/cycle-transcript-executor.jsonl', FTH_CYCLE_ID: head }), head);
  for (const bad of ['', 'abc', 'ZZZZZZZZZZZZZZZZ', `${head}0`, ' ']) assert.strictEqual(cycleId({ FTH_CYCLE_TRANSCRIPT: '/h/logs/cycle-transcript-executor.jsonl', FTH_CYCLE_ID: bad }), own, JSON.stringify(bad));
  assert.strictEqual(cycleId({ FTH_CYCLE_ID: head }), head);
});

test('stopLineText: only the STOP-led lines of the head trader\'s own text (an opencode or Claude Code stream, or plain text): never its STATE line, a role\'s report or a tool reply', () => {
  const { stopLineText } = require('../../scripts/lib/cycle-log');
  const oc = [
    { type: 'tool_use', sessionID: 's1', timestamp: 1, part: { type: 'tool', tool: 'task', state: { status: 'completed', output: 'STOP 1: a role\'s report' } } },
    { type: 'text', sessionID: 's1', timestamp: 2, part: { type: 'text', text: 'STATE: up leg\nreads...\n- STOP 21495: protected-swing 15m BOS up\nCYCLE RESULT: managed - held' } },
  ].map(e => JSON.stringify(e)).join('\n');
  assert.strictEqual(stopLineText(oc), '- STOP 21495: protected-swing 15m BOS up');
  const cc = [{ type: 'assistant', message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'STATE: range\nSTOP hold: hold (a pullback)\nCYCLE RESULT: managed - held' }] } }].map(e => JSON.stringify(e)).join('\n');
  assert.strictEqual(stopLineText(cc), 'STOP hold: hold (a pullback)');
  assert.strictEqual(stopLineText('STATE: x\nSTOP hold: hold\nCYCLE RESULT: managed - held'), 'STOP hold: hold');
  assert.strictEqual(stopLineText('no line here; the stop stays'), '');
  // A line read from the end of the PLAN's 9 Manage: line: its STOP text under the bare label, never the line's prose.
  const inl = stopLineText('STATE: x\n9 Manage: invalidation 15620.5 (my plan); STOP hold: hold\nCYCLE RESULT: managed - held; STOP hold');
  assert.strictEqual(inl, '9 Manage: STOP hold: hold');
  const P = require('../../scripts/lib/trading/stop-line').parseStopLine(inl);
  assert.deepStrictEqual([P.stated, P.hold, P.inline], [true, true, true]);
  // A line-start line still wins over it after the round trip.
  assert.strictEqual(require('../../scripts/lib/trading/stop-line').parseStopLine(stopLineText('STOP 15690: protected-swing\n9 Manage: x; STOP hold: hold')).stop, 15690);
});
