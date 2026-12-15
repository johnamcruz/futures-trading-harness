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
  assert.match(skill, /step 5: each category's vote\./);
  assert.doesNotMatch(skill, /<categories>/);
  assert.match(skill, /Take: filter passed, long: .*liquidity, participation neutral/);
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

// The fix round (review R1-R4): the read's bounds, both skills' forms, and which record the votes ride.
const ms = f => { const t0 = process.hrtime.bigint(); const r = f(); return { r, ms: Number(process.hrtime.bigint() - t0) / 1e6 }; };
const DOTS = `5 Confluence: for 4, against 0, neutral 2: ${'. '.repeat(990)}x`;

test('bounds: a dotted item is stripped in linear time; many dotted lines read fast', () => {
  const item = `${'. '.repeat(40000)}x`;
  const long = ms(() => C.plainItem(item));
  assert.strictEqual(long.r, item.replace(/\s+/g, ' '), 'only trailing dots and spaces go');
  assert.strictEqual(C.plainItem('Context For. . .  '), 'context for');
  assert.ok(long.ms < 200, `an 80k-character dotted item: ${long.ms} ms`);
  const many = ms(() => C.parseConfluenceLine(Array(10000).fill(DOTS).join('\n')));
  assert.strictEqual(many.r.lines, 10000);
  assert.ok(many.ms < 2000, `10000 dotted lines: ${many.ms} ms`);
});

test('bounds: a line is read to its first 2000 characters only; only the last labelled lines are read', () => {
  const tail = FULL.replace('5 Confluence: ', '');
  assert.strictEqual(C.parseConfluenceLine(`5 Confluence: ${'z'.repeat(2100)} ${tail}`).status, 'unknown', 'past the cut: never read');
  assert.strictEqual(C.parseConfluenceLine(`5 Confluence: ${'z'.repeat(1700)} ${tail}`).status, 'read', 'within it: read');
  assert.strictEqual(C.LINES_READ, C.CATEGORIES.length * 2);
  const text = n => [FULL, ...Array(n).fill('5 Confluence: strong')].join('\n');
  const beyond = C.parseConfluenceLine(text(C.LINES_READ));
  assert.deepStrictEqual([beyond.status, beyond.lines], ['unknown', C.LINES_READ + 1], 'a readable line before the last ones read is not read');
  assert.strictEqual(C.parseConfluenceLine(text(C.LINES_READ - 1)).status, 'read', 'among the last ones: read');
});

test('bounds: the stored line is cut to 200 characters and each listed name to 40', () => {
  const r = C.parseConfluenceLine(`5 Confluence: for 4, against 0, neutral 2: ${'q'.repeat(300)}, ${'w'.repeat(30)}`);
  assert.strictEqual(r.line.length, 200);
  assert.deepStrictEqual(r.listed.map(x => x.length), [40, 30]);
  const none = C.parseConfluenceLine(`5 Confluence: ${'q'.repeat(300)}`);
  assert.deepStrictEqual([none.status, none.line.length], ['unknown', 200]);
});

test('grouped votes: categories listed, then one vote word for the group; groups apart by ";"; never guessed', () => {
  const g = C.parseConfluenceLine('5 Confluence: for 4, against 0, neutral 2: structure (15m cisd, 3m momentum: one), location, trigger, context for; liquidity, participation neutral.');
  assert.strictEqual(g.status, 'read');
  assert.deepStrictEqual(g.votes, { structure: 'for', location: 'for', liquidity: 'neutral', trigger: 'for', participation: 'neutral', context: 'for' });
  assert.strictEqual(g.totalsMatch, true);
  // A group whose names are not all categories, or with a vote before its last name, is read item by item.
  const mixed = C.parseConfluenceLine('5 Confluence: for 2, against 1, neutral 3: structure, location for, trigger against; level, liquidity for; context, participation');
  assert.deepStrictEqual(mixed.votes, { structure: 'unknown', location: 'for', liquidity: 'for', trigger: 'against', participation: 'unknown', context: 'unknown' });
  assert.deepStrictEqual(mixed.listed, ['structure', 'level', 'context', 'participation']);
  // A grouped name voted another way elsewhere states no vote.
  assert.strictEqual(C.parseConfluenceLine('5 Confluence: for 1, against 0, neutral 0: structure, trigger for; trigger against').votes.trigger, 'unknown');
});

test('both skills\' example lines read to six votes, parsed from the skill files', () => {
  const lines = name => fs.readFileSync(path.join(__dirname, '..', '..', 'skills', name, 'SKILL.md'), 'utf8').split('\n');
  const tp = lines('trader-process').find(l => /^5 Confluence: for 4/.test(l));
  const cc = lines('confluence-counting');
  const i = cc.findIndex(l => /^Take: filter passed, long: /.test(l));
  assert.ok(tp && i >= 0, 'the examples');
  const totals = /for \d+, against \d+, neutral \d+/.exec(cc[i + 1])[0];
  const take = `5 Confluence: ${totals}: ${cc[i].replace(/^Take: filter passed, long: /, '')}`;
  for (const l of [tp, take]) {
    const r = C.parseConfluenceLine(l);
    assert.deepStrictEqual([r.status, r.totalsMatch], ['read', true], l);
  }
  assert.deepStrictEqual(C.parseConfluenceLine(take).votes, { structure: 'for', location: 'for', liquidity: 'neutral', trigger: 'for', participation: 'neutral', context: 'for' });
});

// Fix round 3 (review G1, G2): grouping never records a vote the line did not state; the side only from step 4's label.
test('grouped votes never guess: a vote in brackets is the item\'s own (first word, one vote word) or unknown, never the group\'s', () => {
  const own = C.parseConfluenceLine('5 Confluence: for 3, against 2, neutral 1: location (against), trigger, structure, context for; liquidity neutral, participation against');
  assert.strictEqual(own.votes.location, 'against', 'its own bracketed vote');
  assert.deepStrictEqual([own.votes.trigger, own.votes.structure], ['unknown', 'unknown'], 'the group is not grouped: its first item is voted');
  const pull = C.parseConfluenceLine('5 Confluence: for 3, against 0, neutral 1: structure (neutral: the pullback), location, trigger, context for');
  assert.strictEqual(pull.votes.structure, 'neutral');
  assert.notStrictEqual(pull.votes.structure, 'for');
  const prose = C.parseConfluenceLine('5 Confluence: for 4, against 0, neutral 2: structure (waiting for the 15m), location, trigger, context for; liquidity, participation neutral');
  assert.strictEqual(prose.votes.structure, 'unknown', 'a vote word not first in the bracket: unknown, never the group\'s');
  const two = C.parseConfluenceLine('5 Confluence: for 1, against 0, neutral 0: structure (for, against) for');
  assert.deepStrictEqual([two.votes, two.listed], [null, ['structure (?) for']], 'two vote words: unknown, listed as written');
  const clash = C.parseConfluenceLine('5 Confluence: for 1, against 0, neutral 0: structure (against) for');
  assert.deepStrictEqual([clash.votes, clash.listed], [null, ['structure (against) for']], 'a bracket and a word disagreeing: unknown');
  assert.strictEqual(C.parseConfluenceLine('5 Confluence: for 1, against 0, neutral 0: structure (for) for').votes.structure, 'for');
});

test('grouped votes never guess: with valid totals a grouping stands only when its six votes add to them, else unknown and no count', () => {
  const four = C.parseConfluenceLine('5 Confluence: for 3, against 1, neutral 2: structure, location, trigger, participation against');
  const onlyOwn = { structure: 'unknown', location: 'unknown', liquidity: 'unknown', trigger: 'unknown', participation: 'against', context: 'unknown' };
  assert.deepStrictEqual([four.status, four.votes, four.counts, four.grouping], ['partial', onlyOwn, null, 'dropped'], 'the old main-ones tail: only the stated vote, no count');
  assert.deepStrictEqual(four.listed, ['structure', 'location', 'trigger']);
  assert.match(four.why, /totals/);
  const six = C.parseConfluenceLine('5 Confluence: for 3, against 1, neutral 2: structure, location, trigger, liquidity, context, participation against');
  assert.deepStrictEqual([six.status, six.votes, six.counts], ['partial', onlyOwn, null], 'six names grouped against the totals: no grouped vote, no count');
  const partly = C.parseConfluenceLine('5 Confluence: for 3, against 1, neutral 2: structure for, location for; trigger, participation against');
  assert.deepStrictEqual([partly.status, partly.votes.structure, partly.votes.trigger, partly.votes.participation, partly.counts], ['partial', 'for', 'unknown', 'against', null], 'stated votes kept, the grouped name dropped');
  const agrees = C.parseConfluenceLine('5 Confluence: for 4, against 0, neutral 2: structure, location, trigger, context for; liquidity, participation neutral');
  assert.deepStrictEqual([agrees.status, agrees.counts], ['read', { for: 4, against: 0, neutral: 2 }]);
  const noTotals = C.parseConfluenceLine('5 Confluence: structure, location, trigger, context for; liquidity, participation neutral');
  assert.deepStrictEqual([noTotals.status, noTotals.counts], ['read', { for: 4, against: 0, neutral: 2 }], 'no totals to check against: the grouping stands');
  // Stated votes still win over totals that disagree.
  const stated = C.parseConfluenceLine(FULL.replace('for 4, against 1, neutral 1', 'for 6, against 0, neutral 0'));
  assert.deepStrictEqual([stated.status, stated.totalsMatch, stated.counts], ['read', false, { for: 4, against: 1, neutral: 1 }]);
});

// Fix round 4 (review H1-H3).
test('grouped votes never guess: stated totals that are not the grouping\'s tally drop it, valid totals or not', () => {
  const r = C.parseConfluenceLine('5 Confluence: for 3, against 3, neutral 3: structure, location, trigger, liquidity, context, participation against');
  assert.deepStrictEqual([r.status, r.totalsValid, r.grouping, r.counts], ['partial', false, 'dropped', null]);
  assert.deepStrictEqual(r.votes, { structure: 'unknown', location: 'unknown', liquidity: 'unknown', trigger: 'unknown', participation: 'against', context: 'unknown' });
  const off = C.parseConfluenceLine('5 Confluence: for 9, against 0, neutral 0: structure, location, trigger, context for; liquidity, participation neutral');
  assert.deepStrictEqual([off.status, off.grouping, off.counts, off.votes.context, off.votes.participation, off.votes.location], ['partial', 'dropped', null, 'for', 'neutral', 'unknown'], 'invalid totals never let a grouping stand');
});

test('grouped votes never guess: a bracket is the item\'s vote only as exactly the vote word, or the vote word then ":"', () => {
  const v = (rest, cat = 'structure') => { const r = C.parseConfluenceLine(`5 Confluence: for 1, against 0, neutral 0: ${rest}`); return r.votes ? r.votes[cat] : 'unknown'; };
  assert.strictEqual(v('structure (against)'), 'against');
  assert.strictEqual(v('structure ( Neutral : the pullback )'), 'neutral');
  assert.strictEqual(v('structure (for now)'), 'unknown');
  assert.strictEqual(v('structure (for now), location, trigger, context for'), 'unknown', 'never the group\'s either');
  assert.strictEqual(v('structure (neutral the pullback)'), 'unknown', 'a vote word then prose, no colon: unknown');
  assert.deepStrictEqual(C.parseConfluenceLine('5 Confluence: for 1, against 0, neutral 0: structure (for now)').listed, ['structure (?)']);
});

test('grouped votes never guess: a category voted per item and inside a dropped group keeps its own vote', () => {
  const r = C.parseConfluenceLine('5 Confluence: for 3, against 1, neutral 2: structure for; structure, location, trigger against');
  assert.deepStrictEqual([r.grouping, r.counts], ['dropped', null]);
  assert.deepStrictEqual([r.votes.structure, r.votes.location, r.votes.trigger], ['for', 'unknown', 'against']);
});

test('side: only step 4\'s numbered label, the side its first word before a delimiter; prose "Setup:" gives none', () => {
  assert.strictEqual(C.parseConfluenceLine(`Setup: long is invalid, I will go short\n${FULL}`).side, null);
  assert.strictEqual(C.parseConfluenceLine(`3 Setup: long\n${FULL}`).side, null, 'another step\'s number');
  assert.strictEqual(C.parseConfluenceLine(`4 Setup: longer wait\n${FULL}`).side, null);
  assert.strictEqual(C.parseConfluenceLine(`4 Setup: long-ish\n${FULL}`).side, null);
  assert.strictEqual(C.parseConfluenceLine(`4 Setup: 15m rejection long\n${FULL}`).side, null);
  assert.strictEqual(C.parseConfluenceLine(`4 Setup: long\n${FULL}`).side, 'long');
  assert.strictEqual(C.parseConfluenceLine(`4. Setup: short; a 3m BOS down\n${FULL}`).side, 'short');
});

test('side: read from the PLAN\'s Setup line above the read Confluence line (none, below, or another draft\'s: no side)', () => {
  assert.strictEqual(C.parseConfluenceLine(`4 Setup: long, 15m rejected prior vah up\n${FULL}`).side, 'long');
  assert.strictEqual(C.parseConfluenceLine(`- **4 Setup:** Short, a 3m BOS down\n${FULL}`).side, 'short');
  assert.strictEqual(C.parseConfluenceLine(`4 Setup: none\n${FULL}`).side, null);
  assert.strictEqual(C.parseConfluenceLine(`${FULL}\n4 Setup: long`).side, null, 'a Setup line below it is another plan\'s');
  assert.strictEqual(C.parseConfluenceLine(`4 Setup: long\n${FULL}\n4 Setup: none\n${FULL}`).side, null, 'the draft\'s side never carries over');
  assert.strictEqual(C.parseConfluenceLine(`4 Setup: long\n${FULL}\n${FULL}`).side, null, 'a Setup line above an earlier Confluence line is the draft\'s');
  assert.strictEqual(C.parseConfluenceLine(FULL).side, null);
});

test('cycleConfluenceRead: one symbol is the line\'s; several, the one the Setup or Confluence line names, else unknown with why', () => {
  const two = { symbols: [{ symbol: 'MNQ', bar: { t: T0 } }, { symbol: 'MES', bar: { t: T0 } }] };
  const none = C.cycleConfluenceRead({ text: FULL, context: two });
  assert.deepStrictEqual([none.status, none.symbol, none.counts, none.votes, none.parsed], ['unknown', null, null, null, 'read']);
  assert.match(none.why, /symbol/);
  const named = C.cycleConfluenceRead({ text: `4 Setup: short MES, a 3m BOS down\n${FULL}`, context: two });
  assert.deepStrictEqual([named.status, named.symbol, named.side, named.bar], ['read', 'MES', 'short', T0]);
  assert.strictEqual(C.cycleConfluenceRead({ text: `4 Setup: long MNQ and MES\n${FULL}`, context: two }).symbol, null, 'two named: none');
  assert.strictEqual(C.cycleConfluenceRead({ text: `4 Setup: long MNQX\n${FULL}`, context: two }).symbol, null, 'a whole word only');
  const one = C.cycleConfluenceRead({ text: FULL, context: { symbols: [two.symbols[0]] } });
  assert.deepStrictEqual([one.status, one.symbol], ['read', 'MNQ']);
  assert.strictEqual(C.cycleConfluenceRead({ text: FULL, context: {} }).status, 'unknown');
});

test('experience log: no symbol attaches nowhere (never every root); a stated side, only its record; else the latest, marked so', () => {
  const { fromLifecycleRecord } = require('../../scripts/lib/learning/lifecycle-record');
  const read = { ...C.parseConfluenceLine(FULL), symbol: 'MNQ', side: null };
  const roots = ['MNQ', 'MES'].map(root => fromLifecycleRecord(record({ at: T0, root }), { runId: 'run1' }));
  const twoRoots = E.buildDecisions({ cycles: [{ at: T0, roots: ['MNQ', 'MES'], confluenceRead: { ...read, symbol: null } }], records: roots, runId: 'run1' });
  assert.ok(twoRoots.length === 2 && twoRoots.every(d => !d.confluence), 'no symbol: no line');
  const sides = ['long', 'short'].map(side => fromLifecycleRecord(record({ at: T0, side }), { runId: 'run1' }));
  const build = (c, recs = sides) => E.buildDecisions({ cycles: [{ at: T0, roots: ['MNQ'], confluenceRead: c }], records: recs, runId: 'run1' }).filter(d => d.confluence).map(d => [d.side, d.confluence.matchedBy]);
  assert.deepStrictEqual(build({ ...read, side: 'long' }), [['long', 'side']]);
  assert.deepStrictEqual(build({ ...read, side: 'short' }), [['short', 'side']]);
  assert.deepStrictEqual(build(read), [['short', 'latest']], 'no side stated: the latest ok record, marked');
  assert.deepStrictEqual(build({ ...read, side: 'short' }, [sides[0]]), [], 'a stated side with no record of it: no line');
});

// Totals with bracketed reasons (the form the head trader writes): read through the brackets, nested or cut; votes from
// the brackets only when every one names its categories plainly and all six add to the totals; never guessed.
const P = rest => C.parseConfluenceLine(`5 Confluence: ${rest}`);
const SIX = { structure: 'for', location: 'for', liquidity: 'neutral', trigger: 'for', participation: 'neutral', context: 'for' };
const sumOfCounts = c => c.for + c.against + c.neutral;

test('bracketed totals: the five real shapes read their totals (a missing neutral stays incomplete, never filled)', () => {
  const s1 = P('for 2 (3m CHoCH down displaced, below VWAP), against 2 (session value inside, 1h bullish engulfing), neutral 2.');
  assert.deepStrictEqual([s1.status, s1.totals, s1.counts, s1.votes, s1.totalsValid], ['totals', { for: 2, against: 2, neutral: 2 }, { for: 2, against: 2, neutral: 2 }, null, true]);
  const s2 = P('for 3 (structure: 15m bearish engulfing and 1h down; participation: 15m 5.91x), against 2 (1h CHoCH up 18100.75; …), neutral 1 (location, …');
  assert.deepStrictEqual([s2.status, s2.counts, s2.votes, s2.reasons], ['totals', { for: 3, against: 2, neutral: 1 }, null, 'not read'], 'two categories named for three: totals only');
  const s3 = P('for 1 (liquidity: 15m low swept and reclaimed), against 3 (location below rth VWAP; trigger conflicting; …), neutral 2 (…');
  assert.deepStrictEqual([s3.status, s3.counts, s3.votes], ['totals', { for: 1, against: 3, neutral: 2 }, null]);
  const s4 = P('for 3 (structure, trigger, context), against 2 (location late 5.05 ATR past VWAP, day high 0.02R ahead), neutral 1 (participation).');
  assert.deepStrictEqual([s4.status, s4.counts, s4.votes], ['totals', { for: 3, against: 2, neutral: 1 }, null], 'against names one category for two: totals only, liquidity never inferred');
  const s5 = P('for 1 (15m FVG-low rejection), against 2 (below RTH VWAP, …); side not open');
  assert.deepStrictEqual([s5.status, s5.totals, s5.counts, s5.votes], ['unknown', null, null, null]);
  assert.match(s5.why, /neutral/, 'why: the totals are incomplete');
});

test('bracketed totals: votes when every bracket names its categories plainly (bare or "category:") and all six add to the totals', () => {
  const labelled = P('for 5 (structure: 1h down, 15m CHoCH down; location: below VWAP and session value; trigger: 15m displacement; participation: 3.54x vol; context: VWAP, value), against 0, neutral 1 (liquidity: untaken overnight low below, prior close above).');
  assert.deepStrictEqual([labelled.status, labelled.totalsMatch, labelled.reasons], ['read', true, 'read']);
  assert.deepStrictEqual(labelled.votes, { structure: 'for', location: 'for', liquidity: 'neutral', trigger: 'for', participation: 'for', context: 'for' });
  const bare = P('for 0, against 3 (structure, location, context), neutral 3 (trigger, liquidity, participation):');
  assert.deepStrictEqual([bare.status, bare.counts], ['read', { for: 0, against: 3, neutral: 3 }]);
  assert.deepStrictEqual(bare.votes, { structure: 'against', location: 'against', liquidity: 'neutral', trigger: 'neutral', participation: 'neutral', context: 'against' });
  const md = P('**for 4 (Structure, `location`, trigger, context); against 0; neutral 2 (liquidity, participation.)**');
  assert.deepStrictEqual([md.status, md.votes], ['read', SIX], 'case, marks, ";" between the counts and a trailing dot aside');
});

test('bracketed totals: nested brackets, and semicolons or colons inside them, are the reason\'s own', () => {
  const n = P('for 2 (3m CHoCH down (displaced; 2.1x (vol))), against 2 (x: y; z), neutral 2 (a (b, c)).');
  assert.deepStrictEqual([n.status, n.counts], ['totals', { for: 2, against: 2, neutral: 2 }]);
  const v = P('for 4 (structure: 15m BOS (displaced; holding), 3m BOS; location: below VWAP (and value); trigger; context: day move (down: 2 ATR)), against 0, neutral 2 (liquidity, participation)');
  assert.deepStrictEqual([v.status, v.votes], ['read', SIX], 'a nested bracket inside a labelled reason');
  const inner = P('for 4 (structure, location (liquidity), trigger, context), against 0, neutral 2 (participation, liquidity)');
  assert.deepStrictEqual([inner.status, inner.votes], ['totals', null], 'a category with a bracket is no bare name');
});

test('bracketed totals: a cut bracket ("…", never closed) reads its count but never a vote, and hides what follows it', () => {
  const cut = P('for 4 (structure, location, trigger, context), against 0, neutral 2 (liquidity, participation');
  assert.deepStrictEqual([cut.status, cut.counts, cut.votes], ['totals', { for: 4, against: 0, neutral: 2 }, null], 'the cut bracket names no vote');
  const early = P('for 3 (structure: 1h down; against 2 (x), neutral 1');
  assert.deepStrictEqual([early.status, early.totals], ['unknown', null], 'the rest of the line is inside the cut bracket');
  const tail = P('for 4, against 1, neutral 1: structure for, location (waiting, trigger for');
  assert.strictEqual(tail.votes.trigger, 'unknown', 'a vote inside a cut bracket in the tail is never read');
  assert.strictEqual(tail.votes.structure, 'for');
  const nestedTail = P('for 4, against 1, neutral 1: structure (a (b), trigger for, c) for, location for');
  assert.deepStrictEqual([nestedTail.votes.trigger, nestedTail.votes.structure, nestedTail.votes.location], ['unknown', 'unknown', 'for'], 'nor inside a nested one');
  assert.deepStrictEqual(P('for 4, against 1, neutral 1: structure for, location (waiting').listed, ['location (?)'], 'a cut remark marks its item unknown');
  const groupedNested = P('for 4, against 0, neutral 2: structure (a (for now)), location, trigger, context for; liquidity, participation neutral');
  assert.deepStrictEqual([groupedNested.votes.structure, groupedNested.counts], ['unknown', null], 'a vote word in a nested remark: no bare name, never the group\'s vote');
});

test('bracketed totals: totals that do not add to six give no count and no votes', () => {
  const r = P('for 4 (structure, location, trigger, context), against 3 (liquidity, participation, x), neutral 2 (y)');
  assert.deepStrictEqual([r.status, r.totalsValid, r.counts, r.votes], ['totals', false, null, null]);
  const seven = P('for 4 (structure, location, trigger, context), against 2 (liquidity, participation), neutral 1 (context)');
  assert.deepStrictEqual([seven.status, seven.totalsValid, seven.counts, seven.votes], ['totals', false, null, null]);
  // Seven names for seven, six of them categories: a stray name or label never stands in for a vote.
  for (const l of [
    'for 5 (structure, location, trigger, context, flow), against 0, neutral 2 (liquidity, participation)',
    'for 5 (trend-momentum: down; structure; location; trigger; context), against 0, neutral 2 (liquidity, participation)',
    'for 4 (structure, location, trigger, context), against 0, neutral 1 (liquidity)',
  ]) {
    const x = P(l);
    assert.deepStrictEqual([x.status, x.totalsValid, x.counts, x.votes], ['totals', false, null, null], l);
  }
});

test('bracketed totals: prose brackets are no votes; vote words or a count inside a bracket are never read as totals', () => {
  const prose = P('for 2 (waiting for the 15m; against the trend), against 2 (for now), neutral 2 (neutral flow)');
  assert.deepStrictEqual([prose.status, prose.counts, prose.votes], ['totals', { for: 2, against: 2, neutral: 2 }, null]);
  const inside = P('for 1 (x), against 2 (a; for 3, against 2, neutral 1), neutral 3');
  assert.deepStrictEqual(inside.totals, { for: 1, against: 2, neutral: 3 });
  const only = P('for 1 (x; for 3, against 2, neutral 1)');
  assert.deepStrictEqual([only.status, only.totals], ['unknown', null], 'totals inside a bracket only: none');
  const listed = P('for 2 (a), against 2 (b), neutral 2 (c): structure, level');
  assert.deepStrictEqual(listed.listed, ['structure', 'level'], 'the tail after the brackets is read as before');
});

test('bracketed totals: an unclear bracket gives totals only (two-way, short, a stray name, a second label, a duplicate, prose after a name, a zero with a bracket)', () => {
  const cases = [
    'for 4 (structure: 15m down; location: below VWAP; trigger; participation), against 2 (structure: 1h CHoCH up; context: OTE), neutral 0',
    'for 3 (structure, trigger), against 2 (location, liquidity), neutral 1 (participation)',
    'for 4 (structure, location, trigger, flow), against 0, neutral 2 (liquidity, participation)',
    'for 4 (structure: 1h up, location; trigger; context), against 0, neutral 2 (liquidity, participation)',
    'for 4 (structure: 1h up, location: above VWAP; trigger; context), against 0, neutral 2 (liquidity, participation)',
    'for 4 (structure, structure, trigger, context), against 0, neutral 2 (liquidity, participation)',
    'for 4 (structure, location, trigger, context), against 0, neutral 2 (liquidity, participation, normal)',
    'for 4 (structure 1h up, location, trigger, context), against 0, neutral 2 (liquidity, participation)',
    'for 4 (structure, location, trigger, context), against 0 (none), neutral 2 (liquidity, participation)',
    'for 4 (structure, location, trigger, context), against 0, neutral 2',
    'for 4 (trend-momentum: down; location; trigger; context), against 0, neutral 2 (liquidity, participation)',
    // A labelled reason naming another category, bare or labelled, where the rest would add up without it.
    'for 3 (structure: 1h up, location; trigger; context), against 1 (location), neutral 2 (liquidity, participation)',
    'for 3 (structure: 1h up, location: above VWAP; trigger; context), against 1 (location), neutral 2 (liquidity, participation)',
  ];
  for (const c of cases) {
    const r = P(c);
    assert.deepStrictEqual([r.status, r.votes, r.counts && sumOfCounts(r.counts)], ['totals', null, 6], c);
    assert.strictEqual(r.reasons, 'not read', c);
  }
});

test('bracketed totals: two counts in one line (a side each) are unknown, never one of them', () => {
  const r = P('for 2 (a), against 2 (b), neutral 2 (c). For long: for 1 (d), against 3 (e), neutral 2 (f)');
  assert.deepStrictEqual([r.status, r.totals, r.counts, r.votes], ['unknown', null, null, null]);
  assert.match(r.why, /two counts/);
  const plain = P('for 4, against 1, neutral 1; short for 1, against 4, neutral 1');
  assert.strictEqual(plain.status, 'unknown');
});

test('bracketed totals: a tail after the counts leaves the brackets unread; its stated votes read as before', () => {
  const agree = P('for 4 (structure, location, trigger, context), against 0, neutral 2 (liquidity, participation): structure for');
  assert.deepStrictEqual([agree.status, agree.votes.structure, agree.votes.location, agree.reasons], ['partial', 'for', 'unknown', 'not read']);
  const clash = P('for 4 (structure, location, trigger, context), against 0, neutral 2 (liquidity, participation): structure against');
  assert.deepStrictEqual([clash.status, clash.votes.structure, clash.votes.location, clash.reasons], ['partial', 'against', 'unknown', 'not read']);
  const grouped = P('for 4 (x), against 0, neutral 2 (y): structure, location, trigger, context for; liquidity, participation neutral');
  assert.deepStrictEqual([grouped.status, grouped.votes, grouped.grouping], ['read', SIX, 'kept'], 'the grouped form after bracketed totals');
  const before = P('note (15m rejection): for 4 (structure, location, trigger, context), against 0, neutral 2 (liquidity, participation)');
  assert.deepStrictEqual([before.status, before.votes, before.reasons, before.counts], ['totals', null, 'not read', { for: 4, against: 0, neutral: 2 }], 'words before the counts: totals only');
  const marks = P('- **for 4 (structure, location, trigger, context), against 0, neutral 2 (liquidity, participation).** ');
  assert.deepStrictEqual([marks.status, marks.votes], ['read', SIX], 'only marks and punctuation around the counts');
});

test('bracketed totals: the hole mark in the input is never a bracket', () => {
  const r = P(`for 6${C.HOLE}, against 0, neutral 0 (structure, location, liquidity, trigger, participation, context)`);
  assert.deepStrictEqual([r.status, r.votes], ['totals', null]);
});

test('skeleton: brackets by depth, nested kept whole, a cut one to the end, a stray close kept as text', () => {
  const H = C.HOLE;
  assert.deepStrictEqual(C.skeleton('a (b (c)) d (e'), { top: `a ${H} d ${H}`, groups: [{ text: 'b (c)', closed: true }, { text: 'e', closed: false }] });
  assert.deepStrictEqual(C.skeleton(') x'), { top: ') x', groups: [] });
  assert.deepStrictEqual(C.skeleton(') (a) b'), { top: `) ${H} b`, groups: [{ text: 'a', closed: true }] }, 'a stray close opens nothing');
  assert.deepStrictEqual(C.skeleton(`a${H}b(c)`), { top: `ab${H}`, groups: [{ text: 'c', closed: true }] }, 'a hole mark in the input is dropped');
});

test('bounds: the bracket walk is linear (200k+ characters), and a 2000-character line of brackets reads fast', () => {
  for (const s of ['('.repeat(300000), ')'.repeat(300000), '()'.repeat(150000), '(a, '.repeat(75000), `(${'structure, '.repeat(30000)})`]) {
    const { ms: t } = ms(() => C.skeleton(s));
    assert.ok(t < 300, `skeleton ${s.slice(0, 6)}… ${s.length}: ${t} ms`);
  }
  const lines = [
    `for 1 ${'('.repeat(1990)}`, `for 1 ${'() '.repeat(660)}`, 'for 1 () against 1 () '.repeat(90), 'for 1 (), '.repeat(198),
    `for 4 (${'structure: (x; y), '.repeat(100)}), against 0, neutral 2 (${'liquidity, '.repeat(60)})`, 'for 1 against 1 '.repeat(120),
    `for${' '.repeat(1990)}1`, `for 1 (${' '.repeat(1990)}`, `for 1 ${C.HOLE.repeat(1990)}`, `for 1 (a) ${' '.repeat(1980)}against`,
    `for 3 (a), against 1 (b), neutral 2 ${'1'.repeat(1960)}x`, '1 '.repeat(990), `for 3 (structure, location, trigger), against 1 (liquidity), neutral 2 (participation, context) ${'for '.repeat(450)}`, `for 3 (structure, location, trigger), against 1 (liquidity), neutral 2 (participation, context) ${'long '.repeat(350)}`,
    `for 3 (structure, location, trigger), against 1 (liquidity), neutral 2 (participation, context) ${'1 '.repeat(900)}`, `for 3 (structure, location, trigger), against 1 (liquidity), neutral 2 (participation, context) for${' '.repeat(1800)}1x`, `for 3 (structure, location, trigger), against 1 (liquidity), neutral 2 (participation, context) ${'for 1 x '.repeat(220)}`,
  ];
  for (const l of lines) {
    const { r, ms: t } = ms(() => P(l));
    assert.ok(t < 200, `${l.slice(0, 20)}…: ${t} ms`);
    assert.ok(r.line === null || r.line.length <= 200);
  }
  const { ms: many } = ms(() => C.parseConfluenceLine(Array(5000).fill(`5 Confluence: for 4 (${'structure, '.repeat(170)}), against 0, neutral 2 (x`).join('\n')));
  assert.ok(many < 3000, `5000 long bracketed lines: ${many} ms`);
});

// Review round 1 (M1-M3, L4, L5): every case a vote the line contradicts, or a record of another shape.
const B6 = 'for 3 (structure, location, trigger), against 1 (liquidity), neutral 2 (participation, context)';
const V6 = { structure: 'for', location: 'for', liquidity: 'against', trigger: 'for', participation: 'neutral', context: 'neutral' };

test('review M1: a tail after the counts (a bare name, an unclear remark, a dropped grouping, prose) leaves the brackets unread; never a read without a count', () => {
  const dropped = P(`${B6}: location, liquidity against`);
  assert.deepStrictEqual([dropped.grouping, dropped.reasons, dropped.votes.location, dropped.votes.liquidity], ['dropped', 'not read', 'unknown', 'against']);
  assert.notStrictEqual(dropped.status, 'read');
  const forNow = P(`${B6}: location (for now)`);
  assert.deepStrictEqual([forNow.status, forNow.reasons, forNow.votes], ['totals', 'not read', null]);
  const bareTail = P(`${B6}: structure, level`);
  assert.deepStrictEqual([bareTail.status, bareTail.reasons], ['totals', 'not read']);
  const prose = P(`${B6}. Not decisive; the class decides.`);
  assert.deepStrictEqual([prose.status, prose.votes, prose.reasons, prose.counts], ['totals', null, 'not read', { for: 3, against: 1, neutral: 2 }], 'an allow-list: any prose after the counts, totals only');
  for (const c of [dropped, forNow, bareTail, prose]) assert.ok(c.status !== 'read' || c.counts, 'a read always has a count');
});

test('review M2: a labelled reason holding a vote word or another category is no plain name', () => {
  for (const l of [
    'for 3 (location; trigger; participation), against 1 (liquidity), neutral 2 (structure: for; context)',
    'for 3 (structure: for; location: for; trigger: for), against 1 (liquidity: against), neutral 2 (participation: against; context: for)',
    'for 2 (structure: BOS and location both up; trigger), against 1 (liquidity), neutral 3 (participation, context, location)',
    'for 3 (structure: liquidity sweep; location; trigger), against 1 (participation), neutral 2 (liquidity; context)',
    'for 3 (structure: waiting (for the close); location; trigger), against 1 (participation), neutral 2 (liquidity; context)',
    'for 3 (structure: a (location) retest; location; trigger), against 1 (participation), neutral 2 (liquidity; context)',
    'for 3 (structure: BOS (displaced); location: a retest (of the liquidity sweep); trigger), against 1 (participation), neutral 2 (liquidity; context)',
  ]) {
    const r = P(l);
    assert.deepStrictEqual([r.status, r.votes, r.reasons], ['totals', null, 'not read'], l);
  }
  const ok = P('for 3 (Structure: BOS up; LOCATION: above VWAP; Trigger), against 1 (liquidity: day high close), neutral 2 (participation; context)');
  assert.deepStrictEqual([ok.status, ok.votes], ['read', V6], 'a reason in plain words still reads');
});

test('review M3: another count reads nothing; a side, or any word, outside the counts reads no bracket votes', () => {
  for (const l of [
    `long ${B6}; short 1 for, 4 against, 1 neutral`,
    `for 1, against 4 short; ${B6}`,
    `${B6}; the other side: against 4`,
  ]) {
    const r = P(l);
    assert.deepStrictEqual([r.status, r.totals, r.counts, r.votes], ['unknown', null, null, null], l);
    assert.match(r.why, /two counts/, l);
  }
  const three = { for: 3, against: 1, neutral: 2 };
  const short = C.parseConfluenceLine(`4 Setup: short, a 3m BOS down\n5 Confluence: long ${B6}`);
  assert.deepStrictEqual([short.status, short.counts, short.votes, short.reasons], ['totals', three, null, 'not read'], 'a side before the counts: the totals, never the brackets\' votes');
  const both = C.parseConfluenceLine(`4 Setup: long\n5 Confluence: ${B6}; the short side is weaker`);
  assert.deepStrictEqual([both.status, both.counts, both.votes, both.reasons], ['totals', three, null, 'not read']);
  const same = C.parseConfluenceLine(`4 Setup: long\n5 Confluence: long ${B6}`);
  assert.deepStrictEqual([same.status, same.counts, same.votes, same.reasons], ['totals', three, null, 'not read'], 'even the Setup\'s own side: a word outside the counts');
  const mainRead = C.parseConfluenceLine('4 Setup: long\n5 Confluence: for 1, against 2, neutral 3 for the long; the short is weaker');
  assert.deepStrictEqual([mainRead.status, mainRead.totals, mainRead.counts, mainRead.votes, mainRead.reasons], ['totals', { for: 1, against: 2, neutral: 3 }, { for: 1, against: 2, neutral: 3 }, null, null], 'a plain count main reads is kept as main reads it');
  const stated = C.parseConfluenceLine(`4 Setup: long\n5 Confluence: ${B6}: structure for; the short is weaker`);
  assert.deepStrictEqual([stated.status, stated.votes.structure, stated.votes.location, stated.reasons], ['partial', 'for', 'unknown', 'not read'], 'a vote stated in the tail stays; the brackets\' are not read');
  const inBracket = C.parseConfluenceLine(`4 Setup: long\n5 Confluence: ${B6} (the other side: for 1, against 4)`);
  assert.deepStrictEqual([inBracket.status, inBracket.votes], ['unknown', null], 'a count in a remark after the counts');
  assert.match(inBracket.why, /two counts/);
  const sideInRemark = C.parseConfluenceLine(`4 Setup: long\n5 Confluence: (the short is weaker) ${B6}`);
  assert.deepStrictEqual([sideInRemark.status, sideInRemark.votes, sideInRemark.reasons], ['totals', null, 'not read'], 'a remark before the counts');
  const ownReason = C.parseConfluenceLine(`4 Setup: long\n5 Confluence: ${B6}`);
  assert.deepStrictEqual([ownReason.status, ownReason.votes], ['read', V6]);
  const sideInOwn = C.parseConfluenceLine('4 Setup: long\n5 Confluence: for 1 (VWAP side, short), against 3 (a), neutral 2');
  assert.deepStrictEqual([sideInOwn.status, sideInOwn.totals], ['totals', { for: 1, against: 3, neutral: 2 }], 'a side word inside a count\'s own reason is that reason\'s');
});

// Review round 2: bracket votes by an allow-list (the counts alone), the second-count guard no stricter than main.
test('review round 2: other counts in any form, or a category word anywhere in the tail, read no bracket votes', () => {
  for (const tail of [
    '; short for=1, against=4, neutral=1', '; other side for=1, against=4, neutral=1', '; other side: for (1), against (4), neutral (1)',
    '; other side: for one, against four, neutral one', '; other side 1/4/1', '; the other side scores for - 1, against - 4',
    '; reversed: for: 1, against: 4, neutral: 1', '; the other: For１, against４',
    ': though structure against on 15m', '. But 15m structure is against', ': the location is unclear',
  ]) {
    const r = P(`${B6}${tail}`);
    assert.strictEqual(r.votes, null, tail);
    assert.notStrictEqual(r.reasons, 'read', tail);
  }
  assert.strictEqual(P(`${B6}; other for:1,`).status, 'unknown', '"for:1" is a count');
  const grammar = P(`${B6}; other side for=1, against=4, neutral=1`);
  assert.deepStrictEqual([grammar.status, grammar.why], ['unknown', 'two counts in the line: neither read'], 'a second count in the totals\' own grammar');
  const colon = P('for 3, against 1, neutral 2; reversed: for: 1, against: 4, neutral: 1');
  assert.strictEqual(colon.status, 'unknown', 'main\'s own form too, with ":"');
});

test('review round 2: a vote word by a number that is no count (a time, bars, a price, a stop) keeps main\'s totals', () => {
  const main = { for: 3, against: 1, neutral: 2 };
  for (const tail of [': wait for 10:30 open', ': closed at 10:09 against the trend', ': held for 5 bars', ': price 19000 against resistance', ': stop 2 against entry', ': 1h for, 0.5R target, 18592.25 against']) {
    const plain = P(`for 3, against 1, neutral 2${tail}`);
    assert.deepStrictEqual([plain.status, plain.totals, plain.counts], ['totals', main, main], tail);
    const bracketed = P(`${B6}${tail}`);
    assert.deepStrictEqual([bracketed.status, bracketed.totals, bracketed.votes, bracketed.reasons], ['totals', main, null, 'not read'], `bracketed${tail}`);
  }
  for (const tail of [': closed 10:09 against, then up', ': 1.5 against, then 1h for,']) assert.deepStrictEqual(P(`${B6}${tail}`).totals, main, `no count${tail}`);
  const plainOther = P('for 3, against 1, neutral 2; short 1 for, 4 against');
  assert.deepStrictEqual([plainOther.status, plainOther.totals], ['totals', main], 'main\'s own form keeps its totals against any other count but a complete one');
  assert.strictEqual(P('for 3, against 1, neutral 2; for 1 (d), against 4 (e), neutral 1 (f)').status, 'unknown', 'a complete second count with its brackets');
  const remarkAfter = P('(a) for 4, against 1, neutral 1: structure (against)');
  assert.strictEqual(remarkAfter.votes.structure, 'against', 'a bracket before the counts shifts no tail remark');
  for (const tail of ['; short 1 for', '; short against 4;', '; for 1 against 4', '; 2 neutral 3', '; for 1 (x)']) {
    assert.strictEqual(P(`${B6}${tail}`).status, 'unknown', `a count${tail}`);
  }
});

test('review L4: an empty segment or bracket is skipped (a trailing ";", "()" for a zero)', () => {
  const r = P('for 3 (structure; location; trigger;), against 1 (liquidity;), neutral 2 (participation, context); ');
  assert.deepStrictEqual([r.status, r.votes], ['read', V6]);
  const zero = P('for 4 (structure, location, trigger, context), against 0 (), neutral 2 (liquidity, participation)');
  assert.deepStrictEqual([zero.status, zero.votes], ['read', SIX]);
});

test('review L5: every unknown record has the same keys as a read one (reasons and grouping too)', () => {
  const keys = r => Object.keys(r).filter(k => k !== 'why').sort();
  const read = P(B6);
  for (const t of ['', '5 Confluence: strong', `5 Confluence: ${B6}; short for 1, against 4, neutral 1`]) assert.deepStrictEqual(keys(C.parseConfluenceLine(t)), keys(read), t);
  const thrown = C.cycleConfluenceRead({ text: { toString() { throw new Error('boom'); } } });
  assert.deepStrictEqual([thrown.status, thrown.reasons, thrown.grouping, thrown.votes, thrown.counts], ['unknown', null, null, null, null]);
});

test('review round 3 L1: a bracket on neutral alone keeps main\'s totals beside a tail with "for 3" prose', () => {
  for (const rest of ['for 4, against 1, neutral 1 (liquidity): structure held for 3, location for', 'for 4, against 1, neutral 1 (participation): wait for 2, then enter']) {
    const r = P(rest);
    assert.notStrictEqual(r.status, 'unknown', rest);
    assert.deepStrictEqual(r.counts, { for: 4, against: 1, neutral: 1 }, rest);
  }
});

test('review round 3 L2: an "=" second count after bracketed counts is a second count', () => {
  assert.strictEqual(P(`${B6}; short for=1, against=4`).status, 'unknown');
});

test('review round 3 L3: after bracketed counts, a second count in another form reads nothing', () => {
  for (const tail of ['; short for (1), against (4), neutral (1)', '; short 1/4/1', '; short for one, against four', '; short for - 1, against - 4', '; short for 1. against 4.', '; short for １, against ４']) {
    const r = P(`${B6}${tail}`);
    assert.deepStrictEqual([r.status, r.counts], ['unknown', null], tail);
  }
  assert.deepStrictEqual(P(`${B6}; wait for 10:30, price 19000 against resistance, held for 5 bars`).counts, { for: 3, against: 1, neutral: 2 }, 'times and prices are no count');
});
