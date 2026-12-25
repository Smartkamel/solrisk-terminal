/**
 * In-memory Risk-Guarded Paper Trading Desk powered by live CoinGecko prices.
 */

const { evaluatePreTradeRisk } = require('./riskEngine');
const { getSolanaMarkets } = require('./coingecko');

const INITIAL_CASH_USD = 10_000;
const MAX_ORDERS = 100;

function createPaperAccount() {
  return {
    cashUsd: INITIAL_CASH_USD,
    limits: {
      maxPositionPct: 25,
      maxSlippageBps: 75,
      minVolume24hUsd: 500_000,
      maxVolatilityJumpPct: 35,
    },
    positions: {}, // keyed by coinId: { coinId, symbol, name, units, avgEntryUsd }
    orders: [], // most recent first
  };
}

function recordOrder(paperAccount, order) {
  paperAccount.orders.unshift(order);
  paperAccount.orders.length = Math.min(paperAccount.orders.length, MAX_ORDERS);
}

async function getLiveMarketsMap() {
  const { markets } = await getSolanaMarkets(30);
  const map = new Map();
  for (const m of markets) {
    map.set(m.id, m);
  }
  return { markets, map };
}

async function getPaperState(paperAccount) {
  const { map } = await getLiveMarketsMap();
  const positions = [];
  let positionsValueUsd = 0;

  for (const pos of Object.values(paperAccount.positions)) {
    if (pos.units <= 0) continue;
    const live = map.get(pos.coinId);
    const currentPrice = live ? live.priceUsd : pos.avgEntryUsd;
    const valueUsd = pos.units * currentPrice;
    const costBasisUsd = pos.units * pos.avgEntryUsd;
    const unrealizedPnlUsd = valueUsd - costBasisUsd;
    const unrealizedPnlPct = costBasisUsd > 0 ? (unrealizedPnlUsd / costBasisUsd) * 100 : 0;

    positionsValueUsd += valueUsd;
    positions.push({
      coinId: pos.coinId,
      symbol: pos.symbol,
      name: pos.name,
      units: Number(pos.units.toFixed(6)),
      avgEntryUsd: Number(pos.avgEntryUsd.toFixed(6)),
      currentPriceUsd: Number(currentPrice.toFixed(6)),
      valueUsd: Number(valueUsd.toFixed(2)),
      unrealizedPnlUsd: Number(unrealizedPnlUsd.toFixed(2)),
      unrealizedPnlPct: Number(unrealizedPnlPct.toFixed(2)),
    });
  }

  const totalEquityUsd = Number((paperAccount.cashUsd + positionsValueUsd).toFixed(2));
  const totalPnlUsd = Number((totalEquityUsd - INITIAL_CASH_USD).toFixed(2));
  const totalPnlPct = Number(((totalPnlUsd / INITIAL_CASH_USD) * 100).toFixed(2));

  return {
    initialCapitalUsd: INITIAL_CASH_USD,
    cashUsd: Number(paperAccount.cashUsd.toFixed(2)),
    positionsValueUsd: Number(positionsValueUsd.toFixed(2)),
    totalEquityUsd,
    totalPnlUsd,
    totalPnlPct,
    limits: { ...paperAccount.limits },
    positions,
    orders: paperAccount.orders.slice(0, 20),
  };
}

function updatePaperLimits(paperAccount, newLimits = {}) {
  const next = { ...paperAccount.limits };
  if (Number.isFinite(Number(newLimits.maxPositionPct))) {
    next.maxPositionPct = Math.max(5, Math.min(100, Number(newLimits.maxPositionPct)));
  }
  if (Number.isFinite(Number(newLimits.maxSlippageBps))) {
    next.maxSlippageBps = Math.max(10, Math.min(500, Number(newLimits.maxSlippageBps)));
  }
  if (Number.isFinite(Number(newLimits.minVolume24hUsd))) {
    next.minVolume24hUsd = Math.max(0, Number(newLimits.minVolume24hUsd));
  }
  paperAccount.limits = next;
  return { ...paperAccount.limits };
}

