// ATR position sizer for Solana Radar Trader.
//
// Given an account size and a risk budget per trade, size each position from
// its own volatility so a choppy token gets a smaller position than a calm
// one. The math is the textbook fixed-fractional-risk rule:
//
//   ATR(14)        from the last 30 days of OHLC candles
//   stop           entry - 1.5 x ATR   (long only)
//   risk per share entry - stop
//   shares         risk_usd / risk per share
//   size_usd       shares x entry
//
// Guardrails, all stated next to the result:
//   - never risk more than `riskPct` of the account on one trade
//   - never put more than 10% of the account in one position
//   - never size above 5% of the token's 24h volume (you must be able to exit)
//   - skip tokens with no OHLC data or an ATR of zero
//
// The sizer is the "how much" answer the screener's "what" needs: a strong
// signal with a wide stop gets a small position, and the dashboard shows the
// working for every row.

/** Average True Range over the last `period` candles. */
export function atr(candles, period = 14) {
  if (!candles || candles.length < period + 1) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const [, , h, l, c] = candles[i];
    const prevClose = candles[i - 1][4];
    trs.push(Math.max(h - l, Math.abs(h - prevClose), Math.abs(l - prevClose)));
  }
  const window = trs.slice(-period);
  return window.reduce((a, b) => a + b, 0) / window.length;
}

/**
 * Size one position.
 * @param {object} args - { price, atr, accountUsd, riskPct, volume24hUsd }
 */
export function sizePosition({ price, atr: atrValue, accountUsd, riskPct, volume24hUsd }) {
  if (!price || price <= 0 || !atrValue || atrValue <= 0) return null;
  const riskUsd = accountUsd * riskPct;
  const stop = price - 1.5 * atrValue;
  if (stop <= 0) return null;
  const riskPerShare = price - stop;
  let shares = riskUsd / riskPerShare;
  let sizeUsd = shares * price;
  const caps = [];
  const maxPosition = accountUsd * 0.1;
  if (sizeUsd > maxPosition) {
    sizeUsd = maxPosition;
    shares = sizeUsd / price;
    caps.push('10% account cap');
  }
  if (volume24hUsd && volume24hUsd > 0) {
    const maxByVolume = volume24hUsd * 0.05;
    if (sizeUsd > maxByVolume) {
      sizeUsd = maxByVolume;
      shares = sizeUsd / price;
      caps.push('5% of 24h volume cap');
    }
  }
  return {
    entry_usd: sig(price),
    stop_usd: sig(stop),
    atr_usd: sig(atrValue),
    risk_usd: round2(riskUsd),
    shares: sig(shares),
    size_usd: round2(sizeUsd),
    size_pct_of_account: Math.round((sizeUsd / accountUsd) * 10000) / 100,
    stop_distance_pct: Math.round(((price - stop) / price) * 10000) / 100,
    caps,
  };
}

const round2 = (n) => Math.round(n * 100) / 100;
/** Six significant figures, so a $0.00001 token prints as 0.00001, not 0. */
const sig = (n) => Number(n.toPrecision(6));
