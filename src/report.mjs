// Static dashboard for Solana Radar Trader.
//
// One self-contained HTML page (no network, no framework): the screener, the
// backtest with its equity curve, and the position sizer. The same data is
// written next to it as data.js so anyone can recompute the numbers.

const fmtUsd = (n) => {
  if (n === null || n === undefined) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(2)}K`;
  if (abs >= 1) return `$${n.toFixed(2)}`;
  if (abs >= 0.01) return `$${n.toFixed(4)}`;
  return `$${Number(n.toPrecision(3))}`;
};

const fmtPct = (n, digits = 1) => (n === null || n === undefined ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`);

function equitySvg(strategy, bench) {
  const W = 760;
  const H = 260;
  const pad = { l: 48, r: 12, t: 12, b: 24 };
  const norm = (curve) => {
    const start = curve[0]?.equity || 1;
    return curve.map((p) => p.equity / start);
  };
  const s = norm(strategy);
  const b = norm(bench);
  const all = [...s, ...b];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const x = (i, n) => pad.l + (i / Math.max(n - 1, 1)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - min) / span) * (H - pad.t - pad.b);
  const line = (vals) => vals.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i, vals.length).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const v = min + f * span;
    return `<line x1="${pad.l}" y1="${y(v)}" x2="${W - pad.r}" y2="${y(v)}" stroke="#e5e7eb"/><text x="${pad.l - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#6b7280">${Math.round(v * 100)}%</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Equity curve, strategy vs buy and hold SOL">
    ${grid}
    <path d="${line(b)}" fill="none" stroke="#9ca3af" stroke-width="2" stroke-dasharray="5 4"/>
    <path d="${line(s)}" fill="none" stroke="#2563eb" stroke-width="2.5"/>
    <text x="${W - pad.r}" y="${y(s[s.length - 1]) - 6}" text-anchor="end" font-size="12" font-weight="700" fill="#2563eb">Strategy ${Math.round(s[s.length - 1] * 100)}%</text>
    <text x="${W - pad.r}" y="${y(b[b.length - 1]) + 16}" text-anchor="end" font-size="12" fill="#6b7280">Buy &amp; hold SOL ${Math.round(b[b.length - 1] * 100)}%</text>
  </svg>`;
}

