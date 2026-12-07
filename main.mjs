// CLI for Solana Radar Trader: fetch, screen, backtest, size, report, all.
//
//   node main.mjs fetch     — pull CoinGecko data into data/snapshot-YYYYMMDD/
//   node main.mjs screen    — score the universe from the snapshot
//   node main.mjs backtest  — run the walk-forward backtest on the snapshot
//   node main.mjs size      — ATR position sizes for the top signals
//   node main.mjs report    — build the static dashboard in out/
//   node main.mjs all       — everything, in order
//
// fetch needs the network (CoinGecko + Solana RPC). Every other command is
// deterministic and works offline from the saved snapshot, so the numbers in
// the report reproduce exactly.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cg from './src/coingecko.mjs';
import * as sol from './src/solana.mjs';
import { scoreToken, sma30, dailyBars, isStable, isWrapped } from './src/score.mjs';
import { backtest, benchmark } from './src/backtest.mjs';
import { atr, sizePosition } from './src/sizer.mjs';
import { buildDashboard } from './src/report.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)));
const SNAP = join(ROOT, 'data', 'snapshot-20261207');
const OUT = join(ROOT, 'out');
const ACCOUNT_USD = Number(process.env.ACCOUNT_USD || 10000);
const RISK_PCT = Number(process.env.RISK_PCT || 0.01);
const CHART_IDS = 15; // how many tokens get 180d charts for the backtest
const OHLC_IDS = 8; // how many tokens get 30d OHLC for the sizer

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);

function loadJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function saveJson(path, obj) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(obj, null, 2)}\n`);
}

async function cmdFetch() {
  mkdirSync(SNAP, { recursive: true });
  console.log(`fetching CoinGecko data (API key: ${cg.hasApiKey() ? 'set' : 'not set — free no-key endpoints only'})`);
  const markets = await cg.marketsSolana(100);
  saveJson(join(SNAP, 'markets.json'), markets);
  console.log(`  markets: ${markets.length} Solana-ecosystem tokens`);

  const tradable = markets.filter((r) => !isStable(r) && !isWrapped(r));
  const top = tradable.slice(0, CHART_IDS);
  const solRow = markets.find((r) => r.id === 'solana');
  const ids = [...new Set(['solana', ...top.map((r) => r.id)])];
  console.log(`  chart universe: ${ids.length} tokens (SOL + top ${top.length} tradable)`);

  for (const id of ids) {
    const chart = await cg.marketChart(id, 180);
    saveJson(join(SNAP, 'charts', `${id}.json`), { id, ...chart });
    console.log(`  chart ${id}: ${chart.prices.length} points`);
  }

  const ohlcIds = top.slice(0, OHLC_IDS).map((r) => r.id);
  for (const id of ohlcIds) {
    const candles = await cg.ohlc(id, 30);
    saveJson(join(SNAP, 'ohlc', `${id}.json`), { id, candles });
    console.log(`  ohlc ${id}: ${candles.length} candles`);
  }

  // Mint addresses + onchain verification via the public Solana RPC.
  // CoinGecko calls stay sequential (rate spacing); the RPC verifications
  // run in parallel so the whole step takes seconds, not minutes.
  const verified = { solana: { mint: null, verified: true, note: 'native SOL, no mint' } };
  const mintJobs = [];
  for (const row of top.slice(0, 10)) {
    const detail = await cg.coinDetail(row.id);
    saveJson(join(SNAP, 'coins', `${row.id}.json`), {
      id: row.id,
      name: row.name,
      categories: detail.categories,
      platforms: detail.platforms,
    });
    const mint = detail.platforms?.solana;
    if (mint) {
      mintJobs.push(
        sol.verifyMint(mint).then((v) => {
          verified[row.id] = v;
          console.log(`  mint ${row.symbol} ${mint.slice(0, 8)}… verified=${v.verified}${v.program ? ` (${v.program})` : ''} decimals=${v.decimals}`);
        }),
      );
    } else {
      verified[row.id] = { mint: null, verified: false, error: 'no Solana mint in CoinGecko record' };
      console.log(`  mint ${row.symbol}: none in CoinGecko record`);
    }
  }
  await Promise.all(mintJobs);
  saveJson(join(SNAP, 'solana.json'), verified);

  // Onchain pools need a key; try only when one is set.
  if (cg.hasApiKey()) {
    try {
      const pools = await cg.solanaPools(1);
      saveJson(join(SNAP, 'pools.json'), pools.data.slice(0, 20));
      console.log(`  pools: ${pools.data.length} Solana pools (key mode)`);
    } catch (e) {
      console.log(`  pools: skipped (${e.message})`);
    }
  } else {
    console.log('  pools: skipped — onchain endpoints need COINGECKO_API_KEY');
  }

  saveJson(join(SNAP, 'meta.json'), {
    as_of: today(),
    source: 'CoinGecko public API (no key) + Solana public RPC',
    api_key: cg.hasApiKey(),
    markets: markets.length,
    chart_ids: ids,
    ohlc_ids: ohlcIds,
    sol_30d_pct: solRow?.price_change_percentage_30d_in_currency ?? null,
  });
  console.log(`snapshot saved to ${SNAP}`);
}

async function cmdScreen() {
  const markets = loadJson(join(SNAP, 'markets.json'));
  const meta = loadJson(join(SNAP, 'meta.json'));
  const verified = existsSync(join(SNAP, 'solana.json')) ? loadJson(join(SNAP, 'solana.json')) : {};
  const sol30d = meta.sol_30d_pct ?? 0;
  // A token ranks only if it has a Solana mint in its CoinGecko record
  // (SOL itself is native). Everything else is listed as excluded, with the
  // reason, so the board never ranks a token that is not on Solana.
  const mintOf = (id) => {
    if (id === 'solana') return 'native';
    const p = join(SNAP, 'coins', `${id}.json`);
    if (!existsSync(p)) return null;
    return loadJson(p).platforms?.solana || null;
  };
  const rows = [];
  const excluded = [];
  for (const row of markets) {
    if (isStable(row) || isWrapped(row)) {
      excluded.push({ id: row.id, symbol: row.symbol, name: row.name, reason: isStable(row) ? 'pegged / cash-like asset' : 'wrapped asset' });
      continue;
    }
    if (!mintOf(row.id)) {
      excluded.push({ id: row.id, symbol: row.symbol, name: row.name, reason: 'no Solana mint in CoinGecko record' });
      continue;
    }
    let sma = null;
    const chartPath = join(SNAP, 'charts', `${row.id}.json`);
    if (existsSync(chartPath)) {
      const chart = loadJson(chartPath);
      sma = sma30(chart.prices);
    }
    const mintVerified = verified[row.id]?.verified === true;
    rows.push(scoreToken(row, sol30d, sma, mintVerified));
  }
  rows.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  const out = {
    as_of: meta.as_of,
    source: meta.source,
    sol_30d_pct: sol30d,
    universe: markets.length,
    ranked: rows.length,
    excluded,
    rows: rows.map((r, i) => ({ rank: i + 1, ...r })),
  };
  saveJson(join(OUT, 'screen.json'), out);
  console.log(`screen: ${out.universe} tokens, ${out.ranked} ranked, ${excluded.length} excluded, top: ${out.rows[0]?.name} (${out.rows[0]?.score})`);
  for (const r of out.rows.slice(0, 10)) {
    console.log(`  #${r.rank} ${r.symbol.toUpperCase().padEnd(8)} score ${String(r.score).padStart(5)} ${r.signal.padEnd(7)} 30d ${String(r.change_30d_pct).padStart(7)}% vs SOL ${String(r.relative_30d_vs_sol_pct).padStart(7)}% ${r.risk_flags.join(', ')}`);
  }
}

