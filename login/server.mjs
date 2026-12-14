#!/usr/bin/env node
/**
 * The sign-in service.
 *
 * It holds the accounts and the sessions of the site, and it answers three
 * requests: signing in, signing out, and who is signed in. The page asks
 * the service through the web server, so the browser never talks to this
 * program directly.
 *
 * It listens on the loopback interface of the machine and nowhere else, so
 * nothing outside the machine can reach it. The web server is the one that
 * passes the requests of the page to it.
 *
 * Usage:
 *   node server.mjs
 *
 * Environment:
 *   LOGIN_HOST       The address it listens on. The loopback by default.
 *   LOGIN_PORT       The port it listens on. 3082 by default.
 *   LOGIN_DB         The file of the database.
 *   LOGIN_SESSION_DAYS  How long a session lasts. 30 days by default.
 */
import http from 'node:http';
import { Store, defaultDatabasePath, SESSION_DAYS } from './accounts.mjs';

const HOST = process.env.LOGIN_HOST || '127.0.0.1';
const PORT = Number(process.env.LOGIN_PORT || 3082);
const DB_FILE = defaultDatabasePath();
const SESSION_DAYS_LIMITED = Number(process.env.LOGIN_SESSION_DAYS || SESSION_DAYS);
const COOKIE_NAME = 'vidix_session';

/** The largest request that is read. A sign-in is small. */
const MAX_BODY_BYTES = 8 * 1024;
/** How many wrong passwords an address may try before it is turned away. */
const MAX_FAILURES = 10;
/** How long those failures are counted, in milliseconds. */
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

/** The wrong passwords of every address, and when the count began. */
const failures = new Map();

const store = Store.open(DB_FILE);
store.purgeExpiredSessions();

/** Says something in the log of the service. */
function log(line) {
  console.log('[login] ' + line);
}

/** The address the request came from, as the web server saw it. */
function clientAddress(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

/** The number of wrong passwords of an address since the window began. */
function failureCount(address) {
  const entry = failures.get(address);
  if (!entry) return 0;
  if (Date.now() - entry.first > FAILURE_WINDOW_MS) {
    failures.delete(address);
    return 0;
  }
  return entry.count;
}

/** Notes that an address got a password wrong. */
function noteFailure(address) {
  const entry = failures.get(address);
  if (!entry || Date.now() - entry.first > FAILURE_WINDOW_MS) {
    failures.set(address, { count: 1, first: Date.now() });
    return;
  }
  entry.count += 1;
}

/** Forgets the wrong passwords of an address, because it got in. */
function clearFailures(address) {
  failures.delete(address);
}

/** Answers with a piece of JSON. */
function sendJson(res, status, body, headers = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    // The answer of the service is about the person who is signed in, so
    // nothing of it may be kept anywhere.
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(text);
}

/** Reads the body of a request, up to a size. */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('The request was too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** The session cookie of a request, or an empty string. */
function cookieToken(req) {
  const header = req.headers.cookie;
  if (typeof header !== 'string') return '';
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === COOKIE_NAME) return decodeURIComponent(rest.join('='));
  }
  return '';
}

/**
 * Whether the request came from the site itself.
 *
 * A request that carries an origin from another address is refused, so that
 * another page cannot make the browser of a visitor sign in or sign out.
 */
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const url = new URL(origin);
    // Only the name of the host is compared, not the port with it: the
    // page is reached on a different port on the local network of the
    // machine, and it is still the same page.
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    const hostname = host.split(':')[0].toLowerCase();
    if (!hostname) return false;
    return url.hostname.toLowerCase() === hostname;
  } catch (error) {
    return false;
  }
}

