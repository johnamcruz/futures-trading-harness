'use strict';

// Every skill a skill names in backticks exists: a backticked kebab-case name in a SKILL.md is a skill folder, an
// agent role, a regime tag, an order-gate check, a cycle result word (NOT_SKILLS below) or a STATE cite name. A skill renamed, split or
// retired can't leave a pointer to nothing.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SKILLS = fs.readdirSync(path.join(ROOT, 'skills')).filter(n => fs.existsSync(path.join(ROOT, 'skills', n, 'SKILL.md')));
const AGENTS = fs.readdirSync(path.join(ROOT, 'agents')).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, ''));
const { TAGS: REGIME_TAGS } = require('../../scripts/lib/trading/regime');
// The STATE line's cite names (trade-session step 3): the record's own fields, never a skill.
const CITE_NAMES = Object.keys(require('../../scripts/lib/trading/state-read').CITES);
// Order-gate checks, the cycle's result words and the briefing's field values a skill names in backticks (never a skill):
// `few-swings` is the swing-structure vote (mtf.js, round 20).
const NOT_SKILLS = ['mtf-trend', 'order-consistency', 'replay-clock', 'retired-lane', 'trigger-fired', 'no-trade', 'few-swings', 'loss-streak-pass', 'loss-streak-stop'];

test('every backticked kebab-case name in a skill is a skill (or a role, a regime tag, a gate check, a result word)', () => {
  const known = new Set([...SKILLS, ...AGENTS, ...REGIME_TAGS, ...NOT_SKILLS, ...CITE_NAMES]);
  const missing = [];
  for (const s of SKILLS) {
    const text = fs.readFileSync(path.join(ROOT, 'skills', s, 'SKILL.md'), 'utf8');
    for (const [, name] of text.matchAll(/`([a-z][a-z0-9]*(?:-[a-z0-9]+)+)`/g)) if (!known.has(name)) missing.push(`skills/${s}: \`${name}\``);
  }
  assert.deepStrictEqual([...new Set(missing)], []);
});
