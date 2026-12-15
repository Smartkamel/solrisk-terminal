/**
 * Pure deterministic quantitative risk, slippage, backtesting, and portfolio concentration engine.
 */

function toFiniteNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function roundTo(value, decimals = 4) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Computes simple period-over-period returns from a price series.
 * @param {number[]} prices
 * @returns {number[]}
 */
function computeReturns(prices) {
  if (!Array.isArray(prices) || prices.length < 2) return [];
  const returns = [];
  for (let i = 1; i < prices.length; i += 1) {
    const prev = toFiniteNumber(prices[i - 1], 0);
    const curr = toFiniteNumber(prices[i], 0);
    if (prev > 0 && curr > 0) {
      returns.push((curr - prev) / prev);
    }
  }
  return returns;
}

/**
 * Computes sample standard deviation of returns, optionally annualized.
 * @param {number[]} returns
 * @param {number} periodsPerYear
 * @returns {number}
 */
function computeVolatility(returns, periodsPerYear = 365) {
  if (!Array.isArray(returns) || returns.length < 2) return 0;
  const mean = returns.reduce((sum, r) => sum + r, 0) / returns.length;
  const variance =
    returns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (returns.length - 1);
  return Math.sqrt(Math.max(0, variance)) * Math.sqrt(Math.max(1, periodsPerYear));
}

/**
 * Computes maximum peak-to-trough drawdown as a positive fraction (e.g., 0.25 = 25%).
 * @param {number[]} equityCurve
 * @returns {number}
 */
function computeMaxDrawdown(equityCurve) {
  if (!Array.isArray(equityCurve) || equityCurve.length === 0) return 0;
  let peak = toFiniteNumber(equityCurve[0], 0);
  let maxDd = 0;
  for (let i = 1; i < equityCurve.length; i += 1) {
    const eq = toFiniteNumber(equityCurve[i], 0);
    if (eq > peak) {
      peak = eq;
    } else if (peak > 0) {
      const dd = (peak - eq) / peak;
      if (dd > maxDd) maxDd = dd;
    }
  }
  return maxDd;
}

/**
 * Computes historical Value at Risk (VaR) at the given confidence level as a positive loss fraction.
 * @param {number[]} returns
 * @param {number} confidence
 * @returns {number}
 */
function computeHistoricalVaR(returns, confidence = 0.95) {
  if (!Array.isArray(returns) || returns.length === 0) return 0;
  const sorted = [...returns].sort((a, b) => a - b);
  const tailProb = Math.max(0.001, Math.min(0.5, 1 - confidence));
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * tailProb)));
  return Math.max(0, -sorted[index]);
}

/**
 * Computes annualized Sharpe ratio given period returns and annual risk-free rate.
 * @param {number[]} returns
 * @param {number} periodsPerYear
 * @param {number} riskFreeRate
 * @returns {number}
 */
function computeSharpeRatio(returns, periodsPerYear = 365, riskFreeRate = 0.04) {
  if (!Array.isArray(returns) || returns.length < 2) return 0;
  const vol = computeVolatility(returns, periodsPerYear);
  if (vol <= 1e-12) return 0;
  const meanPeriod = returns.reduce((sum, r) => sum + r, 0) / returns.length;
  const annualizedReturn = meanPeriod * periodsPerYear;
  return (annualizedReturn - riskFreeRate) / vol;
}

/**
 * Estimates execution slippage in basis points based on order notional vs 24h market volume.
 * @param {number} orderUsd
 * @param {number} volume24hUsd
 * @param {number} baseBps
 * @returns {number}
 */
function estimateSlippageBps(orderUsd, volume24hUsd, baseBps = 10) {
  const notional = Math.max(0, toFiniteNumber(orderUsd, 0));
  const vol = toFiniteNumber(volume24hUsd, 0);
  if (notional === 0) return baseBps;
  if (vol <= 0) return 500;
  // Square-root market impact model scaled to 24h DEX/CEX liquidity
  const participation = notional / vol;
  const impactBps = Math.sqrt(participation) * 4500;
  return roundTo(Math.min(1000, Math.max(baseBps, baseBps + impactBps)), 2);
}

