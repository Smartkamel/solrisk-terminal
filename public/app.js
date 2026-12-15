const $ = (id) => document.getElementById(id);

const appState = {
  markets: [],
};

function fmtUsd(val, decimals = 2) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '--';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(num);
}

function fmtPrice(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '--';
  if (num >= 1) return fmtUsd(num, 2);
  if (num >= 0.01) return fmtUsd(num, 4);
  return fmtUsd(num, 6);
}

function fmtCompactUsd(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '--';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 2,
  }).format(num);
}

function fmtPct(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '--';
  const sign = num > 0 ? '+' : '';
  return `${sign}${num.toFixed(2)}%`;
}

function buildSparklineSvg(points, positive) {
  if (!Array.isArray(points) || points.length < 2) {
    return '<span class="muted small">--</span>';
  }
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const w = 96;
  const h = 28;
  const coords = points
    .map((p, idx) => {
      const x = (idx / (points.length - 1)) * w;
      const y = h - ((p - min) / span) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const stroke = positive ? '#14f195' : '#f87171';
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">
    <polyline fill="none" stroke="${stroke}" stroke-width="1.75" points="${coords}" />
  </svg>`;
}

function tierBadgeClass(tier) {
  if (tier === 'Deep') return 'deep';
  if (tier === 'Moderate') return 'moderate';
  if (tier === 'Thin') return 'thin';
  return 'illiquid';
}

function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `tab-${tabName}`);
  });
}

async function fetchHealth() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    const pill = $('solanaSlotPill');
    if (data.solana && data.solana.ok) {
      pill.innerHTML = `<span class="dot ok"></span>Solana Mainnet Slot #${Number(data.solana.slot).toLocaleString()}`;
    } else {
      pill.innerHTML = `<span class="dot"></span>Solana RPC Degraded`;
    }
  } catch {
    $('solanaSlotPill').innerHTML = `<span class="dot"></span>Solana RPC Offline`;
  }
}

