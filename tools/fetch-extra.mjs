// One-off: extend the 7 Dec snapshot with more Solana-native tokens so the
// screener and backtest cover the tokens traders actually trade (BONK, WIF,
// PYTH, JTO, RAY, ORCA) — the top-15 by market cap is dominated by staked
// SOL, RWA funds and cross-chain assets. Also re-verifies the four
// Token-2022 mints the first pass marked unverified.
// Usage: node tools/fetch-extra.mjs

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cg from '../src/coingecko.mjs';
import * as sol from '../src/solana.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SNAP = join(ROOT, 'data', 'snapshot-20261207');
const EXTRA = ['dogwifcoin', 'pyth-network', 'jito-governance-token', 'raydium'];
const REVERIFY = ['hashnote-usyc', 'pax-gold', 'pump-fun', 'superstate-short-duration-us-government-securities-fund-ustb'];

const saveJson = (path, obj) => writeFileSync(path, `${JSON.stringify(obj, null, 2)}\n`);
const loadJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

const meta = loadJson(join(SNAP, 'meta.json'));
const verified = loadJson(join(SNAP, 'solana.json'));
verified.solana = { mint: null, verified: true, note: 'native SOL, no mint' };

const mintJobs = [];
for (const id of EXTRA) {
  const chart = await cg.marketChart(id, 180);
  saveJson(join(SNAP, 'charts', `${id}.json`), { id, ...chart });
  console.log(`  chart ${id}: ${chart.prices.length} points`);
  const candles = await cg.ohlc(id, 30);
  saveJson(join(SNAP, 'ohlc', `${id}.json`), { id, candles });
  console.log(`  ohlc ${id}: ${candles.length} candles`);
  const detail = await cg.coinDetail(id);
  saveJson(join(SNAP, 'coins', `${id}.json`), {
    id,
    name: detail.name,
    categories: detail.categories,
    platforms: detail.platforms,
  });
  const mint = detail.platforms?.solana;
  if (mint) {
    mintJobs.push(
      sol.verifyMint(mint).then((v) => {
        verified[id] = v;
        console.log(`  mint ${id} ${mint.slice(0, 8)}… verified=${v.verified}${v.program ? ` (${v.program})` : ''}`);
      }),
    );
  } else {
    verified[id] = { mint: null, verified: false, error: 'no Solana mint in CoinGecko record' };
  }
}

// Re-verify the Token-2022 mints with the fixed verifier.
for (const id of REVERIFY) {
  const coinPath = join(SNAP, 'coins', `${id}.json`);
  if (!existsSync(coinPath)) continue;
  const coin = loadJson(coinPath);
  const mint = coin.platforms?.solana;
  if (!mint) continue;
  mintJobs.push(
    sol.verifyMint(mint).then((v) => {
      verified[id] = v;
      console.log(`  re-verify ${id}: verified=${v.verified}${v.program ? ` (${v.program})` : ''}`);
    }),
  );
}
await Promise.all(mintJobs);
saveJson(join(SNAP, 'solana.json'), verified);

meta.chart_ids = [...new Set([...meta.chart_ids, ...EXTRA])];
meta.ohlc_ids = [...new Set([...meta.ohlc_ids, ...EXTRA])];
saveJson(join(SNAP, 'meta.json'), meta);
console.log('extra snapshot saved');