export function buildDashboard({ screen, backtest, sizes, meta }) {
  const top = screen.rows.slice(0, 20);
  const strong = screen.rows.filter((r) => r.signal === 'strong').length;
  const watch = screen.rows.filter((r) => r.signal === 'watch').length;
  const b = backtest;
  const bench = b.benchmark_sol;

  const screenRows = top
    .map(
      (r) => `<tr>
        <td>${r.rank}</td>
        <td><strong>${r.name}</strong> <span class="sym">${r.symbol.toUpperCase()}</span></td>
        <td class="num">${fmtUsd(r.price)}</td>
        <td class="num">${fmtPct(r.change_30d_pct)}</td>
        <td class="num">${fmtPct(r.relative_30d_vs_sol_pct)}</td>
        <td class="num">${fmtPct(r.trend_vs_sma30_pct)}</td>
        <td class="num">${(r.turnover_24h * 100).toFixed(2)}%</td>
        <td class="num"><strong>${r.score}</strong></td>
        <td><span class="pill ${r.signal}">${r.signal}</span></td>
        <td>${r.mint_verified ? '✓ verified' : '—'}${r.risk_flags.length ? `<br><span class="flags">${r.risk_flags.join(', ')}</span>` : ''}</td>
      </tr>`,
    )
    .join('');

  const excludedByReason = {};
  for (const e of screen.excluded || []) excludedByReason[e.reason] = (excludedByReason[e.reason] || 0) + 1;
  const excludedLine = Object.entries(excludedByReason)
    .map(([reason, n]) => `${n} ${reason}`)
    .join(' · ');
  const excludedNote = screen.excluded?.length
    ? `<p class="sub">Excluded from the ranking (${screen.excluded.length} of ${screen.universe}): ${excludedLine}. Pegged assets are left out because their "strength vs SOL" is an artefact of the peg, and a token ranks only if it has a Solana mint in its CoinGecko record.</p>`
    : '';

  const sizeRows = sizes.rows
    .map(
      (r) => `<tr>
        <td><strong>${r.name}</strong> <span class="sym">${r.symbol.toUpperCase()}</span></td>
        <td class="num">$${r.entry_usd}</td>
        <td class="num">$${r.stop_usd}</td>
        <td class="num">${r.stop_distance_pct}%</td>
        <td class="num">${r.shares.toLocaleString()}</td>
        <td class="num"><strong>$${r.size_usd.toLocaleString()}</strong></td>
        <td class="num">${r.size_pct_of_account}%</td>
        <td>${r.caps.join('; ') || '—'}</td>
      </tr>`,
    )
    .join('');

  const nameOf = {};
  for (const r of screen.rows) nameOf[r.id] = `${r.name} <span class="sym">${r.symbol.toUpperCase()}</span>`;
  const sig = (n) => Number(n.toPrecision(6));
  const tradeRows = b.trade_log
    .slice(-12)
    .reverse()
    .map(
      (t) => `<tr>
        <td>${t.date}</td><td>${nameOf[t.id] || t.id}</td><td>${t.side}</td><td>${t.reason}</td>
        <td class="num">$${sig(t.price).toLocaleString()}</td><td class="num">${t.proceeds >= 0 ? '+' : ''}$${t.proceeds.toLocaleString()}</td>
      </tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Solana Radar Trader — CoinGecko-powered screener, backtester &amp; sizer</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; margin: 0; background: #f9fafb; color: #111827; }
  header { background: #111827; color: #fff; padding: 28px 24px; }
  header h1 { margin: 0 0 6px; font-size: 28px; }
  header p { margin: 4px 0; color: #d1d5db; }
  main { max-width: 1080px; margin: 0 auto; padding: 24px; }
  section { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 20px; margin-bottom: 20px; }
  h2 { margin: 0 0 4px; font-size: 20px; }
  .sub { color: #6b7280; margin: 0 0 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid #e5e7eb; text-align: left; }
  th { color: #6b7280; font-weight: 600; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .sym { color: #6b7280; font-size: 12px; }
  .pill { display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; }
  .pill.strong { background: #dcfce7; color: #166534; }
  .pill.watch { background: #dbeafe; color: #1e40af; }
  .pill.neutral { background: #f3f4f6; color: #374151; }
  .pill.avoid { background: #fee2e2; color: #991b1b; }
  .pill.skip { background: #f3f4f6; color: #9ca3af; }
  .flags { color: #b45309; font-size: 12px; }
  .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 12px 0; }
  .metric { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 10px; padding: 12px; }
  .metric .v { font-size: 22px; font-weight: 800; }
  .metric .k { color: #6b7280; font-size: 12px; }
  .good { color: #166534; } .bad { color: #991b1b; }
  footer { color: #6b7280; font-size: 13px; padding: 0 24px 24px; max-width: 1080px; margin: 0 auto; }
  code { background: #f3f4f6; padding: 1px 5px; border-radius: 4px; }
</style>
</head>
<body>
<header>
  <h1>Solana Radar Trader</h1>
  <p>CoinGecko-powered screener, backtester and position sizer for Solana-ecosystem tokens.</p>
  <p>Snapshot ${screen.as_of} · ${screen.universe} tokens screened · ${strong} strong · ${watch} watch · SOL 30d ${fmtPct(screen.sol_30d_pct)}</p>
</header>
<main>
  <section id="screen">
    <h2>Screener — radar-3 scores</h2>
    <p class="sub">Score 0–100 from relative strength vs SOL (35%), trend vs 30d average (30%), liquidity (20%) and value — circulating ratio (15%). Mint verified onchain via the public Solana RPC. Data: CoinGecko.</p>
    ${excludedNote}
    <table>
      <thead><tr><th>#</th><th>Token</th><th class="num">Price</th><th class="num">30d</th><th class="num">vs SOL</th><th class="num">vs SMA30</th><th class="num">Turnover</th><th class="num">Score</th><th>Signal</th><th>Onchain / flags</th></tr></thead>
      <tbody>${screenRows}</tbody>
    </table>
  </section>

  <section id="backtest">
    <h2>Backtest — weekly top-5 rotation, ${b.window.start} → ${b.window.end}</h2>
    <p class="sub">Rules: hold the top 5 scored tokens, equal weight, weekly rebalance; 15% stop-loss; 8% portfolio drawdown brake; 0.30% fee per trade. Benchmark: buy &amp; hold SOL. No leverage, no shorting.</p>
    <div class="metrics">
      <div class="metric"><div class="v ${b.total_return_pct >= 0 ? 'good' : 'bad'}">${fmtPct(b.total_return_pct)}</div><div class="k">Strategy total return</div></div>
      <div class="metric"><div class="v ${bench.total_return_pct >= 0 ? 'good' : 'bad'}">${fmtPct(bench.total_return_pct)}</div><div class="k">Buy &amp; hold SOL</div></div>
      <div class="metric"><div class="v">$${b.final_equity_usd.toLocaleString()}</div><div class="k">Final equity ($${b.start_cash_usd.toLocaleString()} start)</div></div>
      <div class="metric"><div class="v">${fmtPct(b.max_drawdown_pct)}</div><div class="k">Max drawdown</div></div>
      <div class="metric"><div class="v">${b.sharpe_daily}</div><div class="k">Sharpe (daily, annualised)</div></div>
      <div class="metric"><div class="v">${b.trades}</div><div class="k">Trades (${b.stop_loss_exits} stops, ${b.brake_exits} brake exits)</div></div>
    </div>
    ${equitySvg(b.equity_curve, bench.equity_curve)}
    <h3>Recent trades</h3>
    <table>
      <thead><tr><th>Date</th><th>Token</th><th>Side</th><th>Reason</th><th class="num">Price</th><th class="num">Cash flow</th></tr></thead>
      <tbody>${tradeRows}</tbody>
    </table>
  </section>

  <section id="sizer">
    <h2>Position sizer — $${sizes.account_usd.toLocaleString()} account, ${sizes.risk_pct * 100}% risk per trade</h2>
    <p class="sub">ATR(14) stop at entry − 1.5 × ATR. Size = risk ÷ stop distance, capped at 10% of the account and 5% of 24h volume.</p>
    <table>
      <thead><tr><th>Token</th><th class="num">Entry</th><th class="num">Stop</th><th class="num">Stop dist.</th><th class="num">Shares</th><th class="num">Size</th><th class="num">% of account</th><th>Caps hit</th></tr></thead>
      <tbody>${sizeRows}</tbody>
    </table>
  </section>

  <section id="method">
    <h2>How it works</h2>
    <p><strong>CoinGecko API:</strong> <code>/coins/markets</code> (Solana-ecosystem universe), <code>/coins/{id}/market_chart</code> (180d history for scores and backtest), <code>/coins/{id}/ohlc</code> (ATR for the sizer), <code>/coins/{id}</code> (Solana mint addresses). No key needed; set <code>COINGECKO_API_KEY</code> to use an Analyst key for higher limits and the onchain endpoints.</p>
    <p><strong>Solana:</strong> every screened mint is verified onchain through the public Solana RPC (<code>getAccountInfo</code> + <code>getTokenSupply</code>) — a token whose mint does not exist on Solana is flagged, never scored as verified. The universe is Solana-ecosystem tokens only.</p>
    <p><strong>Risk, stated plainly:</strong> this is a research tool, not financial advice. The backtest is one 180-day window; past rotation returns do not predict the next window. Fees are assumed at 0.30% per trade; real fills on low-liquidity tokens cost more. Never size a position above what you can afford to lose.</p>
    <p>Data: CoinGecko. Built during the Superteam Earn Long Tail hackathon (1–15 Dec 2026). Run it yourself: <code>npm run all</code> — see the README.</p>
  </section>
</main>
<footer>
  <p>Solana Radar Trader · MIT licensed · Data: CoinGecko · Solana onchain checks via the public Solana RPC. Not financial advice.</p>
</footer>
</body>
</html>`;
}