function renderMarketsTable() {
  const query = ($('marketSearch').value || '').trim().toLowerCase();
  const filtered = appState.markets.filter(
    (m) =>
      !query ||
      m.symbol.toLowerCase().includes(query) ||
      m.name.toLowerCase().includes(query) ||
      m.id.toLowerCase().includes(query)
  );

  if (filtered.length === 0) {
    $('marketsTableBody').innerHTML =
      '<tr><td colspan="8" class="center muted">No matching Solana assets found.</td></tr>';
    return;
  }

  $('marketsTableBody').innerHTML = filtered
    .map((m) => {
      const c24Class = m.change24hPct >= 0 ? 'pos' : 'neg';
      const c7Class = m.change7dPct >= 0 ? 'pos' : 'neg';
      return `
        <tr>
          <td>
            <div class="asset-cell">
              ${m.image ? `<img class="asset-icon" src="${m.image}" alt="${m.symbol}" />` : ''}
              <div>
                <strong>${m.symbol}</strong>
                <div class="muted small">${m.name}</div>
              </div>
            </div>
          </td>
          <td>${fmtPrice(m.priceUsd)}</td>
          <td class="${c24Class}">${fmtPct(m.change24hPct)}</td>
          <td class="${c7Class}">${fmtPct(m.change7dPct)}</td>
          <td>${fmtCompactUsd(m.volume24hUsd)}</td>
          <td>${buildSparklineSvg(m.sparkline7d, m.change7dPct >= 0)}</td>
          <td><span class="badge ${tierBadgeClass(m.liquidityTier)}">${m.liquidityTier}</span></td>
          <td>
            <button class="btn secondary tiny" data-action="backtest" data-id="${m.id}">Backtest</button>
            <button class="btn primary tiny" data-action="trade" data-id="${m.id}">Trade</button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function populateCoinSelectors(markets) {
  const optionsHtml = markets
    .slice(0, 15)
    .map((m) => `<option value="${m.id}">${m.name} (${m.symbol})</option>`)
    .join('');
  if (optionsHtml) {
    const prevBt = $('btCoin').value;
    const prevPaper = $('paperCoin').value;
    $('btCoin').innerHTML = optionsHtml;
    $('paperCoin').innerHTML = optionsHtml;
    if ([...$('btCoin').options].some((o) => o.value === prevBt)) $('btCoin').value = prevBt;
    if ([...$('paperCoin').options].some((o) => o.value === prevPaper)) $('paperCoin').value = prevPaper;
  }
}

async function loadMarkets() {
  try {
    const res = await fetch('/api/markets?limit=20');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load markets');

    appState.markets = data.markets || [];
    const sol = appState.markets.find((m) => m.id === 'solana');
    const totalVol = appState.markets.reduce((sum, m) => sum + (m.volume24hUsd || 0), 0);
    const deepCount = appState.markets.filter((m) => m.liquidityTier === 'Deep').length;

    $('kpiSolPrice').textContent = sol ? fmtPrice(sol.priceUsd) : '--';
    $('kpiAssetCount').textContent = String(appState.markets.length);
    $('kpiTotalVol').textContent = fmtCompactUsd(totalVol);
    $('kpiDeepCount').textContent = `${deepCount} / ${appState.markets.length}`;
    $('cgSourcePill').textContent = data.stale
      ? 'CoinGecko Feed: Cached (Rate-Limit Safe)'
      : 'CoinGecko Feed: Live';

    populateCoinSelectors(appState.markets);
    renderMarketsTable();
  } catch (err) {
    $('cgSourcePill').textContent = 'CoinGecko Feed: Error';
    $('marketsTableBody').innerHTML = `<tr><td colspan="8" class="center neg">${err.message}</td></tr>`;
  }
}

function drawEquityCanvas(equityCurve, benchmarkCurve) {
  const canvas = $('equityCanvas');
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (!equityCurve.length) return;
  const allVals = [
    ...equityCurve.map((p) => p.equity),
    ...benchmarkCurve.map((p) => p.equity),
  ];
  const min = Math.min(...allVals) * 0.99;
  const max = Math.max(...allVals) * 1.01;
  const span = max - min || 1;
  const padL = 56;
  const padR = 16;
  const padT = 18;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px Inter, sans-serif';

  for (let i = 0; i <= 4; i += 1) {
    const y = padT + (plotH * i) / 4;
    const val = max - (span * i) / 4;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
    ctx.fillText(`$${Math.round(val).toLocaleString()}`, 6, y + 4);
  }

  function plotLine(points, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    points.forEach((p, idx) => {
      const x = padL + (idx / Math.max(1, points.length - 1)) * plotW;
      const y = padT + ((max - p.equity) / span) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  plotLine(benchmarkCurve, '#64748b');
  plotLine(equityCurve, '#14f195');

  ctx.fillStyle = '#14f195';
  ctx.fillText('Strategy', w - 140, 14);
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('Buy & Hold', w - 76, 14);
}

function drawDrawdownCanvas(equityCurve) {
  const canvas = $('drawdownCanvas');
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (!equityCurve.length) return;
  let peak = equityCurve[0].equity;
  const ddSeries = equityCurve.map((p) => {
    if (p.equity > peak) peak = p.equity;
    return peak > 0 ? -((peak - p.equity) / peak) * 100 : 0;
  });

  const minDd = Math.min(-5, ...ddSeries) * 1.1;
  const padL = 48;
  const padR = 16;
  const padT = 18;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  ctx.strokeStyle = '#1e293b';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px Inter, sans-serif';
  for (let i = 0; i <= 3; i += 1) {
    const y = padT + (plotH * i) / 3;
    const val = (minDd * i) / 3;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
    ctx.fillText(`${val.toFixed(1)}%`, 6, y + 4);
  }

  ctx.strokeStyle = '#f87171';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ddSeries.forEach((dd, idx) => {
    const x = padL + (idx / Math.max(1, ddSeries.length - 1)) * plotW;
    const y = padT + (dd / minDd) * plotH;
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

async function runBacktestRequest() {
  const btn = $('runBacktestBtn');
  btn.disabled = true;
  btn.textContent = 'Running...';
  $('btBanner').classList.add('hidden');

  try {
    const res = await fetch('/api/backtest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        coinId: $('btCoin').value,
        days: Number($('btDays').value),
        strategy: $('btStrategy').value,
        initialCapital: Number($('btCapital').value),
        stopLossPct: Number($('btStopLoss').value),
        slippageBps: Number($('btSlippage').value),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Backtest failed');

    const r = data.result;
    $('btReturn').innerHTML = `${fmtUsd(r.finalEquity)} <span class="${
      r.totalReturnPct >= 0 ? 'pos' : 'neg'
    }">(${fmtPct(r.totalReturnPct)})</span>`;
    $('btBench').innerHTML = `${fmtUsd(r.buyHoldFinalEquity)} <span class="${
      r.buyHoldReturnPct >= 0 ? 'pos' : 'neg'
    }">(${fmtPct(r.buyHoldReturnPct)})</span>`;
    $('btDrawdown').textContent = `-${r.maxDrawdownPct.toFixed(2)}% (B&H -${r.buyHoldMaxDrawdownPct.toFixed(2)}%)`;
    $('btSharpeVar').textContent = `${r.sharpeRatio.toFixed(2)} / ${r.historicalVar95Pct.toFixed(2)}%`;
    $('btMeta').textContent = `${data.coinId} · ${data.days}d · ${data.source}`;
    $('btTradeStats').textContent = `${r.tradesCount} orders${
      r.winRatePct !== null ? ` · Win rate ${r.winRatePct}%` : ''
    }`;

    drawEquityCanvas(r.equityCurve, r.benchmarkCurve);
    drawDrawdownCanvas(r.equityCurve);

    if (!r.trades.length) {
      $('btTradesBody').innerHTML =
        '<tr><td colspan="6" class="center muted">No strategy trades triggered in this lookback window.</td></tr>';
    } else {
      $('btTradesBody').innerHTML = r.trades
        .map((t) => {
          const pnlCell =
            typeof t.pnlUsd === 'number'
              ? `<span class="${t.pnlUsd >= 0 ? 'pos' : 'neg'}">${fmtUsd(t.pnlUsd)}</span>`
              : '<span class="muted">--</span>';
          return `
            <tr>
              <td>${new Date(t.timestamp).toLocaleString()}</td>
              <td><strong>${t.side}</strong></td>
              <td>${fmtPrice(t.price)}</td>
              <td>${t.units}</td>
              <td>${fmtUsd(t.valueUsd)}</td>
              <td>${pnlCell}</td>
            </tr>
          `;
        })
        .join('');
    }
  } catch (err) {
    $('btBanner').textContent = err.message;
    $('btBanner').classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Run Backtest';
  }
}