/**
 * Evaluates pre-trade risk guardrails before allowing order execution.
 * @param {object} params
 * @returns {{ allowed: boolean, reasons: string[], warnings: string[], metrics: object }}
 */
function evaluatePreTradeRisk({
  side,
  notionalUsd,
  portfolioEquityUsd,
  currentAssetExposureUsd = 0,
  volume24hUsd = 0,
  change24hPct = 0,
  limits = {},
}) {
  const maxPositionPct = toFiniteNumber(limits.maxPositionPct, 25);
  const maxSlippageBps = toFiniteNumber(limits.maxSlippageBps, 75);
  const minVolume24hUsd = toFiniteNumber(limits.minVolume24hUsd, 500000);
  const maxVolatilityJumpPct = toFiniteNumber(limits.maxVolatilityJumpPct, 35);

  const notional = Math.max(0, toFiniteNumber(notionalUsd, 0));
  const equity = Math.max(0, toFiniteNumber(portfolioEquityUsd, 0));
  const exposureAfter =
    side === 'buy'
      ? Math.max(0, toFiniteNumber(currentAssetExposureUsd, 0)) + notional
      : Math.max(0, toFiniteNumber(currentAssetExposureUsd, 0) - notional);

  const estimatedSlippageBps = estimateSlippageBps(notional, volume24hUsd);
  const postTradeExposurePct = equity > 0 ? (exposureAfter / equity) * 100 : 100;

  const reasons = [];
  const warnings = [];

  if (notional <= 0) {
    reasons.push('Order notional must be greater than $0.');
  }

  if (side === 'buy') {
    if (postTradeExposurePct > maxPositionPct) {
      reasons.push(
        `Post-trade position exposure (${roundTo(postTradeExposurePct, 2)}%) exceeds max limit (${maxPositionPct}%).`
      );
    }
    if (toFiniteNumber(volume24hUsd, 0) < minVolume24hUsd) {
      reasons.push(
        `24h liquidity ($${Math.round(toFiniteNumber(volume24hUsd, 0)).toLocaleString()}) is below minimum threshold ($${Math.round(minVolume24hUsd).toLocaleString()}).`
      );
    }
    if (estimatedSlippageBps > maxSlippageBps) {
      reasons.push(
        `Estimated slippage (${estimatedSlippageBps} bps) exceeds max allowed (${maxSlippageBps} bps).`
      );
    }
    if (Math.abs(toFiniteNumber(change24hPct, 0)) > maxVolatilityJumpPct) {
      warnings.push(
        `Elevated 24h price swing (${roundTo(change24hPct, 2)}%) — consider reducing size.`
      );
    }
  } else if (side === 'sell') {
    if (notional > toFiniteNumber(currentAssetExposureUsd, 0) + 1e-6) {
      reasons.push('Sell notional exceeds current held position value.');
    }
    if (estimatedSlippageBps > maxSlippageBps) {
      warnings.push(
        `Exit slippage (${estimatedSlippageBps} bps) exceeds target (${maxSlippageBps} bps), allowed for risk-reducing exit.`
      );
    }
  } else {
    reasons.push('Order side must be "buy" or "sell".');
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    warnings,
    metrics: {
      postTradeExposurePct: roundTo(postTradeExposurePct, 2),
      estimatedSlippageBps,
      volume24hUsd: toFiniteNumber(volume24hUsd, 0),
    },
  };
}

function computeSMA(values, index, period) {
  if (index + 1 < period) return null;
  let sum = 0;
  for (let i = index - period + 1; i <= index; i += 1) {
    sum += values[i];
  }
  return sum / period;
}

function computeRSI(values, index, period = 14) {
  if (index < period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = index - period + 1; i <= index; i += 1) {
    const diff = values[i] - values[i - 1];
    if (diff > 0) gains += diff;
    else losses += Math.abs(diff);
  }
  if (losses === 0) return 100;
  const rs = gains / period / (losses / period);
  return 100 - 100 / (1 + rs);
}

