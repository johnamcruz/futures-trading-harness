'use strict';

// The gamma line end to end on REAL days (local only: real data never enters the repository): the user's produced day files
// (FTH_GAMMA_DIR) through gamma-line.js, the runner's wiring, the written briefing and the cycle prompt, every printed value
// checked against an INDEPENDENT recomputation from the raw options data and our own index-to-future ratio
// (FTH_GAMMA_E2E: a directory holding expected.json, written by the user's own tooling outside this repository, by code
// that shares nothing with the producer). Without both variables the test skips (CI has no real data).
//
// Tolerances (the independent method is deliberately simpler: calendar time, Black-76 at discount 1, the out-of-the-money
// side's volatility): the ratio within 1e-4 relative; walls and the same-day strike within 1 point (the same strike);
// net/gross within 0.02 (the word must agree unless either side is within 0.02 of the cutoff); net delta within 3%;
// the hedging per 1% move within 15%; the same-day share within 0.015; the flip within 1% of the price; vanna within 6%;
// charm by direction only (its size depends on the time clock); the 30-day ATM IV within 2.5 points, same-day within 0.5.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { tmpDir, FX_GOLDEN } = require('../helpers');
const { validateConfig } = require('../../scripts/lib/autotrader');
const { wireRunner } = require('../../scripts/lib/runner-wiring');
const B = require('../../scripts/lib/trading/briefing');
const T = require('../../scripts/lib/tunables');

const ROOT = path.resolve(__dirname, '..', '..');
const DIR = process.env.FTH_GAMMA_DIR;
const E2E = process.env.FTH_GAMMA_E2E;
const EXPECTED = E2E && fs.existsSync(path.join(E2E, 'expected.json')) ? JSON.parse(fs.readFileSync(path.join(E2E, 'expected.json'), 'utf8')) : null;
const skip = !DIR || !EXPECTED ? 'local only: set FTH_GAMMA_DIR (the produced day files) and FTH_GAMMA_E2E (expected.json from the independent check)' : false;

/** One runner step at 10:03 ET of `day` through the real wiring: the trade prompt the harness run receives, and the home. */
async function cycle(env, day) {
  const home = tmpDir();
  const now = new Date(`${day}T15:03:00Z`); // 10:03 ET in winter, 11:03 ET in summer: inside the session either way
  const step = 180000;
  const client = {
    async activeContract(symbol) { return { id: symbol, tickSize: 0.25 }; },
    async closedBars() { return [0, 1, 2].map(k => ({ t: new Date(now.getTime() - 180000 - (2 - k) * step).toISOString(), o: 1, h: 2, l: 0, c: 1, v: 1 })); },
  };
  const seen = [];
  const cfg = validateConfig({ harness: 'custom', command: ['x', '{prompt}'], symbols: ['MNQ'], timeframe: 3, premarketAt: '', eodAt: '15:50@America/New_York', trigger: 'bar' });
  const runner = wireRunner({ cfg, root: ROOT, home, env: { FTH_HOME: home, FTH_STRATEGIES_DIRS: FX_GOLDEN, ...env }, client, dataDir: path.join(home, 'bars'), now: () => now,
    runCycle: async (action, prompt) => { seen.push({ action, prompt }); return { ok: true }; },
    loadState: () => null, saveState: () => {}, killSwitchFile: path.join(home, 'STOP'), log: () => {}, event: () => {} });
  await runner.step();
  return { prompt: (seen.find(x => x.action === 'trade') || {}).prompt || '', home };
}

const NUM = '(-?\\d+(?:\\.\\d+)?)';
/** Every value the line prints, parsed back from the prompt text the model receives. */
function parsed(prompt) {
  const m = new RegExp(`Gamma \\(code, as of prior close (\\d{4}-\\d{2}-\\d{2}); levels in NQ points\\): (negative \\(soft\\)|positive \\(soft\\)|unclear); net/gross ${NUM}; flip (none|${NUM.slice(1, -1)}); call wall ${NUM}; put wall ${NUM}([^]*?)\\. Read gex-regime before an entry\\.`).exec(prompt);
  if (!m) return null;
  const rest = m[7];
  const get = re => { const x = re.exec(rest); return x ? Number(x[1]) : null; };
  const hedge = /dealers (long|short) gamma, they (?:sell|buy) (\d+) NQ contracts per 1% rise|dealer hedging per 1% move (\d+) NQ contracts/.exec(rest);
  const vanna = /vanna \(no direction shown, never the side\): if IV falls 1 point, dealers (buy|sell) about (\d+) NQ contracts/.exec(rest);
  const charm = /charm \(no direction shown, never the side; its size depends on the time model\): at an unchanged price dealers (buy|sell) about (\d+) NQ contracts per hour/.exec(rest);
  const iv = /IV 30-day ATM (\d+\.\d)(?:, same-day ATM (\d+\.\d))?/.exec(rest);
  return {
    asOf: m[1], word: m[2].split(' ')[0], netOverGross: Number(m[3]), flip: m[4] === 'none' ? null : Number(m[4]), callWall: Number(m[5]), putWall: Number(m[6]),
    sameDayStrike: get(/same-day strike (\d+(?:\.\d+)?)/), sameDayShare: get(/same-day share (\d\.\d+) of gross gamma/),
    netDelta: get(/dealer net delta ([+-]?\d+) NQ contracts/),
    gammaPer1pct: hedge ? (hedge[1] ? (hedge[1] === 'long' ? 1 : -1) * Number(hedge[2]) : Number(hedge[3])) : null,
    // The line says the dealers' trade; the fields are their delta change: buying on an IV fall is a positive vanna, buying
    // into the close a negative charm.
    vannaPer1vol: vanna ? (vanna[1] === 'buy' ? 1 : -1) * Number(vanna[2]) : null,
    charmPerHour: charm ? (charm[1] === 'buy' ? -1 : 1) * Number(charm[2]) : null,
    atmIv30d: iv ? Number(iv[1]) : null, sameDayIv: iv && iv[2] ? Number(iv[2]) : null,
    ivUnknown: /intraday IV change unknown/.test(rest),
  };
}

