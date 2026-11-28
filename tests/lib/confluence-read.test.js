'use strict';

// The head trader's confluence line (trading/confluence-read.js): the six categories' votes and the totals, parsed from
// its own PLAN, recorded in the cycle log and the experience log. A record for measurement only: never a refusal.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const C = require('../../scripts/lib/trading/confluence-read');
const E = require('../../scripts/lib/learning/experience-log');
const store = require('../../scripts/lib/replay/store');
const { writeCycleLog } = require('../../scripts/lib/cycle-log');
const { writeRunExperience } = require('../../scripts/lib/learning/run-experience');
const { record, runDir } = require('../fixtures/learning');
const { tmpDir } = require('../helpers');

const T0 = '2023-03-15T14:00:00.000Z';
const FULL = '5 Confluence: for 4, against 1, neutral 1: structure for, location for, liquidity neutral, trigger for, participation against, context for';

test('parse: the six votes and the totals of the canonical line', () => {
  const r = C.parseConfluenceLine(`PLAN:\n${FULL}\n6 Entry: x`);
  assert.strictEqual(r.status, 'read');
  assert.deepStrictEqual(r.votes, { structure: 'for', location: 'for', liquidity: 'neutral', trigger: 'for', participation: 'against', context: 'for' });
  assert.deepStrictEqual(r.totals, { for: 4, against: 1, neutral: 1 });
  assert.deepStrictEqual(r.counts, { for: 4, against: 1, neutral: 1 });
  assert.strictEqual(r.totalsMatch, true);
});

test('parse: the line the skill\'s example teaches reads to six votes', () => {
  const skill = fs.readFileSync(path.join(__dirname, '..', '..', 'skills', 'trader-process', 'SKILL.md'), 'utf8');
  const example = skill.split('\n').find(l => /^5 Confluence: for 4/.test(l));
  assert.ok(example, 'the skill\'s example line');
  const r = C.parseConfluenceLine(example);
  assert.deepStrictEqual([r.status, r.totalsMatch, r.counts], ['read', true, { for: 4, against: 0, neutral: 2 }]);
  assert.ok(Object.values(r.votes).length === 6 && Object.values(r.votes).every(v => v !== 'unknown'));
});

