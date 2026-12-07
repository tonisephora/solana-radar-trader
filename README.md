# Solana Radar Trader

A CoinGecko-powered screener, backtester and position sizer for Solana-ecosystem tokens. Built for the **Superteam Earn Long Tail hackathon** — track **Trading & Financial Markets with CoinGecko Data** (1–15 Dec 2026).

It answers three questions a Solana trader actually asks, with the numbers shown next to every answer:

1. **What is strong right now?** A radar-3 score (0–100) for every Solana-ecosystem token: relative strength vs SOL, trend vs its 30-day average, liquidity, and value (circulating ratio).
2. **Would the rules have worked?** A walk-forward backtest of a weekly top-5 rotation with a 15% stop-loss and an 8% drawdown brake, benchmarked against buy-and-hold SOL.
3. **How much?** ATR-based position sizes for a given account and risk budget, with the stop, the size and the caps shown.

![Screener](screenshots/1-screener.jpg)
![Backtest](screenshots/2-backtest.jpg)
![Position sizer](screenshots/3-sizer.jpg)
![Method](screenshots/4-method.jpg)

## Demo

Video (≤3 min): `demo/demo.mp4` — a tour of the dashboard: screener, backtest, sizer.

## Results (snapshot 7 Dec 2026, 180-day window, 11 Jun – 7 Dec 2026)

| | Strategy | Buy & hold SOL |
|---|---|---|
| Total return | **+67.32%** | −1.86% |
| Final equity ($10,000 start) | **$16,731.54** | $9,814.43 |
| Max drawdown | 23.95% | 53.66% |
| Sharpe (daily, annualised) | 2.23 | — |
| Trades | 56 (3 stop-loss exits, 20 brake exits) | — |

How the +67% happened: the rotation caught the Jul–Oct alt rallies (PUMP +166% on one round trip, ENA +140% across round trips, AAVE +74%) while the 8% drawdown brake cut exposure five times during the sell-offs — the brake fired 20 position exits in total. The window includes a strong alt season; the same rules in a flat window would do far less. The numbers were verified independently from the saved snapshot (see `BUILD_LOG.md`).

Top screener signals on the snapshot date: STRK 82.8, PAXG 79.1, OZA 74.1, XAUT0 74.1, DBR 70.8 — 56 of 100 tokens ranked, 44 excluded (pegged/cash-like or wrapped).

Full numbers, the trade log and the equity curve are in `out/backtest.json` and the dashboard (`out/dashboard/index.html`). The snapshot the run used is in `data/snapshot-20261207/`, so the numbers reproduce exactly: `node main.mjs screen && node main.mjs backtest && node main.mjs size && node main.mjs report`.

## Quick start

```sh
# No key needed — free CoinGecko endpoints + public Solana RPC.
node main.mjs all

# Then open the dashboard:
open out/dashboard/index.html
```

Individual steps:

```sh
node main.mjs fetch     # pull CoinGecko data into data/snapshot-YYYYMMDD/
node main.mjs screen    # score the universe -> out/screen.json
node main.mjs backtest  # walk-forward backtest -> out/backtest.json
node main.mjs size      # ATR position sizes -> out/sizes.json
node main.mjs report    # static dashboard -> out/dashboard/index.html
```

Requirements: Node.js 22+, no runtime dependencies (standard library only). Screenshots/video need Playwright Chromium (`tools/shots.mjs`).

Optional configuration (copy `.env.example` to `.env`):

```sh
COINGECKO_API_KEY=   # optional: Analyst key raises limits, unlocks onchain endpoints
SOLANA_RPC_URL=      # optional: defaults to the public mainnet-beta endpoint
ACCOUNT_USD=10000    # backtest / sizer account size
RISK_PCT=0.01        # risk per trade for the sizer (1%)
```

## How CoinGecko API is used

CoinGecko data is the core of the product — every number on the dashboard comes from it:

- `/coins/markets?category=solana-ecosystem` — the screening universe (price, market cap, volume, 24h/7d/30d changes, ATH, supply).
- `/coins/{id}/market_chart?days=180` — 180 days of price history: the 30-day average for the trend leg and the daily closes the backtest walks forward on.
- `/coins/{id}/ohlc?days=30` — daily OHLC candles for the ATR(14) the position sizer uses.
- `/coins/{id}` — each token's Solana mint address, for the onchain check.
- `/onchain/networks/solana/pools` — top Solana DEX pools, used when a CoinGecko API key is set (the endpoint answers 401 without one, so it is skipped in no-key mode).

