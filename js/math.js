/** @typedef {Object} PositionToolState  Derived view of a saved drawing {a, b, sl, tp}. */
export const DEFAULTS = { accountSize: 10000, riskType: 'percent', riskValue: 1, lotSizeOverride: null,
  profitColor: '#089981', stopColor: '#F23645', lineColor: '#787B86', showLivePnL: true };

export const snap = (p, dec) => Number((Math.round(p * 10 ** dec) / 10 ** dec).toFixed(dec));

/** @returns {PositionToolState} */
export const toState = (d, dec, autoPointValue = 1) => ({
  ...DEFAULTS, ...d, direction: d.k === 'long_pos' ? 'long' : 'short',
  entryTime: d.a.t, endTime: d.b.t, entryPrice: d.a.p, targetPrice: d.tp.p, stopPrice: d.sl.p,
  tickSize: 1 / 10 ** dec, pointValue: d.pointValue ?? autoPointValue,
});

export function calc(s, close) {
  const long = s.direction === 'long', sign = long ? 1 : -1;
  const profitDiff = sign * (s.targetPrice - s.entryPrice);
  const stopDiff = sign * (s.entryPrice - s.stopPrice);
  const riskDollars = s.riskType === 'percent' ? s.accountSize * s.riskValue / 100 : s.riskValue;
  const qty = s.lotSizeOverride ?? (stopDiff > 0 ? riskDollars / (stopDiff * s.pointValue) : 0);
  const [lo, hi] = long ? [s.stopPrice, s.targetPrice] : [s.targetPrice, s.stopPrice];
  const activePrice = Math.min(Math.max(close, lo), hi);
  return {
    profitDiff, stopDiff, riskDollars, qty, activePrice,
    profitPercent: profitDiff / s.entryPrice * 100, stopPercent: stopDiff / s.entryPrice * 100,
    profitTicks: Math.round(profitDiff / s.tickSize), stopTicks: Math.round(stopDiff / s.tickSize),
    rrRatio: stopDiff > 0 ? profitDiff / stopDiff : 0,
    targetAmount: profitDiff * qty * s.pointValue, stopAmount: stopDiff * qty * s.pointValue,
    openPnL: sign * (activePrice - s.entryPrice) * qty * s.pointValue,
  };
}

/* Keeps stop and target on the correct side, on tick, and moves them with the entry handle. */
const last = new WeakMap();
export function normalize(d, dec) {
  const long = d.k === 'long_pos', tick = 1 / 10 ** dec;
  d.sl ??= { t: d.a.t, p: d.a.p + (long ? -20 : 20) * tick };
  d.tp ??= { t: d.a.t, p: d.a.p + (long ? 30 : -30) * tick };
  const o = last.get(d);
  if (o && d.a !== o.a && d.sl === o.sl && d.tp === o.tp && d.b === o.b) {
    const dt = d.a.t - o.a.t, dp = d.a.p - o.a.p;
    for (const k of ['sl', 'tp', 'b']) d[k] = { t: d[k].t + dt, p: d[k].p + dp };
  }
  const entry = snap(d.a.p, dec);
  const clamp = (p, above) => snap(above ? Math.max(p, entry + tick) : Math.min(p, entry - tick), dec);
  d.a.p = entry; d.b.p = entry;
  d.tp.p = clamp(d.tp.p, long); d.sl.p = clamp(d.sl.p, !long);
  d.b.t = Math.max(d.b.t, d.a.t + 1);
  last.set(d, { a: d.a, b: d.b, sl: d.sl, tp: d.tp });
}
