'use strict';

// The trading-basics skills: small skills that teach a read each (trend vs range, pullback vs reversal, breakout vs
// fakeout, levels and reactions, momentum and volume, invalidation, confluence counting, candle reading, BOS vs
// CHoCH, CISD, fib retracement), and the two setups on any timeframe (rejection, breakout); and the flow concepts
// flow-reading links to (feat/flow-first, the owner 2026-12-14): absorption and exhaustion (initiative is
// momentum-and-volume's), each the flow signal at a marked level, held to the same structure, fields and examples.
// Each is a read, never a veto: the priority order (strategy-library) decides. These tests pin their structure, that
// every briefing field they name resolves on a real briefing built by briefing.js, their take, skip and losing
// examples (tick-correct), the absence of veto language, their key sentences (a mutation fails), and the roles that
// carry them.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseFrontmatter } = require('../../scripts/lib/frontmatter');
const { RETIRED } = require('../../scripts/lib/trading/strategies');
const { skillByteCap, SETUP_SKILLS } = require('../../scripts/lib/skill-caps');

/**
 * A strategy a skill names: active, or one of those retired on 2026-10-14. The skills were written when those
 * strategies shipped, and are kept as they are by the owner's decision (the retirement edits no skill), so a name
 * retired that day is accepted; any other name must be an active strategy in strategies/.
 */
function namedStrategyOk(name) {
  const doc = `strategies/${name}/STRATEGY.md`;
  if (fs.existsSync(path.join(ROOT, doc))) return parseFrontmatter(read(doc)).data.status === 'active';
  return RETIRED[name] === '2026-10-14';
}

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = t => t.replace(/\s+/g, ' ');

const SKILLS = ['trend-vs-range', 'pullback-vs-reversal', 'breakout-vs-fakeout', 'levels-and-reactions', 'momentum-and-volume',
  'absorption', 'exhaustion', 'invalidation', 'confluence-counting', 'candle-reading', 'rejection', 'breakout', 'bos-vs-choch', 'cisd', 'fib-retracement', 'fair-value-gaps', 'compression'];
const SETUPS = [...SETUP_SKILLS];
const file = s => `skills/${s}/SKILL.md`;

// Who carries which (each role only what it uses, and the homes of the retired skills it loaded: skill-retire.test.js;
// the executor and the news analyst none).
const ROLES = {
  'market-structure-analyst': ['trend-vs-range', 'bos-vs-choch', 'pullback-vs-reversal', 'breakout-vs-fakeout', 'levels-and-reactions', 'fair-value-gaps', 'candle-reading', 'rejection', 'breakout', 'cisd', 'fib-retracement', 'compression'],
  'trend-momentum-analyst': ['trend-vs-range', 'bos-vs-choch', 'momentum-and-volume', 'pullback-vs-reversal'],
  'volume-liquidity-analyst': ['levels-and-reactions', 'fair-value-gaps', 'momentum-and-volume', 'absorption', 'exhaustion'],
  'risk-manager': ['confluence-counting', 'invalidation'],
  'trade-executor': [],
  'news-calendar-analyst': [],
};

// feat/flow-first (the owner, 2026-12-14: "all CISD, BOS, CHoCH are now just confirmation. The main read is the order flow
// at a level. Level is the map and order flow is the read."): each basics skill's role line points to the entry filter.
const READ = 'Confirmation only: no flow read at a marked level, no trade (`trader-process`).';
const ROLE_LINE = {
  'levels-and-reactions': 'The map, never the read (`trader-process`).',
  'trend-vs-range': 'Narrative, never the trade: the entry filter decides (`trader-process`).',
  invalidation: 'A read, never a veto: for an entry, the entry filter decides (`trader-process`).',
  // The flow concepts are the signal the filter's flow step names; price confirms them (flow-reading step 7).
  absorption: 'The flow signal at a marked level (`flow-reading` step 5); price confirms it (step 7); off a marked level, a level to watch.',
  exhaustion: 'The flow signal at a marked level (`flow-reading` step 5); price confirms it (step 7); off a marked level, a level to watch.',
};