function renderPaperState(state) {
  $('paperEquity').textContent = fmtUsd(state.totalEquityUsd);
  $('paperCash').textContent = fmtUsd(state.cashUsd);
  $('paperPosVal').textContent = fmtUsd(state.positionsValueUsd);
  const pnlClass = state.totalPnlUsd >= 0 ? 'pos' : 'neg';
  $('paperPnl').innerHTML = `<span class="${pnlClass}">${fmtUsd(state.totalPnlUsd)} (${fmtPct(
    state.totalPnlPct
  )})</span>`;

  $('limitMaxPos').value = state.limits.maxPositionPct;
  $('limitMaxSlip').value = state.limits.maxSlippageBps;
  $('limitMinVol').value = state.limits.minVolume24hUsd;

  if (!state.positions.length) {
    $('paperPositionsBody').innerHTML =
      '<tr><td colspan="6" class="center muted">No open positions yet.</td></tr>';
  } else {
    $('paperPositionsBody').innerHTML = state.positions
      .map(
        (p) => `
      <tr>
        <td><strong>${p.symbol}</strong></td>
        <td>${p.units}</td>
        <td>${fmtPrice(p.avgEntryUsd)}</td>
        <td>${fmtPrice(p.currentPriceUsd)}</td>
        <td>${fmtUsd(p.valueUsd)}</td>
        <td class="${p.unrealizedPnlUsd >= 0 ? 'pos' : 'neg'}">${fmtUsd(
          p.unrealizedPnlUsd
        )} (${fmtPct(p.unrealizedPnlPct)})</td>
      </tr>`
      )
      .join('');
  }

  if (!state.orders.length) {
    $('paperOrdersBody').innerHTML =
      '<tr><td colspan="4" class="center muted">No orders submitted yet.</td></tr>';
  } else {
    $('paperOrdersBody').innerHTML = state.orders
      .map((o) => {
        const badgeCls = o.status === 'FILLED' ? 'deep' : 'illiquid';
        const detail =
          o.status === 'FILLED'
            ? `@ ${fmtPrice(o.execPriceUsd)} (${o.slippageBps} bps slip)`
            : (o.reasons || []).join(' ');
        return `
          <tr>
            <td><strong>${o.side} ${o.symbol}</strong></td>
            <td>${fmtUsd(o.notionalUsd)}</td>
            <td><span class="badge ${badgeCls}">${o.status}</span></td>
            <td class="small muted">${detail}</td>
          </tr>`;
      })
      .join('');
  }
}

