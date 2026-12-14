'use strict';

/**
 * The gateway's side of armed entries (trading/armed-entry.js), after the order gate let an order through:
 *
 *   arm        the composed order tagged fth-arm:<kind>, sent in its cycle: every entry check ran on it; it is NOT sent to
 *              the broker. Its authorization is recorded instead (armed-store.js arm: one live per account and family),
 *              built from the compose record the gate judged (armFromOrder). The reply is the gateway's own.
 *   placement  the runner's order naming a live authorization ([armed] <id>): marked used before it is sent (single use;
 *              a send that then fails has spent it, never two orders on one plan). In shadow (FTH_ARMED_ENTRIES=shadow)
 *              everything runs the same and only the send is suppressed: the reply is the would-be order, never sent.
 *
 *   armedAfterGate({ tool, args, result, env, now, deps })   { reply } (an arm: the reply to send, the order not sent),
 *                                       { forward: true } (a placement marked used, or any other order), or
 *                                       { blocked } (the arm or the mark refused: its message). deps: { readRecord(home,
 *                                       root, id), price(home, root), tick(root), described(home) } (tests; defaults read
 *                                       local state: the described level keys are the runner's copy of the broker's words)
 */

const AE = require('./armed-entry');
const AS = require('./armed-store');
const { contractRoot } = require('./journal');
const { familyRoot } = require('./contracts');

const defaults = {
  readRecord: (home, root, id) => require('./trade-lifecycle').readRecords(home, root).find(r => r.id === id) || null,
  price: (home, root, now) => require('./late-entry').latestPrice({ home, root, now, maxAgeMin: () => Infinity }).price ?? null,
  // The broker's described level keys, as the runner read them (level-tape.js): an arm's flow condition may name only these.
  described: home => require('./level-tape').describedOf(require('./level-tape').readLevelDocs(home)),
  tick: (home, root) => { const s = require('./broker-specs').brokerSpecs(require('./broker-specs').contractsFileFor(home))(root); return s ? s.tickSize : null; },
};

function armedAfterGate({ tool, args = {}, result = {}, env = process.env, now = new Date(), deps = {} }) {
  const d = { ...defaults, ...deps };
  if (tool !== 'place_order' || !result.allowed) return { forward: true };
  const home = require('./config').loadConfig(env).home;
  const root = contractRoot(args.contractId);
  const fam = familyRoot(root);
  if (result.armed && result.armed.id) {
    try {
      AS.use(home, result.armed.id, { at: now.toISOString() });
      // Shadow: every step ran (the gate's check, the authorization spent); only the send is suppressed. The would-be order
      // is the reply, and the gate log holds the decision.
      if (require('./config').loadConfig(env).armedShadow) return { reply: { success: true, orderId: null, shadow: true, notSent: true, order: args } };
      return { forward: true };
    } catch (err) {
      return { blocked: `Blocked by trading harness gateway: [armed] ${err.message}. The order was not sent.` };
    }
  }
  if (!String(args.customTag || '').startsWith(AE.ARM_TAG) || require('./order-gate').isRiskReducing(args.rationale)) return { forward: true };
  const record = result.composed && result.composed.record ? d.readRecord(home, root, result.composed.record) : null;
  if (!record) return { blocked: 'Blocked by trading harness gateway: [armed] an arm needs the compose record the gate judged; none was found. Nothing armed.' };
  const built = AE.armFromOrder({ args, record, now, price: d.price(home, root, now), tick: d.tick(home, root), account: args.accountId, root: fam, contract: root, flowConfirm: require('./config').loadConfig(env).armedFlowConfirm, described: d.described(home) });
  if (built.problems) return { blocked: `Blocked by trading harness gateway: [armed] the plan can't be armed: ${built.problems.join('; ')}. Nothing armed.` };
  try {
    AS.arm(home, built.auth, { now });
  } catch (err) {
    return { blocked: `Blocked by trading harness gateway: [armed] ${err.message}. Nothing armed.` };
  }
  const a = built.auth;
  return { reply: { armed: true, id: a.id, kind: a.kind, side: a.side, size: a.size, level: a.level.price, stop: a.stop, expiresAt: a.expiresAt, note: 'Armed, not sent: the runner places the order at the reaction and the gate checks it then.' } };
}

module.exports = { armedAfterGate };