// Key sentences, by skill: each must be present; a test below shows a changed one fails.
const PINS = {
  'trend-vs-range': [
    '`trend-up`: ADX(14) at least 20 (`m3.regime.metrics.adx`), at most 3 session-VWAP crosses in the last 30 bars',
    'EMA(20) up at least 0.3 ATR(14) over 5 bars',
    '`range`: neither, and ADX under 18 or 5 or more crosses.',
    '`m3.trendRule` wins where they differ.',
    'the breaks a sequence of BOS that way;',
    'price rotating between a support and a resistance it keeps;',
    // feat/chop-read (owner-approved 2026-11-14): the owner's chop definition; chop is not range.
    // Round 17 (one authority): the class word is the line's, never the definition's.
    // fix/context-quiz-misses (q57: "one CHoCH warns but does not make a transition"): a lone CHoCH warns of chop or of a
    // transition (bos-vs-choch: an early warning; CHoCH then BOS confirms the transition).
    'The class word is the Market state line\'s (`trade-session`), never this definition\'s. A CHoCH warns (chop, transition: `bos-vs-choch`).',
    'Frames: transitional (old trend weakening, new one unconfirmed) is the frame `transition` in your STATE. The class word: the Market state line.',
    // The owner's trending and chop definitions: their one home since round 17 (the head core points here, reference only).
    'Trending: consistent BOS, directional displacement, follow-through. Chop: alternating BOS/CHoCH, overlapping candles, failed continuation.',
    'Structure broken both ways with no continuation is chop, not a run of reversals.',
    '**Chop is not range.** Chop needs no edges; a range can rotate cleanly.',
    'a 15m setup the HTF way inside an HTF trend is the pullback ending (`pullback-vs-reversal`), not a range;',
  ],
  'pullback-vs-reversal': [
    'a 1h CHoCH against the trend weighs most: a reversal attempt.',
    "The pullback ends with the 15m confirmation the bias's way of a flow signal at a level",
    'up to about 50-62% of the leg (hypothesis)',
    'depth alone is no edge; buying a 50% or 62% retrace with the 4h trend lost after costs (F5).',
    'A 15m CHoCH inside an intact 1h and 4h structure is a pullback. On the 1h, not an HTF reversal: the leg\'s 15m pullback failed (step 8).',
    'CHoCHs stacking up the timeframes (15m, then 1h) are a reversal developing;',
    // feat/pullback-concept (owner-approved 2026-11-14): the pullback to a broken level, BOS or CISD confirms, CHoCH or CISD warns.
    'Start from the `Pullback` line (steps 6-7 outlive it).',
    // #338's step 4 (the turn) stays intact under feat/chop-read: a live strong CISD or a reaction IS the turn.
    // The 15m CHoCH back (owner-approved 2026-11-15, the structure audit's skill gap): the earliest valid 15m evidence.
    // Round 15: a live strong 15m CISD (compose_check counts only a live CISD, weak is dead there).
    // feat/flow-first: the 15m turn is narrative (the pullback ended), never the entry.
    "**The 15m turn** (narrative: the pullback ended): a live strong 15m CISD, a 15m BOS, a 15m CHoCH back or a 15m reaction at the level, the side's way → the pullback ended on the 15m; no 15m BOS to wait for after a strong CISD, a CHoCH back or a reaction;",
    "A 15m rejection of the RTH VWAP or a 15m swing inside the zone (within about 0.25 × the 15m ATR of the broken level) is the reaction; no exact touch of the broken level is needed.",
    'a CISD reads as the same: the side\'s way as a BOS, against as a CHoCH, earlier (`cisd`).',
    "A 3m CHoCH back the side's way: the 3m counter-move ended (narrative).",
    // The speed rule (the owner: "some price action concepts are after the fact so could be slow"): trader-process step 6.
    "**Entry**: `trader-process` step 6: the flow signal at the level, then the earliest price evidence its way, composed with the reads true then (the step 4 read: `15m cisd up` or the 15m candle's read; `trade-lifecycle`); no 3m BOS or CISD to wait for, never a limit back at the broken or the CHoCH level.",
    'Far past the level, no retest: late, not an entry; wait for the next pullback.',
    'Unfilled or run away: no chase.',
    'A 15m BOS the side\'s way after the entry: continuation confirmed → hold.',
    'A 15m CHoCH or CISD against → this pullback failed, a reversal attempt: nothing to take until a new 15m turn (compose\'s precondition) and a flow signal at a marked level',
    'A 15m `range` or `transition` here is the pause, not chop.',
    "Three lines hold, whatever the count: the 4h + 1h side; a 15m CHoCH or CISD against → wait; the entry needs a flow signal at the level and a true 15m setup read the side's way (`compose_check` requires the 15m read).",
    'Counter candles that don\'t engulf it: a pullback forming, not a reversal (a 15m CISD or CHoCH against overrides: wait, whatever the depth or the engulfing read); a counter candle engulfing it reads as a CHoCH against: wait.',
  ],
  'breakout-vs-fakeout': [
    'a level traded through from inside and closed back inside within 1-3 bars, in the last 10 bars',
    'Never by eye.',
    'No call before the close.',
    'sweep of the previous hour\'s high or low lost after costs (Train, F1, docs/research/mtf-setup-catalog.md). Separately, on 5,002',
    'Read a sweep alone as no reversal',
  ],
  'levels-and-reactions': [
    'No reaction is not a rejection.',
    'Which kind matters (census, 15m rejections, both halves): the opening range, prior value and RTH VWAP held (+R), the IB lost (-0.22R/-0.19R)',
    'Equal highs/lows: two of the last 12 confirmed swing highs (lows) within 0.1 × ATR(14) of each other',
    'Targets: the next untested liquidity pool in the trade\'s direction.',
    'is no swing, so it is in neither.',
  ],
  'fair-value-gaps': [
    'Price inside a gap is never "at an open FVG".',
    'only the unfilled part is still a gap;',
    '`m3.fvgs` holds the 5m, 15m and 1h gaps, the last 3 of each kind (the entry frame gives none)',
    'a filled gap is in neither list. Never mark one by eye.',
    'The briefing does not rank gaps among the levels in a setup\'s way',
    'Like the first level ahead, a read in the count, never a pass alone.',
    'Evidence**: not measured;',
  ],
  'momentum-and-volume': [
    'over the mean of the bars before them (the code takes 21)',
    '`m3.trend.adxSlope` (now minus 5 bars ago)',
    'They never trigger an entry and never override the price-action read.',
    'all with its side FOR, all against AGAINST, mixed neutral',
    'ADX has no side',
    'The code\'s note (under 1.0 thin, 1.5 or more strong) is a hypothesis.',
  ],
  absorption: [
    '**Absorption** (effort without result): much traded into the level, little progress past it',
    'Effort is volume (the last 10 bars\' `V`, `m3.participation`); result is progress (`(c-o)`, `m3.bar.rangeAtr`, past the level).',
    'Bars only → a guess at who traded, never a signal.',
    // feat/absorption-types: "Alone it is not an entry" was said twice (the Evidence line's "never confirms alone", pinned in
    // broker-bar-fields-skill.test.js, and the Skip example); the byte cap kept the one pinned there.
    'never confirms alone',
  ],
  exhaustion: [
    'a new extreme the running value or the bar\'s net does not back',
    '**The other side steps in**: the net turns against the push at the level.',
    'That is the delta divergence.',
    'Alone it is not an entry.',
  ],
  invalidation: [
    'This skill never moves, widens or replaces it.',
    'a fact, never a reason to change the stop;',
    // The stop read is this skill's (step stop): its forms and the code's placement and floor (trade-lifecycle.js).
    'The stop (compose\'s): code places it one tick beyond it, at least the larger of 8 ticks and 0.25 x ATR(20); a closer one is refused, never widened',
    'acting on it is management\'s call under trade-session, never a wider stop.',
    'Stops move toward the market only.',
    'weighs by its timeframe: on the setup\'s timeframe or higher',
    'a 3m one is noise.',
  ],
  'confluence-counting': [
    // Independent categories, never labels (the owner's principle, fix/confluence-not-vetoes): reads of the same price
    // move are one piece of evidence; the trend rule is the side rule and never counted.
    '**Six independent categories**, one vote each, so for + against + neutral = 6: reads of one price move are one piece of evidence.',
    // The margin sizes it (the owner's principle 3: strong is full size, marginal reduced or a pass).
    // Compose first (fix/confluence-not-vetoes): the plan, never the model, works out R:R.
    '**After the entry filter** (`trader-process`: a No is a pass before any count). The side rule\'s side (never counter), the earliest price evidence at the marked level, with compose\'s setup read true (a 15m rejection or breakout there) (the entry: a limit at the last close when you compose (the setup\'s own close when you compose on its bar), filled within `valid_bars`) → call `compose_check`.',
    'Never estimate room or R:R: the briefing\'s "Standard plan" line states it; OK → compose with its reads, refused → pass, naming it.',
    'OK → the count sets the size. In a prop attempt nothing halves: a serious factor against doesn\'t cut the size; the code sets the full size. The against:',
    // A swing broken is serious, never decisive: decisive is a real HTF reversal (the owner: a sweep misread as a pass).
    '**Decisive** → pass: a 1h CHoCH against, unless the 4h and 1h both trend your way (context; the 4h ranging: decisive), or a hard step fails.',
    'Serious (2+ categories against, the setup into the other side\'s level, or a 3m close beyond the leg\'s 15m swing, `m3.htfLevels` `brokenAt`): in a prop attempt no cut, the full size; outside one, half.',
    'Closed back inside, it is a sweep (`breakout-vs-fakeout`): liquidity for.',
    '**Minor** → full size: thin volume, the first level ahead, VWAP distance (no edge in the census), no pullback yet, mixed reads.',
    // A pullback inside the trend is never counted against itself (fix/confluence-not-vetoes).
    '**The pullback is neutral** (`pullback-vs-reversal`): the 15m against the bias; the 15m turn the bias\'s way ends it.',
    '| structure | 15m and higher BOS, CHoCH (`bos-vs-choch`), CISD; momentum, EMA, ADX, SuperTrend |',
    '| location | the level, POI or FVG it reacts at |',
    '| liquidity | a sweep taken, or liquidity as the target |',
    '| trigger | the setup candle\'s strength and close (`candle-reading`) |',
    "| participation | volume, the flow signal's strength (`flow-reading`; the signal itself is filter 3); thin is neutral |",
    '| context | VWAP side, value area, day type, session, the code\'s gamma line (`gex-regime`) |',
    '**One vote**: all its reads your way → for; all against → against; mixed, none or `unknown` → neutral.',
    'Labels never add: a 15m BOS, an EMA slope and ADX are one structure vote.',
    '**Not counted**: the trend rule and the 1h and 4h direction (the side rule; compose step bias), R:R, the window, the news.',
    // The count decides (fix/confluence-not-vetoes): no soft read is a pass alone, the room among them.
  ],
  'candle-reading': [
    'A pattern away from a level is not evidence.',
    'Never judge the in-progress candle: a 15m hammer half formed is not a hammer.',
    'In strategy rules `htfc_*` is the candle in progress: never judge a pattern on it.',
    'Judge a pattern at its candle\'s close, on every timeframe.',
    'standalone candlestick patterns have weak evidence in general',
    // The owner's core rule of the reaction read, verbatim, and that a reaction is never decided on alone (2026-10-31).
    'The close determines acceptance or rejection. The wick measures the failed attempt. The body measures directional conviction. The next candle measures confirmation.',
    'Context, never decided on alone: the flow read at the level decides (`flow-reading`).',
    'The close beats the wick: a long wick closing above is no rejection; a close exactly at the level is no breakout.',
  ],
  rejection: [
    // A setup read of the composed trade (no fired strategy since the rules strategies retired).
    '**A confirmation read, not an entry by itself.** It is stated with the other steps\' reads and `compose_check` verifies them (`trade_lifecycle`).',
    // A rejection is the briefing's relation; its reaction (candle-reaction.js, candle-reading) reads who took control,
    // context, never the setup alone (feat/sweep-candle-control: the wick-and-close grading became the reaction read).
    '**4 Setup**: a completed candle rejects the level: the briefing\'s relation `rejected` (traded through it, closed back; read `<tf> rejected <level> up|down`).',
    // Its candle read is candle-reading's (the owner, 2026-10-31: "Rejection should rely on candle reading", no bare rejection).
    'The `rejected` relation is only the fact: it is a rejection only when its reaction (`candle-reading`, by its rule: the close, the wick, the body, the next candle) is a long-wick, engulfing or confirmed rejection; read its side, who took control, and context there.',
    'Context, never the setup alone: it needs other confirmation.',
    '| 3m, 5m | the entry timing only: never the setup | least |',
    '| 15m | the working structure and the session levels | more |',
    '| 1h, 4h | HTF levels (prior day, overnight, CRT) | most |',
    // The last review: the 15m or 1h reaction is context and compose's read; the entry is trader-process step 6.
    '**The setup**: a 15m or 1h rejection the bias\'s way (step 1) is context and compose\'s read (`htf-to-ltf`); the entry is `trader-process` step 6.',
    'Against the bias (4h + 1h): the trend rule refuses it (never counter), whatever CHoCH.',
    'Never anticipate it.',
    'the stop read names it (`invalidation`).',
    '**Paired with `breakout`**: a failed breakout (a close back inside) is the setup for a rejection the other way.',
    'After an HTF BOS, at the level a pullback reaches (`pullback-vs-reversal`), it is a continuation.',
    'or a CHoCH against it on its timeframe or higher (`bos-vs-choch`).',
  ],
  cisd: [
    'A down run: at least 2 consecutive bearish completed candles',
    'The level: the OPEN of the run\'s first candle (`level`).',
    'Confirmed when a completed candle CLOSES above that level, within 6 candles of the run',
    'The CISD usually comes first: an early sign, not yet a change of structure.',
    // feat/flow-first: a CISD is compose's read, narrative and management; never a trade or a wait of its own.
    "It is compose's setup read (`<tf> cisd up|down`), never a trade of its own: narrative and management (`trader-process`).",
    'A CISD after a sweep of a key level is stronger confluence; one without is still a CISD.',
    'A doji, a small body or a mid-range close is weak: no zone, no fib',
    // The setup is the entry (the CONF3M study): the next close, not a later confirming one.
    // feat/pullback-concept: the 15m CISD is the setup; inside a pullback the entry is its 3m BOS or CISD.
    "price pulls back to a level, then a CISD back the trend's way ends it; the entry: the flow there and the earliest price evidence (`trader-process`).",
    'a CISD back toward the middle, aiming at the other side.',
    "a 15m (or 1h) CISD the bias's way is compose's read; a 3m or 5m one a candle fact, never a wait",
    'Never anticipate the bounce.',
  ],
  compression: [
    // The one definition (compression.js; the numbers are the config's: a test below holds them equal).
    '`inside`: a candle inside its mother (`candle-reading`, `insideStack` in a row); the box is the mother\'s range. A displacement mother is a pole, never a box; not narrow (below): the NR7 candle\'s own range.',
    '`nr7`: the narrowest range of the last 7 back-to-back candles (ties count); the box is its range.',
    'Narrow: at most 2 x ATR wide, back-to-back candles, none a displacement.',
    '`pole`: a displacement candle (`candle-reading`) in the 3 candles just before the box, outside it.',
    'the next candle CLOSES beyond the box by 0.1 x ATR or more (`beyondAtr`: a poke of a tick or two is none), its range 1 x ATR or more (`rangeAtr`);',
    '`state` `expanding` while within 3 candles (`barsAgo`), no close back inside (`backInside`), price still beyond (`beyondNow`; acceptance by closes: `breakout-vs-fakeout`) and under 1 x ATR past its close (`late`).',
    'The expansion candle closes out of the box the HTF bias\'s way.',
    'Side, entry and runway: `trade-lifecycle`, `take-profit`. Never anticipate.',
    'Stop: the box\'s far side, `stop <tf> box low|high <price>` (`invalidation`).',
    'closed back inside: fakeout (`breakout-vs-fakeout`); a break against the HTF bias (the trend rule\'s); a small candle; late.',
    'a box pressing a key level the bias\'s way, the expansion closing through it: location `<tf> box at <level>`, setup the break.',
    'a displacement pole, then a narrow candle (flag) or an inside stack (pennant), the break the pole\'s way (`withPole`).',
  ],
  'fib-retracement': [
    'The levels read: 0.5, 0.618, 0.705 and 0.79.',
    'is 0.62 to 0.79 of the leg, mid 0.705',
    'completed candles only, never the candle forming.',
    'Never anticipate it: a touch is not a bounce.',
  ],
  breakout: [
    // A setup read of the composed trade (no fired strategy since the rules strategies retired).
    '**A confirmation read, not an entry by itself.** It is stated with the other steps\' reads and `compose_check` verifies them (`trade_lifecycle`).',
    '**4 Setup**: a completed candle closes beyond the level with acceptance',
    'not just a wick',
    '| 3m, 5m | the entry timing only: never the setup | least |',
    '| 15m | the working structure and the session levels | more |',
    '| 1h, 4h | HTF levels (prior day, overnight, CRT) | most |',
    '**The setup**: a 15m or 1h breakout the bias\'s way (step 1) is context and compose\'s read (`htf-to-ltf`); the entry is `trader-process` step 6.',
    "`trader-process` step 6 (the flow signal at the level, then a 3m close across it within K, or the armed stop), filled within `valid_bars`; compose's read: the 15m or 1h close beyond; a retest that holds (a pullback: `pullback-vs-reversal`) is support, never a wait.",
    'Never anticipate it.',
    'the stop read names it (`invalidation`).',
    'a close back inside the level means the breakout failed: invalidation.',
    '**Paired with `rejection`**: a failed breakout (a close back inside) is the setup for a rejection the other way.',
    'A close beyond a level that is also a BOS on that timeframe (`m15.lastBreak.last`, `h1.lastBreak.last`) is accepted structure',
    'A CHoCH against the trade on its timeframe or higher (`bos-vs-choch`) is one too.',
  ],
  'bos-vs-choch': [
    'Confirmed fractal swings (k=2: a pivot with 2 strictly lower highs or higher lows on each side, confirmed 2 bars later).',
    'A close strictly beyond the last confirmed swing not yet broken; each swing breaks once. Only closes count, on completed candles.',
    'In the code, that is the previous break\'s direction (the first break too)',
    // The owner's reading (feat/chop-read, 2026-11-14): CHoCH then BOS confirms; CHoCH then CHoCH back a failed reversal.
    // Round 17: whether a CHoCH pair is chop now is the Market state line's (one authority).
    // Round 20 (the owner: a CHoCH pair is neither sufficient nor necessary for chop): the pair's reading leaves; the three
    // layers (internal, protected, behavior) are taught below it.
    "CHoCH then BOS the same way: a confirmed transition; a reversal once a close goes through the old leg's protected level.",
    'An internal CHoCH against the leg while its protected level holds is pullback or consolidation evidence, never a trend change.',
    // Round 17 (q131): the printed BOS keeps its label; the line's status decides what it means now.
    'A BOS stays labelled BOS after its protected swing breaks; the Market state line\'s status (`holds` or `broken by a close`) decides what it means now: a broken protected swing ends that BOS\'s trend read.',
    // The owner's invalidation rule (round 15): each break's protected swing, close only.
    'Each break has a protected swing: a BOS holds until the leg\'s higher low (lower high) breaks; a CHoCH holds until the low (high) that started the shift breaks. Only a close through it counts; a wick is not.',
    'No one timeframe is the signal; read them top-down.',
    '| 3m, 5m | a candle fact only: never the setup, never a wait | a candle fact only (its swings are the stop\'s) |',
    '| 15m | the working structure continues | the working structure shifting: a deeper pullback, or a reversal starting |',
    '| 1h (4h swings) | the HTF trend continues | the strongest sign of an HTF trend change, not a reversal by itself: a BOS the new way confirms it |',
    'CHoCHs stacking up the timeframes (15m, then 1h) are a reversal developing; a 1h CHoCH while the 4h and 1h agree is context.',
    'a CHoCH against an open trade on its timeframe or higher (15m, 1h) is significant (`invalidation`); a 3m one is noise.',
  ],
};

