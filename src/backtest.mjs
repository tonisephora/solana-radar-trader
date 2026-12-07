// Walk-forward backtester for Solana Radar Trader.
//
// Rules (fixed, no fitting to the result — the parameters are stated here and
// in the README, and the same code runs the live screen):
//
//   Universe: the top N non-stable Solana-ecosystem tokens by market cap at
//   the snapshot date, plus SOL itself as the benchmark.
//   Signal:   the radar-3 score, recomputed daily from trailing data.
//   Entry:    weekly rebalance (every 7 days): hold the top 5 scored tokens,
//             equal weight, only tokens scoring >= 55 ("watch" or better).
//   Exit:     a position is sold in full when it falls 15% below its entry
//             (stop-loss, checked on the daily close) or when it drops out
//             of the top 8 at a rebalance.
//   Brake:    if portfolio equity falls 8% below its peak, liquidate
//             everything to cash and take no new entries for 7 days.
//   Costs:    0.30% fee on every buy and sell (a Solana DEX taker fee plus
//             slippage allowance). No leverage, no shorting.
//
// The benchmark is buy-and-hold SOL over the same window. The report shows
// both, so a good-looking return that merely rides SOL is visible as such.
//
// All arithmetic is on daily closes from the saved snapshot, so the run is
// deterministic: same snapshot in, same numbers out.

const FEE = 0.003;
const STOP_PCT = 0.15;
const BRAKE_PCT = 0.08;
const BRAKE_COOLDOWN_DAYS = 7;
const TOP_HOLD = 5;
const TOP_KEEP = 8;
const MIN_SCORE = 55;

/**
 * @param {Map<string, {date, close}[]>} series - daily closes per coin id
 * @param {string[]} universe - coin ids to trade (SOL excluded from holdings)
 * @param {object} opts - { startCash, rebalanceEveryDays }
 */
export function backtest(series, universe, opts = {}) {
  const startCash = opts.startCash ?? 10000;
  const rebalanceEvery = opts.rebalanceEveryDays ?? 7;

  // Align on the common date axis.
  const dates = [...series.values()].flatMap((s) => s.map((d) => d.date));
  const axis = [...new Set(dates)].sort();
  const priceAt = (id, date) => {
    const s = series.get(id);
    if (!s) return null;
    // Last close on or before `date`.
    let lo = null;
    for (const d of s) {
      if (d.date <= date) lo = d.close;
      else break;
    }
    return lo;
  };

  let cash = startCash;
  /** id -> { shares, entry, peak } */
  const positions = new Map();
  let peak = startCash;
  let brakeUntil = null;
  const trades = [];
  const equityCurve = [];
  let lastRebalance = null;

  const equity = (date) => {
    let v = cash;
    for (const [id, p] of positions) {
      const px = priceAt(id, date);
      if (px !== null) v += p.shares * px;
    }
    return v;
  };

  for (const date of axis) {
    // 1. Stop-losses on the daily close.
    for (const [id, p] of [...positions]) {
      const px = priceAt(id, date);
      if (px === null) continue;
      if (px > p.peak) p.peak = px;
      if (px <= p.entry * (1 - STOP_PCT)) {
        const proceeds = p.shares * px * (1 - FEE);
        cash += proceeds;
        trades.push({ date, id, side: 'SELL', reason: 'stop-loss -15%', price: px, proceeds: round2(proceeds) });
        positions.delete(id);
      }
    }

    // 2. Drawdown brake (only while invested — cash has nothing to brake).
    // After a brake liquidation the high-water mark resets to the
    // post-liquidation equity; otherwise the brake would re-trigger every
    // day forever, because cash can never climb back to the old peak.
    const eq = equity(date);
    if (eq > peak) peak = eq;
    if (brakeUntil && date < brakeUntil) {
      equityCurve.push({ date, equity: round2(eq) });
      continue;
    }
    if (positions.size > 0 && peak > 0 && eq < peak * (1 - BRAKE_PCT)) {
      for (const [id, p] of [...positions]) {
        const px = priceAt(id, date);
        if (px === null) continue;
        const proceeds = p.shares * px * (1 - FEE);
        cash += proceeds;
        trades.push({ date, id, side: 'SELL', reason: 'drawdown brake -8%', price: px, proceeds: round2(proceeds) });
      }
      positions.clear();
      peak = equity(date);
      brakeUntil = addDays(date, BRAKE_COOLDOWN_DAYS);
      equityCurve.push({ date, equity: round2(equity(date)) });
      continue;
    }

    // 3. Weekly rebalance on radar-3 scores.
    const dayIndex = axis.indexOf(date);
    if (lastRebalance === null || dayIndex - lastRebalance >= rebalanceEvery) {
      lastRebalance = dayIndex;
      const scored = [];
      for (const id of universe) {
        const score = scoreAt(series, id, date);
        if (score !== null) scored.push({ id, score });
      }
      scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
      const keep = new Set(scored.slice(0, TOP_KEEP).map((s) => s.id));
      const buy = scored.filter((s) => s.score >= MIN_SCORE).slice(0, TOP_HOLD);
      const buySet = new Set(buy.map((s) => s.id));

      // Sell anything that fell out of the top 8.
      for (const [id, p] of [...positions]) {
        if (!keep.has(id)) {
          const px = priceAt(id, date);
          if (px === null) continue;
          const proceeds = p.shares * px * (1 - FEE);
          cash += proceeds;
          trades.push({ date, id, side: 'SELL', reason: 'dropped out of top 8', price: px, proceeds: round2(proceeds) });
          positions.delete(id);
        }
      }
      // Equal-weight the buys across cash + current holdings.
      const total = equity(date);
      const target = buy.length > 0 ? total / buy.length : 0;
      for (const { id } of buy) {
        const px = priceAt(id, date);
        if (px === null || px <= 0) continue;
        const held = positions.has(id) ? positions.get(id).shares * px : 0;
        if (held >= target * 0.999) continue;
        const spend = Math.min(target - held, cash);
        if (spend <= 1) continue;
        const shares = (spend * (1 - FEE)) / px;
        cash -= spend;
        const prev = positions.get(id);
        positions.set(id, {
          shares: (prev?.shares ?? 0) + shares,
          entry: prev ? (prev.entry * (prev?.shares ?? 0) + px * shares) / ((prev?.shares ?? 0) + shares) : px,
          peak: Math.max(prev?.peak ?? 0, px),
        });
        trades.push({ date, id, side: 'BUY', reason: 'rebalance top 5', price: px, proceeds: round2(-spend) });
      }
    }
    equityCurve.push({ date, equity: round2(equity(date)) });
  }

  // Liquidate at the end for a clean final number.
  const lastDate = axis[axis.length - 1];
  for (const [id, p] of [...positions]) {
    const px = priceAt(id, lastDate);
    if (px === null) continue;
    const proceeds = p.shares * px * (1 - FEE);
    cash += proceeds;
    trades.push({ date: lastDate, id, side: 'SELL', reason: 'window end', price: px, proceeds: round2(proceeds) });
    positions.delete(id);
  }

  const finalEquity = round2(cash);
  // The curve's last point is the marked-to-market value before the
  // window-end exit; set it to the post-liquidation cash so the chart and
  // the reported final equity agree exactly.
  if (equityCurve.length > 0) equityCurve[equityCurve.length - 1].equity = finalEquity;
  const totalReturn = round4(finalEquity / startCash - 1);
  const maxDd = maxDrawdown(equityCurve);
  const sharpe = sharpeRatio(equityCurve);
  const wins = trades.filter((t) => t.side === 'SELL' && t.reason !== 'window end');
  const closedBuys = trades.filter((t) => t.side === 'BUY').length;

  return {
    window: { start: axis[0], end: lastDate, days: axis.length },
    start_cash_usd: startCash,
    final_equity_usd: finalEquity,
    total_return_pct: Math.round(totalReturn * 10000) / 100,
    max_drawdown_pct: Math.round(maxDd * 10000) / 100,
    sharpe_daily: Math.round(sharpe * 100) / 100,
    trades: trades.length,
    buys: closedBuys,
    sells: trades.length - closedBuys,
    stop_loss_exits: trades.filter((t) => t.reason === 'stop-loss -15%').length,
    brake_exits: trades.filter((t) => t.reason === 'drawdown brake -8%').length,
    equity_curve: equityCurve,
    trade_log: trades,
  };
}