async function executePaperTrade(paperAccount, { coinId, side, notionalUsd }) {
  const cleanId = String(coinId || '').trim().toLowerCase();
  const cleanSide = String(side || '').trim().toLowerCase();
  const amountUsd = Number(notionalUsd);

  if (!cleanId) throw new Error('coinId is required.');
  if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
    throw new Error('notionalUsd must be a positive number.');
  }

  const { map } = await getLiveMarketsMap();
  const market = map.get(cleanId);
  if (!market || market.priceUsd <= 0) {
    throw new Error(`Market "${cleanId}" not found in active CoinGecko Solana markets.`);
  }

  const stateBefore = await getPaperState(paperAccount);
  const existingPos = paperAccount.positions[cleanId];
  const currentExposureUsd = existingPos ? existingPos.units * market.priceUsd : 0;

  if (cleanSide === 'buy' && amountUsd > paperAccount.cashUsd) {
    const blockedOrder = {
      id: `ord-${Date.now()}`,
      timestamp: new Date().toISOString(),
      coinId: cleanId,
      symbol: market.symbol,
      side: cleanSide.toUpperCase(),
      notionalUsd: Number(amountUsd.toFixed(2)),
      status: 'BLOCKED',
      reasons: [`Insufficient virtual USDC cash ($${stateBefore.cashUsd.toFixed(2)} available).`],
    };
    recordOrder(paperAccount, blockedOrder);
    return { executed: false, order: blockedOrder, state: await getPaperState(paperAccount) };
  }

  const riskCheck = evaluatePreTradeRisk({
    side: cleanSide,
    notionalUsd: amountUsd,
    portfolioEquityUsd: stateBefore.totalEquityUsd,
    currentAssetExposureUsd: currentExposureUsd,
    volume24hUsd: market.volume24hUsd,
    change24hPct: market.change24hPct,
    limits: paperAccount.limits,
  });

  if (!riskCheck.allowed) {
    const blockedOrder = {
      id: `ord-${Date.now()}`,
      timestamp: new Date().toISOString(),
      coinId: cleanId,
      symbol: market.symbol,
      side: cleanSide.toUpperCase(),
      notionalUsd: Number(amountUsd.toFixed(2)),
      status: 'BLOCKED',
      reasons: riskCheck.reasons,
      metrics: riskCheck.metrics,
    };
    recordOrder(paperAccount, blockedOrder);
    return { executed: false, order: blockedOrder, state: await getPaperState(paperAccount) };
  }

  const slipRate = riskCheck.metrics.estimatedSlippageBps / 10000;
  const feeRate = 0.001; // 10 bps simulated venue fee

  if (cleanSide === 'buy') {
    const execPrice = market.priceUsd * (1 + slipRate);
    const feeUsd = amountUsd * feeRate;
    const netUsd = amountUsd - feeUsd;
    const boughtUnits = netUnitsOrZero(netUsd / execPrice);

    paperAccount.cashUsd -= amountUsd;
    if (!existingPos) {
      paperAccount.positions[cleanId] = {
        coinId: cleanId,
        symbol: market.symbol,
        name: market.name,
        units: boughtUnits,
        avgEntryUsd: execPrice,
      };
    } else {
      const prevCost = existingPos.units * existingPos.avgEntryUsd;
      const totalUnits = existingPos.units + boughtUnits;
      existingPos.avgEntryUsd = totalUnits > 0 ? (prevCost + netUsd) / totalUnits : execPrice;
      existingPos.units = totalUnits;
    }

    const filledOrder = {
      id: `ord-${Date.now()}`,
      timestamp: new Date().toISOString(),
      coinId: cleanId,
      symbol: market.symbol,
      side: 'BUY',
      notionalUsd: Number(amountUsd.toFixed(2)),
      execPriceUsd: Number(execPrice.toFixed(6)),
      units: Number(boughtUnits.toFixed(6)),
      slippageBps: riskCheck.metrics.estimatedSlippageBps,
      status: 'FILLED',
      warnings: riskCheck.warnings,
    };
    recordOrder(paperAccount, filledOrder);
    return { executed: true, order: filledOrder, state: await getPaperState(paperAccount) };
  }

  // Sell
  const execPrice = market.priceUsd * (1 - slipRate);
  const unitsToSell = Math.min(existingPos.units, amountUsd / market.priceUsd);
  const grossProceeds = unitsToSell * execPrice;
  const netProceeds = grossProceeds * (1 - feeRate);

  paperAccount.cashUsd += netProceeds;
  existingPos.units = Math.max(0, existingPos.units - unitsToSell);
  if (existingPos.units <= 1e-9) {
    delete paperAccount.positions[cleanId];
  }

  const filledOrder = {
    id: `ord-${Date.now()}`,
    timestamp: new Date().toISOString(),
    coinId: cleanId,
    symbol: market.symbol,
    side: 'SELL',
    notionalUsd: Number(netProceeds.toFixed(2)),
    execPriceUsd: Number(execPrice.toFixed(6)),
    units: Number(unitsToSell.toFixed(6)),
    slippageBps: riskCheck.metrics.estimatedSlippageBps,
    status: 'FILLED',
    warnings: riskCheck.warnings,
  };
  recordOrder(paperAccount, filledOrder);
  return { executed: true, order: filledOrder, state: await getPaperState(paperAccount) };
}

function netUnitsOrZero(val) {
  return Number.isFinite(val) && val > 0 ? val : 0;
}

async function resetPaperAccount(paperAccount) {
  paperAccount.cashUsd = INITIAL_CASH_USD;
  paperAccount.positions = {};
  paperAccount.orders = [];
  return getPaperState(paperAccount);
}

module.exports = {
  createPaperAccount,
  getPaperState,
  updatePaperLimits,
  executePaperTrade,
  resetPaperAccount,
};
