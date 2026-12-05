'use strict';

// The playbook strategy reads what is happening now, never a forecast (the owner's rule: present tense, no
// prediction). This test fails when strategies/level_flow/STRATEGY.md (frontmatter comments included) uses forecast
// wording: will, going to, expect, likely, odds, chance, probability, predict, forecast, anticipate. Each pattern carries
// samples it must catch and plain words it must leave alone, so a pattern that stops matching fails here too.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const FILE = path.resolve(__dirname, '..', '..', 'strategies', 'level_flow', 'STRATEGY.md');

const FORECAST = [
  { re: /\bwill\b/i, hits: ['price will reach it', 'Will hold'], misses: ['willing', 'goodwill'] },
  { re: /\bgoing\s+to\b/i, hits: ['it is going to break', 'Going  to'], misses: ['ongoing to', 'going down'] },
  { re: /\bexpect\w*/i, hits: ['expect a bounce', 'what to expect', 'the expected move', 'expectation'], misses: ['unexpectedly'] },
  { re: /\b(?:un)?likel(?:y|ihood)\b/i, hits: ['likely to hold', 'unlikely', 'the likelihood'], misses: ['alike'] },
  { re: /\bodds\b/i, hits: ['the odds favour'], misses: ['oddsmaker'] },
  { re: /\bchances?\b/i, hits: ['a chance of 2R', 'chances are'], misses: ['chancellor'] },
  { re: /\bprobab\w*/i, hits: ['probability of the target', 'probably', 'probable'], misses: ['improbable'] },
  { re: /\bpredict\w*/i, hits: ['predicts the turn', 'prediction'], misses: ['unpredictable'] },
  { re: /\bforecast\w*/i, hits: ['a forecast', 'forecasting'], misses: ['before', 'fore'] },
  { re: /\banticipat\w*/i, hits: ['anticipate the break', 'anticipation'], misses: ['participation'] },
];

test('the forecast patterns catch their samples and leave plain words alone', () => {
  for (const { re, hits, misses } of FORECAST) {
    for (const h of hits) assert.ok(re.test(h), `${re} catches "${h}"`);
    for (const m of misses) assert.ok(!re.test(m), `${re} leaves "${m}"`);
  }
});

test('strategies/level_flow/STRATEGY.md uses no forecast wording (present tense: what the bars show now)', () => {
  const lines = fs.readFileSync(FILE, 'utf8').split('\n');
  const hits = [];
  lines.forEach((line, i) => {
    for (const { re } of FORECAST) {
      const m = line.match(re);
      if (m) hits.push(`level_flow/STRATEGY.md:${i + 1}: "${m[0]}"`);
    }
  });
  assert.deepStrictEqual(hits, []);
});

test('flow-reading (the one home of flow facts) carves out the cited setup a level event triggers: flow may confirm it, and flow against it is that setup not confirmed, never a veto of another', () => {
  const skill = fs.readFileSync(path.resolve(__dirname, '..', '..', 'skills', 'flow-reading', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(skill, /A cited setup that a level event triggers may require flow to confirm it; flow against it then means that setup is not confirmed, never a veto of another setup\./);
});