const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b} (tolerance ${tol})`);
const rel = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${what}: ${a} vs ${b} (relative tolerance ${tol})`);

test('gamma e2e (real days): the produced file reaches the prompt, and every printed value matches the independent recomputation', { skip }, async () => {
  const days = Object.keys(EXPECTED).sort();
  assert.ok(days.length >= 3, 'at least three real days');
  const cut = T.analysis().gammaLine.unclearBelow;
  for (const day of days) {
    const e = EXPECTED[day];
    const file = JSON.parse(fs.readFileSync(path.join(DIR, `${day}.json`), 'utf8'));
    const { prompt, home } = await cycle({ FTH_GAMMA_DIR: DIR }, day);
    const got = parsed(prompt);
    assert.ok(got, `${day}: the line is in the prompt`);
    assert.match(prompt, /; dealer side assumed from open interest \(convention c_ntm0\), not measured\. Read gex-regime/, `${day}: the dealer side is said to be assumed`);
    // As of the prior close, before the session; the same close the independent check used.
    assert.ok(got.asOf < day && got.asOf === e.asOf, `${day}: as of ${got.asOf}`);
    rel(file.mapping.ratio, e.ratio, 1e-4, `${day} ratio`);
    near(got.netOverGross, e.netOverGross, 0.02, `${day} net/gross`);
    if (Math.abs(e.netOverGross - cut) > 0.02 && Math.abs(got.netOverGross - cut) > 0.02) assert.strictEqual(got.word, e.word, `${day} word`);
    near(got.callWall, e.callWall, 1, `${day} call wall`);
    near(got.putWall, e.putWall, 1, `${day} put wall`);
    if (e.flip !== null && got.flip !== null) near(got.flip, e.flip, 0.01 * e.flip, `${day} flip`);
    assert.strictEqual(got.sameDayStrike === null, e.sameDayStrike === null, `${day}: a same-day expiry on both sides or neither`);
    if (e.sameDayStrike !== null) {
      near(got.sameDayStrike, e.sameDayStrike, 1, `${day} same-day strike`);
      near(got.sameDayShare, e.sameDayShare, 0.015, `${day} same-day share`);
    }
    rel(got.netDelta, e.netDelta, 0.03, `${day} net delta`);
    // On an unclear day the line prints the size only (no buy or sell): compared by size.
    rel(got.word === 'unclear' ? Math.abs(got.gammaPer1pct) : got.gammaPer1pct, got.word === 'unclear' ? Math.abs(e.gammaPer1pct) : e.gammaPer1pct, 0.15, `${day} hedging per 1% move`);
    rel(got.vannaPer1vol, e.vannaPer1vol, 0.06, `${day} vanna per IV point`);
    // Charm: the direction must agree; its size is method-sensitive (the producer's trading-time variance clock vs the
    // check's calendar time, and a small net of large legs), so it is reported, not held to a tolerance.
    assert.strictEqual(Math.sign(got.charmPerHour), Math.sign(e.charmPerHour), `${day} charm direction: ${got.charmPerHour} vs ${e.charmPerHour}`);
    near(got.atmIv30d, e.atmIv30d, 2.5, `${day} 30-day ATM IV`);
    assert.strictEqual(got.sameDayIv === null, e.sameDayIv === null, `${day}: a same-day IV on both sides or neither`);
    if (e.sameDayIv !== null) near(got.sameDayIv, e.sameDayIv, 0.5, `${day} same-day ATM IV`);
    assert.ok(got.ivUnknown, `${day}: the line says the intraday IV change is unknown`);
    // The briefing the runner wrote carries the same levels as named level states (on the tick).
    const states = (B.readBriefing(home, 'MNQ').sections.m3.data.levelStates || []).filter(s => /wall|gamma/.test(s.name));
    const byName = Object.fromEntries(states.map(s => [s.name, s.price]));
    near(byName['call wall'], got.callWall, 0.25, `${day} briefing call wall`);
    near(byName['put wall'], got.putWall, 0.25, `${day} briefing put wall`);
  }
});

test('gamma e2e (real days): a missing or stale day prints nothing', { skip }, async () => {
  const day = Object.keys(EXPECTED).sort()[0];
  const file = JSON.parse(fs.readFileSync(path.join(DIR, `${day}.json`), 'utf8'));
  const empty = tmpDir();
  assert.doesNotMatch((await cycle({ FTH_GAMMA_DIR: empty }, day)).prompt, /Gamma \(code/, 'missing');
  const stale = tmpDir();
  fs.writeFileSync(path.join(stale, `${day}.json`), JSON.stringify({ ...file, asOf: new Date(Date.parse(`${day}T00:00:00Z`) - 10 * 86400000).toISOString().slice(0, 10) }));
  assert.doesNotMatch((await cycle({ FTH_GAMMA_DIR: stale }, day)).prompt, /Gamma \(code/, 'stale');
  const ahead = tmpDir();
  fs.writeFileSync(path.join(ahead, `${day}.json`), JSON.stringify({ ...file, asOf: day }));
  assert.doesNotMatch((await cycle({ FTH_GAMMA_DIR: ahead }, day)).prompt, /Gamma \(code/, 'look-ahead');
});