/** The cookie that holds a session. */
function sessionCookie(token, maxAgeSeconds, secure) {
  const parts = [
    COOKIE_NAME + '=' + encodeURIComponent(token),
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=' + maxAgeSeconds,
  ];
  // The cookie is only sent over a secure connection when the site is
  // reached over one. On the local network of the phone it is plain http,
  // and a cookie that insists on https would never arrive.
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/** The cookie that takes a session away. */
function clearCookie(secure) {
  const parts = [COOKIE_NAME + '=', 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/** Whether the request came in over a secure connection. */
function isSecure(req) {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') return true;
  return Boolean(req.socket?.encrypted);
}

/** Signs a visitor in. */
async function handleSignIn(req, res) {
  const address = clientAddress(req);
  if (failureCount(address) >= MAX_FAILURES) {
    sendJson(res, 429, {
      ok: false,
      message: 'Too many wrong passwords from this address. Wait a quarter of an hour and try again.',
    }, { 'Retry-After': String(Math.ceil(FAILURE_WINDOW_MS / 1000)) });
    return;
  }

  let body;
  try {
    body = JSON.parse(await readBody(req) || '{}');
  } catch (error) {
    sendJson(res, 400, { ok: false, message: 'The request could not be read.' });
    return;
  }

  const account = String(body.account || '').trim();
  const password = String(body.password || '');
  if (!account || !password) {
    sendJson(res, 400, { ok: false, message: 'An account and a password are both needed.' });
    return;
  }

  const found = store.checkPassword(account, password);
  if (!found) {
    noteFailure(address);
    log('a wrong password for ' + account + ' from ' + address);
    // The same words for an account that is not there and for a password
    // that is wrong, so that the answer does not say which it was.
    sendJson(res, 401, { ok: false, message: 'The account or the password is not right.' });
    return;
  }

  clearFailures(address);
  const session = store.createSession(found.name, SESSION_DAYS_LIMITED);
  const maxAge = SESSION_DAYS_LIMITED * 24 * 60 * 60;
  log('signed in as ' + found.display + ' from ' + address);
  sendJson(res, 200, { ok: true, account: found.display, expiresAt: session.expiresAt }, {
    'Set-Cookie': sessionCookie(session.token, maxAge, isSecure(req)),
  });
}

/** Signs a visitor out. */
function handleSignOut(req, res) {
  const token = cookieToken(req);
  store.deleteSession(token);
  sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie(isSecure(req)) });
}

/** Says who is signed in. */
function handleSession(req, res) {
  const session = store.sessionForToken(cookieToken(req));
  if (!session) {
    sendJson(res, 200, { ok: true, account: null });
    return;
  }
  sendJson(res, 200, { ok: true, account: session.display, expiresAt: session.expiresAt });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  const path = url.pathname;

  // Anything that is not a request of the page is refused. The service is
  // only there for the page.
  if (!path.startsWith('/login/api/')) {
    sendJson(res, 404, { ok: false, message: 'There is nothing here.' });
    return;
  }

  if (req.method === 'GET' && path === '/login/api/health') {
    sendJson(res, 200, { ok: true, accounts: store.listAccounts().length });
    return;
  }

  if (req.method === 'GET' && path === '/login/api/session') {
    handleSession(req, res);
    return;
  }

  if (req.method === 'POST' && !originAllowed(req)) {
    sendJson(res, 403, { ok: false, message: 'The request came from another address.' });
    return;
  }

  if (req.method === 'POST' && path === '/login/api/sign-in') {
    handleSignIn(req, res).catch(() => {
      sendJson(res, 500, { ok: false, message: 'The sign-in service had a problem.' });
    });
    return;
  }

  if (req.method === 'POST' && path === '/login/api/sign-out') {
    handleSignOut(req, res);
    return;
  }

  sendJson(res, 404, { ok: false, message: 'There is nothing here.' });
});

server.listen(PORT, HOST, () => {
  log('the sign-in service is listening on ' + HOST + ':' + PORT);
  log('the accounts are in ' + DB_FILE);
});

/** Puts the service down in an orderly way. */
function shutdown() {
  server.close(() => {
    store.close();
    process.exit(0);
  });
  // A request that is still open must not hold the service up for ever.
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