async function loadPaperState() {
  try {
    const res = await fetch('/api/paper/state');
    const data = await res.json();
    if (res.ok) renderPaperState(data);
  } catch {
    // non-fatal during initial boot
  }
}

async function submitPaperOrder() {
  const feedback = $('paperOrderFeedback');
  try {
    const res = await fetch('/api/paper/trade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        coinId: $('paperCoin').value,
        side: $('paperSide').value,
        notionalUsd: Number($('paperAmount').value),
      }),
    });
    const data = await res.json();
    if (data.state) renderPaperState(data.state);

    if (data.executed) {
      feedback.className = 'guardrail-box ok';
      feedback.textContent = `APPROVED & FILLED: ${data.order.side} ${data.order.units} ${data.order.symbol} @ ${fmtPrice(
        data.order.execPriceUsd
      )} (${data.order.slippageBps} bps slippage).`;
    } else {
      feedback.className = 'guardrail-box blocked';
      const reasons = data.order?.reasons?.join(' ') || data.error || 'Blocked by risk guardrails.';
      feedback.textContent = `BLOCKED BY PRE-TRADE GUARDRAIL: ${reasons}`;
    }
  } catch (err) {
    feedback.className = 'guardrail-box blocked';
    feedback.textContent = err.message;
  }
}