async function cmdBacktest() {
  const meta = loadJson(join(SNAP, 'meta.json'));
  const series = new Map();
  for (const f of readdirSync(join(SNAP, 'charts'))) {
    if (!f.endsWith('.json')) continue;
    const chart = loadJson(join(SNAP, 'charts', f));
    series.set(chart.id, dailyBars(chart));
  }
  const markets = loadJson(join(SNAP, 'markets.json'));
  const hasMint = (id) => {
    if (id === 'solana') return true;
    const p = join(SNAP, 'coins', `${id}.json`);
    return existsSync(p) && !!loadJson(p).platforms?.solana;
  };
  const universe = markets
    .filter((r) => !isStable(r) && !isWrapped(r) && series.has(r.id) && r.id !== 'solana' && hasMint(r.id))
    .slice(0, 12)
    .map((r) => r.id);
  const result = backtest(series, universe, { startCash: ACCOUNT_USD });
  const bench = benchmark(series, 'solana', ACCOUNT_USD);
  const out = { ...result, benchmark_sol: bench, meta: { as_of: meta.as_of, universe } };
  saveJson(join(OUT, 'backtest.json'), out);
  console.log(`backtest ${result.window.start} → ${result.window.end} (${result.window.days} days)`);
  console.log(`  strategy: $${ACCOUNT_USD} → $${result.final_equity_usd} (${result.total_return_pct}%), max DD ${result.max_drawdown_pct}%, Sharpe ${result.sharpe_daily}, ${result.trades} trades`);
  console.log(`  buy & hold SOL: $${ACCOUNT_USD} → $${bench.final_equity_usd} (${bench.total_return_pct}%), max DD ${bench.max_drawdown_pct}%`);
}

async function cmdSize() {
  const screen = loadJson(join(OUT, 'screen.json'));
  const rows = [];
  for (const row of screen.rows) {
    if (row.signal !== 'strong' && row.signal !== 'watch') continue;
    const ohlcPath = join(SNAP, 'ohlc', `${row.id}.json`);
    if (!existsSync(ohlcPath)) continue;
    const { candles } = loadJson(ohlcPath);
    const a = atr(candles, 14);
    if (a === null) continue;
    const sized = sizePosition({
      price: row.price,
      atr: a,
      accountUsd: ACCOUNT_USD,
      riskPct: RISK_PCT,
      volume24hUsd: row.volume_24h,
    });
    if (sized) rows.push({ ...row, ...sized });
    if (rows.length >= 8) break;
  }
  const out = { as_of: screen.as_of, account_usd: ACCOUNT_USD, risk_pct: RISK_PCT, rows };
  saveJson(join(OUT, 'sizes.json'), out);
  console.log(`sizer: ${rows.length} positions for a $${ACCOUNT_USD} account at ${RISK_PCT * 100}% risk/trade`);
  for (const r of rows) {
    console.log(`  ${r.symbol.toUpperCase().padEnd(8)} entry $${r.entry_usd} stop $${r.stop_usd} size $${r.size_usd} (${r.size_pct_of_account}% of account) ${r.caps.join('; ')}`);
  }
}

async function cmdReport() {
  const screen = loadJson(join(OUT, 'screen.json'));
  const backtest = loadJson(join(OUT, 'backtest.json'));
  const sizes = loadJson(join(OUT, 'sizes.json'));
  const meta = loadJson(join(SNAP, 'meta.json'));
  const html = buildDashboard({ screen, backtest, sizes, meta });
  mkdirSync(join(OUT, 'dashboard'), { recursive: true });
  writeFileSync(join(OUT, 'dashboard', 'index.html'), html);
  writeFileSync(
    join(OUT, 'dashboard', 'data.js'),
    `window.SOLANA_RADAR=${JSON.stringify({ screen, backtest, sizes, meta })};\n`,
  );
  console.log(`dashboard written to ${join(OUT, 'dashboard', 'index.html')}`);
}

const cmd = process.argv[2] || 'all';
if (cmd === 'fetch') await cmdFetch();
else if (cmd === 'screen') await cmdScreen();
else if (cmd === 'backtest') await cmdBacktest();
else if (cmd === 'size') await cmdSize();
else if (cmd === 'report') await cmdReport();
else if (cmd === 'all') {
  await cmdFetch();
  await cmdScreen();
  await cmdBacktest();
  await cmdSize();
  await cmdReport();
} else {
  console.error(`unknown command: ${cmd} (fetch|screen|backtest|size|report|all)`);
  process.exit(1);
}
