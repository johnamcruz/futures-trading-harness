'use strict';

/**
 * Which working orders are a position's bracket legs: its protective stop(s) and target(s). A server may mark a leg
 * with `bracket: { role: "stop" | "target" }` (the interface's optional field); when it does, the role decides. When
 * the field is absent (or names another role) the order's type does, as before: stop / trailing_stop / stop_limit are
 * stops, limit / join_bid / join_ask are targets. Absence never reads as "no bracket".
 *
 *   legRole(order)                            'stop' | 'target' | null (no role given)
 *   isStopLeg(order) / isTargetLeg(order)     by role, else by type
 *   protectiveStops(orders, contractId, sign) the working stops on the opposite side of a position of `sign` (1 long,
 *                                             -1 short), in exactly that contract month; one order listed twice,
 *                                             row for row the same (its id read as text), is one stop (rows of one
 *                                             id that differ are all kept: the readers say so)
 *   coveredSize(orders, contractId, sign)     their total size
 *   orderPrice(order)                         its price by type: a stop type's stopPrice, any other's limitPrice; NaN
 *                                             (unknown, never 0) when missing, null, blank or not a number
 *   isTrailingStop(order)                     a trailing stop, by type (its level moves at the broker: never modified)
 */

// The interface's order type ids (broker/interface.js ENUMS), by name: one home for them.
const { orderType: T } = require('../broker/interface').ENUMS;
const STOP_TYPES = new Set([T.stop_limit, T.stop, T.trailing_stop]);
const LIMIT_TYPES = new Set([T.limit, T.join_bid, T.join_ask]);

function legRole(o) {
  const r = o && o.bracket && typeof o.bracket === 'object' && typeof o.bracket.role === 'string' ? o.bracket.role.trim().toLowerCase() : null;
  return r === 'stop' || r === 'target' ? r : null;
}

const isStopLeg = o => (legRole(o) ? legRole(o) === 'stop' : STOP_TYPES.has(Number(o && o.type)));
const isTargetLeg = o => (legRole(o) ? legRole(o) === 'target' : LIMIT_TYPES.has(Number(o && o.type)));
const orderSign = o => (Number(o.side) === 0 ? 1 : -1);

function orderPrice(o) {
  if (!o) return NaN;
  const v = STOP_TYPES.has(Number(o.type)) ? o.stopPrice : o.limitPrice;
  if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) return NaN;
  return Number(v);
}

const isTrailingStop = o => Boolean(o) && Number(o.type) === T.trailing_stop;

// A row as text, its keys in order and its id as text: two rows of one order read the same.
const rowKey = o => JSON.stringify(Object.keys(o).sort().map(k => [k, k === 'id' ? String(o[k]) : o[k]]));

function protectiveStops(orders, contractId, sign) {
  const seen = new Set();
  return (orders || []).filter(o => o && o.contractId === contractId && isStopLeg(o) && orderSign(o) === -sign).filter(o => {
    if (o.id === undefined || o.id === null) return true;
    const k = rowKey(o);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function coveredSize(orders, contractId, sign) {
  return protectiveStops(orders, contractId, sign).reduce((n, o) => n + Number(o.size || 0), 0);
}

module.exports = { legRole, isStopLeg, isTargetLeg, protectiveStops, coveredSize, orderSign, orderPrice, isTrailingStop };
