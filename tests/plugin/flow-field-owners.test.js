'use strict';

// One owner per fact (docs/EXPERT-READS.md, "One owner per fact" and "Read correctness", "All the flow"): every value the
// reference broker servers describe, on their bars (get_server_config barFields) and at a level (levelFields, the Tape
// line), is taught by exactly one skill: its read's heading is in the owner, flow-reading (the one teaching skill:
// docs/ORDER-FLOW.md), and in no other skill, agent or rule. The skills never name a key (the harness names no field):
// each key maps to the heading of the read that teaches it. A key the servers add with no mapping fails (untaught), a
// mapping for a key no server describes fails (stale), and a heading stated twice fails (doubly owned).
// Sources: the level keys are read from the interface's reference table (docs/BROKER-MCP-INTERFACE.md, get_level_flow);
// the bar keys are the reference live server's barFields (pinned below: the interface lets a server choose its own, so
// the harness's docs hold none of them: that half pins the live server's list here and must be updated when it changes).
// Every `*VsNormal` key is taught by the one Against normal read (a new ratio key is covered by it by design).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = t => t.replace(/\s+/g, ' ');
const OWNER = 'skills/flow-reading/SKILL.md';

/** The reference live server's described bar fields (get_server_config barFields), as of 2026-12-15: the sixteen it serves, and
 * the seven its stack-zone change added (the run's zone, its weakest level ratio, the volume against the recent spans). */
const BAR_KEYS = ['flow.delta', 'flow.cvd', 'flow.rthCvd', 'flow.stackedBuy', 'flow.stackedSell', 'flow.poc', 'flow.ofiTrade', 'flow.ofiQuote', 'flow.largeBuy', 'flow.largeSell', 'flow.complete',
  'flow.stackedBuyVolume', 'flow.stackedBuyVsNormal', 'flow.stackedSellVolume', 'flow.stackedSellVsNormal', 'flow.normalMinutes',
  'flow.stackedBuyLow', 'flow.stackedBuyHigh', 'flow.stackedSellLow', 'flow.stackedSellHigh', 'flow.stackedBuyMinRatio', 'flow.stackedSellMinRatio', 'flow.volumeVsRecent'];

/** Each key's teaching heading in the owner. */
const HEADING = {
  'flow.delta': '**Trade delta**', 'flow.cvd': '**Cumulative delta**', 'flow.rthCvd': '**Cumulative delta**',
  'flow.stackedBuy': '**Footprint data**', 'flow.stackedSell': '**Footprint data**', 'flow.poc': '**Footprint data**',
  'flow.ofiTrade': '**Trade OFI**', 'flow.ofiQuote': '**Quote OFI**', 'flow.largeBuy': '**Large buy/sell prints**', 'flow.largeSell': '**Large buy/sell prints**',
  'flow.complete': '**Completeness**',
  'flow.stackedBuyVolume': '**Footprint data**', 'flow.stackedSellVolume': '**Footprint data**', 'flow.normalMinutes': '**Footprint data**',
  'flow.stackedBuyMinRatio': '**Footprint data**', 'flow.stackedSellMinRatio': '**Footprint data**',
  'flow.stackedBuyLow': '**The stack zone**', 'flow.stackedBuyHigh': '**The stack zone**', 'flow.stackedSellLow': '**The stack zone**', 'flow.stackedSellHigh': '**The stack zone**',
  'flow.volumeVsRecent': '**Volume vs recent**',
  approach: '**Progress past it from the side it came', progressTicks: '**Progress past it from the side it came', highTicks: '**Progress past it from the side it came', lowTicks: '**Progress past it from the side it came',
  atBuy: '**Traded at and near the level, by side**', atSell: '**Traded at and near the level, by side**', nearBuy: '**Traded at and near the level, by side**', nearSell: '**Traded at and near the level, by side**',
  restingBid: '**Resting size, added, pulled, refilled**', restingAsk: '**Resting size, added, pulled, refilled**', bidAdded: '**Resting size, added, pulled, refilled**', askAdded: '**Resting size, added, pulled, refilled**',
  bidPulled: '**Resting size, added, pulled, refilled**', askPulled: '**Resting size, added, pulled, refilled**', bidRefilled: '**Resting size, added, pulled, refilled**', askRefilled: '**Resting size, added, pulled, refilled**',
  largestPrint: '**The largest print**', largestPrintPrice: '**The largest print**', largestPrintSide: '**The largest print**',
  delta30s: '**The last 30 and 60 seconds\' net**', delta60s: '**The last 30 and 60 seconds\' net**',
};
const isRatio = k => /VsNormal$/.test(k);
const headingOf = k => (isRatio(k) ? '**Against normal**' : HEADING[k]);

