/**
 * One practice account per visitor, kept in memory and found by a random cookie.
 */

const { randomBytes } = require('crypto');
const { createPaperAccount } = require('./paperTrading');

const COOKIE = 'solrisk_session';
const MAX_ACCOUNTS = 1000;
const accounts = new Map(); // least recently used first

function readSessionId(cookieHeader = '') {
  const match = String(cookieHeader).match(/(?:^|;\s*)solrisk_session=([a-f0-9]{32})(?:;|$)/);
  return match ? match[1] : null;
}

/** Express middleware: sets req.paperAccount. */
function paperSession(req, res, next) {
  let id = readSessionId(req.headers.cookie);
  let account = id ? accounts.get(id) : null;

  if (!account) {
    // An unknown id is replaced, so nobody can choose the id of another visitor
    id = randomBytes(16).toString('hex');
    account = createPaperAccount();
    res.setHeader('Set-Cookie', `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`);
  }

  accounts.delete(id);
  accounts.set(id, account);
  if (accounts.size > MAX_ACCOUNTS) {
    accounts.delete(accounts.keys().next().value);
  }

  req.paperAccount = account;
  next();
}

module.exports = { paperSession };