async function savePaperLimits() {
  const feedback = $('paperOrderFeedback');
  try {
    const res = await fetch('/api/paper/limits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        maxPositionPct: Number($('limitMaxPos').value),
        maxSlippageBps: Number($('limitMaxSlip').value),
        minVolume24hUsd: Number($('limitMinVol').value),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to update limits');
    feedback.className = 'guardrail-box ok';
    feedback.textContent = `Guardrails updated: Max Exposure ${data.limits.maxPositionPct}% | Max Slippage ${data.limits.maxSlippageBps} bps | Min 24h Vol ${fmtUsd(
      data.limits.minVolume24hUsd,
      0
    )}.`;
  } catch (err) {
    feedback.className = 'guardrail-box blocked';
    feedback.textContent = err.message;
  }
}

async function resetPaperDesk() {
  const res = await fetch('/api/paper/reset', { method: 'POST' });
  const data = await res.json();
  if (res.ok) {
    renderPaperState(data);
    $('paperOrderFeedback').className = 'guardrail-box muted';
    $('paperOrderFeedback').textContent = 'Paper desk reset to $10,000.00 virtual USDC.';
  }
}

async function auditWalletAddress(address) {
  const banner = $('walletStatusMsg');
  banner.classList.add('hidden');
  $('walHoldingsBody').innerHTML =
    '<tr><td colspan="6" class="center muted">Querying Solana Mainnet RPC &amp; CoinGecko...</td></tr>';

  try {
    const res = await fetch(`/api/wallet/${encodeURIComponent(address.trim())}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Wallet audit failed');

    $('walTotalUsd').textContent = fmtUsd(data.risk.totalValueUsd);
    $('walHhi').textContent = String(data.risk.hhi);
    $('walTopWeight').textContent = data.risk.topSymbol
      ? `${data.risk.topSymbol} (${data.risk.topAssetWeightPct}%)`
      : '--';
    $('walGrade').textContent = data.risk.riskGrade;

    $('walAlerts').innerHTML = data.risk.alerts.map((a) => `<li>${a}</li>`).join('');

    if (!data.holdings.length) {
      $('walHoldingsBody').innerHTML =
        '<tr><td colspan="6" class="center muted">No positive SOL or SPL balances found at this address.</td></tr>';
    } else {
      $('walHoldingsBody').innerHTML = data.holdings
        .map(
          (h) => `
        <tr>
          <td><strong>${h.symbol}</strong> <span class="muted small">${h.name}</span></td>
          <td class="small muted">${h.mint}</td>
          <td>${h.amount}</td>
          <td>${h.priceUsd > 0 ? fmtPrice(h.priceUsd) : '<span class="muted">Unpriced</span>'}</td>
          <td class="${h.change24hPct >= 0 ? 'pos' : 'neg'}">${fmtPct(h.change24hPct)}</td>
          <td><strong>${fmtUsd(h.valueUsd)}</strong></td>
        </tr>`
        )
        .join('');
    }
  } catch (err) {
    banner.textContent = err.message;
    banner.className = 'banner';
    banner.classList.remove('hidden');
    $('walHoldingsBody').innerHTML =
      '<tr><td colspan="6" class="center neg">Audit failed — see message above.</td></tr>';
  }
}

async function connectSolanaExtension() {
  const banner = $('walletStatusMsg');
  const provider = window.solana || (window.phantom && window.phantom.solana);
  if (!provider || typeof provider.connect !== 'function') {
    banner.textContent =
      'No Solana browser wallet extension (Phantom/Solflare) detected. Paste any Solana mainnet address above to audit live on-chain holdings.';
    banner.className = 'banner info';
    banner.classList.remove('hidden');
    return;
  }
  try {
    const resp = await provider.connect();
    const pubkey = resp.publicKey.toString();
    $('walletAddressInput').value = pubkey;
    await auditWalletAddress(pubkey);
  } catch (err) {
    banner.textContent = err.message || 'Wallet connection cancelled.';
    banner.className = 'banner';
    banner.classList.remove('hidden');
  }
}

// Wire UI events
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

$('marketSearch').addEventListener('input', renderMarketsTable);
$('refreshMarketsBtn').addEventListener('click', loadMarkets);

$('marketsTableBody').addEventListener('click', (ev) => {
  const btn = ev.target.closest('button[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;
  if (action === 'backtest') {
    $('btCoin').value = id;
    switchTab('backtest');
    runBacktestRequest();
  } else if (action === 'trade') {
    $('paperCoin').value = id;
    switchTab('paper');
  }
});

$('runBacktestBtn').addEventListener('click', runBacktestRequest);
$('submitPaperOrderBtn').addEventListener('click', submitPaperOrder);
$('saveLimitsBtn').addEventListener('click', savePaperLimits);
$('resetPaperBtn').addEventListener('click', resetPaperDesk);
$('auditWalletBtn').addEventListener('click', () => auditWalletAddress($('walletAddressInput').value));
$('connectPhantomBtn').addEventListener('click', connectSolanaExtension);

// Initial boot
fetchHealth();
loadMarkets();
loadPaperState();