/**
 * Runs a deterministic backtest with fee, slippage, and stop-loss accounting vs buy-and-hold.
 * @param {object} config
 * @returns {object}
 */
function runBacktest({
  series,
  strategy = 'sma_crossover',
  initialCapital = 10000,
  feeBps = 10,
  slippageBps = 15,
  stopLossPct = 10,
  shortWindow = 5,
  longWindow = 14,
  rsiOversold = 32,
  rsiOverbought = 68,
}) {
  if (!Array.isArray(series) || series.length < 10) {
    throw new Error('At least 10 historical price points are required for backtesting.');
  }

  const cleanSeries = series
    .map((pt) => ({
      timestamp: Number(pt.timestamp),
      price: Number(pt.price),
    }))
    .filter((pt) => Number.isFinite(pt.timestamp) && Number.isFinite(pt.price) && pt.price > 0)
    .sort((a, b) => a.timestamp - b.timestamp);

  if (cleanSeries.length < 10) {
    throw new Error('Insufficient valid price points in historical series.');
  }

  const prices = cleanSeries.map((p) => p.price);
  const feeRate = Math.max(0, toFiniteNumber(feeBps, 10)) / 10000;
  const slipRate = Math.max(0, toFiniteNumber(slippageBps, 15)) / 10000;
  const stopFrac = Math.max(0, toFiniteNumber(stopLossPct, 10)) / 100;

  let cash = Math.max(100, toFiniteNumber(initialCapital, 10000));
  const startCapital = cash;
  let units = 0;
  let entryPrice = 0;
  let entryCostUsd = 0;

  const equityCurve = [];
  const benchmarkCurve = [];
  const trades = [];

  const buyHoldStartUnits = (startCapital * (1 - feeRate)) / (prices[0] * (1 + slipRate));

  const spanMs = cleanSeries[cleanSeries.length - 1].timestamp - cleanSeries[0].timestamp;
  const avgStepDays = Math.max(1 / 24, spanMs / (cleanSeries.length - 1) / (1000 * 60 * 60 * 24));
  const periodsPerYear = Math.min(8760, Math.max(12, 365 / avgStepDays));

  const dcaInterval = Math.max(1, Math.floor(cleanSeries.length / 8));
  const dcaSliceUsd = startCapital / 8;

  for (let i = 0; i < cleanSeries.length; i += 1) {
    const { timestamp, price } = cleanSeries[i];

    // Stop-loss check prior to strategy signal
    if (units > 0 && stopFrac > 0 && entryPrice > 0) {
      const drop = (entryPrice - price) / entryPrice;
      if (drop >= stopFrac) {
        const execPrice = price * (1 - slipRate);
        const grossProceeds = units * execPrice;
        const feeUsd = grossProceeds * feeRate;
        const netProceeds = grossProceeds - feeUsd;
        const pnlUsd = netProceeds - entryCostUsd;
        cash += netProceeds;
        trades.push({
          timestamp,
          side: 'SELL (STOP-LOSS)',
          price: roundTo(execPrice, 6),
          units: roundTo(units, 6),
          valueUsd: roundTo(netProceeds, 2),
          pnlUsd: roundTo(pnlUsd, 2),
        });
        units = 0;
        entryPrice = 0;
        entryCostUsd = 0;
      }
    }

    let signal = 'hold';
    if (strategy === 'sma_crossover') {
      const sWin = Math.max(2, Math.min(shortWindow, Math.floor(cleanSeries.length / 3)));
      const lWin = Math.max(sWin + 2, Math.min(longWindow, Math.floor(cleanSeries.length / 2)));
      const smaShort = computeSMA(prices, i, sWin);
      const smaLong = computeSMA(prices, i, lWin);
      if (smaShort !== null && smaLong !== null) {
        if (smaShort > smaLong && units === 0) signal = 'buy';
        else if (smaShort < smaLong && units > 0) signal = 'sell';
      }
    } else if (strategy === 'rsi_mean_reversion') {
      const rsi = computeRSI(prices, i, 14);
      if (rsi !== null) {
        if (rsi <= rsiOversold && units === 0) signal = 'buy';
        else if (rsi >= rsiOverbought && units > 0) signal = 'sell';
      }
    } else if (strategy === 'dca') {
      if (i % dcaInterval === 0 && cash >= 10) {
        signal = 'dca_buy';
      }
    } else {
      throw new Error(`Unsupported strategy "${strategy}".`);
    }

    if (signal === 'buy' && cash > 10) {
      const spend = cash;
      const feeUsd = spend * feeRate;
      const execPrice = price * (1 + slipRate);
      const boughtUnits = (spend - feeUsd) / execPrice;
      units += boughtUnits;
      entryPrice = execPrice;
      entryCostUsd = spend;
      cash = 0;
      trades.push({
        timestamp,
        side: 'BUY',
        price: roundTo(execPrice, 6),
        units: roundTo(boughtUnits, 6),
        valueUsd: roundTo(spend, 2),
        pnlUsd: null,
      });
    } else if (signal === 'dca_buy' && cash >= 10) {
      const spend = Math.min(cash, dcaSliceUsd);
      const feeUsd = spend * feeRate;
      const execPrice = price * (1 + slipRate);
      const boughtUnits = (spend - feeUsd) / execPrice;
      const prevValue = units * entryPrice;
      units += boughtUnits;
      entryPrice = units > 0 ? (prevValue + (spend - feeUsd)) / units : execPrice;
      entryCostUsd += spend;
      cash -= spend;
      trades.push({
        timestamp,
        side: 'BUY (DCA)',
        price: roundTo(execPrice, 6),
        units: roundTo(boughtUnits, 6),
        valueUsd: roundTo(spend, 2),
        pnlUsd: null,
      });
    } else if (signal === 'sell' && units > 0) {
      const execPrice = price * (1 - slipRate);
      const grossProceeds = units * execPrice;
      const feeUsd = grossProceeds * feeRate;
      const netProceeds = grossProceeds - feeUsd;
      const pnlUsd = netProceeds - entryCostUsd;
      cash += netProceeds;
      trades.push({
        timestamp,
        side: 'SELL',
        price: roundTo(execPrice, 6),
        units: roundTo(units, 6),
        valueUsd: roundTo(netProceeds, 2),
        pnlUsd: roundTo(pnlUsd, 2),
      });
      units = 0;
      entryPrice = 0;
      entryCostUsd = 0;
    }

    const totalEquity = cash + units * price;
    const benchEquity = buyHoldStartUnits * price;
    equityCurve.push({ timestamp, equity: roundTo(totalEquity, 2), price: roundTo(price, 6) });
    benchmarkCurve.push({ timestamp, equity: roundTo(benchEquity, 2) });
  }

  const eqValues = equityCurve.map((p) => p.equity);
  const benchValues = benchmarkCurve.map((p) => p.equity);
  const strategyReturns = computeReturns(eqValues);
  const assetReturns = computeReturns(prices);

  const finalEquity = eqValues[eqValues.length - 1];
  const finalBenchmark = benchValues[benchValues.length - 1];
  const totalReturnPct = ((finalEquity - startCapital) / startCapital) * 100;
  const buyHoldReturnPct = ((finalBenchmark - startCapital) / startCapital) * 100;

  const closedTrades = trades.filter((t) => typeof t.pnlUsd === 'number');
  const winningTrades = closedTrades.filter((t) => t.pnlUsd > 0);
  const winRatePct =
    closedTrades.length > 0 ? (winningTrades.length / closedTrades.length) * 100 : null;

  return {
    strategy,
    initialCapital: roundTo(startCapital, 2),
    finalEquity: roundTo(finalEquity, 2),
    totalReturnPct: roundTo(totalReturnPct, 2),
    buyHoldFinalEquity: roundTo(finalBenchmark, 2),
    buyHoldReturnPct: roundTo(buyHoldReturnPct, 2),
    outperformancePct: roundTo(totalReturnPct - buyHoldReturnPct, 2),
    maxDrawdownPct: roundTo(computeMaxDrawdown(eqValues) * 100, 2),
    buyHoldMaxDrawdownPct: roundTo(computeMaxDrawdown(benchValues) * 100, 2),
    annualizedVolatilityPct: roundTo(computeVolatility(strategyReturns, periodsPerYear) * 100, 2),
    assetVolatilityPct: roundTo(computeVolatility(assetReturns, periodsPerYear) * 100, 2),
    sharpeRatio: roundTo(computeSharpeRatio(strategyReturns, periodsPerYear), 2),
    historicalVar95Pct: roundTo(computeHistoricalVaR(strategyReturns, 0.95) * 100, 2),
    tradesCount: trades.length,
    closedTradesCount: closedTrades.length,
    winRatePct: winRatePct === null ? null : roundTo(winRatePct, 1),
    equityCurve,
    benchmarkCurve,
    trades: trades.slice(-25).reverse(),
  };
}

