const path = require('path');
const express = require('express');
const { getSolanaMarkets, getCoinMarketChart } = require('./coingecko');
const { getClusterHealth, getWalletPortfolio } = require('./solanaRpc');
const { runBacktest, evaluatePreTradeRisk } = require('./riskEngine');
const {
  getPaperState,
  updatePaperLimits,
  executePaperTrade,
  resetPaperAccount,
} = require('./paperTrading');
const { paperSession } = require('./sessions');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '64kb' }));

// CORS headers (including Solana Actions / Blink compatibility)
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Content-Encoding, Accept-Encoding'
  );
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  return next();
});

app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/health', async (_req, res) => {
  const solana = await getClusterHealth();
  res.json({
    status: 'ok',
    service: 'solrisk-terminal',
    coingeckoKeyConfigured: Boolean((process.env.COINGECKO_API_KEY || '').trim()),
    solana,
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/markets', async (req, res) => {
  try {
    const limit = Number(req.query.limit) || 20;
    const payload = await getSolanaMarkets(limit);
    return res.json(payload);
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
});

app.post('/api/backtest', async (req, res) => {
  try {
    const {
      coinId = 'solana',
      days = 30,
      strategy = 'sma_crossover',
      initialCapital = 10000,
      feeBps = 10,
      slippageBps = 15,
      stopLossPct = 10,
    } = req.body ?? {};

    const chart = await getCoinMarketChart(coinId, days);
    const result = runBacktest({
      series: chart.series,
      strategy,
      initialCapital,
      feeBps,
      slippageBps,
      stopLossPct,
    });

    return res.json({
      coinId: chart.coinId,
      days: chart.days,
      source: chart.source,
      cached: chart.cached,
      stale: chart.stale,
      result,
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.get('/api/wallet/:address', async (req, res) => {
  try {
    const portfolio = await getWalletPortfolio(req.params.address);
    return res.json(portfolio);
  } catch (err) {
    const status = err.message.includes('Invalid Solana') ? 400 : 502;
    return res.status(status).json({ error: err.message });
  }
});

app.use('/api/paper', paperSession);

app.get('/api/paper/state', async (req, res) => {
  try {
    return res.json(await getPaperState(req.paperAccount));
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
});

app.post('/api/paper/limits', (req, res) => {
  try {
    const updated = updatePaperLimits(req.paperAccount, req.body ?? {});
    return res.json({ limits: updated });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/paper/trade', async (req, res) => {
  try {
    const result = await executePaperTrade(req.paperAccount, req.body ?? {});
    return res.status(result.executed ? 200 : 422).json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/paper/reset', async (req, res) => {
  try {
    return res.json(await resetPaperAccount(req.paperAccount));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Solana Actions / Blink metadata endpoint for quick pre-trade SOL risk check
app.get('/api/actions/risk-check', async (req, res) => {
  const amountUsd = req.query.amount === undefined ? 1000 : Number(req.query.amount);
  if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
    return res.status(400).json({ error: 'amount must be a positive number of US dollars.' });
  }

  try {
    const { markets } = await getSolanaMarkets(5);
    const sol = markets.find((m) => m.id === 'solana') || markets[0];
    const check = evaluatePreTradeRisk({
      side: 'buy',
      notionalUsd: amountUsd,
      portfolioEquityUsd: 10000,
      volume24hUsd: sol?.volume24hUsd || 0,
      change24hPct: sol?.change24hPct || 0,
    });

    return res.json({
      type: 'action',
      title: 'SolRisk Pre-Trade Guardrail Check',
      description: `Live SOL price $${sol?.priceUsd || 0} | 24h Vol $${Math.round(sol?.volume24hUsd || 0).toLocaleString()} | $${amountUsd.toLocaleString('en-US')} order on a $10,000 account: ${check.allowed ? 'APPROVED' : 'BLOCKED'} (${check.metrics.estimatedSlippageBps} bps slippage).${check.allowed ? '' : ` ${check.reasons.join(' ')}`}`,
      label: 'Run Risk Audit',
      links: {
        actions: [
          {
            label: 'Audit Wallet Risk',
            href: '/api/actions/risk-check?amount={amount}',
            parameters: [{ name: 'amount', label: 'Order Size (USD)', required: true }],
          },
        ],
      },
    });
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
});

app.use((err, _req, res, _next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }
  return res.status(500).json({ error: 'Internal server error.' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`SolRisk Terminal listening on http://localhost:${PORT}`);
  });
}

module.exports = app;
