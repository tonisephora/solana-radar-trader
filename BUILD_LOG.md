# BUILD_LOG — Solana Radar Trader (Superteam Earn, Long Tail)

## Project
- **Name:** Solana Radar Trader
- **Track:** Superteam Earn Long Tail — Trading & Financial Markets with CoinGecko Data
- **Prizes:** 1st $3,000 USDC (+ 1y CoinGecko API Lite $5,988), 2nd $2,000, 3rd $1,250
- **Deadline:** 16 Dec 2026 06:59 WIB (15 Dec 23:59 UTC). Results: 22 Dec 2026.
- **Built:** 7–8 Dec 2026, fresh, inside the hackathon window (1–15 Dec 2026).
- **Repo (suggested):** `tonisephora/solana-radar-trader` (public; created by the main agent after this build).

## Why this tool
The track asks for tools that help traders "find, size, execute and manage positions on Solana", with the numbers right and the risk visible — and explicitly says you don't need to show profits. Three tools in one, each answering a question the others need:

1. **Screener** — find what's strong (radar-3 score).
2. **Backtester** — prove the rules would have worked (or not) on real history.
3. **Position sizer** — say how much, from each token's own volatility.

The design reuses the *idea* of an earlier radar model (score a token against its own sector's multiples) but re-implemented for live tokens: the peer-multiple value leg becomes a circulating-ratio leg, and momentum is measured relative to SOL. No code was copied from the earlier project; the model, backtester, sizer and dashboard were written fresh for this track.

## Design decisions
- **No-key first:** the tool runs on CoinGecko's free no-key endpoints (`/coins/markets`, `/market_chart`, `/ohlc`, `/coins/{id}`). A `COINGECKO_API_KEY` env plugs in an Analyst key for higher limits and the onchain endpoints (which answer 401 without a key — verified during the build). The Solana leg uses the public Solana RPC (no key) to verify each mint onchain.
- **Node 22, stdlib only:** no runtime dependencies, so a judge can run `node main.mjs all` with nothing to install.
- **Snapshot-first:** `fetch` saves everything under `data/snapshot-20261207/`; `screen`, `backtest`, `size`, `report` are deterministic and work offline, so the numbers reproduce exactly.
- **Fees and risk stated next to every result:** 0.30% per trade, 15% stop, 8% drawdown brake — all in the README and the dashboard, not hidden.

## Build record
- 7 Dec 2026, ~18:40 WIB: read the track listing (Superteam Earn) and the earlier radar model (concept only); probed the CoinGecko API.
  - `/coins/markets?category=solana-ecosystem` works without a key.
  - `/onchain/networks/solana/pools` answers **401 without an API key** — onchain pool scan is key-only; the Solana RPC covers onchain verification instead.
  - `/coins/{id}/market_chart` (180d) and `/coins/{id}/ohlc` (30d) work without a key.
  - Solana public RPC (`api.mainnet-beta.solana.com`) answers `getTokenSupply` / `getAccountInfo`.
  - Playwright Chromium (headless shell 1148) is cached on the VM — used for screenshots + demo video.
- 7 Dec 2026, ~18:45 WIB: wrote the tool — `src/coingecko.mjs`, `src/solana.mjs`, `src/score.mjs` (radar-3), `src/backtest.mjs`, `src/sizer.mjs`, `src/report.mjs`, `main.mjs`, `tools/shots.mjs`.
- 7 Dec 2026, ~18:50 WIB: `node main.mjs fetch` — snapshot download (markets top 100, 180d charts for 16 tokens, 30d OHLC for 8, mint details + onchain verification for 10).

## Results
- **Snapshot:** 7 Dec 2026 — 100 Solana-ecosystem tokens, 180d charts for 21 tokens, 30d OHLC for 23, coin details + onchain mint verification for all 100 (100/100 have a Solana mint, 100/100 verified onchain via the public Solana RPC).
- **Screener:** 56 ranked, 44 excluded (pegged/cash-like or wrapped). Top: STRK 82.8, PAXG 79.1, OZA 74.1, XAUT0 74.1, DBR 70.8.
- **Backtest (11 Jun – 7 Dec 2026, 180 days):** strategy $10,000 → **$16,731.54 (+67.32%)**, max DD 23.95%, Sharpe 2.23, 56 trades (3 stop-loss exits, 20 drawdown-brake exits across 5 brake events). Buy & hold SOL: $10,000 → $9,814.43 (−1.86%), max DD 53.66%.
- **Sizer:** 8 positions for a $10,000 account at 1% risk/trade (STRK $408.69, PAXG/XAUT0/DBR/ZBCN/SPYX/SOON $1,000 each at the 10% account cap, OZA $97.90 at the 5%-of-volume cap).
- **Bugs found and fixed during the build:**
  1. Drawdown brake re-triggered every day forever (cash can never climb back to the old peak) — the portfolio sat in cash for 3+ months after the first brake. Fixed by resetting the high-water mark after a brake liquidation and only braking while invested.
  2. Stablecoins topped the screener (their "relative strength vs SOL" is an artefact of the peg in a down market). Fixed by excluding pegged / cash-like assets from the ranking, with the reason shown.
  3. Token-2022 mints (PUMP, PAXG, USYC, USTB) were marked "unverified" — the verifier only accepted the original Token program. Fixed to accept Token-2022 as well.
  4. Sizer printed $0.00 entry prices for sub-cent tokens (BONK). Fixed with 6-significant-figure formatting.
  5. Backtest score used placeholder constants for the liquidity/value legs, and the benchmark return rounded to whole percent. Fixed: liquidity leg now uses real volume/mcap from market_chart (value leg held at neutral — market_chart carries no FDV — and stated in the README); rounding unified to 2 decimals.
  6. The equity curve's last point was the pre-liquidation marked-to-market value, 0.3% above the reported final equity. Fixed so the chart and the number agree exactly.
- **Independent verification (Python, from the saved snapshot):** total return 67.32%, max DD 23.95%, Sharpe 2.23, benchmark −1.86% — all match the tool's output exactly; cash check (start + net trade proceeds) reconciles to the final equity within $0.03 of per-trade rounding.

## Tests
- `node main.mjs fetch` — 100 markets, 21 charts, 23 OHLC series, 100 coin details, 100/100 mints verified. (Slow: ~9 min for the first fetch + ~20 min for the 100 coin details — the no-key CoinGecko endpoint is throttled; the Analyst key will be much faster.)
- `node main.mjs screen|backtest|size|report` — deterministic, offline from the snapshot; re-runs reproduce the same numbers.
- `node tools/shots.mjs` — 4 screenshots + demo video recording (Playwright Chromium headless shell 1148). Final video: `demo/demo.mp4`, 73 s, 1280×720, 2.5 MB (H.264), under the 3-minute limit. Screenshots visually checked: screener table, equity curve + trade log (prices now formatted to 6 significant figures, token names + symbols), sizer table, method section.
- Determinism: `node main.mjs screen` re-run from the saved snapshot reproduces the identical ranking (top: STRK 82.8); `screen|backtest|size|report` are fully offline and deterministic from `data/snapshot-20261207/`.

## Files
- `main.mjs`, `src/*.mjs`, `tools/shots.mjs`
- `README.md`, `LICENSE` (MIT), `.env.example`, `BUILD_LOG.md` (this file)
- `data/snapshot-20261207/` — fetched data
- `out/screen.json`, `out/backtest.json`, `out/sizes.json`, `out/dashboard/index.html`, `out/dashboard/data.js`
- `screenshots/1-screener.jpg`, `2-backtest.jpg`, `3-sizer.jpg`, `4-method.jpg`
- `demo/demo.mp4` — demo video (≤3 min)

## What the human (Tuan) still has to do
1. Fill the CoinGecko Analyst access form by **13 Dec 06:59 WIB** (optional but raises API limits).
2. Register on Superteam Earn and submit before **16 Dec 06:59 WIB**: public GitHub repo link + demo video link (YouTube/Loom/X).
3. Claim: winners are paid in USDC via Superteam Earn; results 22 Dec 2026.