The tool runs on the free no-key endpoints. Set `COINGECKO_API_KEY` (e.g. the complimentary Analyst key from the hackathon access form) for higher limits and the onchain endpoints. **Never commit a real key** — `.env` is git-ignored and only `.env.example` ships.

Data: CoinGecko. Prices and market data are attributed wherever shown, per the CoinGecko attribution guide.

## How Solana is used

- The entire universe is Solana-ecosystem tokens.
- Every screened mint is verified **onchain** through the public Solana RPC (`getAccountInfo` + `getTokenSupply`): a token whose mint does not exist on Solana, or is not owned by the SPL Token program, is flagged `mint unverified onchain` and can never score as verified. The dashboard shows the check next to each token.
- The backtest and sizer trade Solana-ecosystem tokens only, with a 0.30% fee per trade (a Solana DEX taker fee plus slippage allowance). Paper trading only — the tool places no orders and holds no funds.

## Method (radar-3)

Each token scores 0–100 from four legs, each squashed with tanh so one wild number cannot dominate:

| Leg | Weight | What it measures |
|---|---|---|
| Relative strength | 35% | 30d return minus SOL's 30d return — a token beating SOL in a down market |
| Trend | 30% | Price vs its 30-day average from `market_chart` |
| Liquidity | 20% | 24h volume / market cap — can you actually exit? |
| Value | 15% | Circulating ratio (market cap / fully diluted valuation) — less locked supply to dilute you |

Risk flags are reported next to the score, never hidden: stablecoin, wrapped asset, micro cap (<$10M), thin liquidity (<1% turnover), >90% below ATH, mint unverified onchain, falling fast (7d < −20%). Signals: `strong` ≥ 70, `watch` ≥ 55, `neutral` ≥ 40, otherwise `avoid`; stablecoins and wrapped assets are always `skip`.

Two eligibility rules keep the board honest. First, **a token ranks only if it has a Solana mint** in its CoinGecko record (SOL itself is native) — the "Solana-ecosystem" category on CoinGecko also lists cross-chain assets, and those are excluded with the reason shown. Second, **pegged / cash-like assets are excluded**: stablecoins and tokenised cash funds (a price pinned near $1 that barely moved in 30 days) would otherwise top the board on "relative strength vs SOL", which is an artefact of the peg, not a trade.

The scoring idea adapts the peer-multiple concept from an earlier radar model (value a token against its own sector's multiples) to tokens that already trade — here the "value" leg is the circulating ratio, and the momentum legs are relative to SOL. No token name is ever special-cased.

Backtest rules (fixed, stated in `src/backtest.mjs`): weekly rebalance into the top 5 scored tokens (score ≥ 55), equal weight; 15% stop-loss on the daily close; 8% portfolio drawdown brake with a 7-day pause (the high-water mark resets after a brake liquidation, so a brake can never lock the portfolio in cash forever); 0.30% fee per trade; no leverage, no shorting. The backtest score uses the same legs as the live screen except the value leg, which `market_chart` does not carry (no FDV in the history) — it is held at neutral (0) and the difference is stated here.

## Project structure

```
main.mjs            CLI: fetch | screen | backtest | size | report | all
src/coingecko.mjs   CoinGecko client (no-key + optional key, rate-limited)
src/solana.mjs      Solana RPC client (mint verification, supply)
src/score.mjs       radar-3 scoring
src/backtest.mjs    walk-forward backtester + SOL benchmark
src/sizer.mjs       ATR position sizer
src/report.mjs      static dashboard generator
data/snapshot-20261207/  fetched CoinGecko + Solana data (reproducible)
out/                screen.json, backtest.json, sizes.json, dashboard/
tools/shots.mjs     Playwright screenshots + demo video
demo/demo.mp4       demo video (≤3 min)
```

## Built during the hackathon

This project was built fresh on 7–8 Dec 2026, inside the Long Tail hackathon window (1–15 Dec 2026). It is not an entry of an older project: the code, the scoring model adaptation and the dashboard were written for this track. See `BUILD_LOG.md` for the build record.

## Risk — read this

This is a research tool, not financial advice. The backtest covers one 180-day window; a rotation that worked then may not work next. Fees are assumed at 0.30% per trade; real fills on low-liquidity tokens cost more, and some screened tokens may be impossible to exit at the quoted price. The onchain mint check proves a mint exists — it proves nothing about the team, the tokenomics or the contract. Never size a position above what you can afford to lose.

## License

MIT — see `LICENSE`.