/** The level keys of the interface's reference table (get_level_flow, "What the reference servers serve"). */
function levelKeys(doc) {
  const at = doc.indexOf('**What the reference servers serve**');
  const end = doc.indexOf('`normal` holds the baselines', at);
  assert.ok(at > 0 && end > at, 'the reference table is in the interface');
  const keys = [];
  for (const line of doc.slice(at, end).split('\n')) {
    const m = /^\| ((?:`[A-Za-z0-9]+`(?:, )?)+) \|/.exec(line);
    if (m) keys.push(...m[1].match(/`([A-Za-z0-9]+)`/g).map(x => x.slice(1, -1)));
  }
  return keys;
}

const scope = () => [
  ...fs.readdirSync(path.join(ROOT, 'skills')).map(n => `skills/${n}/SKILL.md`),
  ...fs.readdirSync(path.join(ROOT, 'agents')).map(n => `agents/${n}`),
  ...fs.readdirSync(path.join(ROOT, 'rules', 'trading')).map(n => `rules/trading/${n}`),
].filter(f => fs.existsSync(path.join(ROOT, f)));

/** Problems: a key without a heading, a heading not in the owner, a heading in another file. */
function ownerProblems(keys, texts) {
  const out = [];
  for (const k of keys) {
    const h = headingOf(k);
    if (!h) { out.push(`${k}: taught by no skill (no heading mapped)`); continue; }
    const owners = Object.entries(texts).filter(([, t]) => t.includes(h)).map(([f]) => f);
    if (!owners.includes(OWNER)) out.push(`${k}: ${h} is not in ${OWNER}`);
    // The heading teaches: its bullet holds a read of at least a sentence after it (a bare heading is no teaching).
    else { const after = texts[OWNER].slice(texts[OWNER].indexOf(h) + h.length).split(/ - \*\*| \*\*[A-Z]/)[0]; if (after.replace(/[^A-Za-z]/g, '').length < 40) out.push(`${k}: ${h} has no read after it`); }
    const others = owners.filter(f => f !== OWNER);
    if (others.length) out.push(`${k}: ${h} is also taught in ${others.join(', ')}`);
  }
  return out;
}

test('every described bar field and Tape key is taught by exactly one skill, flow-reading', () => {
  const levels = levelKeys(read('docs/BROKER-MCP-INTERFACE.md'));
  assert.ok(levels.length >= 30 && levels.includes('delta30s') && levels.includes('bidRefilledVsNormal'), levels.join(','));
  const texts = Object.fromEntries(scope().map(f => [f, flat(read(f))]));
  assert.deepStrictEqual(ownerProblems([...BAR_KEYS, ...levels], texts), []);
  // No stale mapping: every mapped key is one a server describes.
  for (const k of Object.keys(HEADING)) assert.ok([...BAR_KEYS, ...levels].includes(k), `stale mapping: ${k}`);
});

test('the check fails on an untaught key, a heading cut from the owner, and a heading restated elsewhere', () => {
  const levels = levelKeys(read('docs/BROKER-MCP-INTERFACE.md'));
  const texts = Object.fromEntries(scope().map(f => [f, flat(read(f))]));
  assert.match(ownerProblems(['newKey'], texts)[0], /taught by no skill/);
  const cut = { ...texts, [OWNER]: texts[OWNER].replace('**The largest print**', '') };
  assert.ok(ownerProblems(levels, cut).some(p => /largestPrint: .* is not in/.test(p)));
  const twice = { ...texts, 'skills/absorption/SKILL.md': `${texts['skills/absorption/SKILL.md']} **Against normal**: read it so.` };
  assert.ok(ownerProblems(levels, twice).some(p => /also taught in skills\/absorption/.test(p)));
  const bare = { ...texts, [OWNER]: texts[OWNER].replace(/(\*\*The largest print\*\*)[^-]*/, '$1 ') };
  assert.ok(ownerProblems(levels, bare).some(p => /largestPrint: .* has no read after it/.test(p)), 'a heading with its read deleted fails');
});