/** Radar-3 score at one date, from trailing closes only (no lookahead).
 *  Uses the same legs as the live screen, except the value leg (circulating
 *  ratio) which market_chart does not carry — it is held at neutral (0) and
 *  the fact is stated in the README. */
function scoreAt(series, id, date) {
  const s = series.get(id);
  if (!s) return null;
  const idx = s.findIndex((d) => d.date === date);
  if (idx < 0) return null;
  const bars = s.slice(0, idx + 1);
  if (bars.length < 31) return null;
  const last = bars[bars.length - 1];
  const price = last.close;
  const r30 = price / bars[bars.length - 31].close - 1;
  const sma = bars.slice(-30).reduce((a, b) => a + b.close, 0) / 30;
  const trend = price / sma - 1;
  const turnover = last.mcap > 0 ? last.volume / last.mcap : 0;
  const liq = Math.tanh(turnover / 0.05);
  const sol = series.get('solana');
  let rel = 0;
  if (sol) {
    const sIdx = sol.findIndex((d) => d.date === date);
    if (sIdx >= 30) {
      const solR30 = sol[sIdx].close / sol[sIdx - 30].close - 1;
      rel = r30 - solR30;
    }
  }
  const raw = 0.35 * Math.tanh(rel / 0.25) + 0.3 * Math.tanh(trend / 0.15) + 0.2 * liq + 0.15 * 0;
  return Math.round((raw + 1) * 50 * 10) / 10;
}

/** Buy-and-hold benchmark over the same window. */
export function benchmark(series, id, startCash = 10000) {
  const s = series.get(id);
  if (!s || s.length < 2) return null;
  const first = s[0].close;
  const last = s[s.length - 1].close;
  const curve = s.map((d) => ({ date: d.date, equity: round2((startCash / first) * d.close) }));
  return {
    id,
    start: s[0].date,
    end: s[s.length - 1].date,
    final_equity_usd: round2((startCash / first) * last),
    total_return_pct: Math.round((last / first - 1) * 10000) / 100,
    max_drawdown_pct: Math.round(maxDrawdown(curve) * 10000) / 100,
    equity_curve: curve,
  };
}

function maxDrawdown(curve) {
  let peak = -Infinity;
  let worst = 0;
  for (const p of curve) {
    if (p.equity > peak) peak = p.equity;
    if (peak > 0) worst = Math.min(worst, p.equity / peak - 1);
  }
  return -worst;
}

function sharpeRatio(curve) {
  if (curve.length < 2) return 0;
  const rets = [];
  for (let i = 1; i < curve.length; i++) {
    const prev = curve[i - 1].equity;
    if (prev > 0) rets.push(curve[i].equity / prev - 1);
  }
  if (rets.length === 0) return 0;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length);
  return sd === 0 ? 0 : (mean / sd) * Math.sqrt(365);
}

function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const round2 = (n) => Math.round(n * 100) / 100;
const round4 = (n) => Math.round(n * 10000) / 10000;
