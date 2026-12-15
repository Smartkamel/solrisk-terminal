/**
 * CoinGecko API v3 client with TTL caching, optional Demo/Pro API key support,
 * and stale-cache fallback on HTTP 429 rate limits.
 */

const cache = new Map();

function getBaseUrl() {
  const tier = (process.env.COINGECKO_API_TIER || 'demo').toLowerCase();
  const key = (process.env.COINGECKO_API_KEY || '').trim();
  if (key && tier === 'pro') {
    return 'https://pro-api.coingecko.com/api/v3';
  }
  return 'https://api.coingecko.com/api/v3';
}

function buildHeaders() {
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'SolRiskTerminal/1.0',
  };
  const key = (process.env.COINGECKO_API_KEY || '').trim();
  const tier = (process.env.COINGECKO_API_TIER || 'demo').toLowerCase();
  if (key) {
    headers[tier === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = key;
  }
  return headers;
}

async function fetchCoinGeckoJson(path, ttlMs = 60_000) {
  const url = `${getBaseUrl()}${path}`;
  const now = Date.now();
  const existing = cache.get(url);

  if (existing && now - existing.fetchedAt < ttlMs) {
    return { data: existing.data, cached: true, stale: false };
  }

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: buildHeaders(),
      signal: AbortSignal.timeout(12_000),
    });

    if (!res.ok) {
      if (existing) {
        return { data: existing.data, cached: true, stale: true };
      }
      const errBody = await res.text().catch(() => '');
      throw new Error(`CoinGecko API HTTP ${res.status}: ${errBody.slice(0, 160)}`);
    }

    const data = await res.json();
    cache.set(url, { data, fetchedAt: now });
    return { data, cached: false, stale: false };
  } catch (err) {
    if (existing) {
      return { data: existing.data, cached: true, stale: true };
    }
    throw err;
  }
}

function classifyLiquidityTier(volume24hUsd) {
  const vol = Number(volume24hUsd) || 0;
  if (vol >= 50_000_000) return 'Deep';
  if (vol >= 5_000_000) return 'Moderate';
  if (vol >= 500_000) return 'Thin';
  return 'Illiquid Risk';
}

/**
 * Fetches live Solana ecosystem markets from CoinGecko with sparklines & liquidity risk tiers.
 */
async function getSolanaMarkets(limit = 20) {
  const perPage = Math.max(5, Math.min(50, Number(limit) || 20));
  const query =
    `/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc` +
    `&per_page=${perPage}&page=1&sparkline=true&price_change_percentage=24h,7d`;

  const { data, cached, stale } = await fetchCoinGeckoJson(query, 60_000);
  if (!Array.isArray(data)) {
    throw new Error('Unexpected response shape from CoinGecko markets endpoint.');
  }

  const markets = data.map((coin) => {
    const volume24hUsd = Number(coin.total_volume) || 0;
    return {
      id: coin.id,
      symbol: (coin.symbol || '').toUpperCase(),
      name: coin.name,
      image: coin.image,
      priceUsd: Number(coin.current_price) || 0,
      marketCapUsd: Number(coin.market_cap) || 0,
      volume24hUsd,
      change24hPct: Number(coin.price_change_percentage_24h) || 0,
      change7dPct: Number(coin.price_change_percentage_7d_in_currency) || 0,
      liquidityTier: classifyLiquidityTier(volume24hUsd),
      sparkline7d: Array.isArray(coin.sparkline_in_7d?.price)
        ? coin.sparkline_in_7d.price.slice(-48)
        : [],
    };
  });

  return { markets, cached, stale, source: 'CoinGecko /coins/markets (solana-ecosystem)' };
}

/**
 * Fetches historical market chart prices for a given CoinGecko coin ID and day horizon.
 */
async function getCoinMarketChart(coinId, days = 30) {
  const safeId = String(coinId || 'solana')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '');
  const allowedDays = [7, 14, 30, 90, 180, 365];
  const requested = Number(days) || 30;
  const normalizedDays = allowedDays.includes(requested) ? requested : 30;

  const query = `/coins/${encodeURIComponent(safeId)}/market_chart?vs_currency=usd&days=${normalizedDays}`;
  const { data, cached, stale } = await fetchCoinGeckoJson(query, 180_000);

  if (!data || !Array.isArray(data.prices) || data.prices.length === 0) {
    throw new Error(`No historical price series returned for "${safeId}".`);
  }

  const series = data.prices.map(([timestamp, price]) => ({
    timestamp: Number(timestamp),
    price: Number(price),
  }));

  return {
    coinId: safeId,
    days: normalizedDays,
    series,
    cached,
    stale,
    source: `CoinGecko /coins/${safeId}/market_chart`,
  };
}

/**
 * Fetches USD spot prices + 24h changes for Solana SPL contract addresses via CoinGecko token_price.
 */
async function getSolanaTokenPrices(mintAddresses = []) {
  const cleanMints = [...new Set(mintAddresses.map((m) => String(m).trim()).filter(Boolean))].slice(0, 40);
  if (cleanMints.length === 0) return {};

  const query =
    `/simple/token_price/solana?contract_addresses=${encodeURIComponent(cleanMints.join(','))}` +
    `&vs_currencies=usd&include_24hr_change=true`;
  const { data } = await fetchCoinGeckoJson(query, 90_000);
  return data && typeof data === 'object' ? data : {};
}

/**
 * Fetches USD spot prices + 24h changes for one or more CoinGecko coin IDs.
 */
async function getSimplePricesByIds(coinIds = ['solana']) {
  const cleanIds = [...new Set(coinIds.map((id) => String(id).trim().toLowerCase()).filter(Boolean))];
  if (cleanIds.length === 0) return {};
  const query = `/simple/price?ids=${encodeURIComponent(cleanIds.join(','))}&vs_currencies=usd&include_24hr_change=true`;
  const { data } = await fetchCoinGeckoJson(query, 60_000);
  return data && typeof data === 'object' ? data : {};
}

/**
 * Fetches SOL native price + 24h change from CoinGecko /simple/price.
 */
async function getSolSpotPrice() {
  const data = await getSimplePricesByIds(['solana']);
  return {
    usd: Number(data?.solana?.usd) || 0,
    usd_24h_change: Number(data?.solana?.usd_24h_change) || 0,
  };
}

module.exports = {
  getSolanaMarkets,
  getCoinMarketChart,
  getSolanaTokenPrices,
  getSimplePricesByIds,
  getSolSpotPrice,
  classifyLiquidityTier,
};
