const test = require('node:test');
const assert = require('node:assert/strict');
const {
  computeReturns,
  computeVolatility,
  computeMaxDrawdown,
  computeHistoricalVaR,
  computeSharpeRatio,
  estimateSlippageBps,
  evaluatePreTradeRisk,
  runBacktest,
  computePortfolioRisk,
} = require('../src/riskEngine');

test('computeReturns calculates simple period returns cleanly', () => {
  const returns = computeReturns([100, 110, 99]);
  assert.equal(returns.length, 2);
  assert.ok(Math.abs(returns[0] - 0.1) < 1e-9);
  assert.ok(Math.abs(returns[1] - -0.1) < 1e-9);
  assert.deepEqual(computeReturns([100]), []);
});

test('computeMaxDrawdown captures peak-to-trough decline accurately', () => {
  const dd = computeMaxDrawdown([100, 150, 90, 120, 60, 110]);
  // Peak 150 -> trough 60 = 90 / 150 = 0.60
  assert.ok(Math.abs(dd - 0.6) < 1e-9);
});

test('computeHistoricalVaR and computeVolatility/Sharpe handle edge cases', () => {
  const returns = [-0.12, -0.05, 0.02, 0.04, 0.06, -0.01, 0.03, 0.05, -0.02, 0.07];
  const var95 = computeHistoricalVaR(returns, 0.95);
  assert.ok(var95 >= 0.05);
  const vol = computeVolatility(returns, 365);
  assert.ok(vol > 0);
  const sharpe = computeSharpeRatio(returns, 365, 0.04);
  assert.ok(Number.isFinite(sharpe));
  assert.equal(computeSharpeRatio([0.01], 365), 0);
});

test('estimateSlippageBps scales higher for illiquid pools', () => {
  const deepSlip = estimateSlippageBps(5000, 500_000_000);
  const thinSlip = estimateSlippageBps(5000, 100_000);
  assert.ok(thinSlip > deepSlip);
  assert.equal(estimateSlippageBps(1000, 0), 500);
});

test('evaluatePreTradeRisk blocks oversized exposure and illiquid markets', () => {
  const blocked = evaluatePreTradeRisk({
    side: 'buy',
    notionalUsd: 5000,
    portfolioEquityUsd: 10000,
    currentAssetExposureUsd: 0,
    volume24hUsd: 200_000,
    change24hPct: 5,
    limits: { maxPositionPct: 25, maxSlippageBps: 75, minVolume24hUsd: 500_000 },
  });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.reasons.length >= 2);

  const allowed = evaluatePreTradeRisk({
    side: 'buy',
    notionalUsd: 1000,
    portfolioEquityUsd: 10000,
    currentAssetExposureUsd: 0,
    volume24hUsd: 500_000_000,
    change24hPct: 3.5,
    limits: { maxPositionPct: 25, maxSlippageBps: 75, minVolume24hUsd: 500_000 },
  });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.reasons.length, 0);
  assert.equal(allowed.metrics.postTradeExposurePct, 10);
});

test('runBacktest executes SMA crossover, RSI, and DCA strategies deterministically', () => {
  const series = [];
  const startTs = Date.UTC(2026, 10, 1);
  // Synthesize an oscillating then trending price curve across 40 days
  for (let i = 0; i < 40; i += 1) {
    const wave = Math.sin(i * 0.35) * 12;
    const trend = i * 1.1;
    series.push({
      timestamp: startTs + i * 86400 * 1000,
      price: Math.max(20, 100 + wave + trend),
    });
  }

  for (const strategy of ['sma_crossover', 'rsi_mean_reversion', 'dca']) {
    const out = runBacktest({
      series,
      strategy,
      initialCapital: 10000,
      feeBps: 10,
      slippageBps: 15,
      stopLossPct: 10,
    });
    assert.equal(out.strategy, strategy);
    assert.equal(out.equityCurve.length, 40);
    assert.equal(out.benchmarkCurve.length, 40);
    assert.ok(out.finalEquity > 0);
    assert.ok(out.maxDrawdownPct >= 0);
  }
});

test('computePortfolioRisk calculates HHI concentration and risk grade accurately', () => {
  const concentrated = computePortfolioRisk([
    { symbol: 'SOL', valueUsd: 9000, change24hPct: 2 },
    { symbol: 'USDC', valueUsd: 1000, change24hPct: 0 },
  ]);
  // 0.9^2 + 0.1^2 = 0.82 -> 8200 HHI
  assert.equal(concentrated.hhi, 8200);
  assert.equal(concentrated.riskGrade, 'High Concentration Risk');
  assert.equal(concentrated.topAssetWeightPct, 90);

  const diversified = computePortfolioRisk([
    { symbol: 'SOL', valueUsd: 2500, change24hPct: 2 },
    { symbol: 'USDC', valueUsd: 2500, change24hPct: 0 },
    { symbol: 'JUP', valueUsd: 2500, change24hPct: 4 },
    { symbol: 'RAY', valueUsd: 2500, change24hPct: -3 },
  ]);
  assert.equal(diversified.hhi, 2500);
  assert.equal(diversified.riskGrade, 'Low Concentration');
});
