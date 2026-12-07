// Radar-3 scoring: one score per Solana-ecosystem token, from CoinGecko data.
//
// The idea adapts the token-radar peer-multiple concept to tokens that
// already trade: a token is scored on four legs, each computed from the
// snapshot's own figures, never from a hand-written list of names:
//
//   1. RELATIVE STRENGTH — the token's 30d return minus SOL's 30d return.
//      A token beating SOL in a down market is the QTC-style signal the tool
//      exists to find. Weight 0.35.
//   2. TREND — current price vs its 30-day average from market_chart.
//      Above the average is an uptrend; below is a downtrend. Weight 0.30.
//   3. LIQUIDITY — 24h volume / market cap. A token nobody can exit is a
//      trap however good it looks. Weight 0.20.
//   4. VALUE — circulating ratio (market cap / fully diluted valuation).
//      A low ratio means most supply is still locked and will dilute holders;
//      a high ratio means the float is mostly out already. Weight 0.15.
//
// Each leg is squashed to [-1, 1] with a tanh so one wild number cannot
// dominate, then the weighted sum is scaled to 0-100. Risk flags are
// reported next to the score, never hidden inside it: low liquidity,
// stablecoin, tiny market cap, deep drawdown from ATH, and unverified mint
// (Solana onchain check). A token with a red flag is never a "strong buy".
//
// Scores are deterministic given the same snapshot.

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** tanh squash to [-1, 1]. */
function squash(x) {
  return Math.tanh(x);
}

/**
 * Is this market row a pegged / cash-like asset, not a trade?
 * Stablecoins and tokenised cash funds all share one of these tells:
 *  - "usd" in the symbol or name (USDT, USDC, USDe, USD1, SoFiUSD, …),
 *  - a euro peg (EURC, EURCV),
 *  - "dollar", "euro" or "stable" in the name,
 *  - or a price pinned near $1 (0.85–1.35) that barely moved in 30 days
 *    (tokenised T-bill funds such as USYC/USTB behave like cash).
 * Pegged assets are excluded from the ranking: in a down market their
 * "relative strength vs SOL" is an artefact of the peg, not a trade.
 */
const PEGGED = /usd|eurc|eurcv|euro|dollar|stable/i;

export function isStable(row) {
  const text = `${row.name} ${row.symbol}`;
  if (PEGGED.test(text)) return true;
  const p = row.current_price;
  const chg30 = Math.abs(row.price_change_percentage_30d_in_currency ?? 0);
  if (p !== null && p >= 0.85 && p <= 1.35 && chg30 < 10) return true;
  // Cash-like fund shares (tokenised T-bill funds): the price is not $1, but
  // it barely moves and nobody trades it — a flat line with no turnover is
  // cash, not a trade.
  const turnover = row.market_cap > 0 ? (row.total_volume ?? 0) / row.market_cap : 0;
  return chg30 < 1 && turnover < 0.001;
}

/** Is this a wrapped / bridged version of another asset? */
export function isWrapped(row) {
  return /\bwrapped\b|\bwbtc\b|\bweth\b|\bbridged\b/i.test(row.name);
}

/**
 * Score one token.
 * @param {object} row - a /coins/markets row
 * @param {number} sol30d - SOL's 30d return in percent
 * @param {number|null} sma30 - the token's 30d average price from market_chart
 * @param {boolean} mintVerified - Solana onchain mint check
 */