/** Veto language: a skill that tells the model to skip or never take. Only the read sentence names a veto. */
const VETO = /\b(?:never|don'?t|do not|must not|should not|cannot|can't)\s+(?:take|enter|entry|trade|buy|sell|short|long|go long|go short)\b|\bno (?:trade|entry)\b|\b(?:must|always) skip\b|\bstand aside\b|\bvetoe?s?\b/i;
const vetoFree = text => !VETO.test(flat(text).replace(READ, '').replace(/\bnever a veto\b/g, ''));

/** Each pin of a skill present (flattened). */
const pinned = (skill, text) => PINS[skill].every(p => flat(text).includes(p));

/** The take, skip and losing examples, tick-correct: points = ticks x 0.25, $ = ticks x $0.50 (MNQ), entry - stop = points. */
function examples(text) {
  const ex = text.slice(text.indexOf('## Examples'));
  const ok = ['Take:', 'Skip:', 'Loser:'].every(k => new RegExp(`^${k}`, 'm').test(ex));
  const loss = /(?:long|short) at (\d+\.\d\d)[^\n]*?stop (\d+\.\d\d)\s*\((\d+\.\d\d) pts = (\d+) ticks,\s+\$(\d+\.\d\d) on 1 MNQ\)[^]*?-(\d+) ticks, -\$(\d+\.\d\d)/.exec(ex.slice(ex.indexOf('Loser:')));
  if (!ok || !loss) return false;
  const [, entry, stop, pts, ticks, usd, lostTicks, lost] = loss.map(Number);
  const prices = [...ex.matchAll(/\b(\d{5}\.\d\d)\b/g)].map(m => Number(m[1]));
  return Math.abs(Math.abs(entry - stop) - pts) < 1e-9 && pts / 0.25 === ticks && ticks * 0.5 === usd && lostTicks === ticks && lost === usd
    && prices.every(p => Number.isInteger(p / 0.25));
}

/** Two real briefings from briefing.js: the parity bars to the last (overnight), and cut where a sweep, an opening range and RTH VWAP exist. */
function briefings() {
  const B = require('../../scripts/lib/trading/briefing');
  const { readBarsArg } = require('../../scripts/lib/backtest/data');
  const bars = readBarsArg(path.join(ROOT, 'tests', 'fixtures', 'parity', 'NQ-3m.csv'));
  const scan = [{ name: 'orb', candidate: true, direction: 'long', status: 'active', confluence: { with: [], against: [] }, entryRef: 1, stopDistance: 10, exit: { trailActivateR: 2 },
    rules: { long: [{ rule: 'field("x.y") > 0', ok: true, values: { 'x.y': 0.42 } }] } }];
  const full = B.buildBriefing({ symbol: 'NQ', bars, minutes: 3, scan });
  const cut = B.buildBriefing({ symbol: 'NQ', bars: bars.slice(0, 1354), minutes: 3, scan });
  // A cut with a sweep of a session level (the prior RTH high), the sweeps' fields named by breakout-vs-fakeout.
  const swept = B.buildBriefing({ symbol: 'NQ', bars: bars.slice(0, 702), minutes: 3, scan });
  return [full, cut, swept];
}

/** Every briefing path a skill names: m3., m15., h1., day., candidate. ([] steps into an array's first item). */
const pathsIn = text => [...new Set([...text.matchAll(/\b((?:m3|m15|h1|day|candidate)(?:\.[A-Za-z][A-Za-z0-9]*|\[\])+)/g)].map(m => m[1]))];

function resolves(b, p) {
  const [root, ...rest] = p.replace(/\[\]/g, '.[]').split('.');
  const d = b.sections.m3.data;
  let at = root === 'candidate' ? (d.candidates || [])[0] : root === 'm3' ? d : (b.sections[root] || {}).data;
  for (const k of rest) {
    if (k === '[]') { if (!Array.isArray(at) || !at.length) return false; at = at[0]; continue; }
    if (!(at && typeof at === 'object' && Object.prototype.hasOwnProperty.call(at, k))) return false;
    at = at[k];
  }
  return at !== undefined;
}

