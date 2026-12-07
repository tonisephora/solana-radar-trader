// CoinGecko client for Solana Radar Trader.
//
// Uses the public CoinGecko API (api.coingecko.com/api/v3) with NO key by
// default. An optional key plugs in through COINGECKO_API_KEY: when it is set
// the client sends it as x-cg-pro-api-key (Analyst plan from the hackathon
// access form) which unlocks higher limits and the onchain endpoints; when it
// is absent the tool stays on the free no-key endpoints only.
//
// Free no-key endpoints used: /coins/markets, /coins/{id}/market_chart,
// /coins/{id}/ohlc, /coins/{id}, /coins/categories, /simple/price, /ping.
// The onchain (GeckoTerminal) endpoints answer 401 without a key, so the
// onchain pool scan is skipped unless a key is present — the Solana RPC
// client (src/solana.mjs) covers onchain verification instead.
//
// Rate limits: the no-key public API is roughly 10-30 calls/minute. Every
// call is spaced by at least 1.5 s and a 429 is retried with exponential
// backoff. All responses are cached under data/snapshot-*/ so a run is
// reproducible offline.

const BASE = 'https://api.coingecko.com/api/v3';
const MIN_GAP_MS = 1500;

let lastCall = 0;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function apiKey() {
  return process.env.COINGECKO_API_KEY || '';
}

export function hasApiKey() {
  return apiKey().length > 0;
}

/** One GET against the CoinGecko API, rate-spaced and retried on 429/5xx. */
export async function geckoGet(path, { tries = 4 } = {}) {
  const url = `${BASE}${path}`;
  for (let attempt = 1; attempt <= tries; attempt++) {
    const wait = MIN_GAP_MS - (Date.now() - lastCall);
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    const headers = { accept: 'application/json' };
    if (hasApiKey()) headers['x-cg-pro-api-key'] = apiKey();
    let res;
    try {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
    } catch (e) {
      if (attempt === tries) throw new Error(`CoinGecko fetch failed (${path}): ${e.message}`);
      await sleep(2000 * attempt);
      continue;
    }
    if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
      if (attempt === tries) throw new Error(`CoinGecko ${res.status} on ${path} after ${tries} tries`);
      const retryAfter = Number(res.headers.get('retry-after') || 0);
      await sleep(Math.max(retryAfter * 1000, 2000 * attempt));
      continue;
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`CoinGecko ${res.status} on ${path}: ${body.slice(0, 200)}`);
    }
    return res.json();
  }
  throw new Error(`unreachable: ${path}`);
}

/** Top Solana-ecosystem tokens by market cap (one call). */
export async function marketsSolana(perPage = 100) {
  return geckoGet(
    `/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=${perPage}&page=1&price_change_percentage=1h,24h,7d,30d`,
  );
}

/** Daily/hourly price history for one coin (free tier: up to 365 days). */
export async function marketChart(id, days = 180) {
  return geckoGet(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${days}`);
}

/** Recent OHLC candles for one coin (free tier: up to 30 days). */
export async function ohlc(id, days = 30) {
  return geckoGet(`/coins/${encodeURIComponent(id)}/ohlc?vs_currency=usd&days=${days}`);
}

/** One coin's detail: categories, platforms (incl. the Solana mint), links. */
export async function coinDetail(id) {
  return geckoGet(
    `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&community_data=false&developer_data=false`,
  );
}

/** Top Solana DEX pools by 24h volume. Needs an API key; 401 without one. */
export async function solanaPools(page = 1) {
  return geckoGet(`/onchain/networks/solana/pools?sort=h24_volume_usd_desc&page=${page}`);
}

/** Current prices for a list of ids (one call). */
export async function simplePrices(ids) {
  return geckoGet(`/simple/price?ids=${ids.map(encodeURIComponent).join(',')}&vs_currencies=usd&include_24hr_change=true`);
}