export function scoreToken(row, sol30d, sma30, mintVerified) {
  const r30 = row.price_change_percentage_30d_in_currency ?? 0;
  const r7 = row.price_change_percentage_7d_in_currency ?? 0;
  const r24 = row.price_change_percentage_24h ?? 0;
  const price = row.current_price ?? 0;
  const mcap = row.market_cap ?? 0;
  const vol = row.total_volume ?? 0;
  const fdv = row.fully_diluted_valuation ?? null;

  // Leg 1: relative strength vs SOL (30d), in units of 25pp.
  const rel = squash((r30 - sol30d) / 25);
  // Leg 2: trend vs 30d average, in units of 15%.
  const trend = sma30 && sma30 > 0 ? squash((price / sma30 - 1) / 0.15) : 0;
  // Leg 3: liquidity, volume/mcap; 5% daily turnover is strong.
  const turnover = mcap > 0 ? vol / mcap : 0;
  const liq = squash(turnover / 0.05);
  // Leg 4: value — circulating ratio; 80%+ outstanding is clean.
  const circRatio = fdv && fdv > 0 ? mcap / fdv : null;
  const value = circRatio === null ? 0 : squash((circRatio - 0.5) / 0.3);

  const raw = 0.35 * rel + 0.3 * trend + 0.2 * liq + 0.15 * value;
  const score = Math.round((raw + 1) * 50 * 10) / 10;

  const flags = [];
  if (isStable(row)) flags.push('stablecoin');
  if (isWrapped(row)) flags.push('wrapped asset');
  if (mcap > 0 && mcap < 10_000_000) flags.push('micro cap <$10M');
  if (turnover < 0.01) flags.push('thin liquidity');
  if (row.ath && price > 0 && (price / row.ath - 1) < -0.9) flags.push('>90% below ATH');
  if (!mintVerified) flags.push('mint unverified onchain');
  if (r7 < -20) flags.push('falling fast (7d < -20%)');

  const signal =
    flags.includes('stablecoin') || flags.includes('wrapped asset')
      ? 'skip'
      : score >= 70
        ? 'strong'
        : score >= 55
          ? 'watch'
          : score >= 40
            ? 'neutral'
            : 'avoid';

  return {
    id: row.id,
    symbol: row.symbol,
    name: row.name,
    price,
    market_cap: mcap,
    market_cap_rank: row.market_cap_rank,
    volume_24h: vol,
    turnover_24h: Math.round(turnover * 10000) / 10000,
    change_24h_pct: Math.round(r24 * 100) / 100,
    change_7d_pct: Math.round(r7 * 100) / 100,
    change_30d_pct: Math.round(r30 * 100) / 100,
    relative_30d_vs_sol_pct: Math.round((r30 - sol30d) * 100) / 100,
    trend_vs_sma30_pct: sma30 ? Math.round((price / sma30 - 1) * 10000) / 100 : null,
    circulating_ratio: circRatio === null ? null : Math.round(circRatio * 1000) / 1000,
    legs: {
      relative_strength: Math.round(rel * 1000) / 1000,
      trend: Math.round(trend * 1000) / 1000,
      liquidity: Math.round(liq * 1000) / 1000,
      value: Math.round(value * 1000) / 1000,
    },
    score,
    signal,
    mint_verified: mintVerified,
    risk_flags: flags,
  };
}

/** 30-day simple moving average from a market_chart prices array. */
export function sma30(prices) {
  if (!prices || prices.length === 0) return null;
  const day = 86_400_000;
  const last = prices[prices.length - 1][0];
  const cut = last - 30 * day;
  const window = prices.filter(([t]) => t >= cut).map(([, p]) => p);
  if (window.length === 0) return null;
  return window.reduce((a, b) => a + b, 0) / window.length;
}

/** Daily closes from a market_chart prices array (one close per UTC day). */
export function dailyCloses(prices) {
  const byDay = new Map();
  for (const [t, p] of prices) {
    const day = new Date(t).toISOString().slice(0, 10);
    byDay.set(day, p); // last price of the day wins
  }
  return [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, close]) => ({ date, close }));
}

/** Daily bars from a market_chart: close, 24h volume and market cap per UTC day. */
export function dailyBars(chart) {
  const byDay = new Map();
  const put = (arr, key) => {
    if (!arr) return;
    for (const [t, v] of arr) {
      const day = new Date(t).toISOString().slice(0, 10);
      const row = byDay.get(day) || {};
      row[key] = v;
      byDay.set(day, row);
    }
  };
  put(chart.prices, 'close');
  put(chart.total_volumes, 'volume');
  put(chart.market_caps, 'mcap');
  return [...byDay.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([date, r]) => ({ date, close: r.close ?? null, volume: r.volume ?? 0, mcap: r.mcap ?? 0 }))
    .filter((d) => d.close !== null);
}
