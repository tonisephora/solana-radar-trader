// One-off: fetch the CoinGecko coin detail (incl. the Solana mint address)
// for every token in the markets snapshot, and verify each mint onchain.
// The screener ranks only tokens with a Solana mint, so this pass is what
// makes the universe genuinely Solana.
// Usage: node tools/fetch-mints.mjs
// Cost: ~100 CoinGecko calls (rate-spaced ~1.5 s) + parallel Solana RPC.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cg from '../src/coingecko.mjs';
import * as sol from '../src/solana.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SNAP = join(ROOT, 'data', 'snapshot-20261207');
const saveJson = (path, obj) => writeFileSync(path, `${JSON.stringify(obj, null, 2)}\n`);
const loadJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

const markets = loadJson(join(SNAP, 'markets.json'));
const verified = existsSync(join(SNAP, 'solana.json')) ? loadJson(join(SNAP, 'solana.json')) : {};
verified.solana = { mint: null, verified: true, note: 'native SOL, no mint' };

const mints = [];
let fetched = 0;
for (const row of markets) {
  const coinPath = join(SNAP, 'coins', `${row.id}.json`);
  let coin;
  if (existsSync(coinPath)) {
    coin = loadJson(coinPath);
  } else {
    const detail = await cg.coinDetail(row.id);
    coin = { id: row.id, name: detail.name, categories: detail.categories, platforms: detail.platforms };
    saveJson(coinPath, coin);
    fetched++;
    if (fetched % 20 === 0) console.log(`  details: ${fetched} fetched`);
  }
  const mint = coin.platforms?.solana;
  if (mint && !verified[row.id]) mints.push({ id: row.id, symbol: row.symbol, mint });
}
console.log(`details done (${fetched} new), ${mints.length} mints to verify`);

// Verify in batches of 10 in parallel.
for (let i = 0; i < mints.length; i += 10) {
  const batch = mints.slice(i, i + 10);
  await Promise.all(
    batch.map(({ id, symbol, mint }) =>
      sol.verifyMint(mint).then((v) => {
        verified[id] = v;
      }),
    ),
  );
  console.log(`  verified ${Math.min(i + 10, mints.length)}/${mints.length}`);
}
saveJson(join(SNAP, 'solana.json'), verified);

const withMint = markets.filter((r) => {
  if (r.id === 'solana') return true;
  const p = join(SNAP, 'coins', `${r.id}.json`);
  return existsSync(p) && !!loadJson(p).platforms?.solana;
}).length;
const verifiedCount = Object.values(verified).filter((v) => v.verified).length;
console.log(`tokens with a Solana mint: ${withMint}/${markets.length}; verified onchain: ${verifiedCount}`);
const meta = loadJson(join(SNAP, 'meta.json'));
meta.mint_count = withMint;
meta.verified_count = verifiedCount;
saveJson(join(SNAP, 'meta.json'), meta);
console.log('mints saved');
