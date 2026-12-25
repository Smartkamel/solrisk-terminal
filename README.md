# SolRisk Terminal

> **Solana Quantitative Trading Risk, Strategy Backtesting & Guarded Paper-Trading Terminal** powered by the **CoinGecko API** and **Solana Mainnet RPC**.

Built for **Long Tail Hackathon — Trading & Financial Markets with CoinGecko Data**.  
SolRisk Terminal answers two critical questions before any trader risks real capital on Solana:
1. **Are the numbers right?** (Fees, slippage, stop-loss protection, Sharpe ratio, Max Drawdown, and 95% Historical VaR vs. Buy & Hold.)
2. **Is the risk handled?** (Pre-trade guardrails that block oversized, illiquid, or high-slippage trades on the Paper Desk, plus live on-chain HHI concentration auditing for Solana wallets.)

---

## Screenshots

| Markets & Liquidity Risk | Strategy Backtester & Risk Math |
| :---: | :---: |
| ![Markets & Liquidity Risk](docs/screenshots/01-markets.png) | ![Backtester & Risk Math](docs/screenshots/02-backtester.png) |

| Risk-Guarded Paper Desk | Solana Mainnet Wallet Risk Audit |
| :---: | :---: |
| ![Risk-Guarded Paper Desk](docs/screenshots/03-paper-desk.png) | ![Solana Wallet Risk Audit](docs/screenshots/04-wallet-audit.png) |

---

## How CoinGecko API is Used

CoinGecko data drives every quantitative calculation across the application (`src/coingecko.js`):

1. **`GET /api/v3/coins/markets` (`category=solana-ecosystem`, `sparkline=true`, `price_change_percentage=24h,7d`):**
   - Powers the **Markets & Liquidity Risk** scanner with live USD prices, market caps, 24h trading volumes, 7-day sparkline curves, and liquidity depth tiers (`Deep`, `Moderate`, `Thin`, `Illiquid Risk`).
   - Supplies live pricing and 24h volume inputs to the **Risk-Guarded Paper Desk** so pre-trade slippage and liquidity floor checks evaluate real market conditions.
2. **`GET /api/v3/coins/{id}/market_chart`:**
   - Supplies multi-horizon (`14d`, `30d`, `90d`, `180d`) historical price series for the **Strategy Backtester**, computing strategy equity curves, Buy & Hold benchmarks, annualized volatility, Sharpe ratio, and 95% Historical VaR.
3. **`GET /api/v3/simple/price` & `GET /api/v3/simple/token_price/solana`:**
   - Values native `SOL` and SPL token mints returned from Solana Mainnet RPC in the **Solana Wallet Risk Audit** tab.
4. **Rate-Limit Resilience & Key Support:**
   - Includes TTL in-memory caching and automatic stale-cache fallback on HTTP 429, plus optional `COINGECKO_API_KEY` (`demo` or `pro`) support via `.env`.

---

## How Solana is Used

SolRisk Terminal connects directly to **Solana Mainnet-Beta JSON-RPC** (`src/solanaRpc.js`) and supports browser wallet extensions:

1. **Live Cluster Health (`getSlot`):** Displays the current Solana mainnet slot height in the terminal header.
2. **On-Chain Portfolio & SPL Token Risk Audit (`getBalance` + `getTokenAccountsByOwner`):**
   - Connects via **Phantom / Solflare** (`window.solana`) or inspects any Base58 Solana mainnet address directly.
   - Reads native SOL lamports and all parsed SPL token accounts (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`), prices them via CoinGecko, and computes the **Herfindahl-Hirschman Index (HHI)** concentration score and single-asset/volatility risk alerts.
3. **Solana Actions / Blink Metadata Endpoint (`GET /api/actions/risk-check`):**
   - Exposes an Actions-compatible JSON endpoint reporting live SOL pre-trade guardrail status and estimated execution slippage. Pass `?amount=2500` to check your own order size against a $10,000 account.

---

## Setup Steps

### Prerequisites
- Node.js `>= 18.0.0`

### Installation & Local Run
```bash
git clone https://github.com/Smartkamel/solrisk-terminal.git
cd solrisk-terminal
npm install
cp .env.example .env   # Optional: add COINGECKO_API_KEY if you have one
npm start
```
Open `http://localhost:3000` in your browser.

### Run Unit Tests
```bash
npm test
```
Verifies the HTTP API (order size checks, one practice account per visitor), return series, annualized volatility, maximum drawdown, 95% Historical VaR, Sharpe ratio, liquidity-adjusted slippage estimation, pre-trade guardrail blocking/approval, backtesting strategies (`sma_crossover`, `rsi_mean_reversion`, `dca`), and HHI concentration scoring.

---

## Known Limits

- The backtester decides and fills on the same price point, with a fixed slippage that you set. Real fills would come later and usually worse, so treat results as optimistic.
- On the paper desk, slippage is a square-root estimate from 24h volume. It does not read an order book.
- Practice accounts live in memory, one per visitor. A server restart clears them.
- Nothing here places a real order, and nothing here is financial advice.

---

## Built From Dec 1 Onwards

All source files, quantitative risk math (`src/riskEngine.js`), CoinGecko & Solana RPC clients (`src/coingecko.js`, `src/solanaRpc.js`), guarded paper trading desk (`src/paperTrading.js`), Express server (`src/server.js`), frontend terminal UI (`public/`), and unit tests (`tests/riskEngine.test.js`) were designed and built from scratch between December 1 and December 15, 2026 specifically for this hackathon track.

---

## Author

Built by Aryan at [MONOGUILD](https://monoguild.com). Released under the [MIT License](LICENSE).

---

## Attribution

Market and historical price data powered by [CoinGecko](https://www.coingecko.com?utm_source=solrisk-terminal&utm_medium=referral).