test('basics skills: frontmatter, the sections in order, and small', () => {
  for (const s of SKILLS) {
    const text = read(file(s));
    const { data, body } = parseFrontmatter(text);
    assert.strictEqual(data.name, s);
    assert.ok(String(data.description || '').length > 40, s);
    const at = ['## When to Use', '## How It Works', '## Examples'].map(h => text.indexOf(`\n${h}\n`));
    assert.ok(at.every(i => i > 0) && at[0] < at[1] && at[1] < at[2], s);
    const words = body.split(/\s+/).filter(Boolean).length;
    // candle-reading carries the reaction-at-a-level read (feat/sweep-candle-control, owner-approved 2026-10-31: "This will
    // provide useful context"): the seven reactions, their priority, the context it is read in (then 969: the owner rule, the reaction rules hold on every timeframe and a higher one's reaction is stronger confirmation; then 1023, owner: rejection relies on candle-reading; the side is the candle's (q30); then 1026, owner: no bare rejection (plain is no rejection read); sweeps need candle-reading too; then 1044, owner: q30 side confusion; side rule first; then 1237 (+193), fix/quiz-side-doji, owner: q29/q30/q33 answered correctly: the side never from the bias, the briefing's side, a stall decides nothing, the four side and trend-rule cases, a paired side example) and their evidence.
    // Then candle-reading 1280 and pullback-vs-reversal 1631 (feat/pullback-concept, owner-approved 2026-11-14: the unlabeled candle
    // names; the pullback to a broken level, BOS for continuation, CHoCH for reversal, its 3m entry, the examples); then
    // pullback-vs-reversal 1728 (feat/chop-read, owner-approved 2026-11-14: the pause holds one way, chop breaks both ways;
    // close to the level is a read); then 1762 (owner-approved 2026-11-15: the 15m CHoCH back as a 15m turn); then 1763 (round 15:
    // a live strong 15m CISD, the word compose_check's live CISD means). bos-vs-choch 700 (round 15, the owner's line: each
    // break's protected swing, close only; its `protected` field; the current 15m BOS), at the measured need (696);
    // pullback-vs-reversal 1794 (Fable round 16: the Depth row names when the Market state counts the pullback). Round 17
    // (one authority for the class word): bos-vs-choch 702 (the BOS keeps its label after its protected swing breaks; the
    // CHoCH pair's chop is the line's), pullback-vs-reversal 1778 (the pause's class rule replaced by the pointer), both at
    // the measured need. Round 20 (the owner's three layers, chop checklist, behavioral list and classes quoted, one home
    // each): bos-vs-choch 871, trend-vs-range 834, at the measured need. The follow-up to #340 (round 20c, items 2 and 4:
    // a CHoCH then BOS confirms a transition, a reversal only through the protected level; the chop example's true leg
    // clause): bos-vs-choch 892, trend-vs-range 869, at the measured need. feat/displacement (bos-vs-choch's Fields name the
    // last break's `quality` and the 15m last break's `protected`): bos-vs-choch 906, at the measured need. swing-holds (fix/protected-status: the two broken-word lines): bos-vs-choch 968, at the measured need; after review (owner-approved
    // 2026-11-17: the closed-back line in every state; trend-vs-range's chop example in the new form): bos-vs-choch 980,
    // trend-vs-range 879, at the measured need. feat/mtf-structure (raised with the owner's approval, 2026-11-17: the
    // "Multi-timeframe structure" section in bos-vs-choch, the pointer to it in pullback-vs-reversal): bos-vs-choch 1536,
    // pullback-vs-reversal 1791, at the measured need; then bos-vs-choch 1744 (SPEC v3, owner-approved 2026-11-18: the clean CHoCH invalidation,
    // the reading-direction and Above bullets, the Entry stop clause), at the measured need; then 1706 (SPEC v4, lowered: the
    // Above bullet removed, the below line's frame named), at the measured need.
    assert.ok(words >= 250 && words <= (s === 'candle-reading' ? 1280 : s === 'pullback-vs-reversal' ? 1791 : s === 'bos-vs-choch' ? 1706 : s === 'trend-vs-range' ? 879 : 650), `${s}: ${words} words`);
    // The two setups also carry a timeframe table (what the setup means on 3m/5m, 15m and 1h/4h): a little more room
    // (scripts/lib/skill-caps.js, the one source the training loop's probe edits read too).
    const max = skillByteCap(s);
    assert.ok(Buffer.byteLength(body) <= max, `${s}: ${Buffer.byteLength(body)} bytes, embedded in its roles' prompts`);
  }
});

test('basics skills: a read, never a veto; the priority order decides', () => {
  for (const s of SKILLS) {
    const text = read(file(s));
    // confluence-counting's count sets the size after the entry filter (feat/flow-first); every other basics skill says its role.
    if (s === 'confluence-counting') assert.ok(flat(text).includes('OK → the count sets the size.'), s);
    else assert.ok(flat(text).includes(ROLE_LINE[s] || READ), s);
    assert.ok(vetoFree(text), `${s}: veto language`);
    // A skip in an example is the priority order's (or no fired strategy), never the skill's.
    const skip = text.slice(text.indexOf('Skip:')).split('\nLoser:')[0];
    // ...or a missing read's pass, the level ahead never the reason (fix/confluence-not-vetoes).
    assert.match(flat(skip), /[Pp]riority order[^.]*skip|No setup without a fired strategy|-> pass\b/, s);
    assert.doesNotMatch(flat(skip), /\(step 3, room\)/, `${s}: a skip on the room alone`);
  }
  for (const bad of ['Never take a long here.', 'You must skip it.', 'Stand aside on a doji.', 'Do not enter after a sweep.', 'This vetoes the trade.',
    'Without one do not buy.', 'Never short into support.', 'Do not go long here.', 'No entry on a doji.']) {
    assert.ok(!vetoFree(`${READ} ${bad}`), bad);
  }
});

test('basics skills: every briefing field named resolves on a briefing built by briefing.js', () => {
  const bs = briefings();
  // The candidate's broker field values (when its rules read one) and the sweeps exist on these briefings.
  assert.ok(bs[0].sections.m3.data.candidates[0].values, 'candidate.values');
  // Sweeps of the session and HTF levels only (an entry-frame swing is no level, chain.js): the field is there.
  assert.ok(bs[2].sections.m3.data.sweeps.length > 0, 'a sweep');
  let n = 0;
  for (const s of SKILLS) {
    for (const p of pathsIn(read(file(s)))) {
      n += 1;
      assert.ok(bs.some(b => resolves(b, p)), `${s}: ${p}`);
    }
  }
  assert.ok(n >= 80, `${n} paths checked`);
  // An invented field fails.
  assert.ok(!bs.some(b => resolves(b, 'm3.participation.relVolVsPrior20')) && !bs.some(b => resolves(b, 'm3.sweeps[].depth')));
});

test('basics skills: the regime rule is regime.js\'s, and the participation window the code\'s', () => {
  const { REGIME_PARAMS: P, PRIMARY } = require('../../scripts/lib/trading/regime');
  const t = flat(read(file('trend-vs-range')));
  assert.ok(t.includes(`ADX(14) at least ${P.trendAdx}`) && t.includes(`at most ${P.maxTrendCrosses} session-VWAP crosses in the last ${P.crossBars} bars`));
  assert.ok(t.includes(`up at least ${P.slopeAtr} ATR(14) over ${P.slopeBars} bars`) && t.includes(`ADX under ${P.rangeAdx} or ${P.rangeCrosses} or more crosses`));
  for (const r of PRIMARY) assert.ok(t.includes(`\`${r}\``), r);
  // relVolLast3VsPrior20: the last 3 bars against the 21 bars before them (slice i-23 .. i-3).
  assert.match(read('scripts/lib/trading/market-snapshot.js'), /const prior20 = mean\(bars\.slice\(Math\.max\(0, i - 23\), i - 2\)\.map\(vol\)\);/);
});

test('basics skills: the setups add no filter, equal highs are the code\'s, and the size cuts hold', () => {
  for (const s of SETUPS) assert.doesNotMatch(flat(read(file(s))), /needs an HTF structure break|is preferred|counts as one AGAINST/, s);
  // The categories (fix/confluence-not-vetoes): six, each once; the HTF break is the side rule's, never a category.
  const cc = flat(read(file('confluence-counting')));
  const cats = [...cc.matchAll(/\| (structure|location|liquidity|trigger|participation|context) \|/g)].map(m => m[1]);
  assert.deepStrictEqual(cats, ['structure', 'location', 'liquidity', 'trigger', 'participation', 'context']);
  // Against the bias the trend rule refuses it (never counter), never a count (feat/bias-bg).
  assert.ok(flat(read(file('rejection'))).includes('Against the bias (4h + 1h): the trend rule refuses it (never counter), whatever CHoCH.'));
  // momentum-and-volume puts the indicators in structure, the same vote rule.
  assert.ok(flat(read(file('momentum-and-volume'))).includes('are structure (`confluence-counting`): all with its side FOR, all against AGAINST, mixed neutral.'));
  // Equal highs and lows: two of the last 12 confirmed swings within 0.1 x ATR(14) (market-snapshot.js), stated once,
  // in levels-and-reactions (liquidity-concepts retired: skill-retire.test.js).
  const ms = read('scripts/lib/trading/market-snapshot.js');
  assert.match(ms, /const tol = atrNow \? 0\.1 \* atrNow : 0;/);
  assert.match(ms, /const recentHighs = highs\.slice\(-12\);/);
  assert.ok(flat(read(file('levels-and-reactions'))).includes('two of the last 12 confirmed swing highs (lows) within 0.1 × ATR(14) of each other'));
  assert.doesNotMatch(read(file('levels-and-reactions')), /~2 ticks/);
  // Fair value gaps as the code computes them: the last 60 bars (a strong displacement middle bar, by ATR(14): #129), the
  // last 3 of each kind; an open gap untouched, a partly filled one traded into but not through (low-high the unfilled part).
  assert.match(ms, /function fairValueGaps\(bars, n = 60, atr14 = ind\.atr\(bars, ind\.ATR_PERIOD\)\)/);
  assert.strictEqual(require('../../scripts/lib/trading/indicators').ATR_PERIOD, 14, 'ATR(14), as the skill says');
  assert.match(ms, /openFvgs: open\.slice\(-3\),\n\s*partlyFilledFvgs: partly\.slice\(-3\),/);
  assert.match(ms, /else if \(deepest > g\.low\) partly\.push\(\{ side: 'bullish', low: g\.low, high: deepest, gapLow: g\.low, gapHigh: g\.high, at: g\.at \}\);/);
  // Unsourced numbers stay out of confluence-counting.
  assert.doesNotMatch(read(file('confluence-counting')), /46%|9 minutes|about half|quant audit/);
  // Each role only what it uses: the structure analyst reads levels and sweeps from the small skills.
  // Its core (role-skills) and its index (role-index: looked up as needed in opencode's index mode).
  const skillsOf = r => { const d = parseFrontmatter(read(`agents/${r}.md`)).data; return [...(d['role-skills'] || []), ...(d['role-index'] || [])]; };
  for (const r of ['market-structure-analyst', 'volume-liquidity-analyst']) {
    assert.ok(skillsOf(r).includes('fair-value-gaps') && skillsOf(r).includes('levels-and-reactions'), r);
  }
});

test('basics skills: key sentences pinned; a changed one fails', () => {
  for (const s of SKILLS) {
    const text = read(file(s));
    assert.ok(pinned(s, text), `${s}: ${PINS[s].find(p => !flat(text).includes(p))}`);
    // Mutate each pin (a number or a word changed): the check fails.
    for (const p of PINS[s]) {
      const word = /\b(never|not|no|none|only|one|most|every|weak)\b/i;
      const changed = /\d/.test(p) ? p.replace(/\d+/, d => String(Number(d) + 1)) : word.test(p) ? p.replace(word, 'often') : p.replace(/\w+(?=\W*$)/, 'maybe');
      assert.notStrictEqual(changed, p, `${s}: the pin can be mutated: ${p}`);
      assert.ok(!pinned(s, flat(text).replace(p, changed)), `${s}: mutated "${changed}"`);
    }
  }
});