/**
 * Computes portfolio concentration via Herfindahl-Hirschman Index (HHI) and risk grade.
 * @param {Array<{ symbol: string, valueUsd: number, change24hPct?: number }>} holdings
 * @returns {object}
 */
function computePortfolioRisk(holdings) {
  if (!Array.isArray(holdings) || holdings.length === 0) {
    return {
      totalValueUsd: 0,
      hhi: 0,
      topAssetWeightPct: 0,
      riskGrade: 'N/A',
      alerts: ['No valued token holdings detected.'],
    };
  }

  const positiveHoldings = holdings.filter((h) => toFiniteNumber(h.valueUsd, 0) > 0);
  const totalValueUsd = positiveHoldings.reduce((sum, h) => sum + toFiniteNumber(h.valueUsd, 0), 0);
  if (totalValueUsd <= 0) {
    return {
      totalValueUsd: 0,
      hhi: 0,
      topAssetWeightPct: 0,
      riskGrade: 'N/A',
      alerts: ['All detected holdings have $0.00 CoinGecko valuation.'],
    };
  }

  let hhi = 0;
  let topAssetWeight = 0;
  let topSymbol = '';
  const alerts = [];

  for (const item of positiveHoldings) {
    const weight = toFiniteNumber(item.valueUsd, 0) / totalValueUsd;
    hhi += weight ** 2;
    if (weight > topAssetWeight) {
      topAssetWeight = weight;
      topSymbol = item.symbol || 'UNKNOWN';
    }
    if (Math.abs(toFiniteNumber(item.change24hPct, 0)) >= 20 && weight >= 0.15) {
      alerts.push(
        `High volatility in core holding ${item.symbol}: ${roundTo(item.change24hPct, 2)}% in 24h.`
      );
    }
  }

  const hhiNormalized = roundTo(hhi * 10000, 0); // 0 to 10,000 scale
  const topAssetWeightPct = roundTo(topAssetWeight * 100, 2);

  if (topAssetWeightPct >= 75) {
    alerts.push(
      `Severe single-asset concentration: ${topSymbol} represents ${topAssetWeightPct}% of valued holdings.`
    );
  } else if (topAssetWeightPct >= 50) {
    alerts.push(
      `Moderate-high concentration: ${topSymbol} represents ${topAssetWeightPct}% of valued holdings.`
    );
  }

  let riskGrade = 'Low Concentration';
  if (hhiNormalized >= 5500) riskGrade = 'High Concentration Risk';
  else if (hhiNormalized >= 2800) riskGrade = 'Moderate Concentration';

  if (alerts.length === 0) {
    alerts.push('Portfolio diversification and 24h volatility exposure are within balanced bounds.');
  }

  return {
    totalValueUsd: roundTo(totalValueUsd, 2),
    hhi: hhiNormalized,
    topAssetWeightPct,
    topSymbol,
    riskGrade,
    alerts,
  };
}

module.exports = {
  computeReturns,
  computeVolatility,
  computeMaxDrawdown,
  computeHistoricalVaR,
  computeSharpeRatio,
  estimateSlippageBps,
  evaluatePreTradeRisk,
  runBacktest,
  computePortfolioRisk,
};
