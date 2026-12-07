// One-off: fetch 30d OHLC for the top-ranked screener signals that lack it,
// so the position sizer can size them. Reads out/screen.json.
// Usage: node tools/fetch-ohlc-top.mjs

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cg from '../src/coingecko.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SNAP = join(ROOT, 'data', 'snapshot-20261207');
const screen = JSON.parse(readFileSync(join(ROOT, 'out', 'screen.json'), 'utf8'));

const top = screen.rows.filter((r) => r.signal === 'strong' || r.signal === 'watch').slice(0, 12);
let n = 0;
for (const row of top) {
  const path = join(SNAP, 'ohlc', `${row.id}.json`);
  if (existsSync(path)) continue;
  const candles = await cg.ohlc(row.id, 30);
  writeFileSync(path, `${JSON.stringify({ id: row.id, candles }, null, 2)}\n`);
  n++;
  console.log(`  ohlc ${row.id}: ${candles.length} candles`);
}
console.log(`fetched ${n} new OHLC series`);