test('basics skills: take, skip and losing examples, tick-correct', () => {
  for (const s of SKILLS) assert.ok(examples(read(file(s))), s);
  // A wrong tick count, dollar amount or off-tick price fails.
  const good = 'x\n## Examples\nTake: a\nSkip: b\nLoser: orb long at 21503.25, stop 21499.00 (4.25 pts = 17 ticks, $8.50 on 1 MNQ); -17 ticks, -$8.50.\n';
  assert.ok(examples(good));
  for (const [a, b] of [['17 ticks, $8.50 on', '16 ticks, $8.50 on'], ['$8.50 on', '$8.25 on'], ['21503.25', '21503.30'], ['Skip: b\n', '']]) {
    assert.ok(!examples(good.replace(a, b)), b);
  }
});

/** In each example, every stop price after the first lies at or closer than it (never farther from the entry), and no example widens or loosens a stop. */
function stopsNeverWiden(text) {
  const ex = text.slice(text.indexOf('## Examples'));
  if (/(?<!never )\b(?:widen(?:s|ed)?|wider|loosen(?:s|ed)?)\b/i.test(ex)) return false;
  for (const part of ex.split(/\n(?=Take:|Skip:|Loser:)/)) {
    const entry = /\b(long|short) at (\d{5}\.\d\d)/.exec(part);
    const stops = [...part.matchAll(/\bstop(?:ped)?(?: (?:at|to|now|moved to))? (\d{5}\.\d\d)/g)].map(m => Number(m[1]));
    if (!entry || !stops.length) continue;
    const long = entry[1] === 'long';
    if (stops.some(x => (long ? x < stops[0] : x > stops[0]))) return false;
  }
  return true;
}

test('basics skills: no example moves a stop away from risk', () => {
  for (const s of SKILLS) assert.ok(stopsNeverWiden(read(file(s))), s);
  const inv = read(file('invalidation'));
  assert.ok(!stopsNeverWiden(inv.replace('stopped at 21512.50', 'stopped at 21510.50')));
  assert.ok(!stopsNeverWiden(inv.replace('traded through the 15m low', 'the stop moved to 21510.50 and traded through the 15m low')));
  assert.ok(!stopsNeverWiden(inv.replace('in one move', 'in one move; the stop was widened')));
});

