/**
 * Live Solana Mainnet JSON-RPC client for cluster health and SPL/SOL wallet risk auditing.
 */

const { getSimplePricesByIds, getSolanaTokenPrices } = require('./coingecko');
const { computePortfolioRisk } = require('./riskEngine');

const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const KNOWN_MINTS = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: 'USDC', name: 'USD Coin', coinId: 'usd-coin' },
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { symbol: 'USDT', name: 'Tether USD', coinId: 'tether' },
  So11111111111111111111111111111111111111112: { symbol: 'WSOL', name: 'Wrapped SOL', coinId: 'solana' },
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { symbol: 'JUP', name: 'Jupiter', coinId: 'jupiter-exchange-solana' },
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: { symbol: 'BONK', name: 'Bonk', coinId: 'bonk' },
  jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL: { symbol: 'JTO', name: 'Jito', coinId: 'jito-governance-token' },
  HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3: { symbol: 'PYTH', name: 'Pyth Network', coinId: 'pyth-network' },
  '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R': { symbol: 'RAY', name: 'Raydium', coinId: 'raydium' },
};

function getRpcUrl() {
  return (process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com').trim();
}

function isValidSolanaAddress(address) {
  return typeof address === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address.trim());
}

async function callSolanaRpc(method, params = []) {
  const res = await fetch(getRpcUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(12_000),
  });

  if (!res.ok) {
    throw new Error(`Solana RPC HTTP ${res.status}`);
  }
  const payload = await res.json();
  if (payload.error) {
    throw new Error(`Solana RPC error: ${payload.error.message || 'Unknown error'}`);
  }
  return payload.result;
}

async function getClusterHealth() {
  try {
    const slot = await callSolanaRpc('getSlot');
    return { ok: true, slot, rpcUrl: getRpcUrl() };
  } catch (err) {
    return { ok: false, slot: null, rpcUrl: getRpcUrl(), error: err.message };
  }
}

/**
 * Fetches live SOL + SPL token balances from Solana mainnet and prices them via CoinGecko.
 */
async function getWalletPortfolio(address) {
  const cleanAddr = String(address || '').trim();
  if (!isValidSolanaAddress(cleanAddr)) {
    throw new Error('Invalid Solana Base58 wallet address.');
  }

  const [slot, balanceResult, tokenAccountsResult] = await Promise.all([
    callSolanaRpc('getSlot'),
    callSolanaRpc('getBalance', [cleanAddr, { commitment: 'confirmed' }]),
    callSolanaRpc('getTokenAccountsByOwner', [
      cleanAddr,
      { programId: TOKEN_PROGRAM_ID },
      { encoding: 'jsonParsed', commitment: 'confirmed' },
    ]),
  ]);

  const solBalance = Number(balanceResult?.value || 0) / 1e9;
  const rawAccounts = Array.isArray(tokenAccountsResult?.value) ? tokenAccountsResult.value : [];

  const nonZeroByMint = new Map();
  for (const acc of rawAccounts) {
    const info = acc?.account?.data?.parsed?.info;
    const mint = info?.mint;
    const amount = Number(info?.tokenAmount?.uiAmount || 0);
    if (mint && amount > 0) {
      nonZeroByMint.set(mint, (nonZeroByMint.get(mint) || 0) + amount);
    }
  }

  const mints = [...nonZeroByMint.keys()];
  const knownCoinIds = ['solana'];
  for (const mint of mints) {
    if (KNOWN_MINTS[mint]?.coinId) {
      knownCoinIds.push(KNOWN_MINTS[mint].coinId);
    }
  }

  const [simplePrices, mintPrices] = await Promise.all([
    getSimplePricesByIds(knownCoinIds).catch(() => ({})),
    mints.length > 0 ? getSolanaTokenPrices(mints).catch(() => ({})) : Promise.resolve({}),
  ]);

  const solPrice = {
    usd: Number(simplePrices?.solana?.usd) || 0,
    usd_24h_change: Number(simplePrices?.solana?.usd_24h_change) || 0,
  };

  const holdings = [];
  if (solBalance > 0) {
    holdings.push({
      symbol: 'SOL',
      name: 'Solana',
      mint: 'Native SOL',
      amount: Number(solBalance.toFixed(6)),
      priceUsd: solPrice.usd,
      valueUsd: Number((solBalance * solPrice.usd).toFixed(2)),
      change24hPct: Number(solPrice.usd_24h_change.toFixed(2)),
    });
  }

  for (const [mint, amount] of nonZeroByMint.entries()) {
    const known = KNOWN_MINTS[mint];
    const tokenEntry = mintPrices[mint] || mintPrices[mint.toLowerCase()] || {};
    const fallbackEntry = known?.coinId ? simplePrices[known.coinId] || {} : {};
    const priceUsd = Number(tokenEntry.usd) || Number(fallbackEntry.usd) || 0;
    const change24hPct =
      Number(tokenEntry.usd_24h_change) || Number(fallbackEntry.usd_24h_change) || 0;

    holdings.push({
      symbol: known ? known.symbol : `${mint.slice(0, 4)}...${mint.slice(-4)}`,
      name: known ? known.name : 'SPL Token',
      mint,
      amount: Number(amount.toFixed(6)),
      priceUsd,
      valueUsd: Number((amount * priceUsd).toFixed(2)),
      change24hPct: Number(change24hPct.toFixed(2)),
    });
  }

  holdings.sort((a, b) => b.valueUsd - a.valueUsd);
  const risk = computePortfolioRisk(holdings);

  return {
    address: cleanAddr,
    slot,
    holdingsCount: holdings.length,
    holdings,
    risk,
    rpcUrl: getRpcUrl(),
  };
}

module.exports = {
  isValidSolanaAddress,
  getClusterHealth,
  getWalletPortfolio,
};
