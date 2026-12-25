const test = require('node:test');
const assert = require('node:assert/strict');

// CoinGecko is replaced, so these tests need no network
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (!String(url).includes('coingecko.com')) return realFetch(url, options);
  return Response.json([
    { id: 'solana', symbol: 'sol', name: 'Solana', current_price: 100, total_volume: 2_000_000_000 },
  ]);
};
const app = require('../src/server');

let base;
let server;
test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => {
  server.closeAllConnections?.();
  server.close();
});

test('risk-check measures the amount it is given', async () => {
  const check = async (query) => (await fetch(`${base}/api/actions/risk-check${query}`)).json();
  assert.match((await check('')).description, /\$1,000 order.*APPROVED/);
  assert.match((await check('?amount=2500')).description, /\$2,500 order.*APPROVED/);
  assert.match((await check('?amount=6000')).description, /\$6,000 order.*BLOCKED.*60%/);
  for (const bad of ['0', '-5', 'abc', '']) {
    assert.equal((await fetch(`${base}/api/actions/risk-check?amount=${bad}`)).status, 400);
  }
});

function visitor() {
  let cookie = '';
  return async (path, body) => {
    const res = await fetch(`${base}/api/paper/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', cookie },
      body: body && JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return res.json();
  };
}

test('each visitor has a separate practice account', async () => {
  const [ann, ben] = [visitor(), visitor()];
  await ann('state');
  await ben('state');

  const trade = await ann('trade', { coinId: 'solana', side: 'buy', notionalUsd: 2000 });
  assert.equal(trade.executed, true);
  await ann('limits', { maxPositionPct: 50 });

  const [annState, benState] = [await ann('state'), await ben('state')];
  assert.equal(annState.cashUsd, 8000);
  assert.equal(annState.limits.maxPositionPct, 50);
  assert.equal(benState.cashUsd, 10000);
  assert.equal(benState.limits.maxPositionPct, 25);
  assert.equal(benState.orders.length, 0);

  await ben('reset', {});
  assert.equal((await ann('state')).cashUsd, 8000);
});

test('a session id chosen by the visitor is not accepted', async () => {
  const res = await fetch(`${base}/api/paper/state`, {
    headers: { cookie: `solrisk_session=${'a'.repeat(32)}` },
  });
  assert.match(res.headers.get('set-cookie'), /^solrisk_session=(?!a{32})[a-f0-9]{32}; Path=\/; HttpOnly; SameSite=Lax/);
});