test('basics skills: confluence-counting\'s examples count six categories', () => {
  const ex = read(file('confluence-counting')).split('## Examples')[1];
  const counts = [...ex.matchAll(/for (\d), against (\d), neutral (\d)/g)];
  assert.ok(counts.length >= 3);
  for (const [, a, b, c] of counts) assert.strictEqual(Number(a) + Number(b) + Number(c), 6);
  // Each example names the categories it counts, never the trend rule's frames as one.
  for (const line of ex.split('\n').filter(l => /^(?:Take|Skip):/.test(l))) assert.match(line, /structure \(/, line);
  // trader-process's own example uses the same six.
  const tp = /5 Confluence: for (\d), against (\d), neutral (\d)/.exec(read('skills/trader-process/SKILL.md').split('## Examples')[1]);
  assert.strictEqual(Number(tp[1]) + Number(tp[2]) + Number(tp[3]), 6);
});

test('basics skills: examples name existing active strategies (or ones retired on 2026-10-14), and never the retired trend four as strategies', () => {
  for (const s of SKILLS) {
    const text = read(file(s));
    // As strategies: a briefing field named for the indicator (`m3.trend.supertrend`) is data.
    // A read in compose_check's form (`1h bos up`) is a structure break, not the retired strategy.
    assert.doesNotMatch(text.replace(/bos-vs-choch/g, '').replace(/\b\d+[mh] (?:bos|choch) (?:up|down)\b/g, '').replace(/\bstop \d+[mh] (?:bos|cisd) /g, ''), /(?<![.\w])(?:bos|keltner|ema_cross|supertrend)\b/, s);
    for (const m of text.split('## Examples')[1].matchAll(/\b([a-z]+_[a-z0-9_]+|orb)\b (?:long|short)/g)) {
      assert.ok(namedStrategyOk(m[1]), `${s}: ${m[1]}`);
    }
    // Census families cited exist in the catalog.
    const cat = read('docs/research/mtf-setup-catalog.md');
    for (const m of text.matchAll(/\bF(\d)([A-C]?)\b/g)) assert.ok(cat.includes(`F${m[1]}${m[2]}`), `${s}: F${m[1]}${m[2]}`);
  }
});

test('basics skills: candle-reading is confirmation at a level, on completed candles of the stack', () => {
  const t = flat(read(file('candle-reading')));
  assert.ok(t.includes('**Confirmation only, at a level.**') && t.includes('`levels-and-reactions` skill\'s list'));
  for (const tf of ['3m', '5m', '15m', '1h', '4h']) assert.ok(t.includes(`- ${tf}`) || t.includes(`${tf}:`) || t.includes(`${tf} and`) || t.includes(`${tf},`), tf);
  const ex = read(file('candle-reading')).split('## Examples')[1];
  // Every example is at a named level and names the close of its timeframe; one shows the stack agreeing.
  for (const k of ['Take:', 'Skip:', 'Loser:']) assert.match(ex.slice(ex.indexOf(k)), /^[A-Za-z]+: at the [a-zA-Z ]+ \d{5}\.\d\d[^\n]*on the (?:3m|5m|15m|1h|4h) close/, k);
  assert.match(flat(ex), /on the 15m close[^\n]*?on the 1h close[^\n]*?on the 3m close[^\n]*?Stack agrees/);
});

test('basics skills: the two setups, on any timeframe, follow the PLAN steps, on completed candles, at a level', () => {
  for (const s of SETUPS) {
    const text = read(file(s));
    const t = flat(text);
    let at = -1;
    for (const [n, name] of [[1, 'HTF'], [3, 'Location'], [4, 'Setup'], [5, 'Confluence'], [6, 'Entry'], [7, 'Risk'], [9, 'Manage']]) {
      const k = t.indexOf(`- **${n} ${name}**:`);
      assert.ok(k > at, `${s}: step ${n} ${name} in order`);
      at = k;
    }
    assert.ok(t.includes('Completed candles only, on 3m, 5m, 15m, 1h and 4h (`candle-reading`).'), s);
    // The strategies it names exist and are active (or retired on 2026-10-14: the skills are kept as they are).
    // It is a setup read of the one strategy, trade_lifecycle, which compose_check verifies: every strategy it names is active.
    const names = [...t.slice(0, t.indexOf('Confirmation only')).matchAll(/`([a-z0-9_]+)`/g)].map(m => m[1]).filter(n => n !== 'compose_check');
    assert.deepStrictEqual(names, ['trade_lifecycle'], s);
    for (const n of names) assert.ok(namedStrategyOk(n), `${s}: ${n}`);
    // Generic: the setup is defined on any completed candle, not on one timeframe; its timeframe table has three rows.
    assert.doesNotMatch(t, /\*\*4 Setup\*\*: a completed (?:3m|5m|15m|1h|4h)/, s);
    for (const row of ['| 3m, 5m |', '| 15m |', '| 1h, 4h |']) assert.ok(t.includes(row), `${s}: ${row}`);
    assert.ok(t.includes('| Timeframe | What it reads | Weight (hypothesis) |') && t.includes('| least |') && t.includes('| most |'), `${s}: the weight by timeframe`);
    // The multi-timeframe form is the best practice, pointed to the reads that define it, not restated.
    for (const p of ['trend-vs-range', 'pullback-vs-reversal', 'bos-vs-choch', 'candle-reading', 'levels-and-reactions']) assert.ok(t.includes(`\`${p}\``), `${s}: ${p}`);
    const ex = text.split('## Examples')[1];
    const tfs = new Set();
    for (const k of ['Take:', 'Skip:', 'Loser:']) {
      const m = /^[A-Za-z]+: at the [a-zA-Z ]+ \d{5}\.\d\d[^]*?on the (3m|5m|15m|1h|4h) close/.exec(ex.slice(ex.indexOf(k)));
      assert.ok(m, `${s} ${k}`);
      tfs.add(m[1]);
    }
    // The examples show the setup on at least two different timeframes.
    assert.ok(tfs.size >= 2, `${s}: examples on ${[...tfs].join(', ')}`);
  }
});

test('basics skills: each role carries exactly its own, says to load them, and trader-process points to them', () => {
  for (const [role, mine] of Object.entries(ROLES)) {
    const { data, body } = parseFrontmatter(read(`agents/${role}.md`));
    // Its core (role-skills) or its index (role-index); the load sentence names both.
    const has = SKILLS.filter(s => [...(data['role-skills'] || []), ...(data['role-index'] || [])].includes(s));
    assert.deepStrictEqual(has.sort(), [...mine].sort(), role);
    const said = /Load the\s+skills?\s+([^.]*)\./.exec(flat(body));
    for (const s of mine) assert.ok(said && said[1].includes(`\`${s}\``), `${role}: ${s}`);
  }
  const tp = read('skills/trader-process/SKILL.md');
  const step = n => tp.slice(tp.indexOf(`${n}. **`), tp.indexOf(`${n + 1}. **`) > 0 ? tp.indexOf(`${n + 1}. **`) : tp.indexOf('### Roles'));
  const POINTERS = { 1: ['trend-vs-range'], 3: ['levels-and-reactions', 'breakout-vs-fakeout'], 4: ['pullback-vs-reversal', 'cisd'], 6: ['candle-reading'], 9: ['invalidation'] };
  // Step 5 counts confluence-counting's six categories.
  assert.ok(flat(step(5)).includes('The six categories of `confluence-counting`: size.'));
  for (const [n, list] of Object.entries(POINTERS)) for (const s of list) assert.match(step(Number(n)), new RegExp(`Read: [^\\n]*\`${s}\``), `step ${n}: ${s}`);
  assert.match(flat(step(4)), /`cisd`, `rejection`, `breakout`, `fair-value-gaps`\./);
  // One home per topic: the older skills point to the new ones instead of restating them.
  // (market-structure and liquidity-concepts are retired; their content's homes: skill-retire.test.js.)
  assert.ok(read(file('levels-and-reactions')).includes('`fair-value-gaps`'), 'levels-and-reactions points to fair-value-gaps');
  assert.ok(read(file('fair-value-gaps')).includes('`levels-and-reactions`'), 'fair-value-gaps points to levels-and-reactions');
  assert.match(read('skills/vwap-volume-profile/SKILL.md'), /`momentum-and-volume` skill's[^]*\*\*Volume climax\*\*: the `exhaustion` skill/);
  assert.match(read('skills/trend-momentum-indicators/SKILL.md'), /`trend-vs-range` skill's/);
  // The generated opencode roles carry them: in full mode (FTH_ROLE_SKILLS=full) embedded; in the committed file
  // (index, the default) embedded when in the role's core (role-skills), else one line of its skill index.
  const { expectedFiles, loadAgents } = require('../../scripts/lib/harness-sync');
  const full = JSON.parse(expectedFiles(ROOT, { mode: 'full' })['workspace/opencode.json']);
  const oc = JSON.parse(read('workspace/opencode.json'));
  const core = Object.fromEntries(loadAgents(ROOT).map(a => [a.name, a.skills]));
  for (const [role, mine] of Object.entries(ROLES)) {
    for (const s of SKILLS) {
      const body = parseFrontmatter(read(file(s))).body.trim();
      const embedded = p => p.includes(`<skill name="${s}">\n${body}\n</skill>`);
      assert.strictEqual(embedded(full.agent[role].prompt), mine.includes(s), `${role}: ${s} (full)`);
      const prompt = oc.agent[role].prompt;
      assert.strictEqual(embedded(prompt), mine.includes(s) && core[role].includes(s), `${role}: ${s} (index: embedded)`);
      assert.strictEqual(prompt.includes(`\n- ${s}: `), mine.includes(s) && !core[role].includes(s), `${role}: ${s} (index: listed)`);
    }
  }
});

// The BOS and CHoCH definitions moved out of market-structure: each has exactly one home, bos-vs-choch.
const MOVED = [
  'The latest BOS or CHoCH (`lastBreak`) is computed there from confirmed swings: never call it by eye.',
  'Confirmed fractal swings (k=2: a pivot with 2 strictly lower highs or higher lows on each side, confirmed 2 bars later).',
  'BOS: a close beyond the last swing in the trend\'s direction.',
  'CHoCH: the first close beyond the last swing against it, an early warning, not a reversal by itself (the `pullback-vs-reversal` skill).',
  'A wick through a swing that closes back inside is a sweep, not a break (the `breakout-vs-fakeout` skill).',
  'A break against a trending 4h or 1h: the trend rule refuses it (never counter).',
];

test('bos-vs-choch: every BOS/CHoCH sentence moved from market-structure has exactly one home, and the old skills point to it', () => {
  const all = fs.readdirSync(path.join(ROOT, 'skills')).filter(d => fs.existsSync(path.join(ROOT, 'skills', d, 'SKILL.md')));
  for (const sentence of MOVED) {
    const homes = all.filter(d => flat(read(file(d))).includes(sentence));
    assert.deepStrictEqual(homes, ['bos-vs-choch'], sentence);
  }
  // A sentence in a second skill (two homes) fails. (market-structure itself is retired: skill-retire.test.js.)
  assert.ok(!fs.existsSync(path.join(ROOT, 'skills', 'market-structure')));
  const other = flat(read(file('pullback-vs-reversal')));
  assert.ok(!other.includes('BOS: a close'));
  const twoHomes = d => [flat(read(file('bos-vs-choch'))), `${other} ${MOVED[2]}`].filter(x => x.includes(d)).length;
  assert.strictEqual(twoHomes(MOVED[2]), 2);
  // The reads that use structure breaks point to it.
  for (const s of ['trend-vs-range', 'pullback-vs-reversal', 'rejection', 'breakout', 'confluence-counting', 'invalidation']) {
    assert.ok(read(file(s)).includes('`bos-vs-choch`'), s);
  }
});

test('bos-vs-choch: the description is short, and the swings and breaks are the code\'s', () => {
  const { data } = parseFrontmatter(read(file('bos-vs-choch')));
  assert.ok(String(data.description).length <= 160, `${String(data.description).length} characters`);
  // Swings: strictly above (below) the k bars on each side, k = 2, confirmed k bars later; the 15m and 1h use the default.
  const se = read('scripts/lib/trading/structure-events.js');
  assert.match(se, /function pivots\(bars, k = AN\.indicators\.swingK\)/);
  assert.strictEqual(require('../../scripts/lib/tunables').analysis().indicators.swingK, 2, 'config/analysis.json: the swing confirmation the skill teaches');
  assert.match(se, /if \(!\(bars\[j\]\.h > bars\[m\]\.h\)\) hi = false;/);
  assert.match(se, /confirmedAt: j \+ k/);
  // Breaks: a close strictly beyond the last unbroken swing, once; BOS with the previous break's direction, else CHoCH.
  assert.match(se, /\(direction === 'up' && c > swing\.price\) \|\| \(direction === 'down' && c < swing\.price\)/);
  assert.match(se, /kind: prev && prev\.direction !== direction \? 'CHoCH' : 'BOS'/);
  assert.match(se, /if \(direction === 'up'\) hi = null; else lo = null;/);
  const br = read('scripts/lib/trading/briefing.js');
  // The 3m breaks with their protected swings (round 15, the owner's invalidation rule; structure-events.js protectedOf).
  // feat/displacement: the last break also carries its strength read (displacement.js qualityOf), the levels its origin sweep reads.
  assert.match(br, /lastBreak: qualityOf\(bars, withProtected\(bars, lastBreaks\(bars\)\), \{ minutes, levels: sweepLevels \}\),/);
  assert.match(se, /function protectedOf\(bars, brk, \{ atr, equalAtr \} = \{\}\)/); // swing-holds: banded, the tie required
  assert.match(br, /lastBreak: atClose\(qualityOf\(c15, \{ \.\.\.lastBreaks\(c15\), last: withProtected\(c15, \{ last: lastBreaks\(c15\)\.last \}\)\.last \}, [^\n]*\), 15\),/);
  assert.match(br, /lastBreak: atClose\(lastBreaks\(c60\), 60\)/);
  // On a real briefing: the kinds and directions the skill names, knownAt on 15m and 1h, and no 4h break.
  const bs = briefings();
  let n = 0;
  for (const b of bs) {
    for (const [sec, k] of [['m3', null], ['m15', 'knownAt'], ['h1', 'knownAt']]) {
      for (const x of [b.sections[sec].data.lastBreak.last, b.sections[sec].data.lastBreak.previous].filter(Boolean)) {
        n += 1;
        assert.ok(['BOS', 'CHoCH'].includes(x.kind) && ['up', 'down'].includes(x.direction) && Number.isInteger(x.barsAgo), sec);
        if (k) assert.ok(x[k], `${sec} ${k}`);
      }
    }
    assert.ok(!resolves(b, 'h1.h4.lastBreak') && resolves(b, 'h1.h4.swingPattern'));
  }
  assert.ok(n >= 6, `${n} breaks checked`);
  // Wicks are no break: a bar trading through the swing and closing back inside makes none.
  const { lastBreaks } = require('../../scripts/lib/trading/structure-events');
  const bar = (h, l, c) => ({ t: new Date(Date.UTC(2026, 0, 5, 15, 0) + 180000 * bar.n++).toISOString(), o: c, h, l, c });
  bar.n = 0;
  const base = [bar(10, 9, 9.5), bar(11, 9.5, 10), bar(13, 10, 12), bar(12, 10.5, 11), bar(11.5, 10, 10.5)];
  assert.strictEqual(lastBreaks([...base, bar(13.5, 11, 12.75)]).last, null);
  assert.strictEqual(lastBreaks([...base, bar(13.5, 11, 13.25)]).last.kind, 'BOS');
});

test('bos-vs-choch: the timeframes are read top-down, the same logic in the setups and invalidation', () => {
  const t = flat(read(file('bos-vs-choch')));
  for (const tf of ['| 3m, 5m |', '| 15m |', '| 1h (4h swings) |']) assert.ok(t.includes(tf), tf);
  assert.doesNotMatch(t, /\bthe (?:key|main) (?:structural )?(?:signal|evidence)\b/);
  for (const s of ['bos-vs-choch', 'rejection', 'breakout', 'invalidation']) {
    assert.match(flat(read(file(s))), /timeframe or higher/, s);
  }
});

test('compression: the skill states the code\'s numbers (config/analysis.json compression), and its reads are the checker\'s forms', () => {
  const P = require('../../scripts/lib/trading/compression').PARAMS;
  const t = flat(read(file('compression')));
  assert.deepStrictEqual(P.nr, [7], 'the skill teaches the config\'s NR length');
  const states = q => t.includes(`\`nr${q.nr[0]}\`: the narrowest range of the last ${q.nr[0]} back-to-back candles`)
    && t.includes(`in the ${q.poleBars} candles just before the box`)
    && t.includes(`Narrow: at most ${q.maxWidthAtr} x ATR wide`)
    && t.includes(`CLOSES beyond the box by ${q.minBeyondAtr} x ATR or more`) && t.includes(`its range ${q.expandAtr} x ATR or more`)
    && t.includes(`within ${q.recentBars} candles`) && t.includes(`under ${q.maxRunAtr} x ATR past its close`);
  assert.ok(states(P), 'the skill states the config\'s numbers');
  // A changed number in the config fails the check (the check reads the config, not the text).
  for (const k of ['poleBars', 'maxWidthAtr', 'minBeyondAtr', 'expandAtr', 'recentBars', 'maxRunAtr']) assert.ok(!states({ ...P, [k]: P[k] + 1 }), k);
  assert.ok(!states({ ...P, nr: [P.nr[0] + 1] }));
  // Each read the skill teaches parses into the checker's form and step.
  const CR = require('../../scripts/lib/trading/composed-reads');
  const reads = /Reads: (.+?)\. Stop \d/.exec(t)[1].split(', ');
  // The setup is the entry (the owner, 2026-10-30): the example states no entry read (the limit at the expansion's close).
  assert.deepStrictEqual(reads.map(x => CR.parseRead(x).kind), ['compression', 'stop', 'target'], reads.join('; '));
  // candle-reading's displacement and breakout point to it.
  assert.match(flat(read(file('candle-reading'))), /it starts a leg, out of a box \(`compression`\)/);
  assert.match(flat(read(file('breakout'))), /Out of a tight box: `compression`\./);
});

test('basics skills: the fib numbers have one home: fib-retracement states the code\'s, cisd restates none', () => {
  const { LEVELS, OTE } = require('../../scripts/lib/trading/fib');
  const cisd = require('../../scripts/lib/trading/cisd');
  const text = read(file('fib-retracement'));
  const t = flat(text);
  assert.ok(t.includes(`The levels read: ${LEVELS.slice(0, -1).join(', ')} and ${LEVELS[LEVELS.length - 1]}.`), 'the levels are fib.LEVELS');
  assert.ok(t.includes(`is ${OTE.from} to ${OTE.to} of the leg, mid ${OTE.mid}`), 'the golden zone is fib.OTE');
  // Every ratio the skill names (its examples' computed retracements aside) is one of the code's.
  const known = new Set([...LEVELS, OTE.from, OTE.to, OTE.mid].map(String));
  for (const m of text.split('## Examples')[0].matchAll(/\b0\.\d+\b/g)) assert.ok(known.has(m[0]), `fib-retracement names ${m[0]}, not a code ratio`);
  // A changed ratio in the code (or the skill) fails.
  assert.ok(!flat(text.replaceAll('0.705', '0.71')).includes(`mid ${OTE.mid}`));
  // cisd points to them, restating no ratio (as 0.62 or 62%). (The cisd_ote strategy, checked here too, retired on 2026-10-14.)
  const RATIO = /\b0?\.(?:5|618|62|705|79)\b|\b(?:50|61\.8|62|70\.5|79)%/;
  assert.doesNotMatch(read(file('cisd')), RATIO);
  assert.match(read(file('cisd')), /`fib-retracement`/);
  // The CISD skill's run and wait are the code's defaults.
  const c = flat(read(file('cisd')));
  assert.ok(c.includes(`at least ${cisd.PARAMS.minRun} consecutive bearish completed candles`) && c.includes(`within ${cisd.PARAMS.maxWait} candles of the run`));
  // Its strong displacement is the code's: the body share, the extreme third, the range against ATR(14), engulfing; stated
  // once, in the `displacement` skill (feat/displacement: one rule for BOS, CHoCH, CISD and the invalidating close), which
  // cisd points to.
  assert.ok(flat(read(file('displacement'))).includes(`its body is at least ${cisd.PARAMS.minBody} of its range, its close is in the extreme third, and its range is at least ${cisd.PARAMS.minRangeAtr.toFixed(1)} x ATR(14) of its timeframe or its body engulfs the prior candle's`));
  assert.ok(c.includes('Strong: the `displacement` skill\'s one rule, the same as a break\'s displaced.'));
  // Every bare field the cisd skill names is in a real briefing's m3.cisd entry (or its leg), and every status it names
  // is one the code sets: a field the briefing drops fails.
  const entries = briefings().flatMap(b => Object.values(b.sections.m3.data.cisd || {}).filter(x => x && typeof x === 'object'));
  assert.ok(entries.length, 'a CISD in the briefings');
  const keys = new Set(entries.flatMap(x => [...Object.keys(x), ...Object.keys(x.leg || {})]));
  const skills = new Set(fs.readdirSync(path.join(ROOT, 'skills')));
  const STATUS = ['waiting', 'touched', 'bounced', 'void', 'expired', 'weak'];
  // Values of other briefing fields it names (the regime, the swing pattern), each the code's.
  const VALUES = { transition: 'scripts/lib/trading/regime.js', range: 'scripts/lib/trading/regime.js', mixed: 'scripts/lib/trading/mtf.js', unclear: 'scripts/lib/trading/mtf.js' };
  // Its dotted briefing paths resolve on a real briefing, and the regime values it names are regime.js's.
  const bs = briefings();
  const dotted = pathsIn(read(file('cisd')));
  assert.ok(dotted.includes('m3.regime.primary') && dotted.includes('m15.frame.swingPattern'), dotted.join(', '));
  for (const pth of dotted) assert.ok(bs.some(b => resolves(b, pth)), `cisd names ${pth}`);
  const { PRIMARY } = require('../../scripts/lib/trading/regime');
  for (const v of ['transition', 'range']) assert.ok(PRIMARY.includes(v), v);
  // Chop is the measured filter (a transition regime), never the range regime's own conditions (ADX under 18, 5+ crosses).
  assert.doesNotMatch(flat(read(file('cisd'))), /under 18|5\+ crosses|adxSlope/);
  const src = read('scripts/lib/trading/cisd.js');
  for (const m of read(file('cisd')).matchAll(/`([a-zA-Z]+)`/g)) {
    const w = m[1];
    if (skills.has(w) || w === 'unknown') continue;
    if (VALUES[w]) assert.ok(read(VALUES[w]).includes(`'${w}'`), `${w} is ${VALUES[w]}'s`);
    else if (STATUS.includes(w)) assert.ok(src.includes(`'${w}'`), `status ${w} is the code's`);
    else assert.ok(keys.has(w), `cisd names \`${w}\`, not in the briefing's m3.cisd`);
  }
  for (const k of ['displacement', 'engulfing']) assert.ok(keys.has(k), k);
  // fib-retracement stays generic: no displacement-strength rules (they are the cisd skill's).
  assert.doesNotMatch(text, /displacement|engulf|doji|\bstrong\b|\bweak\b(?!-flow)/i, 'fib-retracement names no displacement rule');
  assert.match(flat(read(file('cisd'))), /strong/);
  // pullback-vs-reversal points to both in a few words.
  assert.match(flat(read(file('pullback-vs-reversal'))), /A CISD \(`cisd`\) is an earlier sign than the CHoCH; depth in fib terms: `fib-retracement`\./);
});

// The two procedures of the multi-timeframe read: today's bias (daily-bias) and the top-down read to the entry
// (top-down-entry, split from htf-to-ltf). Not basics (no take/skip/loser format), but the same checks where they apply:
// every briefing field named resolves on a real briefing, the ordered steps are pinned, the examples are tick-correct,
// and both stay reads that yield to the trend rule.
const PROCEDURES = {
  'daily-bias': { section: '### Today\'s bias, step by step', steps: ['Prior day\'s candle', 'Price against the prior day', 'The open', '1h and 4h structure', 'Regime', 'Write it'] },
  // feat/flow-first: the 15m is narrative there; the entry is the earliest price evidence (trader-process step 6).
  'top-down-entry': { section: '## How It Works', steps: ['Bias: side and level', '15m: the narrative there', 'Entry: the earliest price evidence', 'Stop: compose\'s', 'Exit: the trail'] },
};

/** The procedure's numbered steps, in order, inside its section (before the next heading). */
function stepsInOrder(text, { section, steps }) {
  const at = text.indexOf(`\n${section}\n`);
  if (at < 0) return false;
  const body = text.slice(at).split(/\n#{2,3} /)[1];
  let last = -1;
  return steps.every((s, k) => {
    const i = body.indexOf(`\n${k + 1}. **${s}.**`);
    const ok = i > last;
    last = i;
    return ok;
  }) && !body.includes(`\n${steps.length + 1}. **`);
}

test('daily-bias and top-down-entry: every briefing field named resolves on a briefing built by briefing.js; an invented one fails', () => {
  const bs = briefings();
  const named = Object.keys(PROCEDURES).flatMap(s => pathsIn(read(file(s))).map(p => [s, p]));
  for (const [s, p] of named) assert.ok(bs.some(b => resolves(b, p)), `${s}: ${p}`);
  const paths = named.map(([, p]) => p);
  for (const p of ['day.priorRthCandle', 'm3.location.priorRthClose', 'm3.today.openType', 'h1.lastBreak.last', 'h1.h4.swingPattern', 'm3.trendRule', 'm3.swingTargets', 'candidate.inTheWay']) {
    assert.ok(paths.includes(p), `named: ${p}`);
  }
  assert.ok(paths.length >= 14, `${paths.length} paths checked`);
  // The candle's fields the skill names in backticks are the briefing's own.
  const candle = bs.map(b => b.sections.day.data.priorRthCandle).find(Boolean);
  for (const k of ['dir', 'closeLocation', 'closeVsDayBefore']) assert.ok(k in candle && read(file('daily-bias')).includes(`\`${k}\``), k);
  assert.ok(!bs.some(b => resolves(b, 'day.priorRthCandle.pattern')) && !bs.some(b => resolves(b, 'h1.h4.lastBreak')));
});

test('daily-bias and top-down-entry: the procedures\' steps are pinned in order; a changed, dropped or reordered step fails', () => {
  for (const [s, proc] of Object.entries(PROCEDURES)) {
    const text = read(file(s));
    assert.ok(stepsInOrder(text, proc), s);
    assert.ok(!stepsInOrder(text.replace(`**${proc.steps[1]}.**`, '**Something else.**'), proc), `${s}: changed`);
    assert.ok(!stepsInOrder(text.replace(`${proc.section}\n`, '### Elsewhere\n'), proc), `${s}: the section renamed`);
    const one = new RegExp(`\\n1\\. \\*\\*${proc.steps[0].replace(/[/.]/g, '\\$&')}\\.\\*\\*`);
    const two = new RegExp(`\\n2\\. \\*\\*${proc.steps[1].replace(/[/.]/g, '\\$&')}\\.\\*\\*`);
    assert.ok(!stepsInOrder(text.replace(one, '\n2. **X.**').replace(two, `\n1. **${proc.steps[0]}.**`), proc), `${s}: reordered`);
  }
  const db = flat(read(file('daily-bias')));
  for (const pin of [
    'The higher one sets the side; the 1h against it lowers the confidence.',
    'Long, short or neutral; high when steps 1-5 all back it, medium when one does not, low when two or more do not;',
    '**Flips intraday**: a 1h CHoCH against it, or closes back inside the prior range after a breakout of it.',
    '**Neutral**: expect two-sided trade; the range\'s extremes (prior range, value, overnight) are the better locations.',
    'A holiday or early-close prior day is a weak read.',
    '`m3.location.priorRthClose` (`above`, `below`, `at`)',
  ]) assert.ok(db.includes(pin), pin);
  // Neutral is a read, not a filter.
  assert.doesNotMatch(db, /or nothing|stand aside/);
  // The values the bias names are the code's: the candle against the day before, price against the close, the open, the regime.
  const ms = read('scripts/lib/trading/market-snapshot.js');
  for (const v of ['above its high', 'below its low', 'inside its range']) assert.ok(ms.includes(`'${v}'`), v);
  assert.ok(read('scripts/lib/trading/briefing.js').includes('(p > level ? \'above\' : p < level ? \'below\' : \'at\')'));
  assert.ok(read('scripts/lib/trading/day-context.js').includes('return \'open-auction\';'));
  assert.match(db, /an open-auction is two-sided/);
  const { PRIMARY } = require('../../scripts/lib/trading/regime');
  assert.ok(PRIMARY.includes('range') && PRIMARY.includes('transition'));
});

test('daily-bias and top-down-entry: reads that yield to the trend rule; the stop and exit stay the strategy\'s', () => {
  const YIELD = 'the trend rule (`multi-timeframe-analysis`) and the priority order (strategy-library) decide entries. Against a trending 4h or 1h: no entry (never counter)';
  for (const s of Object.keys(PROCEDURES)) assert.ok(flat(read(file(s))).includes(YIELD), s);
  assert.ok(flat(read(file('daily-bias'))).includes('it never points at a side the rule refuses.'));
  const top = flat(read(file('top-down-entry')));
  for (const pin of [
    '**Bias: side and level.** The bias (4h + 1h): the side rule\'s side (`htf-to-ltf`, `m3.trendRule`; never counter); today\'s bias (`daily-bias`) sets the confidence, never a side the rule refuses.',
    'One tick beyond the setup\'s invalidation, as a rule its candle\'s extreme (`invalidation`); never tighter.',
    'is the first level ahead: a read to weigh, not a pass.',
    'the stop is compose\'s, the exit the trail.',
    'Completed candles only, on every timeframe.',
    'the bias gives the side, the 3m only the timing.',
  ]) assert.ok(top.includes(pin), pin);
  // The counter example: the trend rule's side wins over a rejection at a level.
  assert.match(top, /2022-08-12, trend rule 4h up\.[^`]*a short is against the 4h: no entry \(never counter\)/);
});

test('daily-bias, htf-to-ltf and top-down-entry: pointers, small, short "Use when" descriptions; the head trader\'s per-cycle load does not grow', () => {
  const skills = new Set(fs.readdirSync(path.join(ROOT, 'skills')));
  for (const s of [...Object.keys(PROCEDURES), 'htf-to-ltf']) {
    const text = read(file(s));
    const { data, body } = parseFrontmatter(text);
    assert.match(data.description, /^Use when /, s);
    assert.ok(data.description.length <= 160, `${s}: description ${data.description.length}`);
    assert.ok(Buffer.byteLength(body) <= skillByteCap(s), `${s}: ${Buffer.byteLength(body)} bytes`);
    // Every skill it names in backticks exists.
    for (const m of text.matchAll(/`([a-z]+(?:-[a-z0-9]+)+)`/g)) {
      if (/^(?:open|trend)-/.test(m[1])) continue; // values (an open type, a regime), not skills
      assert.ok(skills.has(m[1]), `${s} names \`${m[1]}\``);
    }
  }
  for (const s of Object.keys(PROCEDURES)) assert.ok(read(file(s)).includes('back-adjusted CSV prices'), `${s}: the examples say their prices are back-adjusted`);
  // htf-to-ltf points to the top-down read in one line; the top-down read points to the reads it uses, never restates them.
  assert.ok(flat(read(file('htf-to-ltf'))).includes('Top down: `top-down-entry`.'));
  assert.doesNotMatch(read(file('htf-to-ltf')), /### 3\. Top down/);
  const top = read(file('top-down-entry'));
  for (const p of ['htf-to-ltf', 'daily-bias', 'levels-and-reactions', 'rejection', 'breakout', 'cisd', 'pullback-vs-reversal', 'bos-vs-choch', 'candle-reading', 'momentum-and-volume', 'invalidation']) {
    assert.ok(top.includes(`\`${p}\``), p);
  }
  // Referenced, never embedded: no role lists it (full mode would embed it); the market-structure analyst's body names it
  // in its setup step and looks it up as needed; the head trader never loads it every cycle.
  for (const f of fs.readdirSync(path.join(ROOT, 'agents'))) {
    const d = parseFrontmatter(read(`agents/${f}`)).data;
    assert.ok(![...(d['role-skills'] || []), ...(d['role-index'] || [])].includes('top-down-entry'), f);
  }
  const msa = read('agents/market-structure-analyst.md');
  assert.ok(flat(msa).includes('The steps from level to entry: the `top-down-entry` skill (`skill_lookup` when a setup forms at a level).'));
  assert.ok(!/Load the\s+skills?\s+[^.]*`top-down-entry`/.test(flat(msa)), 'not in the load sentence');
  assert.ok(!JSON.parse(read('workspace/opencode.json')).agent['market-structure-analyst'].prompt.includes('<skill name="top-down-entry">'), 'not embedded');
  const ts = read('skills/trade-session/SKILL.md');
  const step0 = flat(ts.slice(ts.indexOf('### 0. Load the skills'), ts.indexOf('### 1.')));
  assert.ok(!step0.includes('top-down-entry'));
  // What the head trader loads every cycle (trade-session step 0: the gated three, trader-process, htf-to-ltf; the strategy skills
  // only for a rules entry, so not per cycle since trade_lifecycle is the entry strategy); its size: tests/plugin/prompt-budget.test.js.
  const loads = [...new Set([...step0.matchAll(/`([a-z][a-z-]+)`/g)].map(m => m[1]))].filter(x => skills.has(x) && !/^strategy-/.test(x));
  // confluence-counting every cycle too (fix/confluence-not-vetoes: the count that decides take or pass).
  assert.deepStrictEqual(loads.sort(), ['confluence-counting', 'htf-to-ltf', 'multi-timeframe-analysis', 'trade-lifecycle', 'trade-session', 'trader-process']);
  assert.deepStrictEqual(loads, require('../../scripts/lib/prompt-budget').CYCLE_LOAD, 'the budget measures this load');
});

/** Every trade in an example: long or short at E, stop S (P pts = T ticks, $D per MNQ), on the tick and consistent; a target X (Q pts, RR) when given. */
function topDownExamples(text) {
  const ex = text.slice(text.indexOf('## Examples'));
  const trades = [...ex.matchAll(/(long|short) (\d+\.\d\d), stop (\d+\.\d\d)[^(]*\((\d+\.\d\d) pts = (\d+)\s+ticks, \$(\d+\.\d\d) per MNQ\)(?:;\s+target[^(]*?(\d+\.\d\d) \((\d+\.\d\d) pts, (\d+\.\d\d)R\))?/g)];
  if (!trades.length) return false;
  const prices = [...ex.matchAll(/\b(\d{5}\.\d\d)\b/g)].map(k => Number(k[1]));
  return prices.every(p => Number.isInteger(p / 0.25)) && trades.every(m => {
    const [, side, e, s, pts, ticks, usd, x, q, r] = m;
    const [E, S, P, T, D] = [e, s, pts, ticks, usd].map(Number);
    const long = side === 'long';
    const stopOk = (long ? S < E : S > E) && Math.abs(Math.abs(E - S) - P) < 1e-9 && P / 0.25 === T && T * 0.5 === D;
    if (x === undefined) return stopOk;
    const [X, Q, R] = [x, q, r].map(Number);
    return stopOk && (long ? X > E : X < E) && Math.abs(Math.abs(X - E) - Q) < 1e-9 && Math.abs(Q / P - R) < 0.005;
  });
}

test('daily-bias and top-down-entry: the examples are tick-correct (NQ 0.25 tick; MNQ $0.50 a tick)', () => {
  const top = read(file('top-down-entry'));
  assert.ok(topDownExamples(top));
  assert.strictEqual([...top.split('## Examples')[1].matchAll(/ per MNQ\)/g)].length, 2, 'both trades checked');
  for (const s of Object.keys(PROCEDURES)) {
    const ex = read(file(s)).split('## Examples')[1];
    for (const m of ex.matchAll(/\b(\d{5}\.\d\d)\b/g)) assert.ok(Number.isInteger(Number(m[1]) / 0.25), `${s}: ${m[1]}`);
  }
  // A wrong tick count, dollar amount, R, side or off-tick price fails, in either trade.
  const good = '## Examples\nlong 14960.00, stop 14938.50 under the low (21.50 pts = 86 ticks, $43.00 per MNQ);\ntarget 15040.25 (80.25 pts, 3.73R)\n'
    + 'short 16789.25, stop 16814.00 (24.75 pts = 99 ticks, $49.50 per MNQ).\n';
  assert.ok(topDownExamples(good));
  for (const [a, b] of [['86 ticks', '85 ticks'], ['$43.00', '$43.50'], ['3.73R', '3.50R'], ['15040.25', '15040.30'], ['stop 14938.50', 'stop 14981.50'], ['99 ticks', '98 ticks'], ['$49.50', '$49.00'], ['stop 16814.00', 'stop 16764.50']]) {
    assert.ok(!topDownExamples(good.replace(a, b)), b);
  }
});