test('confluence-counting teaches the same line as trader-process: a vote per category, never the old categories-only tail', () => {
  const skill = fs.readFileSync(path.join(__dirname, '..', '..', 'skills', 'confluence-counting', 'SKILL.md'), 'utf8');
  assert.match(skill, /step 5: each category's vote \(for, against, neutral\)/);
  assert.doesNotMatch(skill, /<categories>/);
  assert.match(skill, /Take: valid long: .*liquidity, participation neutral/);
});

test('parse: markdown, case, colons and equals; totals that disagree with the votes are flagged, the votes win', () => {
  const r = C.parseConfluenceLine('- **5 Confluence:** For 5, Against 0, Neutral 1: Structure=for; location: for, liquidity for, TRIGGER for, participation for, context neutral.');
  assert.strictEqual(r.status, 'read');
  assert.strictEqual(r.counts.for, 5);
  const off = C.parseConfluenceLine(FULL.replace('for 4, against 1, neutral 1', 'for 6, against 0, neutral 0'));
  assert.deepStrictEqual([off.status, off.totalsMatch, off.counts], ['read', false, { for: 4, against: 1, neutral: 1 }]);
});

test('parse: an older line (names without votes) records the totals only; a partial line, its stated votes, the rest unknown', () => {
  const old = C.parseConfluenceLine('5 Confluence: for 4, against 0, neutral 2: structure, level, trigger, VWAP');
  assert.deepStrictEqual([old.status, old.votes, old.counts], ['totals', null, { for: 4, against: 0, neutral: 2 }]);
  assert.deepStrictEqual(old.listed, ['structure', 'level', 'trigger', 'vwap'], 'the names as written, never mapped to a category');
  const part = C.parseConfluenceLine('5 Confluence: for 2, against 0, neutral 4: structure for, trigger for');
  assert.strictEqual(part.status, 'partial');
  assert.deepStrictEqual(part.votes, { structure: 'for', location: 'unknown', liquidity: 'unknown', trigger: 'for', participation: 'unknown', context: 'unknown' });
  assert.deepStrictEqual(part.counts, { for: 2, against: 0, neutral: 4 }, 'six votes not all stated: the written totals');
});

test('parse: never guessed: a category voted two ways, a bad word or a stray name is unknown', () => {
  const r = C.parseConfluenceLine('5 Confluence: for 1, against 0, neutral 0: structure for, structure against, location bullish, flow for, trigger for');
  assert.deepStrictEqual(r.votes, { structure: 'unknown', location: 'unknown', liquidity: 'unknown', trigger: 'for', participation: 'unknown', context: 'unknown' });
});

test('parse: no line, prose, or an empty line is unknown with why; several lines: the last readable one', () => {
  for (const t of ['', null, undefined, 'the confluence is strong', '5 Confluence: strong']) {
    const r = C.parseConfluenceLine(t);
    assert.strictEqual(r.status, 'unknown');
    assert.ok(r.why);
    assert.strictEqual(r.counts, null);
  }
  const two = C.parseConfluenceLine(`5 Confluence: for 1, against 0, neutral 5: trigger for\n${FULL}`);
  assert.deepStrictEqual([two.status, two.lines, two.counts.for], ['read', 2, 4]);
});

test('cycleConfluenceRead: the cycle\'s first symbol and bar; never throws', () => {
  const r = C.cycleConfluenceRead({ text: FULL, context: { symbols: [{ symbol: 'MNQ', bar: { t: '2026-03-02T15:00:00.000Z' } }] } });
  assert.deepStrictEqual([r.status, r.symbol, r.bar], ['read', 'MNQ', '2026-03-02T15:00:00.000Z']);
  assert.strictEqual(C.cycleConfluenceRead({ text: { toString() { throw new Error('boom'); } }, context: 7 }).status, 'unknown');
});

test('writeCycleLog: the head trader\'s own Confluence line in both records; none recorded as unknown; a role\'s line never counts; other actions have none', () => {
  const home = tmpDir();
  const at = new Date('2026-03-02T15:03:02Z');
  const context = { symbols: [{ symbol: 'MNQ', bar: { t: '2026-03-02T15:00:00.000Z' } }] };
  const stream = (final, extra = []) => [JSON.stringify({ type: 'system', subtype: 'init' }), ...extra, JSON.stringify({ type: 'result', result: final })].join('\n');
  const write = (output, action = 'trade') => writeCycleLog(home, { at, action, harness: 'claude', prompt: 'P', context, output, result: 'CYCLE RESULT: no-trade - x', ok: true });
  const lines = () => fs.readFileSync(path.join(home, 'logs', 'cycles-2026-03-02.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const { file } = write(stream(`PLAN:\n${FULL}\nCYCLE RESULT: no-trade - x`));
  const rec = JSON.parse(fs.readFileSync(file, 'utf8')).confluenceRead;
  assert.deepStrictEqual([rec.status, rec.symbol, rec.counts.for], ['read', 'MNQ', 4]);
  assert.deepStrictEqual(lines()[0].confluenceRead, rec);
  const sub = JSON.stringify({ type: 'assistant', parent_tool_use_id: 'x', message: { content: [{ type: 'text', text: FULL }] } });
  write(stream('CYCLE RESULT: no-trade - x', [sub]));
  assert.strictEqual(lines()[1].confluenceRead.status, 'unknown');
  write(stream(FULL), 'premarket');
  assert.ok(!('confluenceRead' in lines()[2]));
});

test('store cycleSummary keeps the confluence read for the experience log', () => {
  const read = { ...C.parseConfluenceLine(FULL), symbol: 'MNQ' };
  assert.deepStrictEqual(store.cycleSummary({ action: 'trade', at: T0, confluenceRead: read }).confluenceRead, read);
  assert.ok(!('confluenceRead' in store.cycleSummary({ action: 'trade', at: T0 })));
});

test('experience log: the votes ride the cycle\'s latest ok record\'s line (a pass keeps them), its symbol\'s family only', () => {
  const read = { ...C.parseConfluenceLine(FULL), symbol: 'MNQ' };
  const recs = [require('../../scripts/lib/learning/lifecycle-record').fromLifecycleRecord(record({ at: T0 }), { runId: 'run1' })];
  const build = confluenceRead => E.buildDecisions({ cycles: [{ at: T0, roots: ['MNQ'], confluenceRead }], records: recs, runId: 'run1' });
  assert.deepStrictEqual(build(read).map(d => [d.decision, d.confluence && d.confluence.counts.for]), [['passed', 4]]);
  assert.strictEqual(build({ ...read, symbol: 'MES' })[0].confluence, undefined);
  assert.strictEqual(build({ ...read, symbol: 'NQ' })[0].confluence.status, 'read');
  assert.strictEqual(E.buildDecisions({ cycles: [{ at: T0, roots: ['MNQ'] }], records: recs, runId: 'run1' })[0].confluence, undefined);
  assert.strictEqual(E.VERSION, 3, 'additive: the version stays');
});

test('parse: a long whitespace run in a line never stalls (no quadratic backtracking), and a long line is stored cut', () => {
  for (const text of [`5 Confluence: for${' '.repeat(200000)}x`, `5 Confluence: for 1 against${' '.repeat(200000)}x`, `5 Confluence: for 1, against 0, neutral 5: ${'trigger , '.repeat(100000)}`]) {
    const t0 = process.hrtime.bigint();
    const r = C.parseConfluenceLine(text);
    assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 500, 'under half a second');
    assert.ok(r.line === null || r.line.length <= 2000, 'the stored line is cut');
    assert.ok(r.listed.length <= 12, 'the listed names are capped');
  }
});

test('parse: totals that do not add to six are flagged and give no count; six votes win over them', () => {
  const bad = C.parseConfluenceLine('5 Confluence: for 99, against 99, neutral 99');
  assert.deepStrictEqual([bad.status, bad.totalsValid, bad.counts], ['totals', false, null]);
  const part = C.parseConfluenceLine('5 Confluence: for 5, against 3, neutral 2: structure for');
  assert.deepStrictEqual([part.status, part.totalsValid, part.counts], ['partial', false, null]);
  const good = C.parseConfluenceLine('5 Confluence: for 4, against 0, neutral 2: structure, level');
  assert.deepStrictEqual([good.totalsValid, good.counts], [true, { for: 4, against: 0, neutral: 2 }]);
  const votes = C.parseConfluenceLine(FULL.replace('for 4, against 1, neutral 1', 'for 9, against 9, neutral 9'));
  assert.deepStrictEqual([votes.status, votes.totalsValid, votes.totalsMatch, votes.counts.for], ['read', false, false, 4]);
});

test('experience log: a cycle with ok records on both sides puts the one set of votes on one line only (the latest record\'s)', () => {
  const read = { ...C.parseConfluenceLine(FULL), symbol: 'MNQ' };
  const { fromLifecycleRecord } = require('../../scripts/lib/learning/lifecycle-record');
  const recs = ['long', 'short'].map(side => fromLifecycleRecord(record({ at: T0, side }), { runId: 'run1' }));
  const out = E.buildDecisions({ cycles: [{ at: T0, roots: ['MNQ'], confluenceRead: read }], records: recs, runId: 'run1' });
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out.filter(d => d.confluence).length, 1, 'one set of votes, one line');
});

test('writeRunExperience: the store line\'s confluence read reaches the run\'s decision file', () => {
  const { dir } = runDir({ times: [T0], records: [record({ at: T0 })], barRows: [], cycleOf: { [T0]: { result: 'CYCLE RESULT: no-trade - x', confluenceRead: { ...C.parseConfluenceLine(FULL), symbol: 'MNQ' } } } });
  const r = writeRunExperience(dir, { now: new Date('2026-10-14T00:00:00Z') });
  assert.ok(E.readDecisions(r.file).some(d => d.confluence && d.confluence.status === 'read'));
});
