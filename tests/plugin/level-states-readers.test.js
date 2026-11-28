'use strict';

// The level states are a read, never a gate, a size or an exit: only the briefing requires level-states.js, and no gate, hook,
// gateway, compose, entry, sizing, exit or decision code reads the briefing's `levelStates`.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { codeOnly } = require('./tunable-scan');

const ROOT = path.join(__dirname, '..', '..');
const HOMES = ['scripts/lib/trading/level-states.js'];
const REQUIRERS = ['scripts/lib/trading/briefing.js'];
const files = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(e => {
  const rel = path.posix.join(dir, e.name);
  return e.isDirectory() ? files(rel) : /\.(c?js|mjs)$/.test(e.name) ? [rel] : [];
});
const ALL = [...files('scripts'), ...files('hooks')];
const text = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const REQUIRE = /require\([^)]*\/level-states['"]\)/;
const READ = /\blevelStates\b|\blevelStateLine\b|\blevelStatesOf\b/;

test('only the briefing requires level-states.js', () => {
  assert.deepStrictEqual(ALL.filter(f => REQUIRE.test(text(f))).sort(), REQUIRERS);
});

test('no other script or hook names the level states', () => {
  // tunables.js names the config's `levelStates` section (its schema and built-in values), nothing more.
  const allowed = new Set([...HOMES, ...REQUIRERS, 'scripts/lib/tunables.js']);
  assert.deepStrictEqual(ALL.filter(f => !allowed.has(f) && READ.test(codeOnly(text(f)))), []);
});

test('the decision paths are not among the readers, and the scan would catch a reader', () => {
  const decides = /(^hooks\/|^scripts\/hooks\/|gate|gateway|compose|entry-rule|order-plan|decision|verdict|phase2|autotrader|runner|skills-loaded|lifecycle|sizing|exit)/;
  for (const f of REQUIRERS) assert.doesNotMatch(f, decides, f);
  assert.ok(ALL.some(f => /order-gate/.test(f)) && ALL.includes('scripts/mcp-gateway.js'));
  assert.ok(READ.test(codeOnly("if (m3.levelStates[0].state === 'swept-accepted') return 'ok';")));
  assert.ok(!READ.test(codeOnly('// the level states are a read')));
});
